import {
  getHerzieStats,
  isModifierEquipped,
  normalizeEquipped,
  type ProfileBand,
  withStatPoints,
} from "@herzies/shared";
import { NextResponse } from "next/server";
import { authenticateRequest, isAuthError } from "@/lib/auth";
import { loadBandsOf } from "@/lib/band";
import { createAdminClient } from "@/lib/supabase-admin";

/**
 * Look up herzies by friend code(s). Requires authentication.
 *
 * A herzie's listening data (now playing, last played, top artists) is
 * private: it is only included in the response when the authenticated caller
 * is looking up their own profile, or is friends with that herzie and the
 * herzie shares what they listen to (`share_listening`). Friends of a herzie
 * that doesn't still learn whether it's listening right now (`isListening`),
 * just not to what. Everyone else only gets the public game stats (name,
 * level, stage, appearance, rank, band, …).
 *
 * GET /api/lookup?code=HERZ-XXXX          — single lookup
 * GET /api/lookup?codes=HERZ-XXXX,HERZ-YYYY — batch lookup
 */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request);
  if (isAuthError(auth)) return auth;

  const { searchParams } = new URL(request.url);
  const singleCode = searchParams.get("code");
  const batchCodes = searchParams.get("codes");

  if (!singleCode && !batchCodes) {
    return NextResponse.json(
      { error: "code or codes query param is required" },
      { status: 400 },
    );
  }

  const admin = createAdminClient();

  const { data: me } = await admin
    .from("herzies")
    .select("friend_code, friend_codes")
    .eq("user_id", auth.userId)
    .single();

  const friendCodes = new Set<string>(me?.friend_codes ?? []);
  const access = (row: HerzieRow): ListeningAccess =>
    row.friend_code === me?.friend_code
      ? "full"
      : friendCodes.has(row.friend_code)
        ? row.share_listening === false
          ? "presence"
          : "full"
        : "none";

  if (singleCode) {
    const { data, error } = await admin
      .from("herzies")
      .select(
        "user_id, name, friend_code, stage, level, currency, appearance, equipped, item_upgrades, now_playing, last_synced_at, share_listening, stat_stamina, stat_sonic, stat_euphony, stat_timing, title",
      )
      .eq("friend_code", singleCode.toUpperCase().trim())
      .is("deleted_at", null)
      .single();

    if (error || !data) {
      return NextResponse.json({ herzie: null });
    }

    const listeningAccess = access(data);
    const equipped = normalizeEquipped(data.equipped);
    const wantsSongHuntWins = hasGoodEyeSniperEquipped(equipped);

    const [details, songHuntWins] = await Promise.all([
      fetchBatchDetails(
        admin,
        [data.user_id],
        listeningAccess === "full" ? [data.user_id] : [],
      ),
      wantsSongHuntWins
        ? getSongHuntWins(admin, data.user_id)
        : Promise.resolve(undefined),
    ]);
    const rank = details.ranks.get(data.user_id);

    return NextResponse.json({
      herzie: formatProfile(
        data,
        listeningAccess,
        details.topArtists.get(data.user_id) ?? [],
        details.lastPlayed.get(data.user_id) ?? null,
        rank?.globalRank,
        rank?.globalTotal,
        songHuntWins,
        details.bands.get(data.user_id),
      ),
    });
  }

  const codes = (batchCodes ?? "")
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 50);

  if (codes.length === 0) {
    return NextResponse.json({ herzies: [] });
  }

  const { data, error } = await admin
    .from("herzies")
    .select(
      "user_id, name, friend_code, stage, level, currency, appearance, equipped, item_upgrades, now_playing, last_synced_at, share_listening, stat_stamina, stat_sonic, stat_euphony, stat_timing, title",
    )
    .in("friend_code", codes)
    .is("deleted_at", null);

  if (error || !data) {
    return NextResponse.json({ herzies: [] });
  }

  const details = await fetchBatchDetails(
    admin,
    data.map((row) => row.user_id),
    data.filter((row) => access(row) === "full").map((row) => row.user_id),
  );

  // Still per row, but only for herzies wearing the Good Eye Sniper, which is
  // rare enough not to be worth its own batch RPC.
  const songHuntWinsByUser = new Map<string, number | undefined>();
  await Promise.all(
    data
      .filter((row) =>
        hasGoodEyeSniperEquipped(normalizeEquipped(row.equipped)),
      )
      .map(async (row) => {
        songHuntWinsByUser.set(
          row.user_id,
          await getSongHuntWins(admin, row.user_id),
        );
      }),
  );

  const herzies = data.map((row) => {
    const rank = details.ranks.get(row.user_id);
    return formatProfile(
      row,
      access(row),
      details.topArtists.get(row.user_id) ?? [],
      details.lastPlayed.get(row.user_id) ?? null,
      rank?.globalRank,
      rank?.globalTotal,
      songHuntWinsByUser.get(row.user_id),
      details.bands.get(row.user_id),
    );
  });

  return NextResponse.json({ herzies });
}

