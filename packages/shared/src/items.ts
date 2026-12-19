/**
 * Item definitions with 3D ASCII art renderers.
 * Ported from CLI — uses HTML color spans instead of chalk.
 *
 * Two independent rendering rigs live here: the flat rotating card/icon rig
 * (CORNERS/UVS/renderIconCard, used by every card-type item) and Power
 * Dice's own rendered-cube rig (DICE_CORNERS/DICE_FACES/renderPowerDiceFrame,
 * see the block comment above it) — a die needed to read as an actual solid,
 * not a card with a die-face icon painted on it. Both share `project`/
 * `triUV`, nothing else.
 */

// Imported from the leaf module rather than the package barrel: the barrel
// re-exports this file, and that cycle left RAINBOW_RAMP undefined while the
// item frames were being generated at module load.
import {
  CHAR_ASPECT,
  col,
  cross,
  dot3,
  FF_PINK_RAMP,
  FYLLINGS_BLACK_RAMP,
  GOLD_RAMP,
  LATTE_RAMP,
  LIGHT,
  normV,
  OCEAN_RAMP,
  PUMPKIN_RAMP,
  RAINBOW_RAMP,
  RAMP_ITEM,
  rotX,
  rotY,
  rotZ,
  TEAL_RAMP,
  type V2,
  type V3,
  VIOLET_RAMP,
} from "./ascii3d.js";
import type { HerzieClass } from "./classes.js";
import { levelForStage } from "./leveling.js";
import { isLoadoutIndex, type LoadoutIndex } from "./loadouts.js";
import {
  levelStats,
  normalizeStatPoints,
  STAT_TUNING,
  type StatPoints,
  timingCritChance,
} from "./stats.js";
import { BOSS_DAMAGE_PER_MINUTE, type Stage } from "./types.js";

export type Rarity = "common" | "uncommon" | "rare" | "legendary" | "mythic";

/** Inventory grouping. Most items are cards (some grant a visual, some a bonus); "misc" is for non-card items. */
export type ItemCategory = "deck" | "misc";

/** Catalog equip categories (item.equip_slot). Ground items choose a side at equip time.
 * "modifier" stacks up to MAX_MODIFIERS — see EQUIPPED_SLOTS below, it isn't one of the
 * single-value slots. "spirit" holds one pickup pet (see hasPickupSpiritEquipped). */
export const EQUIP_SLOTS = [
  "head",
  "face",
  "body",
  "scenery",
  "ground",
  "spirit",
  "color",
  "modifier",
  "main_hand",
  "off_hand",
  "back",
  "feet",
] as const;
export type EquipSlot = (typeof EQUIP_SLOTS)[number];

/** Single-value keys stored on herzies.equipped — ground splits into left/right instance
 * slots. Modifier items are tracked separately via the `modifier` array on Equipped, since
 * any number of them can be equipped at once (see Equipped below). */
export const EQUIPPED_SLOTS = [
  "head",
  "face",
  "body",
  "scenery",
  "ground_left",
  "ground_right",
  "spirit",
  "color",
  "main_hand",
  "off_hand",
  "back",
  "feet",
] as const;
export type EquippedSlot = (typeof EQUIPPED_SLOTS)[number];

/** Modifier items stack in Equipped.modifier, but only up to this many at once
 * (enforced server-side in the equip route; the desktop UI also disables the
 * Equip action once this cap is hit, for instant feedback). */
export const MAX_MODIFIERS = 6;

export type GroundSide = "left" | "right";

/** Slot-keyed map of currently equipped item IDs. `modifier` is a list (up to
 * MAX_MODIFIERS) rather than a single-value slot, since more than one modifier
 * item can be equipped at once. */
export type Equipped = Partial<Record<EquippedSlot, string>> & {
  modifier?: string[];
};

export function groundSlot(side: GroundSide): EquippedSlot {
  return side === "left" ? "ground_left" : "ground_right";
}

/** The catalog equip slot an item must have to fill a given stored slot —
 * the inverse of the ground split, since both ground_left and ground_right
 * are filled by items whose catalog `equipSlot` is plain "ground". Every
 * other key is spelled identically in both sets. */
export function equipSlotFor(slot: EquippedSlot): EquipSlot {
  return slot === "ground_left" || slot === "ground_right" ? "ground" : slot;
}

/** Which side a ground slot key refers to, for the reverse trip. */
export function groundSideOf(slot: EquippedSlot): GroundSide | undefined {
  if (slot === "ground_left") return "left";
  if (slot === "ground_right") return "right";
  return undefined;
}

export function equippedItemIds(
  equipped: Equipped | null | undefined,
): string[] {
  if (!equipped) return [];
  const single = Object.values(equipped).filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  return [...single, ...(equipped.modifier ?? [])];
}

export function findEquippedSlot(
  equipped: Equipped | null | undefined,
  itemId: string,
): EquippedSlot | null {
  if (!equipped) return null;
  for (const slot of EQUIPPED_SLOTS) {
    if (equipped[slot] === itemId) return slot;
  }
  return null;
}

/** Whether a spirit is worn. Every spirit auto-collects pending world drops,
 * so the player doesn't have to click them up off the ground. */
export function hasPickupSpiritEquipped(
  equipped: Equipped | null | undefined,
): boolean {
  return !!equipped?.spirit;
}

export function isModifierEquipped(
  equipped: Equipped | null | undefined,
  itemId: string,
): boolean {
  return !!equipped?.modifier?.includes(itemId);
}

/** Every player's starting bank capacity: the desktop Cards grid's first
 * three rows of six (see InventoryView's GRID_COLS, which must stay in sync
 * with this). A player's actual capacity is this plus what they've bought —
 * see `bankCapacity`. Exported here so non-UI code (e.g. deciding whether to
 * warn before a purchase or pickup) doesn't have to duplicate the
 * slot-counting rules below. */
export const BANK_SLOT_COUNT = 18;

/** Slots one Inventory Expansion adds. Two full grid rows, so the extra
 * capacity always lands on whole rows of the scrolling grid. */
export const BANK_EXPANSION_SLOTS = 12;

/** How many expansions one player can own. Enforced at checkout only — never
 * once the money is taken — so two concurrent checkouts can overshoot it by
 * one, which is harmless. */
export const MAX_BANK_EXPANSIONS = 5;

/** A player's bank capacity given how many expansions they own. Everything
 * that asks "is there room" takes this rather than reading BANK_SLOT_COUNT,
 * so a bought expansion is honoured everywhere at once. Tolerates a missing or
 * junk count (an older payload) as none owned. */
export function bankCapacity(expansions: number | null | undefined): number {
  const owned =
    typeof expansions === "number" && Number.isFinite(expansions)
      ? Math.max(0, Math.floor(expansions))
      : 0;
  return BANK_SLOT_COUNT + owned * BANK_EXPANSION_SLOTS;
}

/** The only two item facts bank-slot counting needs. */
export interface BankItemInfo {
  stackable?: boolean;
  category: ItemCategory;
}

/**
 * Resolves those facts for an item id. Defaults to the bundled catalog; server
 * code that has no catalog (the Edge Functions) passes one built from the
 * `items` table instead, so there is one slot-counting implementation rather
 * than a second one to keep in sync.
 */
export type BankItemLookup = (itemId: string) => BankItemInfo | undefined;

const catalogBankLookup: BankItemLookup = (itemId) => {
  const item = getItem(itemId);
  if (!item) return undefined;
  return { stackable: item.stackable, category: getItemCategory(item) };
};

/** How many bank slots (see `bankCapacity`) `inventory`
 * currently needs: one slot per stackable item id owned (any quantity),
 * plus one per unit of a non-stackable item — except whatever's currently
 * equipped, which reserves a unit as "worn" and frees its bank slot. Mirrors
 * the slot-key expansion InventoryView uses to lay out its grid. Copies put
 * away in the other loadout never reach it: inventory_v2 leaves them out.
 * The SQL twin is 00152 bag_slots_used, which can't skip non-"deck" items
 * (the items table has no category; none exist yet): keep the two equal. */
export function bankSlotsUsed(
  inventory: Record<string, number> | null | undefined,
  equipped: Equipped | null | undefined,
  lookup: BankItemLookup = catalogBankLookup,
): number {
  if (!inventory) return 0;
  let count = 0;
  for (const [itemId, qty] of Object.entries(inventory)) {
    if (qty <= 0) continue;
    const item = lookup(itemId);
    if (item && item.category !== "deck") continue;
    const isEquipped =
      findEquippedSlot(equipped, itemId) !== null ||
      isModifierEquipped(equipped, itemId);
    if (item?.stackable) {
      // A stackable item frees its slot only once every owned copy is
      // equipped — applyEquip never lets the same id occupy two modifier
      // slots, so "equipped" here means at most one unit is worn.
      if (!isEquipped || qty > 1) count += 1;
      continue;
    }
    count += Math.max(0, isEquipped ? qty - 1 : qty);
  }
  return count;
}

/** Whether the bank has no free slot left for a fresh item — see
 * bankSlotsUsed. `capacity` is the player's own (`bankCapacity`), required
 * rather than defaulted so a caller that forgets it fails to compile instead of
 * quietly treating an expanded bank as the starting 18. */
export function isBankFull(
  inventory: Record<string, number> | null | undefined,
  equipped: Equipped | null | undefined,
  capacity: number,
  lookup: BankItemLookup = catalogBankLookup,
): boolean {
  return bankSlotsUsed(inventory, equipped, lookup) >= capacity;
}

/**
 * Whether one more of `itemId` would fit in the bank.
 *
 * Not the same question as `isBankFull`: a stackable item the player already
 * owns shares its existing slot, so it still fits at capacity. Gate item
 * *acquisition* on this rather than on `isBankFull`, or a full bank wrongly
 * blocks picking up another copy of something already stacked there.
 *
 * Pass a `lookup` to source item facts from somewhere other than the bundled
 * catalog — server code can build one from the `items` table.
 */
export function hasRoomFor(
  inventory: Record<string, number> | null | undefined,
  equipped: Equipped | null | undefined,
  itemId: string,
  capacity: number,
  lookup: BankItemLookup = catalogBankLookup,
): boolean {
  const current = inventory ?? {};
  const next = { ...current, [itemId]: (current[itemId] ?? 0) + 1 };
  return bankSlotsUsed(next, equipped, lookup) <= capacity;
}

/** Normalize API/cache payloads that may still be a legacy string[]. */
export function normalizeEquipped(raw: unknown): Equipped {
  if (!raw || typeof raw !== "object") return {};
  if (Array.isArray(raw)) {
    // Legacy array — drop side info; callers should re-equip after migration.
    return {};
  }
  const out: Equipped = {};
  for (const slot of EQUIPPED_SLOTS) {
    const v = (raw as Record<string, unknown>)[slot];
    if (typeof v === "string" && v.length > 0) out[slot] = v;
  }
  const modifierRaw = (raw as Record<string, unknown>).modifier;
  if (Array.isArray(modifierRaw)) {
    const ids = modifierRaw.filter(
      (id): id is string => typeof id === "string" && id.length > 0,
    );
    if (ids.length > 0) out.modifier = ids;
  } else if (typeof modifierRaw === "string" && modifierRaw.length > 0) {
    out.modifier = [modifierRaw];
  }
  return out;
}

/** Where a unit is worn: one of the stored slot keys, or "modifier" for the
 * capped list. Mirrors item_units.equipped_slot. */
export type UnitSlot = EquippedSlot | "modifier";

/**
 * One owned copy of an item — the unit of ownership. It is what a bank tile is,
 * what gets sold, traded and worn, and what a dice upgrade lands on.
 *
 * Until these existed an item was only a count against its catalog id, so
 * anything that could differ between two copies (an upgrade level) could only
 * be a property of the whole item type: upgrade one Box of Boom and every Box
 * of Boom was upgraded.
 *
 * `inventory`/`equipped`/`itemUpgrades` still exist as derived views (the
 * server recomputes them from the units) for readers that only need "how many"
 * or "which ids are worn"; anything that has to tell copies apart reads these.
 */
export interface ItemUnit {
  id: string;
  itemId: string;
  upgradeLevel: number;
  equippedSlot: UnitSlot | null;
  /** The inactive loadout holding this copy (00152 `loadout_items`), or
   * absent. A held copy that isn't worn is put away: out of the bag, and it
   * can't be sold, listed, traded or spent until it's taken off again. A worn
   * copy can be held too (the same copy in both loadouts). */
  heldBy?: LoadoutIndex;
}

const UNIT_SLOTS: readonly string[] = [...EQUIPPED_SLOTS, "modifier"];

/** Whether a copy is in the bag: not worn and not put away in the other
 * loadout. The same rule as the SQL `inventory_v2` projection (00152). */
export function isInBag(unit: ItemUnit): boolean {
  return unit.equippedSlot === null && unit.heldBy === undefined;
}

/** Parse an untrusted units payload (an API response, a local cache), dropping
 * anything malformed rather than trusting its shape. */
export function normalizeUnits(raw: unknown): ItemUnit[] {
  if (!Array.isArray(raw)) return [];
  const out: ItemUnit[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const r = entry as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.itemId !== "string") continue;
    const unit: ItemUnit = {
      id: r.id,
      itemId: r.itemId,
      upgradeLevel: typeof r.upgradeLevel === "number" ? r.upgradeLevel : 0,
      equippedSlot:
        typeof r.equippedSlot === "string" &&
        UNIT_SLOTS.includes(r.equippedSlot)
          ? (r.equippedSlot as UnitSlot)
          : null,
    };
    if (isLoadoutIndex(r.heldBy)) unit.heldBy = r.heldBy;
    out.push(unit);
  }
  return out;
}

/** `{itemId: count}` — the legacy inventory shape, derived. Copies put away in
 * the other loadout (held, not worn) are left out, the same as the
 * `inventory_v2` projection the server derives it from (00152). */
export function unitsToInventory(
  units: readonly ItemUnit[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const u of units) {
    if (u.equippedSlot === null && u.heldBy !== undefined) continue;
    out[u.itemId] = (out[u.itemId] ?? 0) + 1;
  }
  return out;
}

/** The id-keyed `Equipped` shape (what the renderer draws from), derived. The
 * modifier list keeps the order the units arrive in. */
export function unitsToEquipped(units: readonly ItemUnit[]): Equipped {
  const equipped: Equipped = {};
  const modifier: string[] = [];
  for (const u of units) {
    if (u.equippedSlot === null) continue;
    if (u.equippedSlot === "modifier") modifier.push(u.itemId);
    else equipped[u.equippedSlot] = u.itemId;
  }
  if (modifier.length > 0) equipped.modifier = modifier;
  return equipped;
}

/**
 * One tile in the bank grid. A stack of interchangeable copies (a stackable
 * item, which never carries per-unit state) is one tile with a count; every
 * other copy is a tile of its own, since each has its own upgrade level.
 */
export interface BankTile {
  /** A stable identity for arranging tiles in the grid: the copy's own id for
   * a single copy, `stack:<itemId>` for a stack. */
  key: string;
  itemId: string;
  /** The copies behind this tile — one for a single copy, every unworn copy of
   * a stack (oldest first). */
  unitIds: string[];
  /** Upgrade level of a single copy; always 0 for a stack. */
  upgradeLevel: number;
}

/**
 * The bank grid's tiles: every copy in the bag (see `isInBag`) in the "deck"
 * category, with a stackable item's copies folded into one tile. Always exactly
 * as many tiles as `bankSlotsUsed` counts slots for the `inventory_v2`
 * projection — they are the same rule, one returning the tiles and the other
 * their number.
 */
export function bankTiles(
  units: readonly ItemUnit[],
  lookup: BankItemLookup = catalogBankLookup,
): BankTile[] {
  const tiles: BankTile[] = [];
  const stacks = new Map<string, BankTile>();
  for (const u of units) {
    if (!isInBag(u)) continue;
    const info = lookup(u.itemId);
    if (info && info.category !== "deck") continue;
    if (info?.stackable) {
      const stack = stacks.get(u.itemId);
      if (stack) {
        stack.unitIds.push(u.id);
      } else {
        const tile: BankTile = {
          key: `stack:${u.itemId}`,
          itemId: u.itemId,
          unitIds: [u.id],
          upgradeLevel: 0,
        };
        stacks.set(u.itemId, tile);
        tiles.push(tile);
      }
    } else {
      tiles.push({
        key: u.id,
        itemId: u.itemId,
        unitIds: [u.id],
        upgradeLevel: u.upgradeLevel,
      });
    }
  }
  return tiles;
}

/**
 * Whether going from `before` to `after` grows the bag past `capacity`: the
 * rule equip_unit and switch_loadout (00152 bag_would_overflow) refuse a
 * change with "bag-full" on, so a prediction can refuse it the same way. A
 * change that doesn't grow the bag always passes, even over capacity, so a
 * swap never gets stuck.
 */
export function growsBagPastCapacity(
  before: readonly ItemUnit[],
  after: readonly ItemUnit[],
  capacity: number,
  lookup: BankItemLookup = catalogBankLookup,
): boolean {
  const used = bankTiles(after, lookup).length;
  return used > capacity && used > bankTiles(before, lookup).length;
}

/** Copies of one item, plainest first — unworn before worn, then lowest level,
 * then in the order given (oldest first). What "sell/offer N of this item"
 * means when it can't say which copies: a spare goes before one you've
 * invested in or are wearing. Copies the other loadout holds are left out:
 * they can't be sold or offered while it holds them. */
export function unitsPlainestFirst(
  units: readonly ItemUnit[],
  itemId: string,
): ItemUnit[] {
  return units
    .filter((u) => u.itemId === itemId && u.heldBy === undefined)
    .map((u, order) => ({ u, order }))
    .sort(
      (a, b) =>
        Number(a.u.equippedSlot !== null) - Number(b.u.equippedSlot !== null) ||
        a.u.upgradeLevel - b.u.upgradeLevel ||
        a.order - b.order,
    )
    .map(({ u }) => u);
}

/** The ids of the `quantity` plainest copies of an item, or null if the player
 * doesn't own that many. */
export function pickPlainestUnitIds(
  units: readonly ItemUnit[],
  itemId: string,
  quantity: number,
): string[] | null {
  const ordered = unitsPlainestFirst(units, itemId);
  return ordered.length >= quantity
    ? ordered.slice(0, quantity).map((u) => u.id)
    : null;
}

/** Copies of one item, best first — worn before unworn, then highest level,
 * then in the order given. The copy worth keeping when the rest are spares. */
export function unitsBestFirst(
  units: readonly ItemUnit[],
  itemId: string,
): ItemUnit[] {
  return units
    .filter((u) => u.itemId === itemId)
    .map((u, order) => ({ u, order }))
    .sort(
      (a, b) =>
        Number(b.u.equippedSlot !== null) - Number(a.u.equippedSlot !== null) ||
        b.u.upgradeLevel - a.u.upgradeLevel ||
        a.order - b.order,
    )
    .map(({ u }) => u);
}

/** The copy of an item that "the item" most plausibly means: the one worn if
 * any, else the best one owned. For surfaces that only know an item id. */
export function bestUnitOf(
  units: readonly ItemUnit[],
  itemId: string,
): ItemUnit | undefined {
  return unitsBestFirst(units, itemId)[0];
}

/** Why an equip/unequip can't be applied. Whether an item is equipable at all
 * is the caller's lookup (the `equipSlot` it passes in). */
export type EquipRejection =
  | "not-owned"
  | "already-equipped"
  | "not-equipped"
  | "max-modifiers"
  | "missing-side"
  | "no-slot"
  | "stage-too-low"
  | "class-required";

/** The stage gate an equip is checked against: the item's `minStage` and the
 * herzie's current stage. Like `equipSlot`, it's passed in because the server
 * reads it from the items row and the client from the bundled catalog. */
export interface StageGate {
  minStage?: number;
  stage: number;
  /** The item's `requiredClass`, and the herzie's class. */
  requiredClass?: HerzieClass;
  herzieClass?: HerzieClass | null;
}

/** Whether a herzie at `stage` is grown enough to wear `item`. */
export function meetsMinStage(
  item: Pick<ItemDef, "minStage"> | undefined,
  stage: number,
): boolean {
  return stage >= (item?.minStage ?? 1);
}

export type EquipOutcome =
  | { ok: true; units: ItemUnit[] }
  | { ok: false; reason: EquipRejection };

/**
 * What equipping or unequipping one specific unit does. The equip_unit RPC does
 * the same thing under a row lock to persist it; the desktop applies this to
 * predict the result, and sharing the rules is what lets the prediction match
 * the server's answer so the real response lands as a no-op rather than a
 * visible correction.
 *
 * Pure: never mutates `units`. `equipSlot` is passed in because the server
 * reads it from the items row and the client from the bundled catalog.
 *
 * Two behaviours worth knowing:
 *  - Equipping a copy of an item whose OTHER copy is worn is a swap, never a
 *    second equip — one copy of an item worn at a time has always been the
 *    rule, and it's what stops a stat being counted twice.
 *  - Equipping into an occupied single-value slot displaces the incumbent
 *    (swapping a hat shouldn't need an explicit unequip first); the displaced
 *    copy returns to the bank.
 *
 * `heldBy` rides along untouched: a held copy taken off stays put away in
 * the other loadout. Bag capacity isn't checked here; equip_unit refuses a
 * change that would overflow it ("bag-full", see growsBagPastCapacity).
 */
export function applyEquip(
  units: readonly ItemUnit[],
  unitId: string,
  action: "equip" | "unequip",
  equipSlot: EquipSlot | undefined,
  side?: GroundSide,
  gate?: StageGate,
): EquipOutcome {
  const unit = units.find((u) => u.id === unitId);
  if (!unit) return { ok: false, reason: "not-owned" };

  if (action === "unequip") {
    if (unit.equippedSlot === null)
      return { ok: false, reason: "not-equipped" };
    return {
      ok: true,
      units: units.map((u) =>
        u.id === unitId ? { ...u, equippedSlot: null } : u,
      ),
    };
  }

  if (!equipSlot) return { ok: false, reason: "no-slot" };
  if (gate && gate.stage < (gate.minStage ?? 1)) {
    return { ok: false, reason: "stage-too-low" };
  }
  if (gate?.requiredClass && gate.herzieClass !== gate.requiredClass) {
    return { ok: false, reason: "class-required" };
  }

  let slot: UnitSlot;
  if (equipSlot === "ground") {
    if (side !== "left" && side !== "right") {
      return { ok: false, reason: "missing-side" };
    }
    slot = groundSlot(side);
  } else {
    // Ruling out "ground" narrows EquipSlot to exactly the members UnitSlot
    // also has, so no cast is needed.
    slot = equipSlot;
  }

  if (unit.equippedSlot === slot) {
    return { ok: false, reason: "already-equipped" };
  }

  if (slot === "modifier") {
    const others = units.filter(
      (u) => u.equippedSlot === "modifier" && u.itemId !== unit.itemId,
    ).length;
    if (others >= MAX_MODIFIERS) return { ok: false, reason: "max-modifiers" };
  }

  return {
    ok: true,
    units: units.map((u) => {
      if (u.id === unitId) return { ...u, equippedSlot: slot };
      // The other worn copy of this item, if any — the swap.
      if (u.itemId === unit.itemId && u.equippedSlot !== null) {
        return { ...u, equippedSlot: null };
      }
      // Whoever held a single-value slot before.
      if (slot !== "modifier" && u.equippedSlot === slot) {
        return { ...u, equippedSlot: null };
      }
      return u;
    }),
  };
}

export type SellRejection = "not-sellable" | "not-enough";

export type SellOutcome =
  | {
      ok: true;
      units: ItemUnit[];
      earned: number;
      newCurrency: number;
    }
  | { ok: false; reason: SellRejection };

/**
 * What selling specific units does. The sell_units RPC persists it under a row
 * lock; the desktop predicts it so the grid and coin move on click instead of
 * after the round trip.
 *
 * Pure: never mutates `units`. A worn copy that is sold simply stops being
 * worn — it no longer exists — so ownership and equip state can't drift apart.
 * A copy held by the other loadout (`heldBy`) can't be sold until it's taken
 * off there: sell_units refuses it as not owned, so this does too.
 * `sellPriceOf` is the caller's price lookup (the items row on the server, the
 * bundled catalog on the client); no price means not sellable.
 */
export function applySell(
  units: readonly ItemUnit[],
  currency: number,
  unitIds: readonly string[],
  sellPriceOf: (itemId: string) => number | undefined,
): SellOutcome {
  const wanted = new Set(unitIds);
  if (wanted.size === 0) return { ok: false, reason: "not-enough" };

  const chosen = units.filter(
    (u) => wanted.has(u.id) && u.heldBy === undefined,
  );
  if (chosen.length !== wanted.size) return { ok: false, reason: "not-enough" };

  let earned = 0;
  for (const u of chosen) {
    const price = sellPriceOf(u.itemId);
    if (!price) return { ok: false, reason: "not-sellable" };
    earned += price;
  }

  return {
    ok: true,
    units: units.filter((u) => !wanted.has(u.id)),
    earned,
    newCurrency: currency + earned,
  };
}

/** How many times a card can be upgraded. The level-cap check inside
 * apply_item_upgrade (00086_dice_tiers_and_mythic.sql) and
 * item_units.upgrade_level's CHECK can't import this constant — it's
 * duplicated there as a bare 10, and they must stay in sync (same arrangement
 * as GROUND_DROP_CAP/BANK_SLOT_COUNT). */
export const MAX_ITEM_UPGRADE_LEVEL = 10;

/** Which die takes a card through which levels. A die only works inside its
 * own band — a Power Dice 3 can't be spent on a +1 card. apply_item_upgrade
 * duplicates these bands by hand (<3 → 1, <6 → 2, else 3); keep them in sync. */
export const DICE_TIERS = [
  { diceItemId: "power-dice-1", fromLevel: 0, toLevel: 3 },
  { diceItemId: "power-dice-2", fromLevel: 3, toLevel: 6 },
  { diceItemId: "power-dice-3", fromLevel: 6, toLevel: 10 },
] as const;

/** The die a card at `currentLevel` needs for its next level, or null once
 * it's maxed. */
export function requiredDiceForLevel(currentLevel: number): string | null {
  return (
    DICE_TIERS.find(
      (t) => currentLevel >= t.fromLevel && currentLevel < t.toLevel,
    )?.diceItemId ?? null
  );
}

/** Odds that an upgrade FROM this level succeeds. Levels not listed always
 * succeed; the listed ones are the risky band, where a failed roll destroys
 * the card unless a protection item (Safety Pick) is spent. Duplicated by
 * hand in apply_item_upgrade (latest: 00088) — keep them in sync. */
