//! The processing thread: mono downmix, band split, RMS frames at 100 fps,
//! and capture-time stamps, batched for the webview.
//!
//! Frames match `envelopeOf` in @herzies/shared/rhythm-onsets: frame `i` is
//! the RMS over samples `[(i−1)·hop, (i+1)·hop)`, hop = rate / 100. The
//! bands are low = LP·LP at 200 Hz, mid = HP·HP at 200 Hz then LP·LP at
//! 2 kHz, high = HP·HP at 2 kHz, each section a Butterworth biquad (Q = 1/√2).

use super::{ChunkHeader, LiveFrames};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const FPS: f64 = 100.0;
const FRAME_NS: f64 = 1e9 / FPS;
/// Five frames: a batch about every 50 ms.
const BATCH_FRAMES: usize = 5;
/// A chunk whose capture time is this far from where the previous one ended
/// starts a new segment: audio was lost (a device change, a full ring, or
/// WASAPI loopback pausing during silence). Both backends' timestamps are
/// far tighter than this, and one lost callback buffer is about 10 ms.
const GAP_NS: f64 = 4e6;
const LOW_MID_HZ: f64 = 200.0;
const MID_HIGH_HZ: f64 = 2000.0;
/// How long the thread sleeps between draining the ring.
const POLL: Duration = Duration::from_millis(5);

