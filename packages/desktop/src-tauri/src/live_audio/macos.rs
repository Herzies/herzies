//! macOS backend: a Core Audio process tap of the global mix (macOS 14.2+),
//! read through a private aggregate device.
//!
//! The app still launches on 10.15, so nothing here may hard-link a 14.2
//! symbol: `AudioHardwareCreateProcessTap`/`AudioHardwareDestroyProcessTap`
//! are looked up with `dlsym`, and `CATapDescription` through the objc
//! runtime. The rest of Core Audio used here is old API, declared below.
//!
//! The composition follows Apple's "Capturing system audio with Core Audio
//! taps" and insidegui/AudioCap: the default output device is the aggregate's
//! main sub-device (its clock drives the IOProc), and the tap is added with
//! drift compensation.

use super::{ChunkHeader, Feed};
use objc2::msg_send;
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject};
use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSString, NSUUID};
use std::ffi::c_void;
use std::sync::mpsc;
use std::sync::LazyLock;
use std::thread::JoinHandle;
use std::time::Duration;

pub(super) const BACKEND: &str = "coreaudio-tap";
/// The IOProc moves tap stamps to when the audio is heard (`heard_shift_ns`).
pub(super) const STAMPS_HEARD: bool = true;

/// How long `live_capture_start` waits for the tap to run. The first IOProc
/// on a tap waits on the System Audio Recording permission prompt (seen in
/// `AudioDeviceCreateIOProcID` on macOS 15), for as long as it is open.
const START_TIMEOUT: Duration = Duration::from_secs(15);
/// While there is no stream (a rebuild failed), how often to try again.
const RETRY_EVERY: Duration = Duration::from_secs(1);
/// Device changes come in bursts; rebuild once they settle.
const REBUILD_SETTLE: Duration = Duration::from_millis(250);
/// More channels than a tap ever has; bounds the IOProc's stack array.
const MAX_PLANES: usize = 16;

type OSStatus = i32;
type AudioObjectID = u32;

