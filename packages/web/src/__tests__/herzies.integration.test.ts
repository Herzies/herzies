/**
 * More than one herzie per account (00185, 00186): slots, hatching another,
 * switching which one is played, and what stays once per account.
 * Requires `npx supabase start` to be running.
 */
import { type HerzieList, unlockedSlots } from "@herzies/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as claimRoute } from "@/app/api/events/claim/route";
import { POST as hatchRoute, GET as listRoute } from "@/app/api/herzies/route";
import { POST as switchRoute } from "@/app/api/herzies/switch/route";
import { GET as getMe } from "@/app/api/me/route";
import { POST as syncRoute } from "@/app/api/sync/route";
import {
  authenticatedRequest,
  cleanupTestData,
  createBenchedHerzie,
  createTestHerzie,
  createTestUser,
  getAdminClient,
  setLocalEnv,
  type TestUser,
} from "./integration-helpers";

beforeAll(() => {
  setLocalEnv();
});

afterAll(async () => {
  await cleanupTestData();
}, 10000);

const admin = () => getAdminClient();
const tag = () => Math.random().toString(36).slice(2, 8);

const hatch = (user: TestUser, name: string) =>
  hatchRoute(
    authenticatedRequest("/herzies", user.accessToken, {
      name,
      appearance: { colorScheme: "blue" },
      friendCode: `HERZ-${tag().toUpperCase()}`,
    }),
  );

const list = async (user: TestUser): Promise<HerzieList> =>
  (
    await listRoute(
      authenticatedRequest("/herzies", user.accessToken, undefined, "GET"),
    )
  ).json();

const play = (user: TestUser, id: string) =>
  switchRoute(
    authenticatedRequest("/herzies/switch", user.accessToken, { id }),
  );

const listen = (user: TestUser, minutes: number, track = "Any Song") =>
  syncRoute(
    authenticatedRequest("/sync", user.accessToken, {
      nowPlaying: { title: track, artist: "Any Artist" },
      minutesListened: minutes,
      genres: ["pop"],
    }),
  );

/** One herzie's row, by player id. */
const rowOf = async (userId: string) => {
  const { data } = await admin()
    .from("herzies")
    .select("*")
    .eq("user_id", userId)
    .single();
  return data as Record<string, unknown>;
};

/** Puts a herzie's sync clocks back, so its next sync has time to bill. */
const backdateClocks = async (userId: string, minutes = 10) => {
  const at = new Date(Date.now() - minutes * 60_000).toISOString();
  await admin()
    .from("herzies")
    .update({ last_synced_at: at, last_billed_at: at })
    .eq("user_id", userId);
};

/** A UTC day, `back` days ago, as processSync writes streak_last_date. */
const day = (back: number) =>
  new Date(Date.now() - back * 86400_000).toISOString().slice(0, 10);

describe("herzie slots", () => {
  it("opens them by the same rule in the database and in shared", async () => {
    for (const levels of [
      [],
      [1],
      [9],
      [10],
      [10, 9],
      [10, 10],
      [19, 1],
      [20],
      [5, 5, 5],
      [9, 9, 9],
      [100, 100, 100],
    ]) {
      const { data } = await admin().rpc("unlocked_slots", {
        p_levels: levels,
      });
      expect(data, `levels ${levels.join("+")}`).toBe(unlockedSlots(levels));
    }
  });

  it("keeps a slot open once it has opened", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId, { level: 20 });
    expect((await list(user)).slots).toBe(3);

    await admin()
      .from("herzies")
      .update({ level: 1 })
      .eq("user_id", user.userId);
    expect((await list(user)).slots).toBe(3);
  });
});

