/**
 * The Crystal (00140): listening fills it, attuning pays it out.
 * Requires: `npx supabase start` with 00140, 00141 and 00178 applied.
 *
 * The game_flags row is global, so this file turns the flag on for its own
 * run and puts it back after (integration files run one at a time).
 */
import {
  CRYSTAL_GROUND_CAP,
  chargeCrystal,
  crystalCapacity,
  getItem,
  TUTORIAL_XP,
} from "@herzies/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as syncRoute } from "@/app/api/sync/route";
import { attuneCrystal, tutorialStep, upgradeCrystal } from "@/lib/game-server";
import {
  authenticatedRequest,
  cleanupTestData,
  createTestHerzie,
  createTestUser,
  getAdminClient,
  setLocalEnv,
} from "./integration-helpers";

async function setFlag(enabled: boolean) {
  await getAdminClient().from("game_flags").upsert({ id: "crystal", enabled });
}

async function backdateBilling(userId: string, msAgo: number) {
  const at = new Date(Date.now() - msAgo).toISOString();
  await getAdminClient()
    .from("herzies")
    .update({ last_synced_at: at, last_billed_at: at })
    .eq("user_id", userId);
}

async function listen(
  user: { userId: string; accessToken: string },
  minutes: number,
) {
  await backdateBilling(user.userId, minutes * 60_000);
  const res = await syncRoute(
    authenticatedRequest("/sync", user.accessToken, {
      nowPlaying: { title: "Crystal Song", artist: "Crystal Artist" },
      minutesListened: minutes,
      genres: ["rock"],
    }),
  );
  expect(res.status).toBe(200);
  return res.json();
}

/** XP per listened minute this sync paid at (the streak bonus etc.). */
function xpPerMinute(body: { multipliers: { bonus: number }[] }) {
  return 10 * (1 + body.multipliers.reduce((t, m) => t + m.bonus, 0));
}

async function herzieRow(userId: string) {
  const { data } = await getAdminClient()
    .from("herzies")
    .select("*")
    .eq("user_id", userId)
    .single();
  return data as Record<string, number>;
}

async function newPlayer(overrides: Record<string, unknown> = {}) {
  const user = await createTestUser();
  await createTestHerzie(user.userId, {
    total_minutes_listened: 0,
    drop_rolls_done: 0,
    inventory_v2: {},
    ...overrides,
  });
  return user;
}

beforeAll(async () => {
  setLocalEnv();
  await setFlag(true);
}, 10000);

afterAll(async () => {
  await setFlag(false);
  await cleanupTestData();
}, 10000);

describe("Charging", () => {
  it("listening fills the Crystal instead of paying XP or drops", async () => {
    const user = await newPlayer();
    const body = await listen(user, 10);
    const row = await herzieRow(user.userId);
    expect(row.xp).toBe(0);
    expect(Number(row.crystal_fill)).toBe(10);
    expect(Number(row.crystal_xp)).toBeCloseTo(10 * xpPerMinute(body));
    expect(Number(row.crystal_drop_minutes)).toBe(10);
    // The luck worn while listening (none) goes with the drops.
    expect(row.crystal_luck).not.toBeNull();
    expect(Number(row.crystal_luck)).toBe(0);
    expect(row.total_minutes_listened).toBe(10);
    // The old per-sync roll counter keeps pace, so no drop lands on the ground.
    expect(row.drop_rolls_done).toBe(1);
    const { count } = await getAdminClient()
      .from("pending_drops")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.userId);
    expect(count).toBe(0);
    expect(body.crystal).toMatchObject({
      enabled: true,
      fill: 10,
      dropsWaiting: 1,
      capacity: 180,
    });
  });

  it("past capacity it keeps charging at the same split as chargeCrystal", async () => {
    const user = await newPlayer({ crystal_fill: 175, crystal_tier: 0 });
    const body = await listen(user, 10);
    const row = await herzieRow(user.userId);
    const expected = chargeCrystal(175, 10, 0);
    expect(Number(row.crystal_fill)).toBe(expected.newFill);
    expect(Number(row.crystal_drop_minutes)).toBeCloseTo(
      expected.effectiveMinutes,
    );
    expect(Number(row.crystal_xp)).toBeCloseTo(
      expected.effectiveMinutes * xpPerMinute(body),
    );
  });

  it("tells the player when the Crystal fills up", async () => {
    const user = await newPlayer({ crystal_fill: crystalCapacity(0) - 5 });
    const body = await listen(user, 10);
    expect(body.notifications.map((n: { title: string }) => n.title)).toContain(
      "Your resonance is full",
    );
  });

  it("hands rolls the old path still owed to the Crystal once, at cutover", async () => {
    // 30 minutes listened, only 1 roll paid: 2 owed from before the flag.
    const user = await newPlayer({
      total_minutes_listened: 30,
      drop_rolls_done: 1,
    });
    await listen(user, 10);
    const row = await herzieRow(user.userId);
    expect(Number(row.crystal_drop_minutes)).toBe(20 + 10);
    expect(row.drop_rolls_done).toBe(4);
  });
});