#[repr(C)]
struct AudioObjectPropertyAddress {
    selector: u32,
    scope: u32,
    element: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct AudioStreamBasicDescription {
    sample_rate: f64,
    format_id: u32,
    format_flags: u32,
    bytes_per_packet: u32,
    frames_per_packet: u32,
    bytes_per_frame: u32,
    channels_per_frame: u32,
    bits_per_channel: u32,
    reserved: u32,
}

#[repr(C)]
struct SmpteTime {
    subframes: i16,
    subframe_divisor: i16,
    counter: u32,
    kind: u32,
    flags: u32,
    hours: i16,
    minutes: i16,
    seconds: i16,
    frames: i16,
}

#[repr(C)]
struct AudioTimeStamp {
    sample_time: f64,
    host_time: u64,
    rate_scalar: f64,
    word_clock_time: u64,
    smpte_time: SmpteTime,
    flags: u32,
    reserved: u32,
}

#[repr(C)]
struct AudioBuffer {
    channels: u32,
    data_byte_size: u32,
    data: *mut c_void,
}

#[repr(C)]
struct AudioBufferList {
    number_buffers: u32,
    buffers: [AudioBuffer; 1],
}

type AudioDeviceIOProc = unsafe extern "C" fn(
    AudioObjectID,
    *const AudioTimeStamp,
    *const AudioBufferList,
    *const AudioTimeStamp,
    *mut AudioBufferList,
    *const AudioTimeStamp,
    *mut c_void,
) -> OSStatus;
type AudioDeviceIOProcID = Option<AudioDeviceIOProc>;
type AudioObjectPropertyListenerProc = unsafe extern "C" fn(
    AudioObjectID,
    u32,
    *const AudioObjectPropertyAddress,
    *mut c_void,
) -> OSStatus;

const fn fourcc(s: &[u8; 4]) -> u32 {
    u32::from_be_bytes(*s)
}

const SYSTEM_OBJECT: AudioObjectID = 1;
const SCOPE_GLOBAL: u32 = fourcc(b"glob");
const SCOPE_INPUT: u32 = fourcc(b"inpt");
const SCOPE_OUTPUT: u32 = fourcc(b"outp");
const ELEMENT_MAIN: u32 = 0;
const DEFAULT_OUTPUT_DEVICE: u32 = fourcc(b"dOut");
const DEVICE_UID: u32 = fourcc(b"uid ");
const NOMINAL_SAMPLE_RATE: u32 = fourcc(b"nsrt");
const STREAM_CONFIGURATION: u32 = fourcc(b"slay");
const STREAMS: u32 = fourcc(b"stm#");
const LATENCY: u32 = fourcc(b"ltnc");
const SAFETY_OFFSET: u32 = fourcc(b"saft");
const BUFFER_FRAME_SIZE: u32 = fourcc(b"fsiz");
const TAP_FORMAT: u32 = fourcc(b"tfmt");
const FORMAT_LINEAR_PCM: u32 = fourcc(b"lpcm");
const FORMAT_FLAG_FLOAT: u32 = 1 << 0;
const FORMAT_FLAG_NON_INTERLEAVED: u32 = 1 << 5;
const TIMESTAMP_HOST_TIME_VALID: u32 = 1 << 1;
const CA_TAP_UNMUTED: isize = 0;
/// What a tap's timestamps lag by beyond the figures Core Audio reports
/// (`heard_shift_ns`), measured on macOS 15: 5–7 ms on built-in headphones
/// at 48 kHz and on BlackHole at 44.1 kHz alike.
const TAP_EXTRA_NS: f64 = 6e6;

#[link(name = "CoreAudio", kind = "framework")]
extern "C" {
    fn AudioObjectGetPropertyData(
        object: AudioObjectID,
        address: *const AudioObjectPropertyAddress,
        qualifier_size: u32,
        qualifier: *const c_void,
        data_size: *mut u32,
        data: *mut c_void,
    ) -> OSStatus;
    fn AudioObjectGetPropertyDataSize(
        object: AudioObjectID,
        address: *const AudioObjectPropertyAddress,
        qualifier_size: u32,
        qualifier: *const c_void,
        data_size: *mut u32,
    ) -> OSStatus;
    fn AudioObjectAddPropertyListener(
        object: AudioObjectID,
        address: *const AudioObjectPropertyAddress,
        listener: AudioObjectPropertyListenerProc,
        client_data: *mut c_void,
    ) -> OSStatus;
    fn AudioObjectRemovePropertyListener(
        object: AudioObjectID,
        address: *const AudioObjectPropertyAddress,
        listener: AudioObjectPropertyListenerProc,
        client_data: *mut c_void,
    ) -> OSStatus;
    fn AudioHardwareCreateAggregateDevice(
        description: *const c_void,
        device: *mut AudioObjectID,
    ) -> OSStatus;
    fn AudioHardwareDestroyAggregateDevice(device: AudioObjectID) -> OSStatus;
    fn AudioDeviceCreateIOProcID(
        device: AudioObjectID,
        proc_: AudioDeviceIOProc,
        client_data: *mut c_void,
        proc_id: *mut AudioDeviceIOProcID,
    ) -> OSStatus;
    fn AudioDeviceDestroyIOProcID(device: AudioObjectID, proc_id: AudioDeviceIOProcID) -> OSStatus;
    fn AudioDeviceStart(device: AudioObjectID, proc_id: AudioDeviceIOProcID) -> OSStatus;
    fn AudioDeviceStop(device: AudioObjectID, proc_id: AudioDeviceIOProcID) -> OSStatus;
}

#[repr(C)]
struct MachTimebaseInfo {
    numer: u32,
    denom: u32,
}

extern "C" {
    fn mach_absolute_time() -> u64;
    fn mach_timebase_info(info: *mut MachTimebaseInfo) -> i32;
}

/// Host-time ticks per ns, as numerator and denominator.
static TIMEBASE: LazyLock<(u64, u64)> = LazyLock::new(|| {
    let mut info = MachTimebaseInfo { numer: 0, denom: 0 };
    // SAFETY: plain out-parameter call.
    let status = unsafe { mach_timebase_info(&mut info) };
    if status != 0 || info.denom == 0 {
        (1, 1)
    } else {
        (info.numer as u64, info.denom as u64)
    }
});

/// Host time now, in the same ticks as `AudioTimeStamp::mHostTime`.
pub(super) fn now_ticks() -> u64 {
    // SAFETY: no arguments, no preconditions.
    unsafe { mach_absolute_time() }
}

pub(super) fn ticks_to_ns(ticks: u64) -> u64 {
    let (numer, denom) = *TIMEBASE;
    (ticks as u128 * numer as u128 / denom as u128) as u64
}

fn ns_to_ticks(ns: f64) -> f64 {
    let (numer, denom) = *TIMEBASE;
    ns * denom as f64 / numer as f64
}

type CreateProcessTap = unsafe extern "C" fn(*mut AnyObject, *mut AudioObjectID) -> OSStatus;
type DestroyProcessTap = unsafe extern "C" fn(AudioObjectID) -> OSStatus;

#[derive(Clone, Copy)]
struct TapFns {
    create: CreateProcessTap,
    destroy: DestroyProcessTap,
}

/// The 14.2+ tap functions, when this system has them.
static TAP_FNS: LazyLock<Option<TapFns>> = LazyLock::new(|| {
    // SAFETY: dlsym with RTLD_DEFAULT and NUL-terminated names; the
    // pointers are only transmuted to the signatures the SDK declares.
    unsafe {
        let create = libc::dlsym(
            libc::RTLD_DEFAULT,
            c"AudioHardwareCreateProcessTap".as_ptr(),
        );
        let destroy = libc::dlsym(
            libc::RTLD_DEFAULT,
            c"AudioHardwareDestroyProcessTap".as_ptr(),
        );
        if create.is_null() || destroy.is_null() {
            return None;
        }
        Some(TapFns {
            create: std::mem::transmute::<*mut c_void, CreateProcessTap>(create),
            destroy: std::mem::transmute::<*mut c_void, DestroyProcessTap>(destroy),
        })
    }
});

fn tap_fns() -> Option<TapFns> {
    *TAP_FNS
}

fn tap_description_class() -> Option<&'static AnyClass> {
    AnyClass::get(c"CATapDescription")
}

