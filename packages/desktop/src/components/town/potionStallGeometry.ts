import { mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  box,
  disc,
  LIT_WINDOW,
  PLANKS,
  painted,
  type Surface,
  TOWN_HALL_IRON,
  tris,
} from "./Buildings";
import { type Board, boardMiddle, hangingBoard, hung } from "./hangingSign";
import {
  BOARDS,
  BOARDS_INSIDE,
  BRASS,
  beam,
  CREAM,
  drum,
  LEAVES,
  lanternIron,
  panel,
  stand,
  TIMBER,
  TIMBER_DARK,
  type V3,
  WOODS,
} from "./joinery";
import { type InsideLamp, lampLit, shining } from "./lamplight";
import {
  CAULDRON,
  COUNTER_DEEP,
  COUNTER_END,
  STALL_BACK,
  STALL_FRONT,
  STALL_HALF,
} from "./potionStallPlan";

// A potion stall, as geometry: a little witch's sweetshop. Under a pink and
// cream awning, shelves of glowing potions; on the counter, jars of sweets
// and the best bottles; beside it, a cauldron on the boil.
//
// All in the stall's own frame (see potionStallPlan.ts). In four pieces: the
// outside, which takes the snow; what's under the awning, lit by the
// lanterns, and what hangs from it, swinging; what glows (the potions, the
// brew and its fire); and what comes off the brew.

const POST = 0.16;
/** Where the posts stand, either side. */
const POST_X = STALL_HALF - POST / 2;
/** The awning: how far it reaches, its height at the back and at the front,
 * how far the cloth sags between them, and how far it droops between the
 * front posts. */
const AWNING = { half: 1.98, back: -1.14, front: 1.2, high: 3.1, low: 2.55 };
const SAG = 0.07;
const DROOP = 0.07;
/** Its stripes: an odd number, so both its ends are pink. Each ends in a
 * scallop, this deep. */
const STRIPES = 9;
const STRIPE = ["#ea5f86", "#f8efe2"];
const SCALLOP = 0.29;
/** How deep the plum trim shows under a scallop. */
const TRIM = 0.05;
/** The beam the lanterns and herbs hang from: its underside. */
const BEAM_Y = 2.36;
/** The top of the counter, and of each shelf behind it. */
const COUNTER_TOP = 1;
const SHELVES = [0.78, 1.5];
const SHELF_Z = -0.7;

const PLUM = "#6d2c60";
const PLUM_DARK = "#4a1f45";
const PINK = "#ff6fb5";
const TURQUOISE = "#35dccb";
const LILAC = "#b583f0";
const CORK = "#d3a468";
const POT_IRON = "#4a4659";
const STONES = ["#8d867d", "#9c958a", "#7d766e"];

/** The stall stands a little crooked: it leans to one side, and its beams
 * run down toward it. Everything on it does, so nothing comes apart. */
function crooked([x, y, z]: V3): V3 {
  return [x + 0.03 * y, y - 0.007 * x * y, z];
}

type Geometry = THREE.BufferGeometry;
type Add = (g: Geometry, color: string, surface?: Surface) => void;

// ---- The outside. ----

/** A point of the awning: `x` across it, `v` down it from its back edge (0)
 * to its front one (1). */
function awningAt(x: number, v: number): V3 {
  const { half, back, front, high, low } = AWNING;
  const between = Math.cos((Math.PI * x) / (2 * half)) ** 2;
  return [
    x,
    high + (low - high) * v - SAG * Math.sin(Math.PI * v) - DROOP * v * between,
    back + (front - back) * v,
  ];
}

/** Cloth hanging from the edge between two points, `deep` at its middle:
 * cut straight for a bit, then round. */
function scallop(a: V3, b: V3, deep: number): Geometry {
  const CUTS = 6;
  const top = (t: number): V3 => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  const hem = (t: number): V3 => {
    const [x, y, z] = top(t);
    const round = Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
    return [x, y - deep * (0.35 + 0.65 * round), z];
  };
  const points: V3[] = [];
  for (let i = 0; i < CUTS; i++) {
    const [t0, t1] = [i / CUTS, (i + 1) / CUTS];
    points.push(top(t0), hem(t0), hem(t1), top(t0), hem(t1), top(t1));
  }
  return tris(...points);
}

/** The awning: its stripes, the scallops round three sides of it, and plum
 * piping along every edge. */
