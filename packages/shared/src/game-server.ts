/**
 * The server-side game loop: the sync tick that awards XP, rolls drops,
 * matches events and returns the player's state.
 *
 * CANONICAL SOURCE, shared by the Next.js API and the Supabase edge functions.
 * This file used to exist twice — once here (as packages/web/src/lib/game-server.ts)
 * and once hand-copied under supabase/functions/_shared/ — and the two had
 * drifted: two different equipped-item checks, one of which silently failed to
 * detect a Good Eye Sniper stored as a bare string.
 *
 * `scripts/vendor-shared.mjs` now regenerates the edge copy from this file and
 * `pnpm check` fails if it is stale, so the copies cannot diverge again.
 *
 * RUNTIME CONSTRAINTS: no Node or Deno APIs. The one thing that needed the
 * runtime — the drop-test-mode env var — is passed in via SyncOptions by each
 * caller instead. Reached through the `@herzies/shared/server` export so the
 * desktop bundle never pulls this in.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { type BandSync, bandSyncFromRow } from "./band.js";
import {
  CRYSTAL_GROUND_CAP,
  type CrystalPayoutItem,
  type CrystalState,
  crystalDropsWaiting,
  crystalStateFromRow,
  crystalThresholdsCrossed,
  MAX_CRYSTAL_ROLLS_PER_ATTUNE,
} from "./crystal.js";
import {
  type ActiveMultiplier,
  applyXp,
  bankCapacity,
  calculateXpGain,
  classifyGenre,
  DROP_CHANCE_PER_TICK,
  DROP_TICK_MINUTES,
  type EventNotification,
  type FriendRequestSummary,
  filterDroppablePool,
  getHerzieStats,
  getHerzieStatsFromUnits,
  getItem,
  goodEyeSniperBonus,
  type Herzie,
  type HerzieSkill,
  hasRoomFor,
  type ItemUnit,
  isModifierEquipped,
  MAX_DROP_ROLLS_PER_SYNC,
  NON_DROPPABLE_ITEM_IDS,
  normalizeEquipped,
  normalizeStatPoints,
  normalizeUnits,
  type PendingDrop,
  type PendingFriendRequest,
  type PendingTradeRequest,
  POINTS_PER_LEVEL,
  pickWeightedDrop,
  recordGenreMinutes,
  rollDropUpgradeLevel,
  rollSeasonalBonusDrops,
  type SecretTrackConfig,
  type SkillId,
  type Stage,
  scaledBonus,
  stageForLevel,
  upgradedName,
  withStatPoints,
  xpBonusConfig,
} from "./game-rules.js";
import type { LoadoutState } from "./loadouts.js";
import {
  periodStart,
  QUEST_GIVERS,
  type QuestParams,
  type QuestPeriod,
  questsFor,
} from "./quests.js";
import {
  getTitle,
  inCatalogOrder,
  syncTitleMetrics,
  type TitleId,
  titleGoalReached,
} from "./titles.js";
import { TUTORIAL_XP, type TutorialAction, tutorialFinds } from "./tutorial.js";
import {
  rollBit,
  WILDS_LISTEN_BIT_SHARE,
  WILDS_LISTEN_BONUS,
  WILDS_LISTEN_LABEL,
} from "./wilds-loot.js";

/** Minimum gap between two *billable* syncs, measured from `last_billed_at`.
 *
 * It used to be measured from `last_synced_at`, which every sync rewrites as a
 * daemon-liveness heartbeat (the Spotify cron reads it to decide whether the
 * desktop app is covering a user). The desktop sync loop ticks every 5s while
 * the window is visible, so the gap was permanently below this threshold and
 * *no listening time was ever credited with the window open* — which, since
 * drop eligibility is a counter diff on total_minutes_listened, meant no drops
 * either. Keeping the two clocks separate is what fixes that. */
const BILL_COOLDOWN_MS = 8_000;

/** Hard ceiling on listened minutes credited by a single client sync. */
const MAX_MINUTES_PER_SYNC = 10;

/** Grace added to the wall-clock cap to absorb clock skew between the client's
 * accrual and the server's `last_billed_at`. */
const WALL_CLOCK_GRACE_MINUTES = 5 / 60;

/** How much faster than real time a client may drain a backlog of listened
 * minutes it accrued but could not get billed for.
 *
 * At 1 the wall-clock cap admits only as many minutes as have elapsed since
 * the last bill, so a backlog can never be repaid faster than it accrues. The
 * BILL_COOLDOWN_MS bug above left every user holding a large unbilled balance
 * in `pending_minutes.json`; at 1 those balances would take days of listening
 * to clear, and while hidden (60s sync cadence) essentially never.
 *
 * `minutesListened` is client-asserted, so this is a deliberate, bounded
 * loosening: the ceiling on forged minutes rises from 1x to 3x real elapsed
 * time. MAX_MINUTES_PER_SYNC still caps any single call. Drop this back to 1
 * once the backlogs are paid off if the ceiling is a concern. */
const CATCHUP_RATE = 3;

/** Good Eye Sniper occupies the modifier slot — an unbounded array, unlike
 * every other equip slot. */
function hasGoodEyeSniperEquipped(equipped: unknown): boolean {
  // Was an inline Array.isArray check here, which missed a `modifier` stored as
  // a bare string — normalizeEquipped coerces that to a single-element array,
  // so the Next.js copy detected a sniper the live edge path did not. Latent
  // rather than live (no herzie has a modifier equipped yet), but it is exactly
  // the class of drift the shared game-rules module exists to prevent.
  return isModifierEquipped(normalizeEquipped(equipped), "good-eye-sniper");
}

/** Normalize a track string for fuzzy matching. Exported so the song pool
 * can tell "already used" the same way a play is matched to a hunt. */
export function normalizeTrack(s: string): string {
  return s
    .toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, "") // strip parenthetical: (Remastered), (feat. X)
    .replace(/\s*\[.*?\]\s*/g, "") // strip bracketed: [Deluxe Edition]
    .replace(/\s+-\s+.*$/, "") // strip Spotify dash suffix: " - Kantoi Version", " - Remastered 2011"
    .trim();
}

/** The first credited artist, normalized. Apps credit collaborations
 * differently: Apple Music reports "Gil Scott-Heron & Jamie xx" where
 * Spotify reports just "Gil Scott-Heron", so artists match on the lead. */
function leadArtist(s: string): string {
  return normalizeTrack(s)
    .split(/\s*(?:&|,|\bfeat\.|\bft\.|\bfeaturing\b|\bwith\b)\s*/)[0]
    .trim();
}

/** A quest a track change finished, for sync's "Quest complete" line. */
export interface FinishedQuest {
  id: string;
  giver: string;
  giverName: string;
  title: string;
}

/** How long a quest lookup (MusicBrainz) may hold up a sync. */
const QUEST_LOOKUP_MS = 3000;

