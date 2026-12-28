use crate::storage;
use crate::types::*;
use reqwest::{Client, StatusCode};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

/// The one HTTP client the app talks to its backend with. A `Client` owns a
/// connection pool, so building one per command (as every command used to)
/// paid a fresh TCP + TLS handshake on each call — including the trade poll,
/// which runs every 650ms. Cloning is cheap (it's an `Arc`) and shares the pool.
///
/// The timeouts matter as much as the pooling: reqwest has none by default, so
/// one stalled connection used to hang `sync_loop` (which awaits each tick
/// before sleeping) indefinitely, silently stopping XP sync until relaunch.
pub fn http() -> Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(30))
                .user_agent(user_agent())
                .build()
                .unwrap_or_else(|_| Client::new())
        })
        .clone()
}

/// `Herzies/<version> (<os> <os version>; <arch>)`, e.g.
/// `Herzies/0.9.3 (macos 15.2.0; aarch64)`, the OS version left out when it
/// can't be read: how the servers tell which platform and build a player
/// runs. `/sync` reads it into `accounts.client_*` (00196_client_platform.sql);
/// the format is parsed by `supabase/functions/_shared/client.ts`, so change
/// both together.
fn user_agent() -> String {
    let os = match os_version() {
        Some(v) => format!("{} {v}", std::env::consts::OS),
        None => std::env::consts::OS.to_string(),
    };
    format!(
        "Herzies/{} ({os}; {})",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::ARCH
    )
}

/// `15.2.0` on macOS, `10.0.22631` on Windows (build 22000 and up is 11), the
/// distro's release on Linux. Kept to the characters the server accepts.
fn os_version() -> Option<String> {
    let v: String = match os_info::get().version() {
        os_info::Version::Unknown => return None,
        v => v.to_string(),
    }
    .chars()
    .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    .take(32)
    .collect();
    (!v.is_empty()).then_some(v)
}

/// Serializes refresh attempts so concurrent callers can't all race the same
/// refresh_token against Supabase's 10s reuse window (which, on a miss, would
/// invalidate the entire refresh chain and silently log the user out).
static REFRESH_LOCK: Mutex<()> = Mutex::const_new(());

/// True if a refresh response means the refresh token itself is dead (vs. a
/// transient failure we should retry on the next tick). 429/5xx/etc. must NOT
/// clear the session — they're commonly returned by rate limiters and by cold
/// starts.
///
/// We talk to Supabase's GoTrue token endpoint directly (see `refresh_locked`),
/// and it reports a dead refresh token as **400**, not 401 — so status alone
/// can't classify the failure. Treating every 400 as transient would leave a
/// genuinely expired session retrying forever instead of falling through to the
/// login screen; treating every 400 as fatal would log users out over a
/// malformed request of our own. So we match the body.
///
/// Probed against this project's GoTrue (2026-09-12): an unknown token, an empty
/// token, and a missing `refresh_token` field all return exactly
/// `{"code":400,"error_code":"validation_failed","msg":"Refresh token is not
/// valid"}`. The `error_code` therefore carries no signal — the `msg` is the
/// discriminator. `refresh_locked` never sends an empty token (it returns early
/// on one), so that message reaching us means the token we hold is dead.
///
/// The `invalid_grant` / `refresh_token_*` arms cover the shapes other GoTrue
/// versions use, so a Supabase upgrade can't silently turn a dead session into
/// an infinite retry. 401/403 stay fatal because the old Vercel passthrough
/// reported a dead token that way — with one carve-out, below.
fn is_refresh_fatal(status: StatusCode, body: &serde_json::Value) -> bool {
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        // Calling GoTrue directly means the request now carries our baked-in
        // anon key (see `supabase_anon_key`), and Supabase's API gateway
        // rejects a bad/rotated one with 401 before GoTrue ever sees the grant:
        // `{"message":"Invalid API key",...}` / `{"message":"No API key found
        // in request",...}` (probed 2026-09-12). That says nothing about the
        // user's refresh token, so clearing the session over it would brick
        // every shipped client on a key rotation — permanently, since
        // `clear_session` destroys the token that could have retried once the
        // key was fixed. Treat it as transient and let the user retry or
        // auto-update instead.
        let gateway_key_error = body["message"]
            .as_str()
            .map(|m| m.to_ascii_lowercase().contains("api key"))
            .unwrap_or(false);
        if gateway_key_error {
            return false;
        }
        return true;
    }
    if status != StatusCode::BAD_REQUEST {
        // 429 from a rate limiter, 5xx from a cold start — the token is fine.
        return false;
    }
    // Older GoTrue: {"error":"invalid_grant","error_description":...}
    if body["error"].as_str() == Some("invalid_grant") {
        return true;
    }
    // Some versions name the token in the code itself.
    if let Some(code) = body["error_code"].as_str() {
        if code.starts_with("refresh_token") {
            return true;
        }
    }
    // This project's version: generic `validation_failed`, with the only real
    // signal in the human-readable message.
    let mentions_refresh_token = |v: &serde_json::Value| {
        v.as_str()
            .map(|s| s.to_ascii_lowercase().contains("refresh token"))
            .unwrap_or(false)
    };
    mentions_refresh_token(&body["msg"]) || mentions_refresh_token(&body["error_description"])
}

fn api_base() -> String {
    std::env::var("HERZIES_API_URL").unwrap_or_else(|_| "https://www.herzies.app/api".to_string())
}

/// Supabase project URL: the one the Edge Functions and the webview's
/// Realtime client (`get_auth_config`) both use.
pub(crate) fn supabase_url() -> String {
    std::env::var("NEXT_PUBLIC_SUPABASE_URL")
        .or_else(|_| std::env::var("SUPABASE_URL"))
        .unwrap_or_else(|_| "https://ojqfqxolbjegorgoyond.supabase.co".to_string())
}

/// Public anon key — required as the `apikey` header on every Edge Function
/// call so the Supabase API gateway routes the request (the user's JWT in the
/// Authorization header is what actually authenticates the caller).
pub(crate) fn supabase_anon_key() -> String {
    std::env::var("NEXT_PUBLIC_SUPABASE_ANON_KEY")
        .or_else(|_| std::env::var("SUPABASE_ANON_KEY"))
        .unwrap_or_else(|_| "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9qcWZxeG9sYmplZ29yZ295b25kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2NTcwMjgsImV4cCI6MjA5MzIzMzAyOH0.BBT77VK1ROJr57BJvMfCyra3lbycMA9u2-jxG-LhBJE".to_string())
}

/// Base URL for Supabase Edge Functions. Override with `HERZIES_FUNCTIONS_URL`
/// for local dev (`supabase functions serve` → http://127.0.0.1:54321/functions/v1).
fn functions_base() -> String {
    std::env::var("HERZIES_FUNCTIONS_URL")
        .unwrap_or_else(|_| format!("{}/functions/v1", supabase_url()))
}

/// Supabase's GoTrue token endpoint — refreshes a session without a Vercel hop.
///
/// The Next.js `/api/auth/refresh` route this replaces was a pure passthrough to
/// `supabase.auth.refreshSession()`; its stated reason for existing ("so the CLI
/// doesn't need the anon key") never applied to this client, which has always
/// shipped the anon key (see `supabase_anon_key`). Going direct removes a
/// serverless cold start and a shared-per-IP rate-limit bucket from in front of
/// the one call whose failure logs the user out.
fn refresh_url() -> String {
    format!("{}/auth/v1/token?grant_type=refresh_token", supabase_url())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}

/// Milliseconds since UNIX epoch of the last HTTP response we got from the
/// server (any status — receiving a response proves network connectivity).
/// Used by `sync_tick` so that a single failing /sync POST doesn't flip the
/// UI to "offline" while other endpoints are clearly still working.
static LAST_REACHABLE_MS: AtomicU64 = AtomicU64::new(0);

/// How recently we must have heard *any* HTTP response from the server before
/// we consider ourselves disconnected. Wide enough to absorb a single failed
/// `/sync` between successful chat/inventory calls.
pub const REACHABLE_GRACE_MS: u64 = 90_000;

fn mark_reachable() {
    LAST_REACHABLE_MS.store(now_ms(), Ordering::Relaxed);
}

/// Milliseconds since the last successful HTTP response. Returns `u64::MAX`
/// if we've never reached the server.
pub fn ms_since_reachable() -> u64 {
    let last = LAST_REACHABLE_MS.load(Ordering::Relaxed);
    if last == 0 {
        return u64::MAX;
    }
    now_ms().saturating_sub(last)
}

#[cfg(test)]
pub fn reset_reachable_for_test() {
    LAST_REACHABLE_MS.store(0, Ordering::Relaxed);
}

#[cfg(test)]
pub fn mark_reachable_for_test() {
    mark_reachable();
}

/// Refresh if we're within 10 minutes of expiry. Outside the lock so callers
/// in the common (fresh-token) path don't serialize.
fn needs_refresh(session: &SessionData) -> bool {
    !session.refresh_token.is_empty() && session.expires_at <= now_ms() + 10 * 60 * 1000
}

async fn ensure_fresh_token(client: &Client) {
    let session = match storage::load_session() {
        Some(s) => s,
        None => return,
    };
    if !needs_refresh(&session) {
        return;
    }
    refresh_locked(client, false).await;
}