function awning(add: Add) {
  const { half } = AWNING;
  const DOWN = 5;
  const wide = (half * 2) / STRIPES;
  const xs = Array.from({ length: STRIPES + 1 }, (_, i) => -half + i * wide);
  for (let i = 0; i < STRIPES; i++) {
    const [x0, x1] = [xs[i], xs[i + 1]];
    for (let k = 0; k < DOWN; k++) {
      const [v0, v1] = [k / DOWN, (k + 1) / DOWN];
      const [a, b] = [awningAt(x0, v0), awningAt(x1, v0)];
      const [c, d] = [awningAt(x1, v1), awningAt(x0, v1)];
      add(tris(a, d, c, a, c, b), STRIPE[i % 2]);
    }
    const [a, b] = [awningAt(x0, 1), awningAt(x1, 1)];
    add(scallop(a, b, SCALLOP), STRIPE[i % 2]);
    // The trim: the same again behind it, a little deeper.
    for (const p of [a, b]) p[2] -= 0.015;
    add(scallop(a, b, SCALLOP + TRIM), PLUM);
    add(beam(awningAt(x0, 1), awningAt(x1, 1), 0.07), PLUM);
    add(beam(awningAt(x0, 0), awningAt(x1, 0), 0.07), PLUM);
  }
  for (const side of [-1, 1]) {
    for (let k = 0; k < DOWN; k++) {
      const [a, b] = [k, k + 1].map((n) => awningAt(side * half, n / DOWN));
      add(scallop(a, b, SCALLOP * 0.8), STRIPE[k % 2]);
      add(beam(a, b, 0.07), PLUM);
      for (const p of [a, b]) p[0] -= side * 0.015;
      add(scallop(a, b, SCALLOP * 0.8 + TRIM), PLUM);
    }
  }
}

/** A star with `points` points (or a flower, or a cog), `r` across its
 * points' tips from its middle, facing +z. */
function star(r: number, deep: number, inner = 0.52, points = 5): Geometry {
  const shape = new THREE.Shape(
    Array.from({ length: points * 2 }, (_, i) => {
      const a = (i / (points * 2)) * Math.PI * 2;
      const at = i % 2 ? r * inner : r;
      return new THREE.Vector2(Math.sin(a) * at, Math.cos(a) * at);
    }),
  );
  return new THREE.ExtrudeGeometry(shape, {
    depth: deep,
    bevelEnabled: false,
  }).translate(0, 0, -deep / 2);
}

/** A Star Candy, what Medea sells: a pink star with a turquoise one swirled
 * into it, twisted up in lilac paper at either side. `r` big, facing +z. */
function starCandy(r: number, deep: number): Geometry[] {
  return [
    painted(star(r, deep), PINK),
    painted(star(r * 0.55, deep + r * 0.2).rotateZ(0.63), TURQUOISE),
    ...[-1, 1].map((side) =>
      painted(
        new THREE.ConeGeometry(r * 0.42, r * 0.62, 5)
          .rotateZ((side * Math.PI) / 2)
          .scale(1, 1, 0.45)
          .translate(side * r * 1.12, r * 0.12, 0),
        LILAC,
      ),
    ),
  ];
}

/** A crescent moon, `r` big, facing +z, open to the right. */
function crescent(r: number, deep: number): Geometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r, 0.7, Math.PI * 2 - 0.7, false);
  shape.absarc(r * 0.42, 0, r * 0.74, Math.PI * 2 - 1.05, 1.05, true);
  return new THREE.ExtrudeGeometry(shape, {
    depth: deep,
    bevelEnabled: false,
    curveSegments: 8,
  }).translate(0, 0, -deep / 2);
}

/** Where the sign hangs from: an arm out of the right-hand front post, which
 * goes on up through the awning for it. */
const SIGN = { x: 2.42, y: 3.1, z: STALL_FRONT - 0.08 };