pub(super) fn supported() -> bool {
    tap_fns().is_some() && tap_description_class().is_some()
}

/// An OSStatus as its four-character code when it is one, else the number.
fn status_text(status: OSStatus) -> String {
    let bytes = (status as u32).to_be_bytes();
    if bytes.iter().all(|b| b.is_ascii_graphic() || *b == b' ') {
        format!("'{}'", String::from_utf8_lossy(&bytes))
    } else {
        status.to_string()
    }
}

fn check(status: OSStatus, what: &str) -> Result<(), String> {
    if status == 0 {
        Ok(())
    } else {
        Err(format!("{what} failed ({})", status_text(status)))
    }
}

fn address(selector: u32, scope: u32) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress {
        selector,
        scope,
        element: ELEMENT_MAIN,
    }
}

/// Reads a fixed-size property.
///
/// # Safety
/// `T` must be the property's C type.
unsafe fn property<T: Copy>(
    object: AudioObjectID,
    selector: u32,
    scope: u32,
) -> Result<T, OSStatus> {
    let addr = address(selector, scope);
    let mut value = std::mem::MaybeUninit::<T>::uninit();
    let mut size = std::mem::size_of::<T>() as u32;
    let status = AudioObjectGetPropertyData(
        object,
        &addr,
        0,
        std::ptr::null(),
        &mut size,
        value.as_mut_ptr().cast(),
    );
    if status != 0 {
        return Err(status);
    }
    if size as usize != std::mem::size_of::<T>() {
        return Err(-1);
    }
    Ok(value.assume_init())
}

/// The default output device and its UID.
fn default_output() -> Result<(AudioObjectID, Retained<NSString>), String> {
    // SAFETY: 'dOut' is an AudioObjectID; 'uid ' is a CFStringRef the
    // caller owns, which `Retained::from_raw` takes over (CFString and
    // NSString are toll-free bridged).
    unsafe {
        let device: AudioObjectID = property(SYSTEM_OBJECT, DEFAULT_OUTPUT_DEVICE, SCOPE_GLOBAL)
            .map_err(|s| {
                format!(
                    "Reading the default output device failed ({})",
                    status_text(s)
                )
            })?;
        if device == 0 {
            return Err("There is no audio output device".into());
        }
        let uid: *mut c_void = property(device, DEVICE_UID, SCOPE_GLOBAL).map_err(|s| {
            format!(
                "Reading the output device's UID failed ({})",
                status_text(s)
            )
        })?;
        let uid =
            Retained::from_raw(uid.cast::<NSString>()).ok_or("The output device has no UID")?;
        Ok((device, uid))
    }
}

