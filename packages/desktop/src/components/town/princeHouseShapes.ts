import * as THREE from "three";
import { tris } from "./Buildings";
import type { V3 } from "./joinery";

// What the Lil Prince's house is put together from (see PrinceHouse.ts):
// round skins, hoops, stones and stars, and the colours they share.

export type Geometry = THREE.BufferGeometry;
/** Takes a finished piece of it, and its colour. */
export type Add = (g: Geometry, color: string) => void;

export const GOLD = "#ffc83a";
export const GOLD_DEEP = "#e09a22";
/** The stones in the yard. */
export const STONES = ["#a59b8d", "#b8ad9c", "#8f8679"];

export type Rand = () => number;

/** Any of these colours. */
export const oneOf = (colors: string[], rand: Rand) =>
  colors[Math.floor(rand() * colors.length)];

export const TURN = Math.PI * 2;
/** Which way round the house the door is, as an angle: 0 along +x, a quarter
 * turn along +z. */
export const DOOR_AT = Math.PI / 2;

/** How far apart two angles are, whichever way round is shorter. */
export const between = (a: number, b: number) =>
  Math.abs(THREE.MathUtils.euclideanModulo(a - b + Math.PI, TURN) - Math.PI);

/** `sides` spots round a circle, given what's at each angle. */
export const round = (sides: number, at: (a: number, side: number) => V3) =>
  Array.from({ length: sides }, (_, k) => at((k / sides) * TURN, k));

/** The skin between rings of points, one above another, each as many points
 * as the next: painted face by face. Rings going up have their outside out;
 * going on down inside, their inside. */
export function skin(
  rings: V3[][],
  colorOf: (ring: number, side: number) => string,
  add: Add,
) {
  const faces = new Map<string, V3[]>();
  for (let i = 0; i + 1 < rings.length; i++) {
    const [low, high] = [rings[i], rings[i + 1]];
    for (let k = 0; k < low.length; k++) {
      const next = (k + 1) % low.length;
      const color = colorOf(i, k);
      const of = faces.get(color) ?? [];
      of.push(low[k], high[k], high[next], low[k], high[next], low[next]);
      faces.set(color, of);
    }
  }
  for (const [color, points] of faces) add(tris(...points), color);
}

/** A ring facing +z of so many sides, `deep` through, from its back at z = 0. */
export function hoop(outer: number, inner: number, deep: number, sides = 18) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, TURN, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, TURN, true);
  shape.holes.push(hole);
  return new THREE.ExtrudeGeometry(shape, {
    depth: deep,
    bevelEnabled: false,
    // (An arc's cut into twice as many as asked.)
    curveSegments: sides / 2,
  });
}

/** A stone worn round, `r` big. */
export const pebble = (r: number, squash: number, turn: number) =>
  new THREE.IcosahedronGeometry(r, 1).scale(1, squash, 0.85).rotateY(turn);

/** The corners of a star, `r` to its points' tips, facing +z. */
const starCorners = (r: number, points = 5): V3[] =>
  Array.from({ length: points * 2 }, (_, i) => {
    const a = (i / (points * 2)) * TURN;
    const at = i % 2 ? r * 0.5 : r;
    return [Math.sin(a) * at, Math.cos(a) * at, 0];
  });

/** A solid star facing +z, raised to a peak in the middle so each of its
 * faces catches the light its own way, on edges `deep` thick. */
export function raisedStar(r: number, peak: number, deep: number, points = 5) {
  const rim = starCorners(r, points);
  return tris(
    ...rim.flatMap((a, i) => {
      const b = rim[(i + 1) % rim.length];
      const [a1, b1]: V3[] = [
        [a[0], a[1], -deep],
        [b[0], b[1], -deep],
      ];
      return [a, [0, 0, peak], b, a, b, b1, a, b1, a1];
    }),
  );
}

/** A flat star outline facing +z: `wide` its bars, `deep` its thickness. */
export function starOutline(r: number, wide: number, deep: number): Geometry {
  const flat = (at: number) =>
    starCorners(at).map(([x, y]) => new THREE.Vector2(x, y));
  const shape = new THREE.Shape(flat(r));
  shape.holes.push(new THREE.Path(flat(r - wide)));
  return new THREE.ExtrudeGeometry(shape, { depth: deep, bevelEnabled: false });
}