function outsideParts(): Geometry[] {
  const parts: Geometry[] = [];
  const add: Add = (g, color, surface) =>
    parts.push(painted(g, color, surface));
  const put = (made: Geometry[]) => parts.push(...made);

  awning(add);

  // The frame: four posts, the back ones taller, a beam along the front and
  // the back, and a rafter down each side.
  for (const side of [-1, 1]) {
    const x = side * POST_X;
    add(box(POST, 2.5, POST, x, 1.25, STALL_FRONT - 0.08), TIMBER);
    add(box(POST, 2.94, POST, x, 1.47, STALL_BACK + 0.06), TIMBER);
    add(
      beam([x, 2.86, STALL_BACK], [x, 2.44, STALL_FRONT + 0.1], 0.13),
      TIMBER,
    );
    // Its knee, up to the front beam.
    add(
      beam(
        [x - side * 0.04, 1.95, STALL_FRONT - 0.08],
        [x - side * 0.42, 2.4, STALL_FRONT - 0.08],
        0.11,
      ),
      TIMBER,
    );
    // Boards either side of the shelves.
    add(
      box(0.06, 2.6, 0.5, side * (POST_X + 0.02), 1.3, STALL_BACK + 0.3),
      BOARDS,
      PLANKS,
    );
  }
  add(box(STALL_HALF * 2 + 0.2, 0.15, 0.15, 0, BEAM_Y + 0.07, 0.64), TIMBER);
  add(box(STALL_HALF * 2 + 0.16, 0.16, 0.14, 0, 2.86, STALL_BACK), TIMBER);
  // The left-hand end, up to the counter.
  add(
    box(0.06, 0.94, 0.8, -POST_X - 0.02, 0.47, STALL_BACK + 0.9),
    BOARDS,
    PLANKS,
  );

  // The back: boards, and a frame nailed over them.
  add(box(POST_X * 2, 2.8, 0.06, 0, 1.4, STALL_BACK + 0.03), BOARDS, PLANKS);
  for (const y of [0.1, 1.5]) {
    add(box(POST_X * 2, 0.14, 0.08, 0, y, STALL_BACK - 0.03), TIMBER);
  }
  add(box(0.14, 2.7, 0.07, 0, 1.4, STALL_BACK - 0.03), TIMBER);
  for (const side of [-1, 1]) {
    add(
      beam(
        [side * 0.1, 0.18, STALL_BACK - 0.02],
        [side * (POST_X - 0.1), 1.44, STALL_BACK - 0.02],
        0.12,
        0.06,
      ),
      TIMBER,
    );
  }

  // The counter.
  const long = COUNTER_END + STALL_HALF;
  const middle = (COUNTER_END - STALL_HALF) / 2;
  const z = STALL_FRONT - COUNTER_DEEP / 2;
  add(
    box(long - 0.1, 0.92, COUNTER_DEEP - 0.08, middle, 0.46, z),
    "#b27a45",
    PLANKS,
  );
  for (const x of [-STALL_HALF + 0.08, -0.98, -0.12, COUNTER_END - 0.08]) {
    add(box(0.14, 0.92, COUNTER_DEEP, x, 0.46, z), TIMBER);
  }
  add(box(long, 0.12, COUNTER_DEEP + 0.02, middle, 0.06, z), TIMBER_DARK);

  // A plum cloth hung down the front of it, a Star Candy sewn on.
  const cloth = { x: -0.55, w: 0.98, z: STALL_FRONT + 0.09 };
  const drop = COUNTER_TOP - 0.02;
  const [left, right] = [cloth.x - cloth.w / 2, cloth.x + cloth.w / 2];
  add(box(cloth.w, 0.42, 0.03, cloth.x, drop - 0.21, cloth.z), PLUM);
  const third = cloth.w / 3;
  for (let i = 0; i < 3; i++) {
    const hang = (at: number, deep: number, color: string) =>
      add(
        scallop(
          [left + i * third, drop - 0.42, at],
          [left + (i + 1) * third, drop - 0.42, at],
          deep,
        ),
        color,
      );
    hang(cloth.z + 0.01, 0.18, PLUM);
    hang(cloth.z - 0.005, 0.22, BRASS);
  }
  add(
    box(cloth.w, 0.035, 0.035, (left + right) / 2, drop - 0.42, cloth.z),
    BRASS,
  );
  put(
    starCandy(0.19, 0.05).map((g) =>
      g.rotateZ(0.12).translate(cloth.x, drop - 0.24, cloth.z + 0.04),
    ),
  );

  // What the sign hangs from: the front post, on up through a collar in the
  // cloth, a brass moon on top.
  const z1 = SIGN.z;
  add(box(0.14, 1, 0.14, POST_X, 2.86, z1), TIMBER);
  add(box(0.25, 0.12, 0.25, POST_X, 2.68, z1), PLUM);
  add(box(1.16, 0.11, 0.11, POST_X + 0.5, SIGN.y + 0.06, z1), TIMBER);
  add(
    beam([POST_X, 2.78, z1], [POST_X + 0.3, SIGN.y + 0.04, z1], 0.09),
    TIMBER,
  );
  add(drum(0.1, 0.06, 6).translate(POST_X, 3.36, z1), BRASS);
  add(crescent(0.2, 0.07).rotateZ(0.35).translate(POST_X, 3.6, z1), BRASS);

  // A broom, leant against the end of it.
  const foot: V3 = [-STALL_HALF - 0.16, 0.42, -0.05];
  add(beam(foot, [-STALL_HALF - 0.07, 1.86, -0.32], 0.055), WOODS[0]);
  add(
    new THREE.CylinderGeometry(0.06, 0.16, 0.46, 7).translate(
      -STALL_HALF - 0.18,
      0.24,
      -0.02,
    ),
    "#d9a94e",
  );
  add(drum(0.085, 0.06, 7).translate(-STALL_HALF - 0.17, 0.42, -0.04), PLUM);
  return parts;
}

