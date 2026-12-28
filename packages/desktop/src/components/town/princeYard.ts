import { mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import { box, disc, painted, TOWN_HALL_IRON, tris } from "./Buildings";
import {
  BRASS,
  beam,
  CREAM,
  drum,
  LEAVES,
  stand,
  TIMBER,
  TIMBER_DARK,
  type V3,
  WOODS,
} from "./joinery";
import { type InsideLamp, lampLit, shining } from "./lamplight";
import {
  CHAIR,
  CRATER,
  FALLEN_FIN,
  LANTERN_POST,
  SHEEP_BOX,
  VOLCANO,
} from "./princeHousePlan";
import {
  type Add,
  between,
  DOOR_AT,
  type Geometry,
  oneOf,
  pebble,
  type Rand,
  round,
  STONES,
  skin,
  TURN,
} from "./princeHouseShapes";

// What's round the Lil Prince's rocket (in the house's frame, see
// princeHousePlan.ts): the crater it made, the volcano he cooks on, the chair
// he watches sunsets from, his sheep, in its box, the star-shaped lantern's
// post, and a baobab he keeps an eye on.

const SOIL = ["#6f5139", "#60452f", "#7d5d42"];
const SOIL_DEEP = ["#46352a", "#3d2e25"];
const TURF = ["#3b6a3f", "#335e39"];
const ROCK = ["#5b4f5e", "#4d4351", "#6a5a66"];

// ---- The crater. ----

/** How high the earth is heaped, at an angle round it: highest on the side
 * the rocket was going, away from its tail, and not at all before the
 * door. */
const heaped = (angle: number) =>
  THREE.MathUtils.smoothstep(between(angle, DOOR_AT), 0.5, 0.95) *
  (0.56 + 0.16 * Math.cos(angle));

/** The heap itself, all the way round. (Where there's none of it, it's sunk
 * under the lawn.) */
function heap(rand: Rand, add: Add) {
  const AROUND = 28;
  const lumps = Array.from({ length: AROUND }, () => [rand(), rand()]);
  const ring = (out: number, up: number, rough: number) =>
    round(AROUND, (a, k) => {
      const [i, j] = lumps[k];
      const r = out * (1 + rough * (i - 0.5));
      return [
        Math.cos(a) * r,
        heaped(a) * up * (1 + 3 * rough * (j - 0.5)) - 0.05,
        Math.sin(a) * r,
      ];
    });
  const { top, edge } = CRATER;
  skin(
    [
      ring(1.25, 0.35, 0),
      ring(top - 0.3, 0.8, 0.1),
      ring(top, 1.1, 0.16),
      ring((top + edge) / 2, 0.65, 0.16),
      ring(edge, 0, 0.2),
    ],
    (at) => oneOf(at < 1 ? SOIL_DEEP : SOIL, rand),
    add,
  );
}

/** What flew out over the grass: a ragged skirt of it, in spikes, and none on
 * the way to the door. */
function skirt(rand: Rand, add: Add) {
  const { top, edge } = CRATER;
  const SPIKES = 46;
  const spikes = round(SPIKES, (a, k) => {
    const clear = THREE.MathUtils.smoothstep(between(a, DOOR_AT), 0.45, 0.8);
    const far = k % 2 ? 0.1 + rand() * 0.2 : 0.35 + rand() * 1.05;
    const out = top + (edge - top + far) * clear;
    return [Math.cos(a) * out, 0.025, Math.sin(a) * out];
  });
  skin(
    [
      round(SPIKES, (a) => [Math.cos(a) * top, 0.025, Math.sin(a) * top]),
      spikes,
    ],
    () => SOIL[1],
    add,
  );
}

/** Slabs of the lawn, broken off and stood on the heap. */
function slabs(rand: Rand, add: Add) {
  const SLABS = 9;
  for (let i = 0; i < SLABS; i++) {
    const a = DOOR_AT + 0.9 + ((TURN - 1.8) * i) / (SLABS - 1);
    const r = 0.27 + rand() * 0.2;
    const sides = 5 + (i % 2);
    const long = 1 + rand() * 0.5;
    const [turn, roll, pitch] = [
      rand() * TURN,
      (rand() - 0.5) * 0.8,
      0.3 + rand() * 0.6,
    ];
    const out = CRATER.top + 0.1 + rand() * 0.22;
    const slab = (g: Geometry, color: string) =>
      add(
        g
          .rotateY(turn)
          .scale(long, 1, 0.8)
          .rotateZ(roll)
          .rotateX(pitch)
          .rotateY(DOOR_AT - a)
          .translate(
            Math.cos(a) * out,
            heaped(a) * 0.95 - 0.02,
            Math.sin(a) * out,
          ),
        color,
      );
    slab(new THREE.CylinderGeometry(r, r * 0.7, 0.3, sides), SOIL[i % 3]);
    slab(
      new THREE.CylinderGeometry(r * 0.96, r * 1.04, 0.09, sides).translate(
        0,
        0.18,
        0,
      ),
      TURF[i % 2],
    );
  }
}

/** A lump of earth, `r` big. */
const clod = (r: number, turn: number) =>
  new THREE.DodecahedronGeometry(r).scale(1, 0.75, 0.9).rotateY(turn);

/** Clods, lying on the heap and rolled off it; and a little of the same where
 * the fin came down. */
function clods(rand: Rand, add: Add) {
  const { top, edge } = CRATER;
  const CLODS = 22;
  for (let i = 0; i < CLODS; i++) {
    const a = DOOR_AT + 0.85 + (TURN - 1.7) * rand();
    const out = top + 0.3 + rand() ** 1.5 * 1.7;
    const r = 0.1 + rand() * 0.14;
    add(
      clod(r, rand() * 3).translate(
        Math.cos(a) * out,
        r * 0.4 + heaped(a) * Math.max(0, 1 - (out - top) / (edge - top)),
        Math.sin(a) * out,
      ),
      SOIL[i % 3],
    );
  }
  const { x, z } = FALLEN_FIN;
  add(new THREE.ConeGeometry(0.72, 0.42, 7).translate(x, 0.13, z), SOIL[1]);
  for (let i = 0; i < 5; i++) {
    const a = i * 1.35 + 0.5;
    add(
      clod(0.12 + rand() * 0.08, a).translate(
        x + Math.cos(a) * 0.72,
        0.05,
        z + Math.sin(a) * 0.72,
      ),
      SOIL[i % 3],
    );
  }
}

/** The earth thrown up round the rocket. */
function crater(add: Add) {
  const rand = mulberry32(31);
  heap(rand, add);
  skirt(rand, add);
  slabs(rand, add);
  clods(rand, add);
}

// ---- The volcano. ----

/** Its sides: how wide it is, all the way up. */
const VOLCANO_SIDES = [
  [VOLCANO.r, 0],
  [0.78, 0.26],
  [0.63, 0.62],
  [0.55, 0.95],
  [VOLCANO.mouth + 0.09, VOLCANO.high],
];
/** One ring of it, no two sides of it quite the same. */
const volcanoRing = (r: number, y: number, rough: number): V3[] =>
  round(9, (a) => {
    const at = r * (1 + rough * Math.sin(a * 4 + y * 5));
    return [
      VOLCANO.x + Math.cos(a) * at,
      y + (y > 0 ? rough * 0.5 * Math.sin(a * 3 + 1) : 0),
      VOLCANO.z + Math.sin(a) * at,
    ];
  });

/** How many of its rings are its foot, out of the fire's light. */
const VOLCANO_FOOT = 3;

/** Its sides, from one of its rings up to another. */
const volcanoSides = (from: number, to: number, add: Add) =>
  skin(
    VOLCANO_SIDES.slice(from, to).map(([r, y]) => volcanoRing(r, y, 0.09)),
    (ring, side) => ROCK[((from + ring) * 2 + side) % ROCK.length],
    add,
  );

/** The foot of his volcano, a few stones it's thrown out round it. */
function volcanoFoot(add: Add) {
  volcanoSides(0, VOLCANO_FOOT, add);
  for (const [a, out, r] of [
    [2.6, 1.02, 0.17],
    [1.7, 1.05, 0.13],
    [4.1, 1, 0.15],
  ]) {
    add(
      pebble(r, 0.75, a).translate(
        VOLCANO.x + Math.cos(a) * out,
        0.06,
        VOLCANO.z + Math.sin(a) * out,
      ),
      ROCK[1],
    );
  }
}

/** The fire in the volcano, for what it shines on. */
const FIRE: InsideLamp[] = [
  { at: [VOLCANO.x, VOLCANO.high - 0.2, VOLCANO.z], bright: 1.1 },
];

/** The top of the volcano (too warm for snow to lie on): its glowing throat,
 * the lava in it and what's run down its side, and the kettle over it. */
export function volcanoTop(): Geometry[] {
  const { x, z, mouth, high } = VOLCANO;
  const parts: Geometry[] = [];
  const add: Add = (g, color) => parts.push(lampLit(painted(g, color), FIRE));
  const glow = (g: Geometry, color: string, night: number, day: number) =>
    parts.push(shining(painted(g, color), night, day));

  // Its sides: warm at the top, and none of it by where its foot begins.
  const foot = VOLCANO_SIDES[VOLCANO_FOOT - 1][1];
  volcanoSides(VOLCANO_FOOT - 1, VOLCANO_SIDES.length, (g, color) => {
    const side = lampLit(painted(g, color), FIRE);
    const { position, lamp } = side.attributes;
    for (let i = 0; i < lamp.count; i++) {
      const up = THREE.MathUtils.smoothstep(position.getY(i), foot, high);
      lamp.setXY(i, lamp.getX(i) * up, lamp.getY(i) * up);
    }
    parts.push(side);
  });
  // Over the rim, and down inside to the lava.
  skin(
    [
      volcanoRing(mouth + 0.09, high, 0.09),
      volcanoRing(mouth, high + 0.02, 0.09),
      volcanoRing(mouth * 0.8, high - 0.3, 0.05),
    ],
    (ring, side) => (ring ? "#8a4a38" : ROCK[side % 3]),
    add,
  );
  const pool = (r: number, y: number) =>
    drum(r, 0.02, 9).translate(x, high - y, z);
  glow(pool(mouth * 0.95, 0.22), "#ff6a1c", 0.75, 0.55);
  glow(pool(mouth * 0.5, 0.21).translate(0.03, 0, 0.04), "#ffc04a", 0.8, 0.6);

  // Two runs of lava, from the rim down over the outside.
  const run = (angle: number, wide: number, end: number) => {
    const DOWN = 5;
    const at = (k: number, side: number): V3 => {
      const v = (k / DOWN) * end;
      const y = high * (1 - v);
      // (Out as far as the side of it is at that height.)
      const up = VOLCANO_SIDES.findIndex(([, h]) => h >= y - 1e-6);
      const [r1, h1] = VOLCANO_SIDES[Math.max(up, 1)];
      const [r0, h0] = VOLCANO_SIDES[Math.max(up, 1) - 1];
      const r = r0 + ((r1 - r0) * (y - h0)) / (h1 - h0);
      const a = angle + 0.1 * Math.sin(k * 1.9);
      const half = wide * (1 - 0.5 * v) * side;
      const out = r * (1 + 0.09 * Math.sin(a * 4 + y * 5)) + 0.035;
      return [
        x + Math.cos(a) * out - Math.sin(a) * half,
        y + 0.03,
        z + Math.sin(a) * out + Math.cos(a) * half,
      ];
    };
    const points: V3[] = [];
    for (let k = 0; k < DOWN; k++) {
      const [a, b, c, d] = [at(k, -1), at(k, 1), at(k + 1, 1), at(k + 1, -1)];
      points.push(a, b, c, a, c, d);
    }
    points.push(at(DOWN, -1), at(DOWN, 1), at(DOWN + 0.6, 0));
    glow(tris(...points), "#ff7a24", 0.7, 0.4);
  };
  run(1.15, 0.1, 0.62);
  run(2.7, 0.075, 0.4);

  // The kettle, on two bars over the back of the mouth.
  for (const dz of [-0.26, 0.02]) {
    add(
      box(mouth * 2 + 0.24, 0.05, 0.05, x, high + 0.08, z + dz),
      TOWN_HALL_IRON,
    );
  }
  const ENAMEL = "#8cc3d8";
  const kettle = (g: Geometry, color: string) =>
    add(g.rotateY(0.5).translate(x, high + 0.1, z - 0.12), color);
  kettle(
    new THREE.LatheGeometry(
      [
        [0.13, 0],
        [0.21, 0.06],
        [0.2, 0.17],
        [0.1, 0.27],
        [0, 0.28],
      ].map(([across, y]) => new THREE.Vector2(across, y)),
      9,
    ),
    ENAMEL,
  );
  kettle(new THREE.IcosahedronGeometry(0.045, 0).translate(0, 0.31, 0), BRASS);
  kettle(beam([0.16, 0.08, 0], [0.34, 0.24, 0], 0.06), ENAMEL);
  kettle(
    new THREE.TorusGeometry(0.17, 0.022, 4, 8, Math.PI).translate(0, 0.24, 0),
    TIMBER_DARK,
  );
  return parts;
}

// ---- His things. ----

/** The chair, small and wooden, turned to the sunset; his scarf over the back
 * of it. */
function chair(add: Add) {
  const parts: Geometry[] = [];
  const colors: string[] = [];
  const put: Add = (g, color) => {
    parts.push(g);
    colors.push(color);
  };
  // Made facing +z, its back behind.
  const [half, seat, high] = [0.25, 0.5, 1.22];
  for (const x of [-half, half]) {
    put(beam([x * 1.12, 0, half * 1.1], [x, seat, half], 0.09), TIMBER);
    put(beam([x * 1.12, 0, -half * 1.2], [x, seat, -half], 0.09), TIMBER);
    put(beam([x, seat, -half], [x * 1.05, high, -half - 0.12], 0.09), TIMBER);
  }
  put(box(half * 2 + 0.14, 0.09, half * 2 + 0.14, 0, seat, 0), WOODS[2]);
  put(box(half * 2, 0.14, 0.06, 0, 0.8, -half - 0.055), WOODS[0]);
  put(box(half * 2 + 0.02, 0.17, 0.07, 0, 1.1, -half - 0.1), WOODS[2]);
  // The scarf: over the top, an end hanging down either side of it.
  const SCARF = "#f4bd35";
  const back = -half - 0.11;
  put(box(0.2, 0.07, 0.2, -0.08, 1.21, back), SCARF);
  put(box(0.2, 0.6, 0.05, -0.08, 0.92, back - 0.09).rotateZ(0.02), SCARF);
  put(box(0.19, 0.34, 0.05, -0.07, 1.05, back + 0.09), SCARF);
  put(box(0.205, 0.07, 0.055, -0.08, 0.7, back - 0.09), "#d8862a");
  for (const [i, g] of stand(
    parts,
    CHAIR.x,
    0,
    CHAIR.z,
    -DOOR_AT + 0.12,
  ).entries()) {
    add(g, colors[i]);
  }
}

/** Where the holes in the side of the sheep's box are, along it, and how big
 * they are. */
const HOLES = [-0.29, 0, 0.29];
const HOLE = 0.1;

/** The box his sheep is in: boards, battened at the corners, three round
 * holes in its side for the sheep to breathe through (and look out of). */
function sheepBox(add: Add) {
  const { x, z, w, h, d, yaw } = SHEEP_BOX;
  const put: Add = (g, color) => add(g.rotateY(yaw).translate(x, 0, z), color);
  const BOARDS = 3;
  for (let i = 0; i < BOARDS; i++) {
    const tall = h / BOARDS;
    put(
      box(w, tall - 0.015, d, 0, tall * (i + 0.5) + 0.03, 0),
      WOODS[i % 2 ? 0 : 2],
    );
  }
  for (const side of [-1, 1]) {
    for (const front of [-1, 1]) {
      const [px, pz] = [(side * w) / 2, (front * d) / 2];
      put(box(0.12, h + 0.06, 0.12, px, h / 2 + 0.03, pz), TIMBER);
    }
  }
  put(box(w + 0.16, 0.08, d + 0.16, 0, h + 0.07, 0), WOODS[1]);
  const face = d / 2 + 0.01;
  for (const at of HOLES) {
    put(disc(HOLE, 0.03).translate(at, h * 0.55, face), "#2a1c14");
  }
  // A pair of eyes at the middle one, and wool at the next.
  for (const eye of [-0.04, 0.04]) {
    put(disc(0.024, 0.02).translate(eye, h * 0.55 + 0.015, face + 0.02), CREAM);
  }
  put(
    new THREE.IcosahedronGeometry(0.075, 1)
      .scale(1, 1, 0.5)
      .translate(HOLES[2] - 0.02, h * 0.55 - 0.02, face + 0.01),
    "#fbf6ea",
  );
}

/** Where the star-shaped lantern hangs from. */
export const HOOK: V3 = [LANTERN_POST.x - 0.42, 2.16, LANTERN_POST.z + 0.12];

/** The lantern's post: a crook of dark wood, leaning toward the door. */
function lanternPost(add: Add) {
  const { x, z } = LANTERN_POST;
  const bend: V3[] = [
    [x, 0, z],
    [x + 0.04, 1.75, z],
    [x - 0.03, 2.2, z + 0.03],
    [x - 0.22, 2.38, z + 0.08],
    [HOOK[0], HOOK[1] + 0.1, HOOK[2]],
    [HOOK[0], HOOK[1], HOOK[2]],
  ];
  for (let i = 0; i + 1 < bend.length; i++) {
    add(beam(bend[i], bend[i + 1], i ? 0.085 : 0.11), TIMBER_DARK);
  }
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7;
    add(
      pebble(0.13, 0.7, a).translate(
        x + Math.cos(a) * 0.13,
        0.04,
        z + Math.sin(a) * 0.13,
      ),
      STONES[i % 3],
    );
  }
}

/** A baobab, while it's small: a fat little trunk in a pot by the door, where
 * he can keep an eye on it. */
function baobab(add: Add) {
  const [x, z] = [-1.45, 2.5];
  const at = (g: Geometry, y: number) => g.translate(x, y, z);
  add(at(new THREE.CylinderGeometry(0.25, 0.17, 0.3, 9), 0.15), "#c9653f");
  add(at(new THREE.CylinderGeometry(0.29, 0.29, 0.08, 9), 0.31), "#b45535");
  add(at(new THREE.CylinderGeometry(0.075, 0.15, 0.36, 7), 0.5), "#a58a78");
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 0.4;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const tip: V3 = [x + c * 0.2, 0.84, z + s * 0.2];
    add(beam([x, 0.64, z], tip, 0.06), "#a58a78");
    add(
      new THREE.IcosahedronGeometry(0.14, 0)
        .scale(1.15, 0.7, 1.15)
        .translate(tip[0], tip[1] + 0.05, tip[2]),
      LEAVES[i],
    );
  }
}

/** All of it out in the open, which takes the snow. */
export function yardOutside(add: Add) {
  crater(add);
  volcanoFoot(add);
  chair(add);
  sheepBox(add);
  lanternPost(add);
  baobab(add);
}
