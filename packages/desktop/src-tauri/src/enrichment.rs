use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const MUSICBRAINZ_API: &str = "https://musicbrainz.org/ws/2";
const WIKIDATA_SPARQL: &str = "https://query.wikidata.org/sparql";
const COVER_ART_API: &str = "https://coverartarchive.org";
pub const ENRICHMENT_TIMEOUT: Duration = Duration::from_secs(5);
/// How long `poll_tick` waits before retrying a failed lookup for an
/// unverified source, which can't count until one succeeds.
pub const ENRICHMENT_RETRY: Duration = Duration::from_secs(30);
/// After MusicBrainz turns a retry down too: stop asking for a while.
const RATE_LIMIT_BACKOFF: Duration = Duration::from_secs(10);
/// MusicBrainz allows one request a second per IP, on average, and answers
/// 503 to requests that come quicker.
const MUSICBRAINZ_SPACING: Duration = Duration::from_millis(1100);
/// Search hits score 0–100; an exact title+artist match scores 100. Below
/// this they're other songs that merely share words with it.
const MIN_MATCH_SCORE: u64 = 90;
/// Genres kept per artist: the first few carry the signal, and the UI shows 3.
const MAX_GENRES: usize = 5;

/// What we know about the current track beyond what the player reports:
/// MusicBrainz (is it a real song?), Wikidata (its artist's genres) and the
/// Cover Art Archive. All public domain data, no API key.
#[derive(Debug, Clone)]
pub struct TrackEnrichment {
    pub tags: Vec<String>,
    pub album_art_url: Option<String>,
    pub vibe: Option<String>,
    /// Reserved for a future BPM provider; none of the current ones expose BPM.
    #[allow(dead_code)]
    pub bpm: Option<u32>,
    /// Whether MusicBrainz has this artist+title as a real, catalogued
    /// recording — as opposed to only finding the artist, or nothing (a
    /// YouTube video's title and channel name). Used to gate XP for
    /// unverified sources (browsers/YouTube) that can't be confirmed any
    /// other way.
    pub found: bool,
}

const GAME_GENRES: &[&str] = &[
    "pop",
    "rock",
    "hip-hop",
    "electronic",
    "jazz",
    "classical",
    "r&b",
    "country",
    "metal",
    "indie",
    "latin",
    "folk",
    "blues",
    "punk",
    "soul",
];

const MOOD_TAGS: &[&str] = &[
    "chill",
    "sad",
    "happy",
    "energetic",
    "melancholic",
    "dark",
    "uplifting",
    "relaxing",
    "aggressive",
    "romantic",
    "dreamy",
    "intense",
    "calm",
    "gloomy",
    "cheerful",
    "mellow",
    "hypnotic",
    "atmospheric",
    "peaceful",
    "brooding",
    "euphoric",
];

fn is_version_marker(content: &str) -> bool {
    const MARKERS: &[&str] = &[
        "remaster",
        "remastered",
        "deluxe",
        "edition",
        "anniversary",
        "expanded",
        "mono",
        "stereo",
        "version",
        "edit",
        "bonus",
        // YouTube upload decorations: "(Official Music Video)", "[Lyric Video]", ...
        "official",
        "video",
        "audio",
        "lyric",
        "lyrics",
        "visualizer",
    ];
    content
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| MARKERS.contains(&w))
}

/// Strip trailing version markers — "(Remastered)", "[Deluxe Edition]",
/// "- 2014 Remaster", etc. — so the lookup hits the canonical recording
/// instead of missing on a decorated title. Conservative: only removes a
/// trailing parenthetical/bracket group or dash suffix whose words match a
/// known marker, so titles like "Time (Clock of the Heart)" survive intact.
pub fn normalize_title(title: &str) -> String {
    let mut t = title.trim();
    loop {
        let trimmed = t.trim_end();
        let stripped = if trimmed.ends_with(')') {
            trimmed
                .rfind('(')
                .filter(|&i| i > 0 && is_version_marker(&trimmed[i + 1..trimmed.len() - 1]))
                .map(|i| &trimmed[..i])
        } else if trimmed.ends_with(']') {
            trimmed
                .rfind('[')
                .filter(|&i| i > 0 && is_version_marker(&trimmed[i + 1..trimmed.len() - 1]))
                .map(|i| &trimmed[..i])
        } else {
            trimmed
                .rfind(" - ")
                .filter(|&i| i > 0 && is_version_marker(&trimmed[i + 3..]))
                .map(|i| &trimmed[..i])
        };
        match stripped {
            Some(s) => t = s,
            None => break,
        }
    }
    let t = t.trim();
    if t.is_empty() {
        title.trim().to_string()
    } else {
        t.to_string()
    }
}

