/**
 * Integration tests for the Boss Fight event (00073, 00074).
 *
 * These run against real Postgres because the thing under test IS the
 * concurrency behaviour of the SQL — a mocked client cannot fail the way a
 * lost update fails. The overkill test in particular passes trivially if run
 * serially, so it drives parallel connections on purpose.
 *
 * Requires: `npx supabase start`
 */
import {
  BOSS_BONUS_DROPS,
  type BossFightConfig,
  type BossFightView,
  bossLootWeights,
} from "@herzies/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as syncRoute } from "@/app/api/sync/route";
import { buildBossFightConfig } from "@/lib/events";
import {
  authenticatedRequest,
  cleanupTestData,
  createTestHerzie,
  createTestUser,
  getAdminClient,
  setLocalEnv,
} from "./integration-helpers";

const admin = () => getAdminClient();

/** "techno" is not one of the 15 GENRES — classifyGenre maps it here. */
const HATED = ["electronic"];

async function spawnBoss(hp: number, endsInMs = 3_600_000) {
  const { data, error } = await admin().rpc("spawn_boss_fight", {
    p_hated_genres: HATED,
    p_hp: hp,
    p_ends_at: new Date(Date.now() + endsInMs).toISOString(),
    p_title: "Test Boss",
  });
  if (error) throw new Error(error.message);
  return data as string | null;
}

async function makePlayer() {
  const user = await createTestUser();
  await createTestHerzie(user.userId, { inventory_v2: {} });
  return user;
}

async function hit(eventId: string, userId: string, damage: number) {
  const { data, error } = await admin().rpc("deal_boss_damage", {
    p_event_id: eventId,
    p_user_id: userId,
    p_damage: damage,
  });
  if (error) throw new Error(error.message);
  return (data ?? [])[0] as
    | { hp: number; is_killing_blow: boolean }
    | undefined;
}

async function bossState(eventId: string) {
  const { data } = await admin()
    .from("boss_state")
    .select("*")
    .eq("event_id", eventId)
    .single();
  return data as {
    hp: number;
    killed: boolean;
    settled: boolean;
    escaped: boolean;
  };
}

/** Give a boss rewards nothing else can drop, to tell them apart from its
 * random loot (both are non-droppable, so never rolled). */
const BASE_REWARD = "first-edition";
const TOP_REWARD = "spirit-orb";
async function setRewards(eventId: string) {
  const { data } = await admin()
    .from("events")
    .select("config")
    .eq("id", eventId)
    .single();
  await admin()
    .from("events")
    .update({
      config: {
        ...(data?.config ?? {}),
        rewardItemId: BASE_REWARD,
        topRewardItemId: TOP_REWARD,
      },
    })
    .eq("id", eventId);
}

/** The items a fight dropped for a herzie, by item id. */
async function dropsOf(eventId: string, userId: string) {
  const { data } = await admin()
    .from("pending_drops")
    .select("item_id")
    .eq("source_event", eventId)
    .eq("user_id", userId);
  const out: Record<string, number> = {};
  for (const d of data ?? []) out[d.item_id] = (out[d.item_id] ?? 0) + 1;
  return out;
}

const total = (drops: Record<string, number>) =>
  Object.values(drops).reduce((a, n) => a + n, 0);

async function inventoryOf(userId: string) {
  const { data } = await admin()
    .from("herzies")
    .select("inventory_v2")
    .eq("user_id", userId)
    .single();
  return (data?.inventory_v2 ?? {}) as Record<string, number>;
}

beforeEach(async () => {
  setLocalEnv();
  await cleanupTestData();
});

afterAll(async () => {
  await cleanupTestData();
});

