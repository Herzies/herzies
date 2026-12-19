import { describe, expect, it } from "vitest";
import { DICE_TIERS, getItem, type ItemUnit } from "./items.js";
import {
  DICE_COMBINE_COUNT,
  DICE_COMBINES,
  diceCombineOf,
  diceCombinesAffordable,
} from "./void.js";

const dice = (itemId: string, n: number, extra: Partial<ItemUnit> = {}) =>
  Array.from(
    { length: n },
    (_, i): ItemUnit => ({
      id: `${itemId}-${i}`,
      itemId,
      upgradeLevel: 0,
      equippedSlot: null,
      ...extra,
    }),
  );

describe("combining Power Dice", () => {
  it("takes each die into the next one up, and the top one nowhere", () => {
    expect(DICE_COMBINES.map((c) => [c.from, c.into])).toEqual([
      ["power-dice-1", "power-dice-2"],
      ["power-dice-2", "power-dice-3"],
    ]);
    expect(diceCombineOf("power-dice-1")?.into).toBe("power-dice-2");
    expect(diceCombineOf(DICE_TIERS[DICE_TIERS.length - 1].diceItemId)).toBe(
      null,
    );
    expect(diceCombineOf("boombox")).toBe(null);
  });

  it("only ever makes a die that exists, out of one that stacks", () => {
    for (const c of DICE_COMBINES) {
      expect(getItem(c.from)?.dice).toBe(true);
      expect(getItem(c.from)?.stackable).toBe(true);
      expect(getItem(c.into)?.dice).toBe(true);
      expect(c.count).toBe(DICE_COMBINE_COUNT);
    }
  });

  it("is never worth more sold than the dice it took", () => {
    // Else combining and selling would mint coins.
    for (const c of DICE_COMBINES) {
      const spent = (getItem(c.from)?.sellPrice ?? 0) * c.count;
      expect(getItem(c.into)?.sellPrice ?? 0).toBeLessThanOrEqual(spent);
    }
  });

  it("counts whole combines from what's in the bag", () => {
    const [first] = DICE_COMBINES;
    expect(diceCombinesAffordable([], first)).toBe(0);
    expect(diceCombinesAffordable(dice(first.from, 2), first)).toBe(0);
    expect(diceCombinesAffordable(dice(first.from, 3), first)).toBe(1);
    expect(diceCombinesAffordable(dice(first.from, 8), first)).toBe(2);
    // The other loadout's copies aren't in the bag; nor is the next die.
    expect(
      diceCombinesAffordable(
        [
          ...dice(first.from, 2),
          ...dice(first.from, 5, { heldBy: 2 }).map((u) => ({
            ...u,
            id: `held-${u.id}`,
          })),
          ...dice(first.into, 9),
        ],
        first,
      ),
    ).toBe(0);
  });
});
