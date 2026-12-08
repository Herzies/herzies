use crate::types::{ListeningSources, NowPlayingInfo};
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "macos")]
use std::time::Duration;
#[cfg(target_os = "macos")]
use tokio::process::Command;
#[cfg(target_os = "macos")]
use tokio::time::timeout;

#[cfg(target_os = "macos")]
const MUSIC_SCRIPT: &str = r#"
if application "Music" is not running then return "NOT_RUNNING"
tell application "Music"
    if player state is not playing then return "NOT_PLAYING"
    set t to name of current track
    set a to artist of current track
    set al to album of current track
    set g to genre of current track
    set d to duration of current track
    set p to player position
    set v to sound volume
    return t & "||" & a & "||" & al & "||" & g & "||" & d & "||" & p & "||" & v
end tell
"#;

#[cfg(target_os = "macos")]
const SPOTIFY_SCRIPT: &str = r#"
if application "Spotify" is not running then return "NOT_RUNNING"
tell application "Spotify"
    if player state is not playing then return "NOT_PLAYING"
    set u to spotify url of current track
    if u starts with "spotify:ad:" then return "NOT_PLAYING"
    set t to name of current track
    set a to artist of current track
    set al to album of current track
    set d to (duration of current track) / 1000
    set p to player position
    set v to sound volume
    return t & "||" & a & "||" & al & "||" & "||" & d & "||" & p & "||" & v
end tell
"#;

/// The Settings > Privacy choice of which players count, mirrored from
/// settings.json at startup so the poll loop never reads the file.
static COUNT_MUSIC_APPS: AtomicBool = AtomicBool::new(true);
static COUNT_OTHER_APPS: AtomicBool = AtomicBool::new(true);

pub fn set_listening_sources(sources: ListeningSources) {
    COUNT_MUSIC_APPS.store(sources.music_apps, Ordering::Relaxed);
    COUNT_OTHER_APPS.store(sources.other_apps, Ordering::Relaxed);
}

pub fn listening_sources() -> ListeningSources {
    ListeningSources {
        music_apps: COUNT_MUSIC_APPS.load(Ordering::Relaxed),
        other_apps: COUNT_OTHER_APPS.load(Ordering::Relaxed),
    }
}

pub async fn get_now_playing() -> Option<NowPlayingInfo> {
    #[cfg(target_os = "macos")]
    {
        let sources = listening_sources();

        // MediaRemote only reports the most recent player. When that kind is
        // switched off, fall through: Music or Spotify may still be playing
        // behind, say, a YouTube tab.
        if crate::media_remote_adapter::is_configured() {
            if let Some(info) = crate::media_remote_adapter::get_now_playing().await {
                if sources.allows(&info) {
                    return Some(info);
                }
            }
        }

        // Everything below is a music app.
        if !sources.music_apps {
            return None;
        }
        if let Some(info) = query_app(MUSIC_SCRIPT, "Music").await {
            return Some(info);
        }
        if let Some(info) = query_app(SPOTIFY_SCRIPT, "Spotify").await {
            return Some(info);
        }
        return crate::qobuz::get_now_playing().await;
    }

    #[cfg(windows)]
    {
        let sources = listening_sources();
        return tokio::task::spawn_blocking(crate::smtc_adapter::get_now_playing)
            .await
            .ok()
            .flatten()
            .filter(|info| sources.allows(info));
    }

    #[allow(unreachable_code)]
    None
}

#[cfg(target_os = "macos")]
pub async fn raw_media_remote_json() -> Option<String> {
    crate::media_remote_adapter::raw_json().await
}

#[cfg(not(target_os = "macos"))]
pub async fn raw_media_remote_json() -> Option<String> {
    None
}

#[cfg(target_os = "macos")]
async fn query_app(script: &str, source: &str) -> Option<NowPlayingInfo> {
    let source = source.to_string();

    // kill_on_drop: when the timeout fires, the hung osascript is killed
    // instead of lingering (it used to pin a blocking-pool thread forever,
    // eventually starving everything else that needs one).
    let result = timeout(
        Duration::from_secs(5),
        Command::new("osascript")
            .args(["-e", script])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;

    let stdout = String::from_utf8_lossy(&result.stdout).trim().to_string();

    if stdout == "NOT_RUNNING" || stdout == "NOT_PLAYING" || stdout.is_empty() {
        return None;
    }

    let parts: Vec<&str> = stdout.split("||").collect();
    if parts.len() < 7 {
        return None;
    }

    Some(NowPlayingInfo {
        title: parts[0].to_string(),
        artist: parts[1].to_string(),
        album: parts[2].to_string(),
        genre: parts[3].to_string(),
        duration: parts[4].parse().unwrap_or(0.0),
        elapsed: parts[5].parse().unwrap_or(0.0),
        is_playing: true,
        source,
        volume: parts[6].parse().unwrap_or(0),
        // Queried directly from Music.app/Spotify.app via AppleScript — always
        // a known music player.
        verified: true,
    })
}
