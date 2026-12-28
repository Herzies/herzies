import { mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import { CRYSTAL_H, SHARD_SPOTS } from "./crystalModel";
import { painted } from "./parts";

// The shapes of the Crystal in the middle of Town (see Crystal.tsx), and
// where each of them goes: the plinth of rough stone, the rocks round its
// foot, the diamonds that circle the crystal and the motes. The crystal and
// its diamonds are cut in crystalModel.ts, the same as its portrait's; what
// it's all lit with is in crystalLight.ts.

/** How big a Crystal stands, times the size its shapes are made at here:
 * Town's, the landmark; and the small one by the Wilds' camp. */
export const TOWN_SIZE = 0.8;
export const CAMP_SIZE = 0.43;

/** How many times its portrait's size the crystal is here. It's scaled as a
 * mesh, not a shape: its glass is shaded in the shape's own units. */
export const GROWN = 2.7;

/** The plinth, out to the corners of its lowest step. */
const PLINTH_R = 2.5;
/** What you bump into: the plinth and the rocks lying against it. */
export const FOOT_R = 2.7;
/** The crystal's half-height. */
export const CRYSTAL_HALF = CRYSTAL_H * GROWN;
/** Where the crystal's middle floats, over the ground: its point just over
 * the plinth's top. */
export const CRYSTAL_Y = 3.72;

/** One rough hexagonal step of the plinth. */
type Step = {
  /** How far out its corners are, at the top and at the foot. */
  top: number;
  foot: number;
  from: number;
  to: number;
  /** Which way it's turned, in radians. */
  turn: number;
  color: string;
};
/** The broad step it all stands on. */
const BASE: Step = {
  top: 2.34,
  foot: PLINTH_R,
  from: -0.2,
  to: 0.48,
  turn: 0,
  color: "#8f8a94",
};
/** The block the crystal hangs over, with its top hollowed out. */
const HEAD: Step = {
  top: 1.62,
  foot: 1.92,
  from: 0.3,
  to: 1.4,
  turn: Math.PI / 6,
  color: "#a39fab",
};
/** The hollow: how far out its floor goes, how deep it is, its stone. */
const HOLLOW = { r: 1.12, deep: 0.26, color: "#6d6877" } as const;
/** How wide the worn edge round the top of each step is. */
const WORN = 0.09;

type Corner = { x: number; y: number; z: number };

/** Hews the steps: no two corners quite alike, every edge worn, every face
 * a shade of its own. */
function plinthGeometry(): THREE.BufferGeometry {
  const rand = mulberry32(11);
  const rough = (by: number) => (rand() - 0.5) * 2 * by;
  const position: number[] = [];
  const color: number[] = [];
  const shade = new THREE.Color();
  const face = (hex: string, ...corners: Corner[]) => {
    shade.set(hex).multiplyScalar(1 + rough(0.07));
    for (let i = 2; i < corners.length; i++)
      for (const c of [corners[0], corners[i - 1], corners[i]]) {
        position.push(c.x, c.y, c.z);
        color.push(shade.r, shade.g, shade.b);
      }
  };
  /** A band of faces from one ring of corners up (or in) to the next. */
  const band = (hex: string, low: Corner[], high: Corner[]) => {
    for (let i = 0; i < 6; i++) {
      const j = (i + 1) % 6;
      face(hex, low[i], low[j], high[j], high[i]);
    }
  };

  for (const step of [BASE, HEAD]) {
    const corners = Array.from({ length: 6 }, (_, i) => ({
      a: step.turn + (i / 6) * Math.PI * 2 + rough(0.07),
      out: 1 + rough(0.045),
      up: rough(0.045),
    }));
    const ring = (r: number, y: number) =>
      corners.map(({ a, out, up }) => ({
        x: Math.sin(a) * r * out,
        y: y + up,
        z: Math.cos(a) * r * out,
      }));
    const edge = ring(step.top, step.to - WORN);
    const top = ring(step.top - WORN, step.to);
    band(step.color, ring(step.foot, step.from), edge);
    band(step.color, edge, top);
    if (step === HEAD) {
      const floor = ring(HOLLOW.r, step.to - HOLLOW.deep);
      const lip = ring(HOLLOW.r + 0.12, step.to - 0.02);
      band(step.color, top, lip);
      band(HOLLOW.color, lip, floor);
      face(HOLLOW.color, ...floor);
    } else face(step.color, ...top);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  g.computeVertexNormals();
  return g;
}
export const PLINTH_GEOMETRY = plinthGeometry();

/** One of the rocks round the plinth's foot. */
type Rock = {
  /** Which way from the middle it lies, in degrees, and how far out. */
  deg: number;
  out: number;
  size: number;
  /** Turned on its spot, in radians. */
  yaw: number;
  color: string;
  /** The ones that lift off the ground as the crystal fills: when in turn
   * (0 the first), and how high they hang. */
  lifts?: { turn: number; to: number };
};

const LIGHT = "#9c97a3";
const DARK = "#8a8592";

/** The big ones stay where they lie; the ones between them lift, first on
 * one side and then on the other. */
export const ROCKS: readonly Rock[] = [
  { deg: 30, out: 2.2, size: 0.6, yaw: 1, color: DARK },
  { deg: 148, out: 2.24, size: 0.5, yaw: 5, color: LIGHT },
  { deg: 262, out: 2.22, size: 0.56, yaw: 2, color: DARK },
  {
    deg: 74,
    out: 2.4,
    size: 0.36,
    yaw: 2,
    color: LIGHT,
    lifts: { turn: 0, to: 1.7 },
  },
  {
    deg: 112,
    out: 2.35,
    size: 0.42,
    yaw: 4,
    color: DARK,
    lifts: { turn: 3, to: 2.05 },
  },
  {
    deg: 200,
    out: 2.35,
    size: 0.4,
    yaw: 0,
    color: LIGHT,
    lifts: { turn: 1, to: 1.9 },
  },
  {
    deg: 304,
    out: 2.4,
    size: 0.34,
    yaw: 3,
    color: LIGHT,
    lifts: { turn: 2, to: 1.6 },
  },
  {
    deg: 345,
    out: 2.38,
    size: 0.38,
    yaw: 1,
    color: DARK,
    lifts: { turn: 4, to: 1.95 },
  },
];
export const LIFTING = ROCKS.filter((r) => r.lifts).length;

/** A rock of size 1, wider than it's tall. Its colour is each one's own. */
export const ROCK_GEOMETRY = painted(
  new THREE.DodecahedronGeometry(1).scale(1, 0.72, 0.88),
  "#ffffff",
);

/** One of the small diamonds that circle the crystal. */
type Diamond = {
  /** Where on its ring, in radians, how far out, and how high from the
   * crystal's middle. */
  a: number;
  out: number;
  y: number;
  /** Leaning over, in radians. */
  tilt: number;
  /** Times the size it's cut at. */
  scale: number;
  /** Which way its ring turns, and how fast beside the inner one. */
  turns: number;
  /** How far an attune's cast draws it in and its burst throws it out. */
  gives: number;
};

/** The wider ring: how many, and how far out. */
const FAR = 4;
const FAR_OUT = 3.05;

/** The portrait's three, grown with the crystal; and a wider ring of smaller
 * ones, up and down, going the other way. */
export const DIAMONDS: readonly Diamond[] = [
  ...SHARD_SPOTS.map(({ position: [x, y, z], tilt }) => ({
    a: Math.atan2(x, z),
    out: Math.hypot(x, z) * GROWN,
    y: y * GROWN,
    tilt,
    scale: GROWN,
    turns: -1,
    gives: 0.65,
  })),
  ...Array.from({ length: FAR }, (_, i) => ({
    a: (i / FAR) * Math.PI * 2,
    out: FAR_OUT,
    y: 0.35 + 0.75 * Math.sin((i / FAR) * Math.PI * 4),
    tilt: 0.2 * ((i % 3) - 1),
    scale: 1.6,
    turns: 0.55,
    gives: 0.5,
  })),
];

/** The motes going up round it, and the sparks thrown out by an attune. */
const MOTES = 64;
const SPARKS = 40;

/** Every mote and spark, a point each, placed by the shader from its
 * `seed`: where in the order it is (0 to 1), its own chance (0 to 1), and 1
 * for a spark. */
export const MOTE_GEOMETRY = (() => {
  const seed: number[] = [];
  for (let i = 0; i < MOTES + SPARKS; i++) {
    const spark = i >= MOTES;
    const order = spark ? (i - MOTES + 0.5) / SPARKS : (i + 0.5) / MOTES;
    seed.push(order, (order * 97.31) % 1, spark ? 1 : 0);
  }
  const g = new THREE.BufferGeometry();
  // Three needs a position to know how many there are.
  g.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(seed.length), 3),
  );
  g.setAttribute("seed", new THREE.Float32BufferAttribute(seed, 3));
  return g;
})();

/** The shaft of light an attune sends up: its foot at the origin, turned to
 * the camera about its own height. */
export const SHAFT_GEOMETRY = new THREE.PlaneGeometry(3.4, 24, 1, 8).translate(
  0,
  12,
  0,
);

/** How far out the attune's ring rolls along the ground. */
export const RING_REACH = 10;
export const RING_GEOMETRY = new THREE.RingGeometry(
  FOOT_R * 0.8,
  RING_REACH,
  48,
  1,
).rotateX(-Math.PI / 2);
