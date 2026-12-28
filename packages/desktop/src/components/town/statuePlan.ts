import { cellCenter, facingAt, groundY, objectAt, type TownMap } from "./map";
import type { Placed } from "./parts";

// Where the statues stand, and the fence round each with its lanterns: how
// they're drawn (Statues), lit (Lamps) and walked round all go by it.

/** The plinth: a square with room for the winners' triangle; its cap a
 * little bigger. */
export const PLINTH_WIDTH = 3.5;
export const CAP_WIDTH = PLINTH_WIDTH + 0.15;
/** The chain fence round the plinth: this far out from its middle, a
 * little way out from the cap, on posts this high. */
export const FENCE_HALF = CAP_WIDTH / 2 + 0.55;
export const FENCE_HEIGHT = 0.75;
/** The lanterns on its corner posts, against a gate pier's: low and close,
 * so they light the statues from below, as no lamp post round the square
 * can reach to. */
const LANTERN_SCALE = 0.62;
/** How bright each shines on the ground by it at night (a lamp post's is
 * 16, from four times as high), and how far. */
export const STATUE_LANTERN_INTENSITY = 2.4;
export const STATUE_LANTERN_REACH = 6;

/** A statue: where it stands, which way it faces, and the ground there. */
export type StatueSpot = [x: number, z: number, heading: number, y: number];

/** Every statue on the map. */
export function statueSpots(map: TownMap): StatueSpot[] {
  const spots: StatueSpot[] = [];
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      if (objectAt(map, col, row) !== "@") continue;
      const [x, z] = cellCenter(map, col, row);
      // The way it was turned in the editor, else the middle of town.
      spots.push([
        x,
        z,
        facingAt(map, col, row) ?? Math.atan2(-x, -z),
        groundY(map, x, z),
      ]);
    }
  }
  return spots;
}

/** Its lanterns, each on a corner post of its fence. */
export function statueLanterns([x, z, heading, y]: StatueSpot): Placed[] {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  const f = FENCE_HALF;
  return [
    [-f, -f],
    [f, -f],
    [f, f],
    [-f, f],
  ].map(([across, along]) => ({
    x: x + across * cos + along * sin,
    y: y + FENCE_HEIGHT,
    z: z - across * sin + along * cos,
    scale: LANTERN_SCALE,
    yaw: heading,
  }));
}