describe("spawning", () => {
  it("refuses to spawn a second boss while one is live", async () => {
    const first = await spawnBoss(500);
    expect(first).toBeTruthy();
    // The cron can retry, and a dev can run this by hand during testing.
    // Two live bosses makes "the active boss" undefined.
    expect(await spawnBoss(500)).toBeNull();
  });

  it("spawns a four-day window by default", async () => {
    const { data: id } = await admin().rpc("spawn_boss_fight", {
      p_hated_genres: HATED,
      p_hp: 500,
    });
    const { data: event } = await admin()
      .from("events")
      .select("starts_at, ends_at, config")
      .eq("id", id)
      .single();
    const span =
      new Date(event!.ends_at).getTime() - new Date(event!.starts_at).getTime();
    expect(span).toBe(4 * 24 * 60 * 60 * 1000);
    expect(event!.config.hatedGenres).toEqual(HATED);
  });

  it("never rolls pop as a hated genre", async () => {
    // Pop is the fallback for unmatched tags, the Spotify path and genre
    // lookup timeouts, so a pop-hating boss takes damage from nearly every listen.
    for (let i = 0; i < 40; i++) {
      await cleanupTestData();
      const { data: id } = await admin().rpc("spawn_boss_fight", {});
      const { data: event } = await admin()
        .from("events")
        .select("config")
        .eq("id", id)
        .single();
      expect(event!.config.hatedGenres).not.toContain("pop");
      expect(event!.config.hatedGenres).toHaveLength(3);
    }
  });
});

describe("damage", () => {
  it("accumulates per player and decrements shared HP", async () => {
    const boss = (await spawnBoss(100))!;
    const a = await makePlayer();
    const b = await makePlayer();

    await hit(boss, a.userId, 10);
    await hit(boss, a.userId, 5);
    await hit(boss, b.userId, 20);

    expect((await bossState(boss)).hp).toBeCloseTo(65, 5);

    const { data: rows } = await admin()
      .from("boss_damage")
      .select("user_id, damage")
      .eq("event_id", boss);
    const byUser = Object.fromEntries(
      (rows ?? []).map((r) => [r.user_id, r.damage]),
    );
    expect(byUser[a.userId]).toBeCloseTo(15, 5);
    expect(byUser[b.userId]).toBeCloseTo(20, 5);
  });

  it("ignores non-positive damage", async () => {
    const boss = (await spawnBoss(100))!;
    const a = await makePlayer();
    await hit(boss, a.userId, 0);
    await hit(boss, a.userId, -50);
    expect((await bossState(boss)).hp).toBe(100);
  });

  it("refuses damage once the window has closed", async () => {
    const boss = (await spawnBoss(100, -1000))!; // already ended
    const a = await makePlayer();
    await hit(boss, a.userId, 40);
    expect((await bossState(boss)).hp).toBe(100);
  });

  it("clamps HP at zero rather than going negative", async () => {
    const boss = (await spawnBoss(30))!;
    const a = await makePlayer();
    const res = await hit(boss, a.userId, 500);
    expect(res!.hp).toBe(0);
    expect((await bossState(boss)).killed).toBe(true);
  });
});

describe("the killing blow", () => {
  it("loses no damage when 20 players hit at once", async () => {
    // THE lost-update detector, and it has to be run with HP high enough that
    // every hit is accepted — under overkill the boss legitimately refuses
    // the tail, which would mask a lost update as "expected" shortfall.
    // Serial execution passes even with a read-modify-write bug, so these
    // fire on parallel connections on purpose.
    const boss = (await spawnBoss(1000))!;
    const players = await Promise.all(
      Array.from({ length: 20 }, () => makePlayer()),
    );

    await Promise.all(players.map((p) => hit(boss, p.userId, 10)));

    // 20 x 10 = 200 damage, every point of it accounted for.
    expect((await bossState(boss)).hp).toBeCloseTo(800, 5);
    const { data: rows } = await admin()
      .from("boss_damage")
      .select("damage")
      .eq("event_id", boss);
    expect(rows).toHaveLength(20);
    expect((rows ?? []).reduce((s, r) => s + r.damage, 0)).toBeCloseTo(200, 5);
  });

  it("fires exactly once under parallel overkill", async () => {
    const boss = (await spawnBoss(100))!;
    const players = await Promise.all(
      Array.from({ length: 10 }, () => makePlayer()),
    );

    const results = await Promise.all(
      players.map((p) => hit(boss, p.userId, 20)),
    );

    // The whole reward path hangs off this being 1.
    expect(results.filter((r) => r?.is_killing_blow).length).toBe(1);

    const state = await bossState(boss);
    expect(state.hp).toBe(0);
    expect(state.killed).toBe(true);

    // Five hits of 20 finish a 100 HP boss; the rest are refused outright
    // rather than queued, so only the accepted hits are on the ledger.
    const { data: rows } = await admin()
      .from("boss_damage")
      .select("damage")
      .eq("event_id", boss);
    expect((rows ?? []).reduce((s, r) => s + r.damage, 0)).toBeCloseTo(100, 5);
  });

  it("stops accepting damage after death", async () => {
    const boss = (await spawnBoss(10))!;
    const a = await makePlayer();
    const b = await makePlayer();
    await hit(boss, a.userId, 10);
    const late = await hit(boss, b.userId, 50);
    expect(late?.is_killing_blow).toBe(false);

    const { data: rows } = await admin()
      .from("boss_damage")
      .select("user_id")
      .eq("event_id", boss);
    expect(rows).toHaveLength(1);
  });
});

