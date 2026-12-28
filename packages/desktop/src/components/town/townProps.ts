import { mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ambient } from "./ambient";
import {
  cellCenter,
  facingAt,
  groundY,
  HEDGE,
  objectAt,
  type TownMap,
} from "./map";
import { painted } from "./parts";
import { POTION_STALL_SOLIDS } from "./potionStallPlan";
import { PRINCE_HOUSE_SOLIDS } from "./princeHousePlan";
import { BOAT_HALF } from "./waterProps";

// What dresses the gardens and the square: hedges, topiary, planters and
// arches; the fountain, the well, a cart, a cafe table, a piano and a
// signpost. Vertex-coloured shapes, each facing +z and standing at the
// origin, and what's solid about each. (See Props for where they go.)

type Shape = THREE.BufferGeometry;
type At = THREE.Vector3Tuple;

// --- Making shapes ---------------------------------------------------------------

/** A shape of one colour with every face flat, for wood, stone and
 * petals: next to the leaves, which are smooth, in one mesh. */
function faceted(g: Shape, hex: string): Shape {
  const out = painted(g, hex);
  out.computeVertexNormals();
  return out;
}

function box(size: At, at: At, hex: string): Shape {
  return faceted(new THREE.BoxGeometry(...size).translate(...at), hex);
}

/** A round post or drum, `top` and `bottom` its radii, standing on `at`. */
function drum(
  [top, bottom]: [number, number],
  h: number,
  at: At,
  hex: string,
  sides = 8,
): Shape {
  return faceted(
    new THREE.CylinderGeometry(top, bottom, h, sides).translate(
      at[0],
      at[1] + h / 2,
      at[2],
    ),
    hex,
  );
}

/** A beam from one point to another. */
function beam(from: At, to: At, thick: number, hex: string): Shape {
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const along = b.clone().sub(a);
  const g = new THREE.BoxGeometry(thick, along.length(), thick);
  g.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      along.clone().normalize(),
    ),
  );
  const mid = a.add(b).multiplyScalar(0.5);
  return faceted(g.translate(mid.x, mid.y, mid.z), hex);
}

/** Stone or clay turned on a wheel round an outline of (radius, height)
 * points, up the outside, over the top and down inside. Cut into blocks:
 * each side of each course its own tone. */
function turnedStone(
  outline: [number, number][],
  sides: number,
  hex: string,
  seed: number,
  /** How much the blocks differ. */
  mottle = 0.09,
): Shape {
  const g = faceted(
    new THREE.LatheGeometry(
      outline.map(([r, y]) => new THREE.Vector2(r, y)),
      sides,
    ),
    hex,
  );
  const color = g.attributes.color;
  const rand = mulberry32(seed);
  const tone = Array.from(
    { length: sides * (outline.length - 1) },
    () => 1 + (rand() - 0.5) * 2 * mottle,
  );
  // Six corners to a block.
  for (let i = 0; i < color.count; i++) {
    const k = tone[Math.floor(i / 6)];
    color.setXYZ(i, color.getX(i) * k, color.getY(i) * k, color.getZ(i) * k);
  }
  return g;
}

/** Clipped leaves, dark underneath to lit on top. */
const LEAF_DEEP = new THREE.Color("#1d4526");
const LEAF_MID = new THREE.Color("#3a7a38");
const LEAF_LIT = new THREE.Color("#78b256");

/** A clipped leaf face's colour: `up` how far it faces the sky (−1 to 1),
 * `fleck` a steady 0–1 of its own, so the clipping looks like leaves. */
function leafColor(up: number, fleck: number, out: THREE.Color): THREE.Color {
  const t = Math.min(1, Math.max(0, 0.42 + up * 0.26 + (fleck - 0.5) * 0.42));
  return t < 0.5
    ? out.lerpColors(LEAF_DEEP, LEAF_MID, t * 2)
    : out.lerpColors(LEAF_MID, LEAF_LIT, t * 2 - 1);
}

/** Leaves over a shape: kept smooth, a fleck of colour to each face. */
function leafy(g: Shape, seed: number): Shape {
  const out = painted(g, "#ffffff");
  const { color, normal } = out.attributes;
  const rand = mulberry32(seed);
  const c = new THREE.Color();
  for (let i = 0; i < color.count; i += 3) {
    const up = (normal.getY(i) + normal.getY(i + 1) + normal.getY(i + 2)) / 3;
    leafColor(up, rand(), c);
    for (let k = 0; k < 3; k++) c.toArray(color.array, (i + k) * 3);
  }
  return out;
}

/** A ball of leaves. */
function leafBall(at: At, r: number, seed: number, squash = 1): Shape {
  return leafy(
    new THREE.IcosahedronGeometry(r, r > 0.3 ? 3 : 2)
      .scale(1, squash, 1)
      .translate(...at),
    seed,
  );
}

/** Marks a blossom, so it can nod in the wind, and draw in and drop as
 * the snow comes (see `inBloom`): its middle, and 1. */
function blossoming(g: Shape, [x, y, z]: At): Shape {
  const n = g.attributes.position.count;
  g.setAttribute(
    "bloom",
    new THREE.Float32BufferAttribute(
      Array.from({ length: n * 4 }, (_, i) => [x, y, z, 1][i % 4]),
      4,
    ),
  );
  return g;
}

/** A blossom you can count from across the square: a ruff of petals and a
 * pale or golden eye, facing `out`. */
function blossom(
  at: At,
  r: number,
  petals: string,
  eye: string,
  out: At = [0, 1, 0],
): Shape[] {
  const face = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(...out).normalize(),
  );
  return [
    faceted(new THREE.ConeGeometry(r, r * 0.8, 6).rotateX(Math.PI), petals),
    faceted(
      new THREE.OctahedronGeometry(r * 0.45).translate(0, r * 0.42, 0),
      eye,
    ),
  ].map((g) => blossoming(g.applyQuaternion(face).translate(...at), at));
}

/** Shapes as one, for a material that's `inBloom`: those that aren't
 * blossoms are marked so. */
function planted(parts: Shape[]): Shape {
  for (const g of parts) {
    if (g.attributes.bloom) continue;
    g.setAttribute(
      "bloom",
      new THREE.BufferAttribute(
        new Float32Array(g.attributes.position.count * 4),
        4,
      ),
    );
  }
  return mergeGeometries(parts) as Shape;
}

/** Blossoms (see `blossoming`) nod in the breeze, and are gone under the
 * snow: each shrinks into the leaves as winter comes on, and opens out of
 * them again in spring. */