/// Reads a `u32` property, 0 when the device doesn't have it.
fn frames_property(object: AudioObjectID, selector: u32, scope: u32) -> f64 {
    // SAFETY: latency, safety offset and buffer size are all UInt32.
    unsafe { property::<u32>(object, selector, scope) }.map_or(0.0, f64::from)
}

/// The device's first output stream.
fn first_output_stream(device: AudioObjectID) -> Option<AudioObjectID> {
    let addr = address(STREAMS, SCOPE_OUTPUT);
    let mut size = 0u32;
    // SAFETY: 'stm#' is an array of AudioObjectIDs, read into a buffer of
    // the size the property reports.
    unsafe {
        if AudioObjectGetPropertyDataSize(device, &addr, 0, std::ptr::null(), &mut size) != 0 {
            return None;
        }
        let mut ids = vec![0 as AudioObjectID; size as usize / 4];
        if ids.is_empty()
            || AudioObjectGetPropertyData(
                device,
                &addr,
                0,
                std::ptr::null(),
                &mut size,
                ids.as_mut_ptr().cast(),
            ) != 0
        {
            return None;
        }
        ids.first().copied()
    }
}

/// How much later the tapped audio is heard than the tap's input timestamp
/// says, in ns; negative, as a rule, since the stamp comes late.
///
/// The stamp is when the aggregate takes the audio in: its input safety
/// offset and latency, plus the playing app's own I/O buffer, plus
/// `TAP_EXTRA_NS` after the app handed the audio to the output, which then
/// plays it after its own latency. Another process's buffer size can't be
/// read; apps mostly keep the device's default, which is this process's
/// own. Against clicks timed by their output timestamps (headphones and
/// BlackHole, app buffers of 128–2048 frames) this lands within 1.5 ms.
fn heard_shift_ns(aggregate: AudioObjectID, output: AudioObjectID, rate: f64) -> f64 {
    let taken_in = frames_property(aggregate, SAFETY_OFFSET, SCOPE_INPUT)
        + frames_property(aggregate, LATENCY, SCOPE_INPUT)
        + frames_property(output, BUFFER_FRAME_SIZE, SCOPE_GLOBAL);
    let played_out = frames_property(output, LATENCY, SCOPE_OUTPUT)
        + first_output_stream(output).map_or(0.0, |s| frames_property(s, LATENCY, SCOPE_GLOBAL));
    (played_out - taken_in) / rate * 1e9 - TAP_EXTRA_NS
}

/// Channel counts of a device's input buffers, in IOProc order.
fn input_layout(device: AudioObjectID) -> Vec<u32> {
    let addr = address(STREAM_CONFIGURATION, SCOPE_INPUT);
    let mut size = 0u32;
    // SAFETY: the buffer is sized and 8-byte aligned for an AudioBufferList
    // of `size` bytes, as the property reports.
    unsafe {
        if AudioObjectGetPropertyDataSize(device, &addr, 0, std::ptr::null(), &mut size) != 0
            || size == 0
        {
            return Vec::new();
        }
        let mut storage = vec![0u64; (size as usize).div_ceil(8)];
        if AudioObjectGetPropertyData(
            device,
            &addr,
            0,
            std::ptr::null(),
            &mut size,
            storage.as_mut_ptr().cast(),
        ) != 0
        {
            return Vec::new();
        }
        let list = &*(storage.as_ptr() as *const AudioBufferList);
        let buffers =
            std::slice::from_raw_parts(list.buffers.as_ptr(), list.number_buffers as usize);
        buffers.iter().map(|b| b.channels).collect()
    }
}

/// What the IOProc needs. Owned by a `Tap`; the IOProc gets a raw pointer.
struct IoCtx {
    feed: Feed,
    channels: u16,
    rate: u32,
    generation: u32,
    /// The tap's buffers are the last `tap_buffers` of the aggregate's
    /// input: the main sub-device's own inputs (a headset mic) come first.
    tap_buffers: usize,
    interleaved: bool,
    /// Moves the tap's timestamps to when the audio is heard (`heard_shift_ns`).
    heard_shift_ticks: i64,
}

