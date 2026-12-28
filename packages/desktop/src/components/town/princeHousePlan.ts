import * as THREE from "three";
import { benchFacing } from "./Benches";
import type { V3 } from "./joinery";
import { cellCenter, groundY, type TownMap } from "./map";
import type { Solid } from "./townProps";

// Where the Lil Prince's house is and what of it is in the way (PrinceHouse.ts
// is what it looks like; princeRocket.ts and princeYard.ts what it's built
// of). It's the rocket he came in: it went into the ground nose first and
// stuck there, its tail in the air, so he gave it a door and stayed.
//
// In its own frame: the middle of the crater at the origin, y up, the door
// out along +z, and the sunset along -x (the Town's sun sets in the west,
// and the house looks south).

/** The map char for the Lil Prince's house. */
export const PRINCE_HOUSE = "E";

/** How the rocket stands: where the middle of it comes out of the ground,
 * and how far over its tail leans (radians), toward the sunset and back from
 * the door. */
const CRASH = { x: 0.42, lean: 0.36, back: 0.07 };
/** From the rocket's own frame to the house's. (The rocket's: y along it, up
 * from where it comes out of the ground, nose down and tail up.) */
export const ROCKET = new THREE.Matrix4()
  .makeRotationFromEuler(new THREE.Euler(-CRASH.back, 0, CRASH.lean))
  .setPosition(CRASH.x, 0, 0);

/** The mouth of its engine: how far up the rocket it is, and how wide. */
export const ENGINE = { y: 7.15, r: 0.98 };
/** The door: small, for a small prince. How wide it is (from its middle),
 * how high its middle is, and how far out its face is. */
export const DOOR = { r: 0.95, y: 0.92, z: 2.08 };

/** The earth it threw up round itself: how far out the top of it is, and its
 * edge. */
export const CRATER = { top: 2.12, edge: 2.8 };
/** The volcano he cooks on: where it stands, how wide it is at its foot, how
 * wide its mouth is, and how high that is. */
export const VOLCANO = { x: -3.2, z: 0.8, r: 0.95, mouth: 0.42, high: 1.12 };
/** The chair he watches the sun go down from. */
export const CHAIR = { x: -2.6, z: 2.85 };
/** The box his sheep is in: wide, high and deep, and how it's turned. */
export const SHEEP_BOX = {
  x: 3.1,
  z: 1.5,
  w: 1,
  h: 0.66,
  d: 0.66,
  yaw: 0.35,
};
/** The post the star-shaped lantern hangs from. */
export const LANTERN_POST = { x: 2, z: 2.6 };
/** Where the fin that broke off it stuck in the ground. */
export const FALLEN_FIN = { x: 3.25, z: -1.35 };

/** What's solid of it: the rocket and the earth round it, the volcano, the
 * chair, the box, the lantern's post and the fin. */
export const PRINCE_HOUSE_SOLIDS: Solid[] = [
  { x: 0, z: -0.15, r: 2.3 },
  { x: VOLCANO.x, z: VOLCANO.z, r: VOLCANO.r - 0.05 },
  { x: CHAIR.x, z: CHAIR.z, r: 0.3 },
  { x: SHEEP_BOX.x, z: SHEEP_BOX.z, r: 0.5 },
  { x: LANTERN_POST.x, z: LANTERN_POST.z, r: 0.12 },
  { x: FALLEN_FIN.x, z: FALLEN_FIN.z, r: 0.45 },
];

/** Where its light comes from: by the star-shaped lantern, and out in front
 * of it, so it falls on the door, the ramp and whoever stands there. */
const LIGHT: V3 = [1.2, 1.9, 3.4];

/** Where the engine's smoke comes out: just over the middle of its mouth. */
const SMOKE = new THREE.Vector3(0, ENGINE.y + 0.15, 0)
  .applyMatrix4(ROCKET)
  .toArray();

/** A spot of the house at a cell, on the map. */
function onMap(map: TownMap, col: number, row: number, [sx, sy, sz]: V3): V3 {
  const [x, z] = cellCenter(map, col, row);
  const yaw = benchFacing(map, col, row);
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  return [x + sx * c + sz * s, groundY(map, x, z) + sy, z - sx * s + sz * c];
}

/** The light of the Lil Prince's house at a cell, on the map. */
export const princeHouseLight = (map: TownMap, col: number, row: number): V3 =>
  onMap(map, col, row, LIGHT);

/** Where smoke comes up from the engine of the Lil Prince's rocket at a
 * cell, on the map. */
export const princeSmoke = (map: TownMap, col: number, row: number): V3 =>
  onMap(map, col, row, SMOKE);

/** The engine coughs now and then: every so many seconds, in a few beats
 * (when, and how hard), each soon over. */
export const COUGH = {
  every: 13,
  beats: [
    [0, 1],
    [0.38, 0.7],
    [1.15, 0.45],
  ],
  fades: 4.5,
};

/** How hard the engine's coughing, 0 to 1, at a time on the Town's clock (not
 * at all before that starts). */
export function coughing(t: number): number {
  const since = t % COUGH.every;
  return Math.max(
    ...COUGH.beats.map(([at, hard]) =>
      since < at ? 0 : hard * Math.exp(-COUGH.fades * (since - at)),
    ),
  );
}