describe("The tutorial (00178)", () => {
  it("fills the first resonance at once and pays the starter finds, once", async () => {
    const user = await newPlayer({ tutorial: true });
    const admin = getAdminClient();

    const charged = await tutorialStep(admin, user.userId, "charge");
    expect(charged?.crystal).toMatchObject({
      tutorial: true,
      fill: crystalCapacity(0),
      xp: TUTORIAL_XP,
    });
    // Asked again (a retry): nothing more.
    const again = await tutorialStep(admin, user.userId, "charge");
    expect(again?.crystal.xp).toBe(TUTORIAL_XP);

    const result = await attuneCrystal(admin, user.userId, 0);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.xp).toBe(TUTORIAL_XP);
    expect(result.levelAfter).toBe(2);
    const ids = result.items.map((i) => i.itemId);
    expect(ids.filter((id) => id === "cd")).toHaveLength(2);
    const [hat] = ids.filter((id) => id !== "cd");
    expect(ids).toHaveLength(3);
    expect(getItem(hat)).toMatchObject({
      equipSlot: "head",
      rarity: "uncommon",
    });
    expect(result.pendingDrops.map((d) => d.itemId).sort()).toEqual(ids.sort());
    expect(result.crystal).toMatchObject({
      tutorial: false,
      fill: 0,
      attunes: 1,
    });

    // Out of the tutorial: filling it that way is over.
    const late = await tutorialStep(admin, user.userId, "charge");
    expect(late?.crystal).toMatchObject({ tutorial: false, fill: 0, xp: 0 });
  });

  it("is left by a skip, which keeps what's in the Crystal for an ordinary attune", async () => {
    const user = await newPlayer({ tutorial: true });
    const admin = getAdminClient();
    await tutorialStep(admin, user.userId, "charge");
    const skipped = await tutorialStep(admin, user.userId, "skip");
    expect(skipped?.crystal).toMatchObject({
      tutorial: false,
      xp: TUTORIAL_XP,
    });
    const result = await attuneCrystal(admin, user.userId, 0);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.xp).toBe(TUTORIAL_XP);
    // No drop minutes were charged, so nothing rolls.
    expect(result.items).toEqual([]);
  });

  it("starts over on a restart, with the resonance emptied", async () => {
    const user = await newPlayer({ crystal_fill: 50, crystal_attunes: 4 });
    const restarted = await tutorialStep(
      getAdminClient(),
      user.userId,
      "restart",
    );
    expect(restarted?.crystal).toMatchObject({
      tutorial: true,
      fill: 0,
      attunes: 4,
    });
  });

  it("isn't one with the Crystal off", async () => {
    const user = await newPlayer({ tutorial: true });
    const state = await tutorialStep(getAdminClient(), user.userId, "skip", {
      crystalEnabled: false,
    });
    expect(state?.crystal.tutorial).toBe(false);
    expect(
      await tutorialStep(
        getAdminClient(),
        "00000000-0000-4000-8000-000000000000",
        "skip",
      ),
    ).toBeNull();
  });
});