/// Runs on Core Audio's real-time thread: only copies samples into the ring.
unsafe extern "C" fn io_proc(
    _device: AudioObjectID,
    now: *const AudioTimeStamp,
    input: *const AudioBufferList,
    input_time: *const AudioTimeStamp,
    _output: *mut AudioBufferList,
    _output_time: *const AudioTimeStamp,
    client_data: *mut c_void,
) -> OSStatus {
    if input.is_null() || client_data.is_null() {
        return 0;
    }
    // SAFETY: `client_data` is the `IoCtx` this IOProc was created with; it
    // outlives the IOProc (freed only after AudioDeviceDestroyIOProcID), and
    // Core Audio calls one IOProc at a time.
    let ctx = &mut *(client_data as *mut IoCtx);
    let list = &*input;
    let buffers = std::slice::from_raw_parts(list.buffers.as_ptr(), list.number_buffers as usize);
    if buffers.len() < ctx.tap_buffers {
        return 0;
    }
    let tap = &buffers[buffers.len() - ctx.tap_buffers..];

    let host_time = if !input_time.is_null() && (*input_time).flags & TIMESTAMP_HOST_TIME_VALID != 0
    {
        (*input_time).host_time
    } else if !now.is_null() {
        (*now).host_time
    } else {
        return 0;
    };
    let host_time = host_time.saturating_add_signed(ctx.heard_shift_ticks);

    let channels = ctx.channels as usize;
    let header = |frames: usize| ChunkHeader {
        host_time,
        frames: frames as u32,
        channels: ctx.channels,
        rate: ctx.rate,
        generation: ctx.generation,
    };

    if ctx.interleaved {
        let buffer = &tap[0];
        if buffer.data.is_null() {
            return 0;
        }
        let samples = std::slice::from_raw_parts(
            buffer.data as *const f32,
            buffer.data_byte_size as usize / 4,
        );
        let frames = samples.len() / channels;
        let header = header(frames);
        ctx.feed
            .push(header, samples[..frames * channels].iter().copied());
    } else {
        let mut planes: [&[f32]; MAX_PLANES] = [&[]; MAX_PLANES];
        let mut frames = usize::MAX;
        for (plane, buffer) in planes.iter_mut().zip(tap) {
            if buffer.data.is_null() {
                return 0;
            }
            *plane = std::slice::from_raw_parts(
                buffer.data as *const f32,
                buffer.data_byte_size as usize / 4,
            );
            frames = frames.min(plane.len());
        }
        let header = header(frames);
        let planes = &planes[..channels];
        ctx.feed.push(
            header,
            (0..frames * channels).map(|i| planes[i % channels][i / channels]),
        );
    }
    0
}

/// A running tap: the tap, its aggregate device and the IOProc on it.
struct Tap {
    fns: TapFns,
    tap: AudioObjectID,
    aggregate: AudioObjectID,
    proc_id: AudioDeviceIOProcID,
    ctx: *mut IoCtx,
}

impl Tap {
    /// Builds and starts a tap. On failure the feed comes back for the next try.
    fn build(fns: TapFns, feed: Feed, generation: u32) -> Result<(Tap, f64), (String, Feed)> {
        let mut partial = Partial {
            fns,
            tap: 0,
            aggregate: 0,
        };
        match partial.build(feed, generation) {
            Ok(built) => Ok(built),
            Err((e, feed)) => {
                partial.destroy();
                Err((e, feed))
            }
        }
    }

    /// Stops and frees everything in reverse order, returning the feed.
    fn teardown(self) -> Feed {
        // SAFETY: the ids came from the matching create calls; once
        // AudioDeviceStop and AudioDeviceDestroyIOProcID return, the IOProc
        // no longer runs, so its context can be reclaimed.
        unsafe {
            AudioDeviceStop(self.aggregate, self.proc_id);
            AudioDeviceDestroyIOProcID(self.aggregate, self.proc_id);
            let ctx = Box::from_raw(self.ctx);
            AudioHardwareDestroyAggregateDevice(self.aggregate);
            (self.fns.destroy)(self.tap);
            ctx.feed
        }
    }
}