export function inBloom<M extends THREE.Material>(material: M): M {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uTime = ambient.uTime;
    shader.uniforms.uBare = ambient.uBare;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec4 bloom;
uniform float uTime;
uniform float uBare;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
if ( bloom.w > 0.0 ) {
  transformed = mix( transformed, bloom.xyz, smoothstep( 0.2, 0.9, uBare ) );
  float nod = dot( bloom.xyz, vec3( 3.1, 1.7, 4.3 ) );
  transformed.xz += 0.03 * vec2( sin( uTime * 1.6 + nod ), sin( uTime * 1.3 + nod * 1.7 ) );
}`,
      );
  };
  material.customProgramCacheKey = () => `${key()}:inBloom`;
  return material;
}

// --- What's solid -----------------------------------------------------------------

/** Something you can't walk through, about a thing's middle and turned with
 * it: a round one, or a box `w` wide and `d` deep. */
export type Solid =
  | { x: number; z: number; r: number }
  | { x: number; z: number; w: number; d: number };

/** The arch's posts stand this far out from its middle. */
const ARCH_POST = 0.95;

/** What's solid about each thing, by its map char. (The boat too: the
 * water keeps you off it, but the ice won't.) */
export const SOLIDS: Record<string, Solid[]> = {
  w: [{ x: 0, z: 0, w: BOAT_HALF.beam * 2, d: BOAT_HALF.length * 1.8 }],
  y: [{ x: 0, z: 0, r: 0.38 }],
  P: [{ x: 0, z: 0, w: 1, d: 0.5 }],
  a: [-1, 1].map((side) => ({ x: side * ARCH_POST, z: 0, w: 0.3, d: 0.66 })),
  f: [{ x: 0, z: 0, r: 1.25 }],
  W: [{ x: 0, z: 0, r: 0.74 }],
  t: [{ x: 0, z: 0, w: 1.05, d: 1.95 }],
  u: [
    { x: 0, z: 0, r: 0.5 },
    { x: 0, z: 0.82, r: 0.27 },
    { x: 0, z: -0.82, r: 0.27 },
  ],
  n: [
    { x: 0, z: -0.12, w: 1.6, d: 0.82 },
    { x: 0, z: 0.72, r: 0.25 },
  ],
  i: [{ x: 0, z: 0, r: 0.22 }],
  V: POTION_STALL_SOLIDS,
  E: PRINCE_HOUSE_SOLIDS,
};

// --- Hedges ------------------------------------------------------------------------

/** How high a hedge is clipped. */
export const HEDGE_HEIGHT = 0.9;
/** A cell of hedge is laid out in this many squares a side... */
const HEDGE_GRID = 6;
/** ...the hedge itself being all but this many at either side. */
const HEDGE_INSET = 1;
/** Half a hedge's thickness. */
export const HEDGE_HALF = 0.5 - HEDGE_INSET / HEDGE_GRID;
/** How far its top edges are clipped back. */
const HEDGE_BEVEL = 0.07;

/** Which sides of a cell of hedge its neighbours carry on from. */
export type HedgeJoins = { n: boolean; e: boolean; s: boolean; w: boolean };

export function hedgeJoins(map: TownMap, col: number, row: number): HedgeJoins {
  return {
    n: objectAt(map, col, row - 1) === HEDGE,
    e: objectAt(map, col + 1, row) === HEDGE,
    s: objectAt(map, col, row + 1) === HEDGE,
    w: objectAt(map, col - 1, row) === HEDGE,
  };
}

/** Whether a hedge stands by itself: it can be turned. (One in a line
 * runs the way the line does.) */
export function standsAlone(j: HedgeJoins): boolean {
  return !(j.n || j.e || j.s || j.w);
}

/** Every cell of hedge on the map. */
export function hedgesOf(map: TownMap): [col: number, row: number][] {
  const out: [number, number][] = [];
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      if (objectAt(map, col, row) === HEDGE) out.push([col, row]);
    }
  }
  return out;
}

/** The squares of a cell (HEDGE_GRID a side) its hedge covers: a block in
 * the middle, an arm out to each side it's joined on, and the corner
 * between two arms where the hedge is planted solid. */
export function hedgeCovers(
  map: TownMap,
  col: number,
  row: number,
  i: number,
  j: number,
): boolean {
  if (objectAt(map, col, row) !== HEDGE) return false;
  const last = HEDGE_GRID - 1 - HEDGE_INSET;
  const dc = i < HEDGE_INSET ? -1 : i > last ? 1 : 0;
  const dr = j < HEDGE_INSET ? -1 : j > last ? 1 : 0;
  const hedge = (c: number, r: number) =>
    objectAt(map, col + c, row + r) === HEDGE;
  return (
    (dc === 0 || hedge(dc, 0)) &&
    (dr === 0 || hedge(0, dr)) &&
    (dc === 0 || dr === 0 || hedge(dc, dr))
  );
}

/** Every hedge on the map as one mesh: clipped flat on top with its edges
 * taken off, running on from cell to cell without a seam, and following
 * the ground up and down. Null: there are none. */
export function hedgeGeometry(map: TownMap): Shape | null {
  const cells = hedgesOf(map);
  if (cells.length === 0) return null;
  const position: number[] = [];
  const color: number[] = [];
  const half = map.size / 2;
  const step = 1 / HEDGE_GRID;
  const c = new THREE.Color();
  /** Whether a square of the whole map's grid is hedge. */
  const covered = (u: number, v: number) => {
    const [col, row] = [Math.floor(u / HEDGE_GRID), Math.floor(v / HEDGE_GRID)];
    return hedgeCovers(
      map,
      col,
      row,
      u - col * HEDGE_GRID,
      v - row * HEDGE_GRID,
    );
  };
  // Where the hedge being laid turns, if it stands alone.
  let turn = 0;
  let [cx, cz] = [0, 0];
  /** A corner of the grid at a height, in the world: nudged a little, the
   * same for every face that meets there, so the clipping isn't perfect. */
  const corner = (u: number, v: number, h: number, inX = 0, inZ = 0): At => {
    const k = mulberry32(u * 7919 + v * 104729 + Math.round(h * 100) * 31);
    const rough = h > 0 ? 0.035 : 0;
    const x = u * step - half + inX + (k() - 0.5) * rough;
    const z = v * step - half + inZ + (k() - 0.5) * rough;
    const [dx, dz] = [x - cx, z - cz];
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const [wx, wz] = [cx + dx * cos + dz * sin, cz + dz * cos - dx * sin];
    return [wx, groundY(map, wx, wz) + h + (k() - 0.5) * rough, wz];
  };
  const quad = (a: At, b: At, d: At, e: At, up: number, seed: number) => {
    const rand = mulberry32(seed);
    for (const tri of [
      [a, b, d],
      [a, d, e],
    ]) {
      leafColor(up, rand(), c);
      for (const p of tri) {
        position.push(...p);
        color.push(c.r, c.g, c.b);
      }
    }
  };
  /** How far in the top's edge is from the hedge's side, at a corner of
   * the grid: away from whatever squares round it are bare. */
  const inset = (u: number, v: number): [number, number] => {
    const [a, b, d, e] = [
      covered(u - 1, v - 1),
      covered(u, v - 1),
      covered(u - 1, v),
      covered(u, v),
    ].map(Number);
    const [x, z] = [b + e - a - d, d + e - a - b];
    return [Math.sign(x) * HEDGE_BEVEL, Math.sign(z) * HEDGE_BEVEL];
  };
  const shoulder = HEDGE_HEIGHT - HEDGE_BEVEL;
  /** The heights a side is cut at: more of them, more leaves. */
  const courses = [-0.1, 0.14, 0.34, 0.54, 0.7, shoulder];
  for (const [col, row] of cells) {
    [cx, cz] = cellCenter(map, col, row);
    turn = standsAlone(hedgeJoins(map, col, row))
      ? (facingAt(map, col, row) ?? 0)
      : 0;
    for (let j = 0; j < HEDGE_GRID; j++) {
      for (let i = 0; i < HEDGE_GRID; i++) {
        const [u, v] = [col * HEDGE_GRID + i, row * HEDGE_GRID + j];
        if (!covered(u, v)) continue;
        const seed = u * 6151 + v * 24593;
        const top = (du: number, dv: number) =>
          corner(u + du, v + dv, HEDGE_HEIGHT, ...inset(u + du, v + dv));
        quad(top(0, 0), top(0, 1), top(1, 1), top(1, 0), 0.9, seed);
        // A side wherever the next square's bare: up it, then the bevel.
        for (const [k, [du, dv, u0, v0, u1, v1]] of [
          [0, -1, 1, 0, 0, 0],
          [1, 0, 1, 1, 1, 0],
          [0, 1, 0, 1, 1, 1],
          [-1, 0, 0, 0, 0, 1],
        ].entries()) {
          if (covered(u + du, v + dv)) continue;
          const side = seed + (k + 1) * 389;
          for (let y = 0; y + 1 < courses.length; y++) {
            const [h0, h1] = [courses[y], courses[y + 1]];
            quad(
              corner(u + u0, v + v0, h0),
              corner(u + u1, v + v1, h0),
              corner(u + u1, v + v1, h1),
              corner(u + u0, v + v0, h1),
              // Darker toward the ground.
              -0.75 + h1 * 0.75,
              side + y * 17,
            );
          }
          quad(
            corner(u + u0, v + v0, shoulder),
            corner(u + u1, v + v1, shoulder),
            top(u1, v1),
            top(u0, v0),
            1.05,
            side + 311,
          );
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  g.computeVertexNormals();
  return g;
}

/** A length of hedge as a wall: its middle, its size, and how it's turned. */
export type HedgeWall = {
  x: number;
  z: number;
  w: number;
  d: number;
  yaw: number;
};

/** What's solid of the hedges: a wall per straight run, end to end, so
 * nothing catches where two cells meet. */
export function hedgeWalls(map: TownMap): HedgeWall[] {
  const out: HedgeWall[] = [];
  for (const [col, row] of hedgesOf(map)) {
    const j = hedgeJoins(map, col, row);
    const [x, z] = cellCenter(map, col, row);
    const thick = HEDGE_HALF * 2;
    if (standsAlone(j)) {
      const yaw = facingAt(map, col, row) ?? 0;
      out.push({ x, z, w: thick, d: thick, yaw });
      continue;
    }
    // Each run once, from its first cell.
    if (j.e && !j.w) {
      let n = 1;
      while (objectAt(map, col + n, row) === HEDGE) n++;
      const w = n - 1 + thick;
      out.push({ x: x + (n - 1) / 2, z, w, d: thick, yaw: 0 });
    }
    if (j.s && !j.n) {
      let n = 1;
      while (objectAt(map, col, row + n) === HEDGE) n++;
      const d = n - 1 + thick;
      out.push({ x, z: z + (n - 1) / 2, w: thick, d, yaw: 0 });
    }
  }
  return out;
}

// --- The garden -----------------------------------------------------------------------

const TERRACOTTA = "#c0663a";
const TERRACOTTA_RIM = "#d17a4a";
const STONE = "#b7afa0";
const STONE_DARK = "#8f887c";
const EARTH = "#4a3626";
const BARK = "#6b4a30";
const WOOD = "#a8743f";
const WOOD_DARK = "#6e4a2a";
const WOOD_LIGHT = "#c79a5e";
const IRON = "#2f3138";
const CREAM = "#f3e9d4";

/** A round clay pot, 0.44 high, its earth in it. */
function clayPot(): Shape[] {
  return [
    drum([0.29, 0.21], 0.34, [0, 0, 0], TERRACOTTA, 10),
    drum([0.34, 0.34], 0.11, [0, 0.33, 0], TERRACOTTA_RIM, 10),
    drum([0.27, 0.27], 0.02, [0, 0.43, 0], EARTH, 10),
  ];
}
/** A square stone tub, 0.44 high, on a foot. */
function stoneTub(): Shape[] {
  return [
    box([0.52, 0.1, 0.52], [0, 0.05, 0], STONE_DARK),
    box([0.56, 0.26, 0.56], [0, 0.22, 0], STONE),
    box([0.68, 0.1, 0.68], [0, 0.39, 0], "#c9c2b2"),
    box([0.52, 0.02, 0.52], [0, 0.445, 0], EARTH),
  ];
}

/** A spiral of leaves, winding up to a point: one thick coil, tapering. */
function leafSpiral(seed: number): Shape {
  const [TURNS, RINGS, SIDES] = [3.1, 54, 7];
  const at = (t: number) => {
    const a = t * TURNS * Math.PI * 2;
    const r = 0.23 * (1 - t) ** 0.8;
    return new THREE.Vector3(Math.cos(a) * r, 0.66 + t * 1.2, Math.sin(a) * r);
  };
  const points = Array.from({ length: RINGS + 1 }, (_, i) => at(i / RINGS));
  const tube = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points),
    RINGS,
    1,
    SIDES,
  );
  // Each ring drawn in to its own thickness.
  const pos = tube.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const ring = Math.floor(i / (SIDES + 1));
    const t = ring / RINGS;
    const mid = tube.parameters.path.getPointAt(t);
    const thick = ring === 0 || ring === RINGS ? 0.01 : 0.215 * (1 - t) + 0.05;
    v.fromBufferAttribute(pos, i).sub(mid).multiplyScalar(thick).add(mid);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  return leafy(tube, seed);
}

/** The topiaries: a ball on a stem, a spiral, two balls and a tuft, and a
 * clipped cone; in clay pots and stone tubs. */
export function topiaryGeometries(): Shape[] {
  const stem = (h: number) => drum([0.045, 0.06], h, [0, 0.42, 0], BARK, 6);
  return [
    planted([...clayPot(), stem(0.6), leafBall([0, 1.32, 0], 0.46, 31)]),
    planted([...stoneTub(), stem(0.7), leafSpiral(37)]),
    planted([
      ...clayPot(),
      stem(1.3),
      leafBall([0, 0.86, 0], 0.4, 41),
      leafBall([0, 1.5, 0], 0.28, 43),
      leafBall([0, 1.89, 0], 0.15, 47),
    ]),
    planted([
      ...stoneTub(),
      leafy(new THREE.ConeGeometry(0.4, 1.45, 14, 9).translate(0, 1.2, 0), 53),
    ]),
  ];
}

/** The flowers planted together: colours that go. Two sorts of petals and
 * their eyes. */
const BEDS: [petals: string, eye: string][][] = [
  [
    ["#ef6f9f", "#ffe3ec"],
    ["#fbf3ea", "#f2c23c"],
  ],
  [
    ["#f5c53a", "#a8582a"],
    ["#8f78e6", "#f7e9b0"],
  ],
  [
    ["#e2503c", "#ffd166"],
    ["#fbf3ea", "#f2c23c"],
  ],
  [
    ["#f59a4a", "#7a3a22"],
    ["#ef6f9f", "#ffe3ec"],
  ],
];

/** A mound of leaves in a flower box `w` by `d`, thick with blossoms. */
function flowerbed(
  w: number,
  d: number,
  y: number,
  bed: [string, string][],
  n: number,
  seed: number,
): Shape[] {
  const rand = mulberry32(seed);
  const lumps = Math.max(2, Math.round(w / 0.24));
  const parts = Array.from({ length: lumps }, (_, i) =>
    leafBall(
      [((i + 0.5) / lumps - 0.5) * w, y, (rand() - 0.5) * 0.06],
      0.19 + rand() * 0.05,
      seed + i,
      0.95,
    ).scale(1, 1, d / 0.42),
  );
  for (let i = 0; i < n; i++) {
    // Spread along the box, some to the front, some to the back.
    const x = ((i + 0.5) / n - 0.5) * (w + 0.06);
    const out = ((i * 0.618) % 1) * 2 - 1;
    const z = out * d * 0.52;
    const at: At = [x, y + 0.18 - out * out * 0.13 + rand() * 0.04, z];
    const [petals, eye] = bed[i % bed.length];
    parts.push(
      ...blossom(at, 0.09 + rand() * 0.03, petals, eye, [
        x * 0.3,
        1,
        out * 1.1,
      ]),
    );
  }
  return parts;
}

/** Flower boxes a cell long, to stand in rows: a wooden one for each of
 * the BEDS, then a stone one for each. */
export function planterGeometries(): Shape[] {
  return [true, false].flatMap((wooden) =>
    BEDS.map((bed, i) => planter(wooden, bed, 61 + i * 7)),
  );
}

function planter(
  wooden: boolean,
  bed: [string, string][],
  seed: number,
): Shape {
  const trough = wooden
    ? [
        ...[0.13, 0.31].map((y, k) =>
          box([0.96, 0.17, 0.44], [0, y, 0], k ? WOOD : "#9a6a3a"),
        ),
        ...[-0.45, 0.45].map((x) =>
          box([0.08, 0.42, 0.5], [x, 0.21, 0], WOOD_DARK),
        ),
        box([0.86, 0.02, 0.38], [0, 0.4, 0], EARTH),
      ]
    : [
        box([0.94, 0.08, 0.42], [0, 0.04, 0], STONE_DARK),
        box([0.9, 0.26, 0.38], [0, 0.2, 0], STONE),
        box([1, 0.09, 0.5], [0, 0.36, 0], "#c9c2b2"),
      ];
  return planted([...trough, ...flowerbed(0.86, 0.4, 0.46, bed, 17, seed)]);
}

/** The arch: how far its sides stand out, the height its curve springs
 * from, and how far apart its front and back hoops are. */
const ARCH_OUT = 0.9;
const ARCH_SPRING = 1.55;
const ARCH_DEEP = 0.27;

/** A garden arch, its way through along z: two white hoops with rungs
 * between, and roses climbing over it, heavier up one side. */
function arch(bed: [string, string][], seed: number): Shape {
  const rand = mulberry32(seed);
  const paint = "#efe9dc";
  /** A point on the hoop, `t` from one foot (0) over to the other (1),
   * `out` past it. */
  const legs = ARCH_SPRING / (ARCH_SPRING * 2 + Math.PI * ARCH_OUT);
  const hoop = (t: number, out: number): [number, number] => {
    if (t < legs) return [-ARCH_OUT - out, (t / legs) * ARCH_SPRING];
    if (t > 1 - legs) {
      return [ARCH_OUT + out, ((1 - t) / legs) * ARCH_SPRING];
    }
    const a = Math.PI * (1 - (t - legs) / (1 - legs * 2));
    const r = ARCH_OUT + out;
    return [Math.cos(a) * r, ARCH_SPRING + Math.sin(a) * r];
  };
  const parts: Shape[] = [];
  for (const z of [-ARCH_DEEP, ARCH_DEEP]) {
    for (const side of [-1, 1]) {
      parts.push(
        box(
          [0.1, ARCH_SPRING + 0.1, 0.1],
          [side * ARCH_OUT, ARCH_SPRING / 2 - 0.05, z],
          paint,
        ),
      );
    }
    const N = 10;
    for (let i = 0; i < N; i++) {
      const [x0, y0] = hoop(legs + ((1 - legs * 2) * i) / N, 0);
      const [x1, y1] = hoop(legs + ((1 - legs * 2) * (i + 1)) / N, 0);
      parts.push(beam([x0, y0, z], [x1, y1, z], 0.1, paint));
    }
  }
  const RUNGS = 15;
  for (let i = 0; i < RUNGS; i++) {
    const [x, y] = hoop((i + 0.7) / (RUNGS + 0.4), 0);
    parts.push(box([0.065, 0.065, ARCH_DEEP * 2], [x, y, 0], "#d9d2c2"));
  }
  // The climber: lumps of leaves up one side, over, and part way down the
  // other, all outside the way through; then roses on their faces.
  const LUMPS = 24;
  for (let i = 0; i < LUMPS; i++) {
    const t = i / (LUMPS - 1);
    // Thick from the ground on the left and heaped over the top; thin
    // down the right, where the hoops show through.
    const s = 0.02 + t ** 1.1 * 0.96;
    const heap = 0.24 - t * 0.1 + 0.07 * Math.exp(-(((t - 0.42) / 0.12) ** 2));
    const r = heap * (0.72 + rand() * 0.62);
    const [x, y] = hoop(s, r * (0.45 + rand() * 0.35));
    const z = (i % 2 ? 1 : -1) * (0.05 + rand() * 0.17);
    parts.push(leafBall([x, Math.max(0.12, y), z], r, seed + i, 0.9));
    const roses = i % 3 === 2 ? 1 : 2;
    for (let k = 0; k < roses; k++) {
      const face = (i + k) % 2 ? 1 : -1;
      const [ox, oy] = hoop(
        s + (rand() - 0.5) * 0.04,
        r * (0.3 + rand() * 0.8),
      );
      const at: At = [
        ox,
        Math.max(0.25, oy + (rand() - 0.5) * 0.1),
        z + face * r * 0.82,
      ];
      const [petals, eye] = bed[(i + k * 2) % 5 === 0 ? 1 : 0];
      const [cx, cy] = [0, ARCH_SPRING * 0.6];
      parts.push(
        ...blossom(at, 0.1 + rand() * 0.035, petals, eye, [
          (ox - cx) * 0.6,
          (oy - cy) * 0.6,
          face * 1.4,
        ]),
      );
    }
  }
  // Its feet, in a little earth.
  for (const side of [-1, 1]) {
    parts.push(
      faceted(
        new THREE.IcosahedronGeometry(0.3, 0)
          .scale(0.75, 0.22, 1.35)
          .translate(side * ARCH_POST, 0.01, 0),
        EARTH,
      ),
    );
  }
  return planted(parts);
}

export function archGeometries(): Shape[] {
  return [
    arch(
      [
        ["#ef6f9f", "#ffd9e6"],
        ["#fbf3ea", "#f7d9a0"],
      ],
      71,
    ),
    arch(
      [
        ["#fbf3ea", "#f2c23c"],
        ["#f7a9bf", "#fff0f0"],
      ],
      83,
    ),
  ];
}

// --- The square -------------------------------------------------------------------------

/** The fountain's basins: how wide each one's water is, how high it lies,
 * and how wide it's falling by the time it reaches the one below. */
const POOL = { r: 0.99, y: 0.42 };
const FALLS = [
  { from: 0.56, y: 1.33, to: 0.72, foot: POOL.y },
  { from: 0.29, y: 1.93, to: 0.38, foot: 1.31 },
];

/** The fountain's stone: a round basin of blocks with a broad rim to sit
 * on, and two bowls on a turned stem in the middle of it, a finial on
 * top. */
export function fountainGeometry(): Shape {
  const pale = "#c4bcab";
  return mergeGeometries([
    turnedStone(
      [
        [1.24, -0.4],
        [1.24, 0.12],
        [1.13, 0.16],
        [1.13, 0.4],
        [1.25, 0.46],
        [1.25, 0.58],
        [0.97, 0.58],
        [0.97, 0.2],
      ],
      18,
      STONE,
      91,
    ),
    turnedStone(
      [
        [0.36, 0.2],
        [0.36, 0.52],
        [0.2, 0.62],
        [0.14, 0.95],
        [0.2, 1.08],
        [0.5, 1.22],
        [0.6, 1.3],
        [0.6, 1.37],
        [0.52, 1.37],
        [0.42, 1.24],
        [0.1, 1.22],
      ],
      14,
      pale,
      93,
      0.05,
    ),
    turnedStone(
      [
        [0.13, 1.2],
        [0.09, 1.68],
        [0.24, 1.84],
        [0.32, 1.92],
        [0.32, 1.97],
        [0.25, 1.97],
        [0.2, 1.88],
        [0.08, 1.88],
        [0.07, 2.02],
        [0.13, 2.12],
        [0.1, 2.26],
        [0.001, 2.36],
      ],
      10,
      pale,
      95,
      0.05,
    ),
  ]) as Shape;
}

/** The fountain's water: the pools lying in its basins, and the sheets
 * falling from bowl to bowl. `flow`: round it (0–1), down its fall (0–1),
 * and 1 where it falls (0 in a pool). */
export function fountainWaterGeometry(): Shape {
  const position: number[] = [];
  const flow: number[] = [];
  const quad = (corners: [At, At][]) => {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      position.push(...corners[k][0]);
      flow.push(...corners[k][1]);
    }
  };
  const round = (a: number, r: number, y: number): At => [
    Math.sin(a) * r,
    y,
    Math.cos(a) * r,
  ];
  const SIDES = 20;
  for (const [r, y] of [
    [POOL.r, POOL.y],
    [0.54, 1.34],
    [0.27, 1.94],
  ]) {
    for (let i = 0; i < SIDES; i++) {
      const [a, b] = [i, i + 1].map((k) => (k / SIDES) * Math.PI * 2);
      const still: At = [0, 0, 0];
      quad([
        [round(a, r, y), still],
        [round(b, r, y), still],
        [round(b, 0.05, y), still],
        [round(a, 0.05, y), still],
      ]);
    }
  }
  const DROPS = 5;
  for (const f of FALLS) {
    // Out over the lip and down: falling faster as it goes.
    const at = (i: number, v: number): [At, At] => {
      const u = i / SIDES;
      const r = f.from + (f.to - f.from) * Math.sqrt(v);
      const y = f.y + 0.06 + (f.foot - f.y - 0.06) * v;
      return [round(u * Math.PI * 2, r + 0.05, y), [u, v, 1]];
    };
    for (let i = 0; i < SIDES; i++) {
      for (let j = 0; j < DROPS; j++) {
        const [v0, v1] = [j / DROPS, (j + 1) / DROPS];
        quad([at(i, v1), at(i + 1, v1), at(i + 1, v0), at(i, v0)]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("flow", new THREE.Float32BufferAttribute(flow, 3));
  g.computeVertexNormals();
  return g;
}

/** The fountain's water: streaks running down the falls, foam where they
 * land and rings spreading from it, and at night the glow of a lamp under
 * it (`lit`: how lit the town's lights are). Frozen, the pools lie still
 * and the falls hang in icicles. */
export function fountainWaterMaterial(lit: {
  value: number;
}): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({
    color: "#4f9cc4",
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: ambient.uTime,
      uIce: ambient.uIce,
      uLit: lit,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec3 flow;
varying vec3 vFlow;
varying vec2 vPool;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
vFlow = flow;
vPool = position.xz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
uniform float uTime;
uniform float uIce;
uniform float uLit;
varying vec3 vFlow;
varying vec2 vPool;
float flowHash( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}
// Smooth noise that meets itself after \`wrap\` steps across.
float flowNoise( vec2 p, float wrap ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float x0 = mod( i.x, wrap );
  float x1 = mod( i.x + 1.0, wrap );
  return mix(
    mix( flowHash( vec2( x0, i.y ) ), flowHash( vec2( x1, i.y ) ), u.x ),
    mix( flowHash( vec2( x0, i.y + 1.0 ) ), flowHash( vec2( x1, i.y + 1.0 ) ), u.x ),
    u.y
  );
}`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
{
  bool frozen = uIce > 0.5;
  vec3 foam = vec3( 0.86, 0.94, 0.98 );
  vec3 ice = vec3( 0.66, 0.79, 0.89 );
  if ( vFlow.z > 0.5 ) {
    if ( frozen ) {
      // Icicles: a row of them, each its own length, tapering to a point.
      float n = 26.0;
      float k = mod( floor( vFlow.x * n ), n );
      float reach = 0.25 + 0.62 * flowHash( vec2( k, 3.0 ) );
      float across = abs( fract( vFlow.x * n ) - 0.5 ) * 2.0;
      if ( vFlow.y > reach * ( 1.0 - across * 0.85 ) ) discard;
      diffuseColor.rgb = mix( ice, vec3( 0.92, 0.96, 1.0 ), 1.0 - across );
      diffuseColor.a = 0.92;
    } else {
      // Streaks, stretching as they fall, broken up toward the foot.
      float fall = flowNoise( vec2( vFlow.x * 30.0, sqrt( vFlow.y ) * 2.4 - uTime * 1.9 ), 30.0 );
      float strand = flowNoise( vec2( vFlow.x * 18.0, 7.0 ), 18.0 );
      float body = smoothstep( 0.3, 0.55, fall * 0.65 + strand * 0.5 - vFlow.y * 0.1 );
      diffuseColor.rgb = mix( vec3( 0.42, 0.72, 0.88 ), foam, smoothstep( 0.45, 0.75, fall ) );
      diffuseColor.a = mix( 0.12, 0.85, body );
    }
  } else {
    float r = length( vPool );
    if ( frozen ) {
      float crack = 1.0 - smoothstep( 0.0, 0.05, abs( flowNoise( vPool * 3.0 + 20.0, 1000.0 ) - 0.5 ) );
      diffuseColor.rgb = mix( ice, vec3( 0.88, 0.93, 0.97 ), crack * 0.6 );
      diffuseColor.a = 0.97;
    } else {
      // Rings running out from where the falls land.
      float ring = sin( r * 26.0 - uTime * 4.0 ) * smoothstep( 1.0, 0.76, r ) * step( 0.7, r );
      diffuseColor.rgb += 0.1 * smoothstep( 0.3, 0.9, ring );
      float churn = flowNoise( vPool * 11.0 + vec2( uTime * 1.1, -uTime * 0.8 ), 1000.0 );
      float landing = 1.0 - smoothstep( 0.03, 0.15, abs( r - 0.77 ) );
      diffuseColor.rgb = mix( diffuseColor.rgb, foam, landing * smoothstep( 0.35, 0.6, churn ) );
      diffuseColor.a = 0.9;
    }
  }
}`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `#include <emissivemap_fragment>
// Lit from under: brightest round the stem, and at the foot of the falls.
float under = vFlow.z > 0.5 ? 0.25 + vFlow.y * 0.45 : 1.0 - smoothstep( 0.25, 1.0, length( vPool ) ) * 0.7;
totalEmissiveRadiance += diffuseColor.rgb * vec3( 0.75, 0.95, 1.0 ) * under * uLit * 0.6;`,
      );
  };
  m.customProgramCacheKey = () => "fountain-water";
  return m;
}

/** A well: a ring of stone with dark water down it, two posts carrying a
 * windlass and a little shingled roof, and a bucket on the rope. */
export function wellGeometry(): Shape {
  const rand = mulberry32(131);
  const parts = [
    turnedStone(
      [
        [0.7, -0.3],
        [0.7, 0.22],
        [0.67, 0.24],
        [0.69, 0.46],
        [0.66, 0.48],
        [0.74, 0.54],
        [0.74, 0.66],
        [0.48, 0.66],
        [0.48, 0.1],
      ],
      11,
      STONE,
      133,
      0.14,
    ),
    drum([0.5, 0.5], 0.02, [0, 0.24, 0], "#17293a", 11),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      box([0.13, 1.75, 0.15], [side * 0.62, 1.1, 0], WOOD_DARK),
      // Braces out to the eaves.
      beam([side * 0.62, 1.55, 0], [side * 0.62, 1.95, 0.42], 0.07, WOOD_DARK),
      beam([side * 0.62, 1.55, 0], [side * 0.62, 1.95, -0.42], 0.07, WOOD_DARK),
    );
  }
  // The windlass, its rope wound round it, and the crank.
  const across = (r: number, w: number, x: number, hex: string) =>
    faceted(
      new THREE.CylinderGeometry(r, r, w, 7)
        .rotateZ(Math.PI / 2)
        .translate(x, 1.42, 0),
      hex,
    );
  parts.push(
    across(0.07, 1.4, 0.02, WOOD),
    across(0.12, 0.36, 0, "#d8c08a"),
    box([0.05, 0.3, 0.06], [0.76, 1.3, 0], IRON),
    box([0.2, 0.06, 0.06], [0.85, 1.17, 0], IRON),
    // The rope, and the bucket hung on it.
    box([0.045, 0.42, 0.045], [0, 1.2, 0.1], "#d8c08a"),
    drum([0.17, 0.13], 0.27, [0, 0.72, 0.1], WOOD_LIGHT, 8),
    drum([0.178, 0.17], 0.05, [0, 0.9, 0.1], IRON, 8),
    drum([0.14, 0.14], 0.01, [0, 0.985, 0.1], "#3f86ad", 8),
  );
  // The roof: three courses of shingles a side, each lapping the one
  // below, and a ridge board.
  const [EAVE, RIDGE] = [1.86, 2.5];
  const [REACH, WIDE] = [0.68, 1.72];
  const pitch = Math.atan2(RIDGE - EAVE, REACH);
  const slope = Math.hypot(RIDGE - EAVE, REACH);
  const tiles = ["#a8513f", "#96443a", "#b5604a", "#8a3d34"];
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const n = 6;
      for (let i = 0; i < n; i++) {
        const w = WIDE / n;
        const down = ((k + 0.5) / 3) * slope;
        parts.push(
          faceted(
            new THREE.BoxGeometry(w - 0.015, 0.06, slope / 3 + 0.08)
              .rotateX(0.1)
              .translate(
                (i + 0.5 - n / 2) * w + (k % 2 ? 0.04 : -0.02),
                0.03,
                down,
              )
              .rotateX(pitch)
              .rotateY(side > 0 ? 0 : Math.PI)
              .translate(0, RIDGE, 0),
            tiles[Math.floor(rand() * tiles.length)],
          ),
        );
      }
    }
  }
  parts.push(box([WIDE + 0.1, 0.09, 0.13], [0, RIDGE + 0.05, 0], WOOD_DARK));
  return mergeGeometries(parts) as Shape;
}

/** A cart's wheel, standing at `x`: a rim, a hub and its spokes. */
function wheel(x: number): Shape[] {
  const r = 0.4;
  return [
    faceted(
      new THREE.TorusGeometry(r, 0.05, 4, 14)
        .rotateY(Math.PI / 2)
        .translate(x, r + 0.04, 0),
      WOOD_DARK,
    ),
    faceted(
      new THREE.CylinderGeometry(0.09, 0.09, 0.14, 7)
        .rotateZ(Math.PI / 2)
        .translate(x, r + 0.04, 0),
      IRON,
    ),
    ...[0, 1, 2, 3].map((i) =>
      faceted(
        new THREE.BoxGeometry(0.05, r * 1.9, 0.06)
          .rotateX((i * Math.PI) / 4)
          .translate(x, r + 0.04, 0),
        WOOD_LIGHT,
      ),
    ),
  ];
}

/** How high the cart's boards are: its load is heaped on them. */
const CART_BED = 0.62;

/** The handcart, empty: a tray on two wheels, legs to rest on, and its two
 * handles out in front (+z). */
function emptyCart(body: string): Shape[] {
  const y = CART_BED;
  return [
    box([0.74, 0.07, 1.16], [0, y - 0.03, -0.3], WOOD),
    ...[-0.37, 0.37].map((x) =>
      box([0.06, 0.26, 1.2], [x, y + 0.11, -0.3], body),
    ),
    ...[-0.88, 0.28].map((z) => box([0.74, 0.24, 0.06], [0, y + 0.1, z], body)),
    ...[-1, 1].flatMap((side) => [
      // The shafts, running on past the tray into its handles.
      beam(
        [side * 0.3, y - 0.1, -0.85],
        [side * 0.3, y + 0.04, 0.95],
        0.08,
        WOOD_DARK,
      ),
      box([0.07, y - 0.1, 0.07], [side * 0.3, (y - 0.1) / 2, 0.42], WOOD_DARK),
    ]),
    faceted(
      new THREE.CylinderGeometry(0.04, 0.04, 1.0, 6).rotateZ(Math.PI / 2),
      IRON,
    ).translate(0, 0.44, -0.3),
    ...[-0.47, 0.47].flatMap((x) =>
      wheel(x).map((g) => g.translate(0, 0, -0.3)),
    ),
  ];
}

/** A smooth sack slumped on a cart, tied at the neck. */
function cartSack(at: At, s: number, hex: string): Shape[] {
  return [
    painted(
      new THREE.SphereGeometry(0.24 * s, 10, 7)
        .scale(1, 1.05, 0.95)
        .translate(at[0], at[1] + 0.22 * s, at[2]),
      hex,
    ),
    painted(
      new THREE.CylinderGeometry(0.1 * s, 0.05 * s, 0.13 * s, 7).translate(
        at[0],
        at[1] + 0.5 * s,
        at[2],
      ),
      hex,
    ),
    drum(
      [0.062 * s, 0.062 * s],
      0.04 * s,
      [at[0], at[1] + 0.42 * s, at[2]],
      "#6e5a3c",
      7,
    ),
  ];
}

/** The handcart's loads: vegetables, sacks, and flowers for market. */
export function cartGeometries(): Shape[] {
  const y = CART_BED;
  const rand = mulberry32(151);
  const ball = (at: At, r: number, hex: string, squash = 0.85) =>
    faceted(
      new THREE.IcosahedronGeometry(r, 1).scale(1, squash, 1).translate(...at),
      hex,
    );
  const pumpkin = (at: At, r: number) => [
    ball(at, r, "#e27a2c", 0.74),
    drum([0.02, 0.035], 0.12, [at[0], at[1] + r * 0.6, at[2]], "#5a6a2a", 5),
  ];
  const cabbage = (at: At, r: number) => [
    ball(at, r, "#7fb75a"),
    ball([at[0], at[1] + r * 0.28, at[2]], r * 0.8, "#b4d98a"),
  ];
  const carrot = (at: At, yaw: number) =>
    [
      faceted(
        new THREE.ConeGeometry(0.06, 0.36, 6)
          .rotateX(Math.PI / 2)
          .translate(0, 0, 0.16),
        "#ef8a30",
      ),
      faceted(
        new THREE.ConeGeometry(0.08, 0.2, 5)
          .rotateX(Math.PI / 2)
          .translate(0, 0, -0.1),
        "#5fa04a",
      ),
    ].map((g) => g.rotateY(yaw).translate(...at));
  const greens = [
    ...pumpkin([-0.14, y + 0.2, -0.66], 0.24),
    ...pumpkin([0.2, y + 0.16, -0.36], 0.18),
    ...cabbage([0.2, y + 0.17, -0.7], 0.16),
    ...cabbage([-0.2, y + 0.16, -0.26], 0.17),
    ...cabbage([0.02, y + 0.36, -0.48], 0.15),
    ...carrot([-0.08, y + 0.26, 0.02], 0.25),
    ...carrot([0.06, y + 0.27, 0.0], -0.2),
    ...carrot([0.2, y + 0.24, 0.04], 0.1),
    ...Array.from({ length: 5 }, (_, i) =>
      ball(
        [-0.24 + i * 0.12, y + 0.13 + (i % 2) * 0.05, 0.16 - (i % 2) * 0.08],
        0.075,
        "#d8402f",
        0.95,
      ),
    ),
  ];
  const sacks = [
    ...cartSack([-0.15, y, -0.64], 1, "#b89a68"),
    ...cartSack([0.17, y, -0.4], 1.05, "#d9cdb0"),
    ...cartSack([-0.14, y, -0.08], 0.92, "#a88a5a"),
    ...cartSack([0.2, y + 0.02, 0.08], 0.7, "#c9b080"),
  ];
  const flowers = [
    ...[-0.68, -0.32, 0.04].flatMap((z, i) => {
      const bed = BEDS[i === 1 ? 1 : i === 0 ? 0 : 2];
      return [
        ...flowerbed(0.62, 0.3, y + 0.24, bed, 8, 161 + i * 9).map((g) =>
          moved(g, 0, rand() * 0.05, z),
        ),
      ];
    }),
  ];
  return [
    planted([...emptyCart("#3f7d8c"), ...greens]),
    planted([...emptyCart("#b0523c"), ...sacks]),
    planted([...emptyCart("#e0a63c"), ...flowers]),
  ];
}

/** A shape moved, its blossoms' middles with it. */
function moved(g: Shape, x: number, y: number, z: number): Shape {
  const { bloom } = g.attributes;
  if (bloom) {
    for (let i = 0; i < bloom.count; i++) {
      bloom.setXYZ(i, bloom.getX(i) + x, bloom.getY(i) + y, bloom.getZ(i) + z);
    }
  }
  return g.translate(x, y, z);
}

/** Where the cafe table's lantern stands (its glass is lit apart: see
 * Props). */
export const TABLE_LANTERN: At = [0.17, 0.79, -0.12];

/** A cafe table: a round top on one leg, two chairs drawn up to it, cups
 * and a lantern on it, under a striped parasol. */
function cafe(stripe: string, seat: string): Shape {
  const top = 0.78;
  const parts = [
    drum([0.46, 0.46], 0.05, [0, top - 0.05, 0], CREAM, 14),
    drum([0.47, 0.44], 0.03, [0, top - 0.08, 0], stripe, 14),
    drum([0.05, 0.05], top - 0.1, [0, 0.04, 0], IRON, 6),
    drum([0.09, 0.26], 0.07, [0, 0, 0], IRON, 8),
    // The parasol's pole and its button.
    drum([0.035, 0.035], 2.25, [0, top, 0], WOOD_LIGHT, 6),
    drum([0.02, 0.07], 0.12, [0, 3.0, 0], stripe, 6),
  ];
  // The canopy: eight panels, striped, with a hanging edge.
  const [EDGE, PEAK, OUT] = [2.46, 3.02, 1.18];
  const panel = (i: number) => {
    const [a, b] = [i, i + 1].map((k) => ((k + 0.5) / 8) * Math.PI * 2);
    const at = (r: number, t: number, y: number): At => [
      Math.sin(t) * r,
      y,
      Math.cos(t) * r,
    ];
    const mid = (a + b) / 2;
    const g = new THREE.BufferGeometry();
    const faces = [
      [at(0.02, mid, PEAK), at(OUT, a, EDGE), at(OUT, b, EDGE)],
      // Seen from under.
      [
        at(0.02, mid, PEAK - 0.03),
        at(OUT, b, EDGE - 0.02),
        at(OUT, a, EDGE - 0.02),
      ],
      ...[1, -1].flatMap((way) => {
        const [p, q] = way > 0 ? [a, b] : [b, a];
        const r = OUT + (way > 0 ? 0.004 : -0.012);
        // A scallop: deepest in its middle.
        return [
          [at(r, p, EDGE), at(r, p, EDGE - 0.09), at(r, mid, EDGE - 0.17)],
          [at(r, p, EDGE), at(r, mid, EDGE - 0.17), at(r, q, EDGE)],
          [at(r, q, EDGE), at(r, mid, EDGE - 0.17), at(r, q, EDGE - 0.09)],
        ];
      }),
    ];
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(faces.flat(2), 3),
    );
    g.computeVertexNormals();
    return faceted(g, i % 2 ? CREAM : stripe);
  };
  for (let i = 0; i < 8; i++) parts.push(panel(i));
  // Cups on their saucers, a plate with a slice of cake, the lantern.
  for (const [x, z, drink] of [
    [-0.13, 0.25, "#6b4128"],
    [-0.14, -0.27, "#d9a05a"],
  ] as const) {
    parts.push(
      drum([0.12, 0.09], 0.025, [x, top, z], "#ffffff", 8),
      drum([0.075, 0.05], 0.1, [x, top + 0.02, z], stripe, 8),
      drum([0.058, 0.058], 0.01, [x, top + 0.115, z], drink, 8),
    );
  }
  const [lx, ly, lz] = TABLE_LANTERN;
  parts.push(
    drum([0.13, 0.1], 0.025, [0.2, top, 0.18], "#ffffff", 8),
    faceted(
      new THREE.CylinderGeometry(0.1, 0.1, 0.1, 3).translate(
        0.2,
        top + 0.075,
        0.18,
      ),
      "#f7c6d4",
    ),
    box([0.15, 0.03, 0.15], [lx, ly, lz], IRON),
    drum([0.02, 0.11], 0.08, [lx, ly + 0.2, lz], IRON, 4),
  );
  // The chairs: a round seat, a hooped back.
  for (const side of [-1, 1]) {
    const z = side * 0.82;
    parts.push(
      drum([0.24, 0.24], 0.06, [0, 0.44, z], seat, 10),
      ...[
        [-0.16, 0.15],
        [0.16, 0.15],
        [-0.16, -0.15],
        [0.16, -0.15],
      ].map(([x, d]) =>
        beam([x * 1.15, 0, z + d * 1.15], [x, 0.46, z + d], 0.05, IRON),
      ),
      faceted(
        new THREE.TorusGeometry(0.21, 0.032, 4, 10, Math.PI)
          .scale(1, 1.15, 1)
          .rotateX(side * 0.14)
          .translate(0, 0.74, z + side * 0.24),
        IRON,
      ),
      ...[-0.21, 0.21].map((x) =>
        beam(
          [x, 0.46, z + side * 0.17],
          [x, 0.76, z + side * 0.24],
          0.06,
          IRON,
        ),
      ),
      box([0.36, 0.13, 0.04], [0, 0.78, z + side * 0.24], seat),
    );
  }
  return mergeGeometries(parts) as Shape;
}

export function cafeGeometries(): Shape[] {
  return [cafe("#d9503f", "#d9503f"), cafe("#2f8f95", "#e0a63c")];
}

/** A note of music, about 0.3 tall, its middle at the origin: a head, a
 * stem and a flag — two of each beamed together, if `pair`. */
function note(pair: boolean, hex: string): Shape[] {
  const heads = pair ? [-0.1, 0.12] : [-0.05];
  return [
    ...heads.flatMap((x) => [
      faceted(
        new THREE.IcosahedronGeometry(0.075, 1)
          .scale(1.15, 0.85, 0.6)
          .rotateZ(0.35)
          .translate(x, -0.12, 0),
        hex,
      ),
      box([0.035, 0.28, 0.045], [x + 0.06, 0.02, 0], hex),
    ]),
    pair
      ? box([0.255, 0.065, 0.045], [0.07, 0.15, 0], hex)
      : faceted(
          new THREE.BoxGeometry(0.12, 0.055, 0.045)
            .rotateZ(-0.6)
            .translate(0.06, 0.12, 0),
          hex,
        ),
  ];
}

/** The top of the piano's lid. */
const PIANO_TOP = 1.36;

/** A street piano: an old upright painted all over in bright patches, its
 * keys toward +z, a round stool drawn up to them. */
export function pianoGeometry(): Shape {
  const body = "#2f8f95";
  const dark = "#226a72";
  const z = -0.18;
  const parts = [
    box([1.5, 1.22, 0.46], [0, 0.69, z], body),
    box([1.6, 0.08, 0.56], [0, PIANO_TOP - 0.04, z], "#e0a63c"),
    box([1.56, 0.1, 0.52], [0, 0.05, z], dark),
    // The sides, running out to hold the keys.
    ...[-0.74, 0.74].flatMap((x) => [
      box([0.1, 0.2, 0.74], [x, 0.72, z + 0.13], "#d9503f"),
      box([0.09, 0.64, 0.09], [x, 0.32, z + 0.43], "#e0a63c"),
    ]),
    box([1.4, 0.1, 0.32], [0, 0.65, z + 0.36], dark),
    // White keys as one slab, and the black ones in their twos and threes.
    box([1.36, 0.05, 0.25], [0, 0.725, z + 0.37], "#fffaf0"),
  ];
  const WHITES = 14;
  const key = 1.36 / WHITES;
  for (let i = 1; i < WHITES; i++) {
    const x = -0.68 + i * key;
    parts.push(box([0.014, 0.052, 0.25], [x, 0.7255, z + 0.371], "#b9b2a4"));
    // None between E and F, nor between B and C.
    if (i % 7 === 3 || i % 7 === 0) continue;
    parts.push(box([0.056, 0.04, 0.15], [x, 0.765, z + 0.32], "#26262e"));
  }
  // The front above the keys: three painted panels, a note on the middle
  // one; and the music stood open on its ledge.
  const front = z + 0.235;
  for (const [x, w, hex] of [
    [-0.49, 0.38, "#e0a63c"],
    [0, 0.5, "#f3e9d4"],
    [0.49, 0.38, "#d9503f"],
  ] as const) {
    parts.push(box([w, 0.36, 0.03], [x, 1.08, front], hex));
  }
  parts.push(
    ...note(true, "#26262e").map((g) =>
      g.scale(0.85, 0.85, 0.5).translate(-0.01, 1.08, front + 0.025),
    ),
    // Below the keys: a big sun and a stripe.
    box([1.3, 0.09, 0.03], [0, 0.2, front], "#ef7f9f"),
    faceted(
      new THREE.CylinderGeometry(0.16, 0.16, 0.03, 9)
        .rotateX(Math.PI / 2)
        .translate(0, 0.42, front),
      "#f5c53a",
    ),
    // Pedals.
    ...[-0.12, 0, 0.12].map((x) =>
      box([0.06, 0.03, 0.14], [x, 0.09, z + 0.3], "#e2b84c"),
    ),
  );
  // Its back's seen as often as its front: a sunrise over bright hills.
  const back = z - 0.24;
  const disc = (x: number, y: number, r: number, out: number, hex: string) => {
    const half = new THREE.CylinderGeometry(
      r,
      r,
      0.03,
      14,
      1,
      false,
      0,
      Math.PI,
    );
    return faceted(
      half
        .rotateY(-Math.PI / 2)
        .rotateX(-Math.PI / 2)
        .translate(x, y, back - out),
      hex,
    );
  };
  parts.push(
    box([1.32, 0.94, 0.03], [0, 0.73, back], "#f3e9d4"),
    disc(0.08, 0.52, 0.5, 0.015, "#ef7f9f"),
    disc(0.08, 0.52, 0.34, 0.03, "#f5c53a"),
    disc(-0.36, 0.27, 0.29, 0.045, "#3f86ad"),
    disc(0.28, 0.27, 0.37, 0.045, "#d9503f"),
    ...note(true, "#26262e").map((g) =>
      g.scale(0.8, 0.8, 0.5).translate(-0.45, 1.0, back - 0.025),
    ),
  );
  // Flowers painted on the sides, and a jar of real ones on top.
  for (const side of [-1, 1]) {
    for (const [y, dz, r, hex] of [
      [0.95, 0.03, 0.12, "#ef7f9f"],
      [0.5, -0.06, 0.15, "#f5c53a"],
      [1.12, -0.13, 0.07, "#f3e9d4"],
    ] as const) {
      parts.push(
        faceted(
          new THREE.CylinderGeometry(r, r, 0.02, 6)
            .rotateZ(Math.PI / 2)
            .translate(side * 0.755, y, z + dz),
          hex,
        ),
      );
    }
  }
  parts.push(
    drum([0.085, 0.07], 0.17, [0.5, PIANO_TOP, z], "#8fc4dc", 8),
    ...[
      [0, 0.32, 0.02, "#ef6f9f"],
      [-0.09, 0.26, 0.05, "#f5c53a"],
      [0.09, 0.27, -0.03, "#fbf3ea"],
      [0.03, 0.24, 0.1, "#d9503f"],
    ].map(([x, y, d, hex]) =>
      faceted(
        new THREE.OctahedronGeometry(0.085).translate(
          0.5 + (x as number),
          PIANO_TOP + (y as number),
          z + (d as number),
        ),
        hex as string,
      ),
    ),
    faceted(
      new THREE.IcosahedronGeometry(0.12, 0).translate(0.5, PIANO_TOP + 0.2, z),
      "#4f8a3f",
    ),
    // The stool.
    drum([0.24, 0.24], 0.1, [0, 0.46, 0.72], "#d9503f", 12),
    drum([0.22, 0.2], 0.05, [0, 0.41, 0.72], WOOD_DARK, 12),
    drum([0.05, 0.05], 0.36, [0, 0.06, 0.72], WOOD_DARK, 6),
    ...[0, 1, 2].map((i) => {
      const a = (i / 3) * Math.PI * 2;
      return beam(
        [0, 0.2, 0.72],
        [Math.sin(a) * 0.22, 0.02, 0.72 + Math.cos(a) * 0.22],
        0.06,
        WOOD_DARK,
      );
    }),
  );
  return mergeGeometries(parts) as Shape;
}

/** How many notes rise from the piano, one after another. */
const NOTES = 3;

/** The notes it plays by itself: each at the origin, `nth` which it is. */
export function pianoNotesGeometry(): Shape {
  const colors = ["#f5c53a", "#f3e9d4", "#ef7f9f"];
  return mergeGeometries(
    Array.from({ length: NOTES }, (_, i) =>
      note(i % 2 === 1, colors[i]).map((g) => {
        const n = g.attributes.position.count;
        return g.setAttribute(
          "nth",
          new THREE.BufferAttribute(new Float32Array(n).fill(i), 1),
        );
      }),
    ).flat(),
  ) as Shape;
}

/** Drifts the notes up out of the piano, swaying, one after another: only
 * while someone's near enough to hear it. */
export function driftingUp<M extends THREE.Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: ambient.uTime,
      uPlayer: ambient.uPlayer,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute float nth;
uniform float uTime;
uniform vec3 uPlayer;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
{
  vec2 at = ( modelMatrix * instanceMatrix[3] ).xz;
  float heard = smoothstep( 7.0, 4.5, distance( at, uPlayer.xz ) );
  float rise = fract( uTime * 0.2 + nth / ${NOTES.toFixed(1)} );
  float size = heard * smoothstep( 0.0, 0.18, rise ) * smoothstep( 1.0, 0.75, rise );
  float turn = sin( uTime * 0.9 + nth * 2.0 ) * 0.6;
  transformed.xz = mat2( cos( turn ), sin( turn ), -sin( turn ), cos( turn ) ) * transformed.xz;
  transformed = transformed * size + vec3(
    ( nth - 1.0 ) * 0.34 + sin( rise * 7.0 + nth * 2.1 ) * 0.14,
    1.5 + rise * 1.35,
    0.05
  );
}`,
      );
  };
  material.customProgramCacheKey = () => "piano-notes";
  return material;
}

