/**
 * Deleting a herzie, restoring it, the purge after seven days and what it
 * hands on, and giving up the whole account (00194).
 * Requires `npx supabase start` to be running.
 */
import { type HerzieList, RESTORE_DAYS } from "@herzies/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as searchRoute } from "@/app/api/friends/search/route";
import { POST as deleteRoute } from "@/app/api/herzies/delete/route";
import { POST as restoreRoute } from "@/app/api/herzies/restore/route";
import { POST as hatchRoute, GET as listRoute } from "@/app/api/herzies/route";
import { GET as lookupRoute } from "@/app/api/lookup/route";
import { DELETE as deleteAccountRoute } from "@/app/api/me/route";
import { POST as tradeRoute } from "@/app/api/trade/create/route";
import {
  authenticatedRequest,
  cleanupTestData,
  createBenchedHerzie,
  createTestHerzie,
  createTestUser,
  getAdminClient,
  getAnonClient,
  getUnits,
  seedInventory,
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
const code = () => `HERZ-${tag().toUpperCase()}`;

const get = (path: string, user: TestUser) =>
  authenticatedRequest(path, user.accessToken, undefined, "GET");

const list = async (user: TestUser): Promise<HerzieList> =>
  (await listRoute(get("/herzies", user))).json();

const remove = (user: TestUser, id: string, confirmName: string) =>
  deleteRoute(
    authenticatedRequest("/herzies/delete", user.accessToken, {
      id,
      confirmName,
    }),
  );

const restore = (user: TestUser, id: string) =>
  restoreRoute(
    authenticatedRequest("/herzies/restore", user.accessToken, { id }),
  );

/** One herzie's row, by player id; null once it's gone. */
const rowOf = async (userId: string) => {
  const { data } = await admin()
    .from("herzies")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return data as Record<string, unknown> | null;
};

/** A player with a herzie being played and one benched beside it, named
 * `name`. `benched` is that one's player id and `id` its herzies.id. */
async function withBenched(overrides: Record<string, unknown> = {}) {
  const user = await createTestUser();
  await createTestHerzie(user.userId);
  const name = `Spare-${tag()}`;
  const benched = await createBenchedHerzie(user.accountId, {
    name,
    ...overrides,
  });
  const id = (await rowOf(benched))?.id as string;
  return { user, name, benched, id };
}

/** Puts a herzie's deletion `days` back. */
const deletedSince = (id: string, days: number) =>
  admin()
    .from("herzies")
    .update({ deleted_at: new Date(Date.now() - days * 86400_000) })
    .eq("id", id);

/** Deletes a herzie, `days` ago. */
async function deletedFor(
  user: TestUser,
  id: string,
  name: string,
  days: number,
) {
  expect((await remove(user, id, name)).status).toBe(200);
  await deletedSince(id, days);
}

const purge = async () => {
  const { error } = await admin().rpc("purge_deleted_herzies");
  expect(error).toBeNull();
};

/** A paid order, as the store leaves one once it has been granted. */
const order = (user: TestUser, playerId: string, grant: object) =>
  admin()
    .from("store_orders")
    .insert({
      user_id: user.accountId,
      player_id: playerId,
      product_id: "test",
      stripe_checkout_session_id: `cs_${tag()}${tag()}`,
      status: "completed",
      currency_amount: 0,
      ...grant,
    });

describe("deleting a herzie", () => {
  it("asks for its name, and leaves the one being played alone", async () => {
    const { user, name, benched, id } = await withBenched();
    const playing = (await rowOf(user.userId)) as Record<string, unknown>;

    const wrong = await remove(user, id, name.toLowerCase());
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ reason: "wrong-name" });

    const active = await remove(
      user,
      playing.id as string,
      playing.name as string,
    );
    expect(active.status).toBe(409);
    expect(await active.json()).toMatchObject({ reason: "active" });

    const stranger = await createTestUser();
    await createTestHerzie(stranger.userId);
    expect((await remove(stranger, id, name)).status).toBe(404);
    expect((await rowOf(benched))?.deleted_at).toBeNull();

    const res = await remove(user, id, name);
    expect(res.status).toBe(200);
    const after: HerzieList = await res.json();
    expect(after.herzies.map((h) => h.id)).toEqual([playing.id]);
    expect(after.deleted).toMatchObject([{ id, name }]);
    const days =
      (new Date(after.deleted[0].purgeAt).getTime() - Date.now()) / 86400_000;
    // The same seven days in the database and in what the app says.
    expect(days).toBeGreaterThan(RESTORE_DAYS - 0.1);
    expect(days).toBeLessThanOrEqual(RESTORE_DAYS);
  });

  it("hides it from everyone else and keeps its name taken", async () => {
    const { user, name, benched, id } = await withBenched();
    const friendCode = (await rowOf(benched))?.friend_code as string;
    const other = await createTestUser();
    await createTestHerzie(other.userId, { friend_codes: [friendCode] });

    const found = async () => {
      const search = await (
        await searchRoute(get(`/friends/search?q=${name}`, other))
      ).json();
      const lookup = await (
        await lookupRoute(get(`/lookup?code=${friendCode}`, other))
      ).json();
      const friends = await (
        await lookupRoute(get(`/lookup?codes=${friendCode}`, other))
      ).json();
      const { data: ranks } = await admin().rpc("herzie_ranks", {
        p_user_ids: [benched],
      });
      // As the website's leaderboard reads, signed in as nobody.
      const { data: site } = await getAnonClient()
        .from("herzies")
        .select("name")
        .eq("name", name);
      return {
        search: search.results.length,
        lookup: lookup.herzie !== null,
        friends: friends.herzies.length,
        ranked: (ranks as unknown[]).length,
        site: site?.length,
      };
    };
    expect(await found()).toEqual({
      search: 1,
      lookup: true,
      friends: 1,
      ranked: 1,
      site: 1,
    });

    expect((await remove(user, id, name)).status).toBe(200);
    expect(await found()).toEqual({
      search: 0,
      lookup: false,
      friends: 0,
      ranked: 0,
      site: 0,
    });

    const trade = await tradeRoute(
      authenticatedRequest("/trade/create", other.accessToken, {
        targetFriendCode: friendCode,
      }),
    );
    expect(trade.status).toBe(404);

    // A new herzie can't take the name while the old one can come back.
    await admin()
      .from("herzies")
      .update({ level: 20 })
      .eq("user_id", other.userId);
    const hatch = await hatchRoute(
      authenticatedRequest("/herzies", other.accessToken, {
        name,
        appearance: {},
        friendCode: code(),
      }),
    );
    expect(await hatch.json()).toMatchObject({ reason: "name-taken" });
  });

  it("calls off what others were waiting on it for", async () => {
    const { user, name, benched, id } = await withBenched();
    const other = await createTestUser();
    await createTestHerzie(other.userId);
    const { data: trade } = await admin()
      .from("trades")
      .insert({ initiator_id: other.userId, target_id: benched })
      .select("id")
      .single();
    const { data: request } = await admin()
      .from("friend_requests")
      .insert({ from_user_id: other.userId, to_user_id: benched })
      .select("id")
      .single();
    const { data: listing } = await admin()
      .from("market_listings")
      .insert({
        seller_id: benched,
        item_id: "headphones",
        acquired_at: new Date().toISOString(),
        price: 100,
        fee: 5,
        expires_at: new Date(Date.now() + 86400_000).toISOString(),
      })
      .select("id")
      .single();

    expect((await remove(user, id, name)).status).toBe(200);

    const state = async (table: string, column: string, rowId: string) =>
      (await admin().from(table).select(column).eq("id", rowId).single())
        .data as unknown as Record<string, string>;
    expect(await state("trades", "state", trade?.id)).toEqual({
      state: "cancelled",
    });
    expect(await state("friend_requests", "status", request?.id)).toEqual({
      status: "cancelled",
    });
    expect(await state("market_listings", "status", listing?.id)).toEqual({
      status: "cancelled",
    });
  });
});