describe("hatching another herzie", () => {
  it("needs a slot, then plays the new herzie and benches the old", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId, { name: `Elder-${tag()}` });

    const refused = await hatch(user, `Younger-${tag()}`);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ reason: "no-slot" });

    await admin()
      .from("herzies")
      .update({ level: 10 })
      .eq("user_id", user.userId);
    const name = `Younger-${tag()}`;
    const res = await hatch(user, name);
    expect(res.status).toBe(201);
    const { herzie } = await res.json();
    expect(herzie).toMatchObject({ name, level: 1 });

    const listed = await list(user);
    expect(listed.slots).toBe(2);
    expect(listed.herzies.map((h) => [h.name.split("-")[0], h.active])).toEqual(
      [
        ["Elder", false],
        ["Younger", true],
      ],
    );

    // Its own key, no tutorial, and the login now plays as it.
    const { data: row } = await admin()
      .from("herzies")
      .select("user_id, account_id, tutorial")
      .eq("id", herzie.id)
      .single();
    expect(row).toMatchObject({ account_id: user.accountId, tutorial: false });
    expect(row?.user_id).not.toBe(user.accountId);
    const me = await getMe(
      authenticatedRequest("/me", user.accessToken, undefined, "GET"),
    );
    expect((await me.json()).herzie.id).toBe(herzie.id);

    // The old one is benched: it plays nothing.
    expect(await rowOf(user.userId)).toMatchObject({
      active: false,
      now_playing: null,
    });
  });

  it("refuses a taken name without benching anyone", async () => {
    const user = await createTestUser();
    const elder = `Elder-${tag()}`;
    await createTestHerzie(user.userId, { name: elder, level: 10 });

    const res = await hatch(user, elder.toUpperCase());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "name-taken" });
    expect((await rowOf(user.userId)).active).toBe(true);
  });

  it("stops at three new herzies in a week, deleted ones included", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId, { level: 20 });
    expect((await hatch(user, `Second-${tag()}`)).status).toBe(201);

    // A deleted herzie frees its slot, but was still hatched this week.
    const gone = await createBenchedHerzie(user.accountId, {
      deleted_at: new Date().toISOString(),
    });
    expect((await list(user)).herzies).toHaveLength(2);

    const res = await hatch(user, `Fourth-${tag()}`);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ reason: "too-many-new" });

    // Hatched over a week ago, it no longer counts.
    await admin()
      .from("herzies")
      .update({
        created_at: new Date(Date.now() - 8 * 86400_000).toISOString(),
      })
      .eq("user_id", gone);
    expect((await hatch(user, `Fourth-${tag()}`)).status).toBe(201);
  });
});

describe("switching herzies", () => {
  it("credits listening to the one being played, from the switch on", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId);
    const other = await createBenchedHerzie(user.accountId);
    const otherId = (await rowOf(other)).id as string;

    const res = await play(user, otherId);
    expect(res.status).toBe(200);
    expect((await res.json()).herzie.id).toBe(otherId);

    // Minutes from before the switch were the first herzie's to claim: the
    // one switched to starts its clock now.
    expect((await listen(user, 5)).status).toBe(200);
    expect((await rowOf(other)).total_minutes_listened).toBe(0);

    await backdateClocks(other);
    expect((await listen(user, 5)).status).toBe(200);
    expect((await rowOf(other)).total_minutes_listened).toBe(5);
    expect((await rowOf(user.userId)).total_minutes_listened).toBe(0);
  });

  it("only reaches the account's own herzies", async () => {
    const user = await createTestUser();
    const stranger = await createTestUser();
    await createTestHerzie(user.userId);
    await createTestHerzie(stranger.userId);
    const theirs = (await rowOf(stranger.userId)).id as string;

    const res = await play(user, theirs);
    expect(res.status).toBe(404);
    expect((await rowOf(user.userId)).active).toBe(true);
    expect((await rowOf(stranger.userId)).active).toBe(true);
  });

  it("keeps a herzie on the Wilds where it is", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId, {
      wilds_until: new Date(Date.now() + 60_000).toISOString(),
    });
    const other = await createBenchedHerzie(user.accountId);

    const res = await play(user, (await rowOf(other)).id as string);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "in-wilds" });
    expect((await rowOf(user.userId)).active).toBe(true);
  });

  it("calls off the trades of the herzie that leaves", async () => {
    const user = await createTestUser();
    const friend = await createTestUser();
    await createTestHerzie(user.userId);
    await createTestHerzie(friend.userId);
    const other = await createBenchedHerzie(user.accountId);
    const { data: trade } = await admin()
      .from("trades")
      .insert({ initiator_id: friend.userId, target_id: user.userId })
      .select("id")
      .single();

    expect((await play(user, (await rowOf(other)).id as string)).status).toBe(
      200,
    );
    const { data: after } = await admin()
      .from("trades")
      .select("state")
      .eq("id", trade?.id)
      .single();
    expect(after?.state).toBe("cancelled");
  });

  it("carries a benched herzie's streak on, but not one already broken", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId);
    const benchedAt = new Date(Date.now() - 5 * 86400_000).toISOString();
    // Benched five days ago. One had listened the day before; the other's
    // last listen was three days before that.
    const alive = await createBenchedHerzie(user.accountId, {
      benched_at: benchedAt,
      streak_days: 4,
      streak_last_date: day(6),
    });
    const broken = await createBenchedHerzie(user.accountId, {
      benched_at: benchedAt,
      streak_days: 4,
      streak_last_date: day(9),
    });

    await play(user, (await rowOf(alive)).id as string);
    await backdateClocks(alive);
    await listen(user, 1);
    expect(await rowOf(alive)).toMatchObject({
      streak_days: 5,
      streak_last_date: day(0),
    });

    await play(user, (await rowOf(broken)).id as string);
    await backdateClocks(broken);
    await listen(user, 1);
    expect(await rowOf(broken)).toMatchObject({
      streak_days: 1,
      streak_last_date: day(0),
    });
  });
});

