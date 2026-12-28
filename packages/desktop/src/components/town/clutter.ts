import { mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import {
  mergeGeometries,
  mergeVertices,
} from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { painted } from "./parts";

// Clutter you paint round the buildings in the map editor: barrels, clay
// pots of flowers, crates and bags of goods. Vertex-coloured, each faces
// +z. All facets but the bags: cloth is round, and shaded smooth.

const WOOD = "#b08a5a";
const WOOD_DARK = "#7a5a3a";
const IRON = "#4a4a50";
const TERRACOTTA = "#c0663a";
const LEAF = "#4f8a3f";
const PLANK = "#c79a5e";
const BURLAP = "#b89a68";
const BURLAP_DARK = "#9a7d50";
const FLOUR_SACK = "#d9cdb0";
const TWINE = "#6e5a3c";
const GRAIN = "#e2b84c";

/** A barrel: bellied staves, iron hoops, a lid. */
function barrel(at: [number, number, number] = [0, 0, 0]) {
  const [x, y, z] = at;
  const h = 0.85;
  const staves = new THREE.LatheGeometry(
    [0, 0.25, 0.5, 0.75, 1].map(
      (t) => new THREE.Vector2(0.27 + Math.sin(t * Math.PI) * 0.06, t * h),
    ),
    10,
  );
  return [
    painted(staves.translate(x, y, z), WOOD),
    painted(
      new THREE.CylinderGeometry(0.27, 0.27, 0.02, 10).translate(x, y + h, z),
      WOOD_DARK,
    ),
    ...[0.12, h - 0.12].map((hy) =>
      painted(
        new THREE.CylinderGeometry(0.315, 0.315, 0.05, 10).translate(
          x,
          y + hy,
          z,
        ),
        IRON,
      ),
    ),
  ];
}

/** A clay pot with a leafy plant in it, and a few blossoms. */
function pot(x: number, z: number, s: number, seed: number) {
  const rand = mulberry32(seed);
  const blossom = ["#e86fa8", "#f2d03b", "#f4f1ea", "#9b86f0"][
    Math.floor(rand() * 4)
  ];
  const parts = [
    painted(
      new THREE.CylinderGeometry(0.2 * s, 0.14 * s, 0.32 * s, 8).translate(
        x,
        0.16 * s,
        z,
      ),
      TERRACOTTA,
    ),
    painted(
      new THREE.IcosahedronGeometry(0.22 * s, 1)
        .scale(1, 0.8, 1)
        .translate(x, 0.42 * s, z),
      LEAF,
    ),
  ];
  for (let i = 0; i < 4; i++) {
    const a = rand() * Math.PI * 2;
    parts.push(
      painted(
        new THREE.OctahedronGeometry(0.06 * s, 0).translate(
          x + Math.cos(a) * 0.15 * s,
          (0.5 + rand() * 0.08) * s,
          z + Math.sin(a) * 0.15 * s,
        ),
        blossom,
      ),
    );
  }
  return parts;
}

/** A crate `w` across and `h` high, standing at (x, y, z) and turned
 * `yaw`: boards, with a frame of battens round every side, a brace across
 * each of the four, and two more battens over the lid. */
function crate(
  [x, y, z]: [number, number, number],
  w: number,
  h: number,
  yaw: number,
) {
  /** How wide a batten is, and how far it stands out of the boards. */
  const b = 0.07;
  const out = 0.015;
  const half = w / 2;
  const parts = [
    painted(new THREE.BoxGeometry(w, h, w).translate(0, h / 2, 0), PLANK),
    // The lid's battens.
    ...[-1, 1].map((side) =>
      painted(
        new THREE.BoxGeometry(w + out * 2, out, b).translate(
          0,
          h + out / 2,
          side * (half - b / 2),
        ),
        WOOD_DARK,
      ),
    ),
  ];
  for (let side = 0; side < 4; side++) {
    // One side's frame and brace, made facing +z, then turned to its side.
    const face = [
      ...[b / 2, h - b / 2].map((at) =>
        new THREE.BoxGeometry(w + out * 2, b, out).translate(0, at, 0),
      ),
      ...[-1, 1].map((end) =>
        new THREE.BoxGeometry(b, h - b * 2, out).translate(
          end * (half - b / 2 + out),
          h / 2,
          0,
        ),
      ),
      new THREE.BoxGeometry(Math.hypot(w - b * 2, h - b * 2), b * 0.8, out)
        .rotateZ(Math.atan2(h - b * 2, w - b * 2) * (side % 2 ? 1 : -1))
        .translate(0, h / 2, 0),
    ];
    for (const g of face) {
      parts.push(
        painted(
          g.translate(0, 0, half + out / 2).rotateY((side * Math.PI) / 2),
          side % 2 ? WOOD_DARK : WOOD,
        ),
      );
    }
  }
  return parts.map((g) => g.rotateY(yaw).translate(x, y, z));
}

/** A shape coloured all over one colour and left smooth (its corners
 * shared, unlike `painted`'s), to merge with cloth. */
function tinted(g: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  g.deleteAttribute("uv");
  const c = new THREE.Color(hex);
  const colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

/** How many sides a sack is turned with, and how many points its outline
 * is eased through: round enough that, shaded smooth, it reads as cloth. */
const SACK_SIDES = 14;
const SACK_RINGS = 28;

/** Cloth round an outline of (radius, height) points, bottom to top: the
 * outline eased into a curve and turned, then worked out of round — it
 * sags in a few slow folds, each sack its own, and `ruffled` up it's
 * gathered into quick ones — and darker down in the folds. */
function cloth(
  outline: [number, number][],
  color: string,
  seed: number,
  ruffled = Number.POSITIVE_INFINITY,
): THREE.BufferGeometry {
  const curve = new THREE.SplineCurve(
    outline.map(([r, y]) => new THREE.Vector2(r, y)),
  );
  const turned = new THREE.LatheGeometry(
    // (The curve swings a hair past its ends: not through the axis, nor
    // the ground.)
    curve.getPoints(SACK_RINGS).map((p) => p.max(new THREE.Vector2(0, 0))),
    SACK_SIDES,
  );
  // Its seam welded, so it shades as one skin.
  turned.deleteAttribute("uv");
  turned.deleteAttribute("normal");
  const g = mergeVertices(turned);
  const rand = mulberry32(seed);
  const [p1, p2, p3, p4] = [rand(), rand(), rand(), rand()].map(
    (n) => n * Math.PI * 2,
  );
  const pos = g.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const base = new THREE.Color(color);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const a = Math.atan2(z, x);
    const gathered = Math.min(1, Math.max(0, (y - ruffled) / 0.06));
    const fold =
      0.07 * Math.sin(2 * a + p1 + y * 6) +
      0.04 * Math.sin(3 * a + p2 - y * 4) +
      0.03 * Math.sin(5 * a + p3 + y * 9) +
      0.16 * gathered * Math.sin(4 * a + p4);
    pos.setXYZ(i, x * (1 + fold), y, z * (1 + fold));
    c.copy(base)
      .multiplyScalar(1 + fold * 1.8)
      .toArray(colors, i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/** A sack's belly, from the ground up to its shoulders. */
const SACK_BELLY: [number, number][] = [
  [0, 0],
  [0.15, 0],
  [0.245, 0.035],
  [0.285, 0.12],
  [0.29, 0.22],
  [0.265, 0.32],
  [0.215, 0.4],
];
/** Where a tied sack's neck is: its twine there, its cloth gathered above. */
const SACK_NECK = 0.53;

/** A sack standing at (x, 0, z), `s` its size: a slumped belly drawn in at
 * the neck. Tied with twine, its top a ruffled tuft over the knot — or,
 * `open`, its mouth rolled back in a cuff round what it's heaped with. */
function sack(
  x: number,
  z: number,
  s: number,
  color: string,
  seed: number,
  open?: string,
): THREE.BufferGeometry[] {
  const parts = open
    ? [
        cloth(
          [
            ...SACK_BELLY,
            [0.2, 0.46],
            [0.205, 0.515],
            [0.225, 0.545],
            [0.25, 0.53],
            [0.25, 0.495],
            [0.232, 0.475],
          ],
          color,
          seed,
        ),
        tinted(
          new THREE.SphereGeometry(0.21, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2)
            .scale(1, 0.32, 1)
            .translate(0, 0.5, 0),
          open,
        ),
      ]
    : [
        cloth(
          [
            ...SACK_BELLY,
            [0.14, 0.46],
            [0.085, 0.5],
            [0.07, SACK_NECK],
            [0.085, 0.56],
            [0.13, 0.605],
            [0.155, 0.645],
            [0.12, 0.655],
            [0.05, 0.62],
            [0, 0.61],
          ],
          color,
          seed,
          SACK_NECK,
        ),
        tinted(
          new THREE.TorusGeometry(0.08, 0.017, 6, 14)
            .rotateX(Math.PI / 2)
            .translate(0, SACK_NECK, 0),
          TWINE,
        ),
      ];
  return parts.map((g) => g.scale(s, s, s).translate(x, 0, z));
}

/** A sack thrown down on its side, its tied end toward `yaw`. */
function lyingSack(
  [x, y, z]: [number, number, number],
  s: number,
  yaw: number,
  color: string,
  seed: number,
): THREE.BufferGeometry[] {
  return sack(0, 0, s, color, seed).map((g) =>
    g
      // Onto its side, its middle at the origin, and flattened by its own
      // weight.
      .translate(0, -0.3 * s, 0)
      .rotateX(Math.PI / 2)
      .scale(1, 0.7, 1)
      .rotateY(yaw)
      .translate(x, y, z),
  );
}

/** Sized against a stage-3 herzie (about 2.35 tall). */
const SIZE = 1.2;

/** A barrel. */
export function barrelGeometry(): THREE.BufferGeometry {
  return (mergeGeometries(barrel()) as THREE.BufferGeometry).scale(
    SIZE,
    SIZE,
    SIZE,
  );
}

/** Two crates: a big one, and a smaller one stacked askew on top of it. */
export function cratesGeometry(): THREE.BufferGeometry {
  return (
    mergeGeometries([
      ...crate([0, 0, 0], 0.62, 0.52, 0),
      ...crate([0.05, 0.535, -0.04], 0.42, 0.36, 0.5),
    ]) as THREE.BufferGeometry
  ).scale(SIZE, SIZE, SIZE);
}

/** Bags of goods: two sacks standing, one of them open and heaped with
 * grain, and a third thrown down in front of them. Smooth, not facets:
 * draw it with a material that isn't flat-shaded. */
export function bagsGeometry(): THREE.BufferGeometry {
  return (
    mergeGeometries([
      ...sack(-0.2, -0.08, 1, BURLAP, 5),
      ...sack(0.26, 0.02, 0.85, FLOUR_SACK, 11, GRAIN),
      ...lyingSack([0, 0.2, 0.3], 0.8, 1.9, BURLAP_DARK, 23),
    ]) as THREE.BufferGeometry
  ).scale(SIZE, SIZE, SIZE);
}

/** Three clay pots of flowers, big to small. */
export function potsGeometry(): THREE.BufferGeometry {
  return (
    mergeGeometries([
      ...pot(-0.25, 0, 1, 3),
      ...pot(0.2, 0.05, 0.8, 8),
      ...pot(0.02, 0.32, 0.65, 13),
    ]) as THREE.BufferGeometry
  ).scale(SIZE, SIZE, SIZE);
}
