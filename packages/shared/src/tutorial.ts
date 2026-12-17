/**
 * The tutorial: a new herzie's first trip round the Crystal's loop, sped up
 * (00178). Play music, watch the resonance fill in seconds, hand it to the
 * Crystal for exp and a few finds. `herzies.tutorial` is set at hatching (and
 * was, once, for every herzie still at level 1) and cleared by that first
 * attune, or by skipping; the app does the walking through (desktop's
 * lib/tutorial.ts).
 */

import { getItem } from "./items.js";

/** XP waiting in the tutorial's full resonance: level 2 (282 XP) and a
 * start on level 3, so the first attune is seen levelling the herzie up. */
export const TUTORIAL_XP = 400;

/** CDs among the tutorial's finds. */
export const TUTORIAL_CDS = 2;

const CD = "cd";

/** What the tutorial may ask of the server: fill the resonance, leave the
 * tutorial, or (staff only) start it over. */
export const TUTORIAL_ACTIONS = ["charge", "skip", "restart"] as const;
export type TutorialAction = (typeof TUTORIAL_ACTIONS)[number];

export function isTutorialAction(value: unknown): value is TutorialAction {
  return (TUTORIAL_ACTIONS as readonly unknown[]).includes(value);
}

/**
 * What the tutorial's attune puts down instead of rolling: a couple of CDs
 * and one uncommon hat, out of `pool` (what can drop today). The hat is one
 * a herzie can wear from the start: no level, no class.
 */
export function tutorialFinds(
  pool: readonly { id: string; rarity: string }[],
  rng: () => number = Math.random,
): string[] {
  const hats = pool.filter((p) => {
    const item = getItem(p.id);
    return (
      p.rarity === "uncommon" &&
      item?.equipSlot === "head" &&
      (item.minStage ?? 1) <= 1 &&
      !item.requiredClass
    );
  });
  const finds: string[] = new Array(TUTORIAL_CDS).fill(CD);
  if (hats.length > 0) {
    finds.push(
      hats[Math.min(hats.length - 1, Math.floor(rng() * hats.length))].id,
    );
  }
  return finds;
}
