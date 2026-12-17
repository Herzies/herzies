//! The system-audio capture herzies dance to: whatever music is playing.
//!
//! The platform backend (a Core Audio process tap on macOS 14.2+, WASAPI
//! loopback on Windows) copies what the system plays into a lock-free ring.
//! A processing thread reduces it to low/mid/high RMS envelopes at 100 fps and
//! sends them to the webview in batches of about 50 ms. Nothing else about the
//! music happens natively; the analysis lives in @herzies/shared.

#[cfg(target_os = "macos")]
mod macos;
#[cfg(any(target_os = "macos", windows))]
mod process;
#[cfg(windows)]
mod wasapi;

use serde::Serialize;
use tauri::ipc::Channel;

#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(windows)]
use wasapi as platform;

/// One batch of envelope frames (`LiveFrames` in tauri-bridge.ts).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveFrames {
    /// Index of the first frame since capture start; a jump means frames were lost.
    pub frame: u64,
    /// Wall-clock time (ms since epoch) of the first frame's audio: when it's
    /// heard if `LiveCaptureInfo::stamps_heard`, else when it was captured.
    pub epoch_ms: f64,
    pub low: Vec<f32>,
    pub mid: Vec<f32>,
    pub high: Vec<f32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveCaptureInfo {
    pub sample_rate: f64,
    pub backend: &'static str,
    /// `epoch_ms` already includes the output's delay (see `platform::STAMPS_HEARD`).
    pub stamps_heard: bool,
}

/// What the audio callback knows about a run of samples it put in the ring.
/// The samples themselves follow in the sample ring, interleaved.
#[cfg(any(target_os = "macos", windows))]
#[derive(Debug, Clone, Copy)]
struct ChunkHeader {
    /// Time of the first sample, in the platform clock's ticks
    /// (`platform::ticks_to_ns`): heard or captured, per `platform::STAMPS_HEARD`.
    host_time: u64,
    frames: u32,
    channels: u16,
    rate: u32,
    /// Bumped each time the backend rebuilds its stream (a new output
    /// device), so the processing thread knows the sample stream restarted.
    generation: u32,
}

/// Enough for several seconds of stereo at 48 kHz, so a stalled processing
/// thread loses audio only after a long hiccup.
#[cfg(any(target_os = "macos", windows))]
const SAMPLE_RING: usize = 1 << 19;
#[cfg(any(target_os = "macos", windows))]
const HEADER_RING: usize = 4096;

/// The audio callback's end of the rings.
#[cfg(any(target_os = "macos", windows))]
struct Feed {
    samples: rtrb::Producer<f32>,
    headers: rtrb::Producer<ChunkHeader>,
}

#[cfg(any(target_os = "macos", windows))]
impl Feed {
    /// Copies one callback's interleaved samples into the ring. Real-time
    /// safe: no allocation, locks or logging. When the processing thread has
    /// fallen behind the whole chunk is dropped, and the gap in host time
    /// tells the processor frames were lost.
    fn push(&mut self, header: ChunkHeader, samples: impl Iterator<Item = f32>) {
        let n = header.frames as usize * header.channels as usize;
        if n == 0 || self.headers.slots() == 0 {
            return;
        }
        let Ok(chunk) = self.samples.write_chunk_uninit(n) else {
            return;
        };
        let written = chunk.fill_from_iter(samples);
        let channels = header.channels as usize;
        // Callers pass exactly `n` samples; should one fall short, the header
        // still has to describe what is in the ring.
        let header = ChunkHeader {
            frames: (written / channels) as u32,
            ..header
        };
        let _ = self.headers.push(header);
    }
}

/// A running capture. Dropping it stops the backend, then the processing
/// thread, and frees both.
#[cfg(any(target_os = "macos", windows))]
pub(crate) struct Capture {
    backend: Option<platform::Backend>,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    processor: Option<std::thread::JoinHandle<()>>,
    pub info: LiveCaptureInfo,
}

#[cfg(any(target_os = "macos", windows))]
impl Drop for Capture {
    fn drop(&mut self) {
        // The backend goes first so nothing writes into the ring while the
        // processor shuts down.
        drop(self.backend.take());
        self.stop.store(true, std::sync::atomic::Ordering::Relaxed);
        if let Some(thread) = self.processor.take() {
            let _ = thread.join();
        }
    }
}

/// Starts capturing; `sink` receives every batch on the processing thread.
/// Blocks until the backend runs (or gives up), so call it off the main thread.
#[cfg(any(target_os = "macos", windows))]
pub(crate) fn start(sink: impl FnMut(LiveFrames) + Send + 'static) -> Result<Capture, String> {
    use std::sync::atomic::AtomicBool;
    use std::sync::Arc;

    let (samples, sample_rx) = rtrb::RingBuffer::new(SAMPLE_RING);
    let (headers, header_rx) = rtrb::RingBuffer::new(HEADER_RING);
    let (backend, sample_rate) = platform::Backend::start(Feed { samples, headers })?;

    let stop = Arc::new(AtomicBool::new(false));
    let processor = {
        let stop = stop.clone();
        let mut processor = process::Processor::new(sink, platform::ticks_to_ns, clock_now);
        std::thread::Builder::new()
            .name("live-capture-process".into())
            .spawn(move || processor.run(sample_rx, header_rx, &stop))
            .map_err(|e| format!("Couldn't start the capture thread: {e}"))?
    };

    Ok(Capture {
        backend: Some(backend),
        stop,
        processor: Some(processor),
        info: LiveCaptureInfo {
            sample_rate,
            backend: platform::BACKEND,
            stamps_heard: platform::STAMPS_HEARD,
        },
    })
}

