/**
 * Integration tests for the band warehouse (00197): copies go in out of a
 * member's bag and come out as the very same copies, a stack is one tile,
 * and who may take from it.
 *
 * Requires: `npx supabase start`
 */
import { randomUUID } from "node:crypto";
import { BAND } from "@herzies/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  api,
  charterBand,
  DAY_MS,
  daysAgo,
  foundBand,
  setRow,
} from "./band-helpers";
import {
  cleanupTestData,
  getAdminClient,
  getUnits,
  seedInventory,
  setLocalEnv,
} from "./integration-helpers";

beforeEach(async () => {
  setLocalEnv();
  await cleanupTestData();
});

afterAll(async () => {
  await cleanupTestData();
});

describe("putting in and taking out", () => {
  it("moves the very copy, upgrade level and all, and logs both moves", async () => {
    const band = await foundBand();
    const [giver, taker] = band.members;
    await api.role(band.kingpin, taker, "executive");
    await seedInventory(
      giver.userId,
      { boombox: 1 },
      {
        levels: { boombox: 3 },
      },
    );
    const [unit] = await getUnits(giver.userId);

    const put = await api.deposit(giver, unit.id);
    expect(put.status).toBe(200);
    expect(put.body.units).toEqual([]);
    expect(put.body.inventory).toEqual({});
    expect(put.body.warehouse).toMatchObject({
      tiles: BAND.warehouseTiles,
      used: 1,
      entries: [
        { id: unit.id, itemId: "boombox", upgradeLevel: 3, quantity: 1 },
      ],
    });
    expect(put.body.band.membership.name).toBe(band.name);
    expect(await getUnits(giver.userId)).toEqual([]);

    const taken = await api.take(taker, unit.id);
    expect(taken.status).toBe(200);
    expect(taken.body.warehouse).toMatchObject({ used: 0, entries: [] });
    expect(taken.body.inventory).toEqual({ boombox: 1 });
    expect(taken.body.units).toMatchObject([
      { id: unit.id, itemId: "boombox", upgradeLevel: 3 },
    ]);
    expect(await getUnits(taker.userId)).toMatchObject([
      { id: unit.id, item_id: "boombox", upgrade_level: 3 },
    ]);

    // Gone from the warehouse: a second taker finds nothing.
    const late = await api.take(band.kingpin, unit.id);
    expect(late.status).toBe(409);
    expect(late.body).toEqual({
      error: "That's no longer in the warehouse",
      reason: "gone",
    });

    const moves = (await api.log(giver, true)).body.entries;
    expect(moves).toMatchObject([
      {
        kind: "withdraw",
        actor: taker.name,
        itemId: "boombox",
        upgradeLevel: 3,
        quantity: 1,
      },
      {
        kind: "deposit",
        actor: giver.name,
        itemId: "boombox",
        upgradeLevel: 3,
        quantity: 1,
      },
    ]);
    // The band's own log has those and the rest.
    const all = (await api.log(giver)).body.entries as { kind: string }[];
    expect(all.map((e) => e.kind)).toEqual([
      "withdraw",
      "deposit",
      "promoted",
      "founded",
      "joined",
      "joined",
    ]);
  });

  it("refuses a worn copy, and a copy that isn't the herzie's", async () => {
    const band = await foundBand();
    const [member, other] = band.members;
    await seedInventory(
      member.userId,
      { boombox: 1 },
      {
        equipped: { ground_left: "boombox" },
      },
    );
    await seedInventory(other.userId, { boombox: 1 });
    const [worn] = await getUnits(member.userId);
    const [theirs] = await getUnits(other.userId);

    const refused = await api.deposit(member, worn.id);
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({
      error: "Take it off first",
      reason: "equipped",
    });

    const notMine = await api.deposit(member, theirs.id);
    expect(notMine.status).toBe(404);
    expect(notMine.body).toEqual({
      error: "That isn't yours",
      reason: "not-owned",
    });

    expect((await api.warehouse(member)).body.warehouse.entries).toEqual([]);
    expect(await getUnits(member.userId)).toMatchObject([
      { id: worn.id, equipped_slot: "ground_left" },
    ]);
    expect(await getUnits(other.userId)).toHaveLength(1);
  });

  it("keeps a stack on one tile, and lets part of it out", async () => {
    const band = await foundBand();
    await seedInventory(band.kingpin.userId, { cd: 5, boombox: 1 });
    const units = await getUnits(band.kingpin.userId);
    const cd = units.find((u) => u.item_id === "cd");
    const boombox = units.find((u) => u.item_id === "boombox");
    if (!cd || !boombox) throw new Error("seed failed");

    const single = await api.deposit(band.kingpin, boombox.id, 2);
    expect(single.status).toBe(400);
    expect(single.body).toEqual({
      error: "That one goes a copy at a time",
      reason: "not-stackable",
    });
    const tooMany = await api.deposit(band.kingpin, cd.id, 6);
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.reason).toBe("not-enough");

    const put = await api.deposit(band.kingpin, cd.id, 5);
    expect(put.status).toBe(200);
    expect(put.body.inventory).toEqual({ boombox: 1 });
    expect(put.body.warehouse.used).toBe(1);
    expect(put.body.warehouse.entries).toMatchObject([
      { itemId: "cd", quantity: 5 },
    ]);
    const entry = put.body.warehouse.entries[0].id as string;

    const more = await api.take(band.kingpin, entry, 6);
    expect(more.status).toBe(409);
    expect(more.body).toEqual({
      error: "There aren't that many left",
      reason: "not-that-many",
    });

    const part = await api.take(band.kingpin, entry, 2);
    expect(part.status).toBe(200);
    expect(part.body.inventory).toEqual({ boombox: 1, cd: 2 });
    expect(part.body.warehouse.used).toBe(1);
    expect(part.body.warehouse.entries).toMatchObject([
      { itemId: "cd", quantity: 3 },
    ]);
    expect((await api.log(band.kingpin, true)).body.entries).toMatchObject([
      { kind: "withdraw", itemId: "cd", quantity: 2 },
      { kind: "deposit", itemId: "cd", quantity: 5 },
    ]);
  });

  it("holds 24 tiles: a copy more is refused, a stack that's there still grows", async () => {
    const band = await foundBand();
    const { error } = await getAdminClient()
      .from("band_warehouse")
      .insert(
        Array.from({ length: BAND.warehouseTiles - 1 }, () => ({
          id: randomUUID(),
          band_id: band.id,
          item_id: "boombox",
          acquired_at: new Date().toISOString(),
        })),
      );
    expect(error).toBeNull();
    await seedInventory(band.kingpin.userId, { cd: 2, boombox: 1 });
    const units = await getUnits(band.kingpin.userId);
    const cds = units.filter((u) => u.item_id === "cd");
    const boombox = units.find((u) => u.item_id === "boombox");
    if (!boombox) throw new Error("seed failed");

    const last = await api.deposit(band.kingpin, cds[0].id);
    expect(last.status).toBe(200);
    expect(last.body.warehouse.used).toBe(BAND.warehouseTiles);

    const over = await api.deposit(band.kingpin, boombox.id);
    expect(over.status).toBe(409);
    expect(over.body).toEqual({
      error: "The warehouse is full",
      reason: "full",
    });
    expect(await getUnits(band.kingpin.userId)).toHaveLength(2);

    const stacked = await api.deposit(band.kingpin, cds[1].id);
    expect(stacked.status).toBe(200);
    expect(stacked.body.warehouse.used).toBe(BAND.warehouseTiles);
    expect(stacked.body.warehouse.entries).toHaveLength(BAND.warehouseTiles);
  });

  it("needs room in the bag: refused, and the copy stays in the warehouse", async () => {
    const band = await foundBand();
    await seedInventory(band.members[0].userId, { boombox: 1 });
    const [unit] = await getUnits(band.members[0].userId);
    await api.deposit(band.members[0], unit.id);
    // A bag is 18 slots, and a boombox doesn't stack.
    await seedInventory(band.kingpin.userId, { boombox: 18 });

    const refused = await api.take(band.kingpin, unit.id);
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({
      error: "Your bag is full",
      reason: "bag-full",
    });
    expect(await getUnits(band.kingpin.userId)).toHaveLength(18);
    expect(
      (await api.warehouse(band.kingpin)).body.warehouse.entries,
    ).toMatchObject([{ id: unit.id }]);
  });

  it("isn't there for a charter", async () => {
    const band = await charterBand({ signers: 1 });
    await seedInventory(band.kingpin.userId, { boombox: 1 });
    const [unit] = await getUnits(band.kingpin.userId);

    expect((await api.warehouse(band.kingpin)).body).toEqual({
      warehouse: null,
    });
    const refused = await api.deposit(band.kingpin, unit.id);
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({
      error: "The band isn't founded yet",
      reason: "charter",
    });
    expect(await getUnits(band.kingpin.userId)).toHaveLength(1);
  });
});

