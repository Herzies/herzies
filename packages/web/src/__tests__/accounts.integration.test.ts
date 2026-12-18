/**
 * Accounts and players (00180): a login holds herzies, and a herzie's key
 * (herzies.user_id, the player id) is not the login's id.
 * Requires `npx supabase start` to be running.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as registerHerzie } from "@/app/api/herzie/route";
import { GET as getMe } from "@/app/api/me/route";
import { POST as syncRoute } from "@/app/api/sync/route";
import {
  authenticatedRequest,
  cleanupTestData,
  createTestHerzie,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getUserClient,
  setLocalEnv,
} from "./integration-helpers";

beforeAll(() => {
  setLocalEnv();
});

afterAll(async () => {
  await cleanupTestData();
}, 10000);

const hatch = (accessToken: string, name: string) =>
  registerHerzie(
    authenticatedRequest("/herzie", accessToken, {
      name,
      appearance: { colorScheme: "blue" },
      friendCode: `HERZ-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    }),
  );

const herziesOf = async (accountId: string) => {
  const { data } = await getAdminClient()
    .from("herzies")
    .select("user_id, account_id, name, active")
    .eq("account_id", accountId);
  return data ?? [];
};

describe("a login and its herzie", () => {
  it("keys the first herzie by the login and the next by an id of its own", async () => {
    const { accountId, accessToken } = await createTestUser();
    const tag = Date.now().toString(36);
    const admin = getAdminClient();

    expect((await hatch(accessToken, `First-${tag}`)).status).toBe(201);
    expect(await herziesOf(accountId)).toMatchObject([
      { user_id: accountId, account_id: accountId, active: true },
    ]);

    // Something the first herzie leaves behind.
    const { error: logError } = await admin.from("listen_log").insert({
      user_id: accountId,
      track_name: "Old Song",
      artist_name: "Old Artist",
    });
    expect(logError).toBeNull();

    // The herzie goes and the login stays, as herzies deleted before the app
    // kept one per account did. (Giving up an account takes the login too,
    // and the purge only takes a herzie that isn't the last.)
    const { error: gone } = await admin
      .from("herzies")
      .delete()
      .eq("user_id", accountId);
    expect(gone).toBeNull();

    // No herzie: the answer the app takes as "hatch one", not a stranger's.
    const none = await getMe(
      authenticatedRequest("/me", accessToken, undefined, "GET"),
    );
    expect(none.status).toBe(404);
    expect(await none.json()).toEqual({ error: "Herzie not found" });

    expect((await hatch(accessToken, `Second-${tag}`)).status).toBe(201);
    const [second] = await herziesOf(accountId);
    expect(second).toMatchObject({ account_id: accountId, active: true });
    expect(second.user_id).not.toBe(accountId);

    // The new herzie inherits nothing: the old one's rows went with it.
    const { data: left } = await admin
      .from("listen_log")
      .select("track_name")
      .in("user_id", [accountId, second.user_id]);
    expect(left).toEqual([]);

    // And the login plays as it: /me and sync both find it.
    const me = await getMe(
      authenticatedRequest("/me", accessToken, undefined, "GET"),
    );
    expect((await me.json()).herzie.name).toBe(`Second-${tag}`);

    const sync = await syncRoute(
      authenticatedRequest("/sync", accessToken, {
        nowPlaying: { title: "New Song", artist: "New Artist" },
        minutesListened: 0,
        genres: ["pop"],
      }),
    );
    expect(sync.status).toBe(200);
    expect((await sync.json()).herzie.name).toBe(`Second-${tag}`);
  });

  it("lets a login read its own herzie's rows and nobody else's", async () => {
    const me = await createTestUser();
    const other = await createTestUser();
    await createTestHerzie(me.userId);
    await createTestHerzie(other.userId);

    const { error } = await getAdminClient()
      .from("listen_log")
      .insert([
        { user_id: me.userId, track_name: "Mine", artist_name: "A" },
        { user_id: other.userId, track_name: "Theirs", artist_name: "B" },
      ]);
    expect(error).toBeNull();

    const mine = await getUserClient(me.accessToken)
      .from("listen_log")
      .select("track_name");
    expect(mine.error).toBeNull();
    expect(mine.data).toEqual([{ track_name: "Mine" }]);

    const anon = await getAnonClient().from("listen_log").select("track_name");
    expect(anon.data ?? []).toEqual([]);
  });

  it("keeps accounts and the player lookup away from clients", async () => {
    const me = await createTestUser();
    const other = await createTestUser();
    await createTestHerzie(me.userId);
    await createTestHerzie(other.userId);
    const client = getUserClient(me.accessToken);

    const accounts = await client.from("accounts").select("account_id");
    expect(accounts.data ?? []).toEqual([]);

    const lookup = await client.rpc("active_player", {
      p_account: other.accountId,
    });
    expect(lookup.error).not.toBeNull();
    expect(lookup.data).toBeNull();
  });
});