describe("Attuning", () => {
  it("keeps the luck worn while listening, averaged over the drop minutes", async () => {
    const user = await newPlayer();
    const admin = getAdminClient();
    const charge = (minutes: number, luck: number | null) =>
      admin.rpc("charge_crystal", {
        p_user: user.userId,
        p_minutes: minutes,
        p_xp: 0,
        p_luck: luck,
      });
    await charge(10, 10);
    expect(Number((await herzieRow(user.userId)).crystal_luck)).toBe(10);
    await charge(30, 2);
    expect(Number((await herzieRow(user.userId)).crystal_luck)).toBeCloseTo(4);
    // A sync that doesn't say (an older one) leaves it be.
    await charge(10, null);
    const row = await herzieRow(user.userId);
    expect(Number(row.crystal_luck)).toBeCloseTo(4);
    expect(Number(row.crystal_drop_minutes)).toBe(50);
  });

  it("minutes held with no luck known take the next charge's", async () => {
    const user = await newPlayer({ crystal_drop_minutes: 40 });
    await getAdminClient().rpc("charge_crystal", {
      p_user: user.userId,
      p_minutes: 10,
      p_xp: 0,
      p_luck: 6,
    });
    expect(Number((await herzieRow(user.userId)).crystal_luck)).toBe(6);
  });

  it("drops left after an attune keep their luck; an empty Crystal forgets it", async () => {
    const admin = getAdminClient();
    const partly = await newPlayer({
      crystal_drop_minutes: 35,
      crystal_luck: 7,
    });
    expect((await attuneCrystal(admin, partly.userId, 0)).ok).toBe(true);
    expect(Number((await herzieRow(partly.userId)).crystal_luck)).toBe(7);

    const emptied = await newPlayer({
      crystal_drop_minutes: 30,
      crystal_luck: 7,
    });
    expect((await attuneCrystal(admin, emptied.userId, 0)).ok).toBe(true);
    expect((await herzieRow(emptied.userId)).crystal_luck).toBeNull();
  });

  it("pays the XP through pending_xp, lands the drops on the ground and empties the Crystal", async () => {
    const user = await newPlayer({
      crystal_fill: 120,
      crystal_xp: 1234.5,
      crystal_drop_minutes: 35,
    });
    const admin = getAdminClient();
    const result = await attuneCrystal(admin, user.userId, 0);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.xp).toBe(1234);
    expect(result.items.length).toBeGreaterThanOrEqual(3);
    expect(result.levelAfter).toBeGreaterThan(result.levelBefore);
    const row = await herzieRow(user.userId);
    expect(row.pending_xp).toBe(1234);
    expect(Number(row.crystal_xp)).toBeCloseTo(0.5);
    expect(Number(row.crystal_drop_minutes)).toBe(5);
    expect(Number(row.crystal_fill)).toBe(0);
    expect(row.crystal_attunes).toBe(1);
    // On the ground, to come out of black holes; not in the bag.
    const { data: ground } = await admin
      .from("pending_drops")
      .select("id, item_id, dropped_at")
      .eq("user_id", user.userId);
    expect(ground).toHaveLength(result.items.length);
    expect(result.pendingDrops.map((d) => d.id).sort()).toEqual(
      (ground ?? []).map((d) => d.id).sort(),
    );
    // Landed a little later, so a spirit's sweep doesn't take them unseen.
    for (const d of ground ?? [])
      expect(new Date(d.dropped_at).getTime()).toBeGreaterThan(Date.now());
    const { count: owned } = await admin
      .from("item_units")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.userId);
    expect(owned).toBe(0);

    // The next sync lands the XP.
    const body = await (
      await syncRoute(
        authenticatedRequest("/sync", user.accessToken, {
          nowPlaying: null,
          minutesListened: 0,
          genres: [],
        }),
      )
    ).json();
    expect(body.herzie.level).toBe(result.levelAfter);
  });

  it("a stale attune (retry, double press) pays nothing", async () => {
    const user = await newPlayer({ crystal_xp: 500, crystal_drop_minutes: 20 });
    const admin = getAdminClient();
    const [a, b] = await Promise.all([
      attuneCrystal(admin, user.userId, 0),
      attuneCrystal(admin, user.userId, 0),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const row = await herzieRow(user.userId);
    expect(row.pending_xp).toBe(500);
    expect(row.crystal_attunes).toBe(1);
    const again = await attuneCrystal(admin, user.userId, 0);
    expect(again).toMatchObject({ ok: false, reason: "stale" });
  });

  it("a sync racing an attune never puts paid-out XP back", async () => {
    const user = await newPlayer({ crystal_xp: 900, crystal_fill: 30 });
    await backdateBilling(user.userId, 10 * 60_000);
    const admin = getAdminClient();
    const [, res] = await Promise.all([
      attuneCrystal(admin, user.userId, 0),
      syncRoute(
        authenticatedRequest("/sync", user.accessToken, {
          nowPlaying: null,
          minutesListened: 10,
          genres: ["rock"],
        }),
      ),
    ]);
    const listened = 10 * xpPerMinute(await res.json());
    const row = await herzieRow(user.userId);
    // Either order: 900 paid once, and the new listening either paid with it
    // or still waiting — never 900 left in the Crystal as well. (Whole XP
    // moves; a fraction may stay behind.)
    const total = Number(row.crystal_xp) + row.pending_xp + row.xp;
    expect(Math.abs(total - (900 + listened))).toBeLessThan(1);
    expect(Number(row.crystal_xp)).toBeLessThanOrEqual(listened);
  });

  it("only lets out what fits on the ground; the rest waits in the Crystal", async () => {
    const admin = getAdminClient();
    const user = await newPlayer({ crystal_drop_minutes: 50 });
    // 28 already lying there: room for 2 more under CRYSTAL_GROUND_CAP (30).
    const { data: one } = await admin
      .from("items")
      .select("id")
      .eq("stackable", false)
      .limit(1)
      .single();
    await admin.from("pending_drops").insert(
      Array.from({ length: CRYSTAL_GROUND_CAP - 2 }, () => ({
        user_id: user.userId,
        item_id: one?.id,
      })),
    );
    const result = await attuneCrystal(admin, user.userId, 0);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.groundFull).toBe(true);
    expect(result.items.length).toBeLessThanOrEqual(2);
    expect(result.dropsLeft).toBeGreaterThanOrEqual(3);
    expect(result.pendingDrops.length).toBeLessThanOrEqual(CRYSTAL_GROUND_CAP);
  });

  it("a full bag doesn't stop the finds coming out", async () => {
    const admin = getAdminClient();
    const { data: items } = await admin
      .from("items")
      .select("id")
      .eq("stackable", false)
      .limit(18);
    const user = await newPlayer({ crystal_drop_minutes: 30 });
    await admin
      .from("item_units")
      .insert(
        (items ?? []).map((i) => ({ user_id: user.userId, item_id: i.id })),
      );
    const result = await attuneCrystal(admin, user.userId, 0);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items.length).toBeGreaterThanOrEqual(3);
    expect(result.dropsLeft).toBe(0);
  });
});

