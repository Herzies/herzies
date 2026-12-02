import {
  CREATURE_PALETTE,
  type CreatureParams,
  DEFAULT_CAMERA_DISTANCE,
  generateCreatureParams,
  SH,
} from "@herzies/shared";
import {
  type IslandLayout,
  islandScenery,
  MODEL_SCALE,
  studioLighting,
} from "@herzies/shared/gl";
import * as THREE from "three";

// How every herzie island on the about page is framed, so the scenes line
// up with each other whether HerzieView draws them or CollectScene does.

/** The herzies are drawn this much bigger than the Town has them against
 * their island: the camera comes this much closer, and the island shrinks
 * as much (aboutIsland), so it fills its box as before. */
const HERZIE_SCALE = 1.35;
/** The island against the Town's: distances across it laid out for the
 * Town's (where an item lies, how far a herzie walks) are scaled by this. */
export const ISLAND_SCALE = 1 / HERZIE_SCALE;

/** Pulled back to take in its island: the tree behind, the earth below. */
export const ISLAND_ZOOM = 0.62 * HERZIE_SCALE;
/** The camera pulled back and looking down a little, as the Town's does,
 * so the island reads as a place and its near edge doesn't loom. */
export const ISLAND_DISTANCE = 5;
export const ISLAND_TILT = 22;
/** Its box: wide enough for the whole island. */
export const ISLAND_COLS = 140;
/** The ground this far up the box (a share of its height), over the
 * island's clod of earth. */
export const ISLAND_GROUND = 0.44;

/** What stands on each section's island: all one summer, told apart by
 * what's on them, and not every one with a tree. */
export const ISLANDS = {
  grow: { tree: "oak", bushes: 1, tufts: true },
  /** Open grass: room for the items to pop up. */
  collect: { flowers: true, tufts: true },
  wardrobe: { bushes: 2, flowers: true, tufts: true },
  classes: { tree: "pines", tufts: true },
  hangOut: { tree: "oak", flowers: true, tufts: true },
} satisfies Record<string, IslandLayout>;

/** An island laid out as `layout` (see islandScenery), shrunk to
 * ISLAND_SCALE. */
export function aboutIsland(layout: IslandLayout): THREE.Group {
  const island = islandScenery(layout);
  island.scale.setScalar(ISLAND_SCALE);
  return island;
}

/** The mascot's colour, soft violet: the herzies here are violet unless
 * there's a reason not to be (skins still paint over it). */
export const MASCOT_COLOR = "#C3A6FF";

/** The body `seed` rolls, in `color` (one of CREATURE_PALETTE's). */
export function herzieBody(seed: string, color = MASCOT_COLOR): CreatureParams {
  return {
    ...generateCreatureParams(seed),
    colorIndex: CREATURE_PALETTE.indexOf(color),
  };
}

/** The box an island is drawn in, for a given cell size (HerzieView's own
 * metrics). */
export function islandBox(size: number) {
  return {
    width: Math.ceil(ISLAND_COLS * size * 0.6),
    height: Math.ceil(SH * size * 1.35),
  };
}

/** The old renderer's frame at the herzie's centre (see HerzieView), and
 * the island camera's distance. */
const FRAME_HEIGHT = 4.5;
const CAMERA_DISTANCE = DEFAULT_CAMERA_DISTANCE * MODEL_SCALE * ISLAND_DISTANCE;
const TARGET_Y = 0.9;
const scratch = new THREE.Vector3();

/** Frames `cam` on an island, as HerzieView frames an island herzie:
 * pulled back, looking down a little, the ground `groundInset` px above the
 * box's bottom. For scenes drawn straight on the herzie stage. */
export function frameIslandCamera(
  cam: THREE.PerspectiveCamera,
  w: number,
  h: number,
  groundInset: number,
) {
  const frame = FRAME_HEIGHT / ISLAND_ZOOM;
  const tilt = THREE.MathUtils.degToRad(ISLAND_TILT);
  cam.fov = THREE.MathUtils.radToDeg(
    2 * Math.atan(frame / 2 / CAMERA_DISTANCE),
  );
  cam.aspect = w / h;
  cam.position.set(
    0,
    TARGET_Y + CAMERA_DISTANCE * Math.sin(tilt),
    CAMERA_DISTANCE * Math.cos(tilt),
  );
  cam.lookAt(0, TARGET_Y, 0);
  cam.clearViewOffset();
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  const groundPx = ((1 - scratch.set(0, 0, 0).project(cam).y) / 2) * h;
  const pan = groundPx - (h - groundInset);
  if (pan !== 0) cam.setViewOffset(w, h, 0, pan, w, h);
  cam.updateProjectionMatrix();
}

/** The studio sun HerzieView lights its islands with, for scenes drawn
 * straight on the stage. */
export function islandSun(): THREE.DirectionalLight {
  const sun = new THREE.DirectionalLight("#ffffff", 1);
  sun.position.copy(studioLighting.uSun.value).multiplyScalar(10);
  return sun;
}
