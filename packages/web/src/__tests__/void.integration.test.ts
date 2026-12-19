/**
 * Integration tests for 00188: the Void combining Power Dice. Three of one
 * for one of the next, any number of times over in one go, all or nothing;
 * refused when there aren't enough in the bag or no slot for a new stack.
 *
 * Requires: `npx supabase start`
 */

import { BANK_SLOT_COUNT, DICE_COMBINE_COUNT } from "@herzies/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as combineRoute } from "@/app/api/inventory/combine/route";
import {
  authenticatedRequest,
  cleanupTestData,
  createTestHerzie,
  createTestUser,
  getUnits,
  type InventorySpec,
  setLocalEnv,
} from "./integration-helpers";

beforeAll(() => {
  setLocalEnv();
});
afterAll(cleanupTestData, 15000);

async function player(inventory: InventorySpec) {
  const user = await createTestUser();
  await createTestHerzie(user.userId, { inventory_v2: inventory });
  return user;
}

const combine = (token: string, diceItemId: string, times?: number) =>
  combineRoute(
    authenticatedRequest("/inventory/combine", token, { diceItemId, times }),
  );

const count = async (userId: string, itemId: string) =>
  (await getUnits(userId)).filter((u) => u.item_id === itemId).length;

/** Fills every bag slot but `spare` with unstackable cards. */
const crowd = (spare: number): InventorySpec => ({
  boombox: BANK_SLOT_COUNT - spare,
});

describe("combining Power Dice in the Void", () => {
  it("takes three of a die and gives one of the next", async () => {
    const user = await player({ "power-dice-1": DICE_COMBINE_COUNT + 1 });
    const res = await combine(user.accessToken, "power-dice-1");
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ ok: true, item: "power-dice-2", made: 1 });
    expect(json.inventory).toMatchObject({
      "power-dice-1": 1,
      "power-dice-2": 1,
    });
    expect(await count(user.userId, "power-dice-1")).toBe(1);
    expect(await count(user.userId, "power-dice-2")).toBe(1);
  });

  it("combines several times over in one go, and up each grade", async () => {
    const user = await player({ "power-dice-1": DICE_COMBINE_COUNT * 3 });
    const first = await combine(user.accessToken, "power-dice-1", 3);
    expect(first.status).toBe(200);
    expect((await first.json()).made).toBe(3);
    expect(await count(user.userId, "power-dice-1")).toBe(0);
    expect(await count(user.userId, "power-dice-2")).toBe(3);

    const second = await combine(user.accessToken, "power-dice-2");
    expect(second.status).toBe(200);
    expect((await second.json()).item).toBe("power-dice-3");
    expect(await count(user.userId, "power-dice-2")).toBe(0);
    expect(await count(user.userId, "power-dice-3")).toBe(1);
  });

  it("takes nothing when there aren't enough", async () => {
    const user = await player({ "power-dice-1": DICE_COMBINE_COUNT * 2 - 1 });
    const res = await combine(user.accessToken, "power-dice-1", 2);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(
      `That takes ${DICE_COMBINE_COUNT * 2} Power Dice 1 in your bag`,
    );
    expect(await count(user.userId, "power-dice-1")).toBe(
      DICE_COMBINE_COUNT * 2 - 1,
    );
    expect(await count(user.userId, "power-dice-2")).toBe(0);
  });

  it("has nothing to make of the top die, or of what isn't one", async () => {
    const user = await player({ "power-dice-3": 9, boombox: 3 });
    for (const id of ["power-dice-3", "boombox", "not-an-item"]) {
      const res = await combine(user.accessToken, id);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(
        "The Void has nothing to make of that",
      );
    }
    expect(await count(user.userId, "power-dice-3")).toBe(9);
    expect(await count(user.userId, "boombox")).toBe(3);
  });

  it("turns down a count that isn't a whole number of times", async () => {
    const user = await player({ "power-dice-1": 9 });
    for (const times of [0, -1, 1.5, 100]) {
      const res = await combine(user.accessToken, "power-dice-1", times);
      expect(res.status).toBe(400);
    }
    expect(await count(user.userId, "power-dice-1")).toBe(9);
  });

  it("won't start a new stack in a full bag, but swaps one for another", async () => {
    // The dice have the last slot. Four of them: one would be left over,
    // so the new die needs a slot of its own, and there is none.
    const full = await player({
      ...crowd(1),
      "power-dice-1": DICE_COMBINE_COUNT + 1,
    });
    const refused = await combine(full.accessToken, "power-dice-1");
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toBe("Your bag is full");
    expect(await count(full.userId, "power-dice-1")).toBe(
      DICE_COMBINE_COUNT + 1,
    );

    // Exactly three: their stack goes as the new one lands. No growth.
    const swap = await player({
      ...crowd(1),
      "power-dice-1": DICE_COMBINE_COUNT,
    });
    expect((await combine(swap.accessToken, "power-dice-1")).status).toBe(200);
    expect(await count(swap.userId, "power-dice-2")).toBe(1);

    // A stack of the next die there already: nothing grows either.
    const stacked = await player({
      ...crowd(2),
      "power-dice-1": DICE_COMBINE_COUNT + 1,
      "power-dice-2": 1,
    });
    expect((await combine(stacked.accessToken, "power-dice-1")).status).toBe(
      200,
    );
    expect(await count(stacked.userId, "power-dice-2")).toBe(2);
  });
});
