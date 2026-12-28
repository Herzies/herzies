use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HerzieAppearance {
    pub head_index: u32,
    pub eyes_index: u32,
    pub mouth_index: u32,
    pub accessory_index: u32,
    pub limbs_index: u32,
    pub body_index: u32,
    pub legs_index: u32,
    pub color_scheme: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Herzie {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub appearance: HerzieAppearance,
    pub xp: f64,
    pub level: u32,
    pub stage: u32,
    pub total_minutes_listened: f64,
    pub genre_minutes: HashMap<String, f64>,
    pub friend_code: String,
    pub friend_codes: Vec<String>,
    pub last_craving_date: String,
    pub last_craving_genre: String,
    pub streak_days: u32,
    pub streak_last_date: Option<String>,
    pub currency: u32,
    /// "Share what you're listening to" in Settings. Herzies saved to disk
    /// (or served) before the setting existed read as sharing, its default.
    #[serde(default = "default_true")]
    pub share_listening: bool,
    /// Picked once at stage 2 ("bard", "record_slinger", "percussionist");
    /// `None` until then, and from a server or a saved herzie that predates
    /// classes.
    #[serde(default)]
    pub class: Option<String>,
    /// Stat points spent. `None` from a server or a saved herzie that
    /// predates stat points; what's left to spend is the frontend's sum.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stat_points: Option<StatPoints>,
    /// The title worn under the name (TITLES ids in @herzies/shared), or
    /// `None` for none. Also `None` from a server that predates titles.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

/// Points spent on each stat. Mirrors `StatPoints` in @herzies/shared.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatPoints {
    #[serde(default)]
    pub stamina: u32,
    #[serde(default)]
    pub sonic_power: u32,
    #[serde(default)]
    pub euphony: u32,
    #[serde(default)]
    pub timing: u32,
}

/// One class skill the herzie knows. Mirrors `HerzieSkill` in @herzies/shared.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HerzieSkill {
    pub skill_id: String,
    pub level: u32,
    /// Cumulative skill XP.
    pub xp: f64,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HerzieProfile {
    pub name: String,
    pub friend_code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub global_rank: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub global_total: Option<u32>,
    pub stage: u32,
    pub level: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub currency: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub appearance: Option<HerzieAppearance>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_artists: Option<Vec<TopArtist>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub equipped: Option<HashMap<String, serde_json::Value>>,
    /// Stat totals (statKey -> value) — see `getHerzieStats` in
    /// @herzies/shared. Keyed by name rather than a fixed struct so a new stat
    /// on the server does not need a Rust change to reach the UI.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stats: Option<HashMap<String, f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub now_playing: Option<ProfileNowPlaying>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_played: Option<ProfileLastPlayed>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub song_hunt_wins: Option<u32>,
    /// Set on a friend who keeps their listening private: now/last played and
    /// top artists are withheld, and `is_listening` is all there is to go on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub listening_hidden: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_listening: Option<bool>,
    /// The title worn under the name (TITLES ids in @herzies/shared).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The founded band it belongs to (ProfileBand in @herzies/shared),
    /// passed through as-is: the webview is its only reader. `None` for a
    /// herzie without one, and from a server or a cache that predates bands.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub band: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopArtist {
    pub name: String,
    pub plays: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileNowPlaying {
    pub title: String,
    pub artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album_art_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileLastPlayed {
    pub title: String,
    pub artist: String,
    pub listened_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album_art_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct SyncRequest {
    pub now_playing: Option<NowPlayingPayload>,
    pub minutes_listened: f64,
    pub genres: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingPayload {
    pub title: String,
    pub artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    /// The Cover Art Archive's remote artwork URL only — never the local system/data: URL
    /// (see `sync_tick`), which can be a multi-MB base64 blob unfit for the
    /// server or other viewers' clients.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album_art_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResponse {
    pub herzie: Herzie,
    pub notifications: Vec<EventNotification>,
    pub multipliers: Vec<ActiveMultiplier>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_trade_request: Option<PendingTradeRequest>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_friend_request: Option<PendingFriendRequest>,
    #[serde(default)]
    pub incoming_friend_requests: Vec<FriendRequestSummary>,
    #[serde(default)]
    pub outgoing_friend_requests: Vec<FriendRequestSummary>,
    #[serde(default)]
    pub pending_drops: Vec<PendingDrop>,
    /// A worn spirit left a landed drop behind for want of bank room — the
    /// server's own verdict, since only its pickup pass checks for room.
    /// `None` from a server older than this field.
    #[serde(default)]
    pub pickup_blocked: Option<bool>,
    /// Authoritative inventory, carried on every sync so mutations don't each
    /// have to re-fetch `/inventory`. `None` only when talking to a server
    /// older than this field.
    #[serde(default)]
    pub inventory: Option<Inventory>,
    /// Authoritative equip state, carried for the same reason as `inventory`.
    #[serde(default)]
    pub equipped: Option<HashMap<String, serde_json::Value>>,
    /// Dice-upgrade levels (itemId -> 0-3), carried for the same reason as
    /// `inventory` — see MAX_ITEM_UPGRADE_LEVEL in @herzies/shared.
    #[serde(default)]
    pub item_upgrades: Option<ItemUpgrades>,
    /// Every owned copy of every item, each with its own upgrade level and
    /// worn slot. The source of truth — `inventory`, `equipped` and
    /// `item_upgrades` above are derived from these server-side. `None` only
    /// when talking to a server older than this field.
    #[serde(default)]
    pub units: Option<Vec<ItemUnit>>,
    /// Inventory Expansions owned — see `bankCapacity` in @herzies/shared.
    /// `None` only when talking to a server older than this field, in which
    /// case the local count is left alone.
    #[serde(default)]
    pub bank_expansions: Option<u32>,
    /// Emotes owned. `None` from a server older than this field: the local
    /// list is left alone.
    #[serde(default)]
    pub emotes: Option<Vec<String>>,
    /// The Crystal (00140). `None` from a server older than it.
    #[serde(default)]
    pub crystal: Option<serde_json::Value>,
    /// The class skills, once a class is chosen. `None` before then, from a
    /// server older than classes, or when the read failed: the local list is
    /// left alone.
    #[serde(default)]
    pub skills: Option<Vec<HerzieSkill>>,
    /// Titles earned that the app hasn't announced yet (TITLES ids). The
    /// server marks them announced as it sends them, so each arrives once.
    #[serde(default)]
    pub new_titles: Vec<String>,
    /// The loadouts — see `LoadoutState`. `None` from a server that doesn't
    /// send them here, leaving the local copy alone.
    #[serde(default)]
    pub loadouts: Option<LoadoutState>,
    /// The herzie's band (BandSync in @herzies/shared), passed through
    /// as-is. `None` from a server older than bands.
    #[serde(default)]
    pub band: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingTradeRequest {
    pub trade_id: String,
    pub from_name: String,
    pub from_friend_code: String,
}

/// A world drop waiting to be collected — removed from the list once picked
/// up (manually, by id, or automatically by an equipped Spirit Orb).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingDrop {
    pub id: String,
    pub item_id: String,
    pub dropped_at: String,
    /// It lies on the Wilds (00159): shown and picked up only there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub wilds: bool,
    /// Drops can come already upgraded (+1…+9); 0 = plain.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub upgrade_level: u32,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingFriendRequest {
    pub request_id: String,
    pub from_name: String,
    pub from_friend_code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendRequestSummary {
    pub request_id: String,
    pub friend_code: String,
    pub name: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendSearchResult {
    pub friend_code: String,
    pub name: String,
    pub level: u32,
    pub relationship: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveMultiplier {
    pub name: String,
    pub bonus: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventNotification {
    #[serde(rename = "type")]
    pub notification_type: String,
    pub title: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quantity: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub log_only: Option<bool>,
}

/// A trade offer as stored and shown: the copies being given (each snapshotted
/// with its level, so the other side sees "+3 Box of Boom" before accepting),
/// plus the same offer counted by item id. `items` is the only field an offer
/// made before copies existed has, so `units` is empty for those.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeOffer {
    #[serde(default)]
    pub items: HashMap<String, u32>,
    #[serde(default)]
    pub units: Vec<OfferedUnit>,
    pub currency: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferedUnit {
    pub unit_id: String,
    pub item_id: String,
    #[serde(default)]
    pub upgrade_level: u32,
}

/// What this player sends to change their side of a trade: the copies to give,
/// by id. The server snapshots them into a `TradeOffer`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeOfferRequest {
    pub units: Vec<String>,
    pub currency: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Trade {
    pub id: String,
    pub initiator_id: String,
    pub target_id: String,
    /// Only when asked for (`/trade/status?names=0` leaves them out).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initiator_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_name: Option<String>,
    pub initiator_offer: TradeOffer,
    pub target_offer: TradeOffer,
    pub state: String,
    pub initiator_accepted: bool,
    pub target_accepted: bool,
    pub created_at: String,
    pub expires_at: String,
    /// Orders polls against the live broadcasts (00157); absent from older
    /// servers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<u64>,
}

pub type Inventory = HashMap<String, u32>;

/// All the item state the server reports at once — what `/inventory` returns
/// and what every inventory-changing call (sell, buy, equip, upgrade) answers
/// with. Applied to local state as a unit so the copies and the id-keyed views
/// derived from them never disagree.
#[derive(Debug, Clone)]
pub struct ItemSnapshot {
    pub inventory: Inventory,
    pub currency: u32,
    pub equipped: HashMap<String, serde_json::Value>,
    pub item_upgrades: ItemUpgrades,
    /// `None` when the server predates copies, in which case the local ones are
    /// left as they are rather than cleared.
    pub units: Option<Vec<ItemUnit>>,
    /// Inventory Expansions owned. `None` when the response doesn't carry it
    /// (mutation responses, older servers), leaving the local count alone.
    pub bank_expansions: Option<u32>,
    /// Emotes owned (EMOTES ids in @herzies/shared). `None` as above.
    pub emotes: Option<Vec<String>>,
    /// The loadouts (`LoadoutState`). `None` when the response doesn't carry
    /// them, leaving the local copy alone.
    pub loadouts: Option<LoadoutState>,
    /// When the request that produced this was sent: the server's state is at
    /// least this new. `None` when unknown. Lets a pickup the server already
    /// confirmed be dropped, rather than re-added, once a snapshot that should
    /// show it doesn't (sold, listed, eaten) — see `rebase_collects`.
    pub issued_at: Option<std::time::Instant>,
}

/// One owned copy of an item — the unit of ownership. It is what a bank tile
/// is, what gets sold, traded and worn, and what a dice upgrade lands on.
/// Mirrors `ItemUnit` in @herzies/shared.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemUnit {
    pub id: String,
    pub item_id: String,
    #[serde(default)]
    pub upgrade_level: u32,
    /// A stored slot key, `"modifier"`, or `None` while it sits in the bank.
    #[serde(default)]
    pub equipped_slot: Option<String>,
    /// The inactive loadout holding this copy (out of the bag), if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub held_by: Option<u8>,
}

/// The two loadouts: which is worn, and the other one's pieces. Mirrors
/// `LoadoutState` in @herzies/shared.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadoutState {
    pub active: u8,
    /// `None` until the other loadout is first made (a copy of this one).
    #[serde(default)]
    pub inactive: Option<Vec<LoadoutPiece>>,
}

/// One piece of the loadout not worn. Mirrors `LoadoutPiece`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadoutPiece {
    pub slot: String,
    /// `None` once that copy is gone (sold, traded, eaten).
    #[serde(default)]
    pub unit_id: Option<String>,
    pub item_id: String,
}

/// Dice-upgrade levels (itemId -> 0-3) — see MAX_ITEM_UPGRADE_LEVEL in
/// @herzies/shared.
pub type ItemUpgrades = HashMap<String, u32>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreProduct {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub currency_amount: u32,
    pub price_nok_ore: u32,
}

/// A catalog item sold for real money rather than coins. Carries no name or
/// art: the app already has those in its own catalog under `item_id`, which
/// is the whole point of joining on the id (see /api/store/premium). The
/// exception is the Inventory Expansion, whose `item_id` is
/// `BANK_EXPANSION.id` in @herzies/shared rather than a catalog id.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PremiumItem {
    pub item_id: String,
    pub price_id: String,
    /// Minor units in `currency` (e.g. 3900 = 39.00). Not assumed to be NOK.
    pub amount: u32,
    /// ISO 4217 code, lowercase, as Stripe returns it.
    pub currency: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionData {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: u64,
    pub user_id: String,
}

/// State sent to the renderer
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppState {
    pub herzie: Option<Herzie>,
    pub now_playing: Option<NowPlayingDisplay>,
    pub multipliers: Option<Vec<ActiveMultiplier>>,
    pub is_online: bool,
    pub is_connected: bool,
    pub version: String,
    pub equipped: HashMap<String, serde_json::Value>,
    pub chat_messages: Vec<ChatMessage>,
    pub inventory: Option<Inventory>,
    pub inventory_currency: u32,
    /// Dice-upgrade levels (itemId -> 0-3) — see MAX_ITEM_UPGRADE_LEVEL in
    /// @herzies/shared.
    #[serde(default)]
    pub item_upgrades: ItemUpgrades,
    /// Every owned copy — see `ItemUnit`. The desktop UI reads this wherever
    /// copies have to be told apart; `inventory`/`equipped` remain as the
    /// derived id-keyed views.
    #[serde(default)]
    pub units: Vec<ItemUnit>,
    /// Inventory Expansions owned; the grid's capacity is
    /// `bankCapacity(bankExpansions)` in @herzies/shared.
    #[serde(default)]
    pub bank_expansions: u32,
    /// Emotes owned (EMOTES ids in @herzies/shared): unlocked for good by a
    /// purchase, played from the Town's Alt bar.
    #[serde(default)]
    pub emotes: Vec<String>,
    /// The class skills — see `HerzieSkill`.
    #[serde(default)]
    pub skills: Vec<HerzieSkill>,
    /// The Crystal — CrystalState in @herzies/shared. `None` until a server
    /// that knows about it has answered.
    #[serde(default)]
    pub crystal: Option<serde_json::Value>,
    /// The loadouts — see `LoadoutState`. `None` until a response has
    /// carried them.
    #[serde(default)]
    pub loadouts: Option<LoadoutState>,
    /// Titles earned and not yet shown: the UI toasts them, then calls
    /// `ack_new_titles`.
    #[serde(default)]
    pub new_titles: Vec<String>,
    /// The herzie's band — BandSync in @herzies/shared. `None` until a
    /// server that knows about bands has answered. Its `gone` stays until
    /// the UI calls `ack_band_gone`.
    #[serde(default)]
    pub band: Option<serde_json::Value>,
    pub friends: HashMap<String, HerzieProfile>,
    /// Present while the server reports an incoming trade you have not joined yet.
    pub pending_trade_request: Option<PendingTradeRequest>,
    /// Newest incoming friend request you haven't responded to (drives the overlay).
    pub pending_friend_request: Option<PendingFriendRequest>,
    /// Friend requests sent to you that are still pending.
    pub incoming_friend_requests: Vec<FriendRequestSummary>,
    /// Friend requests you sent that are still pending.
    pub outgoing_friend_requests: Vec<FriendRequestSummary>,
    /// World drops waiting to be collected (each removed once collected).
    pub pending_drops: Vec<PendingDrop>,
    /// True from the moment a login's callback is accepted until its herzie
    /// and items are loaded. The session already exists by then, so without
    /// it the UI would render a half-loaded account.
    pub logging_in: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingDisplay {
    pub title: String,
    pub artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album_art_url: Option<String>,
    /// Artist portrait photo (Spotify), for the now-playing bar's background.
    /// Unlike `album_art_url`, this is keyed by artist only, so it lags one
    /// async round-trip behind a track change rather than resetting to `None`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist_image_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vibe: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameEvent {
    pub id: String,
    #[serde(rename = "type")]
    pub event_type: String,
    pub title: String,
    pub description: Option<String>,
    pub active: bool,
    pub starts_at: String,
    pub ends_at: String,
    pub config: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveEventsResponse {
    pub events: Vec<GameEvent>,
    /// Next scheduled occurrence per event type (titles and windows only).
    /// Absent from servers older than the event-series change.
    #[serde(default)]
    pub upcoming: Vec<GameEvent>,
    /// Everything on in the coming week, for the Town's bulletin board.
    /// Absent from servers older than the board.
    #[serde(default)]
    pub week: Vec<GameEvent>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub user_id: String,
    pub username: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub friend_code: Option<String>,
    pub content: String,
    #[serde(default)]
    pub item_refs: Vec<String>,
    #[serde(default)]
    pub user_refs: Vec<String>,
    pub created_at: String,
    /// Sent by a game master (00133): the app marks the name.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub gm: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatFetchResponse {
    pub messages: Vec<ChatMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSendResponse {
    pub message: ChatMessage,
}

/// Full now-playing info from osascript
#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct NowPlayingInfo {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: String,
    pub duration: f64,
    pub elapsed: f64,
    pub is_playing: bool,
    pub source: String,
    pub volume: i32,
    /// Whether the source is a known music player (so this listen counts
    /// without further checks) as opposed to an unverified one (mainly
    /// browser web players, including YouTube) that needs MusicBrainz to confirm
    /// the track is real before it counts toward XP.
    pub verified: bool,
}

/// Which kinds of player count toward listening (Settings > Privacy). Music
/// apps are the sources trusted on their own (`NowPlayingInfo::verified`);
/// other apps are everything else, mainly browsers. Both on unless the user
/// turns one off — including in a settings file that predates either field.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ListeningSources {
    pub music_apps: bool,
    pub other_apps: bool,
}

impl Default for ListeningSources {
    fn default() -> Self {
        Self {
            music_apps: true,
            other_apps: true,
        }
    }
}

impl ListeningSources {
    pub fn allows(&self, info: &NowPlayingInfo) -> bool {
        if info.verified {
            self.music_apps
        } else {
            self.other_apps
        }
    }
}

#[cfg(test)]
mod tests {
    /// A /sync answer from a server with classes: the class, its skills,
    /// and a copy held in the new main_hand slot.
    #[test]
    fn sync_response_with_class_and_skills_parses() {
        let raw = serde_json::json!({
            "herzie": {
                "id": "h1", "name": "x", "createdAt": "2026-01-01",
                "appearance": {
                    "headIndex": 0, "eyesIndex": 0, "mouthIndex": 0,
                    "accessoryIndex": 0, "limbsIndex": 0, "bodyIndex": 0,
                    "legsIndex": 0, "colorScheme": "blue"
                },
                "xp": 1.0, "level": 27, "stage": 3, "class": "record_slinger",
                "statPoints": { "stamina": 10, "sonicPower": 4, "euphony": 0 },
                "totalMinutesListened": 10.0, "genreMinutes": {},
                "friendCode": "HERZ-1", "friendCodes": [],
                "lastCravingDate": "", "lastCravingGenre": "",
                "streakDays": 0, "streakLastDate": null,
                "currency": 5, "shareListening": true
            },
            "skills": [{ "skillId": "backspin", "level": 1, "xp": 0 }],
            "notifications": [], "multipliers": [],
            "incomingFriendRequests": [], "outgoingFriendRequests": [],
            "pendingDrops": [], "pickupBlocked": false,
            "units": [{ "id": "u1", "itemId": "compact-discs", "upgradeLevel": 0, "equippedSlot": "main_hand" }],
            "inventory": { "compact-discs": 1 },
            "equipped": { "main_hand": "compact-discs" },
            "itemUpgrades": {},
            "bankExpansions": 0
        });
        let r: SyncResponse = serde_json::from_value(raw).expect("parses");
        assert_eq!(r.herzie.class.as_deref(), Some("record_slinger"));
        assert_eq!(
            r.herzie.stat_points,
            Some(StatPoints {
                stamina: 10,
                sonic_power: 4,
                euphony: 0,
                // Absent from the reply (an older server): none.
                timing: 0
            })
        );
        assert_eq!(r.skills.map(|s| s.len()), Some(1));
    }

    use super::*;

    #[test]
    fn an_item_unit_reads_with_only_its_identity() {
        let u: ItemUnit = serde_json::from_str(r#"{"id":"a","itemId":"cd"}"#).unwrap();
        assert_eq!(u.upgrade_level, 0);
        assert_eq!(u.equipped_slot, None);
    }

    #[test]
    fn an_item_unit_serializes_camel_case_for_the_frontend() {
        let u = ItemUnit {
            id: "a".into(),
            item_id: "boombox".into(),
            upgrade_level: 2,
            equipped_slot: Some("modifier".into()),
            held_by: None,
        };
        let v = serde_json::to_value(&u).unwrap();
        assert_eq!(v["itemId"], "boombox");
        assert_eq!(v["upgradeLevel"], 2);
        assert_eq!(v["equippedSlot"], "modifier");
        assert!(v.get("heldBy").is_none());
    }

    // An offer made before copies existed has only `items`; it must still parse
    // (an in-flight trade, or the other player on an older client).
    #[test]
    fn a_trade_offer_from_before_copies_existed_still_parses() {
        let o: TradeOffer = serde_json::from_str(r#"{"items":{"cd":2},"currency":10}"#).unwrap();
        assert_eq!(o.items["cd"], 2);
        assert!(o.units.is_empty());
        assert_eq!(o.currency, 10);
    }

    #[test]
    fn a_trade_offer_carries_each_copy_with_its_level() {
        let o: TradeOffer = serde_json::from_str(
            r#"{"units":[{"unitId":"u1","itemId":"boombox","upgradeLevel":3}],"items":{"boombox":1},"currency":0}"#,
        )
        .unwrap();
        assert_eq!(o.units.len(), 1);
        assert_eq!(o.units[0].unit_id, "u1");
        assert_eq!(o.units[0].upgrade_level, 3);
    }

    #[test]
    fn a_trade_offer_request_sends_only_the_copies_and_the_coins() {
        let req = TradeOfferRequest {
            units: vec!["u1".into(), "u2".into()],
            currency: 7,
        };
        assert_eq!(
            serde_json::to_value(&req).unwrap(),
            serde_json::json!({ "units": ["u1", "u2"], "currency": 7 })
        );
    }

    #[test]
    fn listening_sources_split_music_apps_from_everything_else() {
        use super::{ListeningSources, NowPlayingInfo};
        let play = |verified| NowPlayingInfo {
            title: "Track".into(),
            artist: "Artist".into(),
            album: String::new(),
            genre: String::new(),
            duration: 200.0,
            elapsed: 10.0,
            is_playing: true,
            source: "Chrome".into(),
            volume: 100,
            verified,
        };
        let music_only = ListeningSources {
            music_apps: true,
            other_apps: false,
        };
        assert!(music_only.allows(&play(true)));
        assert!(!music_only.allows(&play(false)));
        let others_only = ListeningSources {
            music_apps: false,
            other_apps: true,
        };
        assert!(!others_only.allows(&play(true)));
        assert!(others_only.allows(&play(false)));
    }
}
