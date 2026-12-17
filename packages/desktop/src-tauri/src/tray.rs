use crate::state::SharedState;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
#[cfg(not(target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
#[cfg(target_os = "macos")]
use tauri::ActivationPolicy;
use tauri::{
    tray::TrayIconBuilder, AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize,
};

/// Tracks current connectivity state to avoid redundant updates.
static IS_CONNECTED: AtomicBool = AtomicBool::new(true);

/// Whether the window is currently visible to the user. Background loops
/// read this to throttle polling when the user can't see the result.
static WINDOW_VISIBLE: AtomicBool = AtomicBool::new(false);

/// Whether the page itself says it's on screen (document.visibility +
/// focus). The window can be minimised, covered or on another Space while
/// WINDOW_VISIBLE is still true; a suspended page queues every event we emit.
static UI_ACTIVE: AtomicBool = AtomicBool::new(true);

pub fn set_ui_active(active: bool) {
    UI_ACTIVE.store(active, Ordering::Relaxed);
}

pub fn is_ui_active() -> bool {
    UI_ACTIVE.load(Ordering::Relaxed)
}

pub fn is_window_visible() -> bool {
    WINDOW_VISIBLE.load(Ordering::Relaxed)
}

/// Whether the window has keyboard focus — narrower than visible: the
/// window stays up after the user moves on to another app. Lets loops whose
/// results only matter to someone actively looking (sync cadence) relax for
/// a window sitting in the background.
static WINDOW_FOCUSED: AtomicBool = AtomicBool::new(false);

pub fn is_window_focused() -> bool {
    WINDOW_FOCUSED.load(Ordering::Relaxed)
}

/// "Ghost mode" — while enabled, no listening is tracked (no XP, minutes, or
/// now-playing reported to the server). Session-only; resets to off on launch.
static GHOST_MODE: AtomicBool = AtomicBool::new(false);

pub fn set_ghost_mode(enabled: bool) {
    GHOST_MODE.store(enabled, Ordering::Relaxed);
}

pub fn is_ghost_mode() -> bool {
    GHOST_MODE.load(Ordering::Relaxed)
}

/// Whether the user has repositioned the window (persists saved position).
static HAS_USER_POSITION: AtomicBool = AtomicBool::new(false);
static USER_X: AtomicU64 = AtomicU64::new(0);
static USER_Y: AtomicU64 = AtomicU64::new(0);

pub const TRAY_ID: &str = "herzies-tray";

/// Herzies is a regular app while its window is up (the Dock and Cmd-Tab on
/// macOS, the taskbar and Alt-Tab on Windows), and the tray icon is its
/// listening side: a native menu saying who's logged in and what's playing,
/// with ghost mode, Open and Quit. Closing the window leaves that running.
mod menu {
    use std::sync::{Mutex, OnceLock};
    use tauri::{
        image::Image,
        menu::{CheckMenuItem, IconMenuItem, Menu, MenuItem, PredefinedMenuItem},
        AppHandle, Emitter, Wry,
    };

    pub struct Items {
        pub user: IconMenuItem<Wry>,
        pub listening: MenuItem<Wry>,
        pub ghost: CheckMenuItem<Wry>,
    }
    pub static ITEMS: OnceLock<Items> = OnceLock::new();
    /// The listening line as last set, to skip redundant updates.
    static LAST_LINE: Mutex<String> = Mutex::new(String::new());
    /// Who's logged in and whether they're online, as last shown.
    static LAST_USER: Mutex<Option<(String, bool)>> = Mutex::new(None);