/// Force a refresh regardless of the expiry check. Used after a 401 from a
/// non-refresh endpoint, to recover from the case where our cached access
/// token is stale but the refresh token still works.
async fn force_refresh(client: &Client) {
    refresh_locked(client, true).await;
}

/// Perform the refresh under a global mutex so concurrent callers don't all
/// race the same refresh_token. Inside the lock we re-load the session and
/// re-check `needs_refresh` (unless `force` is true) — that way, callers that
/// were queued behind a successful refresh become no-ops.
async fn refresh_locked(client: &Client, force: bool) {
    let _guard = REFRESH_LOCK.lock().await;

    let session = match storage::load_session() {
        Some(s) => s,
        None => return,
    };
    if session.refresh_token.is_empty() {
        return;
    }
    if !force && !needs_refresh(&session) {
        return;
    }

    let anon = supabase_anon_key();
    let res = client
        .post(refresh_url())
        // GoTrue is behind the Supabase API gateway, which routes on `apikey`.
        // The anon key is also sent as the bearer because that's what an
        // unauthenticated token-endpoint call is expected to carry — the
        // refresh token in the body is what actually authorizes the exchange.
        .header("apikey", &anon)
        .bearer_auth(&anon)
        .json(&serde_json::json!({ "refresh_token": session.refresh_token }))
        .send()
        .await;

    match res {
        Ok(resp) => {
            // Any HTTP response proves we reached Supabase.
            mark_reachable();
            let status = resp.status();
            let body: serde_json::Value = resp
                .text()
                .await
                .ok()
                .and_then(|t| serde_json::from_str(&t).ok())
                .unwrap_or(serde_json::Value::Null);

            if status.is_success() {
                // GoTrue responds in snake_case (the Vercel passthrough this
                // replaced re-cased these to camelCase).
                let access_token = body["access_token"].as_str().unwrap_or_default();
                let refresh_token = body["refresh_token"].as_str().unwrap_or_default();
                if access_token.is_empty() || refresh_token.is_empty() {
                    // A 2xx we can't parse is not a dead token — keep the
                    // session and retry rather than persisting an empty one,
                    // which would wedge every subsequent request.
                    log::warn!(
                        "Token refresh returned {} with no tokens, will retry",
                        status
                    );
                    return;
                }
                let expires_in = body["expires_in"].as_u64().unwrap_or(3600);
                storage::save_session(&SessionData {
                    access_token: access_token.to_string(),
                    refresh_token: refresh_token.to_string(),
                    expires_at: now_ms() + expires_in * 1000,
                    user_id: session.user_id,
                });
            } else if is_refresh_fatal(status, &body) {
                log::warn!("Refresh token rejected ({}), clearing session", status);
                storage::clear_session();
            } else {
                // 429 from the rate limiter, 5xx from a cold start, etc. The
                // refresh token is still valid — try again on the next tick.
                log::warn!(
                    "Token refresh transient failure (status {}), will retry",
                    status
                );
            }
        }
        Err(e) => {
            // Network error — don't clear session, might be temporary
            log::warn!("Token refresh network error: {}", e);
        }
    }
}

async fn get_token(client: &Client) -> Option<String> {
    ensure_fresh_token(client).await;
    storage::load_session().map(|s| s.access_token)
}

/// Public wrapper for get_token, used by Tauri commands that need the access token directly.
pub async fn get_token_public(client: &Client) -> Option<String> {
    get_token(client).await
}

async fn api_fetch(
    client: &Client,
    method: reqwest::Method,
    path: &str,
    body: Option<serde_json::Value>,
) -> Option<reqwest::Response> {
    let url = format!("{}{}", api_base(), path);
    api_fetch_full(client, method, &url, body, None).await
}

/// Like `api_fetch` but takes a fully-qualified URL and an optional `apikey`
/// header. Used to call Supabase Edge Functions (which live on a different base
/// URL and require the anon key as `apikey`) while reusing the same token
/// freshness + 401-retry handling as the Next.js endpoints.
async fn api_fetch_full(
    client: &Client,
    method: reqwest::Method,
    url: &str,
    body: Option<serde_json::Value>,
    apikey: Option<&str>,
) -> Option<reqwest::Response> {
    let token = get_token(client).await?;

    // Opt-in request log for measuring backend traffic per endpoint
    // (`HERZIES_LOG_REQUESTS=1 pnpm dev`, then count lines per minute).
    if std::env::var_os("HERZIES_LOG_REQUESTS").is_some() {
        log::info!("request {} {}", method, url);
    }

    let build = |tok: &str| {
        let mut req = client.request(method.clone(), url).bearer_auth(tok);
        if let Some(key) = apikey {
            req = req.header("apikey", key);
        }
        if let Some(ref b) = body {
            req = req.json(b);
        }
        req
    };

    let resp = build(&token).send().await.ok()?;
    // Any HTTP response (success or error) proves we reached the server.
    mark_reachable();

    if resp.status() != StatusCode::UNAUTHORIZED {
        return Some(resp);
    }

    // 401: our access token may just be stale relative to the refresh state
    // on disk. Force a refresh and retry once before declaring the session
    // dead. `force_refresh` itself will clear the session if the refresh
    // token is truly rejected (401/403).
    log::warn!("Got 401 on {}, forcing refresh and retrying", url);
    force_refresh(client).await;
    let new_token = storage::load_session().map(|s| s.access_token)?;
    if new_token.is_empty() || new_token == token {
        // Either force_refresh already cleared the session, or it failed
        // transiently and we still have the same (rejected) token. Either
        // way, give up on this request — don't double-clear.
        return None;
    }

    let resp2 = build(&new_token).send().await.ok()?;
    mark_reachable();
    if resp2.status() == StatusCode::UNAUTHORIZED {
        // Fresh token still rejected — the user really is unauthorized.
        log::warn!("Still 401 after refresh on {}, clearing session", url);
        storage::clear_session();
        return None;
    }
    Some(resp2)
}

pub fn is_logged_in() -> bool {
    storage::load_session().is_some()
}

pub async fn api_sync(
    client: &Client,
    now_playing: Option<NowPlayingPayload>,
    minutes_listened: f64,
    genres: Vec<String>,
) -> Option<SyncResponse> {
    let body = serde_json::json!({
        "nowPlaying": now_playing,
        "minutesListened": minutes_listened,
        "genres": genres,
    });
    // /sync has been ported to a Supabase Edge Function (co-located with
    // Postgres, off Vercel). It lives on the functions base URL and needs the
    // anon key as `apikey`; everything else still routes through `api_base()`.
    let url = format!("{}/sync", functions_base());
    let anon = supabase_anon_key();
    let resp = api_fetch_full(client, reqwest::Method::POST, &url, Some(body), Some(&anon)).await?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json().await.ok()
}

/// Manually collects one specific pending world drop (by id) into the
/// caller's inventory. Returns `Ok(Some((item_id, name)))` if it was
/// collected, `Ok(None)` if that drop no longer exists (already collected,
/// e.g. by a racing Spirit Orb auto-collect — not an error), `Err` on
/// network/server failure.
pub async fn api_collect_drop(
    client: &Client,
    drop_id: &str,
) -> Result<crate::collects::CollectOutcome, String> {
    use crate::collects::CollectOutcome;
    // New functionality, not a port — lives only as an Edge Function (see
    // supabase/functions/collect-drop), same functions_base()/anon-key
    // pattern as api_sync.
    let url = format!("{}/collect-drop", functions_base());
    let anon = supabase_anon_key();
    let body = serde_json::json!({ "dropId": drop_id });
    let resp = api_fetch_full(client, reqwest::Method::POST, &url, Some(body), Some(&anon))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        // No room is an answer, not a failure: the drop stays on the ground.
        if data["reason"].as_str() == Some("inventory-full") {
            return Ok(CollectOutcome::BagFull);
        }
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(if data["collected"].is_object() {
        CollectOutcome::Collected
    } else {
        CollectOutcome::Gone
    })
}

/// POSTs to an Edge Function and returns its JSON, with the server's error
/// message on a refusal.
async fn api_function(
    client: &Client,
    name: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let url = format!("{}/{}", functions_base(), name);
    let anon = supabase_anon_key();
    let resp = api_fetch_full(client, reqwest::Method::POST, &url, Some(body), Some(&anon))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        return Err(function_error(name, status, &data));
    }
    Ok(data)
}

/// Why an Edge Function refused: its own `error`; else what the gateway in
/// front of it says (`message`: the function isn't deployed, the token was
/// turned away), with which function and the status, since that's a fault
/// in the setup rather than in what was asked.
fn function_error(name: &str, status: reqwest::StatusCode, data: &serde_json::Value) -> String {
    if let Some(error) = data["error"].as_str() {
        return error.to_string();
    }
    match data["message"].as_str() {
        Some(message) => format!("{name}: {message} ({})", status.as_u16()),
        None => format!("{name}: server returned {status}"),
    }
}

/// Cashes in the Crystal (supabase/functions/attune-crystal). `attunes` is
/// the count the client last saw; a stale one pays nothing.
pub async fn api_attune_crystal(
    client: &Client,
    attunes: u32,
) -> Result<serde_json::Value, String> {
    api_function(
        client,
        "attune-crystal",
        serde_json::json!({ "attunes": attunes }),
    )
    .await
}

/// Grows the Crystal a tier for shards (supabase/functions/upgrade-crystal).
pub async fn api_upgrade_crystal(client: &Client) -> Result<serde_json::Value, String> {
    api_function(client, "upgrade-crystal", serde_json::json!({})).await
}