// ---- What glows. ----

const JEWELS = {
  rose: "#ff2f7d",
  violet: "#8f45ff",
  teal: "#12d3c6",
  amber: "#ff9d14",
  green: "#59dd3c",
};
type Jewel = keyof typeof JEWELS;

/** A part that glows in its own colour: how strongly, and where it is in its
 * slow brightening and dimming (radians). */
function glowing(
  g: Geometry,
  color: string,
  strength: number,
  phase: number,
): Geometry {
  const out = painted(g, color);
  const n = out.attributes.position.count;
  const glow = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    glow[i * 2] = strength;
    glow[i * 2 + 1] = phase;
  }
  out.setAttribute("glow", new THREE.BufferAttribute(glow, 2));
  return out;
}

/** A bottle, standing on y = 0: its potion and its glass, which glow, and
 * its cork or its lid, which don't. */
type Bottle = { glow: Geometry[]; plain: Geometry[] };
type Potion = (color: string, phase: number) => Bottle;

/** How strongly a potion glows, and the empty glass over it, paler. */
const POTION_GLOW = 0.32;
const GLASS_GLOW = 0.1;
const glassOf = (color: string) =>
  `#${new THREE.Color(color).lerp(new THREE.Color("#ffffff"), 0.6).getHexString()}`;

/** A bottle's neck, from `y` up: glass, a lip round it, and its cork. */
function neck(color: string, phase: number, r: number, y: number, h: number) {
  return {
    glow: [
      glowing(
        drum(r, h, 7).translate(0, y, 0),
        glassOf(color),
        GLASS_GLOW,
        phase,
      ),
      glowing(
        drum(r + 0.025, 0.035, 7).translate(0, y + h, 0),
        glassOf(color),
        GLASS_GLOW,
        phase,
      ),
    ],
    plain: [painted(drum(r * 0.86, 0.1, 6).translate(0, y + h, 0), CORK)],
  };
}

/** A round flask. */
const flask: Potion = (color, phase) => {
  const r = 0.175;
  const FULL = 1.1;
  const top = neck(color, phase, 0.055, r * 1.88, 0.08);
  const globe = (from: number, to: number, rings: number) =>
    new THREE.SphereGeometry(
      r,
      9,
      rings,
      0,
      Math.PI * 2,
      from,
      to - from,
    ).translate(0, r * 0.94, 0);
  return {
    glow: [
      glowing(globe(FULL, Math.PI, 4), color, POTION_GLOW, phase),
      glowing(globe(0, FULL, 2), glassOf(color), GLASS_GLOW, phase),
      ...top.glow,
    ],
    plain: top.plain,
  };
};

/** A tall bottle, a paper label on it. */
const tall: Potion = (color, phase) => {
  const top = neck(color, phase, 0.045, 0.34, 0.05);
  return {
    glow: [
      glowing(drum(0.115, 0.26, 8), color, POTION_GLOW, phase),
      glowing(
        new THREE.CylinderGeometry(0.045, 0.115, 0.09, 8).translate(0, 0.3, 0),
        glassOf(color),
        GLASS_GLOW,
        phase,
      ),
      ...top.glow,
    ],
    plain: [...top.plain, painted(box(0.13, 0.11, 0.02, 0, 0.12, 0.11), CREAM)],
  };
};

/** A squat jar, cloth tied over it. */
const jar: Potion = (color, phase) => ({
  glow: [
    glowing(drum(0.155, 0.2, 9), color, POTION_GLOW, phase),
    glowing(
      drum(0.155, 0.05, 9).translate(0, 0.2, 0),
      glassOf(color),
      GLASS_GLOW,
      phase,
    ),
  ],
  plain: [
    painted(
      new THREE.CylinderGeometry(0.11, 0.185, 0.08, 9).translate(0, 0.28, 0),
      CREAM,
    ),
  ],
});

/** A flask with sloping sides. */
const cone: Potion = (color, phase) => {
  const top = neck(color, phase, 0.052, 0.29, 0.08);
  return {
    glow: [
      glowing(
        new THREE.CylinderGeometry(0.105, 0.19, 0.19, 8).translate(0, 0.095, 0),
        color,
        POTION_GLOW,
        phase,
      ),
      glowing(
        new THREE.CylinderGeometry(0.052, 0.105, 0.11, 8).translate(0, 0.24, 0),
        glassOf(color),
        GLASS_GLOW,
        phase,
      ),
      ...top.glow,
    ],
    plain: top.plain,
  };
};