/// Wall clock in ms since the epoch, for `Processor::now`.
pub(super) fn wall_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// A transposed direct form II biquad.
#[derive(Clone, Copy)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    /// RBJ cookbook low- or high-pass with Q = 1/√2 (Butterworth).
    fn butterworth(rate: f64, hz: f64, high: bool) -> Self {
        // Keep the edge below Nyquist on very low device rates.
        let hz = hz.min(rate * 0.45);
        let w0 = 2.0 * std::f64::consts::PI * hz / rate;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
        let a0 = 1.0 + alpha;
        let (b0, b1) = if high {
            ((1.0 + cos) / 2.0, -(1.0 + cos))
        } else {
            ((1.0 - cos) / 2.0, 1.0 - cos)
        };
        Biquad {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b0 / a0,
            a1: -2.0 * cos / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    fn run(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

struct Bands {
    low: [Biquad; 2],
    mid: [Biquad; 4],
    high: [Biquad; 2],
}

impl Bands {
    fn new(rate: f64) -> Self {
        let lp_low = Biquad::butterworth(rate, LOW_MID_HZ, false);
        let hp_low = Biquad::butterworth(rate, LOW_MID_HZ, true);
        let lp_high = Biquad::butterworth(rate, MID_HIGH_HZ, false);
        let hp_high = Biquad::butterworth(rate, MID_HIGH_HZ, true);
        Bands {
            low: [lp_low; 2],
            mid: [hp_low, hp_low, lp_high, lp_high],
            high: [hp_high; 2],
        }
    }

    #[inline]
    fn run(&mut self, x: f64) -> [f64; 3] {
        let low = self.low.iter_mut().fold(x, |v, f| f.run(v));
        let mid = self.mid.iter_mut().fold(x, |v, f| f.run(v));
        let high = self.high.iter_mut().fold(x, |v, f| f.run(v));
        [low, mid, high]
    }
}

/// A finished envelope frame.
struct Frame {
    /// Global frame index since capture start.
    index: u64,
    rms: [f32; 3],
    /// Capture time of the frame's centre sample, in host ns.
    time_ns: f64,
}

/// A run of samples with no gap, at one rate. Frames are built from blocks
/// of one hop each: frame `k` is blocks `k−1` and `k` together.
struct Segment {
    generation: u32,
    rate: f64,
    channels: u16,
    hop: f64,
    bands: Bands,
    /// Global index of the segment's frame 0 (centred on its first sample).
    first_frame: u64,
    /// Samples consumed so far.
    pos: u64,
    /// The latest chunk's first sample and its capture time: frame times
    /// are taken from it, so the device clock's drift never accumulates.
    anchor_pos: u64,
    anchor_ns: f64,
    block: u64,
    block_end: u64,
    cur: [f64; 3],
    cur_n: u64,
    prev: [f64; 3],
    prev_n: u64,
}

impl Segment {
    fn new(header: &ChunkHeader, t_ns: f64, first_frame: u64) -> Self {
        let rate = header.rate as f64;
        let hop = rate / FPS;
        Segment {
            generation: header.generation,
            rate,
            channels: header.channels,
            hop,
            bands: Bands::new(rate),
            first_frame,
            pos: 0,
            anchor_pos: 0,
            anchor_ns: t_ns,
            block: 0,
            block_end: hop.round().max(1.0) as u64,
            cur: [0.0; 3],
            cur_n: 0,
            prev: [0.0; 3],
            prev_n: 0,
        }
    }

    fn continues(&self, header: &ChunkHeader, t_ns: f64) -> bool {
        if self.generation != header.generation
            || self.rate != header.rate as f64
            || self.channels != header.channels
        {
            return false;
        }
        let expected = self.anchor_ns + (self.pos - self.anchor_pos) as f64 / self.rate * 1e9;
        (t_ns - expected).abs() <= GAP_NS
    }

    #[inline]
    fn push(&mut self, x: f64) -> Option<Frame> {
        let bands = self.bands.run(x);
        for (sum, v) in self.cur.iter_mut().zip(bands) {
            *sum += v * v;
        }
        self.cur_n += 1;
        self.pos += 1;
        if self.pos < self.block_end {
            return None;
        }

        let n = (self.prev_n + self.cur_n) as f64;
        let rms = std::array::from_fn(|i| ((self.prev[i] + self.cur[i]) / n).sqrt() as f32);
        let k = self.block;
        let centre = (k as f64 * self.hop).round();
        let time_ns = self.anchor_ns + (centre - self.anchor_pos as f64) / self.rate * 1e9;

        self.prev = self.cur;
        self.prev_n = self.cur_n;
        self.cur = [0.0; 3];
        self.cur_n = 0;
        self.block += 1;
        self.block_end = ((self.block + 1) as f64 * self.hop).round() as u64;
        Some(Frame {
            index: self.first_frame + k,
            rms,
            time_ns,
        })
    }
}

struct Batch {
    frame: u64,
    time_ns: f64,
    low: Vec<f32>,
    mid: Vec<f32>,
    high: Vec<f32>,
}

impl Batch {
    fn new() -> Self {
        Batch {
            frame: 0,
            time_ns: 0.0,
            low: Vec::with_capacity(BATCH_FRAMES),
            mid: Vec::with_capacity(BATCH_FRAMES),
            high: Vec::with_capacity(BATCH_FRAMES),
        }
    }
}

pub(super) struct Processor<S> {
    sink: S,
    /// Platform clock ticks (a chunk's `host_time`) to ns.
    to_ns: fn(u64) -> u64,
    /// The platform clock now, in ticks, and the wall clock in ms, read
    /// together: that pair turns a capture time into `epochMs`.
    now: fn() -> (u64, f64),
    segment: Option<Segment>,
    /// The last frame made and its capture time, to number the frames after a gap.
    last_frame: Option<(u64, f64)>,
    batch: Batch,
}

impl<S: FnMut(LiveFrames)> Processor<S> {
    pub(super) fn new(sink: S, to_ns: fn(u64) -> u64, now: fn() -> (u64, f64)) -> Self {
        Processor {
            sink,
            to_ns,
            now,
            segment: None,
            last_frame: None,
            batch: Batch::new(),
        }
    }

    /// Drains the rings until `stop` is set.
    pub(super) fn run(
        &mut self,
        mut samples: rtrb::Consumer<f32>,
        mut headers: rtrb::Consumer<ChunkHeader>,
        stop: &AtomicBool,
    ) {
        while !stop.load(Ordering::Relaxed) {
            while let Ok(header) = headers.pop() {
                let n = header.frames as usize * header.channels as usize;
                // The callback writes a chunk's samples before its header,
                // so they are always there.
                let Ok(chunk) = samples.read_chunk(n) else {
                    break;
                };
                let (first, second) = chunk.as_slices();
                self.chunk(&header, first, second);
                chunk.commit_all();
            }
            std::thread::sleep(POLL);
        }
    }

    /// One callback's interleaved samples, possibly split where the ring wraps.
    fn chunk(&mut self, header: &ChunkHeader, first: &[f32], second: &[f32]) {
        if header.frames == 0 || header.channels == 0 || header.rate == 0 {
            return;
        }
        let t_ns = (self.to_ns)(header.host_time) as f64;
        self.place(header, t_ns);

        let channels = header.channels as usize;
        let scale = 1.0 / channels as f64;
        let mut sum = 0.0;
        let mut taken = 0;
        for &s in first.iter().chain(second) {
            sum += s as f64;
            taken += 1;
            if taken == channels {
                let frame = self.segment.as_mut().and_then(|seg| seg.push(sum * scale));
                if let Some(frame) = frame {
                    self.frame(frame);
                }
                sum = 0.0;
                taken = 0;
            }
        }
    }

    /// Continues the current segment with this chunk, or starts a new one
    /// after a gap or a backend rebuild. Frame numbering carries on across
    /// the gap at the 100 fps it would have had, so the gap shows as a jump.
    fn place(&mut self, header: &ChunkHeader, t_ns: f64) {
        if let Some(seg) = self.segment.as_mut() {
            if seg.continues(header, t_ns) {
                seg.anchor_pos = seg.pos;
                seg.anchor_ns = t_ns;
                return;
            }
        }
        // Frames in a batch are consecutive, so a gap ends the batch.
        self.flush();
        let first_frame = match self.last_frame {
            None => 0,
            Some((frame, time_ns)) => {
                let ahead = ((t_ns - time_ns) / FRAME_NS).round();
                frame + (ahead.max(1.0) as u64)
            }
        };
        self.segment = Some(Segment::new(header, t_ns, first_frame));
    }

    fn frame(&mut self, frame: Frame) {
        if self.batch.low.is_empty() {
            self.batch.frame = frame.index;
            self.batch.time_ns = frame.time_ns;
        }
        self.batch.low.push(frame.rms[0]);
        self.batch.mid.push(frame.rms[1]);
        self.batch.high.push(frame.rms[2]);
        self.last_frame = Some((frame.index, frame.time_ns));
        if self.batch.low.len() >= BATCH_FRAMES {
            self.flush();
        }
    }

    fn flush(&mut self) {
        if self.batch.low.is_empty() {
            return;
        }
        let batch = std::mem::replace(&mut self.batch, Batch::new());
        // The clocks are read at sending time, so the mapping follows any
        // wall-clock adjustment instead of being fixed at capture start.
        let (now_ticks, wall_ms) = (self.now)();
        let now_ns = (self.to_ns)(now_ticks) as f64;
        (self.sink)(LiveFrames {
            frame: batch.frame,
            epoch_ms: wall_ms - (now_ns - batch.time_ns) / 1e6,
            low: batch.low,
            mid: batch.mid,
            high: batch.high,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 48_000;
    /// Fake clocks: ticks are ns, and the wall clock reads 1e6 ms when
    /// the host clock reads 10 s.
    const NOW_NS: u64 = 10_000_000_000;
    const NOW_WALL_MS: f64 = 1_000_000.0;

    fn identity(t: u64) -> u64 {
        t
    }

    fn fixed_now() -> (u64, f64) {
        (NOW_NS, NOW_WALL_MS)
    }

    fn header(host_time: u64, frames: u32, channels: u16, generation: u32) -> ChunkHeader {
        ChunkHeader {
            host_time,
            frames,
            channels,
            rate: RATE,
            generation,
        }
    }

    /// Feeds `seconds` of a sine at `hz` in 512-frame chunks starting at
    /// host time `start_ns`; returns the batches.
    fn run_sine(hz: f64, seconds: f64, start_ns: u64) -> Vec<LiveFrames> {
        let mut out = Vec::new();
        let mut p = Processor::new(|f| out.push(f), identity, fixed_now);
        let total = (seconds * RATE as f64) as usize;
        let mut pos = 0;
        while pos < total {
            let n = 512.min(total - pos);
            let samples: Vec<f32> = (pos..pos + n)
                .map(|i| (2.0 * std::f64::consts::PI * hz * i as f64 / RATE as f64).sin() as f32)
                .collect();
            let t = start_ns + (pos as f64 / RATE as f64 * 1e9) as u64;
            p.chunk(&header(t, n as u32, 1, 0), &samples, &[]);
            pos += n;
        }
        p.flush();
        drop(p);
        out
    }

    fn band_means(batches: &[LiveFrames]) -> [f32; 3] {
        // Skip the first 100 ms while the filters settle.
        let pick = |f: fn(&LiveFrames) -> &Vec<f32>| {
            let all: Vec<f32> = batches
                .iter()
                .flat_map(|b| f(b).iter().copied())
                .skip(10)
                .collect();
            all.iter().sum::<f32>() / all.len() as f32
        };
        [pick(|b| &b.low), pick(|b| &b.mid), pick(|b| &b.high)]
    }

    #[test]
    fn frames_are_consecutive_and_batched() {
        let batches = run_sine(440.0, 1.0, 1_000_000_000);
        let mut next = 0;
        for b in &batches {
            assert_eq!(b.frame, next);
            assert!(b.low.len() <= BATCH_FRAMES);
            assert_eq!(b.low.len(), b.mid.len());
            assert_eq!(b.low.len(), b.high.len());
            next += b.low.len() as u64;
        }
        // 1 s at 100 fps: frame k completes once (k + 1)·hop samples are in.
        assert_eq!(next, 100);
    }

    #[test]
    fn epoch_follows_capture_time() {
        let start_ns = 2_000_000_000;
        let batches = run_sine(440.0, 1.0, start_ns);
        for b in &batches {
            let centre_ns = start_ns as f64 + b.frame as f64 * FRAME_NS;
            let expected = NOW_WALL_MS - (NOW_NS as f64 - centre_ns) / 1e6;
            assert!(
                (b.epoch_ms - expected).abs() < 0.01,
                "{} vs {expected}",
                b.epoch_ms
            );
        }
    }

    #[test]
    fn bands_split_at_200_hz_and_2_khz() {
        let low = band_means(&run_sine(80.0, 1.0, 0));
        assert!(low[0] > 0.6 && low[1] < 0.15 && low[2] < 0.01, "{low:?}");
        let mid = band_means(&run_sine(630.0, 1.0, 0));
        assert!(mid[1] > 0.6 && mid[0] < 0.1 && mid[2] < 0.1, "{mid:?}");
        let high = band_means(&run_sine(8000.0, 1.0, 0));
        assert!(
            high[2] > 0.6 && high[1] < 0.15 && high[0] < 0.01,
            "{high:?}"
        );
    }

    #[test]
    fn stereo_is_downmixed() {
        let mut out = Vec::new();
        let mut p = Processor::new(|f| out.push(f), identity, fixed_now);
        // Left +0.5, right −0.5: the mono mix is silent.
        let samples: Vec<f32> = (0..2 * 4800)
            .map(|i| if i % 2 == 0 { 0.5 } else { -0.5 })
            .collect();
        p.chunk(&header(0, 4800, 2, 0), &samples, &[]);
        p.flush();
        drop(p);
        assert!(out.iter().all(|b| b.low.iter().all(|&v| v == 0.0)));
    }

    #[test]
    fn ring_wrap_split_mid_frame_keeps_channels_aligned() {
        let mut whole = Vec::new();
        let mut split = Vec::new();
        let samples: Vec<f32> = (0..2 * 960)
            .map(|i| ((i / 2) as f32 * 0.01).sin())
            .collect();
        let mut p = Processor::new(|f| whole.push(f), identity, fixed_now);
        p.chunk(&header(0, 960, 2, 0), &samples, &[]);
        p.flush();
        drop(p);
        let mut p = Processor::new(|f| split.push(f), identity, fixed_now);
        p.chunk(&header(0, 960, 2, 0), &samples[..701], &samples[701..]);
        p.flush();
        drop(p);
        assert_eq!(whole.len(), split.len());
        for (a, b) in whole.iter().zip(&split) {
            assert_eq!(a.low, b.low);
        }
    }

    #[test]
    fn gap_shows_as_a_frame_jump() {
        let mut out = Vec::new();
        let mut p = Processor::new(|f| out.push(f), identity, fixed_now);
        let silence = vec![0.0f32; 4800];
        // 100 ms, then 100 ms more audio 250 ms after the first started
        // (a 150 ms gap), on a rebuilt stream.
        p.chunk(&header(1_000_000_000, 4800, 1, 0), &silence, &[]);
        p.chunk(&header(1_250_000_000, 4800, 1, 1), &silence, &[]);
        p.flush();
        drop(p);
        let starts: Vec<u64> = out.iter().map(|b| b.frame).collect();
        assert_eq!(starts.first(), Some(&0));
        assert!(starts.contains(&25), "{starts:?}");
        let total: usize = out.iter().map(|b| b.low.len()).sum();
        assert_eq!(total, 20);
    }

    #[test]
    fn host_time_gap_in_one_stream_also_jumps() {
        let mut out = Vec::new();
        let mut p = Processor::new(|f| out.push(f), identity, fixed_now);
        let silence = vec![0.0f32; 480];
        p.chunk(&header(0, 480, 1, 0), &silence, &[]);
        // Chunks of 10 ms; one 10 ms chunk goes missing after the next.
        p.chunk(&header(10_000_000, 480, 1, 0), &silence, &[]);
        p.chunk(&header(30_000_000, 480, 1, 0), &silence, &[]);
        p.flush();
        drop(p);
        let starts: Vec<u64> = out.iter().map(|b| b.frame).collect();
        assert_eq!(starts, vec![0, 3]);
    }
}
