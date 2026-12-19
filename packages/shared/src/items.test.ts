import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import itemIconGrids from "./card/item-icon-grids.json" with { type: "json" };
import { CLASS_IDS, type HerzieClass } from "./classes.js";
import {
  applyEquip,
  applyItemUpgrade,
  applySell,
  BANK_EXPANSION_SLOTS,
  BANK_SLOT_COUNT,
  type BankItemLookup,
  BOSS_BONUS_DROPS,
  BOSS_ONLY_ITEM_IDS,
  bankCapacity,
  bankSlotsUsed,
  bankTiles,
  bestUnitOf,
  bossDamagePerMinute,
  bossLootWeights,
  DECK_SLOT_GROUPS,
  DECK_TOTAL_SLOTS,
  DICE_TIERS,
  DROP_LEVEL_FALLOFF,
  DROP_UPGRADE_ODDS,
  dropLevelFactor,
  EQUIP_SLOT_LABELS,
  EQUIP_SLOTS,
  EQUIPPED_SLOTS,
  equippedItemIds,
  filterDroppablePool,
  findEquippedSlot,
  formatStat,
  formatStatBonus,
  getHerzieStats,
  getHerzieStatsFromUnits,
  getItem,
  getItemCategory,
  getItemSet,
  getItemType,
  growsBagPastCapacity,
  HALLOWEEN_DROP_WINDOW,
  HIT_BASE,
  HIT_SPREAD,
  hasRoomFor,
  hitDamage,
  ITEM_DROP_WEIGHT_OVERRIDES,
  ITEM_SETS,
  ITEMS,
  type ItemDef,
  type ItemUnit,
  isBankFull,
  isInBag,
  isInDropWindow,
  isModifierEquipped,
  isUpgradableItem,
  itemDropLevel,
  MAX_DROP_UPGRADE_LEVEL,
  MAX_ITEM_UPGRADE_LEVEL,
  MAX_MODIFIERS,
  MAX_MOVE_SPEED,
  NON_DROPPABLE_ITEM_IDS,
  normalizeEquipped,
  normalizeUnits,
  pickPlainestUnitIds,
  pickWeightedDrop,
  RARITY_DROP_WEIGHTS,
  RARITY_LUCK_WEIGHT_BONUS,
  type Rarity,
  requiredDiceForLevel,
  rollDropUpgradeLevel,
  rollSeasonalBonusDrops,
  SAFETY_PICK_ID,
  shownStatKeys,
  unitsBestFirst,
  unitsPlainestFirst,
  unitsToEquipped,
  unitsToInventory,
  upgradeSuccessChance,
  withStatPoints,
} from "./items.js";
import { STAT_TUNING, timingCritChance } from "./stats.js";
import { TOWN_SPRINT_SPEED } from "./town-net.js";
import { WILDS_BITS, WILDS_RECIPES } from "./wilds-loot.js";

/** A unit with sensible defaults, so a test only states what it cares about. */
const unit = (
  id: string,
  itemId: string,
  upgradeLevel = 0,
  equippedSlot: ItemUnit["equippedSlot"] = null,
): ItemUnit => ({ id, itemId, upgradeLevel, equippedSlot });

describe("color equip slot", () => {
  it("is a catalog category", () => {
    expect(EQUIP_SLOTS).toContain("color");
  });

  it("is a storable equipped slot", () => {
    expect(EQUIPPED_SLOTS).toContain("color");
  });

  it("survives normalizeEquipped", () => {
    expect(normalizeEquipped({ color: "prism", head: "headphones" })).toEqual({
      color: "prism",
      head: "headphones",
    });
  });

  it("is discoverable by item id", () => {
    expect(findEquippedSlot({ color: "prism" }, "prism")).toBe("color");
  });

  it("counts toward equipped item ids", () => {
    expect(equippedItemIds({ color: "prism" })).toEqual(["prism"]);
  });
});