/** A bottle in the shape of a heart. */
const heart: Potion = (color, phase) => {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(-0.06, 0.08, -0.2, 0.14, -0.2, 0.26);
  shape.bezierCurveTo(-0.2, 0.38, -0.05, 0.4, 0, 0.3);
  shape.bezierCurveTo(0.05, 0.4, 0.2, 0.38, 0.2, 0.26);
  shape.bezierCurveTo(0.2, 0.14, 0.06, 0.08, 0, 0);
  const top = neck(color, phase, 0.05, 0.32, 0.07);
  return {
    glow: [
      glowing(
        new THREE.ExtrudeGeometry(shape, {
          depth: 0.08,
          bevelThickness: 0.05,
          bevelSize: 0.03,
          bevelSegments: 1,
          curveSegments: 4,
        }).translate(0, 0.04, -0.04),
        color,
        POTION_GLOW,
        phase,
      ),
      ...top.glow,
    ],
    plain: [
      ...top.plain,
      // A brass foot to stand it up in.
      painted(drum(0.13, 0.05, 8), BRASS),
    ],
  };
};

/** What's on the shelves, a row to each from the bottom one up: how wide
 * each kind of bottle is, and which stand where, left to right. */
const WIDTHS = new Map<Potion, number>([
  [flask, 0.35],
  [tall, 0.23],
  [jar, 0.36],
  [cone, 0.38],
]);
const ON_SHELVES: [Potion, Jewel][][] = [
  [
    [flask, "amber"],
    [jar, "teal"],
    [tall, "rose"],
    [flask, "green"],
    [tall, "amber"],
    [cone, "teal"],
    [jar, "violet"],
    [flask, "rose"],
  ],
  [
    [cone, "teal"],
    [tall, "rose"],
    [flask, "amber"],
    [jar, "violet"],
    [flask, "green"],
    [cone, "rose"],
    [tall, "teal"],
    [flask, "violet"],
  ],
];

/** Every bottle on the stall, stood where it goes. */
function bottles(): Bottle {
  const out: Bottle = { glow: [], plain: [] };
  const rand = mulberry32(713);
  const put = (
    potion: Potion,
    jewel: Jewel,
    [x, y, z]: V3,
    size: number,
    yaw = 0,
  ) => {
    const { glow, plain } = potion(JEWELS[jewel], rand() * Math.PI * 2);
    const at = (g: Geometry) =>
      g.scale(size, size, size).rotateY(yaw).translate(x, y, z);
    out.glow.push(...glow.map(at));
    out.plain.push(...plain.map(at));
  };
  const inner = (POST_X - 0.08) * 2;
  for (const [i, row] of ON_SHELVES.entries()) {
    const SIZE = 1.2;
    const widths = row.map(([potion]) => (WIDTHS.get(potion) ?? 0) * SIZE);
    const gap =
      (inner - widths.reduce((sum, w) => sum + w, 0)) / (row.length + 1);
    let x = -inner / 2 + gap;
    for (const [k, [potion, jewel]] of row.entries()) {
      put(
        potion,
        jewel,
        [x + widths[k] / 2, SHELVES[i] + 0.03, SHELF_Z + (rand() - 0.5) * 0.04],
        SIZE * (0.94 + rand() * 0.08),
        (rand() - 0.5) * 0.5,
      );
      x += widths[k] + gap;
    }
  }
  // The best of them, on the counter.
  put(flask, "violet", [0.1, COUNTER_TOP + 0.05, 0.42], 1.4);
  put(heart, "rose", [0.47, COUNTER_TOP, 0.52], 1.05, -0.12);
  return out;
}
const BOTTLES = bottles();

/** The brew, and the fire under it. */
function glowParts(): Geometry[] {
  const { x, z, r, brew } = CAULDRON;
  const parts = [
    ...BOTTLES.glow,
    glowing(
      new THREE.CylinderGeometry(r * 0.84, r * 0.84, 0.02, 12).translate(
        x,
        brew,
        z,
      ),
      "#2fe08c",
      1.15,
      0,
    ),
    glowing(
      star(r * 0.6, 0.02, 0.6, 6)
        .rotateX(-Math.PI / 2)
        .translate(x - 0.03, brew + 0.012, z + 0.02),
      "#b6ffc4",
      1.1,
      1.5,
    ),
  ];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const out = i % 2 ? 0.2 : 0.1;
    parts.push(
      glowing(
        new THREE.ConeGeometry(0.09, 0.2 + (i % 3) * 0.06, 5).translate(
          x + Math.cos(a) * out,
          0.16,
          z + Math.sin(a) * out,
        ),
        i % 2 ? "#ff5a1c" : "#ffb52e",
        1.2,
        i * 1.9,
      ),
    );
  }
  return parts;
}