/// A tap being built: what exists so far, so a failure can undo it.
struct Partial {
    fns: TapFns,
    tap: AudioObjectID,
    aggregate: AudioObjectID,
}

impl Partial {
    fn destroy(&mut self) {
        // SAFETY: only ids returned by the create calls are non-zero.
        unsafe {
            if self.aggregate != 0 {
                AudioHardwareDestroyAggregateDevice(self.aggregate);
            }
            if self.tap != 0 {
                (self.fns.destroy)(self.tap);
            }
        }
    }

    fn build(&mut self, feed: Feed, generation: u32) -> Result<(Tap, f64), (String, Feed)> {
        let prepared = match self.prepare() {
            Ok(prepared) => prepared,
            Err(e) => return Err((e, feed)),
        };
        let (format, rate, tap_buffers, heard_shift_ns) = prepared;
        let interleaved = format.format_flags & FORMAT_FLAG_NON_INTERLEAVED == 0;
        let ctx = Box::into_raw(Box::new(IoCtx {
            feed,
            channels: format.channels_per_frame as u16,
            rate: rate.round() as u32,
            generation,
            tap_buffers,
            interleaved,
            heard_shift_ticks: ns_to_ticks(heard_shift_ns).round() as i64,
        }));

        let mut proc_id: AudioDeviceIOProcID = None;
        // SAFETY: `ctx` stays valid until the IOProc is destroyed (in
        // `Tap::teardown`, or just below on failure). Creating and starting
        // the IOProc can wait on the permission prompt; the caller waits for
        // this thread with a timeout.
        unsafe {
            let status =
                AudioDeviceCreateIOProcID(self.aggregate, io_proc, ctx.cast(), &mut proc_id);
            if status != 0 || proc_id.is_none() {
                let ctx = Box::from_raw(ctx);
                return Err((
                    format!(
                        "Creating the capture callback failed ({})",
                        status_text(status)
                    ),
                    ctx.feed,
                ));
            }
            let status = AudioDeviceStart(self.aggregate, proc_id);
            if status != 0 {
                AudioDeviceDestroyIOProcID(self.aggregate, proc_id);
                let ctx = Box::from_raw(ctx);
                return Err((
                    format!("Starting the capture failed ({})", status_text(status)),
                    ctx.feed,
                ));
            }
        }

        let tap = Tap {
            fns: self.fns,
            tap: self.tap,
            aggregate: self.aggregate,
            proc_id,
            ctx,
        };
        Ok((tap, rate))
    }