describe("prism", () => {
  const prism = getItem("prism");

  it("exists in the catalog", () => {
    expect(prism).toBeDefined();
  });

  it("matches the database row", () => {
    expect(prism).toMatchObject({
      id: "prism",
      name: "Prismatic Surrenderer",
      rarity: "uncommon",
      equipable: true,
      equipSlot: "color",
    });
  });

  it("is not stackable", () => {
    expect(prism?.stackable).toBeFalsy();
  });

  it("has renderable card art", () => {
    expect(prism?.frames.length).toBeGreaterThan(0);
    for (const frame of prism?.frames ?? []) {
      expect(frame.length).toBeGreaterThan(0);
    }
  });

  it("renders colour in its card art", () => {
    // The gradient should emit more than one distinct hue.
    const hues = new Set(
      (prism?.frames[0].join("") ?? "").match(/#[0-9A-Fa-f]{6}/g) ?? [],
    );
    expect(hues.size).toBeGreaterThan(2);
  });
});

describe("getItemType", () => {
  it("classifies color-slot items as skins", () => {
    expect(getItemType({ equipable: true, equipSlot: "color" })).toBe("skin");
  });

  it("classifies modifier-slot items as modifiers", () => {
    expect(
      getItemType({
        equipable: true,
        equipSlot: "modifier",
        modifier: { label: "Exp boost", tooltip: "2% per song hunt won" },
      }),
    ).toBe("modifier");
  });

  it("classifies head/face/body items as equipables", () => {
    expect(getItemType({ equipable: true, equipSlot: "head" })).toBe(
      "equipable",
    );
  });

  it("classifies scenery-slot items as scenery cards", () => {
    expect(getItemType({ equipable: true, equipSlot: "scenery" })).toBe(
      "sceneryCard",
    );
  });

  it("classifies non-modifier ground-slot items as accessories", () => {
    expect(getItemType({ equipable: true, equipSlot: "ground" })).toBe(
      "accessory",
    );
  });

  it("classifies non-equipable items as artefacts", () => {
    expect(getItemType({})).toBe("artefact");
  });

  it("good-eye-sniper is a modifier", () => {
    expect(getItemType(getItem("good-eye-sniper")!)).toBe("modifier");
  });

  it("classifies dice items as dice, ahead of the equipable fields", () => {
    expect(getItemType({ dice: true })).toBe("dice");
  });

  it("power-dice-1 is a dice, stackable, statted, and not equipable", () => {
    const item = getItem("power-dice-1");
    expect(getItemType(item!)).toBe("dice");
    expect(item?.stackable).toBe(true);
    expect(item?.equipable).toBeFalsy();
    expect(item?.stats).toBeUndefined();
  });
});

describe("modifier slot", () => {
  it("is a catalog category", () => {
    expect(EQUIP_SLOTS).toContain("modifier");
  });

  it("is not one of the single-value equipped slots", () => {
    expect(EQUIPPED_SLOTS).not.toContain("modifier");
  });

  it("good-eye-sniper equips into the modifier slot, not ground", () => {
    expect(getItem("good-eye-sniper")).toMatchObject({ equipSlot: "modifier" });
  });

  it("accumulates multiple ids rather than overwriting", () => {
    const equipped = normalizeEquipped({ modifier: ["a"] });
    equipped.modifier = [...(equipped.modifier ?? []), "b"];
    expect(equipped.modifier).toEqual(["a", "b"]);
  });

  it("survives normalizeEquipped as an array", () => {
    expect(normalizeEquipped({ modifier: ["good-eye-sniper"] })).toEqual({
      modifier: ["good-eye-sniper"],
    });
  });

  it("coerces a legacy scalar modifier value into a one-element array", () => {
    expect(normalizeEquipped({ modifier: "good-eye-sniper" })).toEqual({
      modifier: ["good-eye-sniper"],
    });
  });

  it("counts every modifier id toward equipped item ids", () => {
    expect(
      equippedItemIds({ head: "headphones", modifier: ["a", "b"] }),
    ).toEqual(["headphones", "a", "b"]);
  });

  it("is discoverable via isModifierEquipped", () => {
    expect(
      isModifierEquipped({ modifier: ["good-eye-sniper"] }, "good-eye-sniper"),
    ).toBe(true);
    expect(isModifierEquipped({ modifier: ["good-eye-sniper"] }, "other")).toBe(
      false,
    );
    expect(isModifierEquipped({}, "good-eye-sniper")).toBe(false);
  });
});

describe("spirit-orb", () => {
  const spiritOrb = getItem("spirit-orb");

  it("exists in the catalog as a spirit", () => {
    expect(spiritOrb).toMatchObject({
      id: "spirit-orb",
      equipable: true,
      equipSlot: "spirit",
    });
    expect(getItemType(spiritOrb as ItemDef)).toBe("spirit");
  });

  it("has renderable card art", () => {
    expect(spiritOrb?.frames.length).toBeGreaterThan(0);
    for (const frame of spiritOrb?.frames ?? []) {
      expect(frame.length).toBeGreaterThan(0);
    }
  });

  it("is excluded from the world-drop pool (store-only)", () => {
    expect(NON_DROPPABLE_ITEM_IDS).toContain("spirit-orb");
  });
});

describe("NON_DROPPABLE_ITEM_IDS", () => {
  it("excludes first-edition, per 'any card but first edition can drop'", () => {
    expect(NON_DROPPABLE_ITEM_IDS).toContain("first-edition");
  });

  it("only references real catalog ids", () => {
    for (const id of NON_DROPPABLE_ITEM_IDS) {
      expect(getItem(id)).toBeDefined();
    }
  });
});

describe("seasonal drop windows", () => {
  const on = (iso: string) => new Date(`${iso}T12:00:00Z`);
  const halloween = { dropWindow: HALLOWEEN_DROP_WINDOW };

  it("lets an item without a window drop any day", () => {
    expect(isInDropWindow({}, on("2026-03-01"))).toBe(true);
  });

  it("opens and closes on the window's days, inclusive", () => {
    expect(isInDropWindow(halloween, on("2026-10-16"))).toBe(false);
    expect(isInDropWindow(halloween, on("2026-10-17"))).toBe(true);
    expect(isInDropWindow(halloween, on("2026-10-31"))).toBe(true);
    expect(isInDropWindow(halloween, on("2026-11-02"))).toBe(true);
    expect(isInDropWindow(halloween, on("2026-11-03"))).toBe(false);
  });

  it("handles a window that wraps the new year", () => {
    const winter = { dropWindow: { from: [12, 20], to: [1, 5] } as const };
    expect(isInDropWindow(winter, on("2026-12-25"))).toBe(true);
    expect(isInDropWindow(winter, on("2027-01-03"))).toBe(true);
    expect(isInDropWindow(winter, on("2026-06-01"))).toBe(false);
  });

  it("keeps out-of-season items out of the drop pool", () => {
    const rows = [
      { id: "headphones", rarity: "uncommon" },
      { id: "trick-or-treat", rarity: "common" },
    ];
    const ids = (now: Date | null) =>
      filterDroppablePool(rows, now).map((r) => r.id);
    expect(ids(on("2026-06-01"))).toEqual(["headphones"]);
    expect(ids(on("2026-10-31"))).toEqual(["headphones", "trick-or-treat"]);
    // Debug tooling ignores the season.
    expect(ids(null)).toEqual(["headphones", "trick-or-treat"]);
  });

  it("makes the Treat a common, stackable, unworn Halloween drop", () => {
    expect(getItem("trick-or-treat")).toMatchObject({
      name: "Treat",
      rarity: "common",
      stackable: true,
      dropWindow: HALLOWEEN_DROP_WINDOW,
    });
    expect(getItem("trick-or-treat")?.equipable).toBeFalsy();
    expect(getItem("trick-or-treat")?.stats).toBeUndefined();
    // It drops from its own roll, never the weighted pool.
    expect(NON_DROPPABLE_ITEM_IDS).toContain("trick-or-treat");
  });

  it("only sells the rest of the Halloween set for treats", () => {
    for (const id of ["witch-hat", "fangs", "pumpkin-spice", "blood-moon"]) {
      expect(getItem(id)?.dropWindow).toBeUndefined();
      expect(NON_DROPPABLE_ITEM_IDS).toContain(id);
    }
  });

  it("rolls the Treat as a bonus drop only inside the window", () => {
    expect(rollSeasonalBonusDrops(on("2026-10-25"), () => 0)).toEqual([
      "trick-or-treat",
    ]);
    // The roll is a 1-in-3 coin toss.
    expect(rollSeasonalBonusDrops(on("2026-10-25"), () => 0.34)).toEqual([]);
    expect(rollSeasonalBonusDrops(on("2026-06-01"), () => 0)).toEqual([]);
  });

  it("sells Herman for money only, outside any drop window", () => {
    const herman = getItem("ghost");
    expect(herman).toMatchObject({
      name: "Herman",
      rarity: "legendary",
      equipSlot: "spirit",
    });
    expect(herman?.dropWindow).toBeUndefined();
    expect(NON_DROPPABLE_ITEM_IDS).toContain("ghost");
  });

  it("has no Jack and no Haunted set any more", () => {
    expect(getItem("jack-o-lantern")).toBeUndefined();
    expect(getItemSet("witch-hat")).toBeUndefined();
  });

  it("gives the luck cosmetics their luck", () => {
    expect(getItem("witch-hat")?.rarity).toBe("rare");
    expect(getHerzieStats({ head: "witch-hat" }).luck).toBe(10);
    expect(getHerzieStats({ face: "fangs" }).luck).toBe(5);
    expect(getHerzieStats({ body: "gold-chain" }).luck).toBe(10);
    expect(getHerzieStats({ body: "pearl-necklace" }).luck).toBe(5);
    expect(getHerzieStats({ body: "bowtie" }).luck).toBe(5);
    for (const id of ["fabulous-fabian", "fyllings-fedora"]) {
      const item = getItem(id);
      expect(item?.rarity).toBe("rare");
      expect(item?.stats?.luck).toBe(10);
      // Drop-only: in the listening pool and boss loot, never in a shop.
      expect(NON_DROPPABLE_ITEM_IDS).not.toContain(id);
      expect(bossLootWeights().map((w) => w.itemId)).toContain(id);
    }
    expect(getHerzieStats({ head: "fyllings-fedora" }).luck).toBe(10);
  });

  it("names the Fabulous Fabian (FF) range and gives each piece +10 luck", () => {
    expect(getItem("fabulous-fabian")?.name).toBe("FF Hat");
    const range = [
      ["ff-sneakers-black", "FF Sneakers", "feet"],
      ["ff-cloak-black", "FF Cloak", "back"],
      ["ff-pearls-marble", "FF Pearls", "body"],
      ["ff-shades", "FF Shades", "face"],
      ["ff-pink", "FF Pink", "color"],
    ] as const;
    for (const [id, name, slot] of range) {
      const item = getItem(id);
      expect(item?.name).toBe(name);
      expect(item?.rarity).toBe("rare");
      expect(item?.equipSlot).toBe(slot);
      expect(getHerzieStats({ [slot]: id }).luck).toBe(10);
      // Drop-only, like the hat.
      expect(NON_DROPPABLE_ITEM_IDS).not.toContain(id);
      expect(bossLootWeights().map((w) => w.itemId)).toContain(id);
    }
  });

  it("rounds out Fylling's range, +10 luck each and drop-only", () => {
    const range = [
      ["fyllings-necktie", "Fylling's Necktie", "body"],
      ["fyllings-loafers", "Fylling's Loafers", "feet"],
      ["fyllings-cape", "Fylling's Cape", "back"],
      ["fyllings-monocle", "Fylling's Monocle", "face"],
      ["fyllings-black", "Fylling's Black", "color"],
    ] as const;
    for (const [id, name, slot] of range) {
      const item = getItem(id);
      expect(item?.name).toBe(name);
      expect(item?.rarity).toBe("rare");
      expect(item?.equipSlot).toBe(slot);
      expect(getHerzieStats({ [slot]: id }).luck).toBe(10);
      expect(NON_DROPPABLE_ITEM_IDS).not.toContain(id);
      expect(bossLootWeights().map((w) => w.itemId)).toContain(id);
    }
  });

  it("makes the Sailor's Starter Pack an uncommon face piece, +10 luck, drop-only", () => {
    const item = getItem("sailors-starter-pack");
    expect(item?.name).toBe("Sailor's Starter Pack");
    expect(item?.rarity).toBe("uncommon");
    expect(item?.equipSlot).toBe("face");
    expect(getHerzieStats({ face: "sailors-starter-pack" }).luck).toBe(10);
    expect(NON_DROPPABLE_ITEM_IDS).not.toContain("sailors-starter-pack");
    expect(bossLootWeights()).toContainEqual({
      itemId: "sailors-starter-pack",
      weight: 225,
      level: 1,
      upgradable: true,
    });
  });

  it("adds the Fabulous Fabian set's +10 luck only with all six worn", () => {
    const full = {
      head: "fabulous-fabian",
      face: "ff-shades",
      body: "ff-pearls-marble",
      back: "ff-cloak-black",
      feet: "ff-sneakers-black",
      color: "ff-pink",
    };
    const set = getItemSet("ff-pink");
    expect(set?.itemIds).toHaveLength(6);
    expect(set?.bonus).toEqual({ luck: 10 });
    // Six pieces at +10 each, and the set's own +10.
    expect(getHerzieStats(full).luck).toBe(70);
    const { feet: _, ...short } = full;
    expect(getHerzieStats(short).luck).toBe(50);
    // The same from the units (what the servers read).
    const units = Object.entries(full).map(([slot, itemId], i) => ({
      id: `u${i}`,
      itemId,
      upgradeLevel: 0,
      equippedSlot: slot,
    })) as unknown as ItemUnit[];
    expect(getHerzieStatsFromUnits(units).luck).toBe(70);
    expect(
      getHerzieStatsFromUnits(units.filter((u) => u.itemId !== "ff-pink")).luck,
    ).toBe(60 - 10);
  });

  it("puts Eivind's Evasive Pair on the feet, +20% move speed", () => {
    const item = getItem("eivinds-evasive-pair");
    expect(item?.rarity).toBe("mythic");
    expect(item?.equipSlot).toBe("feet");
    expect(item?.minStage).toBe(3);
    expect(item && getItemType(item)).toBe("shoes");
    expect(DECK_SLOT_GROUPS.find((g) => g.label === "Feet")?.slots).toEqual([
      "feet",
    ]);
    expect(getHerzieStats({ feet: "eivinds-evasive-pair" }).moveSpeed).toBe(20);
    // With the Tailwind Cloak, the two add up.
    expect(
      getHerzieStats({ feet: "eivinds-evasive-pair", back: "tailwind-cloak" })
        .moveSpeed,
    ).toBe(28);
    // Drop-only: in the listening pool and boss loot, never in a shop.
    expect(NON_DROPPABLE_ITEM_IDS).not.toContain("eivinds-evasive-pair");
    expect(bossLootWeights().map((w) => w.itemId)).toContain(
      "eivinds-evasive-pair",
    );
  });

  it("puts Eivind's Wings on the back as mythic boss loot", () => {
    const item = getItem("eivinds-wings");
    expect(item?.rarity).toBe("mythic");
    expect(item?.equipSlot).toBe("back");
    expect(item?.minStage).toBe(3);
    expect(NON_DROPPABLE_ITEM_IDS).not.toContain("eivinds-wings");
    expect(bossLootWeights().map((w) => w.itemId)).toContain("eivinds-wings");
  });

  it("puts Eivind's Halo on the head as mythic boss loot, +20 luck", () => {
    const item = getItem("eivinds-halo");
    expect(item?.rarity).toBe("mythic");
    expect(item?.equipSlot).toBe("head");
    expect(item?.minStage).toBe(2);
    expect(getHerzieStats({ head: "eivinds-halo" }).luck).toBe(20);
    expect(NON_DROPPABLE_ITEM_IDS).not.toContain("eivinds-halo");
    expect(bossLootWeights().map((w) => w.itemId)).toContain("eivinds-halo");
  });

  it("makes the shoes, wings and halo Eivind's set: +10 luck with all three", () => {
    const set = getItemSet("eivinds-halo");
    expect(set?.itemIds).toEqual([
      "eivinds-evasive-pair",
      "eivinds-wings",
      "eivinds-halo",
    ]);
    expect(getHerzieStats({ back: "eivinds-wings" }).luck).toBe(15);
    // Two of the three: their own stats, no set bonus.
    const two = getHerzieStats({
      feet: "eivinds-evasive-pair",
      back: "eivinds-wings",
    });
    expect(two.moveSpeed).toBe(25);
    expect(two.luck).toBe(15);
    const all = getHerzieStats({
      feet: "eivinds-evasive-pair",
      back: "eivinds-wings",
      head: "eivinds-halo",
    });
    expect(all.moveSpeed).toBe(25);
    // The wings' 15, the halo's 20, and the set's 10.
    expect(all.luck).toBe(45);
  });
});

describe("pickWeightedDrop", () => {
  const candidates: { id: string; rarity: Rarity }[] = [
    { id: "a", rarity: "common" },
    { id: "b", rarity: "uncommon" },
    { id: "c", rarity: "rare" },
    { id: "d", rarity: "legendary" },
  ];

  it("returns undefined for an empty pool", () => {
    expect(pickWeightedDrop([])).toBeUndefined();
  });

  it("picks the first (heaviest) candidate when rng returns 0", () => {
    expect(pickWeightedDrop(candidates, { rng: () => 0 })?.id).toBe("a");
  });

  it("picks the last candidate when rng returns just under 1", () => {
    expect(pickWeightedDrop(candidates, { rng: () => 0.999999 })?.id).toBe("d");
  });

  it("skews toward common over legendary across many rolls", () => {
    let commonCount = 0;
    let legendaryCount = 0;
    for (let i = 0; i < 10_000; i++) {
      const picked = pickWeightedDrop(candidates);
      if (picked?.rarity === "common") commonCount++;
      if (picked?.rarity === "legendary") legendaryCount++;
    }
    expect(commonCount).toBeGreaterThan(legendaryCount);
  });

  it("weight table orders common > uncommon > rare > legendary", () => {
    expect(RARITY_DROP_WEIGHTS.common).toBeGreaterThan(
      RARITY_DROP_WEIGHTS.uncommon,
    );
    expect(RARITY_DROP_WEIGHTS.uncommon).toBeGreaterThan(
      RARITY_DROP_WEIGHTS.rare,
    );
    expect(RARITY_DROP_WEIGHTS.rare).toBeGreaterThan(
      RARITY_DROP_WEIGHTS.legendary,
    );
  });

  it("never picks a non-droppable item when the caller filters the pool first", () => {
    const nonDroppable: readonly string[] = NON_DROPPABLE_ITEM_IDS;
    const pool = ITEMS.filter((item) => !nonDroppable.includes(item.id));
    for (let i = 0; i < 500; i++) {
      const picked = pickWeightedDrop(pool);
      expect(nonDroppable).not.toContain(picked?.id);
    }
  });

  it("favors CD well above the heaviest rarity weight", () => {
    expect(ITEM_DROP_WEIGHT_OVERRIDES.cd).toBeGreaterThan(
      RARITY_DROP_WEIGHTS.common,
    );
  });

  it("picks CD far more often than any other single item in the full pool", () => {
    const nonDroppable: readonly string[] = NON_DROPPABLE_ITEM_IDS;
    const pool = ITEMS.filter((item) => !nonDroppable.includes(item.id));
    const counts: Record<string, number> = {};
    for (let i = 0; i < 10_000; i++) {
      const picked = pickWeightedDrop(pool);
      if (picked) counts[picked.id] = (counts[picked.id] ?? 0) + 1;
    }
    const cdCount = counts.cd ?? 0;
    for (const [id, count] of Object.entries(counts)) {
      if (id === "cd") continue;
      expect(cdCount).toBeGreaterThan(count);
    }
  });

  it("luck shifts the pick toward the rarer candidate at a fixed rng boundary", () => {
    const pool: { id: string; rarity: Rarity }[] = [
      { id: "common-thing", rarity: "common" },
      { id: "rare-thing", rarity: "rare" },
    ];
    // weight totals: luck 0 -> 1000 + 25 = 1025, boundary at 1000/1025 ≈ 0.97561
    // luck 10 -> 1000 + 25*1.15 = 1028.75, boundary at 1000/1028.75 ≈ 0.97205
    // 0.974 sits between the two boundaries: common at luck 0, rare at luck 10.
    expect(pickWeightedDrop(pool, { rng: () => 0.974 })?.id).toBe(
      "common-thing",
    );
    expect(pickWeightedDrop(pool, { luck: 10, rng: () => 0.974 })?.id).toBe(
      "rare-thing",
    );
  });

  it("never lets luck touch cd's odds (common rarity has a zero luck bonus)", () => {
    expect(RARITY_LUCK_WEIGHT_BONUS.common).toBe(0);
  });
});

/** The items rows 00182 raised to stage 3: every pair of shoes. */
const SHOES_RAISED_IN_00182 = new Set(
  [
    ...(readFileSync(
      new URL(
        "../../../supabase/migrations/00182_level_gated_drops.sql",
        import.meta.url,
      ),
      "utf8",
    )
      .match(/SET min_stage = 3\s+WHERE id IN \(([^)]*)\)/)?.[1]
      .matchAll(/'([a-z0-9-]+)'/g) ?? []),
  ].map(([, id]) => id),
);