/** A signpost: a post with a knob on top, and three boards pointing their
 * own ways, a stroke of paint on each where the words would be. */
export function signpostGeometry(): Shape {
  const parts = [
    drum([0.075, 0.095], 2.45, [0, 0, 0], WOOD_DARK, 7),
    faceted(
      new THREE.IcosahedronGeometry(0.12, 1).translate(0, 2.52, 0),
      "#d9503f",
    ),
    // Stones holding its foot.
    ...[0, 1, 2, 3, 4].map((i) => {
      const a = (i / 5) * Math.PI * 2 + 0.4;
      return faceted(
        new THREE.DodecahedronGeometry(0.13 + (i % 2) * 0.04, 0)
          .scale(1, 0.75, 1)
          .translate(Math.sin(a) * 0.17, 0.05, Math.cos(a) * 0.17),
        i % 2 ? STONE : STONE_DARK,
      );
    }),
  ];
  /** A board pointing along +x: a plank cut to a point. */
  const plank = (len: number, h: number) => {
    const s = new THREE.Shape();
    s.moveTo(-0.2, -h / 2);
    s.lineTo(len - 0.17, -h / 2);
    s.lineTo(len, 0);
    s.lineTo(len - 0.17, h / 2);
    s.lineTo(-0.2, h / 2);
    s.lineTo(-0.13, 0);
    return new THREE.ExtrudeGeometry(s, {
      depth: 0.07,
      bevelEnabled: false,
    }).translate(0, 0, 0.07);
  };
  for (const [y, yaw, tip, len, hex, ink] of [
    [2.14, 0.22, 0.05, 1.0, "#e9d6ae", "#7a5a3a"],
    [1.78, Math.PI - 0.35, -0.04, 0.92, "#d9a05a", "#6e4a2a"],
    [1.42, -0.62, -0.06, 0.84, "#8fbcc4", "#33606c"],
  ] as const) {
    const h = 0.28;
    // Painted on both faces: it's read from either side.
    const words = [0.045, 0.145].map((z) =>
      box([len * 0.52, 0.055, 0.02], [len * 0.36, 0, z + 0.01], ink),
    );
    for (const g of [faceted(plank(len, h), hex), ...words]) {
      parts.push(g.rotateZ(tip).rotateY(yaw).translate(0, y, 0));
    }
  }
  return mergeGeometries(parts) as Shape;
}