    /// Creates the tap and the aggregate device. Returns the tap's format,
    /// the rate the IOProc runs at, how many input buffers are the tap's,
    /// and the shift from tap timestamps to heard time.
    fn prepare(&mut self) -> Result<(AudioStreamBasicDescription, f64, usize, f64), String> {
        let class = tap_description_class().ok_or("CATapDescription is unavailable")?;
        let exclude = NSArray::<NSNumber>::new();
        // SAFETY: CATapDescription's initialiser and setters as declared in
        // CoreAudio/CATapDescription.h (14.2+, checked by `supported`).
        let (description, tap_uid) = unsafe {
            let alloc: Allocated<AnyObject> = msg_send![class, alloc];
            let description: Option<Retained<AnyObject>> =
                msg_send![alloc, initMonoGlobalTapButExcludeProcesses: &*exclude];
            let description = description.ok_or("Creating the tap description failed")?;
            let _: () = msg_send![&*description, setPrivate: true];
            let _: () = msg_send![&*description, setMuteBehavior: CA_TAP_UNMUTED];
            let uuid: Retained<NSUUID> = msg_send![&*description, UUID];
            (description, uuid.UUIDString())
        };

        // SAFETY: the description is a CATapDescription; the tap id is an out-parameter.
        let status =
            unsafe { (self.fns.create)(Retained::as_ptr(&description).cast_mut(), &mut self.tap) };
        check(status, "Creating the system audio tap")?;
        if self.tap == 0 {
            return Err("Creating the system audio tap returned no tap".into());
        }

        // SAFETY: 'tfmt' is an AudioStreamBasicDescription.
        let format: AudioStreamBasicDescription =
            unsafe { property(self.tap, TAP_FORMAT, SCOPE_GLOBAL) }
                .map_err(|s| format!("Reading the tap's format failed ({})", status_text(s)))?;
        if format.format_id != FORMAT_LINEAR_PCM
            || format.format_flags & FORMAT_FLAG_FLOAT == 0
            || format.bits_per_channel != 32
            || format.channels_per_frame == 0
            || format.channels_per_frame as usize > MAX_PLANES
        {
            return Err(format!(
                "Unexpected tap format: {} channels, {} bits, flags {:#x}",
                format.channels_per_frame, format.bits_per_channel, format.format_flags
            ));
        }

        let (output, output_uid) = default_output()?;
        let aggregate_uid = NSUUID::new().UUIDString();
        let yes = NSNumber::new_bool(true);
        let no = NSNumber::new_bool(false);
        let key = NSString::from_str;
        let sub_device =
            NSDictionary::<NSString, AnyObject>::from_slices(&[&*key("uid")], &[&*output_uid]);
        let sub_tap = NSDictionary::<NSString, AnyObject>::from_slices(
            &[&*key("uid"), &*key("drift")],
            &[&*tap_uid, &*yes],
        );
        let sub_devices = NSArray::from_slice(&[&*sub_device]);
        let taps = NSArray::from_slice(&[&*sub_tap]);
        let name = key("Herzies Live");
        let composition = NSDictionary::<NSString, AnyObject>::from_slices(
            &[
                &*key("name"),
                &*key("uid"),
                &*key("master"),
                &*key("private"),
                &*key("stacked"),
                &*key("tapautostart"),
                &*key("subdevices"),
                &*key("taps"),
            ],
            &[
                &*name,
                &*aggregate_uid,
                &*output_uid,
                &*yes,
                &*no,
                // With auto-start the first AudioDeviceStart waits until
                // some process plays audio; capture may well start in
                // silence, and the start already waits on the permission
                // prompt, so the tap starts right away instead.
                &*no,
                &*sub_devices,
                &*taps,
            ],
        );

        // SAFETY: NSDictionary is toll-free bridged to CFDictionaryRef.
        let status = unsafe {
            AudioHardwareCreateAggregateDevice(
                Retained::as_ptr(&composition).cast(),
                &mut self.aggregate,
            )
        };
        check(status, "Creating the capture device")?;
        if self.aggregate == 0 {
            return Err("Creating the capture device returned no device".into());
        }

        // The IOProc runs at the aggregate's rate, which is the main
        // sub-device's; drift compensation resamples the tap to it.
        // SAFETY: 'nsrt' is a Float64.
        let rate = unsafe { property::<f64>(self.aggregate, NOMINAL_SAMPLE_RATE, SCOPE_GLOBAL) }
            .ok()
            .filter(|r| *r > 0.0)
            .unwrap_or(format.sample_rate);
        let tap_buffers = if format.format_flags & FORMAT_FLAG_NON_INTERLEAVED != 0 {
            format.channels_per_frame as usize
        } else {
            1
        };
        let heard_shift_ns = heard_shift_ns(self.aggregate, output, rate);
        log::info!(
            "Live capture: tap {} Hz × {} ch (flags {:#x}), aggregate {} Hz, input buffers {:?}, heard {:+.1} ms from stamps",
            format.sample_rate,
            format.channels_per_frame,
            format.format_flags,
            rate,
            input_layout(self.aggregate),
            heard_shift_ns / 1e6
        );
        Ok((format, rate, tap_buffers, heard_shift_ns))
    }
}

enum Ctl {
    Rebuild,
    Stop,
}

/// Core Audio calls this on its own thread when the default output device
/// changes; the supervisor does the rebuild.
unsafe extern "C" fn on_default_output_changed(
    _object: AudioObjectID,
    _count: u32,
    _addresses: *const AudioObjectPropertyAddress,
    client_data: *mut c_void,
) -> OSStatus {
    // SAFETY: `client_data` is the supervisor's boxed sender, freed only
    // after the listener is removed.
    let ctl = &*(client_data as *const mpsc::Sender<Ctl>);
    let _ = ctl.send(Ctl::Rebuild);
    0
}