    /// A filled circle, 2x for Retina: green online, grey offline.
    fn dot(online: bool) -> Image<'static> {
        const SIZE: u32 = 24;
        let (r, g, b) = if online {
            (52, 199, 89)
        } else {
            (142, 142, 147)
        };
        let mut rgba = vec![0u8; (SIZE * SIZE * 4) as usize];
        let c = (SIZE as f32 - 1.0) / 2.0;
        // Smaller than the slot: the menu draws the icon at its own size.
        let radius = 5.5;
        for y in 0..SIZE {
            for x in 0..SIZE {
                let d = ((x as f32 - c).powi(2) + (y as f32 - c).powi(2)).sqrt();
                let a = (radius + 0.5 - d).clamp(0.0, 1.0);
                let i = ((y * SIZE + x) * 4) as usize;
                rgba[i..i + 4].copy_from_slice(&[r, g, b, (a * 255.0) as u8]);
            }
        }
        Image::new_owned(rgba, SIZE, SIZE)
    }

    pub const NOT_LISTENING: &str = "Not listening";

    pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
        let user = IconMenuItem::with_id(
            app,
            "user",
            "Not logged in",
            false,
            Some(dot(false)),
            None::<&str>,
        )?;
        let listening = MenuItem::with_id(app, "listening", NOT_LISTENING, false, None::<&str>)?;
        let ghost = CheckMenuItem::with_id(
            app,
            "ghost",
            "Ghost mode (pause tracking)",
            true,
            super::is_ghost_mode(),
            None::<&str>,
        )?;
        let open = MenuItem::with_id(app, "open", "Open Herzies", true, None::<&str>)?;
        // Cmd-Q quits from anywhere in the app on macOS; Windows has no
        // such key to show.
        let quit = MenuItem::with_id(
            app,
            "quit",
            "Quit Herzies",
            true,
            cfg!(target_os = "macos").then_some("Cmd+Q"),
        )?;
        let menu = Menu::with_items(
            app,
            &[
                &user,
                &PredefinedMenuItem::separator(app)?,
                &listening,
                &PredefinedMenuItem::separator(app)?,
                &ghost,
                &PredefinedMenuItem::separator(app)?,
                &open,
                &quit,
            ],
        )?;
        *LAST_LINE.lock().unwrap() = NOT_LISTENING.to_string();
        let _ = ITEMS.set(Items {
            user,
            listening,
            ghost,
        });
        Ok(menu)
    }

    pub fn on_event(app: &AppHandle, id: &str) {
        match id {
            "open" => super::ensure_visible(app),
            "quit" => app.exit(0),
            "ghost" => {
                let enabled = !super::is_ghost_mode();
                super::set_ghost_mode(enabled);
                sync_ghost();
                // The Settings toggle follows (tauri-bridge listens).
                let _ = app.emit("ghost-mode", enabled);
            }
            _ => {}
        }
    }

    pub fn sync_ghost() {
        if let Some(items) = ITEMS.get() {
            let _ = items.ghost.set_checked(super::is_ghost_mode());
        }
    }

    pub fn set_user(name: Option<&str>, online: bool) {
        let next = (
            name.unwrap_or("Not logged in").to_string(),
            online && name.is_some(),
        );
        let mut last = LAST_USER.lock().unwrap();
        if last.as_ref() == Some(&next) {
            return;
        }
        if let Some(items) = ITEMS.get() {
            let _ = items.user.set_text(&next.0);
            let _ = items.user.set_icon(Some(dot(next.1)));
        }
        *last = Some(next);
    }

    pub fn set_line(line: String) {
        let mut last = LAST_LINE.lock().unwrap();
        if *last == line {
            return;
        }
        if let Some(items) = ITEMS.get() {
            let _ = items.listening.set_text(&line);
        }
        *last = line;
    }
}

/// What the tray menu says is playing: the track, or nothing.
pub fn set_listening(track: Option<(&str, &str)>) {
    menu::set_line(match track {
        Some((title, artist)) => format!("Listening to {title} — {artist}"),
        None => menu::NOT_LISTENING.to_string(),
    });
}

/// Who the tray menu says is logged in, with a green dot while they're
/// online (connected to the server), grey otherwise.
pub fn set_user(name: Option<&str>) {
    menu::set_user(name, IS_CONNECTED.load(Ordering::Relaxed));
}

/// Keep the tray menu's ghost-mode tick in step with Settings.
pub fn sync_ghost_menu() {
    menu::sync_ghost();
}

