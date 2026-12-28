import { mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ambient } from "./ambient";
import { blendsFlat, groundBlend } from "./groundBlend";
import {
  cellAt,
  cellCenter,
  EIGHTH,
  elevation,
  facingAt,
  hasHills,
  objectJitter,
  type TownMap,
  terrainAt,
  wetAtHeight,
} from "./map";
import { type Placed, painted } from "./parts";
import { SURFACE } from "./Water";

// What you paint on the water in the map editor: lilies, reeds, a rowing
// boat, a family of ducks. Their shapes (each at the origin, its waterline
// at y = 0, facing +z), how they ride the water, and where in their cell
// there's water enough for them.

type Shape = THREE.BufferGeometry;

// --- Riding the water -----------------------------------------------------------

/** How far the water's surface rises as it freezes (see Water's
 * ICE_RISE): what's caught in the ice goes up with it. */
const ICE_RISE = -SURFACE - 0.02;

/** How a thing rides the water. */
export type Afloat = {
  /** Bends with the ripples across it, like a leaf; else it rises and
   * falls whole, like a hull. */
  bends?: boolean;
  /** How far it turns this way and that, in radians. */
  turns?: number;
  /** How far it rolls from side to side, in radians. */
  rolls?: number;
};

/**
 * Make an instanced material float: up and down on the very ripples the
 * water's surface is drawn with (see Water), so it neither sinks nor
 * hovers, and turning and rolling a little, each thing out of step with
 * the next. Still, and held fast, once it's frozen over. Vertices with a
 * `petal` close up round it at night, as water lilies do.
 */
export function afloat<M extends THREE.Material>(
  material: M,
  { bends = false, turns = 0, rolls = 0 }: Afloat,
  petals = false,
): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: ambient.uTime,
      uIce: ambient.uIce,
      uNight: ambient.uNight,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
uniform float uTime;
uniform float uIce;
uniform float uNight;
${petals ? "attribute vec3 petal;" : ""}`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
float loose = 1.0 - uIce;
vec2 floatsAt = ( modelMatrix * instanceMatrix[3] ).xz;
float floatPhase = fract( sin( dot( floatsAt, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) * 6.2832;
${
  petals
    ? /* glsl */ `// Drawn in to the flower's middle, and up.