/// The platform clock and the wall clock, read back to back.
#[cfg(any(target_os = "macos", windows))]
fn clock_now() -> (u64, f64) {
    (platform::now_ticks(), process::wall_ms())
}

#[cfg(any(target_os = "macos", windows))]
static CAPTURE: std::sync::Mutex<Option<Capture>> = std::sync::Mutex::new(None);

/// Whether this system can capture its audio output: on macOS the process-tap
/// API (14.2+), on Windows always.
#[tauri::command]
pub fn live_capture_supported() -> bool {
    #[cfg(any(target_os = "macos", windows))]
    return platform::supported();
    #[cfg(not(any(target_os = "macos", windows)))]
    false
}

/// Starts capturing system audio, replacing a running capture. Frames go to
/// `on_frames` until `live_capture_stop`.
#[tauri::command]
pub async fn live_capture_start(on_frames: Channel<LiveFrames>) -> Result<LiveCaptureInfo, String> {
    #[cfg(any(target_os = "macos", windows))]
    {
        // Starting blocks (the first start can wait on the permission prompt),
        // so it runs on the blocking pool; the lock is held throughout so two
        // starts can't interleave.
        tauri::async_runtime::spawn_blocking(move || {
            let mut slot = CAPTURE.lock().unwrap_or_else(|e| e.into_inner());
            drop(slot.take());
            let capture = start(move |frames| {
                let _ = on_frames.send(frames);
            })?;
            let info = capture.info.clone();
            *slot = Some(capture);
            Ok(info)
        })
        .await
        .map_err(|e| format!("Capture start failed: {e}"))?
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = on_frames;
        Err("System audio capture isn't supported on this platform".to_string())
    }
}

#[tauri::command]
pub async fn live_capture_stop() {
    #[cfg(any(target_os = "macos", windows))]
    {
        let _ = tauri::async_runtime::spawn_blocking(|| {
            let capture = CAPTURE.lock().unwrap_or_else(|e| e.into_inner()).take();
            drop(capture);
        })
        .await;
    }
}

/// Proof that capture works on a real Mac. Run with
/// `cargo test --lib live_audio::capture_tests -- --ignored --nocapture`.
/// It plays a system sound in a loop and reports what came through; all-zero
/// levels mean the process isn't allowed to record system audio (macOS gives
/// silence rather than an error).
#[cfg(all(test, target_os = "macos"))]
mod capture_tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{mpsc, Arc};
    use std::time::{Duration, Instant};

    #[test]
    #[ignore = "captures real system audio and plays sounds"]
    fn captures_system_audio_while_afplay_plays() {
        println!("supported: {}", live_capture_supported());

        let playing = Arc::new(AtomicBool::new(true));
        let player = {
            let playing = playing.clone();
            std::thread::spawn(move || {
                while playing.load(Ordering::Relaxed) {
                    let _ = std::process::Command::new("afplay")
                        .arg("/System/Library/Sounds/Funk.aiff")
                        .status();
                }
            })
        };

        let (tx, rx) = mpsc::channel();
        let began = Instant::now();
        let capture = start(move |frames| {
            let _ = tx.send((process::wall_ms(), frames));
        })
        .expect("capture starts");
        println!("started in {:?}: {:?}", began.elapsed(), capture.info);
        std::thread::sleep(Duration::from_secs(4));
        let stopping = Instant::now();
        drop(capture);
        println!("stopped in {:?}", stopping.elapsed());
        playing.store(false, Ordering::Relaxed);
        let _ = player.join();

        let batches: Vec<(f64, LiveFrames)> = rx.try_iter().collect();
        let frames: usize = batches.iter().map(|(_, b)| b.low.len()).sum();
        let mut jumps = 0;
        let mut epoch_backwards = 0;
        let mut worst_epoch_error: f64 = 0.0;
        for pair in batches.windows(2) {
            let (a, b) = (&pair[0].1, &pair[1].1);
            if b.frame != a.frame + a.low.len() as u64 {
                jumps += 1;
            }
            if b.epoch_ms <= a.epoch_ms {
                epoch_backwards += 1;
            }
            // Consecutive batches are 10 ms per frame apart in capture time.
            let expected = (b.frame - a.frame) as f64 * 10.0;
            worst_epoch_error = worst_epoch_error.max((b.epoch_ms - a.epoch_ms - expected).abs());
        }
        let max = |f: fn(&LiveFrames) -> &Vec<f32>| {
            batches
                .iter()
                .flat_map(|(_, b)| f(b).iter().copied())
                .fold(0.0f32, f32::max)
        };
        let latency: Vec<f64> = batches.iter().map(|(at, b)| at - b.epoch_ms).collect();
        let mean_latency = latency.iter().sum::<f64>() / latency.len().max(1) as f64;

        println!(
            "batches {} frames {} first frame {:?} frame jumps {} epoch non-increasing {} worst epoch step error {:.3} ms",
            batches.len(),
            frames,
            batches.first().map(|(_, b)| b.frame),
            jumps,
            epoch_backwards,
            worst_epoch_error
        );
        println!(
            "band max low {:.5} mid {:.5} high {:.5}; receipt minus stamp: mean {:.1} ms",
            max(|b| &b.low),
            max(|b| &b.mid),
            max(|b| &b.high),
            mean_latency
        );
        assert!(
            frames > 300,
            "expected about 400 frames in 4 s, got {frames}"
        );
        assert_eq!(epoch_backwards, 0);
    }
}