export const UPGRADE_SUCCESS_CHANCE: Readonly<Record<number, number>> = {
  6: 0.6,
  7: 0.45,
  8: 0.3,
  9: 0.2,
};

export function upgradeSuccessChance(currentLevel: number): number {
  return UPGRADE_SUCCESS_CHANCE[currentLevel] ?? 1;
}

/** The item that saves a card from a failed risky upgrade. */
export const SAFETY_PICK_ID = "safety-pick";

/** How a roll landed: the card went up, a failed roll was absorbed by a
 * protection item, or a failed roll broke the card. */
export type ItemUpgradeResult = "upgraded" | "kept" | "destroyed";

export type ItemUpgradeRejection =
  | "not-dice"
  | "dice-not-owned"
  | "target-not-owned"
  | "not-statted"
  | "max-level"
  | "wrong-dice"
  | "protection-not-owned"
  | "not-upgradable";

export type ItemUpgradeOutcome =
  | {
      ok: true;
      /** Units after the roll landed as `result`. */
      units: ItemUnit[];
      /** The target's level afterwards (unchanged unless upgraded). */
      newLevel: number;
      /** Odds this roll had of succeeding. */
      chance: number;
      /** Whether the protection item was actually spent — only ever on a
       * risky roll, never on a safe one even when asked for. */
      protected: boolean;
    }
  | { ok: false; reason: ItemUpgradeRejection };

/**
 * What applying a die to one specific card does — touches THAT unit and no
 * other, which is the whole point.
 *
 * The roll itself happens only in the apply_item_upgrade RPC, under a row
 * lock, so a client can never retry its way to a lucky one. This function is
 * the pre-check (every rejection, plus the odds) and, given the RPC's
 * `result`, the same state transition for tests and previews. Check order
 * matches the RPC: max-level before wrong-dice, so a +10 card says max-level
 * whichever die is offered.
 *
 * Pure: never mutates `units`. Dice and picks are fungible, so which copy is
 * consumed doesn't matter (the first unworn one, matching the RPC). "Is this a
 * statted card" can only be checked here (and in the upgrade API route) since
 * `stats` lives only in this TS catalog, never in the DB `items` table.
 */
export function applyItemUpgrade(
  units: readonly ItemUnit[],
  diceItemId: string,
  targetUnitId: string,
  options: {
    protectionItemId?: string | null;
    result?: ItemUpgradeResult;
  } = {},
): ItemUpgradeOutcome {
  const { protectionItemId = null, result = "upgraded" } = options;
  if (!getItem(diceItemId)?.dice) return { ok: false, reason: "not-dice" };

  const dice = units.find((u) => u.itemId === diceItemId && isInBag(u));
  if (!dice) return { ok: false, reason: "dice-not-owned" };

  const target = units.find((u) => u.id === targetUnitId);
  if (!target) return { ok: false, reason: "target-not-owned" };

  const targetStats = getItem(target.itemId)?.stats;
  if (!targetStats || Object.keys(targetStats).length === 0) {
    return { ok: false, reason: "not-statted" };
  }
  if (getItem(target.itemId)?.noUpgrade) {
    return { ok: false, reason: "not-upgradable" };
  }

  if (target.upgradeLevel >= MAX_ITEM_UPGRADE_LEVEL) {
    return { ok: false, reason: "max-level" };
  }

  if (requiredDiceForLevel(target.upgradeLevel) !== diceItemId) {
    return { ok: false, reason: "wrong-dice" };
  }

  const chance = upgradeSuccessChance(target.upgradeLevel);
  const risky = chance < 1;
  let pick: ItemUnit | undefined;
  if (risky && protectionItemId) {
    pick = units.find((u) => u.itemId === protectionItemId && isInBag(u));
    if (!getItem(protectionItemId)?.protection || !pick) {
      return { ok: false, reason: "protection-not-owned" };
    }
  }

  // A safe roll can't fail, whatever the caller claims.
  const landed: ItemUpgradeResult = !risky
    ? "upgraded"
    : result === "upgraded"
      ? "upgraded"
      : pick
        ? "kept"
        : "destroyed";
  const newLevel =
    landed === "upgraded" ? target.upgradeLevel + 1 : target.upgradeLevel;
  const spent = new Set([dice.id, pick?.id]);
  if (landed === "destroyed") spent.add(target.id);

  return {
    ok: true,
    units: units
      .filter((u) => !spent.has(u.id))
      .map((u) => (u.id === target.id ? { ...u, upgradeLevel: newLevel } : u)),
    newLevel,
    chance,
    protected: pick != null,
  };
}

/** The stats a herzie has. Add a key here (and a label in STAT_LABELS) and
 * every item, tooltip and total below picks it up. */
export const STAT_KEYS = [
  "sonicPower",
  "stamina",
  "euphony",
  "timing",
  "def",
  "luck",
  "critChance",
  "critDamage",
  "moveSpeed",
] as const;
export type StatKey = (typeof STAT_KEYS)[number];

/** What an item adds to its wearer. Most items add nothing, so every key is
 * optional and an item with no `stats` is the norm. */
export type ItemStats = Partial<Record<StatKey, number>>;

/** A herzie's totals: what its equipped items add up to. Derived from
 * `equipped` every time it is needed, never stored, so unequipping an item
 * takes its stats with it and there is nothing to keep in sync. */
export type HerzieStats = Record<StatKey, number>;

export const STAT_LABELS: Record<StatKey, string> = {
  sonicPower: "Sonic power",
  stamina: "Stamina",
  euphony: "Euphony",
  timing: "Timing",
  def: "Def",
  luck: "Luck",
  critChance: "Crit chance",
  critDamage: "Crit damage",
  moveSpeed: "Move speed",
};

/** The most a herzie's gear can add to its walking and running speed, in
 * percent: room for the fastest gear fully upgraded, Eivind's Evasive Pair
 * (+20%) and Wings (+5%) at +10 each, and a little more (a test keeps every
 * slot's fastest inside it). The Town server lets a mover go up to
 * TOWN_SPRINT_SPEED × 1.8 before it corrects them (town-server rules.ts); a
 * test keeps this cap's sprint under that, so faster gear never needs the
 * server to know. */
export const MAX_MOVE_SPEED = 50;

/** Stats counted in percent (a 5 reads "5%"). */
const PERCENT_STATS = new Set<StatKey>([
  "critChance",
  "critDamage",
  "moveSpeed",
]);
/** Stats every herzie lists, even at 0. The rest only show once something
 * gives them: a list of zeroes for things no item grants yet says nothing. */
const ALWAYS_SHOWN = new Set<StatKey>([
  "sonicPower",
  "stamina",
  "euphony",
  "timing",
  "luck",
]);

/** A stat's value as it reads: "12", "5%", or "188.1" (Def, from levels,
 * Stamina and a Percussionist's multiplier, runs to tenths). To a tenth,
 * so sums of tenths don't read 188.10000000000002. */
export function formatStat(key: StatKey, value: number): string {
  const v = Math.round(value * 10) / 10;
  // Crit damage is what a crit adds on top of a hit: "+50%".
  if (key === "critDamage") return `+${v}%`;
  return PERCENT_STATS.has(key) ? `${v}%` : String(v);
}

/** What an item adds to a stat, as its card reads: "+12", "+5%". */
export function formatStatBonus(key: StatKey, value: number): string {
  const s = formatStat(key, value);
  return s.startsWith("+") ? s : `+${s}`;
}

/** Which stats to list for these totals (and, say, the totals a held card
 * would make): the always-shown ones, and any other above 0 in either. */
export function shownStatKeys(
  ...totals: (Partial<HerzieStats> | null | undefined)[]
): StatKey[] {
  return STAT_KEYS.filter(
    (key) => ALWAYS_SHOWN.has(key) || totals.some((t) => (t?.[key] ?? 0) > 0),
  );
}

export interface ItemDef {
  id: string;
  name: string;
  description: string;
  rarity: Rarity;
  frames: string[][]; // Each frame is an array of lines (with HTML color spans)
  /** Whether owning more than one is allowed (gates re-buying from the
   * store). Independent of equipable/equipSlot — see getItemType — so an
   * item can be both stackable and equipable. A stackable item must never
   * carry per-unit state (an upgrade level), or its copies stop being
   * interchangeable and can't share a tile. */
  stackable?: boolean;
  equipable?: boolean;
  /** Catalog category; ground items occupy ground_left or ground_right when equipped,
   * modifier items stack unbounded in Equipped.modifier. */
  equipSlot?: EquipSlot;
  sellPrice?: number;
  /** Inventory sub-tab grouping. Defaults to "deck" when unset. */
  category?: ItemCategory;
  /** Stats added to the herzie while this is equipped. Most items have none. */
  stats?: ItemStats;
  /** Set when the item has a gameplay effect while equipped (e.g. an XP bonus), not just cosmetic. */
  modifier?: {
    /** Short label for the effect badge, e.g. "Exp boost". */
    label: string;
    /** Hover detail, e.g. "2% per song hunt won". */
    tooltip: string;
  };
  /** Set when the item modifies another item rather than being worn itself
   * (e.g. Power Dice 1, applied to a statted card — see applyItemUpgrade).
   * Mutually exclusive with equipable/equipSlot in practice — see
   * getItemType, which checks this first. */
  dice?: boolean;
  /** Set when the item protects a card from a failed risky upgrade (the
   * Safety Pick). Never worn and never clicked on its own — it's only
   * offered inside the dice upgrade window. */
  protection?: boolean;
  /** The stage a herzie must have reached to wear this. Body items are 3: the
   * neckwear sits where the head meets the body, which a herzie only grows
   * at stage 3. Shoes are 3 too (level 25). */
  minStage?: Stage;
  /** Only a herzie of this class can wear it (equip_unit checks
   * items.required_class). It trades, sells and lists like anything else. */
  requiredClass?: HerzieClass;
  /** A seasonal item only drops inside this yearly window (UTC, inclusive,
   * may wrap the new year). Copies already owned are unaffected outside it. */
  dropWindow?: DropWindow;
  /** Eaten from the bank (or a Town hotbar slot): one copy is used up and
   * heals the herzie by `heal` HP, capped at max. Never worn. eat_item
   * (00113_medea_star_candy.sql) duplicates the heal amounts by hand;
   * medea.test.ts checks they agree. */
  consumable?: { heal: number };
  /** Never takes a die, though it has stats: bought for money (the Tailwind
   * Cloak), so a failed risky roll mustn't be able to destroy it. */
  noUpgrade?: boolean;
}

/** [month 1-12, day 1-31]. */
export type MonthDay = readonly [number, number];

export interface DropWindow {
  from: MonthDay;
  to: MonthDay;
}

/** When the Halloween items drop: the run-up to Halloween through the Day of
 * the Dead. */
export const HALLOWEEN_DROP_WINDOW: DropWindow = {
  from: [10, 17],
  to: [11, 2],
};

/** Whether `item` can drop at `now`. Items without a window always can. */
export function isInDropWindow(
  item: Pick<ItemDef, "dropWindow"> | undefined,
  now: Date,
): boolean {
  const w = item?.dropWindow;
  if (!w) return true;
  const key = (m: number, d: number) => m * 100 + d;
  const today = key(now.getUTCMonth() + 1, now.getUTCDate());
  const from = key(...w.from);
  const to = key(...w.to);
  return from <= to
    ? today >= from && today <= to
    : today >= from || today <= to;
}

export function getItemCategory(item: Pick<ItemDef, "category">): ItemCategory {
  return item.category ?? "deck";
}

/** Display classification, derived from the equip fields rather than stored directly. */
export type ItemType =
  | "consumable"
  | "dice"
  | "charm"
  | "skin"
  | "sceneryCard"
  | "equipable"
  | "accessory"
  | "spirit"
  | "instrument"
  | "cloak"
  | "shoes"
  | "modifier"
  | "artefact";

export function getItemType(
  item: Pick<
    ItemDef,
    | "equipable"
    | "equipSlot"
    | "modifier"
    | "dice"
    | "protection"
    | "consumable"
  >,
): ItemType {
  if (item.consumable) return "consumable";
  if (item.dice) return "dice";
  if (item.protection) return "charm";
  if (item.equipSlot === "color") return "skin";
  if (item.equipSlot === "modifier") return "modifier";
  if (item.equipSlot === "scenery") return "sceneryCard";
  if (item.equipSlot === "ground") return "accessory";
  if (item.equipSlot === "spirit") return "spirit";
  if (item.equipSlot === "main_hand" || item.equipSlot === "off_hand")
    return "instrument";
  if (item.equipSlot === "back") return "cloak";
  if (item.equipSlot === "feet") return "shoes";
  if (item.equipable) return "equipable";
  return "artefact";
}

export const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  consumable: "Consumable",
  dice: "Dice",
  charm: "Charm",
  skin: "Skin",
  sceneryCard: "Scenery",
  equipable: "Equipable",
  accessory: "Accessory",
  spirit: "Spirit",
  instrument: "Instrument",
  cloak: "Cloak",
  shoes: "Shoes",
  modifier: "Modifier",
  artefact: "Artefact",
};

/** Names a catalog equip slot. Finer-grained than ITEM_TYPE_LABELS, which
 * groups head/face/body together as one "Equipable" type: a deck box holds
 * exactly one of those slots, so naming the slot is what tells the player
 * why an empty Equipment box offers hats but not shirts. */
export const EQUIP_SLOT_LABELS: Record<EquipSlot, string> = {
  head: "Head",
  face: "Face",
  body: "Body",
  scenery: "Scenery",
  ground: "Accessory",
  spirit: "Spirit",
  color: "Skin",
  modifier: "Modifier",
  main_hand: "Main hand",
  off_hand: "Off hand",
  back: "Back",
  feet: "Feet",
};

/** A set is a named group of items whose `effect` describes what equipping
 * all of them together does — membership is purely by `itemIds`, not a
 * field on ItemDef, so adding an item to a set never touches its own entry. */
export interface ItemSet {
  id: string;
  /** Display name, e.g. "Prismatic". */
  name: string;
  /** What equipping the full set does — shown on each member's item preview. */
  effect: string;
  /** Item ids that make up this set. */
  itemIds: string[];
  /** Shared visual clue applied to every member's small card icon, on top of
   * whatever shape that item's own icon has — e.g. a rainbow gradient fill
   * instead of the item's usual solid dominant-colour tint, so set members
   * read as related regardless of their individual icon depiction. */
  visual?: { gradient: readonly string[] };
  /** Members whose icon keeps its own painted colours instead of `visual`. */
  visualExempt?: string[];
  /** Stats the full set adds, on top of its members' own (getHerzieStats,
   * getHerzieStatsFromUnits). */
  bonus?: Partial<HerzieStats>;
  /** The full set's look in 3D: sparkles (or bubbles, `style`) in these
   * colours (gl/setShimmer.ts). */
  shimmer?: { core: string; edge: string; style?: "sparkle" | "bubble" };
}

export const ITEM_SETS: ItemSet[] = [
  {
    id: "fyllings-finest",
    name: "Fylling's Finest",
    effect: "+10 luck",
    itemIds: [
      "fyllings-fedora",
      "fyllings-monocle",
      "fyllings-necktie",
      "fyllings-cape",
      "fyllings-loafers",
      "fyllings-black",
    ],
    bonus: { luck: 10 },
  },
  {
    id: "prismatic",
    name: "Prismatic",
    effect: "Even more rainbow",
    itemIds: ["rainbow-headband", "prism"],
    visual: { gradient: RAINBOW_RAMP },
  },
  {
    id: "fabulous-fabian",
    name: "Fabulous Fabian",
    effect: "+10 luck, and soft pink sparkles",
    itemIds: [
      "fabulous-fabian",
      "ff-shades",
      "ff-pearls-marble",
      "ff-cloak-black",
      "ff-sneakers-black",
      "ff-pink",
    ],
    bonus: { luck: 10 },
    shimmer: { core: "#FFF4FA", edge: "#FF7FBA" },
  },
  {
    id: "streetsmart",
    name: "Streetsmart",
    effect: "+10 luck, and a vape puffing milky coffee bubbles",
    itemIds: [
      "fisherman-beanie",
      "hipster-moustache",
      "dollar-chain",
      "camo-cloak",
      "shiny-loafers",
      "latte",
    ],
    bonus: { luck: 10 },
    shimmer: { core: "#FFF8EE", edge: "#D6AE82", style: "bubble" },
  },
  {
    id: "eivinds",
    name: "Eivind's",
    effect: "+10 luck, and blue and white sparkles",
    itemIds: ["eivinds-evasive-pair", "eivinds-wings", "eivinds-halo"],
    bonus: { luck: 10 },
    shimmer: { core: "#F4F8FC", edge: "#3F82D0" },
  },
  // The class sets, one per class, each built round its class cloak. Every
  // piece is locked to its class (requiredClass), so only that class can
  // complete one.
  {
    id: "troubadour",
    name: "The Troubadour",
    effect: "+20 euphony, and golden sparkles",
    itemIds: [
      "troubadour-plume",
      "troubadour-ruff",
      "troubadour-mantle",
      "troubadour-slippers",
    ],
    bonus: { euphony: 20 },
    shimmer: { core: "#FFF6D0", edge: "#F2CF5B" },
  },
  {
    id: "groove",
    name: "In the Groove",
    effect: "+5% crit chance, +20% crit damage, and red sparkles",
    itemIds: ["groove-cap", "spindle-chain", "groove-cape", "groove-kicks"],
    bonus: { critChance: 5, critDamage: 20 },
    shimmer: { core: "#FFE3E5", edge: "#D8373F" },
  },
  {
    id: "drumhide",
    name: "Drumhide",
    effect: "+10 def, +10 stamina, and brass sparkles",
    itemIds: [
      "drumhide-helm",
      "drumhide-gorget",
      "drumhide-cloak",
      "drumhide-boots",
    ],
    bonus: { def: 10, stamina: 10 },
    shimmer: { core: "#FFE9B0", edge: "#C9A03E" },
  },
];

/** Adds the bonus of every set worn in full (ItemSet.bonus) to `totals`. */
function addSetBonuses(totals: HerzieStats, worn: ReadonlySet<string>): void {
  for (const set of ITEM_SETS) {
    if (!set.bonus || !set.itemIds.every((id) => worn.has(id))) continue;
    for (const key of STAT_KEYS) totals[key] += set.bonus[key] ?? 0;
  }
}

export function getItemSet(itemId: string): ItemSet | undefined {
  return ITEM_SETS.find((set) => set.itemIds.includes(itemId));
}

/** The set gradient this item's small icon is filled with, if any — its
 * set's `visual`, unless the item is exempt from it. */
export function getItemIconGradient(
  itemId: string,
): readonly string[] | undefined {
  const set = getItemSet(itemId);
  if (set?.visualExempt?.includes(itemId)) return undefined;
  return set?.visual?.gradient;
}

/** Whether every item in `set` is currently equipped. */
export function isSetFullyEquipped(
  equipped: Equipped | null | undefined,
  set: ItemSet,
): boolean {
  const ids = new Set(equippedItemIds(equipped));
  return set.itemIds.every((id) => ids.has(id));
}

/** Drives the inventory "Deck" slot row: one entry per visual group, in
 * left-to-right display order. `slots` is either the ordered list of
 * single-value EquippedSlot keys in the group (box i ↔ slots[i]), or the
 * literal "modifier" for the capped modifier array (box i ↔ equipped.modifier[i]).
 * `itemType` selects the icon + ITEM_TYPE_TEXT_CLASSES color for filled boxes. */
export interface DeckSlotGroup {
  label: string;
  itemType: ItemType;
  slots: EquippedSlot[] | "modifier";
  count: number;
}

export const DECK_SLOT_GROUPS: DeckSlotGroup[] = [
  {
    label: "Equipment",
    itemType: "equipable",
    slots: ["head", "face", "body"],
    count: 3,
  },
  {
    label: "Accessories",
    itemType: "accessory",
    slots: ["ground_left", "ground_right"],
    count: 2,
  },
  { label: "Spirit", itemType: "spirit", slots: ["spirit"], count: 1 },
  {
    label: "Instrument",
    itemType: "instrument",
    slots: ["main_hand", "off_hand"],
    count: 2,
  },
  { label: "Back", itemType: "cloak", slots: ["back"], count: 1 },
  { label: "Feet", itemType: "shoes", slots: ["feet"], count: 1 },
  { label: "Scenery", itemType: "sceneryCard", slots: ["scenery"], count: 1 },
  {
    label: "Modifiers",
    itemType: "modifier",
    slots: "modifier",
    count: MAX_MODIFIERS,
  },
  { label: "Skin", itemType: "skin", slots: ["color"], count: 1 },
];

/** Total fixed slot capacity across all groups (3+2+1+2+1+1+6+1 = 17). */
export const DECK_TOTAL_SLOTS = DECK_SLOT_GROUPS.reduce(
  (sum, g) => sum + g.count,
  0,
);

/** Every rarity, plainest first. */
export const RARITIES = [
  "common",
  "uncommon",
  "rare",
  "legendary",
  "mythic",
] as const satisfies readonly Rarity[];

/** Rarest first: mythic is 0, common 4. Typed on Rarity so a new tier can't
 * be forgotten in the sorts that use it — mythic once was, and fell through
 * to common. */
export const RARITY_RANK: Record<Rarity, number> = {
  mythic: 0,
  legendary: 1,
  rare: 2,
  uncommon: 3,
  common: 4,
};

export const RARITY_COLORS: Record<Rarity, string> = {
  common: "#9d9d9d",
  uncommon: "#1eff00",
  rare: "#0070dd",
  legendary: "#ff8000",
  // Above legendary, not WoW's epic-below-legendary — hence "mythic".
  mythic: "#b84dff",
};

export const RARITY_LABELS: Record<Rarity, string> = {
  common: "Common",
  uncommon: "Uncommon",
  rare: "Rare",
  legendary: "Legendary",
  mythic: "Mythic",
};

/** Relative weight for random world drops — common is heaviest, legendary
 * lightest.
 *
 * Deliberately on a 1000-scale rather than the 100-scale this used to use.
 * Only the ratios matter, but legendary sat at the minimum useful integer
 * (1), and that made the tier impossible to tune *down*: shrinking uncommon
 * and rare to sharpen the curve shrinks the total, so a fixed legendary
 * weight of 1 gained share instead of losing it (100/15/3/1 moved the one
 * legendary from ~97h of listening to ~81h — the opposite of the intent).
 * The extra digit is the headroom to move every tier in the direction
 * intended.
 *
 * Roughly, at the current pool and one guaranteed drop per DROP_TICK_MINUTES:
 * a non-CD item lands about every 57 minutes of listening, a given uncommon
 * every ~5.4h, a given rare every ~32h, and the lone legendary every ~270h
 * (it is also buyable, which is the intended path for most players). */
export const RARITY_DROP_WEIGHTS: Record<Rarity, number> = {
  common: 1000,
  uncommon: 150,
  rare: 25,
  legendary: 3,
  mythic: 1,
};

/** Never a listening drop, nor in a boss's random loot (they're in
 * NON_DROPPABLE_ITEM_IDS, so George and every other pool leave them out
 * too): the class cloaks, legendary, earned only from a boss fight's reward
 * pools (BossFightConfig.rewardPools), which the admin sets per fight. The
 * rest of each class set drops like any legendary. */
export const BOSS_ONLY_ITEM_IDS = [
  "troubadour-mantle",
  "groove-cape",
  "drumhide-cloak",
] as const;

/** Items that can never appear as a random world drop, regardless of rarity. */
export const NON_DROPPABLE_ITEM_IDS = [
  "first-edition",
  "spirit-orb",
  "ghost",
  "sleptwell",
  "megabyte",
  // The Halloween set is sold by Nandor for Treats, and the Treat drops from
  // its own roll (SEASONAL_BONUS_DROPS) rather than the weighted pool.
  "witch-hat",
  "fangs",
  "pumpkin-spice",
  "blood-moon",
  "trick-or-treat",
  // The Wilds' bits and instruments come only from the Wilds (wilds-loot.ts):
  // the class instruments they're built on drop, these are crafted.
  "tonewood",
  "sky-string",
  "storm-hide",
  "resonite",
  "wildwood-lute",
  "stormcut-discs",
  "thunderhide-sticks",
  "storm-cymbal",
  // Consumables are bought from Medea, never dropped.
  "star-candy",
  // Boboku's spare cap: he sells it (BOBOKU_STOCK), it never drops.
  "sixpence",
  // The class cloaks come only from a boss's reward pools…
  ...BOSS_ONLY_ITEM_IDS,
  // …and the Tailwind Cloak only for money.
  "tailwind-cloak",
] as const;

/** How many uncollected drops may stand on the ground at once.
 *
 * At the cap a rolled drop is *forfeited*, not queued: the roll is spent and
 * nothing lands. That is deliberate — a queue would make the cap invisible
 * (everything owed would still arrive eventually) and would leave a player
 * who ignores the ground for a month with a month of drops waiting. Losing
 * drops to a full ground is also what makes an auto-collecting pet (the
 * Greedy Spirit) worth equipping rather than a convenience.
 *
 * Enforced in the `roll_pending_drops` SQL function, under a row lock, so
 * concurrent syncs can't both claim the last slot. This constant is the
 * documented copy for client-side use; the number itself is duplicated there
 * and the two must stay in sync (same arrangement as BANK_SLOT_COUNT). */
export const GROUND_DROP_CAP = 10;

/** Listened minutes that earn one drop roll. Eligibility is a counter diff on
 * total_minutes_listened, not a wall-clock timer — see processSync step 5. */
export const DROP_TICK_MINUTES = 10;

/** Chance a drop is rolled on each eligible listening tick (see DROP_TICK_MINUTES).
 * 1 = guaranteed — every 10-minute tick drops something, with which item
 * decided by ITEM_DROP_WEIGHT_OVERRIDES / RARITY_DROP_WEIGHTS below. */
export const DROP_CHANCE_PER_TICK = 1;

/** How rarely a drop comes already upgraded: one drop of an upgradable item
 * (isUpgradableItem) in `n` lands at that level, the rest at +0. About one
 * in 14 comes upgraded at all, mostly +1; past +3 it's a once-in-thousands
 * find. Never +10: the table stops at MAX_DROP_UPGRADE_LEVEL. Every random
 * drop rolls it — listening, the Crystal, a Tower kill or chest, a boss's
 * random loot — never a fixed reward (a boss's own, a cache's, the
 * tutorial's). drop_upgrade_level (00189) has its own copy; items.test.ts
 * checks they agree. */