describe("level-gated drops", () => {
  it("drops an item at the level its card asks of the wearer", () => {
    expect(itemDropLevel(getItem("pearl-necklace"))).toBe(25);
    expect(itemDropLevel(getItem("groove-cap"))).toBe(10);
    expect(itemDropLevel(getItem("cd"))).toBe(1);
  });

  it("makes every pair of shoes a level-25 item, to wear as to drop", () => {
    const shoes = ITEMS.filter((i) => i.equipSlot === "feet");
    for (const item of shoes) {
      expect(item.minStage, item.id).toBe(3);
      expect(itemDropLevel(item), item.id).toBe(25);
    }
    // The items rows equip_unit checks agree.
    expect([...SHOES_RAISED_IN_00182].sort()).toEqual(
      shoes.map((i) => i.id).sort(),
    );
  });

  it("all but never drops a level-25 item for a level-1 herzie", () => {
    expect(dropLevelFactor(25, 1)).toBeLessThan(0.01);
  });

  it("holds back softly: a few levels short still finds one now and then", () => {
    expect(dropLevelFactor(25, 20)).toBeGreaterThan(0.25);
  });

  it("drops an item at full odds from its level on", () => {
    expect(dropLevelFactor(25, 25)).toBe(1);
    expect(dropLevelFactor(25, 48)).toBe(1);
  });

  it("holds the pick to the herzie's level, and nothing back without one", () => {
    const pool: { id: string; rarity: Rarity }[] = [
      { id: "cd", rarity: "common" },
      { id: "pearl-necklace", rarity: "uncommon" },
    ];
    // Weights 4000 / 150: the necklace holds the top 150 / 4150 ≈ 3.6% of
    // the roll at level 25, and 0.24 / 4000.24 ≈ 0.006% at level 1.
    const rng = () => 0.99;
    expect(pickWeightedDrop(pool, { level: 25, rng })?.id).toBe(
      "pearl-necklace",
    );
    expect(pickWeightedDrop(pool, { level: 1, rng })?.id).toBe("cd");
    expect(pickWeightedDrop(pool, { rng })?.id).toBe("pearl-necklace");
  });
});

describe("bank capacity", () => {
  it("counts a stackable item as one slot regardless of quantity", () => {
    expect(bankSlotsUsed({ cd: 12 }, {})).toBe(1);
  });

  it("counts a non-stackable item as one slot per unit owned", () => {
    expect(bankSlotsUsed({ headphones: 3 }, {})).toBe(3);
  });

  it("frees the slot for whichever unit is currently equipped", () => {
    expect(bankSlotsUsed({ headphones: 3 }, { head: "headphones" })).toBe(2);
    expect(bankSlotsUsed({ prism: 1 }, { color: "prism" })).toBe(0);
  });

  it("ignores items owned with a non-positive quantity", () => {
    expect(bankSlotsUsed({ cd: 0, headphones: -1 }, {})).toBe(0);
  });

  it("is full only once every slot is spoken for", () => {
    const inventory = {
      cd: 1,
      "first-edition": 1,
      headphones: BANK_SLOT_COUNT - 2,
    };
    expect(bankSlotsUsed(inventory, {})).toBe(BANK_SLOT_COUNT);
    expect(isBankFull(inventory, {}, BANK_SLOT_COUNT)).toBe(true);
    expect(
      isBankFull(
        { ...inventory, headphones: BANK_SLOT_COUNT - 3 },
        {},
        BANK_SLOT_COUNT,
      ),
    ).toBe(false);
  });

  it("treats a null/empty inventory as empty", () => {
    expect(bankSlotsUsed(null, {})).toBe(0);
    expect(isBankFull(null, {}, BANK_SLOT_COUNT)).toBe(false);
  });

  // No catalog item is both stackable and equipable any more (First Edition
  // was the only one), but the rule still has to hold for whichever item is
  // next, so it's exercised through a lookup rather than a real id.
  const stackableHat: BankItemLookup = () => ({
    stackable: true,
    category: "deck",
  });

  it("still charges a bank slot for a stackable item with copies left after one is equipped", () => {
    // Owning 3, equipping 1 — 2 remain in the bank, so the slot is still needed.
    expect(bankSlotsUsed({ hat: 3 }, { modifier: ["hat"] }, stackableHat)).toBe(
      1,
    );
  });

  it("frees the slot once the only remaining copy of a stackable item is equipped", () => {
    expect(bankSlotsUsed({ hat: 1 }, { modifier: ["hat"] }, stackableHat)).toBe(
      0,
    );
  });

  it("charges First Edition Card per copy now that it isn't stackable", () => {
    expect(getItem("first-edition")?.stackable).toBeFalsy();
    expect(bankSlotsUsed({ "first-edition": 3 }, {})).toBe(3);
    expect(
      bankSlotsUsed({ "first-edition": 3 }, { modifier: ["first-edition"] }),
    ).toBe(2);
  });
});