describe("once per account", () => {
  /** A live song hunt for this track. */
  const hunt = async (track: string) => {
    const { data } = await admin()
      .from("events")
      .insert({
        type: "song_hunt",
        title: `Hunt ${track}`,
        description: "Find it!",
        active: true,
        starts_at: new Date(Date.now() - 86400_000).toISOString(),
        ends_at: new Date(Date.now() + 86400_000).toISOString(),
        config: {
          trackTitle: track,
          trackArtist: "Any Artist",
          rewardItemId: "cd",
          maxClaims: 100,
          hints: [],
        },
      })
      .select("id")
      .single();
    return data?.id as string;
  };

  it("lets a song hunt be won by one of an account's herzies", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId, { inventory_v2: {} });
    const other = await createBenchedHerzie(user.accountId, {
      inventory_v2: {},
    });
    const track = `Hunted-${tag()}`;
    const eventId = await hunt(track);

    const won = await (await listen(user, 1, track)).json();
    expect(
      won.notifications.some(
        (n: { type: string }) => n.type === "item_granted",
      ),
    ).toBe(true);

    // The other herzie hears it too: no second win, and no call to go and
    // find what its own account already found.
    await play(user, (await rowOf(other)).id as string);
    const again = await (await listen(user, 1, track)).json();
    expect(again.notifications).toEqual([]);

    const { data: claims } = await admin()
      .from("event_claims")
      .select("user_id, account_id")
      .eq("event_id", eventId);
    expect(claims).toEqual([
      { user_id: user.userId, account_id: user.accountId },
    ]);
    expect((await rowOf(other)).inventory_v2).toEqual({});
  });

  it("answers a second herzie's claim as already claimed", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId);
    const other = await createBenchedHerzie(user.accountId);
    const eventId = await hunt(`Claimed-${tag()}`);
    const claim = () =>
      claimRoute(
        authenticatedRequest("/events/claim", user.accessToken, { eventId }),
      );

    expect((await claim()).status).toBe(200);
    await play(user, (await rowOf(other)).id as string);
    expect((await claim()).status).toBe(409);
  });

  it("counts a hint's plays for the account", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId);
    const other = await createBenchedHerzie(user.accountId);
    const audioKey = `hint-${tag()}`;
    const playHint = async (userId: string) => {
      const { data } = await admin().rpc("increment_hint_play", {
        p_audio_key: audioKey,
        p_user_id: userId,
        p_max_plays: 3,
      });
      return (data as { play_count: number }[])[0]?.play_count;
    };

    expect(await playHint(user.userId)).toBe(1);
    expect(await playHint(other)).toBe(2);
    expect(await playHint(user.userId)).toBe(3);
    // Used up, whichever herzie asks.
    expect(await playHint(other)).toBeUndefined();

    const { data: rows } = await admin()
      .from("hint_plays")
      .select("user_id, play_count")
      .eq("audio_key", audioKey);
    expect(rows).toEqual([{ user_id: user.accountId, play_count: 3 }]);
  });

  it("puts one herzie per account on a boss fight's roster", async () => {
    const user = await createTestUser();
    const friend = await createTestUser();
    await createTestHerzie(user.userId);
    await createTestHerzie(friend.userId);
    const other = await createBenchedHerzie(user.accountId);
    const { data: event } = await admin()
      .from("events")
      .insert({
        type: "boss_fight",
        title: "Roster Boss",
        active: true,
        starts_at: new Date().toISOString(),
        ends_at: new Date(Date.now() + 3600_000).toISOString(),
        config: {},
      })
      .select("id")
      .single();
    const now = new Date().toISOString();
    const join = (userIds: string[]) =>
      admin()
        .from("boss_participants")
        .upsert(
          userIds.map((user_id) => ({
            event_id: event?.id,
            user_id,
            locked_at: now,
          })),
          { ignoreDuplicates: true },
        );

    // Both of the account's herzies at once, then one of them again later.
    expect((await join([user.userId, other, friend.userId])).error).toBeNull();
    expect((await join([other])).error).toBeNull();

    const { data: roster } = await admin()
      .from("boss_participants")
      .select("user_id")
      .eq("event_id", event?.id);
    expect(roster?.map((r) => r.user_id).sort()).toEqual(
      [user.userId, friend.userId].sort(),
    );

    // The door asks the same question before letting a herzie in.
    const sibling = async (userId: string) =>
      (
        await admin().rpc("boss_sibling_joined", {
          p_event: event?.id,
          p_user: userId,
        })
      ).data;
    expect(await sibling(other)).toBe(true);
    expect(await sibling(user.userId)).toBe(false);
    expect(await sibling(friend.userId)).toBe(false);
  });

  it("pays a boss fight's loot to one herzie per account", async () => {
    const user = await createTestUser();
    const friend = await createTestUser();
    await createTestHerzie(user.userId);
    await createTestHerzie(friend.userId);
    const other = await createBenchedHerzie(user.accountId);
    const { data: event } = await admin()
      .from("events")
      .insert({
        type: "boss_fight",
        title: "Rosterless Boss",
        active: true,
        starts_at: new Date().toISOString(),
        ends_at: new Date(Date.now() + 3600_000).toISOString(),
        config: {},
      })
      .select("id")
      .single();
    await admin()
      .from("boss_state")
      .insert({ event_id: event?.id, hp: 0, max_hp: 100, killed: true });
    // No roster, so the fight pays whoever contributed, and nothing kept
    // the account's second herzie out of that.
    await admin()
      .from("boss_damage")
      .insert(
        [user.userId, other, friend.userId].map((user_id) => ({
          event_id: event?.id,
          user_id,
          damage: 10,
        })),
      );

    const { data: paid, error } = await admin().rpc("settle_boss_fight", {
      p_event_id: event?.id,
    });
    expect(error).toBeNull();
    expect(paid).toBe(2);

    const { data: claims } = await admin()
      .from("event_claims")
      .select("account_id")
      .eq("event_id", event?.id);
    expect(claims?.map((c) => c.account_id).sort()).toEqual(
      [user.accountId, friend.accountId].sort(),
    );
    const { data: drops } = await admin()
      .from("pending_drops")
      .select("user_id")
      .eq("source_event", event?.id)
      .in("user_id", [user.userId, other]);
    expect(new Set(drops?.map((d) => d.user_id)).size).toBe(1);
  });
});
