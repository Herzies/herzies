/**
 * Integration tests for quests (00130, 00174): Pip's dailies are all out
 * every day, started by themselves, move as you listen, and each pays once
 * when turned in; the last of a day's turn-ins brings a Crystal Shard.
 *
 * Requires: `npx supabase start`
 */
import { PIP_KEY } from "@herzies/shared";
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

async function quest(questId: string): Promise<Row> {
  const q = (await board()).quests.find(
    (r) => r.questId === questId && r.day === today(),
  );
  if (!q) throw new Error(`no ${questId}`);
  return q;
}

async function claim(id: string) {
  return claimRoute(
    authenticatedRequest("/quests/claim", user.accessToken, { id }),
  );
}

const today = () => new Date().toISOString().slice(0, 10);

/** Today's quest, made quicker to finish for a test. */
async function retarget(questId: string, target: number) {
  await board();
  await admin()
    .from("user_quests")
    .update({ target })
    .eq("user_id", user.userId)
    .eq("quest_id", questId)
    .eq("day", today());
}

async function heard(artist: string, track = "Old Song") {
  const { error } = await admin()
    .from("listen_log")
    .insert({ user_id: user.userId, track_name: track, artist_name: artist });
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

describe("Pip's dailies", () => {
  it("are all out every day, once", async () => {
    const first = await board();
    expect(
      first.quests.map((q) => [q.questId, q.target, q.status, q.progress]),
    ).toEqual([
      ["pip_new_artist", 1, "active", 0],
      ["pip_songs", 10, "active", 0],
      ["pip_artists", 5, "active", 0],
      ["pip_oldie", 1, "active", 0],
      ["pip_minutes", 30, "active", 0],
    ]);
    expect((await board()).quests.map((q) => q.id)).toEqual(
      first.quests.map((q) => q.id),
    );
  });

  it("don't count an artist you've heard as new, even credited differently", async () => {
    await heard("Daft Punk feat. Pharrell Williams");
    await play("One More Time (Remastered)", "Daft Punk");
    expect((await quest("pip_new_artist")).progress).toBe(0);
  });

  it("finish on a new artist, and pay once on turn-in", async () => {
    await heard("Queen");
    const res = await play("Windowlicker", "Aphex Twin");
    expect(finished(res).join()).toContain('"Something New"');
    expect(finished(res).join()).toContain("Pip");

    const q = await quest("pip_new_artist");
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
      coins: 200,
      items: [{ itemId: "star-candy", quantity: 1 }],
    });
    expect(body.allDone).toBe(false);
    expect(
      body.units.filter((u: { itemId: string }) => u.itemId === "star-candy"),
    ).toHaveLength(1);

    const { data: after } = await admin()
      .from("herzies")
      .select("currency, pending_xp, crystal_shards")
      .eq("user_id", user.userId)
      .single();
    expect(after?.currency).toBe((before?.currency ?? 0) + 200);
    // No shard until all five are in; quests pay no XP.
    expect(after?.crystal_shards).toBe(before?.crystal_shards);
    expect(Number(after?.pending_xp)).toBe(Number(before?.pending_xp));

    expect((await claim(q.id)).status).toBe(409);
    expect((await quest("pip_new_artist")).status).toBe("claimed");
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

  it("count different artists today, a feature credit as its lead", async () => {
    await retarget("pip_artists", 2);
    await play("One", "Band One");
    await play("Two", "Band One feat. Someone");
    expect((await quest("pip_artists")).progress).toBe(1);

    await play("Three", "Band Two");
    expect(await quest("pip_artists")).toMatchObject({
      progress: 2,
      status: "complete",
    });
  });

  it("count listened minutes from when the day's quests began", async () => {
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
  });

  it("pay a Crystal Shard with the last of the day's turn-ins", async () => {
    const { quests } = await board();
    await admin()
      .from("user_quests")
      .update({ status: "complete", progress: 1, target: 1 })
      .eq("user_id", user.userId)
      .eq("day", today());
    const shards = async () => {
      const { data } = await admin()
        .from("herzies")
        .select("crystal_shards")
        .eq("user_id", user.userId)
        .single();
      return Number(data?.crystal_shards ?? 0);
    };
    const start = await shards();

    for (const q of quests.slice(0, -1)) {
      const body = await (await claim(q.id)).json();
      expect(body.allDone).toBe(false);
    }
    expect(await shards()).toBe(start);

    const last = await (await claim(quests[quests.length - 1].id)).json();
    expect(last.allDone).toBe(true);
    expect(last.reward.shards).toBe(1);
    expect(await shards()).toBe(start + 1);
  });

  it("let yesterday's unfinished one lapse, but keep a finished one", async () => {
    const yesterday = new Date(Date.now() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    await admin().from("user_quests").insert({
      user_id: user.userId,
      giver: PIP_KEY,
      quest_id: "pip_new_artist",
      title: "Something New",
      kind: "new_artist",
      day: yesterday,
      target: 1,
    });

    // Lapsed: not shown, and a new artist moves only today's.
    await play("Teardrop", "Massive Attack");
    expect((await board()).quests.every((q) => q.day === today())).toBe(true);
    const { data: row } = await admin()
      .from("user_quests")
      .select("progress, status")
      .eq("user_id", user.userId)
      .eq("day", yesterday)
      .single();
    expect(row).toEqual({ progress: 0, status: "active" });

    // Finished yesterday and never turned in: still there to turn in.
    await admin()
      .from("user_quests")
      .update({ progress: 1, status: "complete" })
      .eq("user_id", user.userId)
      .eq("day", yesterday);
    const old = (await board()).quests.find((q) => q.day === yesterday);
    expect(old?.status).toBe("complete");
    expect((await claim(old?.id ?? "")).status).toBe(200);
  });
});