async function fetchJson(
  url: string,
  headers: Record<string, string> = {},
): Promise<unknown> {
  try {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(QUEST_LOOKUP_MS),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** MusicBrainz wants a real client name on every request. */
const MUSICBRAINZ_UA = "Herzies/1.0 ( https://www.herzies.app )";
const MUSICBRAINZ_HEADERS = {
  "User-Agent": MUSICBRAINZ_UA,
  Accept: "application/json",
};

/** A Lucene phrase for a MusicBrainz search field. */
function phrase(s: string): string {
  return `"${s.replace(/[\\"]/g, "\\$&")}"`;
}

/** The year a song first came out (MusicBrainz), if before `before`: the
 * earliest official release of any recording with this title by this lead
 * artist, among those first released by the end of the year before. Asked
 * as a date range because old songs sit on dozens of later compilations,
 * each its own recording: the original is rarely among the top search hits
 * otherwise. Bootlegs don't count: their dates are often wrong (a bootleg
 * mix of "Billie Jean" is dated 1978). Null when there's none that early
 * (or MusicBrainz didn't answer). */
async function firstReleasedBefore(
  title: string,
  artist: string,
  before: number,
): Promise<number | null> {
  const t = normalizeTrack(title);
  const a = leadArtist(artist);
  if (!t || !a) return null;
  const url = `https://musicbrainz.org/ws/2/recording?fmt=json&limit=25&query=${encodeURIComponent(
    `recording:${phrase(t)} AND artist:${phrase(a)} AND firstreleasedate:[* TO ${before - 1}-12-31]`,
  )}`;
  let data = (await fetchJson(url, MUSICBRAINZ_HEADERS)) as {
    recordings?: {
      title?: string;
      "artist-credit"?: { name?: string; artist?: { name?: string } }[];
      releases?: { status?: string; date?: string }[];
    }[];
  } | null;
  if (!data) {
    // Usually its one-request-a-second limit: one more try after it.
    await new Promise((r) => setTimeout(r, 1100));
    data = (await fetchJson(url, MUSICBRAINZ_HEADERS)) as typeof data;
  }
  // "Billie Holiday and Her Orchestra" is still Billie Holiday.
  const isArtist = (name = "") => {
    const n = leadArtist(name);
    return n === a || n.startsWith(`${a} `);
  };
  let first: number | null = null;
  for (const rec of data?.recordings ?? []) {
    if (
      normalizeTrack(rec.title ?? "") !== t ||
      !(rec["artist-credit"] ?? []).some(
        (c) => isArtist(c.name) || isArtist(c.artist?.name),
      )
    )
      continue;
    for (const rel of rec.releases ?? []) {
      const y = Number.parseInt((rel.date ?? "").slice(0, 4));
      if (
        rel.status === "Official" &&
        Number.isFinite(y) &&
        y < before &&
        (first === null || y < first)
      )
        first = y;
    }
  }
  return first;
}

/** Put the current day's and week's quests in place for a player, if they
 * aren't yet (quest_dailies, 00175): every giver's, started by themselves. */
export async function ensureQuests(
  admin: SupabaseClient,
  userId: string,
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  await admin.rpc("quest_dailies", {
    p_user: userId,
    p_quests: questsFor(userId, today).map((q) => ({
      giver: q.giver,
      questId: q.id,
      period: q.period,
      title: q.title,
      description: q.description,
      kind: q.kind,
      target: q.target,
      params: q.params,
    })),
  });
}

/**
 * A new track started: move the user's quests along (00130, 00136, 00174,
 * 00175), putting the current ones in place first. Call it before the track
 * goes into listen_log ("never heard them before" means no row for the
 * artist yet).
 * Looks nothing up unless a quest needs it, and a failed lookup just means
 * this song didn't count. Returns the quests it finished; a database without
 * quests just finishes none.
 */
export async function noteQuestTrack(
  admin: SupabaseClient,
  userId: string,
  track: { title: string; artist: string },
): Promise<FinishedQuest[]> {
  try {
    await ensureQuests(admin, userId);
    const today = new Date().toISOString().slice(0, 10);
    const { data: rows, error } = await admin
      .from("user_quests")
      .select("id, kind, params, period, day")
      .eq("user_id", userId)
      .eq("status", "active")
      .gte("day", periodStart("weekly", today));
    // Only the running period's: a daily from earlier this week has lapsed.
    const active = (rows ?? []).filter(
      (q) => q.day === periodStart(q.period as QuestPeriod, today),
    );
    if (error || active.length === 0) return [];
    const finished: FinishedQuest[] = [];
    const named = (q: { id: string; giver: string; title: string }) => ({
      id: q.id,
      giver: q.giver,
      giverName: QUEST_GIVERS[q.giver] ?? q.giver,
      title: q.title,
    });

    if (
      active.some(
        (q) =>
          q.kind === "songs" || q.kind === "artists" || q.kind === "minutes",
      )
    ) {
      const { data } = await admin.rpc("quest_note_progress", {
        p_user: userId,
        p_title: track.title,
        p_artist: track.artist,
      });
      const done = (data as { completed?: unknown } | null)?.completed;
      if (Array.isArray(done)) finished.push(...done.map(named));
    }

    if (active.some((q) => q.kind === "new_artist")) {
      const { data } = await admin.rpc("quest_note_artist", {
        p_user: userId,
        p_artist: track.artist,
      });
      const done = (data as { completed?: unknown } | null)?.completed;
      if (Array.isArray(done)) finished.push(...done.map(named));
    }

    // A decade's song: from its first year to before the next decade. Only
    // the first release counts, so a 1955 song isn't from the 1960s however
    // often it was reissued then.
    const hits: { id: string }[] = [];
    const firstYears = new Map<number, number | null>();
    for (const q of active.filter((q) => q.kind === "oldie")) {
      const params = q.params as QuestParams | null;
      const before = Number(params?.before);
      if (!(before > 0)) continue;
      if (!firstYears.has(before))
        firstYears.set(
          before,
          await firstReleasedBefore(track.title, track.artist, before),
        );
      const first = firstYears.get(before);
      if (first != null && first >= Number(params?.from ?? 0)) hits.push(q);
    }

    for (const q of hits) {
      const { data } = await admin.rpc("quest_advance", {
        p_user: userId,
        p_id: q.id,
      });
      const r = data as {
        completed?: boolean;
        id: string;
        giver: string;
        title: string;
      } | null;
      if (r?.completed) finished.push(named(r));
    }
    return finished;
  } catch {
    return [];
  }
}

/** Check if a now_playing matches a secret track event config */
export function matchesSecretTrack(
  title: string,
  artist: string,
  config: Pick<SecretTrackConfig, "trackTitle" | "trackArtist">,
): boolean {
  const normTitle = normalizeTrack(title);
  const configTitle = normalizeTrack(config.trackTitle);

  return (
    normTitle === configTitle &&
    leadArtist(artist) === leadArtist(config.trackArtist)
  );
}

/** Convert a Supabase herzie row to the shared Herzie type */
export function rowToHerzie(row: Record<string, unknown>): Herzie {
  return {
    id: row.id as string,
    name: row.name as string,
    createdAt: row.created_at as string,
    appearance: row.appearance as Herzie["appearance"],
    xp: row.xp as number,
    level: row.level as number,
    stage: row.stage as Stage,
    class: (row.class ?? null) as Herzie["class"],
    statPoints: normalizeStatPoints({
      stamina: row.stat_stamina,
      sonicPower: row.stat_sonic,
      euphony: row.stat_euphony,
      timing: row.stat_timing,
    }),
    totalMinutesListened: row.total_minutes_listened as number,
    genreMinutes: (row.genre_minutes ?? {}) as Record<string, number>,
    friendCode: row.friend_code as string,
    friendCodes: (row.friend_codes ?? []) as string[],
    lastCravingDate: (row.last_craving_date ?? "") as string,
    lastCravingGenre: (row.last_craving_genre ?? "") as string,
    streakDays: (row.streak_days ?? 0) as number,
    streakLastDate: (row.streak_last_date ?? null) as string | null,
    currency: (row.currency ?? 0) as number,
    shareListening: (row.share_listening ?? true) as boolean,
    title: (row.title ?? null) as string | null,
  };
}

/** Convert Herzie to DB update payload */
function herzieToRow(
  herzie: Herzie,
  nowPlaying: { title: string; artist: string; albumArtUrl?: string } | null,
) {
  return {
    xp: Math.floor(herzie.xp),
    level: herzie.level,
    stage: herzie.stage,
    total_minutes_listened: herzie.totalMinutesListened,
    genre_minutes: herzie.genreMinutes,
    last_craving_date: herzie.lastCravingDate,
    last_craving_genre: herzie.lastCravingGenre,
    now_playing: nowPlaying,
    streak_days: herzie.streakDays,
    streak_last_date: herzie.streakLastDate,
    last_synced_at: new Date().toISOString(),
  };
}

/**
 * Process a sync request from the desktop app.
 * This is the core game loop — server is the authority for XP and items.
 */
interface MultiplierSchedule {
  days: number[]; // 0=Sunday, 1=Monday, ..., 6=Saturday
  hourStart: number; // 0-23
  hourEnd: number; // 1-24 (exclusive)
}

/** Check if a schedule-based multiplier is active right now */
function isScheduleActive(schedule: MultiplierSchedule, now: Date): boolean {
  const day = now.getDay();
  const hour = now.getHours();
  return (
    schedule.days.includes(day) &&
    hour >= schedule.hourStart &&
    hour < schedule.hourEnd
  );
}

// fetchServerMultipliers() lived here. sync_context now applies its date-range
// filter in SQL and returns the rows; processSync applies the schedule filter
// with isScheduleActive above. The Next.js copy still has the function.

export interface SyncOptions {
  /**
   * "cli" (default) is a sync reported by the desktop app — the name predates
   * it and is stored in `listen_log.source`, so it stays. It applies the
   * wall-clock and per-sync caps. "spotify" skips them (dedup via play log).
   */
  source?: "cli" | "spotify";
  /**
   * Dev-only: roll for a drop on every sync instead of every 10 listened
   * minutes. Supplied by the caller (process.env in Next.js, Deno.env in the
   * edge functions) rather than read here, so this module stays runtime-
   * agnostic. Must never be true in production — it would drop an item on
   * every single sync.
   */
  dropTestMode?: boolean;
}

/** A pending_drops row as sync_context lists it and the table reads. */
type PendingDropRow = {
  id: string;
  item_id: string;
  dropped_at: string;
  wilds?: boolean;
  upgrade_level?: number;
};

function pendingDropFromRow(r: PendingDropRow): PendingDrop {
  return {
    id: r.id,
    itemId: r.item_id,
    droppedAt: r.dropped_at,
    ...(r.wilds ? { wilds: true } : {}),
    ...(r.upgrade_level ? { upgradeLevel: r.upgrade_level } : {}),
  };
}

/**
 * Everything processSync reads up front, returned by the sync_context RPC
 * (00060_sync_context.sql) in a single round trip. Field names mirror the
 * columns/shapes the individual queries used to return, so the logic consuming
 * them is unchanged.
 */
interface SyncContext {
  herzie: Record<string, unknown> | null;
  multipliers: {
    name: string;
    bonus: number;
    schedule: MultiplierSchedule | null;
  }[];
  /** The built-in bonuses' tunable rules (00091). Absent on a database that
   * predates that migration, which reads as the old hard-coded values. */
  xp_bonuses?: {
    id: string;
    enabled: boolean;
    amount: number;
    cap: number | null;
  }[];
  /** `wilds` (00159): it lies on the Wilds. `upgrade_level` (00189): the
   * level it came at. Each absent on a database older than that. */
  pending_drops: PendingDropRow[];
  /** Server feature switches (game_flags, 00140). Absent on an older
   * database, which reads as every flag off. */
  flags?: Record<string, boolean>;
  /**
   * The player's owned copies (item_units, 00079). Absent on a database that
   * predates that migration, which reads as "unknown" rather than "owns
   * nothing": stats then fall back to the legacy id-keyed columns.
   */
  item_units?: unknown[];
  /** The loadouts (00152). Absent on an older database. */
  loadouts?: LoadoutState;
  /** The herzie's band, its invites and who may invite it (band_sync,
   * 00196). Absent on an older database. */
  band?: unknown;
  /** Titles earned and not handed to the app yet (00152). Absent on an
   * older database. */
  new_titles?: string[];
  /** Until when the herzie counts as on the Wilds (00154; the room says
   * so every half minute). Absent on an older database; also on `herzie`. */
  wilds_until?: string | null;
  active_hunts: { id: string; title: string }[];
  /**
   * The live boss, if any (00075). No longer read: listening doesn't damage
   * it any more (it is fought in its cave). Kept so the type still matches
   * what the database returns.
   */
  active_boss?: {
    id: string;
    title: string;
    hatedGenres: string[];
  } | null;
  pending_trade: {
    tradeId: string;
    fromName: string;
    fromFriendCode: string;
  } | null;
  friend_requests: {
    requestId: string;
    incoming: boolean;
    name: string;
    friendCode: string;
    createdAt: string;
  }[];
}

export async function processSync(
  admin: SupabaseClient,
  userId: string,
  nowPlaying: {
    title: string;
    artist: string;
    genre?: string;
    albumArtUrl?: string;
  } | null,
  minutesListened: number,
  genres: string[],
  options: SyncOptions = {},
): Promise<{
  herzie: Herzie;
  skills?: HerzieSkill[];
  notifications: EventNotification[];
  multipliers: ActiveMultiplier[];
  pendingTradeRequest?: PendingTradeRequest;
  pendingFriendRequest?: PendingFriendRequest;
  incomingFriendRequests: FriendRequestSummary[];
  outgoingFriendRequests: FriendRequestSummary[];
  pendingDrops: PendingDrop[];
  /** A worn spirit left at least one landed drop on the ground because the
   * bank had no room for it. The desktop's "Inventory full" notification
   * goes by this alone: only this pass checks for room, so a drop that is
   * merely still pending (boss loot in the air, one picked up elsewhere in
   * the same moment) can't read as a full bag. */
  pickupBlocked: boolean;
  /** Every owned copy, with its own level and worn slot. Absent — not empty —
   * when they couldn't be read: a client must take that as "unknown, keep what
   * you have", since an empty list would read as "owns nothing". */
  units?: ItemUnit[];
  /** Derived from `units` (by trigger); kept for clients that predate them. */
  inventory: Record<string, number>;
  equipped: Record<string, unknown>;
  itemUpgrades: Record<string, number>;
  /** Inventory Expansions owned — see `bankCapacity`. */
  bankExpansions: number;
  /** Emotes owned (see emotes.ts). */
  emotes: string[];
  /** The Crystal (00140): what listening has stored up to attune for. */
  crystal: CrystalState;
  /** Titles earned since the last sync, in catalog order, handed over once
   * (see take_new_titles, 00152). */
  newTitles: TitleId[];
  /** The loadouts (00152); absent from an older database. */
  loadouts?: LoadoutState;
  /** The band part of the sync (band.ts); absent from an older database. */
  band?: BandSync;
}> {
  const source = options.source ?? "cli";
  // 1. Fetch everything this sync reads, in one round trip.
  //
  // This used to be 7-9 sequential queries spread through the function (the
  // herzie row here, then multipliers, pending drops, active hunts, a pending
  // trade plus its initiator's name, and friend requests plus the other
  // parties' names further down). At a 5s cadence per visible client that made
  // sync roughly 70% of all database traffic. sync_context
  // (00060_sync_context.sql) returns the lot as one jsonb document; the game
  // logic below is untouched and still runs here in TypeScript.
  const { data: ctxRaw, error } = await admin.rpc("sync_context", {
    p_user_id: userId,
  });
  const ctx = ctxRaw as SyncContext | null;

  const row = ctx?.herzie;
  if (error || !row) {
    throw new Error("Herzie not found for this user");
  }

  const herzie = rowToHerzie(row);
  // Where the sync's title metrics stood before it moved them: a goal
  // crossed in between asks the database to grant (step 7b).
  const titleMetricsBefore = syncTitleMetrics(herzie);
  const notifications: EventNotification[] = [];
  const now = new Date();
  const today = now.toISOString().slice(0, 10);

  // Equipped-item stat totals, from the STORED row's equipped items (never
  // the request body) — computed once and reused below for both boss
  // damage and the drop-luck weighting, so both read the same equip state
  // within one sync. Read off the units, so each worn copy contributes its
  // OWN upgrade level; a database without units yet falls back to the
  // id-keyed columns, where the level is a property of the whole item id.
  const ctxUnits = Array.isArray(ctx.item_units)
    ? normalizeUnits(ctx.item_units)
    : null;
  // Stat points on top, so a point of Sonic Power bills like an item's.
  const herzieStats = withStatPoints(
    ctxUnits
      ? getHerzieStatsFromUnits(ctxUnits)
      : getHerzieStats(
          normalizeEquipped(row.equipped),
          (row.item_upgrades ?? {}) as Record<string, number>,
        ),
    herzie.statPoints,
    herzie.level,
  );
  // Copies minted during this sync, so the response can carry them without
  // another query on a path that runs every few seconds per client.
  const collectedUnits: ItemUnit[] = [];
  let unitsStale = false;
  // Genres off (game_flags.genres): no genre minutes, no listen_log genre.
  // On unless the flag says otherwise.
  const genresOn = ctx.flags?.genres !== false;

  // Log track change to listen_log (client source only — Spotify logged in cron)
  if (source === "cli" && nowPlaying) {
    const prev = row.now_playing as { title?: string; artist?: string } | null;
    const trackChanged =
      !prev ||
      prev.title !== nowPlaying.title ||
      prev.artist !== nowPlaying.artist;
    if (trackChanged) {
      // Quests move before the play is logged: "never heard them before"
      // means no row for the artist yet.
      for (const done of await noteQuestTrack(admin, userId, {
        title: nowPlaying.title,
        artist: nowPlaying.artist,
      })) {
        notifications.push({
          type: "info",
          title: "Quest complete",
          message: `Finished "${done.title}" — go see ${done.giverName}`,
        });
      }
      const classifiedGenre =
        genresOn && genres.length > 0 ? classifyGenre(genres)[0] : undefined;
      await admin.from("listen_log").insert({
        user_id: userId,
        track_name: nowPlaying.title,
        artist_name: nowPlaying.artist,
        genre: genresOn ? (classifiedGenre ?? nowPlaying.genre ?? null) : null,
        album_art_url: nowPlaying.albumArtUrl ?? null,
        source: "cli",
      });
    }
  }

  // 2. Update daily streak (if user is listening)
  const xpBonuses = xpBonusConfig(ctx.xp_bonuses);

  if (minutesListened > 0 && herzie.streakLastDate !== today) {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toISOString().slice(0, 10);

    if (herzie.streakLastDate === yesterdayStr) {
      // Consecutive day — extend streak
      herzie.streakDays += 1;
    } else if (herzie.streakLastDate === today) {
      // Already counted today — no change
    } else {
      // Streak broken — reset to 1
      herzie.streakDays = 1;
    }
    herzie.streakLastDate = today;

    // The streak still counts while its bonus is off; it just isn't
    // announced as paying anything.
    const paying = scaledBonus(xpBonuses.streak, herzie.streakDays);
    if (herzie.streakDays > 1 && paying > 0) {
      notifications.push({
        type: "info",
        title: "Streak!",
        message: `${herzie.streakDays}-day streak! +${Math.round(paying * 100)}% XP`,
      });
    }
  }

  // 3. Gather all active multipliers (includes migrated time-based ones).
  // The date-range filter ran in sync_context; the recurring-schedule filter
  // stays here because isScheduleActive reads the runtime's local day/hour.
  const serverMultipliers = (ctx.multipliers ?? [])
    .filter((m) => !m.schedule || isScheduleActive(m.schedule, now))
    .map((m) => ({ name: m.name, bonus: m.bonus }));

  // The built-in bonuses below follow xp_bonuses (tunable in the dev admin).
  const allMultipliers = [...serverMultipliers];

  // Streak bonus (by default 1% per day, uncapped)
  const streakBonus = scaledBonus(xpBonuses.streak, herzie.streakDays);
  if (streakBonus > 0) {
    allMultipliers.push({
      name: `${herzie.streakDays}-day streak`,
      bonus: streakBonus,
    });
  }

  // Good Eye Sniper bonus (by default 2% XP per song hunt won, capped at
  // 30%). Added on
  // every sync while equipped, like the boost and streak above — `multipliers`
  // is also what the client displays, and gating this on credited minutes made
  // it vanish on every cooldown-throttled sync (the desktop syncs every 5s
  // against an 8s billing cooldown), so it blinked in and out of the home
  // view. The win-count RPC only runs for herzies wearing the card.
  if (
    xpBonuses.good_eye_sniper.enabled &&
    hasGoodEyeSniperEquipped(row.equipped)
  ) {
    const { data: songHuntWins, error: sniperError } = await admin.rpc(
      "count_song_hunt_wins",
      { p_user_id: userId },
    );
    // Skip the bonus (rather than treating a query error as 0 wins) so a
    // transient RPC failure can't silently zero out an earned bonus.
    if (!sniperError) {
      const bonus = goodEyeSniperBonus(
        songHuntWins as number,
        xpBonuses.good_eye_sniper,
      );
      if (bonus > 0) {
        allMultipliers.push({ name: "Good Eye Sniper", bonus });
      }
    }
  }

  // On the Wilds (00154): +50% while the Wilds room keeps saying you're
  // there (town-vitals' report.wilds, good for WILDS_PRESENCE_MS). Part of
  // `multipliers`, so the app lists it with the rest.
  const wildsUntil =
    ctx.wilds_until ?? (row.wilds_until as string | null | undefined) ?? null;
  const onWilds = wildsUntil !== null && Date.parse(wildsUntil) > now.getTime();
  if (onWilds) {
    allMultipliers.push({
      name: WILDS_LISTEN_LABEL,
      bonus: WILDS_LISTEN_BONUS,
    });
  }

  // 4. Calculate and apply XP (server-authoritative)
  // Minutes actually added to total_minutes_listened by this sync. Hoisted out
  // of the block because step 7 advances `last_billed_at` only when it is > 0 —
  // moving the billing clock on a throttled, zero-minute sync is precisely the
  // bug BILL_COOLDOWN_MS documents.
  let billedMinutes = 0;
  // The Crystal (00140): with the flag on, listening XP and drops are stored
  // for the player to attune for in Town instead of landing on every sync.
  const crystalOn = ctx.flags?.crystal === true;
  let crystalXp = 0;
  if (minutesListened > 0) {
    const classifiedGenres = !genresOn
      ? []
      : genres.length > 0
        ? classifyGenre(genres)
        : classifyGenre(["pop"]);

    let minutes = minutesListened;

    // Client sync: cap to prevent abuse via rapid requests
    if (source === "cli") {
      // Cap at 10 minutes per sync hard limit
      minutes = Math.min(minutes, MAX_MINUTES_PER_SYNC);

      // Both caps below are measured from the last sync that actually credited
      // minutes, NOT from last_synced_at — see BILL_COOLDOWN_MS. Rows predating
      // the last_billed_at column fall back to it once, then track the new clock.
      const lastBilledAt = (row.last_billed_at ?? row.last_synced_at) as
        | string
        | null;
      if (lastBilledAt) {
        const elapsedMs = now.getTime() - new Date(lastBilledAt).getTime();
        const elapsedMinutes = Math.max(0, elapsedMs / 60_000);
        // Cap to elapsed wall-clock time since the last bill (+grace), times
        // the catch-up allowance that lets an unbilled backlog drain.
        // The catch-up above real time only covers a backlog that can exist:
        // minutes the account's life hasn't yet been credited with. A total
        // at or past the account's age has none, so it gets real time only
        // (a client syncing every 8s can't hold 3x forever).
        const createdAt = row.created_at as string | null;
        const accountMinutes = createdAt
          ? Math.max(
              0,
              (now.getTime() - new Date(createdAt).getTime()) / 60_000,
            )
          : Number.POSITIVE_INFINITY;
        const backlog = Math.max(
          0,
          accountMinutes - Number(herzie.totalMinutesListened),
        );
        minutes = Math.min(
          minutes,
          Math.max(
            elapsedMinutes,
            Math.min(elapsedMinutes * CATCHUP_RATE, backlog),
          ) + WALL_CLOCK_GRACE_MINUTES,
        );

        // Enforce minimum cooldown between billable syncs
        if (elapsedMs < BILL_COOLDOWN_MS) {
          minutes = 0;
        }
      }
    }
    // Spotify source: no caps — deduplication handled by spotify_play_log

    const xp = calculateXpGain(minutes, allMultipliers);

    herzie.totalMinutesListened += minutes;
    billedMinutes = minutes;
    recordGenreMinutes(herzie.genreMinutes, classifiedGenres, minutes);

    if (crystalOn) {
      // The Crystal stores it (step 4c) instead of it landing now.
      crystalXp = xp;
    } else {
      const levelBefore = herzie.level;
      const events = applyXp(herzie, xp);
      if (events.leveledUp) {
        notifications.push({
          type: "info",
          title: "Level Up!",
          message: `${herzie.name} is now level ${herzie.level}! (+${POINTS_PER_LEVEL * (herzie.level - levelBefore)} stat points)`,
        });
      }
      if (events.evolved && events.newStage) {
        notifications.push({
          type: "info",
          title: "Evolution!",
          message: `${herzie.name} evolved to stage ${events.newStage}!`,
        });
      }
    }
  }

  // 4a. XP the Tower paid since the last sync (00115). It waits in
  // herzies.pending_xp rather than going straight onto xp, which this sync
  // writes whole from what it read; taken (and zeroed) in one step here. A
  // database without it (before 00115) just has none to give.
  // Only asked when the row read above says there's some (sync is hot).
  const { data: towerXp } =
    Number(row.pending_xp ?? 0) > 0
      ? await admin.rpc("take_pending_xp", { p_user: userId })
      : { data: 0 };
  if (typeof towerXp === "number" && towerXp > 0) {
    const levelBefore = herzie.level;
    const events = applyXp(herzie, towerXp);
    if (events.leveledUp) {
      notifications.push({
        type: "info",
        title: "Level Up!",
        message: `${herzie.name} is now level ${herzie.level}! (+${POINTS_PER_LEVEL * (herzie.level - levelBefore)} stat points)`,
      });
    }
    if (events.evolved && events.newStage) {
      notifications.push({
        type: "info",
        title: "Evolution!",
        message: `${herzie.name} evolved to stage ${events.newStage}!`,
      });
    }
  }

  // 4c. Charge the Crystal. Only through charge_crystal, which adds under a
  // row lock: this sync writes the herzies row whole from what it read, and
  // an attune racing it must never have its payout put back. herzieToRow
  // doesn't know the crystal_* columns, so the final update can't touch them.
  //
  // Drops: one roll per DROP_TICK_MINUTES *charged* (post-overflow) minutes,
  // stored in crystal_drop_minutes. drop_rolls_done keeps tracking
  // total_minutes_listened so the old path resumes cleanly if the flag goes
  // off; rolls it still owed from before the flag went on (the cutover) are
  // handed to the Crystal at full value, once. The luck worn while listening
  // goes with them (crystal_luck, a minute-weighted average): attuning rolls
  // with that, not with whatever is worn at the Crystal.
  let crystalRow: Record<string, unknown> = row;
  let crystalDropRollsDone: number | null = null;
  if (crystalOn) {
    const rollsDoneBefore = Number(row.drop_rolls_done ?? 0);
    const backlogRolls = Math.max(
      0,
      Math.floor(Number(row.total_minutes_listened ?? 0) / DROP_TICK_MINUTES) -
        rollsDoneBefore,
    );
    if (billedMinutes > 0 || backlogRolls > 0) {
      const { data: charged, error: chargeError } = await admin.rpc(
        "charge_crystal",
        {
          p_user: userId,
          p_minutes: billedMinutes,
          p_xp: crystalXp,
          p_backlog_drop_minutes: backlogRolls * DROP_TICK_MINUTES,
          p_luck: herzieStats.luck,
        },
      );
      if (chargeError || !charged) {
        // Fail the sync rather than drop the minutes: the client keeps its
        // unbilled balance and sends it again.
        throw new Error(
          `charge_crystal failed: ${chargeError?.message ?? "no result"}`,
        );
      }
      const c = charged as {
        fillBefore: number;
        herzie: Record<string, unknown>;
      };
      crystalRow = c.herzie;
      const crossed = crystalThresholdsCrossed(
        Number(c.fillBefore),
        Number(c.herzie.crystal_fill),
        Number(c.herzie.crystal_tier),
      );
      if (crossed.full) {
        notifications.push({
          type: "info",
          title: "Your resonance is full",
          message:
            "Hand it to the Crystal in Town to collect what it's holding.",
        });
      } else if (crossed.nearlyFull) {
        notifications.push({
          type: "info",
          title: "Your resonance is nearly full",
          message:
            "Hand it to the Crystal in Town to collect what it's holding.",
        });
      }
      crystalDropRollsDone = Math.floor(
        herzie.totalMinutesListened / DROP_TICK_MINUTES,
      );
    }
  }

  // (There used to be a "4b" here: listening to a boss's hated genres
  // damaged it. The boss is fought live in its cave now — see
  // packages/town-server — and its damage comes from there.)

  // 5. Roll for a world drop every DROP_TICK_MINUTES listened minutes, then
  // auto-collect it immediately if a Spirit Orb pet is equipped — any number of
  // drops can be pending on the ground at once (see the pending_drops table),
  // so this no longer waits for an earlier drop to be collected first. CDs come
  // from this pool too (with the highest drop weight, see
  // ITEM_DROP_WEIGHT_OVERRIDES) rather than being granted straight to
  // inventory — every item, CDs included, has to be picked up off the
  // ground.
  //
  // One roll is awarded per tick the counter crossed, not one per sync. The
  // desktop path crosses at most one (MAX_MINUTES_PER_SYNC caps it), but the
  // Spotify cron passes uncapped catch-up minutes, and this used to award a
  // single drop and then fast-forward drop_rolls_done past the rest — a
  // 50-minute catch-up paid out 1 of the 5 rolls it owed and burned the other 4.
  //
  // Dev-only test mode: HERZIES_DROP_TEST_MODE=1 rolls on every sync call
  // instead of every 10 listened minutes (DROP_CHANCE_PER_TICK is already 1
  // in production, so the only thing test mode changes is the cadence gate)
  // — since the sync daemon calls roughly every 10s, this gives a fast ~10s
  // drop cadence for local iteration. Must never be set on the deployed
  // function (it would drop an item on every single sync) — only set it via
  // `supabase functions serve --env-file` for local testing. Deliberately
  // skips drop_rolls_done bookkeeping in test mode so toggling it off
  // resumes normal cadence unaffected.
  const dropTestMode = options.dropTestMode ?? false;
  const totalDropRollsEligible = Math.floor(
    herzie.totalMinutesListened / DROP_TICK_MINUTES,
  );
  const dropRollsDone = (row.drop_rolls_done ?? 0) as number;
  // Rolls this sync owes. Anything above the per-sync ceiling stays owed and is
  // paid on the next call — drop_rolls_done advances by the rolls actually
  // *taken* below, so only the ones this sync never got to are carried.
  const rollsOwed = crystalOn
    ? 0 // stored in the Crystal instead (step 4c)
    : dropTestMode
      ? 1
      : Math.min(
          Math.max(0, totalDropRollsEligible - dropRollsDone),
          MAX_DROP_ROLLS_PER_SYNC,
        );
  // How many drops this sync actually put on the ground. Non-zero is the only
  // case where sync_context's pending_drops snapshot is stale. Note this is no
  // longer the same as the number of rolls taken: the ground is capped at
  // GROUND_DROP_CAP, so a roll can be taken and produce nothing.
  let rollsInserted = 0;
  // Rolls this sync consumed, which is what drop_rolls_done advances by. A
  // roll is spent once it has been taken, whether or not it ended up on the
  // ground — a drop blocked by a full ground is forfeited, not queued for
  // later, which is the whole point of the cap (and what makes a pickup pet
  // worth equipping). A failed pool query still burns nothing, since it means
  // no roll was ever taken.
  let rollsConsumed = 0;

  if (rollsOwed > 0) {
    const { data: pool } = await admin
      .from("items")
      .select("id, rarity")
      .not(
        "id",
        "in",
        `(${NON_DROPPABLE_ITEM_IDS.map((id) => `"${id}"`).join(",")})`,
      );
    // Rows come from the DB, not this shim's catalog mirror — filter out
    // any id/rarity that mirror doesn't recognize before feeding the
    // picker (see filterDroppablePool's doc comment for why this matters).
    // Fetched once and re-picked per roll, so a multi-roll catch-up costs one
    // query, not one per drop.
    const droppable = pool ? filterDroppablePool(pool) : [];
    if (droppable.length > 0) rollsConsumed = rollsOwed;
    const pickedIds: string[] = [];
    for (let i = 0; i < rollsOwed; i++) {
      // A roll that loses this coin toss is spent, not retried — see
      // rollsConsumed above. (DROP_CHANCE_PER_TICK is 1 today, so this never
      // fires in production.)
      if (!dropTestMode && Math.random() >= DROP_CHANCE_PER_TICK) continue;
      // On the Wilds, some of what listening drops is a bit instead: the
      // only way bits come of listening (they're never in the pool). Only
      // on a roll actually taken, like the seasonal extras below.
      if (
        onWilds &&
        droppable.length > 0 &&
        Math.random() < WILDS_LISTEN_BIT_SHARE
      ) {
        pickedIds.push(rollBit(Math.random()));
      } else {
        const picked = pickWeightedDrop(droppable, {
          luck: herzieStats.luck,
          level: herzie.level,
        });
        if (picked) pickedIds.push(picked.id);
      }
      // Seasonal extras (the Halloween Treat) roll on their own, on top —
      // only on a roll actually taken (see rollsConsumed), so a failed pool
      // query can't pay them out twice.
      if (droppable.length > 0) pickedIds.push(...rollSeasonalBonusDrops(now));
    }
    if (pickedIds.length > 0) {
      // Returns how many it actually inserted, which is fewer than it was
      // handed once the ground is at GROUND_DROP_CAP (the cap is enforced
      // there, under a row lock, so two concurrent syncs can't both see room
      // for the same slot). Read the count rather than assuming
      // pickedIds.length, or a fully-blocked roll would look like an insert
      // and skip the re-fetch below. Each comes at the level it rolled
      // (0 for anything that can't be upgraded: a bit, a Treat, a CD).
      const { data: inserted } = await admin.rpc("roll_pending_drops", {
        p_user_id: userId,
        p_item_ids: pickedIds,
        p_upgrade_levels: pickedIds.map((id) => rollDropUpgradeLevel(id)),
      });
      rollsInserted = typeof inserted === "number" ? inserted : 0;
    }
    // drop_rolls_done used to be its own UPDATE here. It is now folded into the
    // single herzie update in step 7 — same write, one fewer round trip, and it
    // can no longer land without the rest of the sync's changes.
  }
  const rolledThisSync = rollsInserted > 0;

  // sync_context already returned the drops standing on the ground. Only a roll
  // that actually inserted one invalidates that snapshot, and that happens at
  // most once per 10 listened minutes — so the common path costs no query here.
  let pendingDrops: PendingDrop[];
  if (rolledThisSync) {
    const { data: pendingDropRows } = await admin
      .from("pending_drops")
      .select("id, item_id, dropped_at, wilds, upgrade_level")
      .eq("user_id", userId)
      .order("dropped_at", { ascending: true });
    pendingDrops = ((pendingDropRows ?? []) as PendingDropRow[]).map(
      pendingDropFromRow,
    );
  } else {
    pendingDrops = (ctx.pending_drops ?? []).map(pendingDropFromRow);
  }

  const wornSpirit = normalizeEquipped(row.equipped).spirit;
  let pickupBlocked = false;
  if (pendingDrops.length > 0 && wornSpirit) {
    // Auto-collect only what the bank can hold. `collect_pending_drop` credits
    // inventory unconditionally, and an over-capacity item stays owned with no
    // grid slot to render in — so it would silently vanish from view. Anything
    // that doesn't fit stays on the ground (pending drops never expire) and is
    // retried next sync. `stackable` comes from the items table; `category`
    // isn't a column and every catalog item is "deck" today.
    const running = { ...((row.inventory_v2 ?? {}) as Record<string, number>) };
    const { data: dropItemRows } = await admin
      .from("items")
      .select("id, stackable")
      .in("id", [
        ...Object.keys(running),
        ...pendingDrops.map((d) => d.itemId),
      ]);
    const stackableById = new Map(
      (dropItemRows ?? []).map((r) => [r.id as string, !!r.stackable]),
    );
    const bankLookup = (id: string) => ({
      stackable: stackableById.get(id) ?? false,
      category: "deck" as const,
    });

    const uncollected: PendingDrop[] = [];
    for (const drop of pendingDrops) {
      // A boss's loot lands with dropped_at a little in the future (00105):
      // the cave gets first go at it, where the spirit fetches it in plain
      // sight. Leave it until it has "landed"; a later sync takes it.
      if (Date.parse(drop.droppedAt) > now.getTime()) {
        uncollected.push(drop);
        continue;
      }
      // What lies on the Wilds is only picked up there (00159): the spirit
      // leaves it until the room says you're back.
      if (drop.wilds && !onWilds) {
        uncollected.push(drop);
        continue;
      }
      if (
        !hasRoomFor(
          running,
          normalizeEquipped(row.equipped),
          drop.itemId,
          // `row` is sync_context's to_jsonb(herzies), so the count is here
          // with no extra query.
          bankCapacity(row.bank_expansions as number | undefined),
          bankLookup,
        )
      ) {
        uncollected.push(drop);
        pickupBlocked = true;
        continue;
      }
      const { data: collectedId, error: collectError } = await admin.rpc(
        "collect_pending_drop",
        {
          p_user_id: userId,
          p_drop_id: drop.id,
        },
      );
      if (collectedId) {
        // collect_pending_drop mints the unit under the drop's own id, at
        // the level the drop came at.
        collectedUnits.push({
          id: drop.id,
          itemId: collectedId as string,
          upgradeLevel: drop.upgradeLevel ?? 0,
          equippedSlot: null,
        });
        // Keep the running tally in step so the next iteration sees this one —
        // otherwise a full bank would still let the whole queue through.
        running[drop.itemId] = (running[drop.itemId] ?? 0) + 1;
        notifications.push({
          type: "item_granted",
          // The worn spirit's own name: "Greedy Spirit", "Herman".
          title: getItem(wornSpirit)?.name ?? "Spirit",
          // Display name from the shared catalog — collectedId is the raw
          // item id (e.g. "cd"), not something to show a player.
          message: `Picked up "${upgradedName(
            getItem(collectedId as string)?.name ?? (collectedId as string),
            drop.upgradeLevel,
          )}"`,
          itemId: collectedId as string,
          quantity: 1,
          // Activity log only — the whole point of the pet is picking things
          // up quietly, so no native notification per item.
          logOnly: true,
        });
      } else if (collectError) {
        uncollected.push(drop);
      }
      // No id and no error: the drop was already gone — collected on Home or
      // in the cave while this sync ran. Leave it out, or the client keeps
      // drawing it on the ground until the next sync.
    }
    pendingDrops = uncollected;
  }

  // Track which song-hunt announcements this user has already seen.
  const notifiedHunts = (row.notified_hunts ?? []) as string[];

  // 6. Match live now_playing against secret tracks / song hunts.
  // Skip Spotify catch-up sync — it has no real-time now_playing.
  let huntWon = false;
  if (source !== "spotify" && nowPlaying) {
    const found = await checkSecretTrackEvents(
      admin,
      userId,
      row.account_id as string,
      nowPlaying.title,
      nowPlaying.artist,
      notifiedHunts,
    );
    notifications.push(...found.notifications);
    huntWon = found.huntWon;
    // A reward grant minted units under fresh ids we never saw.
    if (found.notifications.some((n) => n.itemId)) unitsStale = true;
  }

  // 6b. First-finder notifications for song hunts
  {
    // Came from sync_context; same filter, no query here.
    const activeHunts = ctx.active_hunts ?? [];
    for (const hunt of activeHunts) {
      if (notifiedHunts.includes(hunt.id)) continue;

      // Check if this account already claimed this hunt (it got the
      // item_granted notif instead, on whichever herzie found it; a claim is
      // once per account, 00193)
      const { data: ownClaim } = await admin
        .from("event_claims")
        .select("id")
        .eq("event_id", hunt.id)
        .eq("account_id", row.account_id as string)
        .maybeSingle();

      if (ownClaim) continue;

      // Check if anyone has found it
      const { data: firstClaim } = await admin
        .from("event_claims")
        .select("user_id")
        .eq("event_id", hunt.id)
        .order("claimed_at", { ascending: true })
        .limit(1)
        .maybeSingle();

      if (!firstClaim) continue;

      // Get the finder's name
      const { data: finderHerzie } = await admin
        .from("herzies")
        .select("name")
        .eq("user_id", firstClaim.user_id as string)
        .single();

      const finderName = (finderHerzie?.name as string) ?? "Someone";
      notifications.push({
        type: "info",
        title: hunt.title as string,
        message: `${finderName} found Orphiez's song! Find it yourself to claim your reward.`,
      });
      notifiedHunts.push(hunt.id);
    }
  }

  // 7. Update the herzie in DB
  // Spotify catch-up: don't overwrite now_playing (it may be stale)
  const npPayload =
    source !== "spotify" && nowPlaying
      ? {
          title: nowPlaying.title,
          artist: nowPlaying.artist,
          albumArtUrl: nowPlaying.albumArtUrl,
        }
      : null;
  const updateData: Record<string, unknown> = {
    ...herzieToRow(herzie, npPayload),
    notified_hunts: notifiedHunts,
  };
  // Folded in from step 5's former standalone UPDATE. Test mode deliberately
  // skips the bookkeeping so toggling it off resumes the normal cadence.
  //
  // Advances by the rolls this sync actually took, not all the way to
  // totalDropRollsEligible. That fast-forward silently burned every roll this
  // sync couldn't pay — the ones above MAX_DROP_ROLLS_PER_SYNC, and the whole
  // tick whenever the items query failed or the droppable pool came back empty.
  // A roll that was taken but landed nowhere (full ground) still counts as
  // paid: blocked drops are forfeited rather than owed.
  if (!dropTestMode && rollsConsumed > 0) {
    updateData.drop_rolls_done = dropRollsDone + rollsConsumed;
  }
  if (crystalDropRollsDone !== null) {
    updateData.drop_rolls_done = crystalDropRollsDone;
  }
  // The billing clock BILL_COOLDOWN_MS and the wall-clock cap measure from.
  // Deliberately *not* part of herzieToRow: last_synced_at in there is a
  // liveness heartbeat every sync must move (the Spotify cron reads it to skip
  // users the desktop app is already covering), whereas this may only move when
  // minutes were really credited — otherwise the cooldown never elapses at the
  // desktop's 5s cadence and nothing is ever billed.
  if (billedMinutes > 0) {
    updateData.last_billed_at = now.toISOString();
  }
  if (source === "spotify") {
    // Don't overwrite now_playing for spotify catch-up
    delete updateData.now_playing;
  }
  // Return the post-update row so the response can carry authoritative
  // inventory/equipped. Every inventory mutation in this sync (Spirit Orb
  // auto-collect, event reward grants) has already committed by this point, and
  // `updateData` never touches inventory_v2/equipped — so this reflects them,
  // and piggybacking on the update costs no extra round trip.
  //
  // Only while it's still the herzie being played: a sync that was under way
  // when its account switched away must not write over a benched herzie
  // (which earns nothing and plays nothing, 00192).
  const { data: syncedRow } = await admin
    .from("herzies")
    .update(updateData)
    .eq("user_id", userId)
    .eq("active", true)
    .select("inventory_v2, equipped, item_upgrades, bank_expansions, emotes")
    .single();

  // 7b. Titles. Granted here only when this sync crossed a goal on what it
  // moves (listening, level, streak, genres) or won a song hunt: anything
  // else is granted where it happens, or when the Titles tab opens. Then
  // the ones not handed over yet are taken, in the same call, for the app's
  // toast: at most once, whatever granted them. Asked only when there's
  // something to do (sync is hot). A failure never fails the sync: they're
  // still waiting next time.
  let newTitles: TitleId[] = [];
  const crossed = titleGoalReached(
    titleMetricsBefore,
    syncTitleMetrics(herzie),
  );
  if (crossed || huntWon || (ctx.new_titles?.length ?? 0) > 0) {
    const { data: taken, error: titlesError } = await admin.rpc(
      "take_new_titles",
      { p_user: userId, p_refresh: crossed || huntWon },
    );
    if (!titlesError && Array.isArray(taken)) {
      newTitles = inCatalogOrder(taken);
    }
  }
  // The activity feed's line; the app's toast comes from newTitles.
  if (newTitles.length > 2) {
    notifications.push({
      type: "info",
      title: "Titles earned",
      message: `You earned ${newTitles.length} titles`,
      logOnly: true,
    });
  } else {
    for (const id of newTitles) {
      notifications.push({
        type: "info",
        title: "Title earned",
        message: `You earned the title "${getTitle(id)?.name ?? id}"`,
        logOnly: true,
      });
    }
  }

  // 8. Pending trade request — resolved with the initiator's name in
  // sync_context, which was previously two queries here.
  const pendingTradeRequest = ctx.pending_trade ?? undefined;

  // 9. Pending friend requests — also resolved in sync_context (two queries
  // before: the requests, then the other parties' names). loadFriendRequests
  // is still exported and used by callers outside this sync path.
  const incomingFriendRequests: FriendRequestSummary[] = [];
  const outgoingFriendRequests: FriendRequestSummary[] = [];
  for (const fr of ctx.friend_requests ?? []) {
    const summary: FriendRequestSummary = {
      requestId: fr.requestId,
      friendCode: fr.friendCode,
      name: fr.name,
      createdAt: fr.createdAt,
    };
    if (fr.incoming) incomingFriendRequests.push(summary);
    else outgoingFriendRequests.push(summary);
  }

  const pendingFriendRequest: PendingFriendRequest | undefined =
    incomingFriendRequests[0]
      ? {
          requestId: incomingFriendRequests[0].requestId,
          fromName: incomingFriendRequests[0].name,
          fromFriendCode: incomingFriendRequests[0].friendCode,
        }
      : undefined;

  // 9b. The band. Word that it's gone (kicked, disbanded, a charter that
  // ran out) is handed over once: it's taken in the sync that carries it.
  // A failure never fails the sync: the word is still waiting next time.
  const band = bandSyncFromRow(ctx.band);
  if (band?.gone) {
    await admin.rpc("band_take_gone", { p_user: userId });
  }

  let units: ItemUnit[] | undefined;
  if (unitsStale || !ctxUnits) {
    const { data: fresh, error: unitsError } = await admin.rpc(
      "item_units_json",
      { p_user_id: userId },
    );
    // A failed read (or a database that predates copies) leaves them out
    // rather than sending an empty list a client would take as "owns nothing".
    units =
      !unitsError && Array.isArray(fresh) ? normalizeUnits(fresh) : undefined;
  } else {
    units = [...ctxUnits, ...collectedUnits];
  }

  // Class skills: one primary-key read, and only once a class is chosen
  // (choose_class is what creates the rows). Left out on a failed read.
  let skills: HerzieSkill[] | undefined;
  if (herzie.class) {
    const { data: skillRows, error: skillsError } = await admin
      .from("herzie_skills")
      .select("skill_id, level, xp")
      .eq("user_id", userId);
    if (!skillsError && Array.isArray(skillRows)) {
      skills = skillRows.map((r) => ({
        skillId: r.skill_id as SkillId,
        level: r.level as number,
        xp: Number(r.xp),
      }));
    }
  }

  return {
    herzie,
    skills,
    notifications,
    multipliers: allMultipliers,
    pendingTradeRequest,
    pendingFriendRequest,
    incomingFriendRequests,
    outgoingFriendRequests,
    pendingDrops,
    pickupBlocked,
    units,
    // Carried on the regular sync cadence so clients don't have to re-fetch
    // /inventory after every mutation. Falls back to the pre-update row if the
    // returning select came back empty.
    inventory: (syncedRow?.inventory_v2 ?? row.inventory_v2 ?? {}) as Record<
      string,
      number
    >,
    // Raw, not normalized — same convention as /api/inventory. The desktop
    // client normalizes at its own boundary (see useOptimisticEquipped).
    equipped: (syncedRow?.equipped ?? row.equipped ?? {}) as Record<
      string,
      unknown
    >,
    itemUpgrades: (syncedRow?.item_upgrades ??
      row.item_upgrades ??
      {}) as Record<string, number>,
    // How many Inventory Expansions the player owns (see bankCapacity). Bought
    // out-of-band by the Stripe webhook, so it rides the regular sync cadence
    // rather than the purchase response — the grid grows within one poll.
    bankExpansions: (syncedRow?.bank_expansions ??
      row.bank_expansions ??
      0) as number,
    // Bought through the Stripe webhook too, and this is how the app learns
    // about them at launch (it no longer fetches /inventory then).
    emotes: (syncedRow?.emotes ?? row.emotes ?? []) as string[],
    crystal: crystalStateFromRow(crystalRow, crystalOn),
    newTitles,
    loadouts: ctx.loadouts ?? undefined,
    band,
  };
}

/**
 * Load all pending friend requests for a user, resolving the other party's
 * name and friend code for display. Incoming requests are ordered newest-first
 * so the first entry can drive the prompt overlay / notification.
 */
export async function loadFriendRequests(
  admin: SupabaseClient,
  userId: string,
): Promise<{
  incomingFriendRequests: FriendRequestSummary[];
  outgoingFriendRequests: FriendRequestSummary[];
}> {
  const { data: rows } = await admin
    .from("friend_requests")
    .select("id, from_user_id, to_user_id, created_at")
    .or(`from_user_id.eq.${userId},to_user_id.eq.${userId}`)
    .eq("status", "pending")
    .order("created_at", { ascending: false });

  if (!rows || rows.length === 0) {
    return { incomingFriendRequests: [], outgoingFriendRequests: [] };
  }

  const otherIds = Array.from(
    new Set(
      rows.map((r) =>
        r.from_user_id === userId ? r.to_user_id : r.from_user_id,
      ),
    ),
  );

  const { data: profiles } = await admin
    .from("herzies")
    .select("user_id, name, friend_code")
    .in("user_id", otherIds);

  const byUser = new Map(
    (profiles ?? []).map((p) => [
      p.user_id as string,
      { name: p.name as string, friendCode: p.friend_code as string },
    ]),
  );

  const incomingFriendRequests: FriendRequestSummary[] = [];
  const outgoingFriendRequests: FriendRequestSummary[] = [];

  for (const row of rows) {
    const incoming = row.to_user_id === userId;
    const otherId = incoming ? row.from_user_id : row.to_user_id;
    const profile = byUser.get(otherId as string);
    if (!profile) continue;
    const summary: FriendRequestSummary = {
      requestId: row.id as string,
      friendCode: profile.friendCode,
      name: profile.name,
      createdAt: row.created_at as string,
    };
    if (incoming) incomingFriendRequests.push(summary);
    else outgoingFriendRequests.push(summary);
  }

  return { incomingFriendRequests, outgoingFriendRequests };
}

/**
 * Check if the currently playing track matches any active secret track events.
 * If it does and the user hasn't claimed it yet, grant the reward.
 * `huntWon`: a song hunt was claimed, which can earn a title.
 */
async function checkSecretTrackEvents(
  admin: SupabaseClient,
  userId: string,
  accountId: string,
  title: string,
  artist: string,
  notifiedHunts: string[],
): Promise<{ notifications: EventNotification[]; huntWon: boolean }> {
  const notifications: EventNotification[] = [];
  let huntWon = false;
  const now = new Date().toISOString();

  // Fetch active secret track events
  const { data: events } = await admin
    .from("events")
    .select("*")
    .in("type", ["secret_track", "song_hunt"])
    .eq("active", true)
    .lte("starts_at", now)
    .gte("ends_at", now);

  if (!events || events.length === 0) return { notifications, huntWon };

  for (const event of events) {
    const config = event.config as SecretTrackConfig;
    if (!matchesSecretTrack(title, artist, config)) continue;

    // Check total claims against maxClaims
    const { count: totalClaims } = await admin
      .from("event_claims")
      .select("*", { count: "exact", head: true })
      .eq("event_id", event.id);

    const maxClaims = (config.maxClaims as number | undefined) ?? Infinity;
    if ((totalClaims ?? 0) >= maxClaims) continue;

    // Check if this account already claimed (once per account, 00193)
    const { data: existingClaim } = await admin
      .from("event_claims")
      .select("id")
      .eq("event_id", event.id)
      .eq("account_id", accountId)
      .single();

    if (existingClaim) continue;

    // Grant the reward!
    const { error: claimError } = await admin
      .from("event_claims")
      .insert({ event_id: event.id, user_id: userId });

    if (claimError) continue; // race condition — someone else claimed first

    // Add item to inventory_v2 atomically
    await admin.rpc("grant_inventory_item", {
      p_user_id: userId,
      p_item_id: config.rewardItemId,
      p_quantity: 1,
    });

    // Resolve human-readable item name (falls back to the id if missing).
    const { data: itemRow } = await admin
      .from("items")
      .select("name")
      .eq("id", config.rewardItemId)
      .maybeSingle();
    // The shared catalog is what every client displays, so prefer it; the
    // items row only covers an id the catalog doesn't know yet.
    const itemName =
      getItem(config.rewardItemId)?.name ??
      (itemRow?.name as string | undefined) ??
      config.rewardItemId;

    const eventTitle = (event.title as string | null) ?? "Song Hunt";
    const isSongHunt = event.type === "song_hunt";
    const isFirstFinder = (totalClaims ?? 0) === 0;

    const winMessage = isSongHunt
      ? isFirstFinder
        ? `You won! You found Orphiez's song first: "${config.trackTitle}".`
        : `You found Orphiez's song: "${config.trackTitle}".`
      : `You discovered the secret track "${config.trackTitle}"! You earned a collectible!`;

    // Native + log: the win / discovery line.
    notifications.push({
      type: "item_granted",
      title: eventTitle,
      message: winMessage,
      itemId: config.rewardItemId,
      quantity: 1,
    });

    // Log-only: the reward line. Desktop skips the native popup for this.
    notifications.push({
      type: "item_granted",
      title: eventTitle,
      message: `You received "${itemName}"`,
      itemId: config.rewardItemId,
      quantity: 1,
      logOnly: true,
    });

    if (isSongHunt) {
      huntWon = true;
      // One-time bonus: the first time a user wins any song hunt, grant the
      // Good Eye Sniper (cosmetic, tracks their song-hunt win count via a
      // live query — never re-granted, so duplicate copies never pile up).
      // Counted from the copies, not inventory_v2: that leaves out a copy
      // put away in the other loadout, which is still owned.
      const { count: sniperCopies } = await admin
        .from("item_units")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("item_id", "good-eye-sniper");
      const alreadyOwnedSniper = (sniperCopies ?? 0) > 0;
      if (!alreadyOwnedSniper) {
        await admin.rpc("grant_inventory_item", {
          p_user_id: userId,
          p_item_id: "good-eye-sniper",
          p_quantity: 1,
        });
      }
    }

    if (isSongHunt && !notifiedHunts.includes(event.id as string)) {
      notifiedHunts.push(event.id as string);
    }
  }

  return { notifications, huntWon };
}

// ---------------------------------------------------------------------------
// The Crystal (00140): attune and upgrade.
// ---------------------------------------------------------------------------

export type AttuneCrystalResult =
  | {
      ok: true;
      xp: number;
      levelBefore: number;
      levelAfter: number;
      /** Set when the payout crosses a stage threshold. */
      newStage?: Stage;
      /** In the order they were rolled. */
      items: CrystalPayoutItem[];
      /** Drops still waiting in the Crystal: the ground was full (or the
       * per-attune cap was hit). */
      dropsLeft: number;
      /** Too much already lying on the ground for everything to come out. */
      groundFull: boolean;
      crystal: CrystalState;
      /** Everything now on the ground, the new finds included: the client
       * hands it straight to the black holes rather than wait for a sync. */
      pendingDrops: PendingDrop[];
    }
  | {
      ok: false;
      reason: "stale" | "not-found";
      crystal?: CrystalState;
    };

/**
 * Pay the Crystal out: roll its stored drops, then grant items and hand the
 * XP to pending_xp in one locked transaction (crystal_attune).
 *
 * XP deliberately isn't applied here. Sync writes the herzies row whole from
 * what it read, so writing xp from this path would race it; pending_xp is
 * the handoff the Tower and quests already use, and the next sync (seconds
 * away) applies it and sends the usual Level Up notices. The level numbers in
 * the result are what that will come to, for the payout animation.
 *
 * Rolls happen before the animation, on the server: what the player watches
 * being revealed is exactly what they got.
 */
export async function attuneCrystal(
  admin: SupabaseClient,
  userId: string,
  expectedAttunes: number,
  options: { crystalEnabled?: boolean } = {},
): Promise<AttuneCrystalResult> {
  const enabled = options.crystalEnabled ?? true;
  const [
    { data: row },
    { data: unitsRaw },
    { data: itemRows },
    { count: onGround },
  ] = await Promise.all([
    admin.from("herzies").select("*").eq("user_id", userId).maybeSingle(),
    admin.rpc("item_units_json", { p_user_id: userId }),
    admin.from("items").select("id, name, rarity"),
    // The Crystal's finds land on the ground listening fills, not the
    // Wilds' (00159).
    admin
      .from("pending_drops")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("wilds", false),
  ]);
  if (!row) return { ok: false, reason: "not-found" };
  if (Number(row.crystal_attunes ?? 0) !== expectedAttunes) {
    return {
      ok: false,
      reason: "stale",
      crystal: crystalStateFromRow(row, enabled),
    };
  }

  const herzie = rowToHerzie(row);
  const units = Array.isArray(unitsRaw) ? normalizeUnits(unitsRaw) : null;
  // The luck worn while the drops were listened for (charge_crystal keeps
  // its average). Only drops charged before that was kept fall back to the
  // luck worn now.
  const wornNow = withStatPoints(
    units
      ? getHerzieStatsFromUnits(units)
      : getHerzieStats(
          normalizeEquipped(row.equipped),
          (row.item_upgrades ?? {}) as Record<string, number>,
        ),
    herzie.statPoints,
    herzie.level,
  ).luck;
  const luck =
    row.crystal_luck == null ? wornNow : Number(row.crystal_luck) || 0;

  // Roll in order and stop at the first roll whose items wouldn't fit on
  // the ground (CRYSTAL_GROUND_CAP), so what doesn't fit stays in the
  // Crystal as whole rolls rather than vanishing. The bag isn't asked: the
  // finds land round the player, and picking one up is what checks for room.
  const all = (itemRows ?? []) as {
    id: string;
    name: string;
    rarity: string;
  }[];
  const byId = new Map(all.map((r) => [r.id, r]));
  const nonDroppable = new Set<string>(NON_DROPPABLE_ITEM_IDS);
  const droppable = filterDroppablePool(
    all.filter((r) => !nonDroppable.has(r.id)),
  );
  const groundRoom = Math.max(0, CRYSTAL_GROUND_CAP - (onGround ?? 0));
  const rollsAvailable = Math.min(
    crystalDropsWaiting(Number(row.crystal_drop_minutes ?? 0)),
    MAX_CRYSTAL_ROLLS_PER_ATTUNE,
  );
  const now = new Date();
  const picked: string[] = [];
  // The level each of `picked` comes at, in step with it.
  const levels: number[] = [];
  let rollsUsed = 0;
  let groundFull = false;
  if (row.tutorial === true) {
    // The tutorial's attune (00178) puts down its starter finds instead of
    // rolling; what's been charged meanwhile waits for the next attune.
    picked.push(...tutorialFinds(droppable));
    levels.push(...picked.map(() => 0));
  } else if (droppable.length > 0) {
    for (let i = 0; i < rollsAvailable; i++) {
      const ids: string[] = [];
      // Held to the level now, not while listening: a level only grows, so
      // keeping drops in the Crystal for longer only waits for them.
      const main = pickWeightedDrop(droppable, { luck, level: herzie.level });
      if (main) ids.push(main.id);
      ids.push(...rollSeasonalBonusDrops(now));
      if (picked.length + ids.length > groundRoom) {
        groundFull = true;
        break;
      }
      picked.push(...ids);
      levels.push(...ids.map((id) => rollDropUpgradeLevel(id)));
      rollsUsed++;
    }
  }

  const { data: paid, error } = await admin.rpc("crystal_attune", {
    p_user: userId,
    p_expected_attunes: expectedAttunes,
    p_rolls: rollsUsed,
    p_items: picked,
    p_upgrade_levels: levels,
  });
  if (error) throw new Error(`crystal_attune failed: ${error.message}`);
  const res = paid as {
    ok: boolean;
    xp?: number;
    herzie: Record<string, unknown>;
    pendingDrops?: PendingDrop[];
  };
  if (!res.ok) {
    return {
      ok: false,
      reason: "stale",
      crystal: crystalStateFromRow(res.herzie, enabled),
    };
  }

  const xp = Number(res.xp ?? 0);
  // What the next sync's pending_xp step will come to (it also holds any
  // Tower/quest XP already waiting, which lands at the same moment).
  const preview = rowToHerzie(row);
  const levelBefore = preview.level;
  const events = applyXp(
    preview,
    xp + Math.max(0, Number(row.pending_xp ?? 0)),
  );
  const crystal = crystalStateFromRow(res.herzie, enabled);
  return {
    ok: true,
    xp,
    levelBefore,
    levelAfter: preview.level,
    newStage: events.evolved ? events.newStage : undefined,
    items: picked.map((id, i) => ({
      itemId: id,
      name: getItem(id)?.name ?? byId.get(id)?.name ?? id,
      rarity: getItem(id)?.rarity ?? byId.get(id)?.rarity ?? "common",
      ...(levels[i] > 0 ? { upgradeLevel: levels[i] } : {}),
    })),
    dropsLeft: crystal.dropsWaiting,
    groundFull,
    crystal,
    pendingDrops: res.pendingDrops ?? [],
  };
}

export type UpgradeCrystalResult =
  | { ok: true; cost: number; crystal: CrystalState }
  | {
      ok: false;
      reason: "max-tier" | "not-enough-shards";
      crystal: CrystalState;
    };

/** Spend shards to grow the Crystal a tier (upgrade_crystal, 00140). */
export async function upgradeCrystal(
  admin: SupabaseClient,
  userId: string,
  options: { crystalEnabled?: boolean } = {},
): Promise<UpgradeCrystalResult> {
  const enabled = options.crystalEnabled ?? true;
  const { data, error } = await admin.rpc("upgrade_crystal", {
    p_user: userId,
  });
  if (error) throw new Error(`upgrade_crystal failed: ${error.message}`);
  const res = data as {
    ok: boolean;
    reason?: "max-tier" | "not-enough-shards";
    cost?: number;
    herzie: Record<string, unknown>;
  };
  const crystal = crystalStateFromRow(res.herzie, enabled);
  return res.ok
    ? { ok: true, cost: Number(res.cost), crystal }
    : { ok: false, reason: res.reason ?? "max-tier", crystal };
}

/**
 * A step of the tutorial (00178), asked for by the app: `charge` fills a
 * tutorial herzie's resonance at once, with TUTORIAL_XP waiting in it;
 * `skip` leaves the tutorial; `restart` puts the herzie back at its start
 * with an empty resonance (whoever calls this decides who may). Each
 * answers with the Crystal as it is now; null without a herzie.
 */
export async function tutorialStep(
  admin: SupabaseClient,
  userId: string,
  action: TutorialAction,
  options: { crystalEnabled?: boolean } = {},
): Promise<{ crystal: CrystalState } | null> {
  const enabled = options.crystalEnabled ?? true;
  let row: Record<string, unknown> | null;
  if (action === "charge") {
    const { data, error } = await admin.rpc("tutorial_charge", {
      p_user: userId,
      p_xp: TUTORIAL_XP,
    });
    if (error) {
      if (error.message.includes("herzie not found")) return null;
      throw new Error(`tutorial_charge failed: ${error.message}`);
    }
    row = data as Record<string, unknown>;
  } else {
    // herzieToRow doesn't know these columns, so a sync writing the row as
    // it read it can't put them back.
    const { data, error } = await admin
      .from("herzies")
      .update(
        action === "skip"
          ? { tutorial: false }
          : { tutorial: true, crystal_fill: 0 },
      )
      .eq("user_id", userId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(`tutorial ${action} failed: ${error.message}`);
    row = data;
  }
  return row ? { crystal: crystalStateFromRow(row, enabled) } : null;
}

/** Whether the Crystal flag is on (game_flags, 00140). Off on a database
 * that predates it. */
export async function crystalEnabled(admin: SupabaseClient): Promise<boolean> {
  const { data } = await admin
    .from("game_flags")
    .select("enabled")
    .eq("id", "crystal")
    .maybeSingle();
  return data?.enabled === true;
}
