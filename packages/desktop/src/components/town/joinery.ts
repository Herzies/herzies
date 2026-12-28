import * as THREE from "three";
import { box, painted, TOWN_HALL_IRON } from "./Buildings";

// What the Town's timber things (the bands' warehouse, the potion stall) are
// put together from: timbers, round things, panels, a lantern's iron.

/** Their woods and paints. */
export const BOARDS = "#c98f55";
export const BOARDS_INSIDE = "#c08a56";
export const TIMBER = "#6b4529";
export const TIMBER_DARK = "#4d3220";
export const WOODS = ["#b98a52", "#a87a46", "#c9a066"];
export const BRASS = "#dcb04a";
export const CREAM = "#f3ead2";
export const LEAVES = ["#4f8a3f", "#3f7436", "#63994a"];

export type V3 = [number, number, number];

/** A straight timber (or rope, or pipe) from one point to another, `w` by
 * `d` thick. */
export function beam(from: V3, to: V3, w: number, d = w): THREE.BufferGeometry {
  const a = new THREE.Vector3(...from);
  const along = new THREE.Vector3(...to).sub(a);
  const length = along.length();
  const turn = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    along.normalize(),
  );
  return new THREE.BoxGeometry(w, length, d)
    .translate(0, length / 2, 0)
    .applyQuaternion(turn)
    .translate(...from);
}

/** A round thing standing on y = 0: a drum, a jar, a wheel's hub. */
export function drum(radius: number, height: number, sides = 10) {
  return new THREE.CylinderGeometry(radius, radius, height, sides).translate(
    0,
    height / 2,
    0,
  );
}

/** Something made of painted parts, turned and stood somewhere. */
export function stand(
  parts: THREE.BufferGeometry[],
  x: number,
  y: number,
  z: number,
  yaw = 0,
): THREE.BufferGeometry[] {
  return parts.map((g) => g.rotateY(yaw).translate(x, y, z));
}

/** A panel cut fine enough for the lamplight to fall off across it. */
export function panel(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
) {
  const cuts = (n: number) => Math.max(1, Math.round(n / 0.6));
  return new THREE.BoxGeometry(w, h, d, cuts(w), cuts(h), cuts(d)).translate(
    x,
    y,
    z,
  );
}

/** A lantern's iron, hung from (0, 0, 0): a ring, a cap, a floor and four
 * corners round where its glass goes, 0.42 below. */
export function lanternIron() {
  const parts = [
    beam([0, 0, 0], [0, -0.14, 0], 0.05),
    new THREE.ConeGeometry(0.27, 0.16, 4)
      .rotateY(Math.PI / 4)
      .translate(0, -0.19, 0),
    box(0.34, 0.05, 0.34, 0, -0.63, 0),
  ];
  for (const x of [-0.14, 0.14]) {
    for (const z of [-0.14, 0.14]) {
      parts.push(box(0.04, 0.36, 0.04, x, -0.44, z));
    }
  }
  return parts.map((g) => painted(g, TOWN_HALL_IRON));
}