/// A step of the tutorial (supabase/functions/tutorial): `action` is
/// "charge", "skip" or "restart". Answers with the Crystal as it is now.
pub async fn api_tutorial(client: &Client, action: &str) -> Result<serde_json::Value, String> {
    api_function(client, "tutorial", serde_json::json!({ "action": action })).await
}

/// Dev-only: spawns a real, pickup-able world drop for the "Spawn Item
/// Drop"/"Spawn Dice Drop" debug buttons in Settings (see
/// supabase/functions/debug-spawn-drop — that endpoint is further restricted
/// server-side to the developer's own account, since a client-side dev gate
/// alone wouldn't stop any other player from calling it directly).
/// `dice_only` narrows the pool to dice-type items — without it, a dice item
/// is realistic-odds (rare, ~0.5% of the live pool) but impractical to hit
/// on demand for testing the upgrade flow.
pub async fn api_spawn_debug_drop(client: &Client, dice_only: bool) -> Result<PendingDrop, String> {
    let url = format!("{}/debug-spawn-drop", functions_base());
    let anon = supabase_anon_key();
    let body = serde_json::json!({ "diceOnly": dice_only });
    let resp = api_fetch_full(client, reqwest::Method::POST, &url, Some(body), Some(&anon))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    serde_json::from_value(data["spawned"].clone()).map_err(|e| format!("Malformed response: {e}"))
}

pub async fn api_get_me(client: &Client) -> Option<Herzie> {
    let resp = api_fetch(client, reqwest::Method::GET, "/me", None).await?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    serde_json::from_value(data["herzie"].clone()).ok()
}

/// Save "Share what you're listening to", returning the updated herzie.
pub async fn api_set_share_listening(client: &Client, share: bool) -> Result<Herzie, String> {
    let body = serde_json::json!({ "shareListening": share });
    let resp = api_fetch(client, reqwest::Method::PATCH, "/me", Some(body))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let data: serde_json::Value = resp.json().await.map_err(|e| format!("Read error: {e}"))?;
    if !status.is_success() {
        return Err(data["error"]
            .as_str()
            .unwrap_or("Something went wrong")
            .to_string());
    }
    serde_json::from_value(data["herzie"].clone()).map_err(|e| format!("Malformed response: {e}"))
}

pub enum RegisterError {
    NameTaken,
    FriendCodeCollision,
    Network,
    Server(String),
}

/// Hatches `herzie` on the server. `another`: beside the herzies the account
/// already has, into a free slot (`/herzies`); otherwise the account's own
/// (`/herzie`, which answers with the one it has if there is one). Either
/// way the herzie that comes back is the one the account is now playing.
pub async fn api_register_herzie(
    client: &Client,
    herzie: &Herzie,
    another: bool,
) -> Result<Herzie, RegisterError> {
    let body = serde_json::json!({
        "name": herzie.name,
        "appearance": herzie.appearance,
        "friendCode": herzie.friend_code,
    });
    let path = if another { "/herzies" } else { "/herzie" };
    let resp = api_fetch(client, reqwest::Method::POST, path, Some(body))
        .await
        .ok_or(RegisterError::Network)?;
    let status = resp.status();
    let data: serde_json::Value = resp.json().await.map_err(|_| RegisterError::Network)?;

    if status.is_success() {
        return serde_json::from_value(data["herzie"].clone())
            .map_err(|e| RegisterError::Server(e.to_string()));
    }

    let msg = data["error"].as_str().unwrap_or("").to_string();
    // The server says why in one word. Anything but these two (no free slot,
    // too many this week, on the Wilds) is told to the player as it is.
    match data["reason"].as_str() {
        Some("code-taken") => return Err(RegisterError::FriendCodeCollision),
        Some("name-taken") => return Err(RegisterError::NameTaken),
        Some(_) => return Err(RegisterError::Server(msg)),
        None => {}
    }
    // A server from before reasons: a conflict is one of the two.
    if status == reqwest::StatusCode::CONFLICT {
        if msg.contains("Friend code") {
            return Err(RegisterError::FriendCodeCollision);
        }
        return Err(RegisterError::NameTaken);
    }
    Err(RegisterError::Server(if msg.is_empty() {
        format!("Server returned {}", status)
    } else {
        msg
    }))
}

/// The account's herzies and the slots it has opened (`HerzieList` in
/// @herzies/shared), for the Select herzie screen.
pub async fn api_list_herzies(client: &Client) -> Result<serde_json::Value, String> {
    api_get(client, "/herzies").await
}

/// Makes another of the account's herzies the one being played, on every
/// device. `id` is its `Herzie.id`. Returns that herzie; errs with the
/// server's reason (it's on the Wilds, it's not yours).
pub async fn api_switch_herzie(client: &Client, id: &str) -> Result<Herzie, String> {
    let data =
        api_post_surfacing(client, "/herzies/switch", serde_json::json!({ "id": id })).await?;
    serde_json::from_value(data["herzie"].clone()).map_err(|e| format!("Malformed response: {e}"))
}

/// Deletes one of the account's herzies that isn't being played; it can be
/// restored for seven days. `confirm_name` is its name as the player typed
/// it. Returns the account's herzies as they are now (`HerzieList`); errs
/// with the server's reason (wrong name, it's the one being played).
pub async fn api_delete_herzie(
    client: &Client,
    id: &str,
    confirm_name: &str,
) -> Result<serde_json::Value, String> {
    api_post_surfacing(
        client,
        "/herzies/delete",
        serde_json::json!({ "id": id, "confirmName": confirm_name }),
    )
    .await
}

/// Brings a deleted herzie back into a free slot. Returns the account's
/// herzies as they are now; errs with the server's reason (no free slot,
/// too late).
pub async fn api_restore_herzie(client: &Client, id: &str) -> Result<serde_json::Value, String> {
    api_post_surfacing(client, "/herzies/restore", serde_json::json!({ "id": id })).await
}

/// Gives up the account: every herzie and the login, at once and for good.
pub async fn api_delete_account(client: &Client) -> Result<(), String> {
    api_send_surfacing(
        client,
        reqwest::Method::DELETE,
        "/me",
        serde_json::json!({ "confirm": "DELETE" }),
    )
    .await
    .map(|_| ())
}

/// POST a friend-request action and parse the JSON body, surfacing the
/// server's `error` message on failure.
async fn post_friend_action(
    client: &Client,
    path: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let resp = api_fetch(client, reqwest::Method::POST, path, Some(body))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value = serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Something went wrong");
        return Err(msg.to_string());
    }
    Ok(data)
}

/// Send a friend request. Returns `Ok(true)` if it was auto-accepted because
/// the other player had already requested you.
pub async fn api_send_friend_request(
    client: &Client,
    my_code: &str,
    their_code: &str,
) -> Result<bool, String> {
    let body = serde_json::json!({ "myCode": my_code, "theirCode": their_code });
    let data = post_friend_action(client, "/friends/add", body).await?;
    Ok(data["accepted"].as_bool().unwrap_or(false))
}

pub async fn api_accept_friend_request(client: &Client, request_id: &str) -> Result<(), String> {
    let body = serde_json::json!({ "requestId": request_id });
    post_friend_action(client, "/friends/accept", body)
        .await
        .map(|_| ())
}

pub async fn api_decline_friend_request(client: &Client, request_id: &str) -> Result<(), String> {
    let body = serde_json::json!({ "requestId": request_id });
    post_friend_action(client, "/friends/decline", body)
        .await
        .map(|_| ())
}

pub async fn api_cancel_friend_request(client: &Client, request_id: &str) -> Result<(), String> {
    let body = serde_json::json!({ "requestId": request_id });
    post_friend_action(client, "/friends/cancel", body)
        .await
        .map(|_| ())
}

pub async fn api_search_friends(
    client: &Client,
    query: &str,
) -> Result<Vec<FriendSearchResult>, String> {
    let path = format!("/friends/search?q={}", urlencoding::encode(query));
    let resp = api_fetch(client, reqwest::Method::GET, &path, None)
        .await
        .ok_or_else(|| "Network error".to_string())?;
    if !resp.status().is_success() {
        return Err("Search failed".to_string());
    }
    let data: serde_json::Value = resp.json().await.map_err(|e| format!("Read error: {e}"))?;
    let results: Vec<FriendSearchResult> =
        serde_json::from_value(data["results"].clone()).unwrap_or_default();
    Ok(results)
}

pub async fn api_remove_friend(client: &Client, my_code: &str, their_code: &str) -> bool {
    let body = serde_json::json!({ "myCode": my_code, "theirCode": their_code });
    match api_fetch(client, reqwest::Method::POST, "/friends/remove", Some(body)).await {
        Some(r) => r.status().is_success(),
        None => false,
    }
}

#[cfg(test)]
mod lookup_tests {
    use crate::types::HerzieProfile;
    use std::collections::HashMap;