/// Hide the window but keep the app (and its listening) running, as closing
/// it does. Its Dock icon (macOS) or taskbar button (Windows) goes too,
/// until the window comes back.
pub fn close_to_tray(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        hide_window(app, &window);
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Herzies")
        .menu(&menu::build(app)?)
        .on_menu_event(|app, event| menu::on_event(app, event.id().as_ref()));

    // The tray icon: a white herzie. On macOS it's a template image, so the
    // menu bar tints it to match. Connectivity shows in the tooltip (see
    // `set_connected`). tray-icon draws it at 1 px per point, shrunk to the
    // 22pt menu bar: tray@2x.png is 46x44 with 4px of empty space above and
    // below, so the herzie lands at 18pt, sharp on Retina. Don't trim it. A
    // click opens the menu, as a menu-bar icon's does.
    #[cfg(target_os = "macos")]
    {
        let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray@2x.png"))?;
        builder = builder.icon_templated(icon).show_menu_on_left_click(true);
    }
    #[cfg(windows)]
    {
        let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-32.png"))?;
        builder = builder.icon(icon);
    }
    // Windows' way: a click brings the window up, the menu is a right-click.
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder
            .show_menu_on_left_click(false)
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    ensure_visible(tray.app_handle());
                }
            });
    }

    builder.build(app)?;
    Ok(())
}

/// Snapshot the current AppState and broadcast it to the frontend. Used
/// from window-visibility transitions where we want the UI to refresh
/// without waiting for the next sync tick.
fn emit_state_update(app: &AppHandle) {
    if let Some(state) = app.try_state::<SharedState>() {
        let app_state = {
            let s = state.lock().unwrap();
            s.to_app_state(env!("CARGO_PKG_VERSION"))
        };
        let _ = app.emit("state-update", &app_state);
    }
}

/// Reflect connectivity state in the tray's tooltip.
pub fn set_connected(app: &AppHandle, connected: bool) {
    let was_connected = IS_CONNECTED.swap(connected, Ordering::Relaxed);
    if was_connected == connected {
        return;
    }

    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };

    let tooltip = if connected {
        "Herzies"
    } else {
        "Herzies (offline)"
    };
    let _ = tray.set_tooltip(Some(tooltip));
}

pub fn ensure_visible(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if !window.is_visible().unwrap_or(true) {
        show_window(app, &window);
        return;
    }
    // Up, but minimised (to the Dock or the taskbar): back as it was.
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    let _ = window.set_focus();
}

fn show_window(app: &AppHandle, window: &tauri::WebviewWindow) {
    WINDOW_VISIBLE.store(true, Ordering::Relaxed);
    let _ = app.emit("window-visible", true);
    // Re-emit state so the UI picks up the freshly-derived is_connected
    // (and any other state that changed while hidden) without having to
    // wait up to 60s for the next sync_tick.
    emit_state_update(app);
    // Back in the Dock, so the app can take focus (macOS). On Windows the
    // taskbar button comes and goes with the window itself.
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(ActivationPolicy::Regular);

    // Where it stood when it was closed, else the middle of the screen. That
    // spot may be on a display that has since been disconnected, so only if
    // the window would still land on a connected monitor.
    let pos = HAS_USER_POSITION
        .load(Ordering::Relaxed)
        .then(|| {
            PhysicalPosition::new(
                USER_X.load(Ordering::Relaxed) as i32,
                USER_Y.load(Ordering::Relaxed) as i32,
            )
        })
        .filter(|p| is_on_screen(window, *p));
    match pos {
        Some(p) => {
            let _ = window.set_position(p);
        }
        None => {
            // The saved spot is gone (e.g. external monitor unplugged) — forget it.
            HAS_USER_POSITION.store(false, Ordering::Relaxed);
            let _ = window.center();
        }
    }

    let _ = window.show();
    let _ = window.set_focus();
}

