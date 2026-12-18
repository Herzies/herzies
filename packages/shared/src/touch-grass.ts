// Grass: a clump of grass on a lawn south of the plaza (not a herzie), that
// has watched herzies hurry past all along and has one thing to say to them.
// In winter, with snow on the ground, it's Snow instead, a heap of snow, and
// says the same of snow. Where it stands is a map spot (TOUCH_GRASS_KEY).

/** What lies underfoot in Town: what it's named after, and asks you to
 * touch. */
export type Ground = "grass" | "snow";

/** What opens its panel in Town (a card's openKey) and keys its spot on the
 * map. */
export const TOUCH_GRASS_KEY = "touch_grass";

/** Its name, in Town and on its panel: whatever's underfoot. */
export function touchGrassName(ground: Ground): string {
  return ground === "snow" ? "Snow" : "Grass";
}

/** What E does beside it, in place of "Talk to …". */
export function touchGrassPrompt(ground: Ground): string {
  return `Touch ${ground}`;
}

/** All it ever says. */
export function touchGrassLine(ground: Ground): string {
  return `Maybe it's time to go outside and touch ${ground}?`;
}