type HerzieRow = {
  user_id: string;
  name: string;
  friend_code: string;
  stage: number;
  level: number;
  currency: number | null;
  appearance: unknown;
  equipped: unknown;
  /** Level of the worn copy of each item — see getHerzieStats. */
  item_upgrades: Record<string, number> | null;
  now_playing: {
    title?: string;
    artist?: string;
    albumArtUrl?: string;
  } | null;
  last_synced_at: string | null;
  share_listening: boolean;
  stat_stamina: number;
  stat_sonic: number;
  stat_euphony: number;
  stat_timing: number;
  /** The title worn (00152), shown under the name. */
  title?: string | null;
};

/**
 * How much of a herzie's listening the caller may see: everything (their own
 * herzie, or a friend who shares it), only whether they're listening right
 * now (a friend who doesn't share), or nothing (not a friend).
 */
type ListeningAccess = "full" | "presence" | "none";

/**
 * How long after a herzie's last sync its now playing still counts. The app
 * syncs at least once a minute while open (every 60s when hidden), so a
 * row older than this is left over from an app that went away mid-song
 * (the computer slept, the app was quit or killed) and never sent the
 * stop.
 */
const NOW_PLAYING_FRESH_MS = 3 * 60_000;

function formatNowPlaying(
  np: { title?: string; artist?: string; albumArtUrl?: string } | null,
  lastSyncedAt: string | null,
): { title: string; artist: string; albumArtUrl?: string } | null {
  if (!np?.title || !np?.artist) return null;
  const synced = lastSyncedAt ? Date.parse(lastSyncedAt) : Number.NaN;
  if (!(Date.now() - synced < NOW_PLAYING_FRESH_MS)) return null;
  return { title: np.title, artist: np.artist, albumArtUrl: np.albumArtUrl };
}

function formatProfile(
  row: HerzieRow,
  listeningAccess: ListeningAccess,
  topArtists: { name: string; plays: number }[],
  lastPlayed: {
    title: string;
    artist: string;
    listenedAt: string;
    albumArtUrl?: string;
  } | null,
  globalRank?: number,
  globalTotal?: number,
  songHuntWins?: number,
  band?: ProfileBand,
) {
  const canSeeListening = listeningAccess === "full";
  const nowPlaying = formatNowPlaying(row.now_playing, row.last_synced_at);
  return {
    name: row.name,
    friendCode: row.friend_code,
    globalRank,
    globalTotal,
    stage: row.stage,
    level: row.level,
    currency: row.currency,
    appearance: row.appearance,
    topArtists: canSeeListening ? topArtists : [],
    equipped: normalizeEquipped(row.equipped),
    // Game stats, not listening data, so unlike the fields around it this is
    // sent to everyone. Computed here rather than by the client because the
    // dice-upgrade levels and stat points that feed it are not part of the
    // profile.
    stats: withStatPoints(
      getHerzieStats(normalizeEquipped(row.equipped), row.item_upgrades),
      {
        stamina: row.stat_stamina,
        sonicPower: row.stat_sonic,
        euphony: row.stat_euphony,
        timing: row.stat_timing,
      },
      row.level,
    ),
    nowPlaying: canSeeListening ? nowPlaying : null,
    lastPlayed: canSeeListening ? lastPlayed : null,
    // Only for friends who keep their listening private: the rest either see
    // nowPlaying itself or aren't owed presence at all.
    ...(listeningAccess === "presence" && {
      listeningHidden: true,
      isListening: nowPlaying !== null,
    }),
    songHuntWins,
    // Worn for all to see, like the name it sits under.
    title: row.title ?? null,
    // Its founded band, if it's in one: game data like the rest, so for
    // everyone, friend or not.
    band,
  };
}

