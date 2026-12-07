/**
 * Integration tests for quests (00130, 00174, 00175): Pip's dailies and
 * weeklies are all out every day and week, started by themselves, move as
 * you listen, and each pays once when turned in; the last of a period's
 * turn-ins brings Crystal Shards.
 *
 * Requires: `npx supabase start`
 */
import {
  getQuest,
  PIP_KEY,
  periodStart,
  QUESTS,
  type QuestPeriod,
} from "@herzies/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as claimRoute } from "@/app/api/quests/claim/route";
import { GET as boardRoute } from "@/app/api/quests/route";
import { POST as syncRoute } from "@/app/api/sync/route";
import {
  authenticatedRequest,
  cleanupTestData,
  createTestHerzie,
  createTestUser,
  getAdminClient,
  setLocalEnv,
} from "./integration-helpers";

const admin = () => getAdminClient();
let user: { userId: string; accessToken: string };

beforeEach(async () => {
  setLocalEnv();
  user = await createTestUser();
  await createTestHerzie(user.userId);
}, 10000);

afterAll(async () => {
  await cleanupTestData();
}, 10000);

interface Row {
  id: string;
  questId: string;
  period: QuestPeriod;
  title: string;
  progress: number;
  target: number;
  status: string;
  day: string;
}

async function board(): Promise<{ quests: Row[] }> {
  const res = await boardRoute(
    authenticatedRequest("/quests", user.accessToken, undefined, "GET"),
  );
  expect(res.status).toBe(200);
  return res.json();
}

const today = () => new Date().toISOString().slice(0, 10);

/** The day the running period of a quest began: today, or this Monday. */
const dayOf = (questId: string) =>
  periodStart(getQuest(questId)?.period ?? "daily", today());

async function quest(questId: string): Promise<Row> {
  const q = (await board()).quests.find(
    (r) => r.questId === questId && r.day === dayOf(questId),
  );
  if (!q) throw new Error(`no ${questId}`);
  return q;
}

async function claim(id: string) {
  return claimRoute(
    authenticatedRequest("/quests/claim", user.accessToken, { id }),
  );
}

/** The current quest, made quicker to finish for a test. */
async function retarget(questId: string, target: number) {
  await board();
  await admin()
    .from("user_quests")
    .update({ target })
    .eq("user_id", user.userId)
    .eq("quest_id", questId)
    .eq("day", dayOf(questId));
}

async function heard(artist: string, track = "Old Song", at?: Date) {
  const { error } = await admin()
    .from("listen_log")
    .insert({
      user_id: user.userId,
      track_name: track,
      artist_name: artist,
      ...(at ? { listened_at: at.toISOString() } : {}),
    });
  if (error) throw new Error(error.message);
}

async function play(title: string, artist: string) {
  // Past the billing cooldown, so every call is a real sync.
  await admin()
    .from("herzies")
    .update({
      last_synced_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    })
    .eq("user_id", user.userId);
  const res = await syncRoute(
    authenticatedRequest("/sync", user.accessToken, {
      nowPlaying: { title, artist },
      minutesListened: 1,
      genres: [],
    }),
  );
  expect(res.status).toBe(200);
  return res.json() as Promise<{
    notifications: { title: string; message: string }[];
  }>;
}

const finished = (res: {
  notifications: { title: string; message: string }[];
}) =>
  res.notifications
    .filter((n) => n.title === "Quest complete")
    .map((n) => n.message);