describe("restoring a herzie", () => {
  it("brings it back as it was, not being played", async () => {
    // Level 10 opened the slot it comes back into.
    const { user, name, benched, id } = await withBenched({
      level: 10,
      streak_days: 4,
    });
    await deletedFor(user, id, name, 6);

    const res = await restore(user, id);
    expect(res.status).toBe(200);
    const after: HerzieList = await res.json();
    expect(after.deleted).toEqual([]);
    expect(after.herzies).toMatchObject([{ active: true }, { id, name }]);
    expect(await rowOf(benched)).toMatchObject({
      deleted_at: null,
      active: false,
      level: 10,
      streak_days: 4,
    });
  });

  it("needs a free slot", async () => {
    // Level 10 opens a second slot, and no third.
    const { user, name, id } = await withBenched({ level: 10 });
    expect((await remove(user, id, name)).status).toBe(200);
    await createBenchedHerzie(user.accountId);

    const res = await restore(user, id);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "no-slot" });
  });

  it("is over after seven days, and only for the account's own", async () => {
    const { user, name, id } = await withBenched();
    const stranger = await createTestUser();
    await createTestHerzie(stranger.userId);
    await deletedFor(user, id, name, 6);
    expect((await restore(stranger, id)).status).toBe(404);

    await deletedSince(id, 8);
    const late = await restore(user, id);
    expect(late.status).toBe(410);
    expect(await late.json()).toMatchObject({ reason: "expired" });
    expect((await list(user)).deleted).toEqual([]);
  });
});