export const DROP_UPGRADE_ODDS: Readonly<Record<number, number>> = {
  1: 20,
  2: 70,
  3: 250,
  4: 2_500,
  5: 10_000,
  6: 50_000,
  7: 200_000,
  8: 1_000_000,
  9: 5_000_000,
};

/** The highest level a drop can come at: one short of the cap, so a +10 is
 * only ever made with dice. */
export const MAX_DROP_UPGRADE_LEVEL = MAX_ITEM_UPGRADE_LEVEL - 1;

/** Whether a copy of `item` can carry an upgrade level at all: a statted
 * card that isn't kept from dice (noUpgrade). The same two checks
 * applyItemUpgrade turns a die down on. */
export function isUpgradableItem(
  item: Pick<ItemDef, "stats" | "noUpgrade"> | undefined,
): boolean {
  return !!item?.stats && Object.keys(item.stats).length > 0 && !item.noUpgrade;
}

/** The level a drop of `itemId` lands at (DROP_UPGRADE_ODDS): 0 for most,
 * and always for an item that can't be upgraded. `rng` returns a float in
 * [0, 1): Math.random unless a test seeds it. */
export function rollDropUpgradeLevel(
  itemId: string,
  rng: () => number = Math.random,
): number {
  if (!isUpgradableItem(getItem(itemId))) return 0;
  const r = rng();
  let cumulative = 0;
  for (let level = 1; level <= MAX_DROP_UPGRADE_LEVEL; level++) {
    cumulative += 1 / (DROP_UPGRADE_ODDS[level] ?? Number.POSITIVE_INFINITY);
    if (r < cumulative) return level;
  }
  return 0;
}

/** A card's name with its upgrade level, as drops and pickups say it:
 * "Lute +2", or just "Lute" at +0. */
export function upgradedName(name: string, level = 0): string {
  return level > 0 ? `${name} +${level}` : name;
}

/** Seasonal items rolled on their own, on top of every drop tick's normal
 * pick, while their dropWindow is open. Each is a separate coin toss, so it
 * adds drops rather than taking a share of the weighted pool — the other
 * items' odds don't move. The ground cap (GROUND_DROP_CAP) still applies.
 *
 * Treats at 1/3 per 10-minute tick come to about two per listened hour. */
export const SEASONAL_BONUS_DROPS: readonly {
  itemId: string;
  chance: number;
}[] = [{ itemId: "trick-or-treat", chance: 1 / 3 }];

/** The seasonal bonus drops one tick earns at `now`. `random` is injectable
 * for tests. */
export function rollSeasonalBonusDrops(
  now: Date,
  random: () => number = Math.random,
): string[] {
  return SEASONAL_BONUS_DROPS.filter(
    (b) => isInDropWindow(getItem(b.itemId), now) && random() < b.chance,
  ).map((b) => b.itemId);
}

/** Ceiling on how many owed rolls a single sync may award. The desktop path
 * never owes more than one (its minutes are capped per sync), but the Spotify
 * cron passes uncapped catch-up minutes and could otherwise owe dozens at
 * once. Anything above this carries over to the next sync rather than being
 * written off — see the drop_rolls_done bookkeeping in processSync. */
export const MAX_DROP_ROLLS_PER_SYNC = 20;

/** Per-item drop-weight overrides, applied instead of RARITY_DROP_WEIGHTS when
 * present. CDs are earned purely by listening (not by any special rarity),
 * so they're weighted well above even the heaviest common item to make them
 * the most likely drop by a wide margin. */
export const ITEM_DROP_WEIGHT_OVERRIDES: Partial<Record<string, number>> = {
  cd: 4000,
  // Upgrade materials are tuned on their own rather than riding their
  // rarity's weight (legendary 3 / mythic 1 would put a full +10 at thousands
  // of listening hours). At the live pool (total weight ~5,040, one roll per
  // 10 listened minutes) each lands about every total / (6 × weight) hours:
  // Power Dice 2 and the Safety Pick every ~105h, Power Dice 3 every ~280h.
  // Event rewards are the intended shortcut on top of that.
  "power-dice-2": 8,
  "power-dice-3": 3,
  "safety-pick": 8,
  // The class instruments are commons, but common's weight (that of a CD)
  // would make them nearly half of every drop. Between uncommon and rare
  // instead: at the live pool (total ~6,350) one of the four about every 5
  // listened hours, a given one about every 20.
  lute: 50,
  "compact-discs": 50,
  "worn-stick": 50,
  "old-cymbal": 50,
};

/** How many random items each herzie who helped beat a boss gets, on top of
 * the event's own rewards (its rewardItemId, and topRewardItemId for the
 * top three): so 12 things for the top three, 11 for everyone else. */
export const BOSS_BONUS_DROPS = 10;

/** A boss's random loot leans a little better than a listening drop: each
 * candidate's normal weight (its override, else its rarity's) times this. */
export const BOSS_LOOT_RARITY_BOOST: Record<Rarity, number> = {
  common: 1,
  uncommon: 1.5,
  rare: 2,
  legendary: 2,
  mythic: 2,
};

/** Items that drop from listening but never from a boss's random loot
 * (00118: no Nostalgic Tokens). */
export const BOSS_LOOT_EXCLUDED_ITEM_IDS = ["cd"];

/** What a boss's random loot is drawn from, and how likely each is: every
 * item that drops from listening (not in NON_DROPPABLE_ITEM_IDS, no
 * seasonal window, not in BOSS_LOOT_EXCLUDED_ITEM_IDS), weighted per
 * BOSS_LOOT_RARITY_BOOST, with its itemDropLevel for the roll to hold it to
 * the herzie's level by, and whether it can come upgraded
 * (isUpgradableItem, rolled per DROP_UPGRADE_ODDS). settle_boss_fight rolls
 * from a copy of this list (boss_loot_drop, in 00189_upgraded_drops.sql);
 * items.test.ts checks the two agree, so a new
 * droppable item needs adding there too. */
export function bossLootWeights(): {
  itemId: string;
  weight: number;
  level: number;
  upgradable: boolean;
}[] {
  const never = new Set<string>([
    ...NON_DROPPABLE_ITEM_IDS,
    ...BOSS_LOOT_EXCLUDED_ITEM_IDS,
  ]);
  return ITEMS.filter((i) => !never.has(i.id) && !i.dropWindow).map((i) => ({
    itemId: i.id,
    weight: Math.round(
      (ITEM_DROP_WEIGHT_OVERRIDES[i.id] ?? RARITY_DROP_WEIGHTS[i.rarity]) *
        BOSS_LOOT_RARITY_BOOST[i.rarity],
    ),
    level: itemDropLevel(i),
    upgradable: isUpgradableItem(i),
  }));
}

/** How much luck nudges a rarity's drop weight, as a fraction of that
 * rarity's own weight per point of luck — e.g. rare: 0.015 means +10 luck
 * multiplies every rare candidate's weight by 1 + 10*0.015 = 1.15 (+15%).
 * Scales up with rarity so the bias reads as "toward better stuff," not a
 * flat tax on the whole pool, while staying the "very minor" nudge luck was
 * scoped as: at the live droppable pool (12 items: 1 common-override cd, 6
 * uncommon, 5 rare — power-dice-1 included, spirit-orb excluded per
 * NON_DROPPABLE_ITEM_IDS), +10 luck (First Edition Card's base
 * contribution — a +10 copy now gives +20) moves a single rare item's odds from 0.498% to 0.565% of
 * any roll (+13.6% relative), a single uncommon's from 2.985% to 3.095%
 * (+3.7% relative), and cd's from 79.60% to 78.60% (-1.3% relative). Common
 * is 0 so cd — the guaranteed-cadence item, see ITEM_DROP_WEIGHT_OVERRIDES —
 * stays luck-independent. Legendary is filled in for completeness even
 * though no droppable legendary exists today (the spirits are the only ones,
 * and they're in NON_DROPPABLE_ITEM_IDS). These numbers shift again whenever
 * the droppable pool's item/rarity mix changes — recompute rather than trust
 * them blindly (they predate Power Dice 2/3 and the Safety Pick joining the
 * pool, which dilutes every figure above slightly). */
export const RARITY_LUCK_WEIGHT_BONUS: Record<Rarity, number> = {
  common: 0,
  uncommon: 0.005,
  rare: 0.015,
  legendary: 0.03,
  mythic: 0.05,
};

/** The level a herzie needs for an item to drop at full odds (below it,
 * dropLevelFactor holds the item back): the level its card asks of the
 * wearer ("Level 25+", from minStage). */
export function itemDropLevel(
  item: Pick<ItemDef, "minStage"> | undefined,
): number {
  return levelForStage(item?.minStage ?? 1);
}

/** How hard an item's drop odds fall off below its level: its weight is
 * multiplied by (herzie level / item level) to this power. At 2, a level-25
 * item drops for a level-20 herzie at 64% of its full odds, level 10 at 16%,
 * level 1 at 0.16%; a level-10 item for a level-5 herzie at 25%, level 1 at
 * 1%. What's held back goes to everything else in proportion, mostly CDs.
 * boss_loot_drop (00189) has its own copy; items.test.ts checks they agree. */
export const DROP_LEVEL_FALLOFF = 2;

/** The factor on the drop weight of an item at `itemLevel` (itemDropLevel)
 * for a herzie at `herzieLevel`: 1 once the herzie has reached it, less the
 * further below it the herzie is (DROP_LEVEL_FALLOFF). */
export function dropLevelFactor(
  itemLevel: number,
  herzieLevel: number,
): number {
  return herzieLevel >= itemLevel
    ? 1
    : (Math.max(1, herzieLevel) / itemLevel) ** DROP_LEVEL_FALLOFF;
}

/** Weighted-random pick from a rarity-tagged candidate pool.
 * - `luck` (default 0, a herzie's summed luck stat — see getHerzieStats)
 *   biases which candidate wins via RARITY_LUCK_WEIGHT_BONUS.
 * - `level`, the herzie's, holds back items above it (itemDropLevel,
 *   dropLevelFactor). Left out (the dev spawn), nothing is held back.
 * - `lean` multiplies each rarity's weight on top (a Tower drop's:
 *   towerLootLean in tower.ts); a rarity it leaves out keeps its own.
 * - `rng` returns a float in [0, 1): Math.random unless a test seeds it. */
export function pickWeightedDrop<T extends { id: string; rarity: Rarity }>(
  candidates: T[],
  {
    luck = 0,
    level,
    lean = {},
    rng = Math.random,
  }: {
    luck?: number;
    level?: number;
    lean?: Partial<Record<Rarity, number>>;
    rng?: () => number;
  } = {},
): T | undefined {
  if (candidates.length === 0) return undefined;
  const weights = candidates.map((c) => {
    const base =
      ITEM_DROP_WEIGHT_OVERRIDES[c.id] ?? RARITY_DROP_WEIGHTS[c.rarity];
    return (
      base *
      (1 + luck * RARITY_LUCK_WEIGHT_BONUS[c.rarity]) *
      (lean[c.rarity] ?? 1) *
      (level === undefined
        ? 1
        : dropLevelFactor(itemDropLevel(getItem(c.id)), level))
    );
  });
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i];
    if (r <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

// --- Constants ---
const SW = 30;
const SH = 18;
const CARD_HW = 0.85;
const CARD_HH = 1.3;
const TILT = 12 * (Math.PI / 180);
const CAM = 4.5;

const CORNERS: V3[] = [
  [-CARD_HW, -CARD_HH, 0],
  [CARD_HW, -CARD_HH, 0],
  [CARD_HW, CARD_HH, 0],
  [-CARD_HW, CARD_HH, 0],
];
const UVS: V2[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

// --- Card textures ---
function frontTexture(u: number, v: number): number {
  const bw = 0.055;
  if (u < bw || u > 1 - bw || v < bw || v > 1 - bw) return 0.9;
  const ib = 0.11,
    ibw = 0.012;
  if (
    (u > ib - ibw && u < ib + ibw && v > ib && v < 1 - ib) ||
    (u > 1 - ib - ibw && u < 1 - ib + ibw && v > ib && v < 1 - ib) ||
    (v > ib - ibw && v < ib + ibw && u > ib && u < 1 - ib) ||
    (v > 1 - ib - ibw && v < 1 - ib + ibw && u > ib && u < 1 - ib)
  )
    return 0.65;
  const diamonds: V2[] = [
    [0.16, 0.1],
    [0.84, 0.1],
    [0.16, 0.9],
    [0.84, 0.9],
  ];
  for (const [dx, dy] of diamonds) {
    const du = Math.abs(u - dx) / 0.035;
    const dv = Math.abs(v - dy) / 0.045;
    if (du + dv < 1) return 1.0;
  }
  const cx = 0.5,
    cy = 0.5;
  const blocks: [number, number, number, number][] = [
    [cx - 0.03, cy - 0.16, cx + 0.03, cy + 0.13],
    [cx - 0.08, cy - 0.13, cx - 0.02, cy - 0.09],
    [cx - 0.055, cy - 0.16, cx - 0.02, cy - 0.13],
    [cx - 0.09, cy + 0.13, cx + 0.09, cy + 0.17],
  ];
  for (const [x1, y1, x2, y2] of blocks) {
    if (u >= x1 && u <= x2 && v >= y1 && v <= y2) return 0.95;
  }
  return 0.3;
}

function backTexture(u: number, v: number): number {
  const bw = 0.055;
  if (u < bw || u > 1 - bw || v < bw || v > 1 - bw) return 0.7;
  const g = 0.065,
    w = 0.018;
  if (u % g < w || v % g < w) return 0.5;
  return 0.28;
}

function project(p: V3): V2 {
  const z = p[2] + CAM;
  const s = CAM / z;
  return [
    SW / 2 + p[0] * s * SW * 0.22 * CHAR_ASPECT,
    SH / 2 + p[1] * s * SH * 0.28,
  ];
}

function triUV(
  px: number,
  py: number,
  ax: number,
  ay: number,
  au: number,
  av: number,
  bx: number,
  by: number,
  bu: number,
  bv: number,
  cx: number,
  cy: number,
  cu: number,
  cv: number,
): V2 | null {
  const v0x = cx - ax,
    v0y = cy - ay,
    v1x = bx - ax,
    v1y = by - ay,
    v2x = px - ax,
    v2y = py - ay;
  const d00 = v0x * v0x + v0y * v0y,
    d01 = v0x * v1x + v0y * v1y,
    d02 = v0x * v2x + v0y * v2y,
    d11 = v1x * v1x + v1y * v1y,
    d12 = v1x * v2x + v1y * v2y;
  const den = d00 * d11 - d01 * d01;
  if (Math.abs(den) < 1e-10) return null;
  const inv = 1 / den;
  const s = (d11 * d02 - d01 * d12) * inv,
    t = (d00 * d12 - d01 * d02) * inv;
  if (s < -0.001 || t < -0.001 || s + t > 1.001) return null;
  const w = 1 - s - t;
  return [w * au + t * bu + s * cu, w * av + t * bv + s * cv];
}

function renderCardFrame(yAngle: number): string[] {
  const xf = CORNERS.map((v) => rotY(rotZ(v, TILT), yAngle));
  const e1: V3 = [
    xf[1][0] - xf[0][0],
    xf[1][1] - xf[0][1],
    xf[1][2] - xf[0][2],
  ];
  const e2: V3 = [
    xf[3][0] - xf[0][0],
    xf[3][1] - xf[0][1],
    xf[3][2] - xf[0][2],
  ];
  const faceN = normV(cross(e1, e2));
  const front = faceN[2] < 0;
  const diffuse = Math.abs(dot3(faceN, LIGHT));
  const pr = xf.map((v) => project(v));

  const bright: number[][] = Array.from({ length: SH }, () =>
    Array(SW).fill(-1),
  );
  const isContent: boolean[][] = Array.from({ length: SH }, () =>
    Array(SW).fill(false),
  );

  for (let sy = 0; sy < SH; sy++) {
    for (let sx = 0; sx < SW; sx++) {
      const px = sx + 0.5,
        py = sy + 0.5;
      const uv =
        triUV(
          px,
          py,
          pr[0][0],
          pr[0][1],
          UVS[0][0],
          UVS[0][1],
          pr[1][0],
          pr[1][1],
          UVS[1][0],
          UVS[1][1],
          pr[2][0],
          pr[2][1],
          UVS[2][0],
          UVS[2][1],
        ) ??
        triUV(
          px,
          py,
          pr[0][0],
          pr[0][1],
          UVS[0][0],
          UVS[0][1],
          pr[2][0],
          pr[2][1],
          UVS[2][0],
          UVS[2][1],
          pr[3][0],
          pr[3][1],
          UVS[3][0],
          UVS[3][1],
        );
      if (!uv) continue;
      let [u, v] = uv;
      if (!front) u = 1 - u;
      const tex = front ? frontTexture(u, v) : backTexture(u, v);
      const lit = tex * (0.2 + 0.8 * diffuse);
      bright[sy][sx] = lit;
      isContent[sy][sx] = front && tex > 0.5;
    }
  }

  return bright.map((row, y) =>
    row
      .map((val, x) => {
        if (val < 0) return " ";
        const idx = Math.min(
          Math.floor(val * (RAMP_ITEM.length - 1)),
          RAMP_ITEM.length - 1,
        );
        const ch = RAMP_ITEM[idx];
        if (ch === " ") return " ";
        return isContent[y][x]
          ? col("#FFD700", ch)
          : front
            ? col("#8B6914", ch)
            : col("#654A0E", ch);
      })
      .join(""),
  );
}

// --- Shared card-frame renderer for icon-based item cards ---
// Every non-signature item is presented as a card using the same
// CORNERS/UVS/TILT/CAM rig as First Edition and Prism above (untouched) —
// each item just supplies an icon glyph and a couple of accent colours
// instead of reimplementing the projection/lighting loop.

/** Icon-space radius so a circle centred on the card face reads as round
 * despite the card being taller than it is wide. */
const ICON_ASPECT = CARD_HH / CARD_HW;

function iconUV(u: number, v: number): V2 {
  return [u - 0.5, (v - 0.5) * ICON_ASPECT];
}

interface TexSample {
  bright: number;
  /** Present for "content" pixels — tints them instead of the card's dim colour. */
  color?: string;
}

/** Border, inner rule, and four corner diamonds shared by every icon card —
 * mirrors First Edition's frame proportions. Returns null over the open
 * interior so the caller's icon can fill it in. */
function cardChrome(u: number, v: number, accent: string): TexSample | null {
  const bw = 0.055;
  if (u < bw || u > 1 - bw || v < bw || v > 1 - bw) return { bright: 0.9 };
  const ib = 0.11,
    ibw = 0.012;
  if (
    (u > ib - ibw && u < ib + ibw && v > ib && v < 1 - ib) ||
    (u > 1 - ib - ibw && u < 1 - ib + ibw && v > ib && v < 1 - ib) ||
    (v > ib - ibw && v < ib + ibw && u > ib && u < 1 - ib) ||
    (v > 1 - ib - ibw && v < 1 - ib + ibw && u > ib && u < 1 - ib)
  )
    return { bright: 0.65 };
  const diamonds: V2[] = [
    [0.16, 0.1],
    [0.84, 0.1],
    [0.16, 0.9],
    [0.84, 0.9],
  ];
  for (const [dx, dy] of diamonds) {
    const du = Math.abs(u - dx) / 0.035;
    const dv = Math.abs(v - dy) / 0.045;
    if (du + dv < 1) return { bright: 1.0, color: accent };
  }
  return null;
}

function renderIconCard(
  yAngle: number,
  accent: string,
  dimColor: string,
  backColor: string,
  icon: (u: number, v: number) => TexSample | null,
): string[] {
  const xf = CORNERS.map((v) => rotY(rotZ(v, TILT), yAngle));
  const e1: V3 = [
    xf[1][0] - xf[0][0],
    xf[1][1] - xf[0][1],
    xf[1][2] - xf[0][2],
  ];
  const e2: V3 = [
    xf[3][0] - xf[0][0],
    xf[3][1] - xf[0][1],
    xf[3][2] - xf[0][2],
  ];
  const faceN = normV(cross(e1, e2));
  const front = faceN[2] < 0;
  const diffuse = Math.abs(dot3(faceN, LIGHT));
  const pr = xf.map((v) => project(v));

  const bright: number[][] = Array.from({ length: SH }, () =>
    Array(SW).fill(-1),
  );
  const pixelColor: (string | undefined)[][] = Array.from({ length: SH }, () =>
    Array(SW).fill(undefined),
  );

  for (let sy = 0; sy < SH; sy++) {
    for (let sx = 0; sx < SW; sx++) {
      const px = sx + 0.5,
        py = sy + 0.5;
      const uv =
        triUV(
          px,
          py,
          pr[0][0],
          pr[0][1],
          UVS[0][0],
          UVS[0][1],
          pr[1][0],
          pr[1][1],
          UVS[1][0],
          UVS[1][1],
          pr[2][0],
          pr[2][1],
          UVS[2][0],
          UVS[2][1],
        ) ??
        triUV(
          px,
          py,
          pr[0][0],
          pr[0][1],
          UVS[0][0],
          UVS[0][1],
          pr[2][0],
          pr[2][1],
          UVS[2][0],
          UVS[2][1],
          pr[3][0],
          pr[3][1],
          UVS[3][0],
          UVS[3][1],
        );
      if (!uv) continue;
      let [u, v] = uv;
      if (!front) u = 1 - u;
      let sample: TexSample;
      if (front) {
        sample = cardChrome(u, v, accent) ?? icon(u, v) ?? { bright: 0.3 };
      } else {
        const bw = 0.055;
        if (u < bw || u > 1 - bw || v < bw || v > 1 - bw) {
          sample = { bright: 0.7 };
        } else {
          const g = 0.065,
            w = 0.018;
          sample = { bright: u % g < w || v % g < w ? 0.5 : 0.28 };
        }
      }
      bright[sy][sx] = sample.bright * (0.2 + 0.8 * diffuse);
      pixelColor[sy][sx] = sample.color;
    }
  }

  return bright.map((row, y) =>
    row
      .map((val, x) => {
        if (val < 0) return " ";
        const idx = Math.min(
          Math.floor(val * (RAMP_ITEM.length - 1)),
          RAMP_ITEM.length - 1,
        );
        const ch = RAMP_ITEM[idx];
        if (ch === " ") return " ";
        const c = pixelColor[y][x];
        return col(c ?? (front ? dimColor : backColor), ch);
      })
      .join(""),
  );
}

// --- CD card ---
function cdCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const r = Math.sqrt(ix * ix + iy * iy);
  const R = 0.27;
  if (r > R || r < R * 0.16) return null;
  const band = ((r / R) * 7) % 1;
  const bright = band < 0.5 ? 0.85 : 0.5;
  const color = r < R * 0.4 ? "#E8E8E8" : r < R * 0.7 ? "#C0C0C0" : "#808080";
  return { bright, color };
}

function renderCdFrame(yAngle: number): string[] {
  return renderIconCard(yAngle, "#C0C0C0", "#7a7a7a", "#4a4a4a", cdCardIcon);
}

// --- Power Dice: an actual rendered cube, not a card ---
//
// Every other item — including every "3D-looking" one — is a flat quad
// (CORNERS/UVS above) with a painted icon: a rotating rectangle, never an
// actual solid. Dice needed to read as dice rather than "a card with dots
// on it," so this is a second, independent rig: a real cube with 6 faces,
// each carrying the same single red-on-white pip (see dicePipIcon — this
// isn't a physical 1-6 die), lit per-face so the faces read as distinct
// planes as it spins. It reuses `project`/`triUV` (the same projection and
// barycentric UV lookup the card rig uses) but has its own geometry, since
// a cube's faces need real back-face culling that a single flat quad never
// does — see DICE_FACES below.

/** Cube half-extent. Unlike the card's CARD_HW/CARD_HH — flat corners at
 * z=0, so `project`'s perspective term never inflates their screen extent
 * beyond a fixed bound — a cube's corners move in depth as it rotates, and
 * the nearest corner at a 3-face angle projects noticeably larger than the
 * same corner would flat. This value is calibrated, not guessed: project
 * all 8 corners at every rotation frame, take the worst-case (nearest-
 * corner) screen extent, and pick H so that stays inside the SW×SH canvas
 * with a margin — width is the binding constraint here, not height (at
 * this pitch, the worst-case corner hits ~14.0/15 half-widths vs ~4.6/9
 * half-heights). Re-run that check before changing this number,
 * DICE_PITCH, or SW/SH/CAM — there isn't much room left above this value:
 * 0.64 is where the margin hits zero.
 *
 * This is sized to use roughly as much of the character canvas as the card
 * rig does — NOT shrunk to make the die look smaller than a card. Every
 * item's preview gets content-cropped and rescaled to fill a fixed
 * on-screen box (see `fitMetrics` in item-canvas.ts), so a smaller DICE_H
 * doesn't render a visually smaller die — it renders the same box filled by
 * fewer source characters stretched to cover it, i.e. strictly lower
 * resolution for no size change (this was tried; that's why this comment
 * exists). "Dice are smaller than cards" is instead handled entirely at
 * that display layer, via `previewFillFraction` — this constant should
 * only ever change to fix clipping or genuinely add/remove source detail. */
const DICE_H = 0.6;

/** Tilts the cube back before it spins around Y, the same way TILT gives
 * the flat card a cosmetic diagonal — here it's load-bearing: without it,
 * yAngle=0 looks straight at one face with the other five in silhouette,
 * and it never reads as a cube. This brings the top face into view. */
const DICE_PITCH = -22 * (Math.PI / 180);

const DICE_CORNERS = {
  lbb: [-DICE_H, -DICE_H, -DICE_H] as V3,
  rbb: [DICE_H, -DICE_H, -DICE_H] as V3,
  rtb: [DICE_H, DICE_H, -DICE_H] as V3,
  ltb: [-DICE_H, DICE_H, -DICE_H] as V3,
  lbf: [-DICE_H, -DICE_H, DICE_H] as V3,
  rbf: [DICE_H, -DICE_H, DICE_H] as V3,
  rtf: [DICE_H, DICE_H, DICE_H] as V3,
  ltf: [-DICE_H, DICE_H, DICE_H] as V3,
};

/** The cube's 6 faces, each 4 corners wound CCW as seen from outside (so
 * the cross product of its first two edges gives an outward-facing normal —
 * see the culling check in renderDiceFrame). Every face gets the same
 * single centred pip (see dicePipIcon) — this is Power Dice's own item, not
 * a physical 1-6 die, so there's no "opposite faces sum to 7" convention to
 * preserve; it's the same red dot on white the bespoke 16x16 icon uses,
 * repeated on all six faces so it reads as one consistent object from any
 * angle.
 *
 * The right and left faces below are wound the *other* way round from the
 * other four — swap indices 1 and 3 in either and `cross(e1, e2)` flips
 * from pointing inward back to outward, same as the rest. That inward
 * normal was a real bug, not cosmetic: the culling check in
 * renderPowerDiceFrame keeps a face exactly when its rotated normal faces
 * the camera, so a face whose normal starts out backwards gets culled
 * during the half of the spin where it should be visible (a gap you can
 * see clean through — the "invisible wall") and drawn during the half
 * where it should be hidden (painting the inside of the shell over
 * whichever real face is actually facing the camera there, since faces
 * share one pixel buffer with no depth test — see the comment on that). */
const DICE_FACES: { corners: [V3, V3, V3, V3] }[] = [
  {
    corners: [
      DICE_CORNERS.lbf,
      DICE_CORNERS.rbf,
      DICE_CORNERS.rtf,
      DICE_CORNERS.ltf,
    ],
  },
  {
    corners: [
      DICE_CORNERS.rbb,
      DICE_CORNERS.lbb,
      DICE_CORNERS.ltb,
      DICE_CORNERS.rtb,
    ],
  },
  {
    corners: [
      DICE_CORNERS.rbb,
      DICE_CORNERS.rtb,
      DICE_CORNERS.rtf,
      DICE_CORNERS.rbf,
    ],
  },
  {
    corners: [
      DICE_CORNERS.lbf,
      DICE_CORNERS.ltf,
      DICE_CORNERS.ltb,
      DICE_CORNERS.lbb,
    ],
  },
  {
    corners: [
      DICE_CORNERS.ltf,
      DICE_CORNERS.rtf,
      DICE_CORNERS.rtb,
      DICE_CORNERS.ltb,
    ],
  },
  {
    corners: [
      DICE_CORNERS.lbb,
      DICE_CORNERS.rbb,
      DICE_CORNERS.rbf,
      DICE_CORNERS.lbf,
    ],
  },
];

/** One tier of Power Dice's look: body colour, pip colour, and how many pips
 * sit on every face — the pip count is the tier, so a Power Dice 3 reads as
 * "3" from any angle without being a physical 1-6 die. */
interface DiceStyle {
  face: string;
  pip: string;
  pips: 1 | 2 | 3;
}

// Power Dice 1: white body, red pip — matches the bespoke 16x16 pixel icon
// (see item-icon-grids.json's power-dice-1 palette) so the flat inventory
// icon and the spinning 3D card read as the same object, not two different
// dice. The higher tiers take their pips from their rarity colour.
const POWER_DICE_1_STYLE: DiceStyle = {
  face: "#ffffff",
  pip: "#ff1f1f",
  pips: 1,
};
const POWER_DICE_2_STYLE: DiceStyle = {
  face: "#ffffff",
  pip: "#ff8000",
  pips: 2,
};
// Pale lavender rather than a dark body: the ramp encodes light as glyph
// density and the colour only tints the glyph, so a dark face would vanish
// into the dark UI.
const POWER_DICE_3_STYLE: DiceStyle = {
  face: "#ecdcff",
  pip: "#9d2bff",
  pips: 3,
};

/** Pip centres in face UV per pip count — a diagonal, like a real die's 2
 * and 3 faces. */
const DICE_PIP_LAYOUTS: Record<DiceStyle["pips"], V2[]> = {
  1: [[0.5, 0.5]],
  2: [
    [0.3, 0.3],
    [0.7, 0.7],
  ],
  3: [
    [0.27, 0.27],
    [0.5, 0.5],
    [0.73, 0.73],
  ],
};

/** A lone pip can be big; several have to share the face. */
function dicePipRadius(pips: DiceStyle["pips"]): number {
  return pips === 1 ? 0.16 : 0.12;
}

/** A face's pips: coloured divots sunk into the die's face colour. `null`
 * (the face colour) elsewhere, same "return null to fall through"
 * convention as cardChrome/icon. */
function dicePipIcon(u: number, v: number, style: DiceStyle): TexSample | null {
  const radius = dicePipRadius(style.pips);
  for (const [cu, cv] of DICE_PIP_LAYOUTS[style.pips]) {
    const d = Math.hypot(u - cu, v - cv);
    if (d < radius) {
      return { bright: d < radius * 0.5 ? 1.0 : 0.88, color: style.pip };
    }
  }
  return null;
}

/** How far a point in face-local UV space sits from that face's nearest
 * edge, expressed as a 1.0 (face interior) to 0.55 (right on the edge)
 * darkening factor. Without this, adjoining faces at a similar angle have
 * nothing but their (per-face-constant) diffuse shading telling them apart —
 * often barely any contrast — so the cube read as one flat blob with no
 * visible seam between its faces, a big part of why it looked papery rather
 * than solid. This paints a routed-looking bevel along every face boundary
 * so the eye always has an edge to lock onto, the same job a real die's
 * chamfered corners do. */
function diceEdgeBevel(u: number, v: number): number {
  const width = 0.14;
  const edgeDist = Math.min(u, 1 - u, v, 1 - v);
  return edgeDist >= width ? 1 : 0.55 + 0.45 * (edgeDist / width);
}

function renderPowerDiceFrame(yAngle: number, style: DiceStyle): string[] {
  const bright: number[][] = Array.from({ length: SH }, () =>
    Array(SW).fill(-1),
  );
  const pixelColor: (string | undefined)[][] = Array.from({ length: SH }, () =>
    Array(SW).fill(undefined),
  );

  for (const face of DICE_FACES) {
    const xf = face.corners.map((p) => rotY(rotX(p, DICE_PITCH), yAngle));
    const e1: V3 = [
      xf[1][0] - xf[0][0],
      xf[1][1] - xf[0][1],
      xf[1][2] - xf[0][2],
    ];
    const e2: V3 = [
      xf[3][0] - xf[0][0],
      xf[3][1] - xf[0][1],
      xf[3][2] - xf[0][2],
    ];
    const faceN = normV(cross(e1, e2));
    // A convex solid's front-facing faces never overlap on screen once
    // back-facing ones are culled, so — unlike a scene with several
    // separate objects — no depth buffer is needed: every pixel a visible
    // face claims is one no other visible face will also claim.
    if (faceN[2] >= 0) continue;
    const diffuse = Math.abs(dot3(faceN, LIGHT));
    const pr = xf.map((v) => project(v));

    for (let sy = 0; sy < SH; sy++) {
      for (let sx = 0; sx < SW; sx++) {
        const px = sx + 0.5,
          py = sy + 0.5;
        const uv =
          triUV(
            px,
            py,
            pr[0][0],
            pr[0][1],
            UVS[0][0],
            UVS[0][1],
            pr[1][0],
            pr[1][1],
            UVS[1][0],
            UVS[1][1],
            pr[2][0],
            pr[2][1],
            UVS[2][0],
            UVS[2][1],
          ) ??
          triUV(
            px,
            py,
            pr[0][0],
            pr[0][1],
            UVS[0][0],
            UVS[0][1],
            pr[2][0],
            pr[2][1],
            UVS[2][0],
            UVS[2][1],
            pr[3][0],
            pr[3][1],
            UVS[3][0],
            UVS[3][1],
          );
        if (!uv) continue;
        const [u, v] = uv;
        const sample = dicePipIcon(u, v, style) ?? {
          // Was 0.6 — capped every face at '+' (RAMP_ITEM index 6) even at
          // the single brightest-lit frame across the whole 36-frame spin
          // (diffuse maxes out around 0.98). A believable plastic face
          // needs to actually reach the ramp's dense end when it's lit
          // near head-on, not just approach the midpoint.
          bright: 0.95,
          color: style.face,
        };
        // Was `0.25 + 0.75 * diffuse`: raising the floor a bit (so a
        // grazing face doesn't fade to near-nothing) while still leaving
        // most of the range to diffuse keeps the per-face contrast that
        // makes the rotation read as light sweeping across real planes,
        // rather than everything sitting at one flat mid-tone.
        bright[sy][sx] =
          sample.bright * (0.32 + 0.68 * diffuse) * diceEdgeBevel(u, v);
        pixelColor[sy][sx] = sample.color;
      }
    }
  }

  return bright.map((row, y) =>
    row
      .map((val, x) => {
        if (val < 0) return " ";
        const idx = Math.min(
          Math.floor(val * (RAMP_ITEM.length - 1)),
          RAMP_ITEM.length - 1,
        );
        const ch = RAMP_ITEM[idx];
        return ch === " " ? " " : col(pixelColor[y][x] ?? style.face, ch);
      })
      .join(""),
  );
}

// --- Safety Pick: a guitar pick, not a card ---
//
// Same flat quad and projection as the card rig, but the quad is cut to a
// pick's outline (see pickInside) instead of drawn edge to edge: rounded
// shoulders up top, tapering to a point. Pearl body, gold rim, a small
// stamped padlock in the middle.

const PICK_PEARL = "#f4efe6";
const PICK_RIM = "#e0b040";
const PICK_STAMP = "#b07d18";

/** Whether face UV (u across, v down) falls inside the pick's outline: two
 * shoulder circles, the band between them, and a triangle down to the tip. */
function pickInside(u: number, v: number): boolean {
  const r = 0.24;
  if (Math.hypot(u - 0.3, v - 0.3) < r || Math.hypot(u - 0.7, v - 0.3) < r) {
    return true;
  }
  if (u >= 0.3 && u <= 0.7 && v >= 0.06 && v <= 0.3) return true;
  if (v < 0.3 || v > 0.96) return false;
  // The triangle narrows linearly from the shoulders' full width to the tip.
  const half = 0.46 * (1 - (v - 0.3) / 0.66);
  return Math.abs(u - 0.5) <= half;
}

/** The rim is whatever's inside the outline but outside a slightly shrunken
 * copy of it. */
function pickRim(u: number, v: number): boolean {
  const k = 1.14;
  return !pickInside(0.5 + (u - 0.5) * k, 0.48 + (v - 0.48) * k);
}

/** Padlock stamp: a body block and a shackle arc above it. */
function pickStamp(u: number, v: number): boolean {
  const [x, y] = [u - 0.5, v - 0.42];
  if (Math.abs(x) <= 0.1 && y >= 0 && y <= 0.13) return true;
  const d = Math.hypot(x, (y - 0.0) * 1.1);
  return y < 0 && d >= 0.045 && d <= 0.075;
}

function renderSafetyPickFrame(yAngle: number): string[] {
  const xf = CORNERS.map((v) => rotY(rotZ(v, TILT), yAngle));
  const e1: V3 = [
    xf[1][0] - xf[0][0],
    xf[1][1] - xf[0][1],
    xf[1][2] - xf[0][2],
  ];
  const e2: V3 = [
    xf[3][0] - xf[0][0],
    xf[3][1] - xf[0][1],
    xf[3][2] - xf[0][2],
  ];
  const faceN = normV(cross(e1, e2));
  const front = faceN[2] < 0;
  const diffuse = Math.abs(dot3(faceN, LIGHT));
  const pr = xf.map((v) => project(v));

  return Array.from({ length: SH }, (_, sy) =>
    Array.from({ length: SW }, (_, sx) => {
      const px = sx + 0.5,
        py = sy + 0.5;
      const uv =
        triUV(
          px,
          py,
          pr[0][0],
          pr[0][1],
          UVS[0][0],
          UVS[0][1],
          pr[1][0],
          pr[1][1],
          UVS[1][0],
          UVS[1][1],
          pr[2][0],
          pr[2][1],
          UVS[2][0],
          UVS[2][1],
        ) ??
        triUV(
          px,
          py,
          pr[0][0],
          pr[0][1],
          UVS[0][0],
          UVS[0][1],
          pr[2][0],
          pr[2][1],
          UVS[2][0],
          UVS[2][1],
          pr[3][0],
          pr[3][1],
          UVS[3][0],
          UVS[3][1],
        );
      if (!uv) return " ";
      let [u, v] = uv;
      if (!front) u = 1 - u;
      if (!pickInside(u, v)) return " ";
      // The stamp only shows on the front; the back is plain pearl.
      const [tex, colour] = pickRim(u, v)
        ? [0.9, PICK_RIM]
        : front && pickStamp(u, v)
          ? [0.75, PICK_STAMP]
          : [front ? 0.85 : 0.6, PICK_PEARL];
      const lit = tex * (0.3 + 0.7 * diffuse);
      const idx = Math.min(
        Math.floor(lit * (RAMP_ITEM.length - 1)),
        RAMP_ITEM.length - 1,
      );
      const ch = RAMP_ITEM[idx];
      return ch === " " ? " " : col(colour, ch);
    }).join(""),
  );
}

// --- Spirit Orb card ---
function spiritOrbCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const r = Math.sqrt(ix * ix + iy * iy);
  const R = 0.26;
  if (r > R) return null;
  const eyeR = R * 0.16;
  const ex = R * 0.32,
    ey = -R * 0.08;
  if (
    Math.hypot(ix - ex, iy - ey) < eyeR ||
    Math.hypot(ix + ex, iy - ey) < eyeR
  ) {
    return { bright: 0.15, color: "#1a1a2e" };
  }
  const shade = 0.9 - (r / R) * 0.35;
  return { bright: shade, color: "#d8c8ff" };
}

function renderSpiritOrbFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#c9b8ff",
    "#7d6bb0",
    "#4a3d70",
    spiritOrbCardIcon,
  );
}

// --- Class equipment cards ---

/** Distance from (px, py) to the segment a→b, in icon units. */
function segDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)),
  );
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The colours a class instrument's card icon is drawn in: the class's own
 * and, recoloured, the Wilds' build of it. */
interface LuteIconColors {
  body: string;
  hole: string;
  neck: string;
  pegbox: string;
}
const LUTE_ICON: LuteIconColors = {
  body: "#c98a4b",
  hole: "#2b1a0e",
  neck: "#6b4226",
  pegbox: "#4a2c18",
};
/** Wildwood Lute: green-gold tonewood, a sky-blue neck. */
const WILDWOOD_LUTE_ICON: LuteIconColors = {
  body: "#9fbf5a",
  hole: "#16240e",
  neck: "#4f8fc0",
  pegbox: "#2c5a80",
};

function luteCardIcon(c: LuteIconColors) {
  return (u: number, v: number): TexSample | null => {
    const [ix, iy] = iconUV(u, v);
    // Pear body low-left, neck up-right to the pegbox.
    const bx = -0.06,
      by = 0.08;
    const body = Math.hypot((ix - bx) / 0.17, (iy - by) / 0.15);
    if (body < 1) {
      if (Math.hypot(ix - bx, iy - by + 0.02) < 0.045)
        return { bright: 0.15, color: c.hole };
      return { bright: 0.85 - body * 0.3, color: c.body };
    }
    if (segDist(ix, iy, bx + 0.1, by - 0.08, 0.2, -0.24) < 0.03)
      return { bright: 0.6, color: c.neck };
    if (segDist(ix, iy, 0.2, -0.24, 0.26, -0.22) < 0.035)
      return { bright: 0.45, color: c.pegbox };
    return null;
  };
}

/** The two discs' colours, back one and front one. */
type DiscsIconColors = readonly [string, string];
const DISCS_ICON: DiscsIconColors = ["#d9d9e8", "#e8d9f0"];
/** Stormcut Discs: pressed in a thunderstorm, electric blue. */
const STORMCUT_DISCS_ICON: DiscsIconColors = ["#7fb4ff", "#c4ecff"];

function discsCardIcon(c: DiscsIconColors) {
  return (u: number, v: number): TexSample | null => {
    const [ix, iy] = iconUV(u, v);
    for (const [cx, cy] of [
      [-0.1, 0.05],
      [0.1, -0.05],
    ] as const) {
      const r = Math.hypot(ix - cx, iy - cy);
      const R = 0.15;
      if (r < R && r > R * 0.18) {
        const band = ((r / R) * 6) % 1;
        return {
          bright: band < 0.5 ? 0.9 : 0.55,
          color: cx < 0 ? c[0] : c[1],
        };
      }
    }
    return null;
  };
}

interface StickIconColors {
  tip: string;
  shaft: string;
}
const STICK_ICON: StickIconColors = { tip: "#e6cfa3", shaft: "#c8a46e" };
/** Thunderhide Sticks: storm-grey hide wrap, a lightning-yellow tip. */
const THUNDERHIDE_STICKS_ICON: StickIconColors = {
  tip: "#ffe066",
  shaft: "#6a7290",
};

function stickCardIcon(c: StickIconColors) {
  return (u: number, v: number): TexSample | null => {
    const [ix, iy] = iconUV(u, v);
    if (Math.hypot(ix - 0.17, iy + 0.19) < 0.04)
      return { bright: 0.75, color: c.tip };
    if (segDist(ix, iy, -0.18, 0.2, 0.17, -0.19) < 0.028)
      return { bright: 0.7, color: c.shaft };
    return null;
  };
}

interface CymbalIconColors {
  metal: string;
  bell: string;
  /** The patches at the rim: verdigris on the old one. */
  rim: string;
}
const CYMBAL_ICON: CymbalIconColors = {
  metal: "#d4b04c",
  bell: "#8a6a2a",
  rim: "#6fa38a",
};
/** Storm Cymbal: blued steel, lightning-struck at the rim. */
const STORM_CYMBAL_ICON: CymbalIconColors = {
  metal: "#9fb8d8",
  bell: "#4a5a7a",
  rim: "#ffe066",
};

function cymbalCardIcon(c: CymbalIconColors) {
  return (u: number, v: number): TexSample | null => {
    const [ix, iy] = iconUV(u, v);
    const r = Math.hypot(ix, iy / 0.55);
    if (r > 0.27) return null;
    if (r < 0.05) return { bright: 0.55, color: c.bell };
    const patch = r > 0.2 && Math.sin(Math.atan2(iy, ix) * 5) > 0.6;
    const band = ((r / 0.27) * 8) % 1;
    return {
      bright: band < 0.5 ? 0.85 : 0.65,
      color: patch ? c.rim : c.metal,
    };
  };
}

function renderLuteFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e0a96d",
    "#8a5a30",
    "#4a2c18",
    luteCardIcon(LUTE_ICON),
  );
}

function renderDiscsFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#d0d0e8",
    "#7a7a9a",
    "#44445a",
    discsCardIcon(DISCS_ICON),
  );
}

function renderStickFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e6cfa3",
    "#8a7350",
    "#4a3c26",
    stickCardIcon(STICK_ICON),
  );
}

function renderCymbalFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e8c860",
    "#8a7020",
    "#4a3c10",
    cymbalCardIcon(CYMBAL_ICON),
  );
}

// --- Wilds instruments: the class instruments' cards, recoloured ---
function renderWildwoodLuteFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#8fd0ff",
    "#4f6f3a",
    "#22381c",
    luteCardIcon(WILDWOOD_LUTE_ICON),
  );
}

function renderStormcutDiscsFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#ffe066",
    "#3f5a8a",
    "#1c2a48",
    discsCardIcon(STORMCUT_DISCS_ICON),
  );
}

function renderThunderhideSticksFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#ffe066",
    "#4a5070",
    "#22263a",
    stickCardIcon(THUNDERHIDE_STICKS_ICON),
  );
}

function renderStormCymbalFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#ffe066",
    "#4a5a7a",
    "#1e2638",
    cymbalCardIcon(STORM_CYMBAL_ICON),
  );
}

// --- Wilds bits: crafting materials, each card in its rarity's colour ---
/** Tonewood: a plank on the slant, grain along it and a knot. */
function tonewoodCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // Along the plank and across it, turned some 30°.
  const a = -0.52;
  const along = ix * Math.cos(a) - iy * Math.sin(a);
  const across = ix * Math.sin(a) + iy * Math.cos(a);
  if (Math.abs(along) > 0.27 || Math.abs(across) > 0.075) return null;
  if (Math.abs(across) > 0.06) return { bright: 0.45, color: "#7a4e28" };
  if (Math.hypot(along - 0.08, across + 0.01) < 0.022)
    return { bright: 0.3, color: "#5a3518" };
  const grain = Math.sin(across * 90 + Math.sin(along * 14) * 1.5) > 0.55;
  return {
    bright: grain ? 0.55 : 0.85,
    color: grain ? "#9a6a3a" : "#d6a868",
  };
}

/** Sky String: a coil of pale-blue string, its end trailing off. */
function skyStringCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const r = Math.hypot(ix, iy / 0.8);
  // Three turns of the coil, thin rings.
  for (const R of [0.09, 0.14, 0.19])
    if (Math.abs(r - R) < 0.016)
      return { bright: 0.65 + R, color: R > 0.15 ? "#e6f6ff" : "#a8dcff" };
  if (segDist(ix, iy, 0.17, 0.08, 0.26, 0.24) < 0.014)
    return { bright: 0.8, color: "#e6f6ff" };
  return null;
}

/** Storm Hide: a stretched pelt, slate grey, a lightning streak across. */
function stormHideCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // A rounded square, pinched in at the sides, with four leg tabs.
  const pinch = 0.2 - 0.04 * Math.cos(iy * 9);
  const inBody = Math.abs(ix) < pinch && Math.abs(iy) < 0.22;
  const inLeg = Math.abs(Math.abs(ix) - 0.21) < 0.04 && Math.abs(iy) > 0.15;
  if (!inBody && !(inLeg && Math.abs(iy) < 0.27)) return null;
  if (
    segDist(ix, iy, -0.08, -0.16, 0.03, -0.01) < 0.018 ||
    segDist(ix, iy, 0.03, -0.01, -0.03, 0.02) < 0.018 ||
    segDist(ix, iy, -0.03, 0.02, 0.08, 0.17) < 0.018
  )
    return { bright: 1, color: "#ffe066" };
  const fur = Math.sin(ix * 60 + iy * 25) > 0.6;
  return { bright: fur ? 0.5 : 0.7, color: fur ? "#3e4a62" : "#66789a" };
}

/** Resonite: a tall crystal, faceted, glowing amber. */
function resoniteCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // A long hexagon: points top and bottom, flat sides.
  const w = 0.14 * Math.min(1, (0.3 - Math.abs(iy)) / 0.1);
  if (Math.abs(iy) > 0.3 || Math.abs(ix) > w) return null;
  if (Math.abs(ix) < 0.012) return { bright: 1, color: "#fff1c8" };
  const lit = ix < 0;
  return {
    bright: lit ? 0.95 : 0.65,
    color: lit ? "#ffb347" : "#d06a00",
  };
}

/** The bits' cards: accent and chrome in their rarity's colour
 * (RARITY_COLORS), the face dimmed from it, the back darker still. */
const BIT_CARD_SHADES: Record<
  "common" | "uncommon" | "rare" | "legendary",
  readonly [dim: string, back: string]
> = {
  common: ["#6a6a6a", "#3a3a3a"],
  uncommon: ["#2f8a22", "#18451a"],
  rare: ["#24508a", "#142a48"],
  legendary: ["#a0561a", "#4a2a0e"],
};

function renderBitFrame(
  yAngle: number,
  rarity: keyof typeof BIT_CARD_SHADES,
  icon: (u: number, v: number) => TexSample | null,
): string[] {
  const [dim, back] = BIT_CARD_SHADES[rarity];
  return renderIconCard(yAngle, RARITY_COLORS[rarity], dim, back, icon);
}

// --- Cloak cards ---
/** How a cloak card draws its cloak: seen from behind, collar up top,
 * flaring to the hem, folds down its length and the lining showing at the
 * edges. */
interface CloakIconStyle {
  outer: string;
  fold: string;
  lining: string;
  trim: string;
  hem: "round" | "dagged" | "straight" | "swallowtail";
}

function cloakCardIcon(style: CloakIconStyle) {
  return (u: number, v: number): TexSample | null => {
    const [ix, iy] = iconUV(u, v);
    const top = -0.23;
    const t = (iy - top) / 0.48;
    if (t < 0) {
      // The clasp, at the collar's middle.
      return Math.hypot(ix, iy - top) < 0.035
        ? { bright: 0.95, color: style.trim }
        : null;
    }
    const half = 0.07 + 0.17 * Math.sqrt(Math.min(1, t));
    const ax = Math.abs(ix);
    if (ax > half) return null;
    const across = ix / half;
    let bottom = 1;
    if (style.hem === "round") bottom = 1 - 0.12 * across * across;
    else if (style.hem === "dagged")
      bottom = 0.9 + 0.1 * Math.abs(((across * 2.5 + 10.5) % 1) * 2 - 1);
    else if (style.hem === "swallowtail")
      bottom = 0.84 + 0.16 * Math.abs(across);
    if (t > bottom) return null;
    if (ax > half - 0.025) return { bright: 0.6, color: style.lining };
    if (t > bottom - 0.07) {
      const stud =
        style.hem === "straight" &&
        Math.sin(across * 14) > 0.75 &&
        t > bottom - 0.045;
      return { bright: stud ? 1 : 0.85, color: style.trim };
    }
    const fold = Math.sin(across * 9 + t * 1.5);
    return {
      bright: 0.62 + 0.25 * fold,
      color: fold < -0.35 ? style.fold : style.outer,
    };
  };
}

const TROUBADOUR_ICON: CloakIconStyle = {
  outer: "#7b3fb8",
  fold: "#4c2273",
  lining: "#e8c35a",
  trim: "#f2cf5b",
  hem: "round",
};
const GROOVE_ICON: CloakIconStyle = {
  outer: "#2a2a33",
  fold: "#121218",
  lining: "#d8373f",
  trim: "#b8b8c8",
  hem: "dagged",
};
const DRUMHIDE_ICON: CloakIconStyle = {
  outer: "#7a2e24",
  fold: "#4e1a14",
  lining: "#c9a27a",
  trim: "#c9a03e",
  hem: "straight",
};
const TAILWIND_ICON: CloakIconStyle = {
  outer: "#5cc8e8",
  fold: "#2f8fb0",
  lining: "#e9fbff",
  trim: "#ffffff",
  hem: "swallowtail",
};

function renderTroubadourMantleFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#c79cf0",
    "#6f4a99",
    "#3a2257",
    cloakCardIcon(TROUBADOUR_ICON),
  );
}

function renderGrooveCapeFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#c8c8d8",
    "#5a5a6e",
    "#24242e",
    cloakCardIcon(GROOVE_ICON),
  );
}

function renderDrumhideCloakFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e0b48a",
    "#8a4a32",
    "#4a2016",
    cloakCardIcon(DRUMHIDE_ICON),
  );
}

function renderTailwindCloakFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#bdf0ff",
    "#4aa6c4",
    "#1d5a70",
    cloakCardIcon(TAILWIND_ICON),
  );
}

// --- Headphones card ---
function headbandArcIcon(
  u: number,
  v: number,
  cupColor: string | null,
): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const dist = Math.sqrt(ix * ix + iy * iy);
  const R = 0.26,
    bandT = 0.045;
  const angle = Math.atan2(iy, ix);
  const start = -2.7,
    end = -0.44; // upper arc, opening downward like a headband over ears
  if (Math.abs(dist - R) < bandT && angle > start && angle < end) {
    return { bright: 0.75, color: "#BBBBBB" };
  }
  if (cupColor) {
    for (const a of [start, end]) {
      const cx = R * Math.cos(a),
        cy = R * Math.sin(a);
      const d = Math.sqrt((ix - cx) ** 2 + (iy - cy) ** 2);
      if (d < 0.1) return { bright: d < 0.05 ? 0.9 : 0.6, color: cupColor };
    }
  }
  return null;
}

function renderHeadphonesFrame(yAngle: number): string[] {
  return renderIconCard(yAngle, "#c084fc", "#7a5aa0", "#4a3163", (u, v) =>
    headbandArcIcon(u, v, "#c084fc"),
  );
}

// --- Rainbow headband card ---
function rainbowHeadbandCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const dist = Math.sqrt(ix * ix + iy * iy);
  const R = 0.26,
    bandT = 0.05;
  const angle = Math.atan2(iy, ix);
  const start = -2.7,
    end = -0.44;
  if (Math.abs(dist - R) < bandT && angle > start && angle < end) {
    const t = (angle - start) / (end - start);
    const idx = Math.min(
      RAINBOW_RAMP.length - 1,
      Math.floor(t * RAINBOW_RAMP.length),
    );
    return { bright: 0.85, color: RAINBOW_RAMP[idx] };
  }
  return null;
}

function renderRainbowHeadbandFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e8e2d0",
    "#8f8672",
    "#5c5648",
    rainbowHeadbandCardIcon,
  );
}

// --- Neckwear cards ---
// Beads strung along the lower half of a circle, like a necklace laid flat.
function necklaceBeadsIcon(
  ix: number,
  iy: number,
  count: number,
  beadR: number,
  color: (i: number) => string,
): TexSample | null {
  const R = 0.24;
  for (let i = 0; i < count; i++) {
    const a = 0.25 + (i / (count - 1)) * (Math.PI - 0.5);
    const d = Math.sqrt(
      (ix - R * Math.cos(a)) ** 2 + (iy + 0.06 - R * Math.sin(a)) ** 2,
    );
    if (d < beadR)
      return { bright: d < beadR * 0.5 ? 0.95 : 0.75, color: color(i) };
  }
  return null;
}

function goldChainCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const dm = Math.sqrt(ix * ix + (iy - 0.26) ** 2);
  if (dm < 0.08) return { bright: dm < 0.04 ? 0.95 : 0.8, color: GOLD_RAMP[1] };
  return necklaceBeadsIcon(ix, iy, 11, 0.045, (i) =>
    i % 2 === 0 ? GOLD_RAMP[2] : GOLD_RAMP[3],
  );
}

function renderGoldChainFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#F5C518",
    "#A67C00",
    "#6E5200",
    goldChainCardIcon,
  );
}

function pearlNecklaceCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  return necklaceBeadsIcon(ix, iy, 9, 0.055, (i) =>
    i % 2 === 0 ? "#FBF7EE" : "#EDE4D3",
  );
}

function renderPearlNecklaceFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e8e2d0",
    "#8f8672",
    "#5c5648",
    pearlNecklaceCardIcon,
  );
}

function bowtieCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const ax = Math.abs(ix);
  if (ax < 0.06 && Math.abs(iy) < 0.07)
    return { bright: 0.7, color: "#A61E1E" };
  // Each wing widens from the knot out to its tip.
  if (ax < 0.28 && Math.abs(iy) < 0.04 + ax * 0.55)
    return { bright: 0.85, color: "#E03131" };
  return null;
}

function renderBowtieFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#E03131",
    "#8a3a3a",
    "#4a2020",
    bowtieCardIcon,
  );
}

// --- Boombox card ---
function boomboxNoteIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const headCx = -0.02,
    headCy = 0.22;
  const dHead = Math.sqrt((ix - headCx) ** 2 + (iy - headCy) ** 2);
  if (dHead < 0.16) return { bright: 0.85, color: "#f2f2f2" };
  const stemL = headCx + 0.12,
    stemR = headCx + 0.2;
  if (ix > stemL && ix < stemR && iy > -0.34 && iy < headCy)
    return { bright: 0.8, color: "#f2f2f2" };
  if (
    ix > stemR &&
    ix < stemR + 0.16 &&
    iy > -0.34 &&
    iy < -0.16 &&
    ix - stemR > (iy + 0.34) * 0.9
  )
    return { bright: 0.8, color: "#f2f2f2" };
  return null;
}

function renderBoomboxFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#aeb4ba",
    "#75757a",
    "#45454a",
    boomboxNoteIcon,
  );
}

// --- Good Eye Sniper card ---
function goodEyeSniperIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const r = Math.sqrt(ix * ix + iy * iy);
  const R = 0.27;
  if (r > R) return null;
  const ring = Math.floor((r / R) * 5); // 5 concentric bands, innermost = 0
  const isRed = ring % 2 === 0; // center + alternating bands red
  return {
    bright: isRed ? 0.8 : 0.95,
    color: isRed ? "#cc2222" : "#f2f2f2",
  };
}

function renderGoodEyeSniperFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e05050",
    "#8a3a3a",
    "#4a2020",
    goodEyeSniperIcon,
  );
}

// --- Generate all frames ---
// --- Prism (colour scheme) rendering ---

/** Scale a hex colour toward black — used for the card's reverse face. */
function shadeHex(hex: string, factor: number): string {
  const channel = (start: number) =>
    Math.min(
      255,
      Math.round(parseInt(hex.slice(start, start + 2), 16) * factor),
    )
      .toString(16)
      .padStart(2, "0");
  return `#${channel(1)}${channel(3)}${channel(5)}`.toUpperCase();
}

function prismTexture(u: number, v: number): number {
  const bw = 0.055;
  if (u < bw || u > 1 - bw || v < bw || v > 1 - bw) return 0.9;
  // Gentle sheen across the face so the gradient still reads as a lit card.
  return 0.55 + 0.35 * Math.sin((u + v) * Math.PI);
}

/** Band index for the diagonal colour sweep across the card face. */
function gradientBand(u: number, v: number, ramp: readonly string[]): number {
  const t = (u * 0.65 + v * 0.35) % 1;
  return Math.min(ramp.length - 1, Math.floor(t * ramp.length));
}

/** Diagonal gradient card shared by every equipable colour-scheme item —
 * Prism sweeps the rainbow, Poseidon's Gift sweeps the ocean ramp. */
function renderGradientCardFrame(
  yAngle: number,
  ramp: readonly string[],
): string[] {
  const xf = CORNERS.map((v) => rotY(rotZ(v, TILT), yAngle));
  const e1: V3 = [
    xf[1][0] - xf[0][0],
    xf[1][1] - xf[0][1],
    xf[1][2] - xf[0][2],
  ];
  const e2: V3 = [
    xf[3][0] - xf[0][0],
    xf[3][1] - xf[0][1],
    xf[3][2] - xf[0][2],
  ];
  const faceN = normV(cross(e1, e2));
  const front = faceN[2] < 0;
  const diffuse = Math.abs(dot3(faceN, LIGHT));
  const pr = xf.map((v) => project(v));

  const bright: number[][] = Array.from({ length: SH }, () =>
    Array(SW).fill(-1),
  );
  const bands: number[][] = Array.from({ length: SH }, () => Array(SW).fill(0));

  for (let sy = 0; sy < SH; sy++) {
    for (let sx = 0; sx < SW; sx++) {
      const px = sx + 0.5,
        py = sy + 0.5;
      const uv =
        triUV(
          px,
          py,
          pr[0][0],
          pr[0][1],
          UVS[0][0],
          UVS[0][1],
          pr[1][0],
          pr[1][1],
          UVS[1][0],
          UVS[1][1],
          pr[2][0],
          pr[2][1],
          UVS[2][0],
          UVS[2][1],
        ) ??
        triUV(
          px,
          py,
          pr[0][0],
          pr[0][1],
          UVS[0][0],
          UVS[0][1],
          pr[2][0],
          pr[2][1],
          UVS[2][0],
          UVS[2][1],
          pr[3][0],
          pr[3][1],
          UVS[3][0],
          UVS[3][1],
        );
      if (!uv) continue;
      let [u, v] = uv;
      if (!front) u = 1 - u;
      bright[sy][sx] = prismTexture(u, v) * (0.2 + 0.8 * diffuse);
      bands[sy][sx] = gradientBand(u, v, ramp);
    }
  }

  return bright.map((row, y) =>
    row
      .map((val, x) => {
        if (val < 0) return " ";
        const idx = Math.min(
          Math.floor(val * (RAMP_ITEM.length - 1)),
          RAMP_ITEM.length - 1,
        );
        const ch = RAMP_ITEM[idx];
        if (ch === " ") return " ";
        const hue = ramp[bands[y][x]];
        return col(front ? hue : shadeHex(hue, 0.45), ch);
      })
      .join(""),
  );
}

function renderPrismFrame(yAngle: number): string[] {
  return renderGradientCardFrame(yAngle, RAINBOW_RAMP);
}

function renderPoseidonsGiftFrame(yAngle: number): string[] {
  return renderGradientCardFrame(yAngle, OCEAN_RAMP);
}

function renderPurpleDaneFrame(yAngle: number): string[] {
  return renderGradientCardFrame(yAngle, VIOLET_RAMP);
}

function renderFfPinkFrame(yAngle: number): string[] {
  return renderGradientCardFrame(yAngle, FF_PINK_RAMP);
}

// --- Fylling's range ---

/** Fylling's Necktie: a knot and a light brown checked blade that widens toward a short point. */
function fyllingsNecktieCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The knot.
  if (iy > -0.24 && iy < -0.15 && Math.abs(ix) < 0.065)
    return { bright: 0.6, color: "#7A5A3A" };
  // The blade: widens from the knot, then a short point.
  if (iy >= -0.15 && iy < 0.26) {
    const t = (iy + 0.15) / 0.41;
    const half =
      t < 0.82
        ? 0.04 + 0.12 * (t / 0.82)
        : 0.16 * (1 - (t - 0.82) / 0.18) + 0.01;
    if (Math.abs(ix) < half) {
      // A check: cells about 0.06 square.
      const stripe =
        (Math.floor((ix + 0.2) / 0.06) + Math.floor((iy + 0.15) / 0.06)) % 2 ===
        0;
      return stripe
        ? { bright: 0.7, color: "#8A6742" }
        : { bright: 0.78, color: "#9A7650" };
    }
  }
  return null;
}

function renderFyllingsNecktieFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#9A7650",
    "#6E5A44",
    "#2A221A",
    fyllingsNecktieCardIcon,
  );
}

/** Fylling's Loafers: a brown loafer in profile, toe to the right, a tan sole
 * and a gold strap across the instep. */
function fyllingsLoafersCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The sole.
  if (iy > 0.06 && iy < 0.11 && ix > -0.26 && ix < 0.3)
    return { bright: 0.8, color: "#A8855A" };
  // The upper: low at the toe, a little higher at the heel, scooped open
  // at the top where the foot goes.
  const top =
    -0.1 +
    ((0.05 * (ix + 0.26)) / 0.56) * 0 +
    (ix > 0.05 ? (ix - 0.05) * 0.5 : 0);
  if (
    iy >= top &&
    iy <= 0.06 &&
    ix > -0.26 &&
    ix < 0.28 - Math.max(0, iy + 0.02) * 0.2
  ) {
    // The strap, with a gold dot.
    if (Math.abs(ix - 0.06) < 0.045 && iy < 0.03)
      return { bright: 1, color: "#C9A24A" };
    return { bright: 0.65, color: "#3E2A1E" };
  }
  // The heel's cuff.
  if (ix > -0.26 && ix < -0.16 && iy > -0.14 && iy < top)
    return { bright: 0.5, color: "#2A1B12" };
  return null;
}

function renderFyllingsLoafersFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#C9A24A",
    "#6E5A44",
    "#2A221A",
    fyllingsLoafersCardIcon,
  );
}

const FYLLINGS_CAPE_ICON: CloakIconStyle = {
  outer: "#35353f",
  fold: "#1a1a20",
  lining: "#7a1f2b",
  trim: "#c9a24a",
  hem: "straight",
};

function renderFyllingsCapeFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#C9A24A",
    "#6E5A44",
    "#2A221A",
    cloakCardIcon(FYLLINGS_CAPE_ICON),
  );
}

/** Fylling's Monocle: one round lens in a gold rim, with a chain dropping
 * from its lower edge. */
function fyllingsMonocleCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const d = Math.hypot(ix + 0.04, iy + 0.05);
  if (d < 0.14) {
    // A glint across the upper part of the glass.
    const glint = Math.abs(ix + 0.04 + iy + 0.05 + 0.06) < 0.02 && iy < -0.04;
    return glint
      ? { bright: 1, color: "#FFFFFF" }
      : { bright: 0.5, color: "#BFDDE6" };
  }
  if (d < 0.175) return { bright: 0.95, color: "#C9A24A" };
  // The chain: dots curving down and out to the right.
  for (let k = 0; k < 6; k++) {
    const cx = 0.05 + k * 0.035;
    const cy = 0.13 + k * 0.05;
    if (Math.hypot(ix - cx, iy - cy) < 0.022)
      return { bright: 0.9, color: k % 2 ? "#E8CB7A" : "#C9A24A" };
  }
  return null;
}

function renderFyllingsMonocleFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#C9A24A",
    "#6E5A44",
    "#2A221A",
    fyllingsMonocleCardIcon,
  );
}

function renderFyllingsBlackFrame(yAngle: number): string[] {
  return renderGradientCardFrame(yAngle, FYLLINGS_BLACK_RAMP);
}

function renderLatteFrame(yAngle: number): string[] {
  return renderGradientCardFrame(yAngle, LATTE_RAMP);
}

function renderThanksForAllTheFishFrame(yAngle: number): string[] {
  return renderGradientCardFrame(yAngle, TEAL_RAMP);
}

// --- Halloween cards ---
function renderPumpkinSpiceFrame(yAngle: number): string[] {
  return renderGradientCardFrame(yAngle, PUMPKIN_RAMP);
}

function witchHatCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // Brim: a flat ellipse.
  if ((ix / 0.3) ** 2 + ((iy - 0.18) / 0.06) ** 2 < 1)
    return { bright: 0.8, color: "#8E6FB0" };
  if (iy > 0.06 && iy < 0.13 && Math.abs(ix) < 0.13)
    return { bright: 0.9, color: "#F27B13" };
  // Cone, its tip leaning right.
  const t = (0.13 - iy) / 0.42; // 0 at the band, 1 at the tip
  if (t >= 0 && t <= 1) {
    const cx = 0.12 * t * t;
    if (Math.abs(ix - cx) < 0.13 * (1 - t) + 0.015)
      return { bright: 0.85, color: "#8E6FB0" };
  }
  return null;
}

function sixpenceCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The button on top.
  if (ix ** 2 + (iy + 0.25) ** 2 < 0.05 ** 2)
    return { bright: 0.6, color: "#5B4B3C" };
  // The peak: a flat half-moon poking out under the front, to the left.
  if (((ix + 0.14) / 0.24) ** 2 + ((iy - 0.14) / 0.09) ** 2 < 1 && iy > 0.1)
    return { bright: 0.55, color: "#5B4B3C" };
  // The crown: a puffy dome, flat underneath, in tweed flecks.
  if ((ix / 0.3) ** 2 + ((iy - 0.12) / 0.36) ** 2 < 1 && iy < 0.13) {
    const fleck = (Math.floor((ix + 1) * 30) + Math.floor((iy + 1) * 30)) % 3;
    return { bright: fleck === 0 ? 0.7 : 0.82, color: "#6F5D4B" };
  }
  return null;
}

function renderSixpenceFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#A88B6A",
    "#6F5D4B",
    "#33281E",
    sixpenceCardIcon,
  );
}

function plutusCrownCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // Three diamonds set in the band.
  for (const dx of [-0.15, 0, 0.15]) {
    if (Math.abs(ix - dx) + Math.abs(iy - 0.1) < 0.045)
      return { bright: 1, color: "#DDF4FF" };
  }
  // The band.
  if (Math.abs(ix) < 0.26 && iy > 0.03 && iy < 0.17)
    return { bright: 0.85, color: "#E8B83A" };
  // Five points above it, the middle one tallest, each with a pearl.
  if (Math.abs(ix) < 0.26 && iy <= 0.03) {
    const k = Math.round(ix / 0.125);
    const tall = k === 0 ? 0.3 : Math.abs(k) === 1 ? 0.24 : 0.2;
    const top = 0.03 - tall;
    const dx = ix - k * 0.125;
    if (dx ** 2 + (iy - top + 0.02) ** 2 < 0.03 ** 2)
      return { bright: 1, color: "#FFF3D6" };
    // Each point narrows from the band to its pearl.
    const up = (0.03 - iy) / tall; // 0 at the band, 1 at the pearl
    if (up < 1 && Math.abs(dx) < 0.06 * (1 - up) + 0.012)
      return { bright: 0.8, color: "#E8B83A" };
  }
  return null;
}

function renderPlutusCrownFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#E8B83A",
    "#8A6A1E",
    "#2E2410",
    plutusCrownCardIcon,
  );
}

function fabianCapCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The pink FF on the front panel: each F a stem, a top bar and a shorter
  // middle bar.
  for (const left of [-0.135, 0.015]) {
    const fx = ix - left;
    const inStem = fx > 0 && fx < 0.04 && iy > -0.15 && iy < 0.07;
    const inTop = fx > 0 && fx < 0.12 && iy > -0.15 && iy < -0.105;
    const inMid = fx > 0 && fx < 0.09 && iy > -0.055 && iy < -0.015;
    if (inStem || inTop || inMid) return { bright: 1, color: "#FF5FA8" };
  }
  // The button on top.
  if (ix ** 2 + (iy + 0.27) ** 2 < 0.035 ** 2)
    return { bright: 0.6, color: "#3A3A44" };
  // The bill: a flat half-moon poking out to the right.
  if (((ix - 0.18) / 0.22) ** 2 + ((iy - 0.12) / 0.07) ** 2 < 1 && iy > 0.1)
    return { bright: 0.5, color: "#2A2A32" };
  // The crown: a black dome, flat underneath, with panel seams.
  if ((ix / 0.27) ** 2 + ((iy - 0.12) / 0.38) ** 2 < 1 && iy < 0.13) {
    const seam = Math.abs(ix + 0.15) < 0.01 || Math.abs(ix - 0.15) < 0.01;
    return { bright: seam ? 0.55 : 0.68, color: "#3A3A44" };
  }
  return null;
}

function renderFabianCapFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#FF5FA8",
    "#3A3A44",
    "#16161C",
    fabianCapCardIcon,
  );
}

function fedoraCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The brim: a wide flat ellipse, curling up a touch at either end.
  const curl = 0.03 * (ix / 0.36) ** 2;
  if ((ix / 0.36) ** 2 + ((iy - 0.15 + curl) / 0.055) ** 2 < 1)
    return { bright: 0.75, color: "#7A6650" };
  // The dark band.
  if (Math.abs(ix) < 0.2 && iy > 0.04 && iy < 0.11)
    return { bright: 0.55, color: "#2B2420" };
  // The crown: tapered, with a pinch down the middle of its top.
  if (iy <= 0.04 && iy > -0.22) {
    const t = (0.04 - iy) / 0.26; // 0 at the band, 1 at the top
    const half = 0.2 - 0.05 * t;
    const pinch = iy < -0.17 && Math.abs(ix) < 0.03;
    if (Math.abs(ix) < half && !pinch)
      return { bright: 0.8 - 0.1 * t, color: "#8C7558" };
  }
  return null;
}

function renderFedoraFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#B49A78",
    "#6E5A44",
    "#2A221A",
    fedoraCardIcon,
  );
}

/** A blue-and-white high-top in profile, toe to the right, with a pale wing
 * sweeping up and back off its heel. */
function evasivePairCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The wing: three feathers fanning up and back from the heel collar.
  for (const [ax, ay, bx, by, w] of [
    [-0.12, -0.04, -0.34, -0.26, 0.05],
    [-0.12, -0.0, -0.36, -0.15, 0.045],
    [-0.12, 0.04, -0.33, -0.05, 0.04],
  ] as const) {
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(
      0,
      Math.min(1, ((ix - ax) * dx + (iy - ay) * dy) / (dx * dx + dy * dy)),
    );
    const d = Math.hypot(ix - (ax + dx * t), iy - (ay + dy * t));
    if (d < w * (1 - 0.5 * t))
      return {
        bright: 0.95 - 0.15 * t,
        color: t > 0.6 ? "#CFE3F7" : "#EEF5FC",
      };
  }
  // The sole: white, a long flat strip under the whole shoe.
  if (iy > 0.12 && iy < 0.18 && ix > -0.2 && ix < 0.32)
    return { bright: 0.9, color: "#F4F8FC" };
  // The blue outline under the sole.
  if (iy >= 0.18 && iy < 0.2 && ix > -0.18 && ix < 0.3)
    return { bright: 0.6, color: "#2F6DB5" };
  // The toe box: a rounded front reaching right.
  if (iy > 0.0 && iy <= 0.12 && ix > 0.05) {
    const inToe = ((ix - 0.05) / 0.27) ** 2 + ((iy - 0.12) / 0.12) ** 2 < 1;
    if (inToe)
      return ix > 0.2
        ? { bright: 0.85, color: "#D6E6F7" }
        : { bright: 0.75, color: "#3F82D0" };
  }
  // The high-top upper: a tall block over the heel, with a pale swoosh.
  if (ix > -0.2 && ix <= 0.08 && iy > -0.18 && iy <= 0.12) {
    const swoosh = Math.abs(iy - (0.06 - 0.5 * (ix + 0.2))) < 0.025;
    if (swoosh) return { bright: 0.9, color: "#E4EEF9" };
    const laces = ix > 0.0 && Math.round((iy + 0.2) / 0.05) % 2 === 0;
    if (laces) return { bright: 0.55, color: "#1F4F8A" };
    return { bright: 0.75, color: "#3F82D0" };
  }
  return null;
}

function renderEvasivePairFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#7FB3E8",
    "#3F6FA8",
    "#1A2E48",
    evasivePairCardIcon,
  );
}

// --- Eivind's set cards ---
// The Evasive Pair's blues and pale whites.
const EIVIND_BLUE = "#3F82D0";
const EIVIND_WHITE = "#F4F8FC";

/** Eivind's Wings: a pair of white feathered wings, blue-edged, swept
 * out from the shoulders. */
function eivindWingsCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const ax = Math.abs(ix);
  if (ax < 0.04 || ax > 0.3) return null;
  const t = (ax - 0.04) / 0.26; // 0 at the shoulder, 1 at the tip
  const topEdge = -0.2 - 0.1 * t;
  // Feathers: the lower edge steps down, one scallop per feather.
  const feather = Math.floor(t * 4) / 4;
  const bottomEdge =
    -0.02 + 0.3 * Math.sin(Math.min(1, feather + 0.1) * 2.2) - 0.1 * t;
  if (iy < topEdge || iy > bottomEdge) return null;
  const rim = iy < topEdge + 0.025 || iy > bottomEdge - 0.025;
  return rim
    ? { bright: 0.95, color: EIVIND_BLUE }
    : { bright: 0.9, color: EIVIND_WHITE };
}

function renderEivindWingsFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#7FB3E8",
    "#3F6FA8",
    "#1A2E48",
    eivindWingsCardIcon,
  );
}

/** Eivind's Halo: a plain ring of pale gold light, seen from a little
 * above. Its eyes and wings are its own business. */
function eivindHaloCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // Its light, and a deeper gold round its edges.
  const d = Math.hypot(ix / 0.25, iy / 0.11);
  if (d < 0.74 || d > 1.26) return null;
  return d > 1.13 || d < 0.87
    ? { bright: 0.8, color: "#F0B445" }
    : { bright: 1, color: "#FFE9A6" };
}

function renderEivindHaloFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#7FB3E8",
    "#3F6FA8",
    "#1A2E48",
    eivindHaloCardIcon,
  );
}

// --- Class set cards ---
// Each set in its cloak's colours (CLOAK_STYLES in cloaks.ts): the
// Troubadour's purple velvet and gold, the Groove's black vinyl with a red
// label and silver, the Drumhide's oxblood hide and brass.
const TROUBADOUR_PURPLE = "#7B3FB8";
const TROUBADOUR_GOLD = "#F2CF5B";
const GROOVE_BLACK = "#2A2A33";
const GROOVE_RED = "#D8373F";
const GROOVE_SILVER = "#D8D8E8";
const DRUMHIDE_OXBLOOD = "#7A2E24";
const DRUMHIDE_BRASS = "#D6AE48";

/** Troubadour's Plume: a purple beret tipped to the right on a gold band,
 * a cream feather curling up from a gold clasp on the left. */
function plumedBeretCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The clasp.
  if (Math.hypot(ix + 0.24, iy - 0.11) < 0.04)
    return { bright: 1, color: TROUBADOUR_GOLD };
  // The beret: a wide ellipse, tilted to dip on the right.
  const tilt = 0.2;
  const bx = ix - 0.03;
  const by = iy - 0.02;
  const rx = bx * Math.cos(tilt) + by * Math.sin(tilt);
  const ry = -bx * Math.sin(tilt) + by * Math.cos(tilt);
  if ((rx / 0.3) ** 2 + (ry / 0.12) ** 2 < 1)
    return { bright: 0.8 - ry, color: TROUBADOUR_PURPLE };
  // The band.
  if (Math.abs(ix) < 0.22 && iy > 0.1 && iy < 0.15)
    return { bright: 0.9, color: TROUBADOUR_GOLD };
  // The feather: an arc up from the clasp, tapering, gold at its tip.
  const dx = ix - 0.1;
  const dy = iy - 0.13;
  const a = Math.atan2(dy, dx);
  if (a <= -Math.PI * 0.55) {
    const t = (a + Math.PI) / (Math.PI * 0.45);
    if (Math.abs(Math.hypot(dx, dy) - 0.36) < 0.045 * (1 - 0.6 * t))
      return t > 0.8
        ? { bright: 0.95, color: TROUBADOUR_GOLD }
        : { bright: 0.95, color: "#FFF6DC" };
  }
  return null;
}

function renderPlumedBeretFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#c79cf0",
    "#6f4a99",
    "#3a2257",
    plumedBeretCardIcon,
  );
}

/** Troubadour's Ruff: a ring of cream pleats, gold-edged, a gold brooch at
 * the throat. */
function ruffCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const dy = iy - 0.02;
  if (Math.hypot(ix, dy - 0.15) < 0.05)
    return { bright: 1, color: TROUBADOUR_GOLD };
  const a = Math.atan2(dy / 0.55, ix);
  const d = Math.hypot(ix, dy / 0.55);
  // Scalloped outside edge, one bump a pleat.
  const outer = 0.29 + 0.025 * Math.cos(a * 12);
  if (d > 0.15 && d < outer) {
    const pleat = Math.floor(((a + Math.PI) / (Math.PI * 2)) * 12);
    if (d > outer - 0.02) return { bright: 0.9, color: TROUBADOUR_GOLD };
    return { bright: 0.9, color: pleat % 2 === 0 ? "#FBF3DF" : "#EBDDBB" };
  }
  return null;
}

function renderRuffFrame(yAngle: number): string[] {
  return renderIconCard(yAngle, "#c79cf0", "#6f4a99", "#3a2257", ruffCardIcon);
}

/** How a class set's shoe is drawn on its card: in profile, toe to the
 * right, its collar as high as `top` (a slipper is low, a boot tall). */
interface ShoeIconStyle {
  top: number;
  upper: string;
  sole: string;
  cuff: string;
  /** Laces (dots down the vamp) or a strap across the instep. */
  accent: string;
  strap: boolean;
}

function shoeCardIcon(style: ShoeIconStyle) {
  // The collar's height along the shoe: level over the heel, falling along
  // the vamp to the toe.
  const collarAt = (x: number) =>
    x < -0.02
      ? style.top
      : style.top + ((x + 0.02) / 0.3) * (-0.03 - style.top);
  return (u: number, v: number): TexSample | null => {
    const [ix, iy] = iconUV(u, v);
    if (iy > 0.06 && iy < 0.11 && ix > -0.26 && ix < 0.3)
      return { bright: 0.85, color: style.sole };
    const top = collarAt(ix);
    if (
      iy < top ||
      iy > 0.06 ||
      ix < -0.26 ||
      ix > 0.28 - Math.max(0, iy + 0.02) * 0.2
    )
      return null;
    if (iy < top + 0.035 && ix < -0.02)
      return { bright: 0.8, color: style.cuff };
    if (style.strap) {
      if (ix > 0.02 && ix < 0.08) return { bright: 1, color: style.accent };
    } else {
      // Laces: three dots just under the collar, down the vamp.
      for (const lx of [0, 0.07, 0.14])
        if (Math.hypot(ix - lx, iy - collarAt(lx) - 0.03) < 0.022)
          return { bright: 1, color: style.accent };
    }
    return { bright: 0.65 + iy, color: style.upper };
  };
}

const TROUBADOUR_SLIPPERS_ICON: ShoeIconStyle = {
  top: -0.07,
  upper: TROUBADOUR_PURPLE,
  sole: "#E8C35A",
  cuff: TROUBADOUR_GOLD,
  accent: TROUBADOUR_GOLD,
  strap: true,
};
const GROOVE_KICKS_ICON: ShoeIconStyle = {
  top: -0.2,
  upper: GROOVE_BLACK,
  sole: "#F4F4F6",
  cuff: "#B8B8C8",
  accent: GROOVE_RED,
  strap: false,
};
const DRUMHIDE_BOOTS_ICON: ShoeIconStyle = {
  top: -0.26,
  upper: DRUMHIDE_OXBLOOD,
  sole: "#3A1A12",
  cuff: "#C9A27A",
  accent: DRUMHIDE_BRASS,
  strap: true,
};

function renderTroubadourSlippersFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#c79cf0",
    "#6f4a99",
    "#3a2257",
    shoeCardIcon(TROUBADOUR_SLIPPERS_ICON),
  );
}

/** Groove Cap: a black cap in profile, worn backwards (its red bill points
 * back, to the left), a little record on the front of the crown. */
function grooveCapCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The record on the crown's front: silver hole, red label, black vinyl.
  const dr = Math.hypot(ix - 0.14, iy + 0.02);
  if (dr < 0.015) return { bright: 1, color: GROOVE_SILVER };
  if (dr < 0.045) return { bright: 0.9, color: GROOVE_RED };
  if (dr < 0.1) return { bright: 0.45, color: "#16161C" };
  // The button on top.
  if (Math.hypot(ix, iy + 0.17) < 0.03)
    return { bright: 1, color: GROOVE_SILVER };
  // The crown: the top half of a ball.
  if (iy <= 0.1 && Math.hypot(ix, iy - 0.1) < 0.26)
    return { bright: 0.55 - iy * 0.5, color: GROOVE_BLACK };
  // The bill, flat, out the back.
  if (((ix + 0.3) / 0.16) ** 2 + ((iy - 0.1) / 0.035) ** 2 < 1)
    return { bright: 0.85, color: GROOVE_RED };
  return null;
}

function renderGrooveCapFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#c8c8d8",
    "#5a5a6e",
    "#24242e",
    grooveCapCardIcon,
  );
}

/** Spindle Chain: a silver chain with a seven-inch single hanging off it. */
function spindleChainCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const dr = Math.hypot(ix, iy - 0.25);
  if (dr < 0.015) return { bright: 1, color: GROOVE_SILVER };
  if (dr < 0.045) return { bright: 0.9, color: GROOVE_RED };
  if (dr < 0.11) return { bright: 0.45, color: "#16161C" };
  return necklaceBeadsIcon(ix, iy, 11, 0.04, (i) =>
    i % 2 === 0 ? GROOVE_SILVER : "#9A9AAE",
  );
}

function renderSpindleChainFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#c8c8d8",
    "#5a5a6e",
    "#24242e",
    spindleChainCardIcon,
  );
}

function renderGrooveKicksFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#c8c8d8",
    "#5a5a6e",
    "#24242e",
    shoeCardIcon(GROOVE_KICKS_ICON),
  );
}

/** Drumhide Helm: a snare drum, a pale head on top, brass hoops and lugs
 * round an oxblood shell. */
function drumhideHelmCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const rx = 0.28;
  const topY = -0.1;
  const bottomY = 0.12;
  const ell = (y: number) => (ix / rx) ** 2 + ((iy - y) / 0.07) ** 2;
  if (ell(topY) < 1)
    return ell(topY) > 0.7
      ? { bright: 1, color: DRUMHIDE_BRASS }
      : { bright: 0.95, color: "#E9DCC0" };
  if (Math.abs(ix) > rx) return null;
  // The shell's bottom edge curves with the drum.
  const below = bottomY + 0.07 * Math.sqrt(Math.max(0, 1 - (ix / rx) ** 2));
  if (iy < topY || iy > below) return null;
  if (iy > below - 0.035) return { bright: 1, color: DRUMHIDE_BRASS };
  for (const lx of [-0.2, -0.07, 0.07, 0.2])
    if (Math.abs(ix - lx) < 0.022 && iy > topY + 0.06 && iy < below - 0.06)
      return { bright: 1, color: DRUMHIDE_BRASS };
  return { bright: 0.75 - Math.abs(ix), color: DRUMHIDE_OXBLOOD };
}

function renderDrumhideHelmFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e0b48a",
    "#8a4a32",
    "#4a2016",
    drumhideHelmCardIcon,
  );
}

/** Drumhide Gorget: a thick collar of oxblood hide, studded with brass. */
function gorgetCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const dy = (iy - 0.02) / 0.55;
  const d = Math.hypot(ix, dy);
  if (d < 0.17 || d > 0.29) return null;
  const a = Math.atan2(dy, ix);
  // A stud every so often round the middle of the band.
  const k = Math.round((a / (Math.PI * 2)) * 10);
  const sa = (k / 10) * Math.PI * 2;
  if (Math.hypot(ix - Math.cos(sa) * 0.23, dy - Math.sin(sa) * 0.23) < 0.035)
    return { bright: 1, color: DRUMHIDE_BRASS };
  return { bright: 0.7 - dy, color: DRUMHIDE_OXBLOOD };
}

function renderGorgetFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e0b48a",
    "#8a4a32",
    "#4a2016",
    gorgetCardIcon,
  );
}

function renderDrumhideBootsFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#e0b48a",
    "#8a4a32",
    "#4a2016",
    shoeCardIcon(DRUMHIDE_BOOTS_ICON),
  );
}

// --- Fabulous Fabian (FF) cards ---
/** FF Sneakers: a black low-top in profile, toe to the right, a
 * white sole and pink laces. */
function ffSneakersCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The sole: white, a long flat strip under the whole shoe.
  if (iy > 0.1 && iy < 0.17 && ix > -0.28 && ix < 0.3)
    return { bright: 0.9, color: "#F4F4F6" };
  // The toe box: a rounded front reaching right.
  if (iy > -0.02 && iy <= 0.1 && ix > 0.02) {
    if (((ix - 0.02) / 0.28) ** 2 + ((iy - 0.1) / 0.12) ** 2 < 1)
      return { bright: 0.7, color: "#2A2A32" };
  }
  // The upper over the heel, with pink laces across the instep.
  if (ix > -0.28 && ix <= 0.06 && iy > -0.1 && iy <= 0.1) {
    const laces =
      ix > -0.06 && ix < 0.04 && Math.round((iy + 0.2) / 0.05) % 2 === 0;
    if (laces) return { bright: 1, color: "#FF5FA8" };
    return { bright: 0.65, color: "#2A2A32" };
  }
  return null;
}

function renderFfSneakersFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#FF5FA8",
    "#3A3A44",
    "#16161C",
    ffSneakersCardIcon,
  );
}

const FF_CLOAK_ICON: CloakIconStyle = {
  outer: "#2a2830",
  fold: "#141218",
  lining: "#ff5fa8",
  trim: "#ff5fa8",
  hem: "straight",
};

function renderFfCloakFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#FF5FA8",
    "#3A3A44",
    "#16161C",
    cloakCardIcon(FF_CLOAK_ICON),
  );
}

function ffPearlsCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // White pearls, every third flecked pink and every fourth black.
  return necklaceBeadsIcon(ix, iy, 9, 0.055, (i) =>
    i % 3 === 1 ? "#FFB3D6" : i % 4 === 2 ? "#5A5262" : "#FBF7F4",
  );
}

function renderFfPearlsFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#FF5FA8",
    "#3A3A44",
    "#16161C",
    ffPearlsCardIcon,
  );
}

/** FF Shades: two round dark lenses in black rims, a bridge, and a pink dot
 * at each hinge. */
function ffShadesCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  for (const cx of [-0.13, 0.13]) {
    const d = Math.hypot(ix - cx, iy);
    if (d < 0.08) {
      // A glint across the upper part of each lens.
      const glint = Math.abs(ix - cx + iy + 0.04) < 0.015 && iy < -0.01;
      return glint
        ? { bright: 0.9, color: "#FFC2DC" }
        : { bright: 0.45, color: "#141218" };
    }
    if (d < 0.105) return { bright: 0.7, color: "#3A3A44" };
    // The hinge, on each lens's outer edge.
    if (Math.hypot(ix - cx * 1.85, iy + 0.02) < 0.03)
      return { bright: 1, color: "#FF5FA8" };
  }
  // The bridge.
  if (Math.abs(ix) < 0.03 && Math.abs(iy + 0.03) < 0.015)
    return { bright: 0.7, color: "#3A3A44" };
  return null;
}

function renderFfShadesFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#FF5FA8",
    "#3A3A44",
    "#16161C",
    ffShadesCardIcon,
  );
}

// --- Streetsmart cards ---
/** Fisherman Beanie: a short red watch cap, its ribbed cuff turned up. */
function fishermanBeanieCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The cuff: a wide band, in upright ribs.
  if (Math.abs(ix) < 0.3 && iy > -0.02 && iy < 0.17) {
    const rib = Math.floor((ix + 1) * 28) % 2 === 0;
    return { bright: rib ? 0.62 : 0.8, color: "#B42924" };
  }
  // The crown: a low dome over it.
  if ((ix / 0.28) ** 2 + ((iy + 0.02) / 0.22) ** 2 < 1 && iy <= -0.02)
    return { bright: 0.85, color: "#C9302A" };
  return null;
}

function renderFishermanBeanieFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#C9302A",
    "#7A2420",
    "#2E0E0C",
    fishermanBeanieCardIcon,
  );
}

/** Hipster Moustache: a brown handlebar, thick in the middle, curling up
 * at both tips. */
function hipsterMoustacheCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const ax = Math.abs(ix);
  if (ax > 0.3) return null;
  const t = ax / 0.3;
  const curl = Math.max(0, (t - 0.6) / 0.4);
  const centre = 0.04 + 0.04 * Math.sin(Math.PI * t * 0.8) - 0.16 * curl ** 2;
  const half = 0.075 * (1 - 0.7 * t ** 0.8) + 0.012;
  if (Math.abs(iy - centre) < half)
    return {
      bright: iy < centre - half * 0.3 ? 0.85 : 0.65,
      color: t > 0.75 ? "#5E3D27" : "#4A2F1E",
    };
  return null;
}

function renderHipsterMoustacheFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#C49468",
    "#5E3D27",
    "#241710",
    hipsterMoustacheCardIcon,
  );
}

/** Dollar Chain: a gold chain hung low, a big $ off it. */
function dollarChainCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The $, below the chain: an S of two loops, a bar through it.
  const cx = 0;
  const cy = 0.2;
  const a = 0.055;
  const w = 0.022;
  const gold = { bright: 1, color: GOLD_RAMP[1] };
  if (Math.abs(ix - cx) < w * 0.7 && Math.abs(iy - cy) < a * 2.5)
    return { bright: 0.8, color: GOLD_RAMP[2] };
  const top = Math.hypot(ix - cx, iy - (cy - a));
  const bot = Math.hypot(ix - cx, iy - (cy + a));
  // Top loop open on its lower right, bottom loop on its upper left.
  if (Math.abs(top - a) < w && !(ix > cx && iy > cy - a)) return gold;
  if (Math.abs(bot - a) < w && !(ix < cx && iy < cy + a)) return gold;
  return necklaceBeadsIcon(ix, iy - 0.04, 13, 0.035, (i) =>
    i % 2 === 0 ? GOLD_RAMP[2] : GOLD_RAMP[3],
  );
}

function renderDollarChainFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#F5C518",
    "#A67C00",
    "#3A2C00",
    dollarChainCardIcon,
  );
}

/** Camo Cloak: the cloak card in woodland blotches. */
function camoCloakCardIcon(u: number, v: number): TexSample | null {
  const sample = cloakCardIcon(CAMO_CLOAK_ICON)(u, v);
  if (!sample || sample.color !== CAMO_CLOAK_ICON.outer) return sample;
  const [ix, iy] = iconUV(u, v);
  const blot = (fx: number, fy: number, k: number) =>
    Math.sin(ix * fx + k) +
    Math.sin(iy * fy + k * 1.7) +
    Math.sin((ix + iy) * (fx * 0.6) + k * 2.3);
  if (blot(17, 23, 0.4) > 1.4) return { ...sample, color: "#A79B6E" };
  if (blot(21, 15, 2.1) > 1.3) return { ...sample, color: "#5A4632" };
  if (blot(13, 19, 4.4) > 1.5) return { ...sample, color: "#2E3522" };
  return sample;
}

const CAMO_CLOAK_ICON: CloakIconStyle = {
  outer: "#66703F",
  fold: "#3E4A2A",
  lining: "#F07A28",
  trim: "#3E4A2A",
  hem: "straight",
};

function renderCamoCloakFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#F07A28",
    "#4A5530",
    "#1C2214",
    camoCloakCardIcon,
  );
}

/** Shiny Loafers: an oxblood loafer in profile, toe to the right, a penny
 * strap over the instep and a glint along the toe. */
function shinyLoafersCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // The sole and heel: dark, thin, a block under the heel.
  if (iy > 0.11 && iy < 0.15 && ix > -0.27 && ix < 0.3)
    return { bright: 0.45, color: "#2A1712" };
  if (iy >= 0.15 && iy < 0.19 && ix > -0.27 && ix < -0.15)
    return { bright: 0.45, color: "#2A1712" };
  // The upper: low at the heel, rising over the instep, rounding to the toe.
  const inToe =
    ix > -0.02 && ((ix + 0.02) / 0.32) ** 2 + ((iy - 0.11) / 0.12) ** 2 < 1;
  const inHeel = ix > -0.27 && ix <= -0.02 && iy > 0.0 && iy <= 0.11;
  if ((inToe || inHeel) && iy <= 0.11) {
    // The glint: a bright streak along the top of the toe.
    if (inToe && Math.abs(iy - 0.03 + (ix - 0.12) * 0.25) < 0.012 && ix > 0.05)
      return { bright: 1, color: "#F3D9CF" };
    // The penny strap over the instep, a dark slot in it.
    if (ix > -0.08 && ix < 0.04 && iy > 0.0 && iy < 0.035)
      return Math.abs(ix + 0.02) < 0.025
        ? { bright: 0.35, color: "#2A1712" }
        : { bright: 0.75, color: "#561F17" };
    return { bright: 0.7, color: "#6A2A20" };
  }
  return null;
}

function renderShinyLoafersFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#C46A4E",
    "#5A2A20",
    "#200C08",
    shinyLoafersCardIcon,
  );
}

function renderWitchHatFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#8E6FB0",
    "#5A3D7A",
    "#2E1F40",
    witchHatCardIcon,
  );
}

function fangsCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  for (const cx of [-0.1, 0.1]) {
    // A downward-pointing triangle per fang.
    const t = (iy + 0.12) / 0.3; // 0 at the gum, 1 at the point
    if (t >= 0 && t <= 1 && Math.abs(ix - cx) < 0.07 * (1 - t))
      return { bright: 0.95, color: "#FFFFFF" };
  }
  if (iy > -0.18 && iy < -0.11 && Math.abs(ix) < 0.22)
    return { bright: 0.7, color: "#C0392B" };
  return null;
}

function renderFangsFrame(yAngle: number): string[] {
  return renderIconCard(yAngle, "#E05050", "#8a3a3a", "#4a2020", fangsCardIcon);
}

/** The Sailor's Starter Pack: a white walrus moustache, drooping at the
 * tips, and below it a briar pipe, its ember lit and smoke curling up. */
function sailorsStarterPackCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // Smoke, rising from the bowl in three swelling puffs.
  for (const [cx, cy, r] of [
    [-0.31, -0.02, 0.03],
    [-0.335, -0.11, 0.04],
    [-0.31, -0.21, 0.045],
  ] as const) {
    const d = Math.hypot(ix - cx, iy - cy);
    if (d < r)
      return d < r * 0.55 && iy < cy
        ? { bright: 0.95, color: "#F2EFEA" }
        : { bright: 0.75, color: "#C9C5BF" };
  }
  // The moustache: thickest either side of its parting, drooping to tips.
  const mx = ix - 0.05;
  const a = Math.abs(mx) / 0.27;
  if (a <= 1) {
    const cy = -0.09 + 0.13 * a ** 2.4;
    const th =
      0.05 + 0.025 * Math.sin(Math.PI * Math.min(a / 0.9, 1)) - 0.035 * a ** 4;
    const parting = Math.abs(mx) < 0.014 && iy < cy - th * 0.2;
    if (Math.abs(iy - cy) < th && !parting)
      return iy > cy + th * 0.45
        ? { bright: 0.8, color: "#DAD5CC" }
        : { bright: 1, color: "#F7F5F0" };
  }
  // The pipe: its ember, the bowl's rim, the bowl, a gold band, the stem.
  if (ix > -0.35 && ix < -0.25) {
    if (iy > 0.04 && iy < 0.065 && Math.abs(ix + 0.3) < 0.04)
      return { bright: 1, color: "#FF7A2C" };
    if (iy >= 0.065 && iy < 0.085) return { bright: 0.7, color: "#5A3520" };
    const bottom = 0.2 - 0.03 * ((ix + 0.3) / 0.05) ** 2;
    if (iy >= 0.085 && iy < bottom) return { bright: 0.85, color: "#8A552C" };
  }
  // The stem, from the bowl's side up to the mouth.
  const t = (ix + 0.25) / 0.17;
  if (t >= 0 && t <= 1) {
    const sy = 0.15 - t * 0.1;
    if (Math.abs(iy - sy) < 0.018)
      return t < 0.12
        ? { bright: 0.95, color: "#C9A24A" }
        : { bright: 0.55, color: "#2A2422" };
  }
  return null;
}

function renderSailorsStarterPackFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#F2EFEA",
    "#3E5A78",
    "#14243A",
    sailorsStarterPackCardIcon,
  );
}

function ghostCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const inHead = ix * ix + (iy + 0.08) ** 2 < 0.17 ** 2;
  const inBody = Math.abs(ix) < 0.17 && iy > -0.08 && iy < 0.2;
  // Wavy hem: scallops cut into the bottom edge.
  const hem = iy > 0.2 - (0.04 * (1 + Math.cos(ix * 38))) / 2;
  if (!(inHead || inBody) || (inBody && !inHead && hem)) return null;
  const eye = (cx: number) => (ix - cx) ** 2 + (iy + 0.1) ** 2 < 0.035 ** 2;
  if (eye(-0.06) || eye(0.06)) return { bright: 0.4, color: "#1A1A2E" };
  return { bright: 0.95, color: "#F2F2FA" };
}

function renderGhostFrame(yAngle: number): string[] {
  return renderIconCard(yAngle, "#D8D8E6", "#8a8a9a", "#3a3a4a", ghostCardIcon);
}

/** Sleptwell's card: a white cat's face, orange ears and cap. */
function sleptwellCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const head = (ix / 0.2) ** 2 + ((iy - 0.03) / 0.17) ** 2 < 1;
  // Ears: triangles up from the head's top corners.
  const ear = (side: number) => {
    const x = ix * side - 0.11;
    const y = iy + 0.12;
    return y < 0 && y > -0.13 && Math.abs(x) < (y + 0.13) * 0.55;
  };
  const inEar = ear(1) || ear(-1);
  if (!head && !inEar) return null;
  const eye = (cx: number) => (ix - cx) ** 2 + (iy - 0.02) ** 2 < 0.03 ** 2;
  if (head && (eye(-0.075) || eye(0.075)))
    return { bright: 0.35, color: "#2A1E1A" };
  if (head && Math.abs(ix) < 0.025 && Math.abs(iy - 0.09) < 0.015)
    return { bright: 0.7, color: "#E89A9A" };
  // Orange ears and a cap over the brow, a white muzzle below.
  if (inEar || (iy < -0.04 && Math.abs(ix) > 0.03))
    return { bright: 0.85, color: "#F0913A" };
  return { bright: 0.95, color: "#FFF8F0" };
}

function renderSleptwellFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#F0913A",
    "#B0601E",
    "#4A2A12",
    sleptwellCardIcon,
  );
}

/** Megabyte's card: a robot dog's head, black visor with cyan LED eyes. */
function megabyteCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const head = Math.abs(ix) < 0.15 && Math.abs(iy) < 0.12;
  const muzzle = Math.abs(ix) < 0.07 && iy >= 0.12 && iy < 0.19;
  // Flat gunmetal ear panels hanging out to the sides.
  const ear =
    Math.abs(ix) >= 0.15 && Math.abs(ix) < 0.22 && Math.abs(iy + 0.02) < 0.06;
  const antenna = Math.abs(ix) < 0.012 && iy < -0.12 && iy > -0.2;
  if (ix * ix + (iy + 0.22) ** 2 < 0.025 ** 2)
    return { bright: 0.9, color: "#FF3B3B" };
  if (antenna || ear) return { bright: 0.5, color: "#3A3D44" };
  if (!head && !muzzle) return null;
  if (head && Math.abs(iy + 0.02) < 0.04) {
    const eyeX = Math.abs(Math.abs(ix) - 0.07);
    if (eyeX ** 2 + (iy + 0.02) ** 2 < 0.025 ** 2)
      return { bright: 1, color: "#3CF0FF" };
    return { bright: 0.3, color: "#0B0D12" };
  }
  if (muzzle && Math.abs(ix) < 0.025 && iy < 0.15)
    return { bright: 0.3, color: "#0B0D12" };
  return { bright: 0.9, color: "#CFC3A6" };
}

function renderMegabyteFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#CFC3A6",
    "#8F8268",
    "#3A3D44",
    megabyteCardIcon,
  );
}

function bloodMoonCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const bat = Math.abs(iy + 0.2) < 0.025 && Math.abs(ix + 0.14) < 0.07;
  if (bat) return { bright: 0.5, color: "#2A0E08" };
  const d = Math.sqrt((ix - 0.04) ** 2 + (iy - 0.03) ** 2);
  if (d < 0.23)
    return {
      bright: d < 0.15 ? 0.9 : 0.65,
      color: d < 0.15 ? "#E8552B" : "#9C2F14",
    };
  return null;
}

function renderBloodMoonFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#E8552B",
    "#9C2F14",
    "#3A1008",
    bloodMoonCardIcon,
  );
}

function trickOrTreatCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // A wrapped sweet: a round middle with twisted ends either side.
  if ((ix / 0.13) ** 2 + (iy / 0.09) ** 2 < 1) {
    return {
      bright: 0.9,
      color: Math.floor((ix + 0.13) / 0.05) % 2 === 0 ? "#F27B13" : "#FFFFFF",
    };
  }
  const ax = Math.abs(ix);
  if (ax > 0.12 && ax < 0.25 && Math.abs(iy) < (ax - 0.12) * 0.8 + 0.02)
    return { bright: 0.8, color: "#8E6FB0" };
  return null;
}

function renderTrickOrTreatFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#F27B13",
    "#C4570A",
    "#5A2A05",
    trickOrTreatCardIcon,
  );
}

function starCandyCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  // A five-point star sweet, pink with turquoise swirls, twisted into a
  // wrapper at either side.
  const r = Math.hypot(ix, iy);
  const a = Math.atan2(iy, ix) + Math.PI / 2;
  // Star outline: radius swings between the inner and outer points.
  const k = Math.abs(((((a / ((2 * Math.PI) / 5)) % 1) + 1) % 1) - 0.5) * 2;
  const edge = 0.085 + 0.085 * k ** 1.6;
  if (r < edge) {
    // Swirl: bands that wind outward from the middle.
    const swirl = Math.sin(r * 55 - a * 2) > 0.25;
    if (r < 0.025) return { bright: 1, color: "#FFFFFF" };
    return swirl
      ? { bright: 0.9, color: "#3FE0D0" }
      : { bright: 0.95, color: "#FF7EC8" };
  }
  // The wrapper's twisted ends, poking out left and right.
  const ax = Math.abs(ix);
  if (ax > 0.15 && ax < 0.27 && Math.abs(iy) < (ax - 0.15) * 0.9 + 0.015)
    return {
      bright: 0.75,
      color: Math.floor(ax * 60) % 2 === 0 ? "#B57BFF" : "#7D4FC0",
    };
  return null;
}

function renderStarCandyFrame(yAngle: number): string[] {
  return renderIconCard(
    yAngle,
    "#FF7EC8",
    "#8E4FA8",
    "#2A1036",
    starCandyCardIcon,
  );
}

function generateFrames(
  renderFn: (angle: number) => string[],
  count = 36,
): string[][] {
  // The card faces us for the yAngle arc (PI/2, 3*PI/2) — a symmetric 180°
  // window regardless of the cosmetic Z tilt. PI/2 itself is edge-on (zero
  // width, nothing to render), so start one frame step past it: the earliest
  // angle that's actually visible, keeping nearly the whole front-facing arc
  // ahead of frame 0.
  const step = (Math.PI * 2) / count;
  const start = Math.PI / 2 + step;
  return Array.from({ length: count }, (_, i) => renderFn(start + i * step));
}

/** An item's frames, rendered the first time they're asked for: rendering
 * every card's up front cost a fifth of a second of every app start (and
 * every import of this module), for items most sessions never show. */
function lazyFrames(renderFn: (angle: number) => string[]): () => string[][] {
  let frames: string[][] | undefined;
  return () => {
    frames ??= generateFrames(renderFn);
    return frames;
  };
}

const firstEditionFrames = lazyFrames(renderCardFrame);
const cdFrames = lazyFrames(renderCdFrame);
const powerDiceFrames = lazyFrames((a) =>
  renderPowerDiceFrame(a, POWER_DICE_1_STYLE),
);
const powerDice2Frames = lazyFrames((a) =>
  renderPowerDiceFrame(a, POWER_DICE_2_STYLE),
);
const powerDice3Frames = lazyFrames((a) =>
  renderPowerDiceFrame(a, POWER_DICE_3_STYLE),
);
const safetyPickFrames = lazyFrames(renderSafetyPickFrame);
const headphonesFrames = lazyFrames(renderHeadphonesFrame);
const rainbowHeadbandFrames = lazyFrames(renderRainbowHeadbandFrame);
const goldChainFrames = lazyFrames(renderGoldChainFrame);
const pearlNecklaceFrames = lazyFrames(renderPearlNecklaceFrame);
const bowtieFrames = lazyFrames(renderBowtieFrame);
const boomboxFrames = lazyFrames(renderBoomboxFrame);
const goodEyeSniperFrames = lazyFrames(renderGoodEyeSniperFrame);
const prismFrames = lazyFrames(renderPrismFrame);
const poseidonsGiftFrames = lazyFrames(renderPoseidonsGiftFrame);
const purpleDaneFrames = lazyFrames(renderPurpleDaneFrame);
const thanksForAllTheFishFrames = lazyFrames(renderThanksForAllTheFishFrame);
const spiritOrbFrames = lazyFrames(renderSpiritOrbFrame);
const luteFrames = lazyFrames(renderLuteFrame);
const discsFrames = lazyFrames(renderDiscsFrame);
const troubadourMantleFrames = lazyFrames(renderTroubadourMantleFrame);
const grooveCapeFrames = lazyFrames(renderGrooveCapeFrame);
const drumhideCloakFrames = lazyFrames(renderDrumhideCloakFrame);
const tailwindCloakFrames = lazyFrames(renderTailwindCloakFrame);
const stickFrames = lazyFrames(renderStickFrame);
const cymbalFrames = lazyFrames(renderCymbalFrame);
const wildwoodLuteFrames = lazyFrames(renderWildwoodLuteFrame);
const stormcutDiscsFrames = lazyFrames(renderStormcutDiscsFrame);
const thunderhideSticksFrames = lazyFrames(renderThunderhideSticksFrame);
const stormCymbalFrames = lazyFrames(renderStormCymbalFrame);
const tonewoodFrames = lazyFrames((a) =>
  renderBitFrame(a, "common", tonewoodCardIcon),
);
const skyStringFrames = lazyFrames((a) =>
  renderBitFrame(a, "uncommon", skyStringCardIcon),
);
const stormHideFrames = lazyFrames((a) =>
  renderBitFrame(a, "rare", stormHideCardIcon),
);
const resoniteFrames = lazyFrames((a) =>
  renderBitFrame(a, "legendary", resoniteCardIcon),
);
const witchHatFrames = lazyFrames(renderWitchHatFrame);
const sixpenceFrames = lazyFrames(renderSixpenceFrame);
const plutusCrownFrames = lazyFrames(renderPlutusCrownFrame);
const fabianCapFrames = lazyFrames(renderFabianCapFrame);
const fedoraFrames = lazyFrames(renderFedoraFrame);
const evasivePairFrames = lazyFrames(renderEvasivePairFrame);
const eivindWingsFrames = lazyFrames(renderEivindWingsFrame);
const eivindHaloFrames = lazyFrames(renderEivindHaloFrame);
const troubadourPlumeFrames = lazyFrames(renderPlumedBeretFrame);
const troubadourRuffFrames = lazyFrames(renderRuffFrame);
const troubadourSlippersFrames = lazyFrames(renderTroubadourSlippersFrame);
const grooveCapFrames = lazyFrames(renderGrooveCapFrame);
const spindleChainFrames = lazyFrames(renderSpindleChainFrame);
const grooveKicksFrames = lazyFrames(renderGrooveKicksFrame);
const drumhideHelmFrames = lazyFrames(renderDrumhideHelmFrame);
const drumhideGorgetFrames = lazyFrames(renderGorgetFrame);
const drumhideBootsFrames = lazyFrames(renderDrumhideBootsFrame);
const ffSneakersFrames = lazyFrames(renderFfSneakersFrame);
const ffCloakFrames = lazyFrames(renderFfCloakFrame);
const ffPearlsFrames = lazyFrames(renderFfPearlsFrame);
const ffShadesFrames = lazyFrames(renderFfShadesFrame);
const ffPinkFrames = lazyFrames(renderFfPinkFrame);
const fyllingsNecktieFrames = lazyFrames(renderFyllingsNecktieFrame);
const fyllingsLoafersFrames = lazyFrames(renderFyllingsLoafersFrame);
const fyllingsCapeFrames = lazyFrames(renderFyllingsCapeFrame);
const fyllingsMonocleFrames = lazyFrames(renderFyllingsMonocleFrame);
const fyllingsBlackFrames = lazyFrames(renderFyllingsBlackFrame);
const fishermanBeanieFrames = lazyFrames(renderFishermanBeanieFrame);
const hipsterMoustacheFrames = lazyFrames(renderHipsterMoustacheFrame);
const dollarChainFrames = lazyFrames(renderDollarChainFrame);
const camoCloakFrames = lazyFrames(renderCamoCloakFrame);
const shinyLoafersFrames = lazyFrames(renderShinyLoafersFrame);
const latteFrames = lazyFrames(renderLatteFrame);
const fangsFrames = lazyFrames(renderFangsFrame);
const sailorsStarterPackFrames = lazyFrames(renderSailorsStarterPackFrame);
const pumpkinSpiceFrames = lazyFrames(renderPumpkinSpiceFrame);
const ghostFrames = lazyFrames(renderGhostFrame);
const sleptwellFrames = lazyFrames(renderSleptwellFrame);
const megabyteFrames = lazyFrames(renderMegabyteFrame);
const bloodMoonFrames = lazyFrames(renderBloodMoonFrame);
const trickOrTreatFrames = lazyFrames(renderTrickOrTreatFrame);
const starCandyFrames = lazyFrames(renderStarCandyFrame);

// --- Bigger Bag: a drawstring sack, ray-marched rather than built from quads ---
//
// Every other item here is a flat card or a convex solid of flat faces. A sack
// is neither, so it is a signed-distance shape sphere-traced per character
// cell instead: a squat ellipsoid body smoothly joined to a cinched neck that
// flares into a gathered mouth. Cheap at this resolution (SW x SH cells), and
// it needs no depth buffer — the ray stops at the first thing it hits.

/** How much bigger than its modelled size the bag is traced, so it fills more
 * of the SW x SH grid: the preview crops and rescales to a box anyway, so this
 * buys resolution (more cells on the bag) rather than on-screen size. */
const BAG_SCALE = 1.4;
/** The bag leans a little (about its own axis, fixed in view space) so it reads
 * as an object sitting there rather than a diagram of one. Cards get the same
 * treatment via TILT. */
const BAG_TILT = 9 * (Math.PI / 180);
const BAG_BODY_COLOR = "#c49a5a";
const BAG_ROPE_COLOR = "#7a4a24";
const BAG_PATCH_COLOR = "#f2d16b";

function bagSmoothMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Signed distance to the bag in its own space (y grows downward, like the
 * screen, so the mouth is at negative y). Not an exact distance — the neck is
 * scaled down to stay conservative — but the marcher only needs it never to
 * overshoot. */
function bagSdf(x: number, y: number, z: number): number {
  const rx = 0.68;
  const ry = 0.56;
  const rz = 0.6;
  const px = x / rx;
  const py = (y - 0.22) / ry;
  const pz = z / rz;
  const k0 = Math.hypot(px, py, pz);
  const k1 = Math.hypot(px / rx, py / ry, pz / rz);
  const body = k1 > 1e-6 ? (k0 * (k0 - 1)) / k1 : -rx;

  // Neck: a radius that pinches from the flared mouth (y = -0.92) down to the
  // drawstring at y = -0.55, then holds.
  const mouthY = -0.92;
  const cinchY = -0.55;
  const t = Math.min(1, Math.max(0, (y - mouthY) / (cinchY - mouthY)));
  const radius = 0.17 + 0.29 * (1 - t) * (1 - t);
  const neck = Math.max((Math.hypot(x, z) - radius) * 0.8, mouthY - y, y - 0.1);
  return bagSmoothMin(body, neck, 0.24);
}

function bagNormal(x: number, y: number, z: number): V3 {
  const e = 0.01;
  return normV([
    bagSdf(x + e, y, z) - bagSdf(x - e, y, z),
    bagSdf(x, y + e, z) - bagSdf(x, y - e, z),
    bagSdf(x, y, z + e) - bagSdf(x, y, z - e),
  ]);
}

/** What colour the bag is at a point on its surface: rope round the cinch, a
 * gold "H" (for herzies) on the side facing the camera at rest, sacking
 * elsewhere. */
function bagColor(x: number, y: number, z: number): string {
  if (y > -0.64 && y < -0.5) return BAG_ROPE_COLOR;
  const dy = y - 0.22;
  // Two uprights and a crossbar between them.
  const inH =
    (Math.abs(x) > 0.15 && Math.abs(x) < 0.28 && Math.abs(dy) < 0.34) ||
    (Math.abs(x) <= 0.15 && Math.abs(dy) < 0.07);
  if (z < -0.15 && inH) return BAG_PATCH_COLOR;
  return BAG_BODY_COLOR;
}

function renderBiggerBagFrame(yAngle: number): string[] {
  const kx = CAM * SW * 0.22 * CHAR_ASPECT;
  const ky = CAM * SH * 0.28;
  const rows: string[] = [];
  for (let sy = 0; sy < SH; sy++) {
    let row = "";
    for (let sx = 0; sx < SW; sx++) {
      // The camera sits at z = -CAM looking down +z (see project); un-spin
      // the ray into the bag's own space rather than spinning the bag.
      const dir = normV([
        (sx + 0.5 - SW / 2) / kx,
        (sy + 0.5 - SH / 2) / ky,
        1,
      ]);
      // View -> bag: undo the lean, then the spin (the bag spins about its own
      // axis, then leans).
      const o = rotY(rotZ([0, 0, -CAM], -BAG_TILT), -yAngle);
      const d = rotY(rotZ(dir, -BAG_TILT), -yAngle);
      let t = CAM - 2.4;
      let hit = false;
      for (let i = 0; i < 48 && t < CAM + 2.4; i++) {
        const dist =
          bagSdf(
            (o[0] + d[0] * t) / BAG_SCALE,
            (o[1] + d[1] * t) / BAG_SCALE,
            (o[2] + d[2] * t) / BAG_SCALE,
          ) * BAG_SCALE;
        if (dist < 0.004) {
          hit = true;
          break;
        }
        t += dist;
      }
      if (!hit) {
        row += " ";
        continue;
      }
      const x = (o[0] + d[0] * t) / BAG_SCALE;
      const y = (o[1] + d[1] * t) / BAG_SCALE;
      const z = (o[2] + d[2] * t) / BAG_SCALE;
      const n = rotZ(rotY(bagNormal(x, y, z), yAngle), BAG_TILT);
      const diffuse = Math.max(0, dot3(n, LIGHT));
      const bright = 0.3 + 0.7 * diffuse;
      const idx = Math.min(
        Math.floor(bright * (RAMP_ITEM.length - 1)),
        RAMP_ITEM.length - 1,
      );
      const ch = RAMP_ITEM[idx];
      row += ch === " " ? " " : col(bagColor(x, y, z), ch);
    }
    rows.push(row);
  }
  return rows;
}

const biggerBagFrames = lazyFrames(renderBiggerBagFrame);

/** The Bigger Bag as a store listing. Deliberately not an `ItemDef`: it is
 * never owned, placed or worn, so it has no rarity or slot — buying it just
 * raises `bankCapacity`. It does have `frames`, so `ItemPreview` can spin it.
 * The Stripe product carries only the price; its `metadata.perk_id` is this id
 * (see /api/store/premium). */
export const BANK_EXPANSION = {
  id: "bank-expansion",
  name: "Bigger Bag",
  description: `Adds ${BANK_EXPANSION_SLOTS} fresh slots to your inventory`,
  get frames() {
    return biggerBagFrames();
  },
};

// --- Clouds card ---
function cloudCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const puffs: [number, number, number][] = [
    [-0.14, 0.02, 0.13],
    [0.05, -0.06, 0.17],
    [0.22, 0.04, 0.12],
  ];
  for (const [cx, cy, r] of puffs) {
    const d = Math.sqrt((ix - cx) ** 2 + (iy - cy) ** 2);
    if (d < r) return { bright: d < r * 0.6 ? 0.85 : 0.6, color: "#c7d3de" };
  }
  if (ix > -0.22 && ix < 0.3 && iy > 0.08 && iy < 0.16)
    return { bright: 0.6, color: "#c7d3de" };
  return null;
}

function renderCloudsFrame(yAngle: number): string[] {
  return renderIconCard(yAngle, "#8899aa", "#5f707d", "#3d4a56", cloudCardIcon);
}

const cloudsFrames = lazyFrames(renderCloudsFrame);

// --- Stars card ---
function starCardIcon(u: number, v: number): TexSample | null {
  const [ix, iy] = iconUV(u, v);
  const dist = Math.sqrt(ix * ix + iy * iy);
  const outerR = 0.26,
    innerR = 0.1;
  const angle = Math.atan2(iy, ix) + Math.PI / 2;
  const seg = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const spike = seg / ((Math.PI * 2) / 5);
  const frac = spike - Math.floor(spike);
  const edgeR = innerR + (outerR - innerR) * (1 - Math.abs(frac - 0.5) * 2);
  if (dist < edgeR * 0.55) return { bright: 0.95, color: "#eaf2fb" };
  if (dist < edgeR) return { bright: 0.7, color: "#ccddee" };
  const sparkles: V2[] = [
    [-0.32, -0.3],
    [0.3, -0.28],
    [-0.28, 0.32],
  ];
  for (const [sx, sy] of sparkles) {
    const d = Math.sqrt((ix - sx) ** 2 + (iy - sy) ** 2);
    if (d < 0.03) return { bright: 0.8, color: "#8899aa" };
  }
  return null;
}

function renderStarsFrame(yAngle: number): string[] {
  return renderIconCard(yAngle, "#ccddee", "#5a6ea0", "#3a4868", starCardIcon);
}

const starsFrames = lazyFrames(renderStarsFrame);