describe("applyEquip", () => {
  const equip = (
    units: ItemUnit[],
    unitId: string,
    slot: Parameters<typeof applyEquip>[3],
    side?: Parameters<typeof applyEquip>[4],
  ) => applyEquip(units, unitId, "equip", slot, side);

  /** Unwraps a success, failing loudly rather than silently typing around it. */
  const after = (outcome: ReturnType<typeof applyEquip>) => {
    if (!outcome.ok) throw new Error(`expected ok, got ${outcome.reason}`);
    return outcome.units;
  };

  it("refuses an item until the herzie reaches its minimum stage", () => {
    const units = [unit("u1", "gold-chain")];
    const minStage = getItem("gold-chain")?.minStage;
    expect(minStage).toBe(3);
    expect(
      applyEquip(units, "u1", "equip", "body", undefined, {
        minStage,
        stage: 2,
      }),
    ).toEqual({ ok: false, reason: "stage-too-low" });
    const next = after(
      applyEquip(units, "u1", "equip", "body", undefined, {
        minStage,
        stage: 3,
      }),
    );
    expect(unitsToEquipped(next)).toEqual({ body: "gold-chain" });
  });

  it("only lets a herzie of the item's class wear class equipment", () => {
    const units = [unit("u1", "old-cymbal")];
    const item = getItem("old-cymbal");
    const gate = {
      minStage: item?.minStage,
      stage: 2,
      requiredClass: item?.requiredClass,
    };
    expect(
      applyEquip(units, "u1", "equip", "off_hand", undefined, {
        ...gate,
        herzieClass: "bard",
      }),
    ).toEqual({ ok: false, reason: "class-required" });
    expect(
      applyEquip(units, "u1", "equip", "off_hand", undefined, {
        ...gate,
        herzieClass: null,
      }),
    ).toEqual({ ok: false, reason: "class-required" });
    const next = after(
      applyEquip(units, "u1", "equip", "off_hand", undefined, {
        ...gate,
        herzieClass: "percussionist",
      }),
    );
    expect(unitsToEquipped(next)).toEqual({ off_hand: "old-cymbal" });
  });

  it("instruments are class gear, sell for a little; only the Wilds' builds never drop", () => {
    const gear = ITEMS.filter(
      (i) => i.equipSlot === "main_hand" || i.equipSlot === "off_hand",
    );
    expect(gear.map((i) => i.id).sort()).toEqual(
      [
        "compact-discs",
        "lute",
        "old-cymbal",
        "worn-stick",
        ...WILDS_RECIPES.map((r) => r.id),
      ].sort(),
    );
    for (const item of gear) {
      expect(item.requiredClass).toBeDefined();
      // The Wilds' builds of them are worth more (see "Wilds loot").
      expect(item.sellPrice).toBe(item.rarity === "rare" ? 40 : 10);
      // The class instruments drop; what's built from them is crafted.
      const crafted = WILDS_RECIPES.some((r) => r.id === item.id);
      expect(
        (NON_DROPPABLE_ITEM_IDS as readonly string[]).includes(item.id),
      ).toBe(crafted);
    }
  });

  it("gates every body item at stage 3", () => {
    const body = ITEMS.filter((i) => i.equipSlot === "body");
    expect(body.length).toBeGreaterThan(0);
    for (const item of body) expect(item.minStage).toBe(3);
  });

  it("puts a single-value item in its own slot", () => {
    const next = after(equip([unit("u1", "headphones")], "u1", "head"));
    expect(unitsToEquipped(next)).toEqual({ head: "headphones" });
  });

  it("displaces the incumbent when its slot is taken", () => {
    // Swapping a hat shouldn't require unequipping the old one first — and the
    // displaced copy must go back to the bank.
    const next = after(
      equip(
        [unit("old", "rainbow-headband", 0, "head"), unit("u1", "headphones")],
        "u1",
        "head",
      ),
    );
    expect(unitsToEquipped(next)).toEqual({ head: "headphones" });
    expect(next.find((u) => u.id === "old")?.equippedSlot).toBeNull();
  });

  it("leaves other slots untouched and never mutates the input", () => {
    const units = [
      unit("a", "rainbow-headband", 0, "head"),
      unit("b", "prism", 0, "color"),
      unit("c", "cd"),
    ];
    const snapshot = structuredClone(units);
    const next = after(equip(units, "c", "face"));
    expect(unitsToEquipped(next)).toEqual({
      head: "rainbow-headband",
      color: "prism",
      face: "cd",
    });
    expect(units).toEqual(snapshot);
  });

  it("routes ground items to the requested side", () => {
    const units = [unit("u1", "spirit-orb")];
    expect(
      unitsToEquipped(after(equip(units, "u1", "ground", "left"))),
    ).toEqual({
      ground_left: "spirit-orb",
    });
    expect(
      unitsToEquipped(after(equip(units, "u1", "ground", "right"))),
    ).toEqual({ ground_right: "spirit-orb" });
  });

  it("requires a side for ground items", () => {
    expect(equip([unit("u1", "spirit-orb")], "u1", "ground")).toEqual({
      ok: false,
      reason: "missing-side",
    });
  });

  it("accumulates modifiers up to the cap", () => {
    let units: ItemUnit[] = Array.from({ length: MAX_MODIFIERS + 1 }, (_, i) =>
      unit(`m${i}`, `mod-${i}`),
    );
    for (let i = 0; i < MAX_MODIFIERS; i++) {
      units = after(equip(units, `m${i}`, "modifier"));
    }
    expect(unitsToEquipped(units).modifier).toHaveLength(MAX_MODIFIERS);
    expect(equip(units, `m${MAX_MODIFIERS}`, "modifier")).toEqual({
      ok: false,
      reason: "max-modifiers",
    });
  });

  it("refuses to equip something already worn in that slot", () => {
    expect(equip([unit("u1", "headphones", 0, "head")], "u1", "head")).toEqual({
      ok: false,
      reason: "already-equipped",
    });
    expect(
      equip([unit("u1", "boost", 0, "modifier")], "u1", "modifier"),
    ).toEqual({ ok: false, reason: "already-equipped" });
  });

  it("wears one spirit at a time: a second swaps out the first", () => {
    const next = equip(
      [
        unit("orb", "spirit-orb", 0, "spirit"),
        unit("herman", "ghost"),
        unit("box", "boombox", 0, "ground_right"),
      ],
      "herman",
      "spirit",
    );
    if (!next.ok) throw new Error(next.reason);
    expect(unitsToEquipped(next.units)).toEqual({
      spirit: "ghost",
      ground_right: "boombox",
    });
  });

  it("refuses an equipable item with no slot", () => {
    expect(equip([unit("u1", "mystery")], "u1", undefined)).toEqual({
      ok: false,
      reason: "no-slot",
    });
  });

  it("refuses a unit the player doesn't own", () => {
    expect(equip([unit("u1", "headphones")], "nope", "head")).toEqual({
      ok: false,
      reason: "not-owned",
    });
  });

  // One copy of an item worn at a time has always been the rule. With copies
  // that can differ it becomes a swap, not a second equip that would count the
  // item's stats twice.
  it("swaps to another copy of an item whose other copy is worn", () => {
    const units = [
      unit("plain", "boombox", 0, "ground_left"),
      unit("plus3", "boombox", 3),
    ];
    const next = after(equip(units, "plus3", "ground", "right"));
    expect(next.find((u) => u.id === "plain")?.equippedSlot).toBeNull();
    expect(next.find((u) => u.id === "plus3")?.equippedSlot).toBe(
      "ground_right",
    );
    expect(unitsToEquipped(next)).toEqual({ ground_right: "boombox" });
  });

  it("moves a worn copy between ground sides", () => {
    const next = after(
      equip([unit("u1", "boombox", 0, "ground_left")], "u1", "ground", "right"),
    );
    expect(unitsToEquipped(next)).toEqual({ ground_right: "boombox" });
  });

  it("lets a swapped-in copy take a full modifier list when it replaces its own twin", () => {
    // The cap counts OTHER items: swapping copies of an item already among the
    // six must not be refused as a seventh.
    const units = [
      ...Array.from({ length: MAX_MODIFIERS - 1 }, (_, i) =>
        unit(`m${i}`, `mod-${i}`, 0, "modifier"),
      ),
      unit("fe-worn", "first-edition", 0, "modifier"),
      unit("fe-spare", "first-edition", 2),
    ];
    const next = after(equip(units, "fe-spare", "modifier"));
    expect(next.find((u) => u.id === "fe-worn")?.equippedSlot).toBeNull();
    expect(next.find((u) => u.id === "fe-spare")?.equippedSlot).toBe(
      "modifier",
    );
  });

  it("unequips a single-value slot", () => {
    const units = [
      unit("a", "headphones", 0, "head"),
      unit("b", "prism", 0, "color"),
    ];
    expect(
      unitsToEquipped(after(applyEquip(units, "a", "unequip", "head"))),
    ).toEqual({ color: "prism" });
  });

  it("unequips one modifier and leaves the rest", () => {
    const units = [
      unit("a", "boost", 0, "modifier"),
      unit("b", "other", 0, "modifier"),
    ];
    const next = after(applyEquip(units, "a", "unequip", "modifier"));
    expect(unitsToEquipped(next)).toEqual({ modifier: ["other"] });
  });

  it("refuses to unequip something that isn't worn", () => {
    expect(
      applyEquip([unit("u1", "headphones")], "u1", "unequip", "head"),
    ).toEqual({ ok: false, reason: "not-equipped" });
  });

  // The whole point of sharing this function: an optimistic client prediction
  // and the server's persisted result must be identical, so the response lands
  // as a no-op instead of a visible correction.
  it("is deterministic for the same input", () => {
    const units = [unit("a", "rainbow-headband", 0, "head"), unit("b", "cd")];
    expect(equip(units, "b", "face")).toEqual(equip(units, "b", "face"));
  });
});

describe("applySell", () => {
  const price = (id: string) => (id === "junk" ? undefined : 10);
  const sold = (outcome: ReturnType<typeof applySell>) => {
    if (!outcome.ok) throw new Error(`expected ok, got ${outcome.reason}`);
    return outcome;
  };

  it("removes the sold units and credits the currency", () => {
    const units = [unit("a", "cd"), unit("b", "cd"), unit("c", "cd")];
    const out = sold(applySell(units, 100, ["a", "b"], price));
    expect(out.units.map((u) => u.id)).toEqual(["c"]);
    expect(out.earned).toBe(20);
    expect(out.newCurrency).toBe(120);
  });

  it("sells exactly the copy named, not a different one of the same item", () => {
    // The reason this takes unit ids: sell the plain copy, keep the +3.
    const units = [unit("plain", "boombox"), unit("plus3", "boombox", 3)];
    const out = sold(applySell(units, 0, ["plain"], price));
    expect(out.units).toEqual([unit("plus3", "boombox", 3)]);
  });

  it("never mutates its inputs", () => {
    const units = [unit("a", "cd", 0, "head")];
    const snapshot = structuredClone(units);
    applySell(units, 0, ["a"], price);
    expect(units).toEqual(snapshot);
  });

  // Ownership and equip state must never drift: a copy you no longer own can't
  // stay worn. It falls out of the copy simply no longer existing.
  it("a sold worn copy stops being worn", () => {
    const units = [
      unit("a", "headphones", 0, "head"),
      unit("b", "prism", 0, "color"),
    ];
    const out = sold(applySell(units, 0, ["a"], price));
    expect(unitsToEquipped(out.units)).toEqual({ color: "prism" });
  });

  // As sell_units: a copy the other loadout holds is put away, not for sale,
  // and asking for it fails the whole sell rather than selling the rest.
  it("refuses a copy held by the other loadout", () => {
    const units = [
      unit("a", "cd"),
      { ...unit("held", "cd"), heldBy: 2 as const },
    ];
    expect(applySell(units, 0, ["a", "held"], price)).toEqual({
      ok: false,
      reason: "not-enough",
    });
  });

  it("keeps the worn copy while another copy is sold", () => {
    const units = [unit("worn", "cd", 0, "head"), unit("spare", "cd")];
    const out = sold(applySell(units, 0, ["spare"], price));
    expect(unitsToEquipped(out.units)).toEqual({ head: "cd" });
  });

  it("refuses to sell a copy the player doesn't own", () => {
    expect(applySell([unit("a", "cd")], 0, ["a", "ghost"], price)).toEqual({
      ok: false,
      reason: "not-enough",
    });
    expect(applySell([], 0, ["a"], price)).toEqual({
      ok: false,
      reason: "not-enough",
    });
  });

  it("refuses an empty sale", () => {
    expect(applySell([unit("a", "cd")], 0, [], price)).toEqual({
      ok: false,
      reason: "not-enough",
    });
  });

  it("refuses an item with no sell price", () => {
    expect(applySell([unit("a", "junk")], 0, ["a"], price)).toEqual({
      ok: false,
      reason: "not-sellable",
    });
  });

  it("counts a unit named twice once", () => {
    const out = sold(applySell([unit("a", "cd")], 0, ["a", "a"], price));
    expect(out.earned).toBe(10);
  });
});

describe("hasRoomFor", () => {
  /** Fills the bank to exactly capacity with distinct non-stackable ids. */
  const fullBank = () =>
    Object.fromEntries(
      Array.from({ length: BANK_SLOT_COUNT }, (_, i) => [`filler-${i}`, 1]),
    );

  it("allows a new item while there is a free slot", () => {
    const almost = fullBank();
    delete almost[`filler-0`];
    expect(hasRoomFor(almost, {}, "cd", BANK_SLOT_COUNT)).toBe(true);
  });

  it("blocks a new non-stackable item at capacity", () => {
    expect(isBankFull(fullBank(), {}, BANK_SLOT_COUNT)).toBe(true);
    expect(hasRoomFor(fullBank(), {}, "cd", BANK_SLOT_COUNT)).toBe(false);
  });

  /** Treats only the named ids as stackable; everything else is not. */
  const stackableOnly =
    (...ids: string[]): BankItemLookup =>
    (id) => ({ stackable: ids.includes(id), category: "deck" });

  // The reason this exists rather than callers using isBankFull: another copy
  // of an already-stacked item needs no new slot, so a full bank must not
  // block it.
  it("allows another copy of a stackable already owned, even when full", () => {
    const lookup = stackableOnly("stack");
    // 17 one-per-slot fillers plus a stack that occupies exactly one slot.
    const full: Record<string, number> = { ...fullBank(), stack: 3 };
    delete full["filler-0"];
    expect(isBankFull(full, {}, BANK_SLOT_COUNT, lookup)).toBe(true);
    expect(hasRoomFor(full, {}, "stack", BANK_SLOT_COUNT, lookup)).toBe(true);
  });

  it("blocks a stackable not yet owned when full", () => {
    const lookup = stackableOnly("brand-new");
    expect(isBankFull(fullBank(), {}, BANK_SLOT_COUNT, lookup)).toBe(true);
    expect(
      hasRoomFor(fullBank(), {}, "brand-new", BANK_SLOT_COUNT, lookup),
    ).toBe(false);
  });

  it("counts an equipped copy as freeing its bank slot", () => {
    // Equipping reserves a unit as worn, so the bank has room again.
    const full = fullBank();
    expect(hasRoomFor(full, { head: "filler-0" }, "cd", BANK_SLOT_COUNT)).toBe(
      true,
    );
  });

  it("treats an empty inventory as having room", () => {
    expect(hasRoomFor(null, {}, "cd", BANK_SLOT_COUNT)).toBe(true);
    expect(hasRoomFor({}, {}, "cd", BANK_SLOT_COUNT)).toBe(true);
  });

  it("has room in an expanded bank that a plain one has run out of", () => {
    const expanded = bankCapacity(1);
    expect(hasRoomFor(fullBank(), {}, "cd", BANK_SLOT_COUNT)).toBe(false);
    expect(hasRoomFor(fullBank(), {}, "cd", expanded)).toBe(true);
    expect(isBankFull(fullBank(), {}, expanded)).toBe(false);
  });
});

