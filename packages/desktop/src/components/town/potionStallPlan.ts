import { benchFacing } from "./Benches";
import { cellCenter, groundY, type TownMap } from "./map";
import type { Solid } from "./townProps";

// Where a potion stall is and what of it is in the way: Medea's, on the
// square (PotionStall.ts is what it looks like, potionStallGeometry.ts what
// it's built of).
//
// In its own frame: the middle of its cell at the origin, x along its
// counter (to the right, as a customer sees it), y up, z out over the
// counter to whoever's buying.

/** The map char for a potion stall. */
export const POTION_STALL = "V";

/** Half its width, and how far back and forward its posts stand. */
export const STALL_HALF = 1.8;
export const STALL_BACK = -1;
export const STALL_FRONT = 0.72;
/** The counter: from the left-hand end to here, and how deep it is. The rest
 * of the front is the cauldron's. */
export const COUNTER_END = 0.68;
export const COUNTER_DEEP = 0.56;
/** The cauldron: where it stands, how wide it is round its rim, and how high
 * the brew in it is. */
export const CAULDRON = { x: 1.22, z: 0.26, r: 0.44, brew: 0.9 };

/** How far back the shelves behind the cauldron come out to. */
const SHELVES_OUT = -0.45;

/** What's solid of it: the counter and all behind it, the shelves behind the
 * cauldron, the cauldron, and the post beside it. */
export const POTION_STALL_SOLIDS: Solid[] = [
  {
    x: (COUNTER_END - STALL_HALF) / 2,
    z: (STALL_FRONT + STALL_BACK) / 2,
    w: COUNTER_END + STALL_HALF,
    d: STALL_FRONT - STALL_BACK,
  },
  {
    x: (COUNTER_END + STALL_HALF) / 2,
    z: (STALL_BACK + SHELVES_OUT) / 2,
    w: STALL_HALF - COUNTER_END,
    d: SHELVES_OUT - STALL_BACK,
  },
  { x: CAULDRON.x, z: CAULDRON.z, r: CAULDRON.r + 0.04 },
  { x: STALL_HALF - 0.08, z: STALL_FRONT, w: 0.18, d: 0.18 },
];

/** Where its light comes from: between its two lanterns, and well out in
 * front of them, so it falls on the counter and whoever stands there, and
 * doesn't scorch the awning's edge. */
const LIGHT = { x: -0.15, y: 2.1, z: 2.5 };

/** The light of the potion stall at a cell, on the map. */
export function potionStallLight(
  map: TownMap,
  col: number,
  row: number,
): [x: number, y: number, z: number] {
  const [x, z] = cellCenter(map, col, row);
  const yaw = benchFacing(map, col, row);
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  return [
    x + LIGHT.x * c + LIGHT.z * s,
    groundY(map, x, z) + LIGHT.y,
    z - LIGHT.x * s + LIGHT.z * c,
  ];
}
