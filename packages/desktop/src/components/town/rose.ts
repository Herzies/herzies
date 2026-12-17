import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { TownMap } from "./map";
import { painted } from "./parts";
import { standable } from "./roam";

// The Lil Prince's rose: it grows beside him wherever he stands (Visitor),
// so moving his spot in the map editor moves it too. Vertex-coloured, its
// foot at the origin.

const STEM = "#2f6b34";
const LEAF = "#3f8a3f";
const PETAL = "#f0202e";
const HEART = "#a01020";

/** Sized against him (stage 2): it comes to about his middle, its bloom
 * big enough to read as red from across the plaza. */
const SIZE = 1.6;
/** How far from him it grows: just clear of the ring round his feet. */
const REACH = 1.4;
/** Where round him it's tried, from the way he faces the plaza: at his
 * right hand first, then his left, either side in front, and behind. */
const SIDES = [-Math.PI / 2, Math.PI / 2, -Math.PI / 4, Math.PI / 4, Math.PI];
const PETALS = 5;

/** A stem with two leaves, and a red bloom: a dark heart cupped by petals
 * tipped a little open. */
export function roseGeometry(): THREE.BufferGeometry {
  const leaf = (side: 1 | -1, y: number) =>
    painted(
      new THREE.OctahedronGeometry(0.09, 0)
        .scale(1.5, 0.25, 0.7)
        .rotateZ(side * 0.5)
        .translate(side * 0.11, y, 0),
      LEAF,
    );
  const petals = Array.from({ length: PETALS }, (_, i) =>
    painted(
      new THREE.OctahedronGeometry(0.11, 0)
        .scale(1, 1.2, 0.45)
        .rotateX(0.3)
        .translate(0, 0.6, 0.095)
        .rotateY((i / PETALS) * Math.PI * 2),
      PETAL,
    ),
  );
  return (
    mergeGeometries([
      painted(
        new THREE.CylinderGeometry(0.022, 0.03, 0.5, 5).translate(0, 0.25, 0),
        STEM,
      ),
      leaf(1, 0.2),
      leaf(-1, 0.3),
      // The sepals, under the bloom.
      painted(
        new THREE.ConeGeometry(0.085, 0.09, 5)
          .rotateX(Math.PI)
          .translate(0, 0.5, 0),
        LEAF,
      ),
      painted(
        new THREE.IcosahedronGeometry(0.11, 0)
          .scale(1, 1.15, 1)
          .translate(0, 0.61, 0),
        HEART,
      ),
      ...petals,
    ]) as THREE.BufferGeometry
  ).scale(SIZE, SIZE, SIZE);
}

/** Where the rose grows for him standing at `at`: beside him, on the first
 * side with open ground for it (any side, on a map that has none, or with
 * no map to ask). */
export function roseSpot(
  at: { x: number; z: number },
  map?: TownMap,
): { x: number; z: number } {
  // He faces the middle of the island (Visitor's `plaza`).
  const facing = Math.atan2(-at.x, -at.z);
  const spots = SIDES.map((side) => ({
    x: at.x + Math.sin(facing + side) * REACH,
    z: at.z + Math.cos(facing + side) * REACH,
  }));
  return (map && spots.find((s) => standable(map, s.x, s.z))) || spots[0];
}