describe("bankCapacity", () => {
  it("is the starting bank when nothing has been bought", () => {
    expect(bankCapacity(0)).toBe(BANK_SLOT_COUNT);
  });

  it("adds BANK_EXPANSION_SLOTS per expansion owned", () => {
    expect(bankCapacity(1)).toBe(BANK_SLOT_COUNT + BANK_EXPANSION_SLOTS);
    expect(bankCapacity(3)).toBe(BANK_SLOT_COUNT + 3 * BANK_EXPANSION_SLOTS);
  });

  it("treats a missing or junk count as none owned", () => {
    expect(bankCapacity(undefined)).toBe(BANK_SLOT_COUNT);
    expect(bankCapacity(null)).toBe(BANK_SLOT_COUNT);
    expect(bankCapacity(-2)).toBe(BANK_SLOT_COUNT);
    expect(bankCapacity(Number.NaN)).toBe(BANK_SLOT_COUNT);
  });

  it("grows the grid by whole rows of six", () => {
    expect(BANK_EXPANSION_SLOTS % 6).toBe(0);
  });
});

describe("herzie stats", () => {
  it("gives Box of Boom +10 and the Intimite Music Device +5 sonic power", () => {
    expect(getItem("boombox")?.stats).toEqual({ sonicPower: 10 });
    expect(getItem("headphones")?.stats).toEqual({ sonicPower: 5 });
  });

  it("is zero for a herzie with nothing equipped", () => {
    expect(getHerzieStats({})).toEqual({
      sonicPower: 0,
      stamina: 0,
      euphony: 0,
      timing: 0,
      def: 0,
      luck: 0,
      critChance: 0,
      critDamage: 0,
      moveSpeed: 0,
    });
    expect(getHerzieStats(null)).toEqual({
      sonicPower: 0,
      stamina: 0,
      euphony: 0,
      timing: 0,
      def: 0,
      luck: 0,
      critChance: 0,
      critDamage: 0,
      moveSpeed: 0,
    });
  });

  it("adds up the stats of equipped items", () => {
    expect(getHerzieStats({ ground_left: "boombox" }).sonicPower).toBe(10);
    expect(getHerzieStats({ head: "headphones" }).sonicPower).toBe(5);
    // Stats add up across slots, and either ground side counts.
    expect(
      getHerzieStats({ ground_right: "boombox", head: "headphones" })
        .sonicPower,
    ).toBe(15);
    // An item with no stats adds nothing.
    expect(
      getHerzieStats({ ground_left: "boombox", head: "rainbow-headband" })
        .sonicPower,
    ).toBe(10);
  });

  it("ignores items that are owned but not equipped, and unknown ids", () => {
    expect(getHerzieStats({ head: "no-such-item" }).sonicPower).toBe(0);
  });

  it("gives First Edition Card +10 luck and makes it a modifier", () => {
    const item = getItem("first-edition");
    expect(item?.stats).toEqual({ luck: 10 });
    // Statted, so its copies can differ in level, so it can't share a tile.
    expect(item?.stackable).toBeFalsy();
    expect(item?.equipable).toBe(true);
    expect(item?.equipSlot).toBe("modifier");
    expect(getItemType(item!)).toBe("modifier");
  });

  it("adds First Edition Card's luck through getHerzieStats", () => {
    expect(getHerzieStats({ modifier: ["first-edition"] }).luck).toBe(10);
    expect(getHerzieStats({}).luck).toBe(0);
  });

  it("adds the dice-upgrade level to every stat key an equipped item defines", () => {
    expect(
      getHerzieStats({ ground_left: "boombox" }, { boombox: 2 }).sonicPower,
    ).toBe(12); // base 10 + level 2
  });

  it("ignores upgrade levels on items that aren't equipped", () => {
    expect(getHerzieStats({}, { boombox: 3 }).sonicPower).toBe(0);
  });

  it("ignores upgrade levels on items with no stats at all", () => {
    expect(
      getHerzieStats(
        { head: "rainbow-headband" },
        {
          "rainbow-headband": 3,
        },
      ),
    ).toEqual({
      sonicPower: 0,
      stamina: 0,
      euphony: 0,
      timing: 0,
      def: 0,
      luck: 0,
      critChance: 0,
      critDamage: 0,
      moveSpeed: 0,
    });
  });
});

describe("requiredDiceForLevel", () => {
  it("maps each band to its die and nothing past the cap", () => {
    expect(requiredDiceForLevel(0)).toBe("power-dice-1");
    expect(requiredDiceForLevel(2)).toBe("power-dice-1");
    expect(requiredDiceForLevel(3)).toBe("power-dice-2");
    expect(requiredDiceForLevel(5)).toBe("power-dice-2");
    expect(requiredDiceForLevel(6)).toBe("power-dice-3");
    expect(requiredDiceForLevel(9)).toBe("power-dice-3");
    expect(requiredDiceForLevel(10)).toBeNull();
  });

  it("names dice that exist in the catalog", () => {
    for (const t of DICE_TIERS) expect(getItem(t.diceItemId)?.dice).toBe(true);
  });
});

describe("upgradeSuccessChance", () => {
  it("is certain below +6 and risky from +6", () => {
    for (let l = 0; l < 6; l++) expect(upgradeSuccessChance(l)).toBe(1);
    expect([6, 7, 8, 9].map(upgradeSuccessChance)).toEqual([
      0.6, 0.45, 0.3, 0.2,
    ]);
  });
});

describe("applyItemUpgrade", () => {
  const dice = "power-dice-1";

  it("rejects a non-dice id", () => {
    expect(
      applyItemUpgrade([unit("c", "cd"), unit("b", "boombox")], "cd", "b"),
    ).toEqual({ ok: false, reason: "not-dice" });
  });

  it("rejects when no die is owned", () => {
    expect(applyItemUpgrade([unit("b", "boombox")], dice, "b")).toEqual({
      ok: false,
      reason: "dice-not-owned",
    });
  });

  it("rejects when the target copy isn't owned", () => {
    expect(applyItemUpgrade([unit("d", dice)], dice, "b")).toEqual({
      ok: false,
      reason: "target-not-owned",
    });
  });

  it("rejects an unstatted target", () => {
    expect(
      applyItemUpgrade([unit("d", dice), unit("c", "cd")], dice, "c"),
    ).toEqual({ ok: false, reason: "not-statted" });
  });

  it("rejects past the level cap", () => {
    expect(
      applyItemUpgrade(
        [unit("d", dice), unit("b", "boombox", MAX_ITEM_UPGRADE_LEVEL)],
        dice,
        "b",
      ),
    ).toEqual({ ok: false, reason: "max-level" });
  });

  it("consumes one die and raises the level", () => {
    const out = applyItemUpgrade(
      [unit("d1", dice), unit("d2", dice), unit("b", "boombox")],
      dice,
      "b",
    );
    expect(out).toEqual({
      ok: true,
      units: [unit("d2", dice), unit("b", "boombox", 1)],
      newLevel: 1,
      chance: 1,
      protected: false,
    });
  });

  // The bug this whole change exists for: two Box of Booms, one upgraded to +3
  // — the other must NOT change.
  it("raises only the targeted copy, never its twin", () => {
    let units: ItemUnit[] = [
      unit("d1", dice),
      unit("d2", dice),
      unit("d3", dice),
      unit("a", "boombox"),
      unit("b", "boombox"),
    ];
    for (let i = 0; i < 3; i++) {
      const out = applyItemUpgrade(units, dice, "a");
      if (!out.ok) throw new Error(out.reason);
      units = out.units;
    }
    expect(units.find((u) => u.id === "a")?.upgradeLevel).toBe(3);
    expect(units.find((u) => u.id === "b")?.upgradeLevel).toBe(0);
    expect(unitsToInventory(units)).toEqual({ boombox: 2 });
  });

  it("won't spend a die that is somehow worn", () => {
    expect(
      applyItemUpgrade(
        [unit("d", dice, 0, "modifier"), unit("b", "boombox")],
        dice,
        "b",
      ),
    ).toEqual({ ok: false, reason: "dice-not-owned" });
  });

  it("only takes a die inside its own band", () => {
    expect(
      applyItemUpgrade([unit("d", dice), unit("b", "boombox", 3)], dice, "b"),
    ).toEqual({ ok: false, reason: "wrong-dice" });
    expect(
      applyItemUpgrade(
        [unit("d", "power-dice-3"), unit("b", "boombox", 1)],
        "power-dice-3",
        "b",
      ),
    ).toEqual({ ok: false, reason: "wrong-dice" });
  });

  it("says max-level at +10 whichever die is offered", () => {
    for (const d of ["power-dice-1", "power-dice-3"]) {
      expect(
        applyItemUpgrade(
          [unit("d", d), unit("b", "boombox", MAX_ITEM_UPGRADE_LEVEL)],
          d,
          "b",
        ),
      ).toEqual({ ok: false, reason: "max-level" });
    }
  });

  it("walks a card from +0 to +10 with the right dice", () => {
    let units: ItemUnit[] = [unit("b", "boombox")];
    for (let level = 0; level < MAX_ITEM_UPGRADE_LEVEL; level++) {
      const d = requiredDiceForLevel(level)!;
      units = [...units, unit(`d${level}`, d)];
      const out = applyItemUpgrade(units, d, "b");
      if (!out.ok) throw new Error(out.reason);
      units = out.units;
    }
    expect(units).toEqual([unit("b", "boombox", 10)]);
  });

  it("can't fail a safe roll, whatever result it's told", () => {
    const out = applyItemUpgrade(
      [unit("d", dice), unit("b", "boombox", 2)],
      dice,
      "b",
      { result: "destroyed" },
    );
    expect(out.ok && out.newLevel).toBe(3);
  });

  it("breaks the card on an unprotected failed risky roll", () => {
    const out = applyItemUpgrade(
      [unit("d", "power-dice-3"), unit("b", "boombox", 7, "ground_left")],
      "power-dice-3",
      "b",
      { result: "destroyed" },
    );
    expect(out).toEqual({
      ok: true,
      units: [],
      newLevel: 7,
      chance: 0.45,
      protected: false,
    });
  });

  it("keeps the card and spends the pick on a protected failed roll", () => {
    const out = applyItemUpgrade(
      [
        unit("d", "power-dice-3"),
        unit("p", SAFETY_PICK_ID),
        unit("b", "boombox", 8),
      ],
      "power-dice-3",
      "b",
      { protectionItemId: SAFETY_PICK_ID, result: "kept" },
    );
    expect(out).toEqual({
      ok: true,
      units: [unit("b", "boombox", 8)],
      newLevel: 8,
      chance: 0.3,
      protected: true,
    });
  });

  it("spends the pick on a protected success too, but never on a safe roll", () => {
    const risky = applyItemUpgrade(
      [
        unit("d", "power-dice-3"),
        unit("p", SAFETY_PICK_ID),
        unit("b", "boombox", 9),
      ],
      "power-dice-3",
      "b",
      { protectionItemId: SAFETY_PICK_ID },
    );
    expect(risky.ok && risky.units).toEqual([unit("b", "boombox", 10)]);

    const safe = applyItemUpgrade(
      [unit("d", dice), unit("p", SAFETY_PICK_ID), unit("b", "boombox")],
      dice,
      "b",
      { protectionItemId: SAFETY_PICK_ID },
    );
    expect(safe.ok && safe.units).toEqual([
      unit("p", SAFETY_PICK_ID),
      unit("b", "boombox", 1),
    ]);
  });

  it("rejects a protection item that isn't owned", () => {
    expect(
      applyItemUpgrade(
        [unit("d", "power-dice-3"), unit("b", "boombox", 6)],
        "power-dice-3",
        "b",
        { protectionItemId: SAFETY_PICK_ID },
      ),
    ).toEqual({ ok: false, reason: "protection-not-owned" });
  });

  it("never mutates its inputs", () => {
    const units = [unit("d", dice), unit("b", "boombox", 1)];
    const snapshot = structuredClone(units);
    applyItemUpgrade(units, dice, "b");
    expect(units).toEqual(snapshot);
  });
});