describe("purging deleted herzies", () => {
  it("waits seven days, then takes the herzie and all that was its", async () => {
    const { user, name, benched, id } = await withBenched({ level: 10 });
    const friendCode = (await rowOf(benched))?.friend_code as string;
    const friend = await createTestUser();
    await createTestHerzie(friend.userId, {
      friend_codes: [friendCode, "HERZ-KEPT00"],
    });

    await deletedFor(user, id, name, 6);
    await purge();
    expect(await rowOf(benched)).not.toBeNull();

    await deletedSince(id, 8);
    await purge();
    expect(await rowOf(benched)).toBeNull();
    expect(await getUnits(benched)).toEqual([]);
    expect((await rowOf(friend.userId))?.friend_codes).toEqual(["HERZ-KEPT00"]);

    // The slot its level opened stays open, and its name is free again.
    const after = await list(user);
    expect(after).toMatchObject({ slots: 2, deleted: [] });
    const { count } = await admin()
      .from("herzies")
      .select("id", { count: "exact", head: true })
      .ilike("name", name);
    expect(count).toBe(0);
  });

  it("hands what was bought for it to the herzie being played", async () => {
    const { user, name, benched, id } = await withBenched({
      emotes: ["wave", "bought-dance"],
      bank_expansions: 2,
      currency: 300,
      // Two copies, one of them upgraded and worn: one was bought.
      inventory_v2: { headphones: 2, cd: 3 },
      equipped: { head: "headphones" },
      item_upgrades: { headphones: 2 },
    });
    await admin()
      .from("herzies")
      .update({ emotes: ["wave"], bank_expansions: 1, currency: 50 })
      .eq("user_id", user.userId);
    await order(user, benched, { grant_emote_id: "bought-dance" });
    await order(user, benched, { grant_bank_expansions: 2 });
    await order(user, benched, { grant_item_id: "headphones" });
    // More coins bought than it has left: what's left moves.
    await order(user, benched, { currency_amount: 500 });

    await deletedFor(user, id, name, 8);
    await purge();

    expect(await rowOf(user.userId)).toMatchObject({
      emotes: ["wave", "bought-dance"],
      bank_expansions: 3,
      currency: 350,
    });
    const units = (await getUnits(user.userId)).filter(
      (u) => u.item_id === "headphones",
    );
    expect(units).toMatchObject([{ upgrade_level: 2, equipped_slot: null }]);

    // The orders follow the goods, for the next time.
    const { data: orders } = await admin()
      .from("store_orders")
      .select("player_id")
      .eq("user_id", user.accountId);
    expect(orders?.map((o) => o.player_id)).toEqual(Array(4).fill(user.userId));
  });

  it("puts a bought item on the ground when the bag is full", async () => {
    const { user, name, benched, id } = await withBenched({
      inventory_v2: { "witch-hat": 1 },
    });
    // Eighteen slots, each taken by a copy that doesn't stack.
    await seedInventory(user.userId, { headphones: 18 });
    await order(user, benched, { grant_item_id: "witch-hat" });

    await deletedFor(user, id, name, 8);
    await purge();

    expect(
      (await getUnits(user.userId)).filter((u) => u.item_id === "witch-hat"),
    ).toEqual([]);
    const { data: ground } = await admin()
      .from("pending_drops")
      .select("item_id")
      .eq("user_id", user.userId);
    expect(ground).toEqual([{ item_id: "witch-hat" }]);
  });
});

describe("giving up the account", () => {
  it("does nothing unless asked for by name", async () => {
    const user = await createTestUser();
    await createTestHerzie(user.userId);

    const res = await deleteAccountRoute(
      authenticatedRequest("/me", user.accessToken, {}, "DELETE"),
    );
    expect(res.status).toBe(400);
    expect(await rowOf(user.userId)).not.toBeNull();
  });

  it("removes every herzie, the login, and itself from friends' lists", async () => {
    const { user, name, benched, id } = await withBenched();
    const other = await createBenchedHerzie(user.accountId);
    expect((await remove(user, id, name)).status).toBe(200);
    const codes = await Promise.all(
      [user.userId, benched, other].map(
        async (player) => (await rowOf(player))?.friend_code as string,
      ),
    );
    const friend = await createTestUser();
    await createTestHerzie(friend.userId, {
      friend_codes: [...codes, "HERZ-KEPT00"],
    });
    await order(user, user.userId, { currency_amount: 500 });

    const res = await deleteAccountRoute(
      authenticatedRequest(
        "/me",
        user.accessToken,
        { confirm: "DELETE" },
        "DELETE",
      ),
    );
    expect(res.status).toBe(200);

    const { count } = await admin()
      .from("herzies")
      .select("id", { count: "exact", head: true })
      .eq("account_id", user.accountId);
    expect(count).toBe(0);
    const { data: account } = await admin()
      .from("accounts")
      .select("account_id")
      .eq("account_id", user.accountId);
    expect(account).toEqual([]);
    const { data: login } = await admin().auth.admin.getUserById(
      user.accountId,
    );
    expect(login.user).toBeNull();
    expect((await rowOf(friend.userId))?.friend_codes).toEqual(["HERZ-KEPT00"]);

    // What was paid stays on record, under no login.
    const { data: orders } = await admin()
      .from("store_orders")
      .select("user_id, currency_amount")
      .eq("currency_amount", 500)
      .is("user_id", null);
    expect(orders?.length).toBeGreaterThanOrEqual(1);
  });
});
