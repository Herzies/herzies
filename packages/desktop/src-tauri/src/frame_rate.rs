//! The webview at the display's own refresh rate. On macOS 13–15 WKWebView
//! holds `requestAnimationFrame` to 60 fps even on a 120 Hz ProMotion
//! display, so the Town's camera ran at half the rate of everything else on
//! screen. WebKit's switch for that (`PreferPageRenderingUpdatesNear60FPS
//! Enabled`, on by default) is a private feature flag: it's reached through
//! `[WKPreferences _features]` and `-[WKPreferences _setEnabled:forFeature:]`,
//! as Safari's own Feature Flags menu does. macOS 26 dropped the cap, and
//! there the flag does nothing.
//!
//! Private API: fine outside the Mac App Store (the app already uses
//! `macos-private-api`), and checked before use, so a WebKit without it
//! leaves the webview at 60 fps rather than crashing.

use std::ffi::{c_char, CStr};

use objc2::msg_send;
use objc2::runtime::{AnyClass, AnyObject};
use objc2::sel;

const FEATURE: &[u8] = b"PreferPageRenderingUpdatesNear60FPSEnabled";

/// Let the window's webview render at the display's refresh rate.
pub fn unlock(window: &tauri::WebviewWindow) {
    let result = window.with_webview(|webview| {
        // SAFETY: on macOS `inner()` is the window's live WKWebView, and
        // `with_webview` runs this on the main thread.
        if unsafe { disable_60fps_cap(webview.inner().cast()) } {
            log::info!("webview: 60 fps cap off, rendering at the display's rate");
        } else {
            log::warn!("webview: couldn't turn the 60 fps cap off (WebKit without the flag)");
        }
    });
    if let Err(e) = result {
        log::warn!("webview: couldn't reach the webview to lift its 60 fps cap: {e}");
    }
}

/// Turns WebKit's "near 60 fps" preference off for `webview`'s preferences.
/// Whether it was found and set.
///
/// # Safety
/// `webview` must be a live `WKWebView`, and this must run on the main
/// thread.
unsafe fn disable_60fps_cap(webview: *mut AnyObject) -> bool {
    let Some(webview) = (unsafe { webview.as_ref() }) else {
        return false;
    };
    let config: *mut AnyObject = unsafe { msg_send![webview, configuration] };
    let Some(config) = (unsafe { config.as_ref() }) else {
        return false;
    };
    let prefs: *mut AnyObject = unsafe { msg_send![config, preferences] };
    let Some(prefs) = (unsafe { prefs.as_ref() }) else {
        return false;
    };
    let Some(class) = AnyClass::get(c"WKPreferences") else {
        return false;
    };
    // An unknown selector raises an Objective-C exception, which can't
    // unwind through Rust: ask first.
    let lists: bool = unsafe { msg_send![class, respondsToSelector: sel!(_features)] };
    let sets: bool =
        unsafe { msg_send![prefs, respondsToSelector: sel!(_setEnabled:forFeature:)] };
    if !lists || !sets {
        return false;
    }
    let features: *mut AnyObject = unsafe { msg_send![class, _features] };
    let Some(features) = (unsafe { features.as_ref() }) else {
        return false;
    };
    let count: usize = unsafe { msg_send![features, count] };
    for i in 0..count {
        let feature: *mut AnyObject = unsafe { msg_send![features, objectAtIndex: i] };
        let Some(feature) = (unsafe { feature.as_ref() }) else {
            continue;
        };
        let key: *mut AnyObject = unsafe { msg_send![feature, key] };
        let Some(key) = (unsafe { key.as_ref() }) else {
            continue;
        };
        let utf8: *const c_char = unsafe { msg_send![key, UTF8String] };
        if utf8.is_null() || unsafe { CStr::from_ptr(utf8) }.to_bytes() != FEATURE {
            continue;
        }
        let _: () = unsafe { msg_send![prefs, _setEnabled: false, forFeature: feature] };
        return true;
    }
    false
}