describe("item units", () => {
  it("derives the legacy count and equipped views", () => {
    const units = [
      unit("a", "boombox", 3, "ground_left"),
      unit("b", "boombox"),
      unit("c", "first-edition", 0, "modifier"),
      unit("d", "cd"),
    ];
    expect(unitsToInventory(units)).toEqual({
      boombox: 2,
      "first-edition": 1,
      cd: 1,
    });
    expect(unitsToEquipped(units)).toEqual({
      ground_left: "boombox",
      modifier: ["first-edition"],
    });
  });

  it("derives nothing from no units", () => {
    expect(unitsToInventory([])).toEqual({});
    expect(unitsToEquipped([])).toEqual({});
  });

  it("normalizes an untrusted payload, dropping the malformed", () => {
    expect(
      normalizeUnits([
        { id: "a", itemId: "boombox", upgradeLevel: 2, equippedSlot: "head" },
        { id: "b", itemId: "cd" },
        { id: "c", itemId: "cd", equippedSlot: "not-a-slot" },
        { itemId: "cd" },
        null,
        "junk",
      ]),
    ).toEqual([
      unit("a", "boombox", 2, "head"),
      unit("b", "cd"),
      unit("c", "cd"),
    ]);
    expect(normalizeUnits(undefined)).toEqual([]);
    expect(normalizeUnits({})).toEqual([]);
  });

  it("adds each worn copy's OWN level to its stats", () => {
    // Two boomboxes, one +3: only the worn one counts, at its own level.
    const wornPlus3 = [
      unit("a", "boombox", 3, "ground_left"),
      unit("b", "boombox"),
    ];
    expect(getHerzieStatsFromUnits(wornPlus3).sonicPower).toBe(13);
    const wornPlain = [
      unit("a", "boombox", 3),
      unit("b", "boombox", 0, "ground_left"),
    ];
    expect(getHerzieStatsFromUnits(wornPlain).sonicPower).toBe(10);
  });

  it("agrees with the id-keyed getHerzieStats for the same wardrobe", () => {
    const units = [
      unit("a", "boombox", 2, "ground_right"),
      unit("b", "headphones", 1, "head"),
      unit("c", "first-edition", 0, "modifier"),
    ];
    expect(getHerzieStatsFromUnits(units)).toEqual(
      getHerzieStats(unitsToEquipped(units), { boombox: 2, headphones: 1 }),
    );
  });

  it("is zero with nothing worn", () => {
    expect(getHerzieStatsFromUnits(null)).toEqual({
      sonicPower: 0,
      stamina: 0,
      euphony: 0,
      timing: 0,
      def: 0,
      luck: 0,
      critChance: 0,
      critDamage: 0,
      moveSpeed: 0,
    });
    expect(getHerzieStatsFromUnits([unit("a", "boombox", 3)])).toEqual({
      sonicPower: 0,
      stamina: 0,
      euphony: 0,
      timing: 0,
      def: 0,
      luck: 0,
      critChance: 0,
      critDamage: 0,
      moveSpeed: 0,
    });
  });
});

describe("class instruments", () => {
  const instruments = ["lute", "compact-discs", "worn-stick", "old-cymbal"];

  it("all carry stats", () => {
    for (const id of instruments) {
      expect(Object.keys(getItem(id)?.stats ?? {}).length).toBeGreaterThan(0);
    }
  });

  it("count at their own upgrade level when worn", () => {
    expect(
      getHerzieStatsFromUnits([unit("a", "compact-discs", 3, "main_hand")]),
    ).toMatchObject({ sonicPower: 11, critChance: 8, critDamage: 28 });
    expect(
      getHerzieStatsFromUnits([
        unit("s", "worn-stick", 0, "main_hand"),
        unit("c", "old-cymbal", 2, "off_hand"),
      ]),
    ).toMatchObject({ sonicPower: 4, def: 12 });
  });

  it("take a die", () => {
    const out = applyItemUpgrade(
      [unit("d", "power-dice-1"), unit("l", "lute", 0, "main_hand")],
      "power-dice-1",
      "l",
    );
    expect(out.ok && out.newLevel).toBe(1);
  });
});

describe("bossDamagePerMinute", () => {
  it("is the base rate with no sonic power", () => {
    expect(bossDamagePerMinute({ sonicPower: 0 })).toBe(1);
  });

  it("treats sonic power as a percentage on top of the base rate", () => {
    expect(bossDamagePerMinute({ sonicPower: 10 })).toBeCloseTo(1.1, 10);
    expect(bossDamagePerMinute({ sonicPower: 50 })).toBeCloseTo(1.5, 10);
  });
});

describe("hitDamage", () => {
  const none = { sonicPower: 0, critChance: 0, critDamage: 0 };
  /** Draws these in turn: the spread, then the crit roll. */
  const draws =
    (...v: number[]) =>
    () =>
      v.shift() ?? 0.5;

  it("is the base at the middle of its spread, with no stats", () => {
    expect(hitDamage(none, draws(0.5, 0.99))).toEqual({
      amount: HIT_BASE,
      crit: false,
    });
  });

  it("wanders up to HIT_SPREAD either way", () => {
    expect(hitDamage(none, draws(0, 0.99)).amount).toBe(
      Math.round(HIT_BASE * (1 - HIT_SPREAD)),
    );
    expect(hitDamage(none, draws(0.999999, 0.99)).amount).toBe(
      Math.round(HIT_BASE * (1 + HIT_SPREAD)),
    );
  });

  it("raises it by sonic power as a percentage", () => {
    const s = { ...none, sonicPower: 15 };
    expect(hitDamage(s, draws(0.5, 0.99)).amount).toBe(115);
  });

  it("never crits at 0% crit chance", () => {
    expect(hitDamage(none, draws(0.5, 0)).crit).toBe(false);
  });

  it("crits at crit chance, for crit damage on top", () => {
    const s = { sonicPower: 10, critChance: 25, critDamage: 50 };
    expect(hitDamage(s, draws(0.5, 0.2))).toEqual({ amount: 165, crit: true });
    expect(hitDamage(s, draws(0.5, 0.3))).toEqual({ amount: 110, crit: false });
  });
});

describe("stats", () => {
  it("lists crit stats only once something gives them", () => {
    const base = getHerzieStats({});
    expect(shownStatKeys(base)).toEqual([
      "sonicPower",
      "stamina",
      "euphony",
      "timing",
      "luck",
    ]);
    expect(shownStatKeys(base, { ...base, critDamage: 5 })).toEqual([
      "sonicPower",
      "stamina",
      "euphony",
      "timing",
      "luck",
      "critDamage",
    ]);
    expect(formatStat("critChance", 5)).toBe("5%");
    expect(formatStat("critDamage", 50)).toBe("+50%");
    expect(formatStatBonus("critDamage", 10)).toBe("+10%");
    expect(formatStatBonus("sonicPower", 5)).toBe("+5");
    expect(formatStat("sonicPower", 5)).toBe("5");
    // Float noise from summing and scaling tenths doesn't show.
    expect(formatStat("def", 125.4 * 1.5)).toBe("188.1");
    expect(formatStat("def", 0.1 + 0.2)).toBe("0.3");
  });
});

describe("withStatPoints", () => {
  it("adds points on top of items, and Stamina brings Def", () => {
    const items = getHerzieStats({ ground_left: "boombox" });
    const total = withStatPoints(items, {
      stamina: 6,
      sonicPower: 4,
      euphony: 2,
      timing: 10,
    });
    expect(total.sonicPower).toBe(items.sonicPower + 4);
    expect(total.stamina).toBe(6);
    expect(total.def).toBe(6);
    expect(total.euphony).toBe(2);
    expect(total.luck).toBe(items.luck);
    // Timing brings crit chance; everyone has the base crit damage.
    expect(total.timing).toBe(10);
    expect(total.critChance).toBe(items.critChance + timingCritChance(10));
    expect(total.critDamage).toBe(
      items.critDamage + STAT_TUNING.baseCritDamage,
    );
  });

  it("is the item totals with no points, plus the base crit damage", () => {
    const items = getHerzieStats({ head: "headphones" });
    expect(withStatPoints(items, null)).toEqual({
      ...items,
      critDamage: items.critDamage + STAT_TUNING.baseCritDamage,
    });
  });

  it("adds the level's own on top", () => {
    const items = getHerzieStats({ head: "headphones" });
    const at10 = withStatPoints(items, null, 10);
    expect(at10.sonicPower).toBe(items.sonicPower + 18);
    expect(at10.def).toBeCloseTo(items.def + 5.4);
    expect(withStatPoints(items, null, 1)).toEqual({
      ...items,
      critDamage: items.critDamage + STAT_TUNING.baseCritDamage,
    });
  });
});

describe("bank tiles", () => {
  it("folds a stack into one tile and gives every other copy its own", () => {
    const tiles = bankTiles([
      unit("c1", "cd"),
      unit("c2", "cd"),
      unit("b1", "boombox", 3),
      unit("b2", "boombox"),
    ]);
    expect(tiles).toEqual([
      { key: "stack:cd", itemId: "cd", unitIds: ["c1", "c2"], upgradeLevel: 0 },
      { key: "b1", itemId: "boombox", unitIds: ["b1"], upgradeLevel: 3 },
      { key: "b2", itemId: "boombox", unitIds: ["b2"], upgradeLevel: 0 },
    ]);
  });

  it("leaves worn copies out of the bank", () => {
    const tiles = bankTiles([
      unit("worn", "boombox", 3, "ground_left"),
      unit("spare", "boombox"),
    ]);
    expect(tiles.map((t) => t.key)).toEqual(["spare"]);
  });

  it("keeps a stack's tile while any copy of it is unworn", () => {
    const stackable: BankItemLookup = () => ({
      stackable: true,
      category: "deck",
    });
    expect(
      bankTiles(
        [unit("a", "hat", 0, "modifier"), unit("b", "hat")],
        stackable,
      ).map((t) => t.key),
    ).toEqual(["stack:hat"]);
    expect(bankTiles([unit("a", "hat", 0, "modifier")], stackable)).toEqual([]);
  });

  it("skips items outside the deck category", () => {
    const misc: BankItemLookup = () => ({ category: "misc" });
    expect(bankTiles([unit("a", "thing")], misc)).toEqual([]);
  });

  // The tile list and the capacity rule are one rule: however the copies are
  // arranged, the grid must show exactly as many tiles as bankSlotsUsed counts.
  it("always has as many tiles as bankSlotsUsed counts slots", () => {
    const wardrobes: ItemUnit[][] = [
      [],
      [unit("a", "cd"), unit("b", "cd"), unit("c", "cd")],
      [unit("a", "boombox", 1), unit("b", "boombox", 3)],
      [
        unit("a", "boombox", 1, "ground_left"),
        unit("b", "boombox", 3),
        unit("c", "headphones", 0, "head"),
        unit("d", "first-edition", 0, "modifier"),
        unit("e", "first-edition", 2),
        unit("f", "cd"),
        unit("g", "cd"),
        unit("h", "power-dice-1"),
      ],
    ];
    for (const units of wardrobes) {
      expect(bankTiles(units)).toHaveLength(
        bankSlotsUsed(unitsToInventory(units), unitsToEquipped(units)),
      );
    }
  });
});