/// Strip YouTube channel decorations from an artist name — "Rick Astley -
/// Topic", "RickAstleyVEVO" — so the lookup hits the artist's real entry.
pub fn normalize_artist(artist: &str) -> String {
    let a = artist.trim();
    let a = a.strip_suffix(" - Topic").unwrap_or(a);
    let a = a
        .strip_suffix("VEVO")
        .or_else(|| a.strip_suffix("Vevo"))
        .filter(|rest| !rest.trim().is_empty())
        .unwrap_or(a);
    a.trim().to_string()
}

/// Title to look up: `normalize_title`, plus dropping a leading "Artist - "
/// that YouTube uploads usually carry ("Rick Astley - Never Gonna Give You
/// Up (Official Music Video)"). The prefix goes first — otherwise
/// `normalize_title`'s dash rule would see "The Buggles - Video Killed the
/// Radio Star" and strip the song name as a version marker.
pub fn lookup_title(artist: &str, title: &str) -> String {
    let t = title.trim();
    let prefix = format!("{} - ", artist.trim()).to_lowercase();
    let t = if t.len() > prefix.len()
        && t.is_char_boundary(prefix.len())
        && t[..prefix.len()].to_lowercase() == prefix
    {
        &t[prefix.len()..]
    } else {
        t
    };
    normalize_title(t)
}

pub fn track_key(artist: &str, title: &str) -> String {
    format!(
        "{}\0{}",
        artist.trim().to_lowercase(),
        title.trim().to_lowercase()
    )
}

/// Whether the current listen is confirmed as real music — gates both XP
/// crediting and what `sync_tick` reports to the server (now-playing status,
/// listen_log, which writes a permanent row). Trusted sources
/// (Music/Spotify/Tidal, or anything the OS flags as a music app) always
/// count. Everything else — mainly browser web players, including YouTube —
/// only counts once MusicBrainz confirms the artist+title is a real,
/// catalogued recording (`enrichment.found`). This fails *closed*: a
/// pending, timed-out, rate-limited or failed lookup never confirms an
/// unverified source, since browser audio is far more often a random video
/// than music. `poll_tick` retries failed lookups.
pub fn is_confirmed_listen(verified: bool, enrichment: Option<&TrackEnrichment>) -> bool {
    verified || enrichment.is_some_and(|e| e.found)
}

/// Genres to use for XP / sync: the player's own genre, else the artist's.
/// Empty when neither knows one — never a made-up "pop" (the server decides
/// what an unknown genre counts as). `None` while enrichment is pending.
pub fn resolve_listen_genres(
    local_genre: Option<&str>,
    enrichment: Option<&TrackEnrichment>,
    enrichment_timed_out: bool,
    enrichment_in_flight: bool,
) -> Option<Vec<String>> {
    if let Some(g) = local_genre.filter(|s| !s.is_empty()) {
        return Some(vec![g.to_string()]);
    }
    if let Some(e) = enrichment {
        return Some(e.tags.clone());
    }
    if enrichment_in_flight && !enrichment_timed_out {
        return None;
    }
    Some(Vec::new())
}

pub fn pick_vibe(tags: &[String]) -> Option<String> {
    for tag in tags {
        let lower = tag.to_lowercase();
        if GAME_GENRES.iter().any(|g| *g == lower) {
            continue;
        }
        if MOOD_TAGS.iter().any(|m| lower.contains(m)) {
            return Some(tag.clone());
        }
    }
    None
}