describe("settling", () => {
  it("pays every participant once and is safe to re-run", async () => {
    const boss = (await spawnBoss(60))!;
    await setRewards(boss);
    const players = await Promise.all(
      Array.from({ length: 4 }, () => makePlayer()),
    );
    // Distinct damage so ranks are unambiguous.
    await hit(boss, players[0].userId, 30);
    await hit(boss, players[1].userId, 20);
    await hit(boss, players[2].userId, 8);
    await hit(boss, players[3].userId, 2);

    expect((await bossState(boss)).killed).toBe(true);

    const { data: paid } = await admin().rpc("settle_boss_fight", {
      p_event_id: boss,
    });
    expect(paid).toBe(4);

    // Everyone alike (00122: no top tier): the base reward and ten random
    // things. All on the ground, from this fight.
    const pool = new Set(bossLootWeights().map((w) => w.itemId));
    const rolled = new Set<string>();
    for (const p of players) {
      const drops = await dropsOf(boss, p.userId);
      expect(total(drops)).toBe(11);
      expect(drops[BASE_REWARD]).toBe(1);
      expect(drops[TOP_REWARD] ?? 0).toBe(0);
      const random = Object.entries(drops).filter(
        ([id]) => id !== BASE_REWARD && id !== TOP_REWARD,
      );
      expect(random.reduce((a, [, n]) => a + n, 0)).toBe(BOSS_BONUS_DROPS);
      for (const [id] of random) {
        expect(pool.has(id)).toBe(true);
        rolled.add(id);
      }
    }
    // Forty rolls, each its own: all forty the same item (from a pool
    // that's ~65% CDs) would be about 1 in 30 million, unless the roll ran
    // once and was copied.
    expect(rolled.size).toBeGreaterThan(1);

    // Re-running must be a no-op — this is what makes a cron-driven settle
    // safe, and what lets a half-finished payout be recovered.
    const { data: again } = await admin().rpc("settle_boss_fight", {
      p_event_id: boss,
    });
    expect(again).toBe(0);
    expect(total(await dropsOf(boss, players[0].userId))).toBe(11);
    expect((await bossState(boss)).settled).toBe(true);
  });

  it("recovers a half-finished payout", async () => {
    const boss = (await spawnBoss(40))!;
    await setRewards(boss);
    const players = await Promise.all(
      Array.from({ length: 4 }, () => makePlayer()),
    );
    // Distinct damage on purpose: ties break on user_id, which is a random
    // uuid, so equal damage makes top-3 membership nondeterministic.
    await hit(boss, players[0].userId, 16);
    await hit(boss, players[1].userId, 12);
    await hit(boss, players[2].userId, 8);
    await hit(boss, players[3].userId, 4);

    await admin().rpc("settle_boss_fight", { p_event_id: boss });

    // Simulate a payout that died halfway through: for the first two players
    // neither the claim nor the drops ever landed. Rolling back the claim
    // alone would not be faithful — it would make a correct re-run look like
    // a double-pay.
    const unpaid = [players[0].userId, players[1].userId];
    await admin()
      .from("event_claims")
      .delete()
      .eq("event_id", boss)
      .in("user_id", unpaid);
    await admin()
      .from("pending_drops")
      .delete()
      .eq("source_event", boss)
      .in("user_id", unpaid);
    await admin()
      .from("boss_state")
      .update({ settled: false })
      .eq("event_id", boss);

    const { data: paid } = await admin().rpc("settle_boss_fight", {
      p_event_id: boss,
    });
    expect(paid).toBe(2);

    // The two who missed out are now paid (everyone alike since 00122).
    expect(total(await dropsOf(boss, players[0].userId))).toBe(11);
    expect(total(await dropsOf(boss, players[1].userId))).toBe(11);
    // And the two already paid were not paid a second time.
    expect(total(await dropsOf(boss, players[2].userId))).toBe(11);
    expect(total(await dropsOf(boss, players[3].userId))).toBe(11);
  });

  it("does not settle a boss that is still alive", async () => {
    const boss = (await spawnBoss(100))!;
    const a = await makePlayer();
    await hit(boss, a.userId, 10);
    const { data: paid } = await admin().rpc("settle_boss_fight", {
      p_event_id: boss,
    });
    expect(paid).toBe(0);
    expect(await inventoryOf(a.userId)).toEqual({});
  });
});

