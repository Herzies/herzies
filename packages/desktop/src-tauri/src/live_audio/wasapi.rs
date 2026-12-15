//! Windows backend: WASAPI loopback of the default render endpoint, through
//! cpal (an input stream on the default *output* device is a loopback
//! stream).

use super::{ChunkHeader, Feed};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample};
use std::sync::mpsc;
use std::sync::{Arc, LazyLock, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

pub(super) const BACKEND: &str = "wasapi-loopback";
/// Loopback stamps are when the audio engine mixed the audio; the output
/// device still delays it before it's heard.
pub(super) const STAMPS_HEARD: bool = false;

const START_TIMEOUT: Duration = Duration::from_secs(15);
/// While there is no stream (no output device, or a rebuild failed), how
/// often to try again.
const RETRY_EVERY: Duration = Duration::from_secs(1);
/// Device changes come in bursts; rebuild once they settle.
const REBUILD_SETTLE: Duration = Duration::from_millis(250);

/// The capture clock's origin. `Instant` is QueryPerformanceCounter on
/// Windows, the same clock cpal's stream timestamps come from.
static CLOCK_BASE: LazyLock<Instant> = LazyLock::new(Instant::now);

/// ns since `CLOCK_BASE`; the ticks of this backend's chunk headers.
pub(super) fn now_ticks() -> u64 {
    CLOCK_BASE.elapsed().as_nanos() as u64
}

pub(super) fn ticks_to_ns(ticks: u64) -> u64 {
    ticks
}

pub(super) fn supported() -> bool {
    true
}

enum Ctl {
    Rebuild,
    Stop,
}

/// The callback's ring. Shared with the supervisor so a rebuilt stream can
/// take it over; only one stream exists at a time, and the callback only
/// ever `try_lock`s, so it never waits.
type SharedFeed = Arc<Mutex<Feed>>;

fn data_callback<T>(
    feed: SharedFeed,
    channels: u16,
    rate: u32,
    generation: u32,
) -> impl FnMut(&[T], &cpal::InputCallbackInfo) + Send + 'static
where
    T: SizedSample,
    f32: FromSample<T>,
{
    move |data: &[T], info: &cpal::InputCallbackInfo| {
        let stamp = info.timestamp();
        // The callback runs a little after the capture; the lag between the
        // two moves this chunk's time back to when it was captured.
        let lag = stamp
            .callback
            .checked_duration_since(stamp.capture)
            .unwrap_or_default();
        let host_time = now_ticks().saturating_sub(lag.as_nanos() as u64);
        let Ok(mut feed) = feed.try_lock() else {
            return;
        };
        let frames = data.len() / channels as usize;
        let header = ChunkHeader {
            host_time,
            frames: frames as u32,
            channels,
            rate,
            generation,
        };
        feed.push(
            header,
            data[..frames * channels as usize]
                .iter()
                .map(|&s| f32::from_sample_(s)),
        );
    }
}

/// Opens and starts a loopback stream on the current default output device.
fn build(
    feed: &SharedFeed,
    generation: u32,
    ctl: &mpsc::Sender<Ctl>,
) -> Result<(cpal::Stream, f64), String> {
    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or("There is no audio output device")?;
    let supported = device
        .default_output_config()
        .map_err(|e| format!("Reading the output format failed: {e}"))?;
    let config = supported.config();
    let channels = config.channels;
    let rate = config.sample_rate;
    if channels == 0 || rate == 0 {
        return Err("The output device reports no format".into());
    }

    let errors = ctl.clone();
    let on_error = move |e: cpal::Error| {
        log::warn!("Live capture: loopback stream error: {e}");
        match e.kind() {
            // Rerouted by the system, or a glitch: the stream carries on.
            cpal::ErrorKind::DeviceChanged
            | cpal::ErrorKind::Xrun
            | cpal::ErrorKind::RealtimeDenied => {}
            _ => {
                let _ = errors.send(Ctl::Rebuild);
            }
        }
    };

    let stream = match supported.sample_format() {
        SampleFormat::F32 => device.build_input_stream(
            config,
            data_callback::<f32>(feed.clone(), channels, rate, generation),
            on_error,
            Some(START_TIMEOUT),
        ),
        SampleFormat::I16 => device.build_input_stream(
            config,
            data_callback::<i16>(feed.clone(), channels, rate, generation),
            on_error,
            Some(START_TIMEOUT),
        ),
        SampleFormat::I32 => device.build_input_stream(
            config,
            data_callback::<i32>(feed.clone(), channels, rate, generation),
            on_error,
            Some(START_TIMEOUT),
        ),
        other => return Err(format!("Unsupported output sample format {other}")),
    }
    .map_err(|e| format!("Opening the loopback stream failed: {e}"))?;
    stream
        .play()
        .map_err(|e| format!("Starting the loopback stream failed: {e}"))?;
    Ok((stream, rate as f64))
}

/// The capture's control thread. It owns the stream (cpal streams aren't
/// `Send` everywhere), rebuilds it when the device goes away or changes,
/// and drops it on stop.
fn supervise(
    feed: SharedFeed,
    ctl_tx: mpsc::Sender<Ctl>,
    ctl: mpsc::Receiver<Ctl>,
    ready: mpsc::Sender<Result<f64, String>>,
) {
    let mut generation = 0;
    let mut current = match build(&feed, generation, &ctl_tx) {
        Ok((stream, rate)) => {
            let _ = ready.send(Ok(rate));
            Some(stream)
        }
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };

    loop {
        let message = if current.is_some() {
            ctl.recv().ok()
        } else {
            match ctl.recv_timeout(RETRY_EVERY) {
                Ok(m) => Some(m),
                Err(mpsc::RecvTimeoutError::Timeout) => Some(Ctl::Rebuild),
                Err(mpsc::RecvTimeoutError::Disconnected) => None,
            }
        };
        match message {
            Some(Ctl::Rebuild) => {
                let mut stop = false;
                while let Ok(m) = ctl.recv_timeout(REBUILD_SETTLE) {
                    if matches!(m, Ctl::Stop) {
                        stop = true;
                        break;
                    }
                }
                if stop {
                    break;
                }
                // Dropping a cpal stream joins its audio thread, so the old
                // callback is gone before the new one starts.
                drop(current.take());
                generation += 1;
                match build(&feed, generation, &ctl_tx) {
                    Ok((stream, rate)) => {
                        log::info!("Live capture: rebuilt for the new output device at {rate} Hz");
                        current = Some(stream);
                    }
                    Err(e) => log::warn!("Live capture: rebuild failed, retrying: {e}"),
                }
            }
            Some(Ctl::Stop) | None => break,
        }
    }
    drop(current);
}

/// The Windows capture backend; dropping it stops the stream and joins its thread.
pub(super) struct Backend {
    ctl: mpsc::Sender<Ctl>,
    thread: Option<JoinHandle<()>>,
}

impl Backend {
    pub(super) fn start(feed: Feed) -> Result<(Backend, f64), String> {
        // Fix the clock's origin before any callback reads it.
        LazyLock::force(&CLOCK_BASE);
        let feed = Arc::new(Mutex::new(feed));
        let (ctl_tx, ctl_rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::channel();
        let errors_tx = ctl_tx.clone();
        let thread = std::thread::Builder::new()
            .name("live-capture-wasapi".into())
            .spawn(move || supervise(feed, errors_tx, ctl_rx, ready_tx))
            .map_err(|e| format!("Couldn't start the capture thread: {e}"))?;

        match ready_rx.recv_timeout(START_TIMEOUT) {
            Ok(Ok(rate)) => Ok((
                Backend {
                    ctl: ctl_tx,
                    thread: Some(thread),
                },
                rate,
            )),
            Ok(Err(e)) => {
                let _ = thread.join();
                Err(e)
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                // The thread reads this stop once the stream opens and drops it.
                let _ = ctl_tx.send(Ctl::Stop);
                Err("System audio capture didn't start in time".into())
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                let _ = thread.join();
                Err("The capture thread stopped unexpectedly".into())
            }
        }
    }
}

impl Drop for Backend {
    fn drop(&mut self) {
        let _ = self.ctl.send(Ctl::Stop);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}