describe("copies the other loadout holds", () => {
  const held = (u: ItemUnit): ItemUnit => ({ ...u, heldBy: 1 });
  const units = [
    unit("bag", "boombox"),
    held(unit("away", "boombox", 2)),
    held(unit("shared", "headphones", 0, "head")),
    unit("cd", "cd"),
  ];

  it("reads heldBy, and drops anything that isn't a loadout", () => {
    expect(
      normalizeUnits([
        { id: "a", itemId: "cd", heldBy: 2 },
        { id: "b", itemId: "cd", heldBy: 3 },
        { id: "c", itemId: "cd", heldBy: "1" },
      ]).map((u) => u.heldBy),
    ).toEqual([2, undefined, undefined]);
    expect(normalizeUnits([{ id: "b", itemId: "cd", heldBy: 3 }])[0]).toEqual({
      id: "b",
      itemId: "cd",
      upgradeLevel: 0,
      equippedSlot: null,
    });
  });

  it("keeps a held copy that isn't worn out of the bag and the inventory", () => {
    expect(units.map(isInBag)).toEqual([true, false, false, true]);
    expect(bankTiles(units).map((t) => t.key)).toEqual(["bag", "stack:cd"]);
    expect(unitsToInventory(units)).toEqual({
      boombox: 1,
      headphones: 1,
      cd: 1,
    });
    expect(bankTiles(units)).toHaveLength(
      bankSlotsUsed(unitsToInventory(units), unitsToEquipped(units)),
    );
  });

  it("never picks a held copy to sell or offer", () => {
    expect(unitsPlainestFirst(units, "boombox").map((u) => u.id)).toEqual([
      "bag",
    ]);
    expect(pickPlainestUnitIds(units, "headphones", 1)).toBeNull();
  });

  it("grows the bag past capacity only when it gets bigger", () => {
    const off = units.map((u) =>
      u.id === "shared" ? { ...u, equippedSlot: null } : u,
    );
    const offUnheld = off.map((u) =>
      u.id === "shared" ? unit("shared", "headphones") : u,
    );
    // Held, it stays out of the bag however full that is.
    expect(growsBagPastCapacity(units, off, 2)).toBe(false);
    expect(growsBagPastCapacity(units, offUnheld, 2)).toBe(true);
    expect(growsBagPastCapacity(units, offUnheld, 3)).toBe(false);
    // Shrinking or standing still passes even over capacity.
    expect(growsBagPastCapacity(offUnheld, units, 0)).toBe(false);
    expect(growsBagPastCapacity(units, units, 0)).toBe(false);
  });

  // bag_slots_used (00152) has no category to skip, so it counts every item:
  // the two only agree while every catalog item is in the "deck" category.
  it("has no item outside the deck category, which the SQL bag count assumes", () => {
    expect(ITEMS.filter((i) => getItemCategory(i) !== "deck")).toEqual([]);
  });
});

describe("choosing copies from an item id", () => {
  const units = [
    unit("worn", "boombox", 0, "ground_left"),
    unit("plus3", "boombox", 3),
    unit("plus1", "boombox", 1),
    unit("plain", "boombox"),
    unit("cd", "cd"),
  ];

  it("orders copies plainest first: unworn, then lowest level, then oldest", () => {
    expect(unitsPlainestFirst(units, "boombox").map((u) => u.id)).toEqual([
      "plain",
      "plus1",
      "plus3",
      "worn",
    ]);
  });

  it("picks the plainest N, or null if there aren't N", () => {
    expect(pickPlainestUnitIds(units, "boombox", 2)).toEqual([
      "plain",
      "plus1",
    ]);
    expect(pickPlainestUnitIds(units, "boombox", 5)).toBeNull();
    expect(pickPlainestUnitIds(units, "nothing", 1)).toBeNull();
  });

  it("orders copies best first: worn, then highest level", () => {
    expect(unitsBestFirst(units, "boombox").map((u) => u.id)).toEqual([
      "worn",
      "plus3",
      "plus1",
      "plain",
    ]);
  });

  it("finds the copy an item id most plausibly means", () => {
    expect(bestUnitOf(units, "boombox")?.id).toBe("worn");
    expect(bestUnitOf(units.slice(1), "boombox")?.id).toBe("plus3");
    expect(bestUnitOf(units, "nothing")).toBeUndefined();
  });

  it("never mutates its input", () => {
    const snapshot = structuredClone(units);
    unitsPlainestFirst(units, "boombox");
    unitsBestFirst(units, "boombox");
    expect(units).toEqual(snapshot);
  });
});

describe("boss loot", () => {
  const migration = (name: string) =>
    readFileSync(
      new URL(`../../../supabase/migrations/${name}`, import.meta.url),
      "utf8",
    );
  // The roll was last replaced in 00189, settle_boss_fight in 00193.
  const sql = migration("00189_upgraded_drops.sql");
  const settle = migration("00193_once_per_account.sql");
  const rollStart = sql.indexOf("FUNCTION public.boss_loot_drop(");
  const roll = sql.slice(rollStart, sql.indexOf("$$;", rollStart));

  it("rolls from the same weights, levels and upgradability as bossLootWeights", () => {
    const rows = [
      ...roll.matchAll(/\('([a-z0-9-]+)', (\d+), (\d+), (true|false)\)/g),
    ].map(([, itemId, weight, level, upgradable]) => ({
      itemId,
      weight: Number(weight),
      level: Number(level),
      upgradable: upgradable === "true",
    }));
    expect(rows).toEqual(bossLootWeights());
  });

  it("rolls a drop's level from the same odds as DROP_UPGRADE_ODDS", () => {
    const start = sql.indexOf("function public.drop_upgrade_level(");
    const fn = sql.slice(start, sql.indexOf("$$;", start));
    const odds = Object.fromEntries(
      [...fn.matchAll(/\((\d+), (\d+)\)/g)].map(([, level, oneIn]) => [
        level,
        Number(oneIn),
      ]),
    );
    expect(odds).toEqual(
      Object.fromEntries(
        Object.entries(DROP_UPGRADE_ODDS).map(([l, n]) => [l, Number(n)]),
      ),
    );
    // The column holds a drop to the same ceiling.
    expect(sql).toContain(
      `check (upgrade_level between 0 and ${MAX_DROP_UPGRADE_LEVEL})`,
    );
  });

  it("drops the class instruments, now and then upgraded", () => {
    const loot = new Map(bossLootWeights().map((w) => [w.itemId, w]));
    for (const id of ["lute", "compact-discs", "worn-stick", "old-cymbal"]) {
      expect(loot.get(id)?.upgradable).toBe(true);
    }
  });

  it("falls off below an item's level as a listening drop does", () => {
    expect(Number(roll.match(/p\.drop_level\), (\d+)\)/)?.[1])).toBe(
      DROP_LEVEL_FALLOFF,
    );
  });

  it("drops BOSS_BONUS_DROPS of them per herzie", () => {
    expect(settle).toContain(`generate_series(1, ${BOSS_BONUS_DROPS})`);
  });

  it("leans rarer than a listening drop", () => {
    /** The share of the weight on rare-or-better items. */
    const rareShare = (
      weightOf: (itemId: string, rarity: Rarity) => number,
    ) => {
      let rare = 0;
      let total = 0;
      for (const { itemId } of bossLootWeights()) {
        const rarity = getItem(itemId)?.rarity ?? "common";
        const w = weightOf(itemId, rarity);
        total += w;
        if (rarity !== "common" && rarity !== "uncommon") rare += w;
      }
      return rare / total;
    };
    const boss = new Map(bossLootWeights().map((w) => [w.itemId, w.weight]));
    const listening = rareShare(
      (id, rarity) =>
        ITEM_DROP_WEIGHT_OVERRIDES[id] ?? RARITY_DROP_WEIGHTS[rarity],
    );
    expect(rareShare((id) => boss.get(id) ?? 0)).toBeGreaterThan(listening);
  });
});

describe("drops that come upgraded", () => {
  /** The share of upgradable drops at each level, +1 first. */
  const shares = Array.from(
    { length: MAX_DROP_UPGRADE_LEVEL },
    (_, i) => 1 / (DROP_UPGRADE_ODDS[i + 1] ?? Number.POSITIVE_INFINITY),
  );

  it("never comes at +10: the rarest band is +9, and past it +0", () => {
    expect(MAX_DROP_UPGRADE_LEVEL).toBe(MAX_ITEM_UPGRADE_LEVEL - 1);
    expect(DROP_UPGRADE_ODDS[MAX_ITEM_UPGRADE_LEVEL]).toBeUndefined();
    // Just inside the end of each level's band, and just past the last.
    let end = 0;
    shares.forEach((share, i) => {
      end += share;
      expect(rollDropUpgradeLevel("lute", () => end - 1e-12)).toBe(i + 1);
    });
    expect(rollDropUpgradeLevel("lute", () => end)).toBe(0);
    expect(rollDropUpgradeLevel("lute", () => 1 - Number.EPSILON)).toBe(0);
    for (let i = 0; i < 100_000; i++) {
      expect(rollDropUpgradeLevel("lute", () => i / 100_000)).toBeLessThan(
        MAX_ITEM_UPGRADE_LEVEL,
      );
    }
  });

  it("is rarer the higher the level, and past +3 rarer than 1 in 1,000", () => {
    for (let i = 1; i < shares.length; i++) {
      expect(shares[i]).toBeLessThan(shares[i - 1]);
    }
    const upgraded = shares.reduce((a, b) => a + b, 0);
    // Uncommon: a few percent of drops, not one in ten.
    expect(upgraded).toBeGreaterThan(0.03);
    expect(upgraded).toBeLessThan(0.1);
    expect(shares.slice(3).reduce((a, b) => a + b, 0)).toBeLessThan(1 / 1000);
  });

  it("always comes at +0 for what can't be upgraded", () => {
    for (const id of ["cd", "power-dice-1", "safety-pick", "tonewood"]) {
      expect(isUpgradableItem(getItem(id))).toBe(false);
      for (const r of [0, 1e-9, 0.01, 0.5]) {
        expect(rollDropUpgradeLevel(id, () => r)).toBe(0);
      }
    }
    expect(isUpgradableItem(getItem("lute"))).toBe(true);
    expect(rollDropUpgradeLevel("lute", () => 0)).toBe(1);
  });

  it("can drop a class instrument from listening's pool", () => {
    for (const id of ["lute", "compact-discs", "worn-stick", "old-cymbal"]) {
      expect(NON_DROPPABLE_ITEM_IDS as readonly string[]).not.toContain(id);
    }
  });
});