    #[test]
    fn herzie_profile_parses_top_artists_from_lookup_json() {
        let sample = serde_json::json!({
            "name": "Mafacka",
            "friendCode": "HERZ-ABCD",
            "stage": 1,
            "level": 5,
            "currency": 100,
            "appearance": {
                "headIndex": 0,
                "eyesIndex": 0,
                "mouthIndex": 0,
                "accessoryIndex": 0,
                "limbsIndex": 0,
                "bodyIndex": 0,
                "legsIndex": 0,
                "colorScheme": "cyan"
            },
            "topArtists": [
                { "name": "James Prophet", "plays": 9 },
                { "name": "The Soul of Philly", "plays": 7 }
            ],
            "equipped": { "head": "headphones" }
        });
        let profile: HerzieProfile = serde_json::from_value(sample).expect("parse profile");
        let artists = profile.top_artists.expect("top artists");
        assert_eq!(artists.len(), 2);
        assert_eq!(artists[0].name, "James Prophet");
        assert_eq!(artists[0].plays, 9);
        let mut expected = HashMap::new();
        expected.insert(
            "head".to_string(),
            serde_json::Value::String("headphones".to_string()),
        );
        assert_eq!(profile.equipped.as_ref(), Some(&expected));
        // A server that predates stats sends none; that must parse, as `None`.
        assert!(profile.stats.is_none());
    }

    #[test]
    fn herzie_profile_parses_stats_from_lookup_json() {
        let sample = serde_json::json!({
            "name": "Mafacka",
            "friendCode": "HERZ-ABCD",
            "stage": 1,
            "level": 5,
            "stats": { "sonicPower": 4, "luck": 0 }
        });
        let profile: HerzieProfile = serde_json::from_value(sample).expect("parse profile");
        let stats = profile.stats.expect("stats");
        assert_eq!(stats["sonicPower"], 4.0);
        assert_eq!(stats["luck"], 0.0);
    }

    #[test]
    fn herzie_profile_parses_private_listening_from_lookup_json() {
        let sample = serde_json::json!({
            "name": "Mafacka",
            "friendCode": "HERZ-ABCD",
            "stage": 1,
            "level": 5,
            "nowPlaying": null,
            "listeningHidden": true,
            "isListening": true
        });
        let profile: HerzieProfile = serde_json::from_value(sample).expect("parse profile");
        assert_eq!(profile.listening_hidden, Some(true));
        assert_eq!(profile.is_listening, Some(true));
        // And they reach the UI under the names it reads.
        let out = serde_json::to_value(&profile).unwrap();
        assert_eq!(out["listeningHidden"], true);
        assert_eq!(out["isListening"], true);
    }

    #[test]
    fn herzie_profile_carries_its_band_through_untouched() {
        let band =
            serde_json::json!({ "id": "g1", "name": "Night Owls", "tag": "OWL", "role": "rookie" });
        let sample = serde_json::json!({
            "name": "Mafacka",
            "friendCode": "HERZ-ABCD",
            "stage": 1,
            "level": 5,
            "band": band
        });
        let profile: HerzieProfile = serde_json::from_value(sample).expect("parse profile");
        // Whatever the server put in it reaches the UI, and the friends
        // cache (the same serialisation) gives it back.
        let out = serde_json::to_value(&profile).unwrap();
        assert_eq!(out["band"], band);
        let again: HerzieProfile = serde_json::from_value(out).expect("parse cached profile");
        assert_eq!(again, profile);
        // A herzie with no band, or a cache from before bands: no field.
        let bare = serde_json::json!({
            "name": "Mafacka", "friendCode": "HERZ-ABCD", "stage": 1, "level": 5
        });
        let profile: HerzieProfile = serde_json::from_value(bare).expect("parse profile");
        assert!(profile.band.is_none());
        assert!(serde_json::to_value(&profile)
            .unwrap()
            .get("band")
            .is_none());
    }

    #[test]
    fn a_herzie_saved_before_share_listening_reads_as_sharing() {
        let sample = serde_json::json!({
            "id": "id", "name": "Old", "createdAt": "2026-01-01",
            "appearance": {
                "headIndex": 0, "eyesIndex": 0, "mouthIndex": 0, "accessoryIndex": 0,
                "limbsIndex": 0, "bodyIndex": 0, "legsIndex": 0, "colorScheme": "x"
            },
            "xp": 0.0, "level": 1, "stage": 1, "totalMinutesListened": 0.0,
            "genreMinutes": {}, "friendCode": "HERZ-OLD", "friendCodes": [],
            "lastCravingDate": "", "lastCravingGenre": "", "streakDays": 0,
            "streakLastDate": null, "currency": 0
        });
        let herzie: crate::types::Herzie = serde_json::from_value(sample).expect("parse herzie");
        assert!(herzie.share_listening);
    }
}

pub async fn api_lookup_herzies(
    client: &Client,
    codes: &[String],
) -> Option<HashMap<String, HerzieProfile>> {
    if codes.is_empty() {
        return Some(HashMap::new());
    }
    let codes_str = codes.join(",");
    // Authenticated: the server only returns listening data (now playing,
    // last played, top artists) for herzies the caller is friends with.
    let path = format!("/lookup?codes={}", urlencoding::encode(&codes_str));
    let resp = api_fetch(client, reqwest::Method::GET, &path, None).await?;
    if !resp.status().is_success() {
        return None;
    }
    let data = resp.json::<serde_json::Value>().await.ok()?;
    let mut result = HashMap::new();
    if let Some(herzies) = data["herzies"].as_array() {
        for h in herzies {
            if let Ok(profile) = serde_json::from_value::<HerzieProfile>(h.clone()) {
                result.insert(profile.friend_code.clone(), profile);
            }
        }
    }
    Some(result)
}

pub async fn api_fetch_inventory(client: &Client) -> Option<ItemSnapshot> {
    let issued_at = std::time::Instant::now();
    let resp = api_fetch(client, reqwest::Method::GET, "/inventory", None).await?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    let inventory: Inventory = serde_json::from_value(data["inventory"].clone()).ok()?;
    let currency = data["currency"].as_u64().unwrap_or(0) as u32;
    let equipped: HashMap<String, serde_json::Value> = match &data["equipped"] {
        serde_json::Value::Object(map) => map.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        _ => HashMap::new(),
    };
    let item_upgrades: ItemUpgrades =
        serde_json::from_value(data["itemUpgrades"].clone()).unwrap_or_default();
    let units = serde_json::from_value::<Vec<ItemUnit>>(data["units"].clone()).ok();
    let bank_expansions = data["bankExpansions"].as_u64().map(|n| n as u32);
    let emotes = serde_json::from_value::<Vec<String>>(data["emotes"].clone()).ok();
    let loadouts = serde_json::from_value::<LoadoutState>(data["loadouts"].clone()).ok();
    Some(ItemSnapshot {
        inventory,
        currency,
        equipped,
        item_upgrades,
        units,
        bank_expansions,
        emotes,
        loadouts,
        issued_at: Some(issued_at),
    })
}

/// Puts the other loadout on (1 or 2). On a refusal, errs with the server's
/// reason code (`LoadoutRefusal`: same, too-soon, ...) when it gives one, so
/// the UI can say it in its own words; otherwise with its message.
pub async fn api_switch_loadout(client: &Client, loadout: u8) -> Result<serde_json::Value, String> {
    api_post_with_reason(
        client,
        "/inventory/loadout",
        serde_json::json!({ "loadout": loadout }),
    )
    .await
}

/// Every title: the one worn, those earned, the numbers they're earned on,
/// and how many herzies hold each.
pub async fn api_fetch_titles(client: &Client) -> Result<serde_json::Value, String> {
    api_get(client, "/titles").await
}

/// Wears an earned title, or none (`None`). Errs with the reason code
/// (not-earned, unknown) when the server gives one.
pub async fn api_wear_title(
    client: &Client,
    title: Option<&str>,
) -> Result<serde_json::Value, String> {
    api_post_with_reason(
        client,
        "/titles/wear",
        serde_json::json!({ "title": title }),
    )
    .await
}

/// Marks titles as looked at: their NEW pill goes.
pub async fn api_mark_titles_seen(
    client: &Client,
    ids: &[String],
) -> Result<serde_json::Value, String> {
    api_buy(client, "/titles/seen", serde_json::json!({ "ids": ids })).await
}