describe("Pip's quests", () => {
  it("are all out every day and week, once", async () => {
    const first = await board();
    expect(
      first.quests.map((q) => [
        q.questId,
        q.period,
        q.day,
        q.target,
        q.status,
        q.progress,
      ]),
    ).toEqual([
      ["pip_minutes", "daily", today(), 30, "active", 0],
      ["pip_songs", "daily", today(), 10, "active", 0],
      ...[
        ["pip_weekly_new_artists", 3],
        ["pip_weekly_artists", 25],
        ["pip_weekly_minutes", 300],
        ["pip_weekly_oldie", 1],
      ].map(([id, target]) => [
        id,
        "weekly",
        periodStart("weekly", today()),
        target,
        "active",
        0,
      ]),
    ]);
    expect((await board()).quests.map((q) => q.id)).toEqual(
      first.quests.map((q) => q.id),
    );
  });

  it("don't count an artist you've heard as new, even credited differently", async () => {
    await heard("Daft Punk feat. Pharrell Williams");
    await play("One More Time (Remastered)", "Daft Punk");
    expect((await quest("pip_weekly_new_artists")).progress).toBe(0);

    // A new one counts once, however often it's played.
    await play("Windowlicker", "Aphex Twin");
    await play("Avril 14th", "Aphex Twin");
    expect((await quest("pip_weekly_new_artists")).progress).toBe(1);
  });

  it("finish on new artists, and pay once on turn-in", async () => {
    await retarget("pip_weekly_new_artists", 1);
    await heard("Queen");
    const res = await play("Windowlicker", "Aphex Twin");
    expect(finished(res).join()).toContain('"Something New"');
    expect(finished(res).join()).toContain("Pip");

    const q = await quest("pip_weekly_new_artists");
    expect(q).toMatchObject({ progress: 1, status: "complete" });

    const { data: before } = await admin()
      .from("herzies")
      .select("currency, pending_xp, crystal_shards")
      .eq("user_id", user.userId)
      .single();
    const res2 = await claim(q.id);
    expect(res2.status).toBe(200);
    const body = await res2.json();
    expect(body.reward).toEqual({
      coins: 750,
      items: [{ itemId: "star-candy", quantity: 3 }],
    });
    expect(body.allDone).toBe(false);
    expect(
      body.units.filter((u: { itemId: string }) => u.itemId === "star-candy"),
    ).toHaveLength(3);

    const { data: after } = await admin()
      .from("herzies")
      .select("currency, pending_xp, crystal_shards")
      .eq("user_id", user.userId)
      .single();
    expect(after?.currency).toBe((before?.currency ?? 0) + 750);
    // No shard until the week's set is in; quests pay no XP.
    expect(after?.crystal_shards).toBe(before?.crystal_shards);
    expect(Number(after?.pending_xp)).toBe(Number(before?.pending_xp));

    expect((await claim(q.id)).status).toBe(409);
    expect((await quest("pip_weekly_new_artists")).status).toBe("claimed");
  });

  it("won't turn in one that isn't finished", async () => {
    expect((await claim((await quest("pip_songs")).id)).status).toBe(400);
  });

  it("count different songs today, not replays", async () => {
    await retarget("pip_songs", 3);
    await play("Song A", "Band One");
    await play("Song B", "Band One");
    await play("Song A", "Band One"); // a replay
    expect((await quest("pip_songs")).progress).toBe(2);

    const res = await play("Song C", "Band Two");
    expect(finished(res).join()).toContain('"Ten Songs"');
    expect(await quest("pip_songs")).toMatchObject({
      progress: 3,
      status: "complete",
    });
  });

  it("count different artists this week, a feature credit as its lead", async () => {
    await retarget("pip_weekly_artists", 2);
    // Last week's don't count.
    const lastWeek = new Date(
      `${periodStart("weekly", today())}T00:00:00Z`,
    ).getTime();
    await heard("Band Zero", "Old Song", new Date(lastWeek - 3_600_000));
    await play("One", "Band One");
    await play("Two", "Band One feat. Someone");
    expect((await quest("pip_weekly_artists")).progress).toBe(1);

    await play("Three", "Band Two");
    expect(await quest("pip_weekly_artists")).toMatchObject({
      progress: 2,
      status: "complete",
    });
  });

  it("count listened minutes from when the day's and week's quests began", async () => {
    await board();
    const { data: h } = await admin()
      .from("herzies")
      .select("total_minutes_listened")
      .eq("user_id", user.userId)
      .single();
    await admin()
      .from("herzies")
      .update({
        total_minutes_listened: Number(h?.total_minutes_listened ?? 0) + 12.5,
      })
      .eq("user_id", user.userId);
    await play("Long One", "Band One");
    expect((await quest("pip_minutes")).progress).toBe(12);
    expect((await quest("pip_weekly_minutes")).progress).toBe(12);

    await admin()
      .from("herzies")
      .update({
        total_minutes_listened: Number(h?.total_minutes_listened ?? 0) + 31,
      })
      .eq("user_id", user.userId);
    const res = await play("Longer One", "Band One");
    expect(finished(res).join()).toContain('"Half an Hour"');
    expect(await quest("pip_minutes")).toMatchObject({
      progress: 30,
      status: "complete",
    });
    expect((await quest("pip_weekly_minutes")).progress).toBe(31);
  });

  for (const [period, bonus] of [
    ["daily", 1],
    ["weekly", 2],
  ] as const) {
    it(`pay ${bonus} Crystal Shard(s) with the last of the ${period} set's turn-ins`, async () => {
      const { quests } = await board();
      const set = quests.filter((q) => q.period === period);
      await admin()
        .from("user_quests")
        .update({ status: "complete", progress: 1, target: 1 })
        .eq("user_id", user.userId)
        .eq("period", period)
        .eq("day", periodStart(period, today()));
      const shards = async () => {
        const { data } = await admin()
          .from("herzies")
          .select("crystal_shards")
          .eq("user_id", user.userId)
          .single();
        return Number(data?.crystal_shards ?? 0);
      };
      const start = await shards();

      // The other set is untouched, and doesn't hold this one's bonus up.
      for (const q of set.slice(0, -1)) {
        const body = await (await claim(q.id)).json();
        expect(body.allDone).toBe(false);
      }
      expect(await shards()).toBe(start);

      const last = await (await claim(set[set.length - 1].id)).json();
      expect(last.allDone).toBe(true);
      expect(last.reward.shards).toBe(bonus);
      expect(await shards()).toBe(start + bonus);
    });
  }

  it("let an earlier period's unfinished ones lapse, but keep a finished one", async () => {
    const yesterday = new Date(Date.now() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    const lastMonday = new Date(
      new Date(`${periodStart("weekly", today())}T00:00:00Z`).getTime() -
        7 * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const { data: inserted, error } = await admin()
      .from("user_quests")
      .insert([
        {
          user_id: user.userId,
          giver: PIP_KEY,
          quest_id: "pip_songs",
          period: "daily",
          title: "Ten Songs",
          kind: "songs",
          day: yesterday,
          target: 10,
        },
        {
          user_id: user.userId,
          giver: PIP_KEY,
          quest_id: "pip_weekly_artists",
          period: "weekly",
          title: "Twenty-Five Artists",
          kind: "artists",
          day: lastMonday,
          target: 25,
        },
      ])
      .select("id");
    expect(error).toBeNull();
    const ids = (inserted ?? []).map((r) => r.id as string);
    expect(ids).toHaveLength(2);
    const stale = async () =>
      (
        await admin()
          .from("user_quests")
          .select("progress, status")
          .in("id", ids)
      ).data;

    // Lapsed: not shown, and a new song moves only the current ones.
    await play("Teardrop", "Massive Attack");
    expect(
      (await board()).quests.every(
        (q) => q.day === periodStart(q.period, today()),
      ),
    ).toBe(true);
    expect(await stale()).toEqual([
      { progress: 0, status: "active" },
      { progress: 0, status: "active" },
    ]);

    // Finished then and never turned in: still there to turn in.
    await admin()
      .from("user_quests")
      .update({ progress: 1, status: "complete" })
      .in("id", ids);
    const old = (await board()).quests.filter((q) => ids.includes(q.id));
    expect(old.map((q) => q.status)).toEqual(["complete", "complete"]);
    for (const q of old) expect((await claim(q.id)).status).toBe(200);
  });

  it("show quests Pip no longer gives only while one waits to be turned in", async () => {
    const retired = (questId: string, title: string, status: string) => ({
      user_id: user.userId,
      giver: PIP_KEY,
      quest_id: questId,
      period: "daily",
      title,
      kind: "artists",
      day: today(),
      target: 5,
      progress: status === "active" ? 0 : 5,
      status,
    });
    const { error } = await admin()
      .from("user_quests")
      .insert([
        retired("pip_artists", "Five Artists", "claimed"),
        retired("pip_oldie", "Before 1990", "active"),
        retired("pip_new_artist", "Something New", "complete"),
      ]);
    expect(error).toBeNull();

    const { quests } = await board();
    const shown = quests.filter((q) => !QUESTS.some((d) => d.id === q.questId));
    expect(shown.map((q) => [q.questId, q.status])).toEqual([
      ["pip_new_artist", "complete"],
    ]);
    const body = await (await claim(shown[0].id)).json();
    expect(body.reward.coins).toBe(200);
  });
});
