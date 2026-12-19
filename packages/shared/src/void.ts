/**
 * The Void: a black hole that hangs over the lawn east of the plaza, where
 * a blacksmith would stand in another town. Herzies put things into it and
 * something comes back out: three Power Dice for one of the next, an
 * instrument and bits for the Wilds' build of it. It raises no card's
 * level: only Power Dice do that.
 *
 * It's a resident like any other (a spot on the map, a card, a window), and
 * only where the app offers the crafting: the web API crafts and combines
 * wherever the herzie happens to stand.
 */

import { DICE_TIERS, type ItemUnit, isInBag } from "./items.js";

export const VOID_KEY = "void";
export const VOID_NAME = "The Void";
/** Under its name on its card. */
export const VOID_DETAIL = "Gives something back";
/** What E does beside it. */
export const VOID_PROMPT = "Reach into the Void";

/** What it says, left to itself: not much, and none of it loud. */
export const VOID_LINES: readonly string[] = [
  "…",
  "Give.",
  "Closer.",
  "Nothing is lost here. Only changed.",
  "Three small. One greater.",
  "Wood. String. Hide. I know what they want to be.",
  "I was here before the Town. I can wait.",
];

/** ...as it gives something back, and when it won't take what's offered. */
export const VOID_GIVES_LINES: readonly string[] = [
  "Take it.",
  "Changed.",
  "Yours.",
];
export const VOID_REFUSES_LINES: readonly string[] = ["No.", "Not that."];

// --- Combining Power Dice --------------------------------------------------------

/** How many of one Power Die the Void takes for one of the next. Three is
 * what a die sells for against the next (items.ts) and about how much
 * rarer each is in a boss's loot, so combining neither mints nor burns
 * value: it only saves the trip to a stall. combine_dice (00188) is handed
 * the number by the web API, so it lives only here. */
export const DICE_COMBINE_COUNT = 3;

/** One way of combining: `count` of `from` for one `into`. */
export type DiceCombine = { from: string; into: string; count: number };

/** Every die the Void combines, lowest first: each into the next one up
 * DICE_TIERS (the last has nothing above it). */
export const DICE_COMBINES: readonly DiceCombine[] = DICE_TIERS.slice(
  0,
  -1,
).map((t, i) => ({
  from: t.diceItemId,
  into: DICE_TIERS[i + 1].diceItemId,
  count: DICE_COMBINE_COUNT,
}));

/** How `diceItemId` combines, or null if the Void doesn't (the top die, or
 * anything that isn't one). */
export function diceCombineOf(diceItemId: string): DiceCombine | null {
  return DICE_COMBINES.find((c) => c.from === diceItemId) ?? null;
}

/** How many times over the bag in `units` can pay for `combine`. Only
 * copies in the bag count, as everywhere a stack is spent from. */
export function diceCombinesAffordable(
  units: readonly ItemUnit[],
  combine: DiceCombine,
): number {
  let have = 0;
  for (const u of units) if (u.itemId === combine.from && isInBag(u)) have++;
  return Math.floor(have / combine.count);
}

/** The most combines one request may ask for: every die a herzie could
 * plausibly be carrying, and a bound on the work one call does. */
export const DICE_COMBINE_MAX_TIMES = 99;