describe("Upgrading", () => {
  it("spends shards, grows capacity and stops at the top tier", async () => {
    const user = await newPlayer({ crystal_shards: 100 });
    const admin = getAdminClient();
    const costs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await upgradeCrystal(admin, user.userId);
      expect(r.ok).toBe(true);
      if (r.ok) costs.push(r.cost);
    }
    expect(costs).toEqual([3, 5, 8, 12, 20]);
    const last = await upgradeCrystal(admin, user.userId);
    expect(last).toMatchObject({ ok: false, reason: "max-tier" });
    expect(last.crystal.capacity).toBe(480);
    expect(last.crystal.shards).toBe(100 - 48);
  });

  it("refuses without enough shards", async () => {
    const user = await newPlayer({ crystal_shards: 2 });
    const r = await upgradeCrystal(getAdminClient(), user.userId);
    expect(r).toMatchObject({ ok: false, reason: "not-enough-shards" });
    expect(r.crystal.tier).toBe(0);
  });
});

describe("Flag off", () => {
  it("listening pays out directly, as before", async () => {
    await setFlag(false);
    try {
      const user = await newPlayer();
      const body = await listen(user, 10);
      const row = await herzieRow(user.userId);
      expect(row.xp).toBe(Math.floor(10 * xpPerMinute(body)));
      expect(Number(row.crystal_fill)).toBe(0);
      expect(body.crystal.enabled).toBe(false);
    } finally {
      await setFlag(true);
    }
  });
});