// ---- Under the awning. ----

/** The lamps, for what they shine on: the two lanterns, and the fire. */
const LANTERNS: V3[] = [
  [-1.0, BEAM_Y, 0.64],
  [0.74, BEAM_Y, 0.64],
];
/** How far below what it hangs from a lantern's glass is (see lanternIron),
 * and how big they are: small, not to hide the shelves. */
const LANTERN_DROP = 0.42;
const LANTERN_SIZE = 0.74;
const LAMPS: InsideLamp[] = [
  { at: [-0.95, 1.95, 0.35], bright: 0.26 },
  { at: [0.7, 1.95, 0.35], bright: 0.26 },
  { at: [CAULDRON.x, 0.12, CAULDRON.z], bright: 0.25 },
];

/** A glass jar of sweets: they show, heaped, between its foot and its lid. */
function sweetJar(colors: string[], seed: number): Geometry[] {
  const rand = mulberry32(seed);
  const parts = [
    painted(drum(0.165, 0.05, 9), "#d9ecee"),
    painted(drum(0.155, 0.05, 9).translate(0, 0.38, 0), "#d9ecee"),
    painted(drum(0.18, 0.05, 9).translate(0, 0.42, 0), PLUM),
    painted(new THREE.IcosahedronGeometry(0.05, 0).translate(0, 0.5, 0), BRASS),
  ];
  for (let layer = 0; layer < 4; layer++) {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6 + layer * 0.08) * Math.PI * 2;
      parts.push(
        painted(
          new THREE.IcosahedronGeometry(0.068, 0)
            .rotateY(rand() * 3)
            .translate(
              Math.cos(a) * 0.1,
              0.1 + layer * 0.085,
              Math.sin(a) * 0.1,
            ),
          colors[Math.floor(rand() * colors.length)],
        ),
      );
    }
  }
  return parts;
}

/** A tray of Star Candy, tipped toward the customer. */
function candyTray(): Geometry[] {
  const [w, d] = [0.8, 0.36];
  const parts = [
    painted(box(w, 0.04, d, 0, 0, 0), WOODS[1]),
    ...[-1, 1].flatMap((side) => [
      painted(box(0.05, 0.13, d, (side * w) / 2, 0.04, 0), TIMBER),
      painted(box(w + 0.05, 0.13, 0.05, 0, 0.04, (side * d) / 2), TIMBER),
    ]),
  ];
  for (const [i, turn] of [0.25, -0.15, 0.1].entries()) {
    parts.push(
      ...starCandy(0.15, 0.06).map((g) =>
        g
          .rotateZ(turn)
          .rotateX(-Math.PI / 2)
          .translate((i - 1) * 0.25, 0.08, 0),
      ),
    );
  }
  return parts.map((g) => g.rotateX(0.72));
}

/** A bunch of something drying, tied at (0, 0, 0) and hung upside down. */
function bunch(colors: [string, string], seed: number): Geometry[] {
  const rand = mulberry32(seed);
  const parts = [
    painted(box(0.03, 0.12, 0.03, 0, -0.05, 0), TIMBER_DARK),
    painted(drum(0.05, 0.05, 6).translate(0, -0.15, 0), CREAM),
  ];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const out = i === 0 ? 0 : 0.28 + rand() * 0.12;
    parts.push(
      painted(
        new THREE.OctahedronGeometry(1, 0)
          .scale(0.055, 0.15 + rand() * 0.04, 0.055)
          .translate(0, -0.18, 0)
          .rotateX(Math.cos(a) * out)
          .rotateZ(Math.sin(a) * out)
          .translate(0, -0.13, 0),
        colors[i % 2],
      ),
    );
  }
  return parts;
}

const SIGN_BOARD: Board = {
  w: 0.7,
  h: 0.76,
  border: 0.06,
  drop: 0.12,
  strap: { x: 0.22, thick: 0.045 },
};

/** The sign's board, hung from (0, 0, 0): a flask of something pink on
 * cream, the same on both faces. Lit a little by night, to be read by. */