/// POSTs, erring with the refusal's `reason` code when there is one, else
/// the server's message.
async fn api_post_with_reason(
    client: &Client,
    path: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let resp = api_fetch(client, reqwest::Method::POST, path, Some(body))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["reason"]
            .as_str()
            .or_else(|| data["error"].as_str())
            .unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

/// Wears or removes one specific copy. Surfaces the server's message (max
/// modifiers, side required, not equipable, ...) like the other item calls.
pub async fn api_equip_unit(
    client: &Client,
    unit_id: &str,
    action: &str,
    side: Option<&str>,
) -> Result<serde_json::Value, String> {
    let mut body = serde_json::json!({ "unitId": unit_id, "action": action });
    if let Some(s) = side {
        body["side"] = serde_json::Value::String(s.to_string());
    }
    let resp = api_fetch(
        client,
        reqwest::Method::POST,
        "/inventory/equip",
        Some(body),
    )
    .await
    .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

/// Picks the herzie's class (permanent). Surfaces the server's message
/// (already chosen, not grown enough) like the other item calls.
pub async fn api_choose_class(client: &Client, class: &str) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({ "class": class });
    let resp = api_fetch(client, reqwest::Method::POST, "/class/choose", Some(body))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

/// Sets the herzie's stat points (the whole allocation). Surfaces the
/// server's message (not enough points) like the other calls.
pub async fn api_allocate_stats(
    client: &Client,
    stamina: u32,
    sonic_power: u32,
    euphony: u32,
    timing: u32,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({
        "stamina": stamina,
        "sonicPower": sonic_power,
        "euphony": euphony,
        "timing": timing,
    });
    let resp = api_fetch(client, reqwest::Method::POST, "/stats/allocate", Some(body))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

/// Rolls one dice item onto ONE specific card. The server decides the outcome
/// (`result`: upgraded / kept / destroyed) — a risky roll can break the card
/// unless a protection item is sent along. Surfaces the server's error
/// message, same as `api_equip_unit`/`api_buy_from_merchant` (not owned, wrong
/// dice, already maxed, etc.).
pub async fn api_apply_dice_upgrade(
    client: &Client,
    dice_item_id: &str,
    target_unit_id: &str,
    protection_item_id: Option<&str>,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({
        "diceItemId": dice_item_id,
        "targetUnitId": target_unit_id,
        "protectionItemId": protection_item_id,
    });
    let resp = api_fetch(
        client,
        reqwest::Method::POST,
        "/inventory/upgrade",
        Some(body),
    )
    .await
    .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

/// POSTs `body` and surfaces the server's error message, like
/// `api_apply_dice_upgrade`.
async fn api_post_surfacing(
    client: &Client,
    path: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    api_send_surfacing(client, reqwest::Method::POST, path, body).await
}

/// Sends `body` by `method` and surfaces the server's error message.
async fn api_send_surfacing(
    client: &Client,
    method: reqwest::Method,
    path: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let resp = api_fetch(client, method, path, Some(body))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

/// Combines Power Dice in the Void: three of `dice_item_id` for one of the
/// next up, `times` over. Errs with the server's reason (not enough of them,
/// nothing to make of that die, bag full).
pub async fn api_combine_dice(
    client: &Client,
    dice_item_id: &str,
    times: u32,
) -> Result<serde_json::Value, String> {
    api_post_surfacing(
        client,
        "/inventory/combine",
        serde_json::json!({ "diceItemId": dice_item_id, "times": times }),
    )
    .await
}

/// Crafts a Wilds instrument from a base instrument plus crafting bits.
/// Errs with the server's reason (unknown recipe, not enough bits, bag full…).
pub async fn api_craft_wilds_instrument(
    client: &Client,
    recipe: &str,
) -> Result<serde_json::Value, String> {
    api_post_surfacing(
        client,
        "/wilds/craft",
        serde_json::json!({ "recipe": recipe }),
    )
    .await
}

/// Sells the named copies.
/// Errs with the server's reason ("Not enough items", ...) so the player sees
/// why, rather than a bare "Failed to sell".
pub async fn api_sell_units(
    client: &Client,
    unit_ids: &[String],
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({ "unitIds": unit_ids });
    api_buy(client, "/inventory/sell", body).await
}

pub async fn api_buy_from_merchant(
    client: &Client,
    event_id: &str,
    item_id: &str,
    quantity: u32,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({ "eventId": event_id, "itemId": item_id, "quantity": quantity });
    api_buy(client, "/events/merchant/buy", body).await
}

/// Buys from Boboku, who's always in Town: no event, his own price list.
pub async fn api_buy_from_boboku(
    client: &Client,
    item_id: &str,
    quantity: u32,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({ "itemId": item_id, "quantity": quantity });
    api_buy(client, "/npc/boboku/buy", body).await
}

/// What the Tower Guard shows: this month's top climbers and your place,
/// last month's winner, and whether he owes you a reward.
pub async fn api_fetch_tower_guard(client: &Client) -> Result<serde_json::Value, String> {
    api_get(client, "/npc/tower-guard").await
}

/// Your quests: today's dailies, and finished ones still to turn in.
pub async fn api_fetch_quests(client: &Client) -> Result<serde_json::Value, String> {
    api_get(client, "/quests").await
}

/// Turns a finished quest in to its giver for the reward.
pub async fn api_claim_quest(client: &Client, id: &str) -> Result<serde_json::Value, String> {
    api_buy(client, "/quests/claim", serde_json::json!({ "id": id })).await
}

/// GETs a JSON reply, with the server's error message on a refusal.
async fn api_get(client: &Client, path: &str) -> Result<serde_json::Value, String> {
    let resp = api_fetch(client, reqwest::Method::GET, path, None)
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

/// Claims the month's best climber's reward from the Tower Guard.
pub async fn api_claim_tower_reward(client: &Client) -> Result<serde_json::Value, String> {
    api_buy(client, "/npc/tower-guard/claim", serde_json::json!({})).await
}

/// Starts the caller's Tower climb over: back to floor 1 with no boons, the
/// month's best floor kept. A refusal comes back as `{ ok: false, reason }`.
pub async fn api_reset_tower_climb(client: &Client) -> Result<serde_json::Value, String> {
    api_post_with_reason(client, "/npc/tower-guard/reset", serde_json::json!({})).await
}

/// Buys from Medea, who's always in Town: sweets and potions.
pub async fn api_buy_from_medea(
    client: &Client,
    item_id: &str,
    quantity: u32,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({ "itemId": item_id, "quantity": quantity });
    api_buy(client, "/npc/medea/buy", body).await
}

/// Puts one copy (or a stack of a stackable item) up on Plutus's market
/// board at a fixed price for the lot. The copies leave the bank: the reply
/// carries the new item state.
pub async fn api_market_list(
    client: &Client,
    unit_id: &str,
    price: u32,
    quantity: u32,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({
        "unitId": unit_id,
        "price": price,
        "quantity": quantity,
    });
    api_buy(client, "/market/list", body).await
}

/// Takes a listing off the board. The copy waits there to be collected.
pub async fn api_market_cancel(
    client: &Client,
    listing_id: &str,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({ "listingId": listing_id });
    api_buy(client, "/market/cancel", body).await
}

/// Buys a listing off the board, paying now: `quantity` copies of a stack
/// whose price splits evenly, or all of it when `None`.
pub async fn api_market_buy(
    client: &Client,
    listing_id: &str,
    quantity: Option<u32>,
) -> Result<serde_json::Value, String> {
    let mut body = serde_json::json!({ "listingId": listing_id });
    if let Some(quantity) = quantity {
        body["quantity"] = quantity.into();
    }
    api_buy(client, "/market/buy", body).await
}

/// Collects everything waiting at the board: coins from sales, and copies
/// that didn't sell (unless the bank is full: `itemsLeft` says how many).
pub async fn api_market_collect(client: &Client) -> Result<serde_json::Value, String> {
    api_buy(client, "/market/collect", serde_json::json!({})).await
}

/// What's for sale on the board, cheapest first, a page at a time; only
/// those items' listings when `item_ids` is given (one item, or a search).
pub async fn api_market_browse(
    client: &Client,
    item_ids: Option<&[String]>,
    offset: u32,
) -> Result<serde_json::Value, String> {
    let mut path = format!("/market/browse?offset={offset}");
    if let Some(item_ids) = item_ids.filter(|ids| !ids.is_empty()) {
        path.push_str(&format!(
            "&itemIds={}",
            urlencoding::encode(&item_ids.join(","))
        ));
    }
    api_get(client, &path).await
}

/// The player's own side of the board: what's up, and what's waiting.
pub async fn api_market_mine(client: &Client) -> Result<serde_json::Value, String> {
    api_get(client, "/market/mine").await
}

/// Eats one consumable from the bank; the reply carries the new item state
/// and vitals, or the server's reason it refused (full, knocked out, …).
pub async fn api_eat_item(client: &Client, item_id: &str) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({ "itemId": item_id });
    api_buy(client, "/inventory/eat", body).await
}

/// POSTs a purchase, with the server's error message on a refusal.
async fn api_buy(
    client: &Client,
    path: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let resp = api_fetch(client, reqwest::Method::POST, path, Some(body))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

pub async fn api_fetch_store_products(client: &Client) -> Option<Vec<StoreProduct>> {
    let resp = api_fetch(client, reqwest::Method::GET, "/store/products", None).await?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    serde_json::from_value(data["products"].clone()).ok()
}

/// What the last premium fetch attempt produced, and when it happened.
///
/// A *failed* attempt is recorded too, with `items` left at the last good
/// listing (or `None` if we never had one). Caching the failure is the whole
/// point: the case this exists for is a cold cache being hammered into 429s,
/// and a cache that only remembers successes would let every one of those
/// callers through to the rate limiter.
struct PremiumCache {
    /// Last listing we successfully fetched, kept across failures so a
    /// transient 429 doesn't empty the shelf.
    items: Option<Vec<PremiumItem>>,
    /// When we last *attempted*, whether or not it worked.
    attempted_at: u64,
    /// Whether that attempt succeeded — picks which TTL applies.
    ok: bool,
}

/// Guarded by a `tokio::sync::Mutex` held *across* the network call, which is
/// what makes this a request deduper and not just a TTL cache: callers that
/// arrive while a fetch is in flight queue on the lock, then re-check the TTL
/// and return the value the winner just stored instead of issuing their own
/// request.
static PREMIUM_CACHE: Mutex<Option<PremiumCache>> = Mutex::const_new(None);

/// Premium listings change only when a product is edited in the Stripe
/// Dashboard, so a minute of staleness costs nothing and keeps a remounting
/// store off the rate limiter.
const PREMIUM_TTL_MS: u64 = 60_000;

/// Backoff after a failed attempt. Much shorter than `PREMIUM_TTL_MS` so a
/// transient 429 doesn't leave the shelf empty for a full minute, but long
/// enough that a burst of callers costs one request rather than one each.
const PREMIUM_RETRY_MS: u64 = 10_000;

/// Items sold for money. An empty list is the normal answer when Stripe has
/// no such products configured, so a failure here is not distinguished from
/// "none for sale" — either way the store shows its coin-priced cards.
///
/// Cached for `PREMIUM_TTL_MS`. Every call costs a Stripe API request
/// server-side and shares the general 120/min per-IP bucket with every other
/// endpoint, so an unthrottled caller could — and did — flood it into 429s.
///
/// On failure the last good listing is served rather than `None`: both callers
/// above this (`fetch_premium_items`'s `unwrap_or_default` and the store view's
/// `setPremium([])`) collapse "the call failed" into "nothing is for sale", so
/// without this a single 429 empties the premium shelf.
pub async fn api_fetch_premium_items(client: &Client) -> Option<Vec<PremiumItem>> {
    let mut cache = PREMIUM_CACHE.lock().await;
    if let Some(entry) = cache.as_ref() {
        let ttl = if entry.ok {
            PREMIUM_TTL_MS
        } else {
            PREMIUM_RETRY_MS
        };
        if now_ms().saturating_sub(entry.attempted_at) < ttl {
            return entry.items.clone();
        }
    }

    // Taken before the request so the failure paths below can serve it without
    // holding a borrow of `cache` across the write at the end.
    let stale = cache.as_ref().and_then(|e| e.items.clone());

    // Records the attempt so a burst of callers costs one request, then hands
    // back the last good listing (if any) rather than "nothing for sale".
    let fail = |cache: &mut Option<PremiumCache>| {
        *cache = Some(PremiumCache {
            items: stale.clone(),
            attempted_at: now_ms(),
            ok: false,
        });
        stale.clone()
    };

    let resp = match api_fetch(client, reqwest::Method::GET, "/store/premium", None).await {
        Some(r) => r,
        None => return fail(&mut cache),
    };
    let status = resp.status();
    if !status.is_success() {
        log::warn!("Premium items request failed: {}", status);
        return fail(&mut cache);
    }
    let data: serde_json::Value = match resp.json().await {
        Ok(d) => d,
        Err(_) => return fail(&mut cache),
    };
    let items: Option<Vec<PremiumItem>> = serde_json::from_value(data["items"].clone()).ok();
    // Logged at info because zero is both the normal answer (nothing is
    // configured for sale) and the confusing one (a product exists in Stripe
    // but is filtered out) — and those are indistinguishable without this.
    match &items {
        Some(v) => log::info!("Premium items: {} for sale", v.len()),
        None => log::warn!("Premium items response could not be parsed"),
    }
    match items {
        Some(v) => {
            *cache = Some(PremiumCache {
                items: Some(v.clone()),
                attempted_at: now_ms(),
                ok: true,
            });
            Some(v)
        }
        None => fail(&mut cache),
    }
}

/// Creates a Stripe Checkout Session for `product_id` and returns the URL to
/// open in the system browser. Currency is credited only by the webhook once
/// Stripe confirms payment — this call never mutates local/server balances.
///
/// Returns `Ok(None)` when the server is running its Stripe-less test-mode
/// bypass (no `STRIPE_SECRET_KEY` configured, non-production only) — in that
/// case the order was already fulfilled server-side and there is no URL to
/// open.
pub async fn api_create_checkout(
    client: &Client,
    product_id: &str,
) -> Result<Option<String>, String> {
    let body = serde_json::json!({ "productId": product_id });
    let resp = api_fetch(client, reqwest::Method::POST, "/store/checkout", Some(body))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    if let Some(url) = data["url"].as_str() {
        return Ok(Some(url.to_string()));
    }
    if data["testMode"].as_bool() == Some(true) {
        return Ok(None);
    }
    Err("Unexpected checkout response".to_string())
}

pub async fn api_create_trade(
    client: &Client,
    target_friend_code: &str,
) -> Option<serde_json::Value> {
    let body = serde_json::json!({ "targetFriendCode": target_friend_code });
    let resp = api_fetch(client, reqwest::Method::POST, "/trade/create", Some(body)).await?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json().await.ok()
}

pub async fn api_join_trade(client: &Client, trade_id: &str) -> bool {
    let body = serde_json::json!({ "tradeId": trade_id });
    match api_fetch(client, reqwest::Method::POST, "/trade/join", Some(body)).await {
        Some(r) => r.status().is_success(),
        None => false,
    }
}

pub async fn api_update_trade_offer(
    client: &Client,
    trade_id: &str,
    offer: &TradeOfferRequest,
) -> bool {
    let body = serde_json::json!({ "tradeId": trade_id, "offer": offer });
    match api_fetch(client, reqwest::Method::POST, "/trade/offer", Some(body)).await {
        Some(r) => r.status().is_success(),
        None => false,
    }
}

pub async fn api_lock_trade(client: &Client, trade_id: &str) -> bool {
    let body = serde_json::json!({ "tradeId": trade_id });
    match api_fetch(client, reqwest::Method::POST, "/trade/lock", Some(body)).await {
        Some(r) => r.status().is_success(),
        None => false,
    }
}

pub async fn api_accept_trade(client: &Client, trade_id: &str) -> Option<serde_json::Value> {
    let body = serde_json::json!({ "tradeId": trade_id });
    let resp = api_fetch(client, reqwest::Method::POST, "/trade/accept", Some(body)).await?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json().await.ok()
}

pub async fn api_cancel_trade(client: &Client, trade_id: &str) -> bool {
    let body = serde_json::json!({ "tradeId": trade_id });
    match api_fetch(client, reqwest::Method::POST, "/trade/cancel", Some(body)).await {
        Some(r) => r.status().is_success(),
        None => false,
    }
}

pub async fn api_fetch_leaderboard(
    client: &Client,
    board: Option<&str>,
) -> Option<serde_json::Value> {
    let path = match board {
        Some(b) => format!("/leaderboard?board={b}"),
        None => "/leaderboard".to_string(),
    };
    let resp = api_fetch(client, reqwest::Method::GET, &path, None).await?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    Some(data["entries"].clone())
}

/// The band reads the webview may ask for through `band_get`, each a path
/// under `/band`.
const BAND_GET_PATHS: [&str; 4] = ["", "/log", "/log?warehouse=1", "/warehouse"];

/// The band actions the webview may take through `band_post`, each a path
/// under `/band`.
const BAND_POST_PATHS: [&str; 19] = [
    "/check",
    "/charter",
    "/found",
    "/invite",
    "/invite/withdraw",
    "/invite/answer",
    "/leave",
    "/kick",
    "/role",
    "/crown",
    "/claim",
    "/notice",
    "/rename",
    "/disband",
    "/prefs",
    "/warehouse/deposit",
    "/warehouse/withdraw",
    "/warehouse/open",
    "/donate",
];

/// The path on the web API for a band call, or an error when it isn't one
/// of `allowed`: the two band commands are generic, so the list is what
/// keeps the webview to the band routes.
fn band_path(allowed: &[&str], path: &str) -> Result<String, String> {
    if allowed.contains(&path) {
        Ok(format!("/band{path}"))
    } else {
        Err(format!("Unknown band path: {path}"))
    }
}

/// What a band action's answer comes to for the webview. A success is its
/// body with `ok: true`; a refusal (a 4xx carrying the line to show) is a
/// value too, `ok: false` with that line and its reason, since the UI shows
/// it rather than failing. Anything else is an error. A 401 is one as well:
/// that's the session, not the band, saying no.
fn band_reply(status: StatusCode, data: serde_json::Value) -> Result<serde_json::Value, String> {
    if status.is_success() {
        let serde_json::Value::Object(mut body) = data else {
            return Err(format!("Server returned {status}"));
        };
        body.insert("ok".into(), true.into());
        return Ok(body.into());
    }
    let Some(error) = data["error"].as_str() else {
        return Err(format!("Server returned {status}"));
    };
    if !status.is_client_error() || status == StatusCode::UNAUTHORIZED {
        return Err(error.to_string());
    }
    // A refusal from outside the band routes (a malformed body, the rate
    // limiter) has a line to show but no reason code.
    let mut refusal = serde_json::json!({
        "ok": false,
        "error": error,
        "reason": data["reason"].as_str().unwrap_or(""),
    });
    for key in ["until", "need", "left"] {
        if !data[key].is_null() {
            refusal[key] = data[key].clone();
        }
    }
    Ok(refusal)
}

/// Reads one of the band's views (the band, its log, its warehouse).
pub async fn api_band_get(client: &Client, path: &str) -> Result<serde_json::Value, String> {
    let path = band_path(&BAND_GET_PATHS, path)?;
    let resp = api_fetch(client, reqwest::Method::GET, &path, None)
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

/// Takes a band action. `Ok` carries `ok: true` with the route's answer, or
/// `ok: false` with the refusal (see `band_reply`); `Err` is a failure to
/// get an answer at all.
pub async fn api_band_post(
    client: &Client,
    path: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let path = band_path(&BAND_POST_PATHS, path)?;
    let resp = api_fetch(client, reqwest::Method::POST, &path, Some(body))
        .await
        .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value = serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
    band_reply(status, data)
}

/// Artist portraits already resolved this session, by lowercased artist.
/// Albums and playlists repeat an artist track after track, and each lookup
/// is a Vercel call plus a Spotify search. Only hits are kept, so a failed
/// lookup is retried on the artist's next track.
static ARTIST_IMAGES: std::sync::LazyLock<std::sync::Mutex<HashMap<String, String>>> =
    std::sync::LazyLock::new(Default::default);
/// Plenty for a listening session; past it the cache starts over.
const ARTIST_IMAGES_MAX: usize = 256;

/// Artist portrait photo for the now-playing bar's background, resolved
/// server-side (Spotify search — the client credentials never ship in the app).
pub async fn api_fetch_artist_image(client: &Client, artist: &str) -> Option<String> {
    let key = artist.to_lowercase();
    if let Some(url) = ARTIST_IMAGES.lock().unwrap().get(&key) {
        return Some(url.clone());
    }
    let path = format!("/artist-image?artist={}", urlencoding::encode(artist));
    let resp = api_fetch(client, reqwest::Method::GET, &path, None).await?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    let url = data["url"].as_str()?.to_string();
    let mut images = ARTIST_IMAGES.lock().unwrap();
    if images.len() >= ARTIST_IMAGES_MAX {
        images.clear();
    }
    images.insert(key, url.clone());
    Some(url)
}

pub async fn api_fetch_active_events(client: &Client) -> Option<ActiveEventsResponse> {
    // Ported to a Supabase Edge Function (co-located with Postgres, off
    // Vercel), like /sync and /chat: the events watch loop polls it every
    // 120 s regardless of window visibility, on top of the UI's own polls.
    let url = format!("{}/events-active", functions_base());
    let anon = supabase_anon_key();
    let resp = api_fetch_full(client, reqwest::Method::GET, &url, None, Some(&anon)).await?;
    let status = resp.status();
    if !status.is_success() {
        log::warn!("events-active fetch failed: HTTP {status}");
        return None;
    }
    match resp.json::<ActiveEventsResponse>().await {
        Ok(data) => Some(data),
        Err(e) => {
            log::warn!("events-active response parse failed: {e}");
            None
        }
    }
}

/// A signed pass into the multiplayer Town (`town-ticket` edge function):
/// `{ ticket, url, exp, vitals }`. `map` asks for a pass to a room that
/// needs one (the boss room); the rest take any. Errors are `"off"` when
/// multiplayer is switched off server-side or not deployed yet (don't retry
/// soon), the server's own reason (`"sealed"`, `"down"`) when it turns the
/// herzie away, and `"unavailable"` otherwise.
pub async fn api_fetch_town_ticket(
    client: &Client,
    map: Option<&str>,
) -> Result<serde_json::Value, String> {
    let mut url = format!("{}/town-ticket", functions_base());
    if let Some(map) = map {
        url.push_str(&format!("?map={}", urlencoding::encode(map)));
    }
    let anon = supabase_anon_key();
    let resp = api_fetch_full(client, reqwest::Method::GET, &url, None, Some(&anon))
        .await
        .ok_or_else(|| "unavailable".to_string())?;
    let status = resp.status();
    if status == reqwest::StatusCode::SERVICE_UNAVAILABLE
        || status == reqwest::StatusCode::NOT_FOUND
    {
        return Err("off".into());
    }
    if !status.is_success() {
        // A refusal the app can act on (the cave is sealed, you're knocked
        // out) comes with a one-word reason.
        if status == reqwest::StatusCode::FORBIDDEN {
            if let Ok(data) = resp.json::<serde_json::Value>().await {
                if let Some(reason) = data["reason"].as_str() {
                    return Err(reason.to_string());
                }
            }
        }
        log::warn!("town-ticket fetch failed: HTTP {status}");
        return Err("unavailable".into());
    }
    resp.json::<serde_json::Value>().await.map_err(|e| {
        log::warn!("town-ticket response parse failed: {e}");
        "unavailable".to_string()
    })
}

/// A herzie's health through the `town-vitals` edge function: `"vitals"`
/// reads it, `"respawn"` brings a knocked-out herzie back with half its
/// health. Returns `{ vitals }`.
pub async fn api_town_vitals(client: &Client, action: &str) -> Result<serde_json::Value, String> {
    let url = format!("{}/town-vitals", functions_base());
    let anon = supabase_anon_key();
    let body = serde_json::json!({ "action": action });
    let resp = api_fetch_full(client, reqwest::Method::POST, &url, Some(body), Some(&anon))
        .await
        .ok_or_else(|| "unavailable".to_string())?;
    let status = resp.status();
    if !status.is_success() {
        log::warn!("town-vitals {action} failed: HTTP {status}");
        return Err("unavailable".into());
    }
    resp.json::<serde_json::Value>().await.map_err(|e| {
        log::warn!("town-vitals response parse failed: {e}");
        "unavailable".to_string()
    })
}

/// Grants one play of a hint's audio snippet and returns a short-lived
/// signed URL. Surfaces the server's error message (e.g. "No plays
/// remaining", "Hint is locked") so the Events tab can show why playback
/// was refused.
pub async fn api_play_hint_audio(
    client: &Client,
    event_id: &str,
    hint_index: u32,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({ "eventId": event_id, "hintIndex": hint_index });
    let resp = api_fetch(
        client,
        reqwest::Method::POST,
        "/events/hint-audio/play",
        Some(body),
    )
    .await
    .ok_or_else(|| "Network error".to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("Read error: {e}"))?;
    let data: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| format!("Server returned {status}"))?;
    if !status.is_success() {
        let msg = data["error"].as_str().unwrap_or("Unknown error");
        return Err(msg.to_string());
    }
    Ok(data)
}

pub async fn api_fetch_previous_hunt(
    client: &Client,
) -> Option<(Vec<GameEvent>, Option<GameEvent>)> {
    let resp = api_fetch(client, reqwest::Method::GET, "/events/previous-hunt", None).await?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    let events: Vec<GameEvent> = serde_json::from_value(data["events"].clone()).unwrap_or_default();
    let next: Option<GameEvent> = data.get("next").and_then(|v| {
        if v.is_null() {
            None
        } else {
            serde_json::from_value(v.clone()).ok()
        }
    });
    Some((events, next))
}

/// GET /trade/ongoing — all non-terminal trades for the current user, so the
/// UI can offer a way back into a trade after closing the window.
pub async fn api_fetch_ongoing_trades(client: &Client) -> Option<serde_json::Value> {
    let resp = api_fetch(client, reqwest::Method::GET, "/trade/ongoing", None).await?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    Some(data["trades"].clone())
}

/// The trade as it stands. `with_names` asks for both parties' names, which
/// can't change mid-trade, so the client asks only on its first poll.
pub async fn api_poll_trade(client: &Client, trade_id: &str, with_names: bool) -> Option<Trade> {
    let path = format!(
        "/trade/status?tradeId={}{}",
        urlencoding::encode(trade_id),
        if with_names { "" } else { "&names=0" }
    );
    let resp = api_fetch(client, reqwest::Method::GET, &path, None).await?;
    if !resp.status().is_success() {
        return None;
    }
    let data: serde_json::Value = resp.json().await.ok()?;
    serde_json::from_value(data["trade"].clone()).ok()
}

pub async fn api_chat_fetch(client: &Client) -> Option<ChatFetchResponse> {
    // Ported to a Supabase Edge Function (co-located with Postgres, off Vercel),
    // like /sync: it lives on the functions base URL and needs the anon key as
    // `apikey`.
    let url = format!("{}/chat?limit=50", functions_base());
    let anon = supabase_anon_key();
    let resp = api_fetch_full(client, reqwest::Method::GET, &url, None, Some(&anon)).await?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json().await.ok()
}

pub async fn api_chat_send(
    client: &Client,
    content: &str,
    item_refs: &[String],
    user_refs: &[String],
) -> Option<ChatMessage> {
    let body = serde_json::json!({
        "content": content,
        "itemRefs": item_refs,
        "userRefs": user_refs,
    });
    let url = format!("{}/chat", functions_base());
    let anon = supabase_anon_key();
    let resp = api_fetch_full(client, reqwest::Method::POST, &url, Some(body), Some(&anon)).await?;
    if !resp.status().is_success() {
        return None;
    }
    let result: ChatSendResponse = resp.json().await.ok()?;
    Some(result.message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn function_error_says_what_the_function_or_its_gateway_said() {
        let not_found = reqwest::StatusCode::NOT_FOUND;
        // The function's own refusal, as it words it.
        assert_eq!(
            function_error(
                "tutorial",
                reqwest::StatusCode::FORBIDDEN,
                &serde_json::json!({ "error": "Not available for this account" }),
            ),
            "Not available for this account"
        );
        // A function that isn't deployed: the gateway answers, with no `error`.
        assert_eq!(
            function_error(
                "tutorial",
                not_found,
                &serde_json::json!({ "code": "NOT_FOUND", "message": "Requested function was not found" }),
            ),
            "tutorial: Requested function was not found (404)"
        );
        assert_eq!(
            function_error("tutorial", not_found, &serde_json::json!({})),
            "tutorial: server returned 404 Not Found"
        );
    }

    #[test]
    fn band_paths_are_held_to_the_lists() {
        for path in ["", "/log", "/log?warehouse=1", "/warehouse"] {
            assert_eq!(band_path(&BAND_GET_PATHS, path), Ok(format!("/band{path}")));
        }
        // Not a read, a path that climbs out, a query the list doesn't name.
        for path in [
            "/leave",
            "/warehouse/deposit",
            "/../inventory",
            "/log?warehouse=0",
            "/log/",
            "log",
            "?x=1",
        ] {
            assert!(band_path(&BAND_GET_PATHS, path).is_err(), "{path}");
        }

        for path in [
            "/check",
            "/charter",
            "/found",
            "/invite",
            "/invite/withdraw",
            "/invite/answer",
            "/leave",
            "/kick",
            "/role",
            "/crown",
            "/claim",
            "/notice",
            "/rename",
            "/disband",
            "/prefs",
            "/warehouse/deposit",
            "/warehouse/withdraw",
            "/warehouse/open",
            "/donate",
        ] {
            assert_eq!(
                band_path(&BAND_POST_PATHS, path),
                Ok(format!("/band{path}"))
            );
        }
        for path in [
            "",
            "/log",
            "/warehouse",
            "/invite/",
            "/invite/accept",
            "/../admin/band",
            "/donate?amount=1",
            "donate",
            "/Leave",
        ] {
            assert!(band_path(&BAND_POST_PATHS, path).is_err(), "{path}");
        }
    }

    #[test]
    fn a_band_answer_is_ok_with_its_body() {
        let reply = band_reply(
            StatusCode::OK,
            serde_json::json!({ "newCurrency": 40, "band": { "membership": null } }),
        )
        .unwrap();
        assert_eq!(reply["ok"], true);
        assert_eq!(reply["newCurrency"], 40);
        assert!(reply["band"].is_object());
        // A success without a body to add to is not an answer.
        assert!(band_reply(StatusCode::OK, serde_json::Value::Null).is_err());
    }

    #[test]
    fn a_band_refusal_is_a_value_with_what_explains_it() {
        let reply = band_reply(
            StatusCode::CONFLICT,
            serde_json::json!({
                "error": "You left a band less than a day ago",
                "reason": "cooldown",
                "until": "2026-12-12T10:00:00Z",
                "extra": 1
            }),
        )
        .unwrap();
        assert_eq!(
            reply,
            serde_json::json!({
                "ok": false,
                "error": "You left a band less than a day ago",
                "reason": "cooldown",
                "until": "2026-12-12T10:00:00Z"
            })
        );
        let reply = band_reply(
            StatusCode::CONFLICT,
            serde_json::json!({ "error": "You can give 5,000 coins a day", "reason": "cap", "left": 0 }),
        )
        .unwrap();
        assert_eq!(reply["left"], 0);
        let reply = band_reply(
            StatusCode::CONFLICT,
            serde_json::json!({ "error": "The charter needs more signatures", "reason": "signatures", "need": 2 }),
        )
        .unwrap();
        assert_eq!(reply["need"], 2);
        assert!(reply.get("until").is_none());
        // A 4xx from outside the band routes still has a line to show.
        let reply = band_reply(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "Invalid request" }),
        )
        .unwrap();
        assert_eq!(reply["ok"], false);
        assert_eq!(reply["reason"], "");
    }

    #[test]
    fn a_band_call_that_failed_is_an_error() {
        assert_eq!(
            band_reply(
                StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "Something went wrong", "reason": "x" }),
            ),
            Err("Something went wrong".to_string())
        );
        assert!(band_reply(StatusCode::BAD_GATEWAY, serde_json::Value::Null).is_err());
        // No line to show: nothing the UI could present as a refusal.
        assert!(band_reply(StatusCode::CONFLICT, serde_json::Value::Null).is_err());
        assert!(band_reply(
            StatusCode::UNAUTHORIZED,
            serde_json::json!({ "error": "Unauthorized" })
        )
        .is_err());
    }

    // One test because the helpers mutate a single process-global atomic;
    // splitting would race under cargo's parallel test runner.
    #[test]
    fn reachable_lifecycle() {
        reset_reachable_for_test();
        assert_eq!(ms_since_reachable(), u64::MAX);
        mark_reachable_for_test();
        assert!(ms_since_reachable() < 1_000);
    }

    /// Stand-in for a response body we didn't get or couldn't parse.
    const NO_BODY: serde_json::Value = serde_json::Value::Null;

    #[test]
    fn refresh_fatal_for_hard_auth_failures() {
        // Hard auth failures — refresh token is dead, clear the session.
        assert!(is_refresh_fatal(StatusCode::UNAUTHORIZED, &NO_BODY));
        assert!(is_refresh_fatal(StatusCode::FORBIDDEN, &NO_BODY));

        // Transient failures — must NOT clear the session. These were the
        // cause of the <2h logout bug: the middleware rate limiter returns
        // 429 when concurrent refresh attempts pile up, and serverless cold
        // starts return 5xx.
        assert!(!is_refresh_fatal(StatusCode::TOO_MANY_REQUESTS, &NO_BODY));
        assert!(!is_refresh_fatal(
            StatusCode::INTERNAL_SERVER_ERROR,
            &NO_BODY
        ));
        assert!(!is_refresh_fatal(StatusCode::BAD_GATEWAY, &NO_BODY));
        assert!(!is_refresh_fatal(StatusCode::SERVICE_UNAVAILABLE, &NO_BODY));
        assert!(!is_refresh_fatal(StatusCode::GATEWAY_TIMEOUT, &NO_BODY));
    }

    // GoTrue (which we now call directly instead of going through Vercel)
    // reports a dead refresh token as 400, not 401. If this regressed, an
    // expired session would retry forever instead of falling through to the
    // login screen.
    #[test]
    fn refresh_fatal_for_this_projects_gotrue_400() {
        // Verbatim body observed from this project's GoTrue for an unknown
        // refresh token (probed 2026-09-12). Note `error_code` is the generic
        // `validation_failed` — the message is the only discriminator.
        let observed = serde_json::json!({
            "code": 400,
            "error_code": "validation_failed",
            "msg": "Refresh token is not valid",
        });
        assert!(is_refresh_fatal(StatusCode::BAD_REQUEST, &observed));
    }

    #[test]
    fn refresh_fatal_for_other_gotrue_versions_400() {
        let invalid_grant = serde_json::json!({
            "error": "invalid_grant",
            "error_description": "Invalid Refresh Token: Refresh Token Not Found",
        });
        assert!(is_refresh_fatal(StatusCode::BAD_REQUEST, &invalid_grant));

        for code in ["refresh_token_not_found", "refresh_token_already_used"] {
            let named = serde_json::json!({ "code": 400, "error_code": code });
            assert!(
                is_refresh_fatal(StatusCode::BAD_REQUEST, &named),
                "{code} should be fatal"
            );
        }
    }

    // A rotated/bad anon key is rejected by Supabase's API gateway with 401
    // before GoTrue sees the grant. Clearing the session there would brick every
    // shipped client permanently, since the refresh token it destroys is the
    // only thing that could retry once the key is fixed.
    #[test]
    fn refresh_not_fatal_for_gateway_api_key_rejection() {
        // Verbatim bodies observed from the gateway (probed 2026-09-12).
        for message in ["Invalid API key", "No API key found in request"] {
            let body = serde_json::json!({
                "message": message,
                "hint": "Double check your Supabase `anon` or `service_role` API key.",
            });
            assert!(
                !is_refresh_fatal(StatusCode::UNAUTHORIZED, &body),
                "{message} must not clear the session"
            );
        }
    }

    #[test]
    fn refresh_still_fatal_for_401_from_the_legacy_vercel_route() {
        // Older builds point at /api/auth/refresh, which reports a dead refresh
        // token as a bare 401 — that must keep clearing the session.
        let legacy = serde_json::json!({ "error": "Failed to refresh token" });
        assert!(is_refresh_fatal(StatusCode::UNAUTHORIZED, &legacy));
        assert!(is_refresh_fatal(StatusCode::UNAUTHORIZED, &NO_BODY));
    }

    #[test]
    fn refresh_not_fatal_for_400_unrelated_to_the_token() {
        // A 400 about something other than the refresh token is our bug, not a
        // dead session — retrying is right, logging the user out is not.
        let other = serde_json::json!({
            "code": 400,
            "error_code": "validation_failed",
            "msg": "Unsupported grant_type",
        });
        assert!(!is_refresh_fatal(StatusCode::BAD_REQUEST, &other));
        // A 400 we can't parse at all also stays non-fatal.
        assert!(!is_refresh_fatal(StatusCode::BAD_REQUEST, &NO_BODY));
    }

    #[test]
    fn needs_refresh_window() {
        let now = now_ms();
        let base = SessionData {
            access_token: "a".into(),
            refresh_token: "r".into(),
            expires_at: 0,
            user_id: "u".into(),
        };

        // Within 10 min of expiry → refresh.
        assert!(needs_refresh(&SessionData {
            expires_at: now + 5 * 60 * 1000,
            ..base.clone()
        }));
        // Already expired → refresh.
        assert!(needs_refresh(&SessionData {
            expires_at: now.saturating_sub(60_000),
            ..base.clone()
        }));
        // Plenty of headroom → no-op (this is the hot path).
        assert!(!needs_refresh(&SessionData {
            expires_at: now + 30 * 60 * 1000,
            ..base.clone()
        }));
        // No refresh token → can't refresh anyway.
        assert!(!needs_refresh(&SessionData {
            refresh_token: String::new(),
            expires_at: 0,
            ..base
        }));
    }
}
