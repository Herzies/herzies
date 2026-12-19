import * as THREE from "three";
import { merge, paint, planked, Surface } from "../airship/AirshipModel";
import { inSeason } from "../ambient";

/**
 * The Wilds' loot furniture, in the Sky Dock's style (see DockModel): plain
 * boxes, vertex-coloured and planked, so they sit with the docks and the
 * ships at the Town's big pixels and cost a draw call or two each.
 *
 * The cache: an iron-bound chest, its lid ajar on a glow (LootChest draws
 * it under its beam, here and as the Tower's Warden's chest). Built in its
 * own frame: on the ground at the origin, the front toward +z.
 */

const WOOD = "#8a5a32";
const WOOD_LIGHT = "#a8743f";
const WOOD_DARK = "#5a3a22";
const IRON = "#2b2d33";
const GOLD = "#e7ad3c";

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  hex: string,
  surface: Surface = Surface.Plain,
): THREE.BufferGeometry {
  return paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex, surface);
}

const wood = () =>
  inSeason(
    planked(
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
    ),
  );

// --- The cache ----------------------------------------------------------------

/** The chest's body's top: where the lid hinges, at its back edge. */
export const CHEST_TOP = 0.46;
const CHEST_D = 0.58;
/** Where the lid's hinge is, in the chest's frame. */
export const LID_HINGE = new THREE.Vector3(0, CHEST_TOP, -CHEST_D / 2);

/** The chest's body (without its lid). */
export function chestBodyGeometry(): THREE.BufferGeometry {
  return merge([
    box(0.9, CHEST_TOP, CHEST_D, 0, CHEST_TOP / 2, 0, WOOD, Surface.Strakes),
    box(0.96, 0.06, 0.64, 0, 0.03, 0, WOOD_DARK),
    // Iron bands round it, and the lock.
    box(0.08, CHEST_TOP + 0.02, CHEST_D + 0.04, -0.28, CHEST_TOP / 2, 0, IRON),
    box(0.08, CHEST_TOP + 0.02, CHEST_D + 0.04, 0.28, CHEST_TOP / 2, 0, IRON),
    box(0.16, 0.18, 0.04, 0, 0.34, CHEST_D / 2 + 0.01, GOLD),
    box(0.04, 0.07, 0.02, 0, 0.33, CHEST_D / 2 + 0.03, IRON),
  ]);
}

/** The lid, hinged at the origin (its back edge), lying shut along +z. */
export function chestLidGeometry(): THREE.BufferGeometry {
  const mid = CHEST_D / 2 + 0.02;
  return merge([
    box(0.94, 0.12, CHEST_D + 0.04, 0, 0.06, mid, WOOD, Surface.Strakes),
    box(0.86, 0.08, CHEST_D - 0.06, 0, 0.16, mid, WOOD_LIGHT),
    box(0.09, 0.21, CHEST_D + 0.06, -0.28, 0.1, mid, IRON),
    box(0.09, 0.21, CHEST_D + 0.06, 0.28, 0.1, mid, IRON),
    box(0.14, 0.08, 0.03, 0, 0.04, CHEST_D + 0.05, GOLD),
  ]);
}

/** What glows inside, seen through the lid ajar. */
export function chestGlowGeometry(): THREE.BufferGeometry {
  return new THREE.BoxGeometry(0.82, 0.02, CHEST_D - 0.08).translate(
    0,
    CHEST_TOP - 0.02,
    0,
  );
}

export const chestMaterial = (): THREE.Material => wood();