float shut = petal.z * smoothstep( 0.35, 0.85, uNight );
transformed.xz = mix( transformed.xz, petal.xy, shut * 0.62 );
transformed.y *= 1.0 + shut * 0.5;`
    : ""
}
float rollBy = ${rolls.toFixed(3)} * loose * sin( uTime * 0.95 + floatPhase );
float pitchBy = ${(rolls * 0.4).toFixed(3)} * loose * sin( uTime * 0.7 + floatPhase * 2.0 );
transformed.xy = mat2( cos( rollBy ), sin( rollBy ), -sin( rollBy ), cos( rollBy ) ) * transformed.xy;
transformed.yz = mat2( cos( pitchBy ), sin( pitchBy ), -sin( pitchBy ), cos( pitchBy ) ) * transformed.yz;
float turnBy = ${turns.toFixed(3)} * loose * sin( uTime * 0.27 + floatPhase );
transformed.xz = mat2( cos( turnBy ), sin( turnBy ), -sin( turnBy ), cos( turnBy ) ) * transformed.xz;`,
      )
      .replace(
        "#include <project_vertex>",
        /* glsl */ `vec4 mvPosition = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
vec2 rippleAt = ${bends ? "mvPosition.xz" : "floatsAt"};
mvPosition.y += loose * 0.032 * (
  sin( rippleAt.x * 1.7 + uTime * 1.3 ) + sin( rippleAt.y * 2.1 - uTime * 1.1 )
) + uIce * ${ICE_RISE.toFixed(3)};
mvPosition = viewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  material.customProgramCacheKey = () =>
    `afloat:${bends}:${turns}:${rolls}:${petals}`;
  return material;
}

/** Reeds go to straw as the leaves come down: their greens turned pale and
 * dry through late autumn, and all winter. Chained like `inSeason`; goes
 * inside it. */
export function driesOut<M extends THREE.Material>(material: M): M {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uBare = ambient.uBare;
    // (`uBare` itself is declared by inSeason.)
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <color_fragment>",
      /* glsl */ `#include <color_fragment>
{
  float fresh = smoothstep( 0.0, 0.03, diffuseColor.g - max( diffuseColor.r, diffuseColor.b ) );
  float lit = dot( diffuseColor.rgb, vec3( 0.3, 0.6, 0.1 ) );
  vec3 straw = vec3( 0.92, 0.66, 0.3 ) * ( 0.22 + lit * 1.5 );
  diffuseColor.rgb = mix( diffuseColor.rgb, straw, fresh * uBare );
}`,
    );
  };
  material.customProgramCacheKey = () => `${key()}:driesOut`;
  return material;
}

// --- Where there's water enough --------------------------------------------------

/** How deep the bed has to be for something to float over it. */
const AFLOAT_DEPTH = 0.1;
const AFLOAT_WET = wetAtHeight(SURFACE - AFLOAT_DEPTH);
/** The water's edge wanders off the cells it was painted in, so depth is
 * looked up at points this many to a unit. */
const SOUNDINGS = 8;

/** What's been sounded of a map: at points, and cell by cell, whether it's
 * open water from side to side, where there's no need to (1; -1: it isn't;
 * 0: not looked at yet). */
type Soundings = { taken: Map<number, boolean>; open: Int8Array };
const soundings = new WeakMap<TownMap, Soundings>();

/** Whether there's water enough to float on at (x, z), to the nearest
 * sounding. Each is taken once, and kept. */
export function floatsAt(map: TownMap, x: number, z: number): boolean {
  let known = soundings.get(map);
  if (!known) {
    known = { taken: new Map(), open: new Int8Array(map.size * map.size) };
    soundings.set(map, known);
  }
  const { taken, open } = known;
  const [col, row] = cellAt(map, x, z);
  if (terrainAt(map, col, row) === "~") {
    const cell = row * map.size + col;
    open[cell] ||= blendsFlat(map, col, row) ? 1 : -1;
    if (open[cell] === 1) return true;
  }
  const [i, j] = [Math.round(x * SOUNDINGS), Math.round(z * SOUNDINGS)];
  // The two as one number: no map's anywhere near this many across.
  const k = i * 1e5 + j;
  let deep = taken.get(k);
  if (deep === undefined) {
    deep = groundBlend(map, i / SOUNDINGS, j / SOUNDINGS).wet >= AFLOAT_WET;
    taken.set(k, deep);
  }
  return deep;
}

/** How far it's open water all round (x, z), up to `most`. */
export function waterRoom(
  map: TownMap,
  x: number,
  z: number,
  most: number,
): number {
  const step = 1 / SOUNDINGS;
  let room = 0;
  for (let r = 0; r <= most + 1e-6; r += step) {
    const n = Math.max(1, Math.ceil((r * Math.PI * 2) / (step * 2)));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      if (!floatsAt(map, x + Math.cos(a) * r, z + Math.sin(a) * r)) return room;
    }
    room = r;
  }
  return Math.min(room, most);
}

/** Tries at a better spot in a cell: its middle, then out toward each
 * side and corner. */
const SHIFTS = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
].map(([x, z]) => [x * 0.3, z * 0.3]);

/** Where in its cell something `reach` across from its middle floats
 * clear of the banks: at `first` if it does there, else the roomiest spot
 * near the middle. `room` is how much it has there, `reach` at most. */
function clearSpot(
  map: TownMap,
  col: number,
  row: number,
  reach: number,
  first?: { x: number; z: number },
): { x: number; z: number; room: number } {
  const [cx, cz] = cellCenter(map, col, row);
  let best = { x: cx, z: cz, room: -1 };
  const tries = SHIFTS.map(([dx, dz]) => ({ x: cx + dx, z: cz + dz }));
  for (const at of first ? [first, ...tries] : tries) {
    const room = waterRoom(map, at.x, at.z, reach);
    if (room > best.room) best = { ...at, room };
    if (room >= reach) break;
  }
  return best;
}

/** How a stream that runs downhill leans what floats on it. */
function lie(map: TownMap, x: number, z: number): Placed["tilt"] {
  if (!hasHills(map)) return undefined;
  const d = 0.5;
  const gx = elevation(map, x + d, z) - elevation(map, x - d, z);
  const gz = elevation(map, x, z + d) - elevation(map, x, z - d);
  return gx || gz ? [-Math.atan(gz), Math.atan(gx)] : undefined;
}

/** How far a cluster of lilies, and a clump of reeds, reach from their
 * middles. */
export const LILY_REACH = 0.7;
export const REED_REACH = 0.3;

/** A cluster of lilies' place in its cell: clear of the banks, and smaller
 * where there's little room. */
export function lilyPlace(map: TownMap, col: number, row: number): Placed {
  return plantPlace(map, col, row, LILY_REACH, 0.5);
}

/** A clump of reeds' place in its cell. */
export function reedPlace(map: TownMap, col: number, row: number): Placed {
  return plantPlace(map, col, row, REED_REACH, 0.75);
}

function plantPlace(
  map: TownMap,
  col: number,
  row: number,
  reach: number,
  least: number,
): Placed {
  const own = objectJitter(map, col, row);
  const { x, z, room } = clearSpot(map, col, row, reach * own.scale, own);
  return {
    x,
    y: elevation(map, x, z) + SURFACE,
    z,
    scale: Math.max(least, Math.min(own.scale, room / reach)),
    yaw: facingAt(map, col, row) ?? own.yaw,
    tilt: lie(map, x, z),
  };
}

/** Half the rowing boat's length and beam: what's solid. */
export const BOAT_HALF = { length: 1.3, beam: 0.55 };
/** The boat's outline, from its middle: what has to be afloat. */
const HULL = [
  [0, 1],
  [0.8, 0.55],
  [1, 0],
  [0.9, -0.7],
  [0, -1],
  [-0.9, -0.7],
  [-1, 0],
  [-0.8, 0.55],
].map(([x, z]) => [x * BOAT_HALF.beam, z * BOAT_HALF.length]);
/** How far it'll drift from its cell's middle to lie clear of a bank. */
const BOAT_DRIFT = [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75];

const boatCache = new WeakMap<TownMap, Map<number, Placed>>();

/** Where a rowing boat lies: as it was turned in the editor, else whichever
 * way there's water enough for it, drifted off a bank that's too near. */
export function boatPlace(map: TownMap, col: number, row: number): Placed {
  let places = boatCache.get(map);
  if (!places) {
    places = new Map();
    boatCache.set(map, places);
  }
  const k = row * map.size + col;
  const kept = places.get(k);
  if (kept) return kept;
  const [cx, cz] = cellCenter(map, col, row);
  const own = Math.round(objectJitter(map, col, row).yaw / EIGHTH);
  const turned = facingAt(map, col, row);
  const yaws =
    turned === undefined
      ? Array.from({ length: 4 }, (_, i) => ((own + i) % 8) * EIGHTH)
      : [turned];
  let best = { x: cx, z: cz, yaw: yaws[0], score: Number.NEGATIVE_INFINITY };
  for (const yaw of yaws) {
    const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
    for (const dx of BOAT_DRIFT) {
      for (const dz of BOAT_DRIFT) {
        const [x, z] = [cx + dx, cz + dz];
        const wet = HULL.filter(([hx, hz]) =>
          floatsAt(map, x + hx * cos + hz * sin, z + hz * cos - hx * sin),
        ).length;
        // Afloat above all; then no further from its cell than it needs.
        const score = wet - Math.hypot(dx, dz) * 0.5;
        if (score > best.score) best = { x, z, yaw, score };
      }
    }
  }
  const place: Placed = {
    x: best.x,
    y: elevation(map, best.x, best.z) + SURFACE,
    z: best.z,
    scale: 1,
    yaw: best.yaw,
    tilt: lie(map, best.x, best.z),
  };
  places.set(k, place);
  return place;
}

// --- Water lilies ----------------------------------------------------------------

/** A pad's leaf, darker to its edge, and one young and red. */
const PADS: [middle: string, edge: string][] = [
  ["#6dbb5e", "#3f8f47"],
  ["#5aa957", "#2f7a40"],
  ["#86c766", "#4c9a48"],
];
const YOUNG_PAD: [middle: string, edge: string] = ["#b98a52", "#8a4f3c"];
/** How wide the notch cut into a pad is. */
const NOTCH = 0.62;
/** How far a pad floats over the water's surface, so a ripple never
 * comes over it. */
const PAD_Y = 0.045;

/** Triangles of one mesh, each corner with its own colour. */
class Faces {
  readonly position: number[] = [];
  readonly color: number[] = [];
  add(corners: THREE.Vector3Tuple[], colors: THREE.Color[]) {
    for (const [i, p] of corners.entries()) {
      this.position.push(...p);
      const c = colors[i % colors.length];
      this.color.push(c.r, c.g, c.b);
    }
  }
  shape(): Shape {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(this.position, 3),
    );
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
    g.computeVertexNormals();
    return g;
  }
}

/** One round pad with its notch, its rim turned up a little, `yaw` where
 * the notch points. */
function pad(
  x: number,
  z: number,
  r: number,
  y: number,
  yaw: number,
  [middle, edge]: [string, string],
): Shape {
  const f = new Faces();
  const [light, dark] = [new THREE.Color(middle), new THREE.Color(edge)];
  const heart: THREE.Vector3Tuple = [x, y, z];
  const at = (a: number, k: number, up: number): THREE.Vector3Tuple => [
    x + Math.sin(a) * r * k,
    y + up,
    z + Math.cos(a) * r * k,
  ];
  const n = 13;
  const from = yaw + NOTCH / 2;
  const step = (Math.PI * 2 - NOTCH) / n;
  for (let i = 0; i < n; i++) {
    const [a, b] = [from + step * i, from + step * (i + 1)];
    f.add([heart, at(a, 0.78, 0), at(b, 0.78, 0)], [light]);
    const [ai, bi] = [at(a, 0.78, 0), at(b, 0.78, 0)];
    const [ao, bo] = [at(a, 1, 0.022), at(b, 1, 0.022)];
    f.add([ai, ao, bo], [dark]);
    f.add([ai, bo, bi], [dark]);
  }
  return f.shape();
}

/** Tells a flower's petals which flower's they are, so they can close
 * round its middle: (x, z) and 1. */
function closing(g: Shape, x: number, z: number, closes: 0 | 1): Shape {
  const n = g.attributes.position.count;
  g.setAttribute(
    "petal",
    new THREE.Float32BufferAttribute(
      Array.from({ length: n * 3 }, (_, i) => [x, z, closes][i % 3]),
      3,
    ),
  );
  return g;
}

/** An open flower: two rings of pointed petals round a yellow heart. */
function lilyFlower(
  x: number,
  z: number,
  s: number,
  [tip, base]: [string, string],
): Shape[] {
  const f = new Faces();
  const [outer, inner] = [new THREE.Color(tip), new THREE.Color(base)];
  const foot = PAD_Y + 0.03;
  for (const [n, reach, lift, turn] of [
    [8, 0.34, 0.13, 0],
    [6, 0.21, 0.26, 0.35],
  ]) {
    for (let i = 0; i < n; i++) {
      const a = turn + (i / n) * Math.PI * 2;
      const wide = 2.5 / n;
      const p = (at: number, out: number, up: number): THREE.Vector3Tuple => [
        x + Math.sin(at) * out * s,
        foot + up * s,
        z + Math.cos(at) * out * s,
      ];
      const root = p(a, 0.02, 0);
      const end = p(a, reach, lift);
      const mid = reach * 0.58;
      const [l, r] = [
        p(a - wide, mid, lift * 0.62),
        p(a + wide, mid, lift * 0.62),
      ];
      const keel = p(a, mid, lift * 0.35);
      f.add([root, l, keel, root, keel, r], [inner, outer, outer]);
      f.add([l, end, keel, keel, end, r], [outer]);
    }
  }
  return [
    closing(f.shape(), x, z, 1),
    closing(
      painted(
        new THREE.IcosahedronGeometry(0.085 * s, 0)
          .scale(1, 0.9, 1)
          .translate(x, foot + 0.11 * s, z),
        "#ffc93a",
      ),
      x,
      z,
      0,
    ),
  ];
}

/** A closed bud, standing on its stalk. */
function lilyBud(x: number, z: number, s: number, tip: string): Shape[] {
  return [
    painted(
      new THREE.CylinderGeometry(0.02 * s, 0.025 * s, 0.14 * s, 4).translate(
        x,
        0.07 * s,
        z,
      ),
      "#4c9a48",
    ),
    painted(
      new THREE.SphereGeometry(0.07 * s, 6, 4)
        .scale(1, 1.55, 1)
        .translate(x, 0.21 * s, z),
      tip,
    ),
    painted(
      new THREE.ConeGeometry(0.085 * s, 0.12 * s, 5)
        .rotateX(Math.PI)
        .translate(x, 0.16 * s, z),
      "#3f8f47",
    ),
  ].map((g) => closing(g, x, z, 0));
}

const WHITE: [string, string] = ["#fbf7f0", "#f4d3dc"];
const PINK: [string, string] = ["#f08fb4", "#fbdde6"];

/** One cluster: its pads (x, z, radius; a red young one where `young`),
 * its flowers and its bud. */
type Cluster = {
  pads: [x: number, z: number, r: number, young?: true][];
  flowers: [x: number, z: number, s: number, petals: [string, string]][];
  bud: [x: number, z: number, tip: string];
};
const CLUSTERS: Cluster[] = [
  {
    pads: [
      [-0.12, 0.08, 0.36],
      [0.34, -0.14, 0.27],
      [0.2, 0.37, 0.22],
      [-0.36, -0.32, 0.22],
      [0.04, -0.44, 0.17, true],
    ],
    flowers: [[0.1, 0.07, 1, WHITE]],
    bud: [-0.42, 0.34, PINK[0]],
  },
  {
    pads: [
      [0.17, 0.12, 0.38],
      [-0.33, 0.24, 0.26],
      [-0.2, -0.3, 0.28],
      [0.34, -0.4, 0.18],
      [-0.6, -0.08, 0.14, true],
    ],
    flowers: [
      [-0.08, -0.02, 0.95, PINK],
      [0.42, 0.34, 0.7, WHITE],
    ],
    bud: [0.13, -0.42, PINK[0]],
  },
  {
    // Mostly leaves: a field of them isn't all flowers.
    pads: [
      [0, -0.05, 0.33],
      [0.43, 0.13, 0.24],
      [-0.4, 0.2, 0.25],
      [0.06, 0.42, 0.24],
      [-0.33, -0.36, 0.18],
      [0.32, -0.38, 0.2],
    ],
    flowers: [],
    bud: [0.2, 0.15, WHITE[0]],
  },
  {
    pads: [
      [-0.2, -0.12, 0.35],
      [0.28, 0.2, 0.31],
      [0.3, -0.36, 0.2],
      [-0.24, 0.4, 0.21, true],
    ],
    flowers: [[0.05, -0.1, 1.05, PINK]],
    bud: [-0.5, 0.22, WHITE[0]],
  },
];

/** The clusters of lilies, each its own arrangement. */
export function lilyGeometries(): Shape[] {
  return CLUSTERS.map((c, i) => {
    const rand = mulberry32(601 + i);
    return mergeGeometries([
      ...c.pads.map(([x, z, r, young], k) =>
        closing(
          pad(
            x,
            z,
            r,
            // Each lies on the last where they overlap.
            PAD_Y + (c.pads.length - k) * 0.007,
            rand() * Math.PI * 2,
            young ? YOUNG_PAD : PADS[(k + i) % PADS.length],
          ),
          x,
          z,
          0,
        ),
      ),
      ...c.flowers.flatMap(([x, z, s, petals]) => lilyFlower(x, z, s, petals)),
      ...lilyBud(c.bud[0], c.bud[1], 1, c.bud[2]),
    ]) as Shape;
  });
}

// --- Reeds -------------------------------------------------------------------------

/** A colour running up a shape from its foot to its tip. */
function rising(g: Shape, foot: string, tip: string, height: number): Shape {
  const out = painted(g, foot);
  const [a, b] = [new THREE.Color(foot), new THREE.Color(tip)];
  const c = new THREE.Color();
  const { position, color } = out.attributes;
  for (let i = 0; i < position.count; i++) {
    const t = Math.min(1, Math.max(0, position.getY(i) / height));
    c.lerpColors(a, b, t).toArray(color.array, i * 3);
  }
  return out;
}

/** A long blade, arching over toward its tip. */
function blade(h: number, w: number, arch: number): Shape {
  const g = new THREE.ConeGeometry(w, h, 3, 4, true).translate(0, h / 2, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / h;
    pos.setX(i, pos.getX(i) + arch * t * t * h);
    pos.setY(i, pos.getY(i) - Math.abs(arch) * t * t * h * 0.35);
  }
  return rising(g, "#38692f", "#a2bd55", h);
}

/** A clump of cattails: a tussock at the waterline, long blades, and
 * brown heads standing over them. `heads`: each one's height. */
function reeds(seed: number, heads: number[], blades: number): Shape {
  const rand = mulberry32(seed);
  const parts: Shape[] = [
    painted(new THREE.IcosahedronGeometry(0.3, 1).scale(1, 0.6, 1), "#55702f"),
  ];
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + rand() * 0.5;
    const r = 0.06 + rand() * 0.16;
    parts.push(
      blade(0.95 + rand() * 0.6, 0.05 + rand() * 0.018, 0.16 + rand() * 0.34)
        .rotateY(-a)
        .translate(Math.cos(a) * r, 0, Math.sin(a) * r),
    );
  }
  for (const [i, h] of heads.entries()) {
    const a = (i / heads.length) * Math.PI * 2 + 0.6;
    const r = i === 0 ? 0 : 0.15;
    const stalk = [
      rising(
        new THREE.CylinderGeometry(0.018, 0.03, h, 4).translate(0, h / 2, 0),
        "#38692f",
        "#8fa650",
        h,
      ),
      painted(
        new THREE.CapsuleGeometry(0.072, 0.22, 2, 6).translate(0, h, 0),
        i % 2 ? "#6b3f22" : "#7d4a27",
      ),
      painted(
        new THREE.ConeGeometry(0.02, 0.18, 4).translate(0, h + 0.26, 0),
        "#c9ad6a",
      ),
    ];
    for (const g of stalk) {
      parts.push(
        g
          .rotateZ(-0.09 * (i === 0 ? 0.2 : 1))
          .rotateY(-a)
          .translate(Math.cos(a) * r, 0, Math.sin(a) * r),
      );
    }
  }
  return mergeGeometries(parts) as Shape;
}

export function reedGeometries(): Shape[] {
  return [
    reeds(811, [1.75, 1.4, 1.55, 1.2], 13),
    reeds(823, [1.5, 1.8, 1.25], 15),
  ];
}

// --- The rowing boat ----------------------------------------------------------------

/** How many strakes (the overlapping planks a clinker hull is built of)
 * a side has, and how many pieces each is bent from. */
const STRAKES = 4;
const HULL_PIECES = 9;
/** Where its keel is under the water, and its floor over it: high enough
 * that no ripple shows inside. */
const KEEL_Y = -0.14;
const FLOOR_Y = 0.1;

/** Half the hull's width, and the height of its side, `t` of the way from
 * the stern (0) to the bow (1), `up` of the way up the side. */
function hullAt(t: number, up: number): THREE.Vector3Tuple {
  const fore = Math.max(0, (t - 0.45) / 0.55);
  const aft = Math.max(0, (0.45 - t) / 0.45);
  const beam = BOAT_HALF.beam * (1 - fore ** 1.9) * (1 - 0.26 * aft * aft);
  const sheer = 0.34 + 0.24 * fore * fore + 0.08 * aft * aft;
  const flare = 0.42 + 0.58 * Math.sin((up * Math.PI) / 2);
  // The keel comes up to meet the stem.
  const keel = KEEL_Y + 0.3 * fore ** 4;
  return [
    beam * flare,
    keel + (sheer - keel) * up,
    -BOAT_HALF.length + t * BOAT_HALF.length * 2 - (1 - up) * 0.16 * fore ** 3,
  ];
}

/** A small clinker boat: lapped strakes (the top one painted), a stem and
 * a square stern, thwarts to sit on, and a pair of oars laid in it. Its
 * bow points +z. */
function rowboat(paint: string, trim: string): Shape {
  const wood = ["#8a5c32", "#bd8850", "#a06e3c"].map((c) => new THREE.Color(c));
  const inside = new THREE.Color("#c79a5e");
  const topside = new THREE.Color(paint);
  const f = new Faces();
  for (const side of [-1, 1]) {
    const face = (
      [a, b, c, d]: THREE.Vector3Tuple[],
      color: THREE.Color,
      out: boolean,
    ) => {
      // Wound to face away from the hull's middle, or into it.
      const quad = out === side > 0 ? [a, d, c, a, c, b] : [a, b, c, a, c, d];
      f.add(quad, [color]);
    };
    const point = (t: number, up: number, lap: number): THREE.Vector3Tuple => {
      const [x, y, z] = hullAt(t, up);
      return [side * Math.max(0.012, x + lap), y, z];
    };
    for (let i = 0; i < HULL_PIECES; i++) {
      const [t0, t1] = [i / HULL_PIECES, (i + 1) / HULL_PIECES];
      for (let k = 0; k < STRAKES; k++) {
        const [u0, u1] = [k / STRAKES, (k + 1) / STRAKES];
        // Each plank's foot stands out over the top of the one below.
        const lap = 0.034;
        const quad = [
          point(t0, u0, lap),
          point(t1, u0, lap),
          point(t1, u1, 0),
          point(t0, u1, 0),
        ];
        face(quad, k === STRAKES - 1 ? topside : wood[k % 3], true);
        face(
          [
            point(t0, u0, -0.05),
            point(t1, u0, -0.05),
            point(t1, u1, -0.05),
            point(t0, u1, -0.05),
          ],
          inside,
          false,
        );
      }
      // The gunwale: a rail along the top, inside and out.
      const rail = new THREE.Color(trim);
      const [a, b] = [point(t0, 1, 0.045), point(t1, 1, 0.045)];
      const [c, d] = [point(t1, 1, -0.06), point(t0, 1, -0.06)];
      const up = (p: THREE.Vector3Tuple): THREE.Vector3Tuple => [
        p[0],
        p[1] + 0.035,
        p[2],
      ];
      const down = (p: THREE.Vector3Tuple): THREE.Vector3Tuple => [
        p[0],
        p[1] - 0.04,
        p[2],
      ];
      f.add(
        side > 0
          ? [up(a), up(c), up(b), up(a), up(d), up(c)]
          : [up(a), up(b), up(c), up(a), up(c), up(d)],
        [rail],
      );
      face([down(a), down(b), up(b), up(a)], rail, true);
      face([down(d), down(c), up(c), up(d)], rail, false);
    }
  }
  const box = (
    [w, h, d]: THREE.Vector3Tuple,
    at: THREE.Vector3Tuple,
    color: string,
  ) => painted(new THREE.BoxGeometry(w, h, d).translate(...at), color);
  // The transom: the hull's own section at the stern, boarded over.
  const transom = new THREE.Shape();
  const rim = Array.from({ length: 6 }, (_, i) => hullAt(0, i / 5));
  transom.moveTo(-rim[0][0], rim[0][1]);
  for (const [x, y] of rim) transom.lineTo(x, y);
  for (const [x, y] of [...rim].reverse()) transom.lineTo(-x, y);
  // The floor, cut to the hull's shape at its height.
  const floor = new THREE.Shape();
  const boards = Array.from({ length: 9 }, (_, i) => {
    const [x, , z] = hullAt(0.02 + (i / 8) * 0.88, 0.45);
    return [Math.max(0.02, x - 0.04), -z];
  });
  floor.moveTo(-boards[0][0], boards[0][1]);
  for (const [x, z] of boards) floor.lineTo(x, z);
  for (const [x, z] of [...boards].reverse()) floor.lineTo(-x, z);
  const [, bowY, bowZ] = hullAt(1, 1);
  const oar = (side: number) =>
    [
      new THREE.CylinderGeometry(0.03, 0.03, 1.75, 5)
        .rotateX(Math.PI / 2)
        .translate(0, 0, 0.1),
      // The blade, over the stern.
      new THREE.BoxGeometry(0.17, 0.035, 0.5).translate(0, 0, -0.98),
    ].map((g, i) =>
      painted(
        g
          .rotateZ(side * 0.35)
          .rotateX(0.06)
          .rotateY(side * 0.07)
          .translate(side * 0.2, 0.4, -0.12),
        i === 0 ? "#dcb679" : trim,
      ),
    );
  return mergeGeometries([
    f.shape(),
    painted(
      new THREE.ExtrudeGeometry(transom, {
        depth: 0.06,
        bevelEnabled: false,
      }).translate(0, 0, -BOAT_HALF.length - 0.01),
      paint,
    ),
    painted(
      new THREE.ShapeGeometry(floor)
        .rotateX(-Math.PI / 2)
        .translate(0, FLOOR_Y, 0),
      "#8a5f36",
    ),
    // The stem, standing up at the bow.
    painted(
      new THREE.BoxGeometry(0.08, 0.5, 0.1)
        .rotateX(0.28)
        .translate(0, bowY - 0.15, bowZ - 0.05),
      trim,
    ),
    // Thwarts: one to row from, one in the stern, a small one forward.
    box([1.0, 0.05, 0.24], [0, 0.29, -0.1], "#d0a064"),
    box([0.8, 0.05, 0.3], [0, 0.3, -1.02], "#d0a064"),
    box([0.58, 0.05, 0.2], [0, 0.32, 0.62], "#d0a064"),
    ...oar(-1),
    ...oar(1),
  ]) as Shape;
}

/** The boat, in each of its coats of paint. */
export function boatGeometries(): Shape[] {
  return [rowboat("#c04a38", "#f1e4c8"), rowboat("#2f7f92", "#f4e9d2")];
}