/// Give the borderless main window native macOS corners. macOS only rounds
/// (and shadows) titled windows, so turn the title bar on but make it
/// invisible: transparent overlay, no title text, no native buttons. The
/// window buttons are drawn by the top bar instead (TitleBar.tsx), where the
/// green one can toggle the small and big window.
#[cfg(target_os = "macos")]
pub fn use_native_corners(window: &tauri::WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowButton, NSWindowStyleMask, NSWindowTitleVisibility};

    // Set the style straight on the NSWindow: Tauri's set_decorations /
    // set_title_bar_style leave the native title bar and buttons showing.
    let window = window.clone();
    // AppKit calls must run on the main thread.
    let _ = window.clone().run_on_main_thread(move || {
        let Ok(ptr) = window.ns_window() else { return };
        // SAFETY: Tauri hands back the live NSWindow for this webview window,
        // and we're on the main thread.
        let ns_window = unsafe { &*(ptr as *const NSWindow) };
        ns_window.setStyleMask(
            ns_window.styleMask()
                | NSWindowStyleMask::Titled
                | NSWindowStyleMask::FullSizeContentView,
        );
        ns_window.setTitlebarAppearsTransparent(true);
        ns_window.setTitleVisibility(NSWindowTitleVisibility::Hidden);
        for kind in [
            NSWindowButton::CloseButton,
            NSWindowButton::MiniaturizeButton,
            NSWindowButton::ZoomButton,
        ] {
            if let Some(button) = ns_window.standardWindowButton(kind) {
                button.setHidden(true);
            }
        }
    });
}

/// Whether a window placed at `pos` would have its center on a connected
/// monitor. Fails open if the monitor list can't be read.
fn is_on_screen(window: &tauri::WebviewWindow, pos: PhysicalPosition<i32>) -> bool {
    let Ok(monitors) = window.available_monitors() else {
        return true;
    };
    let (w, h) = window
        .outer_size()
        .map(|s| (s.width as i32, s.height as i32))
        .unwrap_or((0, 0));
    let (cx, cy) = (pos.x + w / 2, pos.y + h / 2);
    monitors.iter().any(|m| {
        let mp = m.position();
        let ms = m.size();
        cx >= mp.x && cx < mp.x + ms.width as i32 && cy >= mp.y && cy < mp.y + ms.height as i32
    })
}

fn hide_window(app: &AppHandle, window: &tauri::WebviewWindow) {
    // Save window position before hiding so we can restore it
    if let Ok(pos) = window.outer_position() {
        USER_X.store(pos.x as u64, Ordering::Relaxed);
        USER_Y.store(pos.y as u64, Ordering::Relaxed);
        HAS_USER_POSITION.store(true, Ordering::Relaxed);
    }
    WINDOW_VISIBLE.store(false, Ordering::Relaxed);
    WINDOW_FOCUSED.store(false, Ordering::Relaxed);
    // The page pauses the Town and its animations on this (useWindowVisible),
    // not only on the browser's own idea of hidden.
    let _ = app.emit("window-visible", false);
    let _ = window.hide();
    // Out of the Dock (macOS); on Windows a hidden window has no taskbar
    // button anyway.
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(ActivationPolicy::Accessory);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// Called when the window gains focus — checks for deep links.
pub fn on_focus(app: &AppHandle) {
    // Focus implies the window is on-screen; covers dev mode where show_window isn't used.
    WINDOW_VISIBLE.store(true, Ordering::Relaxed);
    WINDOW_FOCUSED.store(true, Ordering::Relaxed);
    // Same rationale as in show_window: refresh derived state (connectivity,
    // multipliers, etc.) immediately on re-focus.
    emit_state_update(app);
    // Check for pending deep link
    if let Ok(mut dl) = app.state::<crate::PendingDeepLink>().0.lock() {
        if let Some(item_id) = dl.take() {
            let _ = app.emit("deep-link", item_id);
        }
    }
}

/// Called when the window loses focus. It stays up, as a regular app's
/// window does.
pub fn on_blur() {
    WINDOW_FOCUSED.store(false, Ordering::Relaxed);
}

/// The big window, in logical pixels (capped to the screen), and the app's
/// usual small one (tauri.conf.json).
/// Both include the 28px top bar (TitleBar.tsx).
const BIG_SIZE: (f64, f64) = (1024.0, 728.0);
const SMALL_SIZE: (f64, f64) = (380.0, 548.0);
/// How far the big window keeps in from the screen's usable edges.
const SCREEN_MARGIN: f64 = 24.0;

/// Whether the window is at the big size, and where the small one stood
/// before it grew (to put it back there).
/// The app opens small (tauri.conf.json), unless the player picked the big
/// one (open_big_window, at launch).
static WINDOW_BIG: AtomicBool = AtomicBool::new(false);
static SMALL_X: AtomicI64 = AtomicI64::new(0);
static SMALL_Y: AtomicI64 = AtomicI64::new(0);
/// Whether SMALL_X/Y hold where the small window stood. Not before it's
/// first grown: opening big, there's no small spot yet.
static HAS_SMALL_POS: AtomicBool = AtomicBool::new(false);

/// The big size, in physical pixels, no bigger than the screen allows (nor
/// smaller than the window already is).
fn big_size(window: &tauri::WebviewWindow, at_least: PhysicalSize<u32>) -> (i32, i32) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let margin = (SCREEN_MARGIN * scale) as i32;
    let mut w = (BIG_SIZE.0 * scale) as i32;
    let mut h = (BIG_SIZE.1 * scale) as i32;
    if let Some(a) = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| *m.work_area())
    {
        w = w
            .min(a.size.width as i32 - 2 * margin)
            .max(at_least.width as i32);
        h = h
            .min(a.size.height as i32 - 2 * margin)
            .max(at_least.height as i32);
    }
    (w, h)
}