export const ITEMS: ItemDef[] = [
  {
    id: "first-edition",
    name: "First Edition Card",
    description: "A token of appreciation for early adopters.",
    rarity: "rare",
    get frames() {
      return firstEditionFrames();
    },
    // Not stackable: it is statted (+10 luck), so its copies can differ in
    // upgrade level, and a stackable item must never carry per-unit state —
    // that is what lets the bank treat a stack as one interchangeable tile.
    equipable: true,
    equipSlot: "modifier",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "cd",
    name: "Nostalgic Token",
    description:
      "An image of a CD on a dull card. Weird. Probably not worth much.",
    rarity: "common",
    get frames() {
      return cdFrames();
    },
    stackable: true,
    sellPrice: 10,
  },
  {
    id: "power-dice-1",
    name: "Power Dice 1",
    description: "Upgrade cards +1 to +3.",
    rarity: "rare",
    get frames() {
      return powerDiceFrames();
    },
    dice: true,
    stackable: true,
    sellPrice: 200,
    // Not equipable — clicking it opens the upgrade-target picker instead
    // of placing it (see InventoryView's handleGridClick). A normal world
    // drop, same pool as any other card.
  },
  {
    id: "power-dice-2",
    name: "Power Dice 2",
    description: "Upgrade cards +4 to +6.",
    rarity: "legendary",
    get frames() {
      return powerDice2Frames();
    },
    dice: true,
    stackable: true,
    sellPrice: 600,
  },
  {
    id: "power-dice-3",
    name: "Power Dice 3",
    description: "Upgrade cards +7 to +10.",
    rarity: "mythic",
    get frames() {
      return powerDice3Frames();
    },
    dice: true,
    stackable: true,
    sellPrice: 1500,
  },
  {
    id: SAFETY_PICK_ID,
    name: "Safety Pick",
    description:
      "Hold it while you roll. If the upgrade fails, your card survives. The pick doesn't.",
    rarity: "legendary",
    get frames() {
      return safetyPickFrames();
    },
    protection: true,
    stackable: true,
    sellPrice: 400,
    // Never clicked on its own — the dice upgrade window offers it on risky
    // rolls (see DiceUpgradeOverlay).
  },
  {
    id: "headphones",
    name: "Intimite Music Device",
    description: "Summons a pair of headphones on your herzie's head.",
    rarity: "uncommon",
    get frames() {
      return headphonesFrames();
    },
    equipable: true,
    equipSlot: "head",
    sellPrice: 100,
    stats: { sonicPower: 5 },
  },
  {
    // Boboku's own flat cap; he keeps a spare on his stall (BOBOKU_STOCK).
    id: "sixpence",
    name: "Vagrant Cap",
    description:
      "Boboku's spare tweed flat cap. A little worn, a lot of character.",
    rarity: "uncommon",
    get frames() {
      return sixpenceFrames();
    },
    equipable: true,
    equipSlot: "head",
    sellPrice: 100,
    stats: { luck: 5 },
  },
  {
    id: "plutus-crown",
    name: "Plutus' Crown",
    description: "Not sure how real these diamonds are.",
    rarity: "uncommon",
    get frames() {
      return plutusCrownFrames();
    },
    equipable: true,
    equipSlot: "head",
    sellPrice: 100,
    stats: { luck: 5 },
  },
  {
    id: "rainbow-headband",
    name: "Permanent Rainbow Dreams",
    description: "Rainbows forever on your mind. And head.",
    rarity: "uncommon",
    get frames() {
      return rainbowHeadbandFrames();
    },
    equipable: true,
    equipSlot: "head",
    sellPrice: 100,
  },
  {
    id: "gold-chain",
    name: "Ludvig's Lariat",
    description:
      "He's been dreaming of this gold ornament since he first entered the world of Herzies.",
    rarity: "rare",
    get frames() {
      return goldChainFrames();
    },
    equipable: true,
    equipSlot: "body",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "pearl-necklace",
    name: "Hardened Tears of Joy",
    description: "Aphrodite's most commercially successful product yet.",
    rarity: "uncommon",
    get frames() {
      return pearlNecklaceFrames();
    },
    equipable: true,
    equipSlot: "body",
    minStage: 3,
    sellPrice: 100,
    stats: { luck: 5 },
  },
  {
    id: "bowtie",
    name: "ur mom's favourite",
    description:
      "Good compensation for bad cooking and nonexistent social skills.",
    rarity: "uncommon",
    get frames() {
      return bowtieFrames();
    },
    equipable: true,
    equipSlot: "body",
    minStage: 3,
    sellPrice: 100,
    stats: { luck: 5 },
  },
  {
    id: "boombox",
    name: "Box of Boom",
    description: "Grants your herzie real street cred.",
    rarity: "rare",
    get frames() {
      return boomboxFrames();
    },
    equipable: true,
    equipSlot: "ground",
    sellPrice: 250,
    stats: { sonicPower: 10 },
  },
  {
    id: "good-eye-sniper",
    name: "Good Eye, Sniper",
    description:
      "... and good ears! Counts the songs you've found for Orphiez and boosts XP the more you rack up.",
    rarity: "rare",
    get frames() {
      return goodEyeSniperFrames();
    },
    equipable: true,
    equipSlot: "modifier",
    sellPrice: 250,
    modifier: { label: "Exp boost", tooltip: "2% per song found for Orphiez" },
    // reward-only, matches boombox
  },
  {
    id: "clouds",
    name: "Overcast",
    description: "Paints calming clouds on your herzie's sky.",
    rarity: "rare",
    get frames() {
      return cloudsFrames();
    },
    equipable: true,
    equipSlot: "scenery",
    sellPrice: 250,
  },
  {
    id: "stars",
    name: "Starfield",
    description: "Sprinkles a twinkling starfield on your herzie's sky.",
    rarity: "rare",
    get frames() {
      return starsFrames();
    },
    equipable: true,
    equipSlot: "scenery",
    sellPrice: 250,
  },
  {
    id: "prism",
    name: "Prismatic Surrenderer",
    description: "Turns your herzie into a walking rainbow.",
    rarity: "uncommon",
    get frames() {
      return prismFrames();
    },
    equipable: true,
    equipSlot: "color",
    sellPrice: 100,
  },
  // --- Halloween: sold for Treats by Nandor the Treatless, never dropped
  // (see NON_DROPPABLE_ITEM_IDS). Only the Treat itself drops, inside
  // HALLOWEEN_DROP_WINDOW. ---
  {
    id: "witch-hat",
    name: "Hex Appeal",
    description:
      "A pointy hat with a floppy tip. Spin your herzie and watch it go.",
    rarity: "rare",
    get frames() {
      return witchHatFrames();
    },
    equipable: true,
    equipSlot: "head",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "fangs",
    name: "Fang Club",
    description: "Two little fangs. Your herzie vants to suck your playlist.",
    rarity: "uncommon",
    get frames() {
      return fangsFrames();
    },
    equipable: true,
    equipSlot: "face",
    sellPrice: 100,
    stats: { luck: 5 },
  },
  {
    id: "pumpkin-spice",
    name: "Pumpkin Spice",
    description: "Candle-lit orange down to a dark rind. Very seasonal.",
    rarity: "uncommon",
    get frames() {
      return pumpkinSpiceFrames();
    },
    equipable: true,
    equipSlot: "color",
    sellPrice: 100,
  },
  {
    id: "ghost",
    name: "Herman",
    description: "Swoops up items for you.",
    rarity: "legendary",
    get frames() {
      return ghostFrames();
    },
    equipable: true,
    equipSlot: "spirit",
    // Like the Greedy Spirit: sold for money only, as a limited-time Stripe
    // product whose metadata.item_id is "ghost" — its availability is the
    // product's, not a drop window. Kept out of the drop pool by
    // NON_DROPPABLE_ITEM_IDS, and out of George's stock.
    sellPrice: 500,
  },
  {
    id: "blood-moon",
    name: "Blood Moon",
    description: "Hangs a huge red moon in your herzie's sky. Bats included.",
    rarity: "rare",
    get frames() {
      return bloodMoonFrames();
    },
    equipable: true,
    equipSlot: "scenery",
    sellPrice: 250,
  },
  {
    id: "trick-or-treat",
    name: "Treat",
    description: "A sticky handful of sweets. Nandor will want these.",
    rarity: "common",
    get frames() {
      return trickOrTreatFrames();
    },
    stackable: true,
    sellPrice: 5,
    // Currency for Nandor the Treatless (a treat_trader visit), who sells the
    // rest of the Halloween set for them. Kept out of the weighted pool by
    // NON_DROPPABLE_ITEM_IDS: it lands from a roll of its own on every drop
    // tick instead (SEASONAL_BONUS_DROPS), so it never thins out other drops.
    dropWindow: HALLOWEEN_DROP_WINDOW,
  },
  {
    id: "poseidons-gift",
    name: "Poseidon's Gift",
    description:
      "Somehow ended up here. Use it only if you don't care about upsetting the gods.",
    rarity: "uncommon",
    get frames() {
      return poseidonsGiftFrames();
    },
    equipable: true,
    equipSlot: "color",
    sellPrice: 500,
  },
  {
    id: "purple-dane",
    name: "Purple Dane",
    description: "Denne her gør dig lilla.",
    rarity: "uncommon",
    get frames() {
      return purpleDaneFrames();
    },
    equipable: true,
    equipSlot: "color",
    sellPrice: 100,
  },
  {
    id: "thanks-for-all-the-fish",
    name: "Thanks for all the fish!",
    description: "Get ready to leave planet earth in style.",
    rarity: "uncommon",
    get frames() {
      return thanksForAllTheFishFrames();
    },
    equipable: true,
    equipSlot: "color",
    sellPrice: 100,
  },
  {
    id: "sleptwell",
    name: "sleptwell",
    // Placeholder: the user is writing the real description.
    description: "Fetches what you drop. Naps where you stop.",
    rarity: "legendary",
    get frames() {
      return sleptwellFrames();
    },
    equipable: true,
    equipSlot: "spirit",
    // A cat that walks after its herzie (gl/cat.ts) instead of floating.
    // Sold for money only, as a Stripe product whose metadata.item_id is
    // "sleptwell", and given as a song hunt reward (rewardItemId). Kept out
    // of the drop pool by NON_DROPPABLE_ITEM_IDS, and out of George's stock.
    sellPrice: 500,
  },
  {
    id: "megabyte",
    name: "Megabyte",
    description: "Good boy. Batteries not included.",
    rarity: "legendary",
    get frames() {
      return megabyteFrames();
    },
    equipable: true,
    equipSlot: "spirit",
    // A late-90s robot dog that walks after its herzie (gl/robodog.ts)
    // instead of floating. Sold for money only, as a Stripe product whose
    // metadata.item_id is "megabyte". Kept out of the drop pool by
    // NON_DROPPABLE_ITEM_IDS, and out of George's stock.
    sellPrice: 500,
  },
  {
    id: "spirit-orb",
    name: "Greedy Spirit",
    description: "Tired of picking up items? This little guy can help.",
    rarity: "legendary",
    get frames() {
      return spiritOrbFrames();
    },
    equipable: true,
    equipSlot: "spirit",
    // Sold for money only, as a Stripe product whose metadata.item_id is
    // "spirit-orb" (see /api/store/premium). It cannot be earned by playing —
    // see NON_DROPPABLE_ITEM_IDS — so keep it out of George's stock too, or
    // coins make it grindable after all.
    sellPrice: 500,
  },
  // Class equipment (classes.ts): Boboku sells it (00112). Only its class can
  // wear it; it sells for a little, like any common item (00109), trades like
  // anything else, and drops from listening, the Tower and a boss's loot like
  // any common item (now and then already upgraded: DROP_UPGRADE_ODDS).
  {
    id: "lute",
    name: "Lute",
    description: "Every Bard's first love. Slightly out of tune.",
    rarity: "common",
    sellPrice: 10,
    get frames() {
      return luteFrames();
    },
    equipable: true,
    equipSlot: "main_hand",
    minStage: 2,
    requiredClass: "bard",
    stats: { euphony: 12, sonicPower: 3 },
  },
  {
    id: "compact-discs",
    name: "Compact Discs",
    description: "One for each hand. Scratched, but they fly true.",
    rarity: "common",
    sellPrice: 10,
    get frames() {
      return discsFrames();
    },
    equipable: true,
    equipSlot: "main_hand",
    minStage: 2,
    requiredClass: "record_slinger",
    stats: { sonicPower: 8, critChance: 5, critDamage: 25 },
  },
  {
    id: "worn-stick",
    name: "Worn Stick",
    description: "Chipped from a thousand rimshots.",
    rarity: "common",
    sellPrice: 10,
    get frames() {
      return stickFrames();
    },
    equipable: true,
    equipSlot: "main_hand",
    minStage: 2,
    requiredClass: "percussionist",
    stats: { sonicPower: 4 },
  },
  {
    id: "old-cymbal",
    name: "Old Cymbal",
    description: "Dented, green at the edges, still rings.",
    rarity: "common",
    sellPrice: 10,
    get frames() {
      return cymbalFrames();
    },
    equipable: true,
    equipSlot: "off_hand",
    minStage: 2,
    requiredClass: "percussionist",
    stats: { def: 10 },
  },
  // The Wilds' loot (wilds-loot.ts). Bits: crafting materials that drop
  // only there (a cache, a herzie taken down, listening on the island),
  // spent on the Wilds instruments and on tuning; plain stackable cards.
  // Wilds instruments: each crafted from its class instrument (used up, its
  // upgrade level carried over) and bits (WILDS_RECIPES), about half as
  // strong again, and played exactly like it (classes.ts instrumentsOf).
  // None of them (bits or Wilds instruments) ever drop from the normal pools
  // (NON_DROPPABLE_ITEM_IDS), and no shop sells them.
  {
    id: "tonewood",
    name: "Tonewood",
    description:
      "Crafting bit from the Wilds. Crafts Wilds instruments and tunes instruments up to +3 at the Crafting Station.",
    rarity: "common",
    get frames() {
      return tonewoodFrames();
    },
    stackable: true,
    sellPrice: 3,
  },
  {
    id: "sky-string",
    name: "Sky String",
    description:
      "Crafting bit from the Wilds. Crafts Wilds instruments and tunes instruments from +2 to +5 at the Crafting Station.",
    rarity: "uncommon",
    get frames() {
      return skyStringFrames();
    },
    stackable: true,
    sellPrice: 8,
  },
  {
    id: "storm-hide",
    name: "Storm Hide",
    description:
      "Crafting bit from the Wilds. Crafts Wilds instruments and tunes instruments from +3 to +6 at the Crafting Station.",
    rarity: "rare",
    get frames() {
      return stormHideFrames();
    },
    stackable: true,
    sellPrice: 25,
  },
  {
    id: "resonite",
    name: "Resonite",
    description:
      "Crafting bit from the Wilds. Tunes instruments from +5 to +6 at the Crafting Station.",
    rarity: "legendary",
    get frames() {
      return resoniteFrames();
    },
    stackable: true,
    sellPrice: 80,
  },
  {
    id: "wildwood-lute",
    name: "Wildwood Lute",
    description:
      "Carved from Wilds tonewood and strung with sky. It's never out of tune.",
    rarity: "rare",
    sellPrice: 40,
    get frames() {
      return wildwoodLuteFrames();
    },
    equipable: true,
    equipSlot: "main_hand",
    minStage: 2,
    requiredClass: "bard",
    stats: { euphony: 18, sonicPower: 5 },
  },
  {
    id: "stormcut-discs",
    name: "Stormcut Discs",
    description: "Pressed in a thunderstorm. They spin with a crackle.",
    rarity: "rare",
    sellPrice: 40,
    get frames() {
      return stormcutDiscsFrames();
    },
    equipable: true,
    equipSlot: "main_hand",
    minStage: 2,
    requiredClass: "record_slinger",
    stats: { sonicPower: 12, critChance: 8, critDamage: 38 },
  },
  {
    id: "thunderhide-sticks",
    name: "Thunderhide Sticks",
    description: "Wrapped in storm hide. Every rimshot lands like thunder.",
    rarity: "rare",
    sellPrice: 40,
    get frames() {
      return thunderhideSticksFrames();
    },
    equipable: true,
    equipSlot: "main_hand",
    minStage: 2,
    requiredClass: "percussionist",
    stats: { sonicPower: 6, critChance: 3 },
  },
  {
    id: "storm-cymbal",
    name: "Storm Cymbal",
    description:
      "Hammered in the eye of a storm. Rings loud enough to turn a blow.",
    rarity: "rare",
    sellPrice: 40,
    get frames() {
      return stormCymbalFrames();
    },
    equipable: true,
    equipSlot: "off_hand",
    minStage: 2,
    requiredClass: "percussionist",
    stats: { def: 15 },
  },
  // Cloaks (the back slot): simulated cloth in the 3D view (cloak-physics.ts,
  // CLOAK_STYLES in creature-renderer.ts). Stage 3, where a herzie has a back
  // to hang one from. The three class cloaks are locked to their class
  // (requiredClass); they come only from a boss's reward pools
  // (BOSS_ONLY_ITEM_IDS).
  {
    id: "troubadour-mantle",
    name: "Troubadour's Mantle",
    description: "Velvet for the long road. Billows on the high notes.",
    rarity: "legendary",
    get frames() {
      return troubadourMantleFrames();
    },
    equipable: true,
    equipSlot: "back",
    minStage: 3,
    requiredClass: "bard",
    sellPrice: 500,
    stats: { euphony: 18, stamina: 6 },
  },
  {
    id: "groove-cape",
    name: "Groove Cape",
    description: "Pressed from a master copy. Every fold a B-side.",
    rarity: "legendary",
    get frames() {
      return grooveCapeFrames();
    },
    equipable: true,
    equipSlot: "back",
    minStage: 3,
    requiredClass: "record_slinger",
    sellPrice: 500,
    stats: { sonicPower: 8, critChance: 6, critDamage: 20 },
  },
  {
    id: "drumhide-cloak",
    name: "Drumhide Cloak",
    description: "Cut from a kick drum that never gave in.",
    rarity: "legendary",
    get frames() {
      return drumhideCloakFrames();
    },
    equipable: true,
    equipSlot: "back",
    minStage: 3,
    requiredClass: "percussionist",
    sellPrice: 500,
    stats: { def: 15, stamina: 10 },
  },
  {
    id: "tailwind-cloak",
    name: "Tailwind Cloak",
    description: "Silk that would rather be somewhere else. Takes you with it.",
    rarity: "legendary",
    get frames() {
      return tailwindCloakFrames();
    },
    equipable: true,
    equipSlot: "back",
    minStage: 3,
    // Sold for money only, as a Stripe product whose metadata.item_id is
    // "tailwind-cloak" (see /api/store/premium), like Herman: never dropped
    // (NON_DROPPABLE_ITEM_IDS), never in George's stock, and never risked on a
    // die (noUpgrade).
    sellPrice: 500,
    noUpgrade: true,
    stats: { moveSpeed: 8 },
  },
  {
    id: "star-candy",
    name: "Star Candy",
    description:
      "Pink, turquoise, and faintly humming. Eat one to heal 100 HP.",
    rarity: "common",
    get frames() {
      return starCandyFrames();
    },
    stackable: true,
    sellPrice: 5,
    // Sold by Medea (MEDEA_STOCK) and never dropped (NON_DROPPABLE_ITEM_IDS).
    consumable: { heal: 100 },
  },
  // Appended rather than filed beside the other hats: a card's number is its
  // place in this list (ItemCard), so inserting mid-list renumbers others.
  {
    // Fabulous Fabian (FF) is an in-game clothing brand; this was its first
    // piece, and keeps its original id.
    id: "fabulous-fabian",
    name: "FF Hat",
    description:
      "Fabulous Fabian's first hat. Increases your chances of getting into a cool club.",
    rarity: "rare",
    get frames() {
      return fabianCapFrames();
    },
    equipable: true,
    equipSlot: "head",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "fyllings-fedora",
    name: "Fylling's Fedora",
    description: "Decreases your chances of getting into a cool club.",
    rarity: "rare",
    get frames() {
      return fedoraFrames();
    },
    equipable: true,
    equipSlot: "head",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  // The rest of Fylling's range, to go with the fedora. Drop-only.
  {
    id: "fyllings-necktie",
    name: "Fylling's Necktie",
    description: "Slightly too tight. Fylling says that is the point.",
    rarity: "rare",
    get frames() {
      return fyllingsNecktieFrames();
    },
    equipable: true,
    equipSlot: "body",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "fyllings-loafers",
    name: "Fylling's Loafers",
    description: "Polished enough to see your own disappointment in.",
    rarity: "rare",
    get frames() {
      return fyllingsLoafersFrames();
    },
    equipable: true,
    equipSlot: "feet",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "fyllings-cape",
    name: "Fylling's Cape",
    description: "For entering rooms a few seconds after everyone else.",
    rarity: "rare",
    get frames() {
      return fyllingsCapeFrames();
    },
    equipable: true,
    equipSlot: "back",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "fyllings-monocle",
    name: "Fylling's Monocle",
    description: "Lets you look down on things with just the one eye.",
    rarity: "rare",
    get frames() {
      return fyllingsMonocleFrames();
    },
    equipable: true,
    equipSlot: "face",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "fyllings-black",
    name: "Fylling's Black",
    description: "Classy.",
    rarity: "rare",
    get frames() {
      return fyllingsBlackFrames();
    },
    equipable: true,
    equipSlot: "color",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "eivinds-evasive-pair",
    name: "Eivind's Evasive Pair",
    description:
      "A pair of incredibly evasive shoes. Careful, or you'll end up in a different dimension",
    rarity: "mythic",
    get frames() {
      return evasivePairFrames();
    },
    equipable: true,
    equipSlot: "feet",
    minStage: 3,
    sellPrice: 1500,
    stats: { moveSpeed: 20 },
  },
  // Eivind's wings, to go with the shoes: Eivind's set (ITEM_SETS). Mythic,
  // drop-only.
  {
    id: "eivinds-wings",
    name: "Eivind's Wings",
    description: "Fly, baby. Fly!",
    rarity: "mythic",
    get frames() {
      return eivindWingsFrames();
    },
    equipable: true,
    equipSlot: "back",
    minStage: 3,
    sellPrice: 1500,
    // With the Evasive Pair, +25%: +45% with both at +10.
    stats: { moveSpeed: 5, luck: 15 },
  },
  // Eivind's halo, the last of his set: it isn't worn, it hovers over the
  // head, alive, and now and then tries to fly off (gl/halo.ts). Mythic,
  // drop-only.
  {
    id: "eivinds-halo",
    name: "Eivind's Halo",
    description: "It isn't attached to you. It just can't get away",
    rarity: "mythic",
    get frames() {
      return eivindHaloFrames();
    },
    equipable: true,
    equipSlot: "head",
    minStage: 2,
    sellPrice: 1500,
    stats: { luck: 20 },
  },
  // More from Fabulous Fabian (FF), the in-game clothing brand behind the FF
  // Hat. Drop-only, like the hat: the listening pool and a boss's random loot.
  {
    id: "ff-sneakers-black",
    name: "FF Sneakers",
    description: "Fabulous Fabian's first sneakers",
    rarity: "rare",
    get frames() {
      return ffSneakersFrames();
    },
    equipable: true,
    equipSlot: "feet",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "ff-cloak-black",
    name: "FF Cloak",
    description: "Fabulous Fabian's first cloak",
    rarity: "rare",
    get frames() {
      return ffCloakFrames();
    },
    equipable: true,
    equipSlot: "back",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "ff-pearls-marble",
    name: "FF Pearls",
    description: "Fabulous Fabian's first marbled pearls",
    rarity: "rare",
    get frames() {
      return ffPearlsFrames();
    },
    equipable: true,
    equipSlot: "body",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "ff-shades",
    name: "FF Shades",
    description: "Fabulous Fabian first shades",
    rarity: "rare",
    get frames() {
      return ffShadesFrames();
    },
    equipable: true,
    equipSlot: "face",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    // A skin, and see-through: the 3D view draws the body as pink glass
    // (TRANSLUCENT_SKINS in creature-renderer.ts).
    id: "ff-pink",
    name: "FF Pink",
    description: "Fabulous Fabian's signature pink skin",
    rarity: "rare",
    get frames() {
      return ffPinkFrames();
    },
    equipable: true,
    equipSlot: "color",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  // The class sets: each class cloak's look carried onto a hat, a neck piece
  // and shoes, with stats for its class (ITEM_SETS), and locked to that
  // class. Legendary drops: listening, the Crystal and a boss's random loot.
  {
    id: "troubadour-plume",
    name: "Troubadour's Plume",
    description: "«Stooop it's tickling hhihihii»",
    rarity: "legendary",
    get frames() {
      return troubadourPlumeFrames();
    },
    equipable: true,
    equipSlot: "head",
    minStage: 2,
    requiredClass: "bard",
    sellPrice: 500,
    stats: { euphony: 12, stamina: 4 },
  },
  {
    id: "troubadour-ruff",
    name: "Troubadour's Ruff",
    description: "just renaissance things",
    rarity: "legendary",
    get frames() {
      return troubadourRuffFrames();
    },
    equipable: true,
    equipSlot: "body",
    minStage: 3,
    requiredClass: "bard",
    sellPrice: 500,
    stats: { euphony: 10, stamina: 4 },
  },
  {
    id: "troubadour-slippers",
    name: "Troubadour's Slippers",
    description: "So velvety so quiet",
    rarity: "legendary",
    get frames() {
      return troubadourSlippersFrames();
    },
    equipable: true,
    equipSlot: "feet",
    minStage: 3,
    requiredClass: "bard",
    sellPrice: 500,
    stats: { euphony: 8, moveSpeed: 4 },
  },
  {
    id: "groove-cap",
    name: "Groove Cap",
    description: "Worn backwards for more damage",
    rarity: "legendary",
    get frames() {
      return grooveCapFrames();
    },
    equipable: true,
    equipSlot: "head",
    minStage: 2,
    requiredClass: "record_slinger",
    sellPrice: 500,
    stats: { sonicPower: 6, critChance: 3 },
  },
  {
    id: "spindle-chain",
    name: "Spindle Chain",
    description: "Insert into CD-ROM",
    rarity: "legendary",
    get frames() {
      return spindleChainFrames();
    },
    equipable: true,
    equipSlot: "body",
    minStage: 3,
    requiredClass: "record_slinger",
    sellPrice: 500,
    stats: { sonicPower: 4, critDamage: 15 },
  },
  {
    id: "groove-kicks",
    name: "Groove Kicks",
    description: "DJ Kicks",
    rarity: "legendary",
    get frames() {
      return grooveKicksFrames();
    },
    equipable: true,
    equipSlot: "feet",
    minStage: 3,
    requiredClass: "record_slinger",
    sellPrice: 500,
    stats: { critChance: 3, critDamage: 10 },
  },
  {
    id: "drumhide-helm",
    name: "Drumhide Helm",
    description: "Now you're a real drumhead! Hahahaha…",
    rarity: "legendary",
    get frames() {
      return drumhideHelmFrames();
    },
    equipable: true,
    equipSlot: "head",
    minStage: 2,
    requiredClass: "percussionist",
    sellPrice: 500,
    stats: { def: 12, stamina: 6 },
  },
  {
    id: "drumhide-gorget",
    name: "Drumhide Gorget",
    description: "Gotta cover your neck, percussionist!",
    rarity: "legendary",
    get frames() {
      return drumhideGorgetFrames();
    },
    equipable: true,
    equipSlot: "body",
    minStage: 3,
    requiredClass: "percussionist",
    sellPrice: 500,
    stats: { def: 8, stamina: 6 },
  },
  {
    id: "drumhide-boots",
    name: "Drumhide Boots",
    description: "Awesome for double pedalling",
    rarity: "legendary",
    get frames() {
      return drumhideBootsFrames();
    },
    equipable: true,
    equipSlot: "feet",
    minStage: 3,
    requiredClass: "percussionist",
    sellPrice: 500,
    stats: { def: 6, stamina: 4 },
  },
  // An old salt's moustache and pipe: the skipper's (npc-looks.ts), and
  // anyone's who finds one. Drop-only.
  {
    id: "sailors-starter-pack",
    name: "Sailor's Starter Pack",
    description:
      "A walrus moustache and a briar pipe. Sea legs sold separately",
    rarity: "uncommon",
    get frames() {
      return sailorsStarterPackFrames();
    },
    equipable: true,
    equipSlot: "face",
    sellPrice: 100,
    stats: { luck: 10 },
  },
  // The Streetsmart set: six rare pieces, +10 luck each and +10 more for all
  // six (ITEM_SETS), with coffee bubbles. Drop-only, like FF: the listening
  // pool and a boss's random loot (00167), and no shop stocks them.
  {
    id: "fisherman-beanie",
    name: "Fisherman Beanie",
    description:
      "A short red watch cap. Has never been near a boat, unlike Blåmann's.",
    rarity: "rare",
    get frames() {
      return fishermanBeanieFrames();
    },
    equipable: true,
    equipSlot: "head",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "hipster-moustache",
    name: "Hipster Moustache",
    description: "A handlebar, waxed daily. Grown before it was cool.",
    rarity: "rare",
    get frames() {
      return hipsterMoustacheFrames();
    },
    equipable: true,
    equipSlot: "face",
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "dollar-chain",
    name: "Dollar Chain",
    description: "Gold, heavy, and worn ironically. Probably.",
    rarity: "rare",
    get frames() {
      return dollarChainFrames();
    },
    equipable: true,
    equipSlot: "body",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "camo-cloak",
    name: "Camo Cloak",
    description:
      "Woodland camo with a blaze-orange lining. Blends in, stands out.",
    rarity: "rare",
    get frames() {
      return camoCloakFrames();
    },
    equipable: true,
    equipSlot: "back",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "shiny-loafers",
    name: "Shiny Loafers",
    description: "Polished oxblood penny loafers. No socks.",
    rarity: "rare",
    get frames() {
      return shinyLoafersFrames();
    },
    equipable: true,
    equipSlot: "feet",
    minStage: 3,
    sellPrice: 250,
    stats: { luck: 10 },
  },
  {
    id: "latte",
    name: "Latte",
    description:
      "A light, milky coffee skin with a head of foam. Oat, obviously.",
    rarity: "rare",
    get frames() {
      return latteFrames();
    },
    equipable: true,
    equipSlot: "color",
    sellPrice: 250,
    stats: { luck: 10 },
  },
];

export function getItem(id: string): ItemDef | undefined {
  return ITEMS.find((item) => item.id === id);
}

/** The herzie's stats: every equipped item's `stats`, summed, plus +1 per
 * dice-upgrade level (see item_upgrades / applyItemUpgrade) on every stat
 * key that item's catalog `stats` already defines — Power Dice 1's "bump
 * each stat by 1" generalizes correctly if a future item ever carries two
 * stats. Takes a normalized `Equipped` — and on the server that must come
 * from the stored row, never from anything the client sent. */
export function getHerzieStats(
  equipped: Equipped | null | undefined,
  itemUpgrades?: Record<string, number> | null,
): HerzieStats {
  const totals = Object.fromEntries(
    STAT_KEYS.map((key) => [key, 0]),
  ) as HerzieStats;
  for (const id of equippedItemIds(equipped)) {
    const stats = getItem(id)?.stats;
    if (!stats) continue;
    const level = itemUpgrades?.[id] ?? 0;
    for (const key of STAT_KEYS) {
      if (stats[key] === undefined) continue;
      totals[key] += stats[key] + level;
    }
  }
  addSetBonuses(totals, new Set(equippedItemIds(equipped)));
  totals.moveSpeed = Math.min(MAX_MOVE_SPEED, totals.moveSpeed);
  return totals;
}

/** The same totals, read straight off the units: each worn unit adds its
 * catalog `stats` plus its OWN upgrade level to every stat key it defines —
 * so two copies of one item at different levels contribute what each really
 * is, instead of the id-wide level `getHerzieStats` has to assume. */
export function getHerzieStatsFromUnits(
  units: readonly ItemUnit[] | null | undefined,
): HerzieStats {
  const totals = Object.fromEntries(
    STAT_KEYS.map((key) => [key, 0]),
  ) as HerzieStats;
  for (const unit of units ?? []) {
    if (unit.equippedSlot === null) continue;
    const stats = getItem(unit.itemId)?.stats;
    if (!stats) continue;
    for (const key of STAT_KEYS) {
      if (stats[key] === undefined) continue;
      totals[key] += stats[key] + unit.upgradeLevel;
    }
  }
  addSetBonuses(
    totals,
    new Set(
      (units ?? []).filter((u) => u.equippedSlot !== null).map((u) => u.itemId),
    ),
  );
  totals.moveSpeed = Math.min(MAX_MOVE_SPEED, totals.moveSpeed);
  return totals;
}

/** Item totals with the herzie's stat points on top: a point is one of its
 * stat, Stamina brings its Def along, and Timing its crit chance (its
 * attack speed is `timingAttackSpeed`'s). Crit damage starts from
 * STAT_TUNING.baseCritDamage. What every fight and every bill
 * reads; the item-only totals are for comparing gear. */
export function withStatPoints(
  items: HerzieStats,
  points: StatPoints | null | undefined,
  /** The herzie's level: it adds Sonic Power and Def of its own
   * (levelStats). Left out, none. */
  level?: number | null,
): HerzieStats {
  const p = normalizeStatPoints(points);
  const fromLevel = level ? levelStats(level) : { sonicPower: 0, def: 0 };
  return {
    ...items,
    sonicPower: items.sonicPower + p.sonicPower + fromLevel.sonicPower,
    stamina: items.stamina + p.stamina,
    euphony: items.euphony + p.euphony,
    timing: items.timing + p.timing,
    critChance: items.critChance + timingCritChance(items.timing + p.timing),
    critDamage: items.critDamage + STAT_TUNING.baseCritDamage,
    def:
      items.def +
      STAT_TUNING.defPerStamina * (items.stamina + p.stamina) +
      fromLevel.def,
  };
}

/** Damage a listen deals to a boss per billed minute. Sonic power is a
 * percentage on top of the base rate — 10 sonic power is +10% — the same way
 * every other bonus in the game is a fraction of what it modifies. Both
 * `processSync` and the desktop tooltip call this, so what a player is told
 * is what the server bills. */
export function bossDamagePerMinute(
  stats: Pick<HerzieStats, "sonicPower">,
): number {
  return BOSS_DAMAGE_PER_MINUTE * (1 + stats.sonicPower / 100);
}

// One sonic wave's damage lives in combat.ts so the Town server can use it
// without the item catalog; re-exported here for everyone else.
export {
  CAST_INTERVAL_MS,
  HIT_BASE,
  HIT_SPREAD,
  hitDamage,
  waveDamage,
} from "./combat.js";

// getItemColor lived here. It moved to item-canvas.ts — the module its three
// dependencies already come from — so that this file stays free of the
// rendering chain (item-canvas -> creature-renderer, which pulls in canvas
// types). That keeps items.ts isomorphic and lets it be shared verbatim with
// the Deno edge functions via game-rules.ts. It is still re-exported from the
// package root, so importers are unaffected.

/** Filters raw {id, rarity} rows (e.g. fetched from the `items` DB table) down
 * to ones that are both a known catalog item and have a rarity recognized by
 * RARITY_DROP_WEIGHTS. Defends pickWeightedDrop against an id absent from
 * this catalog (mid-migration, a rename that left the old row behind, an
 * admin-created row) or a bad rarity value — either would otherwise let a
 * drop roll onto something the client can never render or collect, which
 * (since a pending drop is never overwritten) would silently and permanently
 * block that user from ever getting another drop. */
export function filterDroppablePool<T extends { id: string; rarity: string }>(
  rows: T[],
  /** Drops seasonal items outside their window as of this date. null keeps
   * them all (debug tooling, so a seasonal drop can be tested any time). */
  now: Date | null = new Date(),
): (T & { rarity: Rarity })[] {
  return rows.filter((r): r is T & { rarity: Rarity } => {
    const item = getItem(r.id);
    return (
      item !== undefined &&
      r.rarity in RARITY_DROP_WEIGHTS &&
      (now === null || isInDropWindow(item, now))
    );
  });
}