function signBoard(): Geometry[] {
  const parts = hangingBoard(SIGN_BOARD, PLUM_DARK);
  const y = boardMiddle(SIGN_BOARD);
  const on = (g: Geometry, color: string) =>
    parts.push(painted(g.translate(0, y - 0.09, 0), color));
  on(disc(0.215, 0.13), PLUM_DARK);
  on(box(0.16, 0.24, 0.13, 0, 0.25, 0), PLUM_DARK);
  on(disc(0.165, 0.16), "#ff3f8e");
  on(box(0.07, 0.13, 0.16, 0, 0.2, 0), "#ffc3dc");
  on(box(0.13, 0.08, 0.16, 0, 0.335, 0), CORK);
  on(star(0.095, 0.19), "#fff3c4");
  return parts;
}

/** The cauldron, on its feet over a fire, a spoon stood in it. */
function cauldron(add: Add) {
  const { x, z, r, brew } = CAULDRON;
  add(
    new THREE.LatheGeometry(
      [
        [0, 0.26],
        [r * 0.5, 0.28],
        [r * 0.92, 0.42],
        [r * 1.04, 0.6],
        [r * 0.96, 0.78],
        [r * 0.86, 0.86],
        [r * 1.02, 0.96],
        [r * 0.95, 1],
        [r * 0.82, 0.94],
        [r * 0.82, brew - 0.05],
      ].map(([across, y]) => new THREE.Vector2(across, y)),
      12,
    ).translate(x, 0, z),
    POT_IRON,
  );
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    add(
      beam(
        [x + c * r * 0.92, 0, z + s * r * 0.92],
        [x + c * r * 0.72, 0.4, z + s * r * 0.72],
        0.09,
      ),
      POT_IRON,
    );
  }
  for (const side of [-1, 1]) {
    add(
      new THREE.TorusGeometry(0.09, 0.025, 4, 8).translate(
        x + side * r * 1.08,
        0.74,
        z,
      ),
      TOWN_HALL_IRON,
    );
  }
  // The logs it's on, in a ring of stones.
  for (let i = 0; i < 3; i++) {
    const a = i * 1.05 + 0.3;
    const [c, s] = [Math.cos(a) * 0.32, Math.sin(a) * 0.32];
    add(beam([x - c, 0.05, z - s], [x + c, 0.08, z + s], 0.09), TIMBER);
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    add(
      new THREE.DodecahedronGeometry(0.085 + (i % 3) * 0.012, 0)
        .scale(1, 0.7, 1)
        .translate(
          x + Math.cos(a) * (r + 0.02),
          0.04,
          z + Math.sin(a) * (r + 0.02),
        ),
      STONES[i % 3],
    );
  }
  add(
    beam([x + 0.1, brew - 0.05, z - 0.08], [x + 0.4, 1.42, z - 0.3], 0.055),
    WOODS[2],
  );
}