/// At launch, before the window's first shown: the big size, if that's the
/// player's pick (storage::load_big_window). Where it stands is show_window's.
pub fn open_big_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(size) = window.outer_size() else {
        return;
    };
    WINDOW_BIG.store(true, Ordering::Relaxed);
    let (w, h) = big_size(&window, size);
    let _ = window.set_size(PhysicalSize::new(w as u32, h as u32));
}

/// Grow the window to the big size, or shrink it back. Growing keeps its top
/// edge, centres it where it was and keeps it all on the screen it's on;
/// shrinking puts the small window back exactly where it was.
pub fn set_window_big(app: &AppHandle, big: bool) {
    if WINDOW_BIG.swap(big, Ordering::Relaxed) == big {
        return;
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if !big {
        // Where it stood before it grew; or, opened big, under the big one's
        // top, centred on it.
        let pos = if HAS_SMALL_POS.load(Ordering::Relaxed) {
            Some(PhysicalPosition::new(
                SMALL_X.load(Ordering::Relaxed) as i32,
                SMALL_Y.load(Ordering::Relaxed) as i32,
            ))
        } else {
            match (window.outer_position(), window.outer_size()) {
                (Ok(p), Ok(s)) => {
                    let scale = window.scale_factor().unwrap_or(1.0);
                    let w = (SMALL_SIZE.0 * scale) as i32;
                    Some(PhysicalPosition::new(p.x + s.width as i32 / 2 - w / 2, p.y))
                }
                _ => None,
            }
        };
        let _ = window.set_size(LogicalSize::new(SMALL_SIZE.0, SMALL_SIZE.1));
        if let Some(pos) = pos {
            let _ = window.set_position(pos);
        }
        return;
    }
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) else {
        return;
    };
    SMALL_X.store(pos.x as i64, Ordering::Relaxed);
    SMALL_Y.store(pos.y as i64, Ordering::Relaxed);
    HAS_SMALL_POS.store(true, Ordering::Relaxed);
    let scale = window.scale_factor().unwrap_or(1.0);
    let area = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| *m.work_area());
    let margin = (SCREEN_MARGIN * scale) as i32;
    let (w, h) = big_size(&window, size);
    // Same top, same centre, then nudged back onto the screen.
    let mut x = pos.x + size.width as i32 / 2 - w / 2;
    let mut y = pos.y;
    if let Some(a) = &area {
        let (ax, ay) = (a.position.x, a.position.y);
        let (aw, ah) = (a.size.width as i32, a.size.height as i32);
        x = x.clamp(ax + margin, (ax + aw - margin - w).max(ax + margin));
        y = y.clamp(ay + margin, (ay + ah - margin - h).max(ay + margin));
    }
    let _ = window.set_size(PhysicalSize::new(w as u32, h as u32));
    let _ = window.set_position(PhysicalPosition::new(x, y));
}