/** Whether the Good Eye Sniper is equipped in the modifier slot. */
function hasGoodEyeSniperEquipped(
  equipped: ReturnType<typeof normalizeEquipped>,
): boolean {
  return isModifierEquipped(equipped, "good-eye-sniper");
}

async function getSongHuntWins(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
): Promise<number | undefined> {
  const { data, error } = await admin.rpc("count_song_hunt_wins", {
    p_user_id: userId,
  });
  return error ? undefined : (data as number);
}

type TopArtist = { name: string; plays: number };
type LastPlayed = {
  title: string;
  artist: string;
  listenedAt: string;
  albumArtUrl?: string;
};
type Rank = { globalRank?: number; globalTotal?: number };

/**
 * Per-request listening and ranking data for a batch of herzies.
 *
 * Everything here used to be fetched per row, which made a full friend list
 * 4xN queries — and the top-artists half paged each user's entire listen_log
 * 1000 rows at a time to tally artists in JS. These three RPCs aggregate in
 * Postgres and take the whole batch at once (see 00056_lookup_batch_rpcs.sql),
 * so the cost is three round trips regardless of how many friends are looked
 * up, and no listening history crosses the wire. Their bands (bands_of,
 * 00196) are a fourth, likewise one for the whole batch.
 *
 * `listeningUserIds` must contain only users whose listening data the caller
 * is allowed to see — the RPCs are service-role and do not re-check.
 */
async function fetchBatchDetails(
  admin: ReturnType<typeof createAdminClient>,
  allUserIds: string[],
  listeningUserIds: string[],
) {
  const wantsListening = listeningUserIds.length > 0;

  const [topArtistRows, lastPlayedRows, rankRows, bands] = await Promise.all([
    wantsListening
      ? admin.rpc("top_artists_for_users", {
          p_user_ids: listeningUserIds,
          p_limit: 3,
        })
      : Promise.resolve({ data: [] }),
    wantsListening
      ? admin.rpc("last_played_for_users", { p_user_ids: listeningUserIds })
      : Promise.resolve({ data: [] }),
    admin.rpc("herzie_ranks", { p_user_ids: allUserIds }),
    loadBandsOf(admin, allUserIds),
  ]);

  const topArtists = new Map<string, TopArtist[]>();
  // Already ordered by rank within each user by the RPC's row_number().
  for (const row of (topArtistRows.data ?? []) as {
    user_id: string;
    artist_name: string;
    plays: number;
  }[]) {
    const list = topArtists.get(row.user_id) ?? [];
    list.push({ name: row.artist_name, plays: row.plays });
    topArtists.set(row.user_id, list);
  }

  const lastPlayed = new Map<string, LastPlayed>();
  for (const row of (lastPlayedRows.data ?? []) as {
    user_id: string;
    track_name: string;
    artist_name: string;
    listened_at: string;
    album_art_url: string | null;
  }[]) {
    lastPlayed.set(row.user_id, {
      title: row.track_name,
      artist: row.artist_name,
      listenedAt: row.listened_at,
      albumArtUrl: row.album_art_url ?? undefined,
    });
  }

  const ranks = new Map<string, Rank>();
  for (const row of (rankRows.data ?? []) as {
    user_id: string;
    global_rank: number;
    global_total: number;
  }[]) {
    ranks.set(row.user_id, {
      globalRank: row.global_rank,
      globalTotal: row.global_total,
    });
  }

  return { topArtists, lastPlayed, ranks, bands };
}