function insideParts(): Geometry[] {
  const lit: Geometry[] = [...BOTTLES.plain];
  const add: Add = (g, color, surface) => lit.push(painted(g, color, surface));
  const put = (made: Geometry[]) => lit.push(...made);

  // The boards round it, on the inside, and the floor.
  const inner = POST_X - 0.04;
  add(
    panel(inner * 2, 2.76, 0.04, 0, 1.42, STALL_BACK + 0.09),
    BOARDS_INSIDE,
    PLANKS,
  );
  for (const side of [-1, 1]) {
    add(
      panel(0.04, 2.56, 0.44, side * inner, 1.3, STALL_BACK + 0.32),
      BOARDS_INSIDE,
      PLANKS,
    );
  }
  add(
    panel(0.04, 0.92, 0.7, -inner, 0.47, STALL_BACK + 0.86),
    BOARDS_INSIDE,
    PLANKS,
  );
  for (let i = 0; i < 3; i++) {
    add(
      panel(inner * 2, 0.05, 0.27, 0, 0.03, STALL_BACK + 0.24 + i * 0.28),
      WOODS[i],
    );
  }

  // The shelves, and the uprights that hold them.
  for (const y of SHELVES) {
    add(panel(inner * 2, 0.06, 0.4, 0, y, SHELF_Z), "#96653c");
    add(panel(inner * 2, 0.085, 0.04, 0, y - 0.01, SHELF_Z + 0.21), WOODS[2]);
  }
  // Under them, by the cauldron: sacks of sugar.
  for (const [x, size, color] of [
    [1.3, 1, "#e8d9b8"],
    [0.92, 0.82, "#d4b98a"],
  ] as const) {
    const at = SHELF_Z + 0.1;
    add(
      new THREE.IcosahedronGeometry(0.24 * size, 1)
        .scale(1, 1.05, 0.85)
        .translate(x, 0.27 * size, at),
      color,
    );
    add(
      new THREE.CylinderGeometry(0.12 * size, 0.06 * size, 0.1, 7).translate(
        x,
        0.56 * size,
        at,
      ),
      color,
    );
  }

  // The counter's top, and what's on it.
  const long = COUNTER_END + STALL_HALF + 0.1;
  add(
    panel(
      long,
      0.08,
      COUNTER_DEEP + 0.14,
      (COUNTER_END - STALL_HALF) / 2,
      COUNTER_TOP - 0.04,
      STALL_FRONT - COUNTER_DEEP / 2,
    ),
    "#d6a56a",
  );
  put(stand(sweetJar([PINK, "#ff94c6", "#f0407c"], 5), -1.5, COUNTER_TOP, 0.4));
  put(
    stand(sweetJar([TURQUOISE, LILAC, "#8fece0"], 9), -1.12, COUNTER_TOP, 0.32),
  );
  put(stand(candyTray(), -0.55, COUNTER_TOP + 0.16, 0.48));
  // The brass stand under the biggest flask.
  put(stand([painted(drum(0.17, 0.07, 8), BRASS)], 0.1, COUNTER_TOP, 0.42));

  cauldron(add);

  const parts = lit.map((g) => hung(lampLit(g, LAMPS), [0, 0, 0], 0));
  const hang = (made: Geometry[], at: V3, swing: number) => {
    const from = crooked(at);
    parts.push(...stand(made, ...at).map((g) => hung(g, from, swing)));
  };
  for (const at of LANTERNS) {
    const iron = lanternIron().map((g) => shining(g, 0.1, 0));
    // Alight by day too: it's shady in there.
    const glass = shining(
      painted(box(0.25, 0.34, 0.25, 0, -LANTERN_DROP, 0), LIT_WINDOW),
      0.7,
      0.5,
    );
    hang(
      [...iron, glass].map((g) =>
        g.scale(LANTERN_SIZE, LANTERN_SIZE, LANTERN_SIZE),
      ),
      at,
      0.05,
    );
  }
  for (const [x, colors, seed] of [
    [-1.46, [LEAVES[2], LEAVES[0]], 3],
    [-0.12, ["#a886e0", "#8566c4"], 7],
    [1.2, ["#e0583a", "#c23f2c"], 12],
  ] as [number, [string, string], number][]) {
    const at: V3 = [x, BEAM_Y, 0.64];
    hang(
      stand(bunch(colors, seed), ...at)
        .map((g) => lampLit(g, LAMPS))
        .map((g) => g.translate(-at[0], -at[1], -at[2])),
      at,
      0.07,
    );
  }
  hang(
    signBoard().map((g) => shining(g, 0.14, 0.12)),
    [SIGN.x, SIGN.y, SIGN.z],
    0.06,
  );
  return parts;
}

// ---- What comes off the brew. ----

/** How many puffs of steam are going up at once, and bubbles coming. */
const PUFFS = 8;
const BUBBLES = 9;

/** The steam and the bubbles, each a little ball at the origin: where it is
 * and how big is worked out as it's drawn (see `simmering`), from which it is
 * (`puff`: 0 to 1 through its kind, and 1 for a bubble). */
function fumeParts(): Geometry[] {
  const ball = (i: number, of: number, bubble: number, color: string) => {
    const g = painted(new THREE.IcosahedronGeometry(1, 1), color);
    const n = g.attributes.position.count;
    const puff = new Float32Array(n * 2);
    for (let k = 0; k < n; k++) puff.set([i / of, bubble], k * 2);
    g.setAttribute("puff", new THREE.BufferAttribute(puff, 2));
    return g;
  };
  return [
    ...Array.from({ length: PUFFS }, (_, i) =>
      ball(i, PUFFS, 0, i % 2 ? "#e9c9f5" : "#cdf3dd"),
    ),
    ...Array.from({ length: BUBBLES }, (_, i) =>
      ball(i, BUBBLES, 1, i % 3 ? "#5df0a0" : "#c9ffd6"),
    ),
  ];
}

/** Parts as one, crooked as the stall is. */
function merged(parts: Geometry[]): Geometry {
  const g = mergeGeometries(parts) as Geometry;
  const at = g.attributes.position;
  for (let i = 0; i < at.count; i++) {
    at.setXYZ(i, ...crooked([at.getX(i), at.getY(i), at.getZ(i)]));
  }
  return g;
}

export const potionStallOutside = () => merged(outsideParts());
export const potionStallInside = () => merged(insideParts());
export const potionStallGlow = () => merged(glowParts());
export function potionStallFumes(): Geometry {
  const g = mergeGeometries(fumeParts()) as Geometry;
  // (Where they'll be: its own corners are all round the origin.)
  g.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(CAULDRON.x, 1.6, CAULDRON.z),
    1.4,
  );
  return g;
}