describe("cloaks", () => {
  const CLOAKS = [
    "troubadour-mantle",
    "groove-cape",
    "drumhide-cloak",
    "tailwind-cloak",
  ];

  it("has a back slot, single-valued like the spirit", () => {
    expect(EQUIP_SLOTS).toContain("back");
    expect(EQUIPPED_SLOTS).toContain("back");
    expect(EQUIP_SLOT_LABELS.back).toBe("Back");
    expect(findEquippedSlot({ back: "groove-cape" }, "groove-cape")).toBe(
      "back",
    );
    expect(normalizeEquipped({ back: "groove-cape" }).back).toBe("groove-cape");
  });

  it("are stage-3 back items, typed as cloaks, with a deck box of their own", () => {
    for (const id of CLOAKS) {
      const item = getItem(id);
      expect(item?.equipSlot).toBe("back");
      expect(item?.minStage).toBe(3);
      expect(item?.rarity).toBe("legendary");
      expect(item && getItemType(item)).toBe("cloak");
    }
    const group = DECK_SLOT_GROUPS.find((g) => g.label === "Back");
    expect(group?.slots).toEqual(["back"]);
    // Back and Feet both added one: 16 before them.
    expect(DECK_TOTAL_SLOTS).toBe(18);
  });

  it("class cloaks come only from reward pools; the Tailwind Cloak never drops", () => {
    const boss = new Set(bossLootWeights().map((w) => w.itemId));
    for (const id of BOSS_ONLY_ITEM_IDS) {
      expect(NON_DROPPABLE_ITEM_IDS).toContain(id);
      expect(boss.has(id)).toBe(false);
    }
    expect(NON_DROPPABLE_ITEM_IDS).toContain("tailwind-cloak");
    expect(boss.has("tailwind-cloak")).toBe(false);
  });

  it("the Tailwind Cloak adds move speed and can't take a die", () => {
    const worn: ItemUnit[] = [
      {
        id: "c",
        itemId: "tailwind-cloak",
        equippedSlot: "back",
        upgradeLevel: 0,
      } as ItemUnit,
      {
        id: "d",
        itemId: "power-dice-1",
        equippedSlot: null,
        upgradeLevel: 0,
      } as ItemUnit,
    ];
    expect(getHerzieStatsFromUnits(worn).moveSpeed).toBe(8);
    expect(applyItemUpgrade(worn, "power-dice-1", "c")).toEqual({
      ok: false,
      reason: "not-upgradable",
    });
    const grooveUnits = worn.map((u) =>
      u.id === "c" ? { ...u, itemId: "groove-cape" } : u,
    );
    expect(applyItemUpgrade(grooveUnits, "power-dice-1", "c").ok).toBe(true);
  });

  it("caps move speed so a sprint stays inside the Town server's slack", () => {
    expect(
      getHerzieStats({ back: "tailwind-cloak" }, { "tailwind-cloak": 50 })
        .moveSpeed,
    ).toBe(MAX_MOVE_SPEED);
    // town-server rules.ts lets a mover cover TOWN_SPRINT_SPEED × 1.8 a
    // second before it corrects them; the fastest gear must stay under it.
    expect(TOWN_SPRINT_SPEED * (1 + MAX_MOVE_SPEED / 100)).toBeLessThan(
      TOWN_SPRINT_SPEED * 1.8,
    );
  });

  it("lets the fastest gear count in full, upgrades and all", () => {
    // Each slot's fastest item at the top upgrade level (a die adds 1 to
    // every stat it has), worn together: none of it held back by the cap.
    const best = new Map<string, number>();
    for (const item of ITEMS) {
      const speed = item.stats?.moveSpeed;
      if (!speed || !item.equipSlot) continue;
      const top = speed + (item.noUpgrade ? 0 : MAX_ITEM_UPGRADE_LEVEL);
      best.set(item.equipSlot, Math.max(best.get(item.equipSlot) ?? 0, top));
    }
    const fastest = [...best.values()].reduce((a, b) => a + b, 0);
    expect(fastest).toBeLessThanOrEqual(MAX_MOVE_SPEED);
    const upgraded = getHerzieStatsFromUnits([
      unit("f", "eivinds-evasive-pair", MAX_ITEM_UPGRADE_LEVEL, "feet"),
      unit("w", "eivinds-wings", MAX_ITEM_UPGRADE_LEVEL, "back"),
    ]);
    expect(upgraded.moveSpeed).toBe(45);
  });
});

describe("class sets", () => {
  const CLOAK_OF: Record<HerzieClass, string> = {
    bard: "troubadour-mantle",
    record_slinger: "groove-cape",
    percussionist: "drumhide-cloak",
  };

  it("builds one set round each class cloak: head, body, back, feet", () => {
    const boss = new Set(bossLootWeights().map((w) => w.itemId));
    for (const cls of CLASS_IDS) {
      const set = getItemSet(CLOAK_OF[cls]);
      expect(set?.bonus).toBeDefined();
      const pieces = (set?.itemIds ?? []).map((id) => getItem(id));
      expect(pieces.map((p) => p?.equipSlot).sort()).toEqual([
        "back",
        "body",
        "feet",
        "head",
      ]);
      for (const item of pieces) {
        expect(item?.rarity).toBe("legendary");
        expect(item?.requiredClass).toBe(cls);
        // Never worn before stage 2 (level 10).
        expect(item?.minStage).toBeGreaterThanOrEqual(2);
        // The cloak only from a fight's reward pools; the rest drop at
        // random, from listening and a boss's loot alike.
        const cloak = item?.id === CLOAK_OF[cls];
        expect(BOSS_ONLY_ITEM_IDS.includes(item?.id as never)).toBe(cloak);
        expect(NON_DROPPABLE_ITEM_IDS.includes(item?.id as never)).toBe(cloak);
        expect(boss.has(item?.id ?? "")).toBe(!cloak);
      }
    }
  });

  it("adds the set's bonus only with all four worn, upgrades on top", () => {
    const full = [
      unit("h", "drumhide-helm", 2, "head"),
      unit("b", "drumhide-gorget", 0, "body"),
      unit("c", "drumhide-cloak", 0, "back"),
      unit("f", "drumhide-boots", 0, "feet"),
    ];
    // 12 + 8 + 15 + 6 from the pieces, 2 from the helm's upgrade, 10 from
    // the set.
    expect(getHerzieStatsFromUnits(full).def).toBe(53);
    expect(getHerzieStatsFromUnits(full.slice(0, 3)).def).toBe(37);
    expect(
      getHerzieStats({
        head: "groove-cap",
        body: "spindle-chain",
        back: "groove-cape",
        feet: "groove-kicks",
      }).critChance,
    ).toBe(6 + 3 + 3 + 5);
  });

  it("has an items row for each new piece with the catalog's rules", () => {
    const sql = readFileSync(
      new URL(
        "../../../supabase/migrations/00150_class_sets.sql",
        import.meta.url,
      ),
      "utf8",
    );
    // Names and descriptions are left out: they're edited in the admin,
    // against items.ts, and nothing reads the table's copies.
    const rows = [
      ...sql.matchAll(
        /\('([a-z-]+)', '(?:[^']|'')*', '(?:[^']|'')*',\s*'(\w+)', (\d+), NULL, false, true, '(\w+)', (NULL|\d), '(\w+)'\)/g,
      ),
    ].map(([, id, rarity, sell, slot, stage, cls]) => ({
      id,
      rarity,
      sellPrice: Number(sell),
      equipSlot: slot,
      minStage: SHOES_RAISED_IN_00182.has(id)
        ? 3
        : stage === "NULL"
          ? undefined
          : Number(stage),
      requiredClass: cls,
    }));
    const cloaks = new Set(Object.values(CLOAK_OF));
    const pieces = ITEM_SETS.filter((s) =>
      s.itemIds.some((id) => cloaks.has(id)),
    ).flatMap((s) => s.itemIds.filter((id) => !cloaks.has(id)));
    expect(rows.map((r) => r.id).sort()).toEqual(pieces.sort());
    for (const row of rows) {
      const item = getItem(row.id);
      expect(row).toEqual({
        id: item?.id,
        rarity: item?.rarity,
        sellPrice: item?.sellPrice,
        equipSlot: item?.equipSlot,
        minStage: item?.minStage,
        requiredClass: item?.requiredClass,
      });
    }
  });
});

describe("Wilds loot", () => {
  const bits = {
    tonewood: ["Tonewood", "common", 3],
    "sky-string": ["Sky String", "uncommon", 8],
    "storm-hide": ["Storm Hide", "rare", 25],
    resonite: ["Resonite", "legendary", 80],
  } as const;
  const instruments = {
    "wildwood-lute": {
      name: "Wildwood Lute",
      slot: "main_hand",
      cls: "bard",
      stats: { euphony: 18, sonicPower: 5 },
    },
    "stormcut-discs": {
      name: "Stormcut Discs",
      slot: "main_hand",
      cls: "record_slinger",
      stats: { sonicPower: 12, critChance: 8, critDamage: 38 },
    },
    "thunderhide-sticks": {
      name: "Thunderhide Sticks",
      slot: "main_hand",
      cls: "percussionist",
      stats: { sonicPower: 6, critChance: 3 },
    },
    "storm-cymbal": {
      name: "Storm Cymbal",
      slot: "off_hand",
      cls: "percussionist",
      stats: { def: 15 },
    },
  } as const;

  it("has every bit, a plain stackable card", () => {
    expect(Object.keys(bits).sort()).toEqual([...WILDS_BITS].sort());
    for (const [id, [name, rarity, sell]] of Object.entries(bits)) {
      const item = getItem(id);
      expect(item).toMatchObject({ name, rarity, sellPrice: sell });
      expect(item?.stackable, id).toBe(true);
      expect(item?.equipable, id).toBeFalsy();
      expect(item?.stats, id).toBeUndefined();
      // In the bag like any card (a deck item: one tile a stack).
      expect(getItemCategory(item as ItemDef), id).toBe("deck");
      expect(item?.frames.length, id).toBeGreaterThan(0);
    }
  });

  it("has every Wilds instrument, as the contract has it", () => {
    expect(Object.keys(instruments).sort()).toEqual(
      WILDS_RECIPES.map((r) => r.id).sort(),
    );
    for (const [id, def] of Object.entries(instruments)) {
      const item = getItem(id);
      expect(item).toMatchObject({
        name: def.name,
        rarity: "rare",
        sellPrice: 40,
        equipable: true,
        equipSlot: def.slot,
        minStage: 2,
        requiredClass: def.cls,
      });
      expect(item?.stats, id).toEqual(def.stats);
      expect(item?.stackable, id).toBeFalsy();
      expect(item?.frames.length, id).toBeGreaterThan(0);
    }
  });

  it("makes each one about half as strong again as its base, in its slot", () => {
    for (const r of WILDS_RECIPES) {
      const base = getItem(r.base);
      const wild = getItem(r.id);
      expect(wild?.equipSlot, r.id).toBe(base?.equipSlot);
      expect(wild?.requiredClass, r.id).toBe(base?.requiredClass);
      for (const [key, v] of Object.entries(base?.stats ?? {}))
        expect(
          wild?.stats?.[key as keyof typeof wild.stats],
          `${r.id} ${key}`,
        ).toBeGreaterThanOrEqual((v ?? 0) * 1.4);
    }
  });

  it("never drops from the normal pools", () => {
    for (const id of [...WILDS_BITS, ...WILDS_RECIPES.map((r) => r.id)])
      expect(NON_DROPPABLE_ITEM_IDS as readonly string[]).toContain(id);
  });

  it("has a painted icon for each, not the generic one", () => {
    const grids: Record<string, { grid: string[]; palette: string[] }> =
      itemIconGrids;
    for (const id of [...WILDS_BITS, ...WILDS_RECIPES.map((r) => r.id)]) {
      const icon = grids[id];
      expect(icon, id).toBeDefined();
      expect(icon.grid.length, id).toBe(24);
      for (const row of icon.grid) {
        expect(row.length, id).toBe(24);
        for (const ch of row)
          if (ch !== ".")
            expect(Number.parseInt(ch, 16), id).toBeLessThan(
              icon.palette.length,
            );
      }
    }
  });
});
