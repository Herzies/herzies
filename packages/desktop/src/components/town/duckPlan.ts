import {
  duckFamily,
  type Family,
  type Obstacle,
  soundWater,
  type Water,
} from "./duckSwim";
import {
  cellCenter,
  elevation,
  facingAt,
  hasHills,
  objectAt,
  onBridge,
  type TownMap,
} from "./map";
import {
  BOAT_HALF,
  boatPlace,
  floatsAt,
  LILY_REACH,
  lilyPlace,
  REED_REACH,
  reedPlace,
} from "./waterProps";

// Where the ducks live: every family painted on a map, on its water, with
// what's afloat round it to swim round.

/** How far from where they were painted the mother goes. */
export const DUCKS_ROAM = 14;
/** How far off a bridge's deck they keep, its parapets and piers with it. */
const BRIDGE_ROOM = 0.6;
/** The steepest water they'll swim on (up per along): a stream's run, not
 * its falls. */
const STEEPEST = 0.3;
/** A rowing boat, as circles down its length: how far apart, and how big. */
const BOAT_ROUNDS = [-0.85, 0, 0.85];
const BOAT_ROUND = BOAT_HALF.beam + 0.05;

/** What ducks swim round, within reach of (x, z). */
export function afloatNear(
  map: TownMap,
  x: number,
  z: number,
  reach: number,
): Obstacle[] {
  const out: Obstacle[] = [];
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      const ch = objectAt(map, col, row);
      if (ch !== "l" && ch !== "r" && ch !== "w") continue;
      const [cx, cz] = cellCenter(map, col, row);
      if (Math.hypot(cx - x, cz - z) > reach) continue;
      if (ch === "w") {
        const at = boatPlace(map, col, row);
        for (const along of BOAT_ROUNDS) {
          out.push({
            x: at.x + Math.sin(at.yaw) * along,
            z: at.z + Math.cos(at.yaw) * along,
            r: BOAT_ROUND,
          });
        }
      } else {
        const at = (ch === "l" ? lilyPlace : reedPlace)(map, col, row);
        const r = (ch === "l" ? LILY_REACH : REED_REACH) * at.scale;
        out.push({ x: at.x, z: at.z, r });
      }
    }
  }
  return out;
}

/** The water a family painted at a cell has to itself. */
export function duckWater(map: TownMap, col: number, row: number): Water {
  const [x, z] = cellCenter(map, col, row);
  const hills = hasHills(map);
  const steep = (px: number, pz: number) => {
    const d = 0.5;
    const gx = elevation(map, px + d, pz) - elevation(map, px - d, pz);
    const gz = elevation(map, px, pz + d) - elevation(map, px, pz - d);
    return Math.hypot(gx, gz) > STEEPEST;
  };
  return soundWater(
    x,
    z,
    DUCKS_ROAM,
    (px, pz) =>
      floatsAt(map, px, pz) &&
      !onBridge(map, px, pz, BRIDGE_ROOM) &&
      !(hills && steep(px, pz)),
    afloatNear(map, x, z, DUCKS_ROAM + 3),
  );
}

/** Every family on a map, at home, the mother turned as she was in the
 * editor. Where they go from there is up to `luck`. */
export function duckFamilies(map: TownMap, luck = 0): Family[] {
  const out: Family[] = [];
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      if (objectAt(map, col, row) !== "d") continue;
      const seed = row * 131 + col + 5501 + luck;
      out.push(
        duckFamily(duckWater(map, col, row), seed, facingAt(map, col, row)),
      );
    }
  }
  return out;
}