describe("escaping", () => {
  it("grants nothing when the timer runs out", async () => {
    const boss = (await spawnBoss(1000, -1000))!; // ends in the past
    const a = await makePlayer();

    const { data: escaped } = await admin().rpc("resolve_boss_fight", {});
    expect(escaped).toBe(1);

    const state = await bossState(boss);
    expect(state.escaped).toBe(true);
    expect(state.killed).toBe(false);
    expect(await inventoryOf(a.userId)).toEqual({});

    const { data: event } = await admin()
      .from("events")
      .select("active")
      .eq("id", boss)
      .single();
    expect(event!.active).toBe(false);

    // And an escaped boss frees the slot for next Thursday.
    expect(await spawnBoss(500)).toBeTruthy();
  });
});

describe("awards", () => {
  it("ranks Big Hitter by damage descending", async () => {
    const boss = (await spawnBoss(1000))!;
    const players = await Promise.all(
      Array.from({ length: 4 }, () => makePlayer()),
    );
    await hit(boss, players[0].userId, 5);
    await hit(boss, players[1].userId, 50);
    await hit(boss, players[2].userId, 20);
    await hit(boss, players[3].userId, 1);

    const { data } = await admin().rpc("boss_awards", { p_event: boss });
    const rows = data as {
      user_id: string;
      role: string;
      points: number;
      rank: number;
      ranked: number;
      won: boolean;
    }[];
    expect(rows.every((r) => r.role === "dps" && r.ranked === 4)).toBe(true);
    expect(rows.map((r) => r.points)).toEqual([50, 20, 5, 1]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    expect(rows.filter((r) => r.won).map((r) => r.user_id)).toEqual([
      players[1].userId,
    ]);
  });

  it("shows each award's leader on the boss's card, and the caller's place", async () => {
    const boss = (await spawnBoss(1000))!;
    const [a, b] = [await makePlayer(), await makePlayer()];
    await hit(boss, a.userId, 30);
    await hit(boss, b.userId, 10);
    const { data: herzie } = await admin()
      .from("herzies")
      .select("name")
      .eq("user_id", a.userId)
      .single();

    const view = (await buildBossFightConfig(
      admin(),
      boss,
      {} as BossFightConfig,
      b.userId,
    )) as unknown as BossFightView;
    expect(view.awards).toEqual([
      { role: "dps", name: herzie?.name, share: 0.75 },
    ]);
    expect(view.yourAward).toEqual({ role: "dps", rank: 2, of: 2 });
    // What an app from before awards reads.
    expect(view.topDealers).toEqual([]);
    expect(view.yourRank).toBeNull();
  });
});

/**
 * Listening used to wear the boss down (processSync's step 4b). The boss is
 * fought live in its cave now, so a sync, whatever it plays, deals none.
 */
describe("listening", () => {
  async function backdate(userId: string, msAgo = 10 * 60_000) {
    const at = new Date(Date.now() - msAgo).toISOString();
    await admin()
      .from("herzies")
      .update({ last_synced_at: at, last_billed_at: at })
      .eq("user_id", userId);
  }

  it("no longer damages the boss, even for a hated genre", async () => {
    const boss = (await spawnBoss(500))!;
    const player = await makePlayer();
    await backdate(player.userId);

    const res = await syncRoute(
      authenticatedRequest("/sync", player.accessToken, {
        nowPlaying: { title: "Track", artist: "Artist" },
        minutesListened: 5,
        genres: ["techno"],
      }),
    );
    expect(res.status).toBe(200);

    expect((await bossState(boss)).hp).toBe(500);
    const { data } = await admin()
      .from("boss_damage")
      .select("damage")
      .eq("event_id", boss)
      .eq("user_id", player.userId)
      .maybeSingle();
    expect(data).toBeNull();
  });
});