describe("a Rookie at the warehouse", () => {
  it("takes nothing while it's closed, waits three days once it's open", async () => {
    const band = await foundBand();
    const [rookie] = band.members;
    await seedInventory(rookie.userId, { boombox: 1 });
    const [unit] = await getUnits(rookie.userId);
    // Putting in is anyone's.
    expect((await api.deposit(rookie, unit.id)).status).toBe(200);

    const closed = await api.take(rookie, unit.id);
    expect(closed.status).toBe(403);
    expect(closed.body).toEqual({
      error: "Your rank can't do that",
      reason: "rank",
    });
    expect((await api.warehouse(rookie)).body.warehouse).toMatchObject({
      open: false,
      canWithdraw: false,
    });

    // Opening it is the Kingpin's.
    expect((await api.open(rookie, true)).status).toBe(403);
    const opened = await api.open(band.kingpin, true);
    expect(opened.status).toBe(200);
    expect(opened.body.band.membership.openWarehouse).toBe(true);

    const joinedAt = (await api.view(rookie)).body.view.me.joinedAt as string;
    const waitEnds = Date.parse(joinedAt) + BAND.rookieWaitDays * DAY_MS;
    const tooNew = await api.take(rookie, unit.id);
    expect(tooNew.status).toBe(403);
    expect(tooNew.body).toMatchObject({
      error: "New Rookies wait 3 days before taking from the warehouse",
      reason: "too-new",
    });
    expect(Date.parse(tooNew.body.until)).toBe(waitEnds);
    const waiting = (await api.warehouse(rookie)).body.warehouse;
    expect(waiting).toMatchObject({ open: true, canWithdraw: false });
    expect(Date.parse(waiting.waitUntil)).toBe(waitEnds);
    expect(await getUnits(rookie.userId)).toEqual([]);

    await setRow(
      "band_members",
      { user_id: rookie.userId },
      { joined_at: daysAgo(BAND.rookieWaitDays + 1) },
    );
    expect((await api.warehouse(rookie)).body.warehouse.canWithdraw).toBe(true);
    const taken = await api.take(rookie, unit.id);
    expect(taken.status).toBe(200);
    expect(await getUnits(rookie.userId)).toMatchObject([{ id: unit.id }]);

    // Closed again, the three days served don't help.
    await api.deposit(rookie, unit.id);
    await api.open(band.kingpin, false);
    expect((await api.take(rookie, unit.id)).status).toBe(403);
  });
});