/// The default-output listener, removed on drop.
struct DeviceListener {
    ctl: *mut mpsc::Sender<Ctl>,
}

impl DeviceListener {
    fn add(ctl: mpsc::Sender<Ctl>) -> Option<Self> {
        let ctl = Box::into_raw(Box::new(ctl));
        let addr = address(DEFAULT_OUTPUT_DEVICE, SCOPE_GLOBAL);
        // SAFETY: the listener's client data is `ctl`, live until `drop`.
        let status = unsafe {
            AudioObjectAddPropertyListener(
                SYSTEM_OBJECT,
                &addr,
                on_default_output_changed,
                ctl.cast(),
            )
        };
        if status != 0 {
            log::warn!(
                "Live capture: can't follow output device changes ({})",
                status_text(status)
            );
            // SAFETY: not registered, so nothing else holds it.
            drop(unsafe { Box::from_raw(ctl) });
            return None;
        }
        Some(DeviceListener { ctl })
    }
}

impl Drop for DeviceListener {
    fn drop(&mut self) {
        let addr = address(DEFAULT_OUTPUT_DEVICE, SCOPE_GLOBAL);
        // SAFETY: removes the registration made in `add`, then frees its data.
        unsafe {
            AudioObjectRemovePropertyListener(
                SYSTEM_OBJECT,
                &addr,
                on_default_output_changed,
                self.ctl.cast(),
            );
            drop(Box::from_raw(self.ctl));
        }
    }
}

/// The capture's control thread: builds the tap, rebuilds it when the
/// default output device changes, and tears it down on stop.
fn supervise(
    fns: TapFns,
    feed: Feed,
    ctl_tx: mpsc::Sender<Ctl>,
    ctl: mpsc::Receiver<Ctl>,
    ready: mpsc::Sender<Result<f64, String>>,
) {
    let _listener = DeviceListener::add(ctl_tx);
    let mut generation = 0;
    let mut current = match Tap::build(fns, feed, generation) {
        Ok((tap, rate)) => {
            let _ = ready.send(Ok(rate));
            Some(tap)
        }
        Err((e, _)) => {
            let _ = ready.send(Err(e));
            return;
        }
    };
    let mut spare: Option<Feed> = None;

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
                // Let a burst of device notifications settle into one rebuild.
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
                let feed = match current.take() {
                    Some(tap) => tap.teardown(),
                    None => match spare.take() {
                        Some(feed) => feed,
                        None => break,
                    },
                };
                generation += 1;
                match Tap::build(fns, feed, generation) {
                    Ok((tap, rate)) => {
                        log::info!("Live capture: rebuilt for the new output device at {rate} Hz");
                        current = Some(tap);
                    }
                    Err((e, feed)) => {
                        log::warn!("Live capture: rebuild failed, retrying: {e}");
                        spare = Some(feed);
                    }
                }
            }
            Some(Ctl::Stop) | None => break,
        }
    }

    if let Some(tap) = current.take() {
        drop(tap.teardown());
    }
}

/// The macOS capture backend; dropping it stops the tap and joins its thread.
pub(super) struct Backend {
    ctl: mpsc::Sender<Ctl>,
    thread: Option<JoinHandle<()>>,
}

impl Backend {
    pub(super) fn start(feed: Feed) -> Result<(Backend, f64), String> {
        let fns = tap_fns().ok_or("Capturing system audio needs macOS 14.2 or later")?;
        if tap_description_class().is_none() {
            return Err("Capturing system audio needs macOS 14.2 or later".into());
        }
        let (ctl_tx, ctl_rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::channel();
        let listener_tx = ctl_tx.clone();
        let thread = std::thread::Builder::new()
            .name("live-capture-coreaudio".into())
            .spawn(move || supervise(fns, feed, listener_tx, ctl_rx, ready_tx))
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
                // The tap is still waiting, most likely on the permission
                // prompt. The thread is left to finish: it reads this stop
                // as soon as the wait ends, and tears down.
                let _ = ctl_tx.send(Ctl::Stop);
                Err("System audio capture didn't start in time. Allow Herzies under System Settings → Privacy & Security → Screen & System Audio Recording, then try again.".into())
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
