import { describe, expect, it } from "vitest";
import { getItem, ITEMS, NON_DROPPABLE_ITEM_IDS } from "./items.js";
import { totalXpForLevel } from "./leveling.js";
import { TUTORIAL_XP, tutorialFinds } from "./tutorial.js";

/** Everything that can drop, as the attune hands it over. */
const pool = ITEMS.filter(
  (i) => !(NON_DROPPABLE_ITEM_IDS as readonly string[]).includes(i.id),
).map((i) => ({ id: i.id, rarity: i.rarity }));

describe("tutorialFinds", () => {
  it("is a couple of CDs and one uncommon hat a new herzie can wear", () => {
    // Whatever the roll, across the whole range.
    for (const roll of [0, 0.25, 0.5, 0.75, 0.999999, 1]) {
      const finds = tutorialFinds(pool, () => roll);
      expect(finds.filter((id) => id === "cd")).toHaveLength(2);
      const rest = finds.filter((id) => id !== "cd");
      expect(rest).toHaveLength(1);
      const hat = getItem(rest[0]);
      expect(hat).toMatchObject({ equipSlot: "head", rarity: "uncommon" });
      expect(hat?.minStage ?? 1).toBe(1);
      expect(hat?.requiredClass).toBeUndefined();
    }
  });

  it("can give every such hat, and only hats that drop", () => {
    const hats = new Set<string>();
    for (let i = 0; i < 100; i++) {
      hats.add(tutorialFinds(pool, () => i / 100)[2]);
    }
    const droppable = pool
      .filter(
        (p) => p.rarity === "uncommon" && getItem(p.id)?.equipSlot === "head",
      )
      .map((p) => p.id);
    expect([...hats].sort()).toEqual(droppable.sort());
    expect(hats.size).toBeGreaterThan(1);
  });

  it("is just the CDs when no hat can drop", () => {
    expect(tutorialFinds([{ id: "cd", rarity: "common" }])).toEqual([
      "cd",
      "cd",
    ]);
  });
});

describe("TUTORIAL_XP", () => {
  it("levels a new herzie up, once", () => {
    expect(TUTORIAL_XP).toBeGreaterThan(totalXpForLevel(2));
    expect(TUTORIAL_XP).toBeLessThan(totalXpForLevel(3));
  });
});