/// A MusicBrainz id. Checked before one goes into a URL or a SPARQL query.
fn is_mbid(id: &str) -> bool {
    id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// A Lucene phrase for a MusicBrainz search field.
fn phrase(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

fn score(hit: &Value) -> u64 {
    hit.get("score").and_then(Value::as_u64).unwrap_or(0)
}

/// A recording that's on a release or has a length — a catalogued song.
fn is_catalogued(recording: &Value) -> bool {
    let has_length = recording
        .get("length")
        .and_then(Value::as_u64)
        .is_some_and(|ms| ms > 0);
    let on_release = recording
        .get("releases")
        .and_then(Value::as_array)
        .is_some_and(|r| !r.is_empty());
    has_length || on_release
}

/// The best recording-search hit for the track: a close match that's a
/// catalogued song. A YouTube video's title and channel name match nothing.
fn pick_recording(search: &Value) -> Option<&Value> {
    search
        .get("recordings")?
        .as_array()?
        .iter()
        .find(|r| score(r) >= MIN_MATCH_SCORE && is_catalogued(r))
}

/// The first credited artist's MusicBrainz id.
fn credited_artist_id(recording: &Value) -> Option<String> {
    recording
        .get("artist-credit")?
        .as_array()?
        .first()?
        .get("artist")?
        .get("id")?
        .as_str()
        .filter(|id| is_mbid(id))
        .map(str::to_string)
}

/// The top artist-search hit's id, if it's a close match.
fn pick_artist_id(search: &Value) -> Option<String> {
    let hit = search.get("artists")?.as_array()?.first()?;
    if score(hit) < MIN_MATCH_SCORE {
        return None;
    }
    hit.get("id")?
        .as_str()
        .filter(|id| is_mbid(id))
        .map(str::to_string)
}

/// The release group to take cover art from: an official release that isn't
/// a compilation or DJ mix, else whatever the recording first appears on.
fn pick_release_group(recording: &Value) -> Option<String> {
    let releases = recording.get("releases")?.as_array()?;
    let original = |r: &&Value| {
        r.get("status").and_then(Value::as_str) == Some("Official")
            && r.get("release-group")
                .and_then(|g| g.get("secondary-types"))
                .and_then(Value::as_array)
                .is_none_or(|t| t.is_empty())
    };
    releases
        .iter()
        .find(original)
        .or_else(|| releases.first())?
        .get("release-group")?
        .get("id")?
        .as_str()
        .filter(|id| is_mbid(id))
        .map(str::to_string)
}

/// Genre names from the Wikidata query in `artist_genres`, deduplicated.
fn parse_genres(body: &Value) -> Vec<String> {
    let mut genres: Vec<String> = Vec::new();
    let bindings = body
        .get("results")
        .and_then(|r| r.get("bindings"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    for b in bindings {
        let Some(name) = b
            .get("genre")
            .and_then(|g| g.get("value"))
            .and_then(Value::as_str)
        else {
            continue;
        };
        if !genres.iter().any(|g| g.eq_ignore_ascii_case(name)) {
            genres.push(name.to_string());
        }
    }
    genres.truncate(MAX_GENRES);
    genres
}

/// The front cover's small thumbnail from a Cover Art Archive listing.
/// Prefers 250px — closest to the 48×48 UI without upscaling.
fn parse_cover_art(body: &Value) -> Option<String> {
    let images = body.get("images")?.as_array()?;
    let front = images
        .iter()
        .find(|i| i.get("front").and_then(Value::as_bool) == Some(true))
        .or_else(|| images.first())?;
    let thumbs = front.get("thumbnails");
    ["250", "small", "500", "large"]
        .iter()
        .find_map(|size| thumbs.and_then(|t| t.get(*size)).and_then(Value::as_str))
        .or_else(|| front.get("image").and_then(Value::as_str))
        .filter(|url| !url.is_empty())
        .map(|url| url.replacen("http://", "https://", 1))
}

pub struct EnrichmentService {
    http: reqwest::Client,
    cache: Mutex<HashMap<String, TrackEnrichment>>,
    /// Wikidata genres by MusicBrainz artist id.
    artist_genres_cache: Mutex<HashMap<String, Vec<String>>>,
    /// When the next MusicBrainz request may go out (`MUSICBRAINZ_SPACING`).
    next_musicbrainz_at: Mutex<Instant>,
    rate_limit_until: Mutex<Option<Instant>>,
}

impl EnrichmentService {
    pub fn new() -> Self {
        Self {
            // Bounded, so a stalled request can't leave `enrichment_in_flight`
            // stuck and block the retry for unverified tracks forever.
            http: reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(5))
                .timeout(Duration::from_secs(10))
                // MusicBrainz and Wikidata both ask for a real client name.
                .user_agent(format!(
                    "Herzies/{} ( https://www.herzies.app )",
                    env!("CARGO_PKG_VERSION")
                ))
                .build()
                .unwrap_or_else(|_| reqwest::Client::new()),
            cache: Mutex::new(HashMap::new()),
            artist_genres_cache: Mutex::new(HashMap::new()),
            next_musicbrainz_at: Mutex::new(Instant::now()),
            rate_limit_until: Mutex::new(None),
        }
    }

    /// `None` only when the lookup itself failed (network, rate limit), so
    /// the caller retries; a track MusicBrainz doesn't know comes back with
    /// `found: false`.
    pub async fn fetch_track(&self, artist: &str, title: &str) -> Option<TrackEnrichment> {
        let artist = &normalize_artist(artist);
        let lookup_title = lookup_title(artist, title);
        let cache_key = track_key(artist, &lookup_title);

        if let Some(cached) = self.cache.lock().unwrap().get(&cache_key).cloned() {
            return Some(cached);
        }

        let search = self
            .musicbrainz_search(
                "recording",
                &format!(
                    "recording:{} AND artist:{}",
                    phrase(&lookup_title),
                    phrase(artist)
                ),
            )
            .await?;
        let recording = pick_recording(&search);
        let found = recording.is_some();
        let release_group = recording.and_then(pick_release_group);

        // An unknown track still gets its artist's genres, but `found` stays
        // false — the exact track was never confirmed, only (maybe) its artist.
        let artist_id = match recording.and_then(credited_artist_id) {
            Some(id) => Some(id),
            None => self
                .musicbrainz_search("artist", &format!("artist:{}", phrase(artist)))
                .await
                .as_ref()
                .and_then(pick_artist_id),
        };

        let (tags, album_art_url) = tokio::join!(
            async {
                match &artist_id {
                    Some(id) => self.artist_genres(id).await,
                    None => Vec::new(),
                }
            },
            async {
                match &release_group {
                    Some(id) => self.cover_art(id).await,
                    None => None,
                }
            },
        );

        let enrichment = TrackEnrichment {
            vibe: pick_vibe(&tags),
            tags,
            album_art_url,
            bpm: None,
            found,
        };
        self.cache
            .lock()
            .unwrap()
            .insert(cache_key, enrichment.clone());
        Some(enrichment)
    }

    /// The artist's genres on Wikidata, found through their MusicBrainz id.
    /// Empty when Wikidata has none or doesn't answer.
    async fn artist_genres(&self, mbid: &str) -> Vec<String> {
        if let Some(cached) = self.artist_genres_cache.lock().unwrap().get(mbid) {
            return cached.clone();
        }
        let query = format!(
            "SELECT ?genre WHERE {{ ?artist wdt:P434 \"{mbid}\"; wdt:P136 ?g. \
             ?g rdfs:label ?genre. FILTER(LANG(?genre) = \"en\") }}"
        );
        let request = self
            .http
            .get(WIKIDATA_SPARQL)
            .query(&[("query", query.as_str())])
            .header(reqwest::header::ACCEPT, "application/sparql-results+json");
        let Some(body) = get_json(request).await else {
            return Vec::new();
        };
        let genres = parse_genres(&body);
        self.artist_genres_cache
            .lock()
            .unwrap()
            .insert(mbid.to_string(), genres.clone());
        genres
    }

    async fn cover_art(&self, release_group: &str) -> Option<String> {
        let body = get_json(
            self.http
                .get(format!("{COVER_ART_API}/release-group/{release_group}")),
        )
        .await?;
        parse_cover_art(&body)
    }

    /// One MusicBrainz search, spaced to its rate limit. Turned down anyway
    /// (another app on this IP, a burst), it tries once more a slot later,
    /// then backs off.
    async fn musicbrainz_search(&self, entity: &str, query: &str) -> Option<Value> {
        if self
            .rate_limit_until
            .lock()
            .unwrap()
            .is_some_and(|until| Instant::now() < until)
        {
            return None;
        }
        for attempt in 0..2 {
            self.wait_for_musicbrainz().await;
            let resp = self
                .http
                .get(format!("{MUSICBRAINZ_API}/{entity}"))
                .query(&[("query", query), ("fmt", "json"), ("limit", "5")])
                .send()
                .await
                .ok()?;
            let status = resp.status();
            let limited = status == reqwest::StatusCode::SERVICE_UNAVAILABLE
                || status == reqwest::StatusCode::TOO_MANY_REQUESTS;
            if !limited {
                return if status.is_success() {
                    resp.json().await.ok()
                } else {
                    None
                };
            }
            if attempt == 1 {
                *self.rate_limit_until.lock().unwrap() = Some(Instant::now() + RATE_LIMIT_BACKOFF);
                log::warn!("MusicBrainz rate limit hit; backing off for 10s");
            }
        }
        None
    }

    /// Takes the next MusicBrainz slot and sleeps until it comes up, so
    /// lookups started back to back (quick skips) stay a second apart.
    async fn wait_for_musicbrainz(&self) {
        let wait = {
            let mut next = self.next_musicbrainz_at.lock().unwrap();
            let now = Instant::now();
            let slot = (*next).max(now);
            *next = slot + MUSICBRAINZ_SPACING;
            slot - now
        };
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
    }
}

async fn get_json(request: reqwest::RequestBuilder) -> Option<Value> {
    let resp = request.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json().await.ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const MGMT: &str = "c485632c-b784-4ee9-8ea1-c5fb365681fc";
    const ALBUM: &str = "ecb0467c-1a7a-4013-86ab-1cd231aa4306";
    const COMPILATION: &str = "e499fbdc-eb1a-4ae1-bd9e-825d69d8e804";

    fn recording(score: u64, length: Option<u64>, releases: Value) -> Value {
        json!({
            "score": score,
            "title": "Kids",
            "length": length,
            "artist-credit": [{ "name": "MGMT", "artist": { "id": MGMT } }],
            "releases": releases,
        })
    }

    #[test]
    fn picks_a_close_catalogued_recording() {
        let search = json!({ "recordings": [
            recording(100, None, json!([])),
            recording(100, Some(302_840), json!([])),
        ]});
        let hit = pick_recording(&search).unwrap();
        assert_eq!(hit["length"], 302_840);
        assert_eq!(credited_artist_id(hit).as_deref(), Some(MGMT));
    }

    #[test]
    fn rejects_loose_matches_and_videos() {
        // What a YouTube video's title + channel name gets: nothing close.
        let loose = json!({ "recordings": [recording(60, Some(200_000), json!([]))] });
        assert!(pick_recording(&loose).is_none());
        assert!(pick_recording(&json!({ "count": 0, "recordings": [] })).is_none());
    }

    #[test]
    fn prefers_the_original_release_for_cover_art() {
        let rec = recording(
            100,
            Some(1),
            json!([
                { "status": "Official", "release-group": { "id": COMPILATION, "secondary-types": ["Compilation"] } },
                { "status": "Official", "release-group": { "id": ALBUM } },
            ]),
        );
        assert_eq!(pick_release_group(&rec).as_deref(), Some(ALBUM));
        let only_compilation = recording(
            100,
            Some(1),
            json!([{ "status": "Official", "release-group": { "id": COMPILATION, "secondary-types": ["DJ-mix"] } }]),
        );
        assert_eq!(
            pick_release_group(&only_compilation).as_deref(),
            Some(COMPILATION)
        );
    }

    #[test]
    fn artist_fallback_needs_a_close_match() {
        let close = json!({ "artists": [{ "id": MGMT, "score": 100 }] });
        assert_eq!(pick_artist_id(&close).as_deref(), Some(MGMT));
        let loose = json!({ "artists": [{ "id": MGMT, "score": 40 }] });
        assert!(pick_artist_id(&loose).is_none());
    }

    #[test]
    fn ids_are_checked_before_use() {
        assert!(is_mbid(MGMT));
        assert!(!is_mbid("\" } ; DROP"));
        let bad = json!({ "artists": [{ "id": "x\" } UNION { ?a ?b ?c", "score": 100 }] });
        assert!(pick_artist_id(&bad).is_none());
    }

    #[test]
    fn phrases_escape_quotes() {
        assert_eq!(phrase("Say \"Hi\""), "\"Say \\\"Hi\\\"\"");
    }

    #[test]
    fn parses_wikidata_genres_deduplicated() {
        let body = json!({ "results": { "bindings": [
            { "genre": { "value": "progressive rock" } },
            { "genre": { "value": "neo-psychedelia" } },
            { "genre": { "value": "Progressive Rock" } },
            { "genre": { "value": "electronica" } },
        ]}});
        assert_eq!(
            parse_genres(&body),
            vec!["progressive rock", "neo-psychedelia", "electronica"]
        );
        assert!(parse_genres(&json!({})).is_empty());
    }

    #[test]
    fn parses_front_cover_thumbnail() {
        let body = json!({ "images": [
            { "front": false, "thumbnails": { "250": "https://caa/back-250.jpg" } },
            { "front": true, "image": "http://caa/front.jpg", "thumbnails": { "250": "http://caa/front-250.jpg" } },
        ]});
        assert_eq!(
            parse_cover_art(&body).as_deref(),
            Some("https://caa/front-250.jpg")
        );
        let no_thumbs = json!({ "images": [{ "front": true, "image": "https://caa/front.jpg" }] });
        assert_eq!(
            parse_cover_art(&no_thumbs).as_deref(),
            Some("https://caa/front.jpg")
        );
    }

    #[test]
    fn vibe_comes_from_mood_words_not_game_genres() {
        let tags = vec!["rock".to_string(), "dreamy shoegaze".to_string()];
        assert_eq!(pick_vibe(&tags).as_deref(), Some("dreamy shoegaze"));
        assert!(pick_vibe(&["indie".to_string()]).is_none());
    }

    #[test]
    fn resolve_prefers_local_genre() {
        let genres = resolve_listen_genres(Some("Jazz"), None, false, false).unwrap();
        assert_eq!(genres, vec!["Jazz"]);
    }

    #[test]
    fn resolve_waits_while_in_flight() {
        assert!(resolve_listen_genres(None, None, false, true).is_none());
    }

    #[test]
    fn resolve_uses_enrichment_tags() {
        let enrichment = TrackEnrichment {
            tags: vec!["indie".to_string()],
            album_art_url: None,
            vibe: None,
            bpm: None,
            found: true,
        };
        let genres = resolve_listen_genres(None, Some(&enrichment), false, false).unwrap();
        assert_eq!(genres, vec!["indie"]);
    }

    fn enrichment(found: bool) -> TrackEnrichment {
        TrackEnrichment {
            tags: vec![],
            album_art_url: None,
            vibe: None,
            bpm: None,
            found,
        }
    }

    #[test]
    fn confirmed_trusted_source_always_counts() {
        assert!(is_confirmed_listen(true, None));
    }

    #[test]
    fn confirmed_unverified_counts_once_musicbrainz_confirms() {
        assert!(is_confirmed_listen(false, Some(&enrichment(true))));
    }

    #[test]
    fn confirmed_unverified_rejected_when_not_found() {
        assert!(!is_confirmed_listen(false, Some(&enrichment(false))));
    }

    #[test]
    fn confirmed_unverified_fails_closed_without_a_lookup() {
        // Pending, timed out or failed — browser audio is more often a video
        // than music, so it never counts unconfirmed.
        assert!(!is_confirmed_listen(false, None));
    }

    #[test]
    fn normalizes_youtube_artist_names() {
        assert_eq!(normalize_artist("Rick Astley - Topic"), "Rick Astley");
        assert_eq!(normalize_artist("RickAstleyVEVO"), "RickAstley");
        assert_eq!(normalize_artist("Vevo"), "Vevo");
        assert_eq!(normalize_artist("Duster"), "Duster");
    }

    #[test]
    fn lookup_title_strips_youtube_decorations() {
        assert_eq!(
            lookup_title(
                "Rick Astley",
                "Rick Astley - Never Gonna Give You Up (Official Music Video)"
            ),
            "Never Gonna Give You Up"
        );
        assert_eq!(
            lookup_title("Duster", "Inside Out [Lyric Video]"),
            "Inside Out"
        );
        assert_eq!(lookup_title("Duster", "Inside Out"), "Inside Out");
        assert_eq!(
            lookup_title(
                "The Buggles",
                "The Buggles - Video Killed the Radio Star (Official Music Video)"
            ),
            "Video Killed the Radio Star"
        );
    }

    #[test]
    fn resolve_unknown_after_timeout() {
        let genres = resolve_listen_genres(None, None, true, false).unwrap();
        assert!(genres.is_empty());
    }

    #[test]
    fn normalize_strips_parenthetical_remaster() {
        assert_eq!(normalize_title("Live Forever (Remastered)"), "Live Forever");
        assert_eq!(normalize_title("Wonderwall (2014 Remaster)"), "Wonderwall");
    }

    #[test]
    fn normalize_strips_dash_suffix() {
        assert_eq!(
            normalize_title("Live Forever - Remastered 2014"),
            "Live Forever"
        );
        assert_eq!(normalize_title("Heroes - 2017 Remaster"), "Heroes");
    }

    #[test]
    fn normalize_strips_brackets_and_stacked_suffixes() {
        assert_eq!(normalize_title("Song [Deluxe Edition]"), "Song");
        assert_eq!(normalize_title("Song (Remastered) [Bonus Track]"), "Song");
    }

    #[test]
    fn normalize_keeps_legit_parentheses_and_dashes() {
        assert_eq!(
            normalize_title("Time (Clock of the Heart)"),
            "Time (Clock of the Heart)"
        );
        assert_eq!(
            normalize_title("Brain Damage - Eclipse"),
            "Brain Damage - Eclipse"
        );
        assert_eq!(normalize_title("(Remastered)"), "(Remastered)");
    }
}
