import { mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import { box, disc, painted, TOWN_HALL_IRON, windowPhase } from "./Buildings";
import { BRASS, beam, drum, type V3, WOODS } from "./joinery";
import { type InsideLamp, lampLit, shining } from "./lamplight";
import { COUGH, DOOR, ENGINE, FALLEN_FIN, ROCKET } from "./princeHousePlan";
import {
  type Add,
  between,
  DOOR_AT,
  type Geometry,
  GOLD,
  GOLD_DEEP,
  hoop,
  oneOf,
  raisedStar,
  round,
  STONES,
  skin,
  starOutline,
  TURN,
} from "./princeHouseShapes";

// The rocket the Lil Prince lives in: fat and round as a toy, stood on its
// nose where it came down. From the ground up: what shows of the red nose,
// folded up like paper; the cream middle he lives in, with his door, his
// round windows and the boards over the worst of the holes; the tail,
// painted like the night it came out of; three red fins and the stump of a
// fourth; and the engine, which never quite went out.
//
// All but the door is in the rocket's own frame (see ROCKET), and turned into
// the house's as it's handed on.

const RED = ["#dc4a3b", "#b93a31"];
const CREAM = ["#f4e8cc", "#ebdfc0", "#fbf3df"];
const NIGHT = ["#3f4b9d", "#394491", "#4651a7"];
/** The end of the tail, blackened by the engine. */
const SOOTY = ["#2c2f55", "#25284a"];
const STEEL = "#cbbfa6";
const IRON = "#6a6874";
const IRON_DARK = "#45434f";
const COPPER = "#b9713a";
const RIM = "#dca03f";
/** The pale green of his coat, and a shade under it. */
const COAT = ["#a9d398", "#97c487"];

// ---- The hull. ----

/** How wide it is where it's widest, how far up that is, and how soon it
 * narrows either way from there. */
const HULL = { r: 1.88, widest: 2.3, narrows: 0.292 };
/** How far up it its parts end: the red nose, the cream middle and the
 * tail. */
const NOSE = 1.45;
export const MIDDLE = 3.5;
export const TAIL = 6.05;
const SIDES = 16;

/** How wide the hull is this far up it, from its middle. */
export const girth = (y: number) =>
  HULL.r * Math.cos((y - HULL.widest) * HULL.narrows);

/** The hole torn in its side: how far up it, how far round it, and how
 * big. */
export const HOLE = { y: 2.78, angle: DOOR_AT - 0.64, r: 0.56 };
/** Where it's dented: how far up it and round it, how deep, and how wide. */
const DENTS = [
  { ...HOLE, deep: 0.12, wide: 0.6 },
  { y: 2.5, angle: DOOR_AT + 2.2, deep: 0.38, wide: 0.75 },
  { y: 4.5, angle: DOOR_AT - 2.5, deep: 0.28, wide: 0.65 },
];

/** A spot on the hull: this far up it, at an angle round it, this far off
 * it. */
export function hullAt(y: number, angle: number, off = 0): V3 {
  const wide = girth(y);
  let r = wide + off;
  for (const dent of DENTS) {
    const away = Math.hypot(y - dent.y, between(angle, dent.angle) * wide);
    r -= dent.deep * Math.exp(-((away / dent.wide) ** 2));
  }
  return [Math.cos(angle) * r, y, Math.sin(angle) * r];
}

/** Stands something made facing +z on the hull at a spot, its top toward
 * the tail. */
export function onHull(y: number, angle: number, off = 0): THREE.Matrix4 {
  const { r, widest, narrows } = HULL;
  const slope = -r * narrows * Math.sin((y - widest) * narrows);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const up = new THREE.Vector3(slope * c, 1, slope * s).normalize();
  const out = new THREE.Vector3(c, -slope, s).normalize();
  const side = new THREE.Vector3().crossVectors(up, out);
  return new THREE.Matrix4()
    .makeBasis(side, up, out)
    .setPosition(...hullAt(y, angle, off));
}

const hullRing = (y: number, off = 0) => round(SIDES, (a) => hullAt(y, a, off));

/** Its plates, each two faces wide and its own shade. */
function plated(shades: string[], seed: number) {
  const rand = mulberry32(seed);
  let shade = shades[0];
  return (_: number, side: number) => {
    if (side % 2 === 0) shade = oneOf(shades, rand);
    return shade;
  };
}

/** Some of the hull, from this far up it to this far, in so many rings. */
const stretch = (from: number, to: number, rings: number) =>
  Array.from({ length: rings + 1 }, (_, i) =>
    hullRing(from + ((to - from) * i) / rings),
  );

/** A band round it: how far up, how high, and how far it stands off. */
function band(y: number, high: number, off: number, color: string, add: Add) {
  const [low, top] = [y - high / 2, y + high / 2];
  skin(
    [
      hullRing(low, -0.02),
      hullRing(low, off),
      hullRing(top, off),
      hullRing(top, -0.02),
    ],
    () => color,
    add,
  );
}

function hull(add: Add) {
  // The nose: ring in, ring out, less and less crumpled going up.
  const FOLDS = 10;
  const FOOT = -0.35;
  skin(
    Array.from({ length: FOLDS + 1 }, (_, i) => {
      const v = i / FOLDS;
      const fold = (i % 2 ? -0.13 : 0.09) * (1 - v ** 3);
      return round(SIDES, (a) =>
        hullAt(
          FOOT + (NOSE - FOOT) * v + 0.05 * Math.sin(a * 3 + i) * (1 - v),
          a,
          fold,
        ),
      );
    }),
    (fold) => RED[fold % 2],
    add,
  );
  skin(stretch(NOSE, MIDDLE, 5), plated(CREAM, 7), add);
  const SOOT = TAIL - 0.42;
  skin(stretch(MIDDLE, SOOT, 5), plated(NIGHT, 19), add);
  skin(stretch(SOOT, TAIL, 1), plated(SOOTY, 5), add);
  band(NOSE, 0.17, 0.07, RIM, add);
  band(MIDDLE, 0.2, 0.08, RIM, add);
  band(TAIL, 0.16, 0.07, IRON, add);
}

// ---- The fins. ----

const flat = (x: number, y: number) => new THREE.Vector2(x, y);
/** A fin's two edges, in its own plane (out from the rocket's middle, and up
 * it): from the hull out to its tip, and from there back in. */
export const FIN_TIP = flat(2.66, 7.4);
const FIN_OUT = new THREE.CubicBezierCurve(
  flat(girth(3.95) - 0.12, 3.95),
  flat(1.98, 4.45),
  flat(2.58, 5.35),
  FIN_TIP,
).getPoints(10);
const FIN_IN = new THREE.QuadraticBezierCurve(
  FIN_TIP,
  flat(2, 6.2),
  flat(girth(5.85) - 0.12, 5.85),
).getPoints(6);
/** How thick a fin is. */
export const FIN = 0.2;

/** Which way out the whole ones are: to the sunset, over the door, and at
 * the back. The one opposite the sunset broke off. */
export const FINS = [Math.PI, DOOR_AT, -DOOR_AT];
const BROKEN = 0;
/** Where it broke: how many points along its edges. */
const [BROKE_OUT, BROKE_IN] = [3, 5];

/** The break, jagged, from its outer edge to its inner. */
const BREAK = (() => {
  const [a, b] = [FIN_OUT[BROKE_OUT], FIN_IN[BROKE_IN]];
  const across = b.clone().sub(a);
  const up = flat(-across.y, across.x).normalize();
  return [0.17, -0.12, 0.13, -0.16, 0.09].map((jag, i) =>
    a
      .clone()
      .addScaledVector(across, (i + 1) / 6)
      .addScaledVector(up, jag),
  );
})();

type Piece = { g: Geometry; color: string };

/** A flat thing cut to this outline, `thick` through, in the plane of a
 * fin. */
const cut = (outline: THREE.Vector2[], thick: number): Geometry =>
  new THREE.ExtrudeGeometry(new THREE.Shape(outline), {
    depth: thick,
    bevelEnabled: false,
  }).translate(0, 0, -thick / 2);

/** A line this far off a fin's outer edge. */
const beside = (edge: THREE.Vector2[], off: number) =>
  edge.map((at, i) => {
    const before = edge[Math.max(i - 1, 0)];
    const after = edge[Math.min(i + 1, edge.length - 1)];
    const along = after.clone().sub(before).normalize();
    return flat(at.x + along.y * off, at.y - along.x * off);
  });

/** A piece of a fin with this outline: a golden line let into what's left of
 * its outer edge, and a knob on its tip, if it still has that. */
function finPiece(outline: THREE.Vector2[], edge: THREE.Vector2[]): Piece[] {
  const line = [...beside(edge, 0.09), ...beside(edge, -0.05).reverse()];
  const pieces = [
    { g: cut(outline, FIN), color: RED[0] },
    { g: cut(line, FIN * 0.5), color: RIM },
  ];
  const { x, y } = edge[edge.length - 1];
  if (x === FIN_TIP.x && y === FIN_TIP.y) {
    const knob = new THREE.IcosahedronGeometry(0.15, 1).translate(x, y, 0);
    pieces.push({ g: knob, color: RIM });
  }
  return pieces;
}

function fins(add: Add) {
  const put = (pieces: Piece[], angle: number) => {
    for (const { g, color } of pieces) add(g.rotateY(-angle), color);
  };
  for (const angle of FINS) {
    put(finPiece([...FIN_OUT, ...FIN_IN.slice(1)], FIN_OUT), angle);
  }
  put(
    finPiece(
      [...FIN_OUT.slice(0, BROKE_OUT + 1), ...BREAK, ...FIN_IN.slice(BROKE_IN)],
      FIN_OUT.slice(0, BROKE_OUT + 1),
    ),
    BROKEN,
  );
}

/** From a fin's own plane to where the one that broke off stuck in the ground
 * (in the house's frame): the break down, its tip up, leaning. */
export const AS_IT_FELL = (() => {
  const middle = FIN_OUT[BROKE_OUT]
    .clone()
    .add(FIN_IN[BROKE_IN])
    .divideScalar(2);
  const upright = Math.PI / 2 - FIN_TIP.clone().sub(middle).angle();
  return new THREE.Matrix4()
    .makeRotationFromEuler(new THREE.Euler(0.16, -0.7, upright - 0.2, "YXZ"))
    .setPosition(FALLEN_FIN.x, -0.1, FALLEN_FIN.z)
    .multiply(new THREE.Matrix4().makeTranslation(-middle.x, -middle.y, 0));
})();

/** The fin that broke off, in the ground by the house (in its frame). */
export function fallenFin(add: Add) {
  const edge = FIN_OUT.slice(BROKE_OUT);
  const outline = [
    ...edge,
    ...FIN_IN.slice(1, BROKE_IN + 1),
    ...[...BREAK].reverse(),
  ];
  for (const { g, color } of finPiece(outline, edge)) {
    add(g.applyMatrix4(AS_IT_FELL), color);
  }
}

// ---- The engine. ----

/** Its bell, from the throat to the mouth: how wide, and how far up. */
const BELL: [r: number, y: number][] = [
  [0.46, TAIL + 0.08],
  [0.5, TAIL + 0.26],
  [0.67, TAIL + 0.52],
  [0.86, TAIL + 0.8],
  [ENGINE.r, ENGINE.y],
];
/** One ring of it, knocked out of round, more toward the mouth. */
const bellRing = ([r, y]: [number, number], off = 0) =>
  round(SIDES, (a) => {
    const bent = (0.07 * (y - BELL[0][1])) / (ENGINE.y - BELL[0][1]);
    const at = r * (1 + bent * Math.sin(a * 2 + 0.8)) + off;
    return [
      Math.cos(a) * at,
      y + bent * 0.8 * Math.sin(a * 3),
      Math.sin(a) * at,
    ];
  });

/** The outside of the engine: the deck it's bolted to, the bell and its
 * pipes. */
function engine(add: Add) {
  skin([hullRing(TAIL), bellRing(BELL[0], 0.1)], () => IRON_DARK, add);
  skin(
    BELL.map((at) => bellRing(at)),
    (ring) => [IRON_DARK, IRON, COPPER, IRON_DARK][ring],
    add,
  );
  for (const a of [0.7, 2.5, 4.3, 5.6]) {
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const bend: V3 = [c * 0.74, TAIL + 0.38, s * 0.74];
    add(beam([c * 0.72, TAIL, s * 0.72], bend, 0.13), BRASS);
    add(beam(bend, [c * 0.66, TAIL + 0.56, s * 0.66], 0.13), BRASS);
  }
}

/** The fire in its throat, for what it shines on. */
const THROAT: InsideLamp[] = [{ at: [0, TAIL + 0.4, 0], bright: 1.5 }];

/** The inside of the bell, lit by its fire, and the lip of it, still hot. */
export function engineInside(): Geometry[] {
  const parts: Geometry[] = [];
  const mouth = BELL[BELL.length - 1];
  skin(
    [bellRing(mouth, -0.02), bellRing(mouth, 0.05), bellRing(mouth, -0.08)],
    () => "#d9702f",
    (g, color) => parts.push(shining(painted(g, color), 0.75, 0.08)),
  );
  skin(
    [...BELL].reverse().map((at) => bellRing(at, -0.08)),
    () => "#54392f",
    (g, color) => parts.push(lampLit(painted(g, color), THROAT)),
  );
  parts.push(
    shining(
      painted(drum(0.44, 0.03).translate(0, TAIL + 0.18, 0), "#ffa53a"),
      0.9,
      0.8,
    ),
  );
  return parts.map((g) => g.applyMatrix4(ROCKET));
}

/** What's burning in it: its flames (where in the throat, how wide and how
 * tall), and the sparks that fly when it coughs. */
const FLAMES: [x: number, z: number, r: number, high: number][] = [
  [0, 0, 0.36, 1.45],
  [0.3, 0.1, 0.2, 0.95],
  [-0.24, 0.24, 0.22, 1.15],
  [0.02, -0.3, 0.2, 0.9],
];
const SPARKS = 18;

/** A part of the engine's fire, with all its shader needs to know (see
 * `burning`): the spot it comes out of; and which way a spark flies and when
 * in the cough it goes, or, for a flame, its own turn (and -1). */
function ember(g: Geometry, from: THREE.Vector3, what: number[]): Geometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute("uv");
  const n = out.attributes.position.count;
  const [spot, embers] = [new Float32Array(n * 3), new Float32Array(n * 4)];
  for (let i = 0; i < n; i++) {
    from.toArray(spot, i * 3);
    embers.set(what, i * 4);
  }
  out.setAttribute("from", new THREE.BufferAttribute(spot, 3));
  out.setAttribute("ember", new THREE.BufferAttribute(embers, 4));
  return out;
}

/** The engine's fire, flames and sparks. */
export function engineFire(): Geometry[] {
  // (Flames go straight up, whichever way the engine points.)
  const flames = FLAMES.map(([x, z, r, high], i) => {
    const from = new THREE.Vector3(x, ENGINE.y - 0.52, z).applyMatrix4(ROCKET);
    const cone = new THREE.ConeGeometry(r, high, 6);
    cone.translate(from.x, from.y + high / 2, from.z);
    return ember(cone, from, [i * 1.7, high, 0, -1]);
  });
  const rand = mulberry32(88);
  const mouth = new THREE.Vector3(0, ENGINE.y - 0.2, 0).applyMatrix4(ROCKET);
  const sparks = Array.from({ length: SPARKS }, (_, i) => {
    const [beat, hard] = COUGH.beats[i % COUGH.beats.length];
    const [a, wide] = [rand() * TURN, 0.35 * Math.sqrt(rand())];
    const way = new THREE.Vector3(Math.cos(a) * wide, 1, Math.sin(a) * wide)
      .transformDirection(ROCKET)
      .multiplyScalar((2.6 + rand() * 2.4) * (0.5 + hard / 2));
    return ember(
      new THREE.TetrahedronGeometry(0.1 + rand() * 0.07).translate(
        ...mouth.toArray(),
      ),
      mouth,
      [...way.toArray(), beat + rand() * 0.12],
    );
  });
  return [...flames, ...sparks];
}

// ---- The door. ----

/** The upright boards of a round door: slices of a circle, `r` big. */
function doorBoards(r: number, deep: number, add: Add) {
  const BOARDS = 5;
  const edge = (i: number) => -r + (2 * r * i) / BOARDS;
  for (let i = 0; i < BOARDS; i++) {
    const [x0, x1] = [edge(i), edge(i + 1)];
    const STEPS = 6;
    const top = Array.from({ length: STEPS + 1 }, (_, k) => {
      const x = x0 + ((x1 - x0) * k) / STEPS;
      return flat(x, Math.sqrt(Math.max(0, r * r - x * x)));
    });
    const bottom = top.map(({ x, y }) => flat(x, -y)).reverse();
    add(
      new THREE.ExtrudeGeometry(new THREE.Shape([...top, ...bottom]), {
        depth: deep,
        bevelEnabled: false,
      }).translate(0, DOOR.y, DOOR.z - deep),
      COAT[i % 2],
    );
  }
}

/** The little round window in the door: how high in it, and how big. */
const PEEPHOLE = { y: 0.34, r: 0.27 };

/** The door, upright in its own frame let into the side: a star for a knob, a
 * peephole, and the hatch that used to be there for a ramp. */
function door(add: Add) {
  const { r, y, z } = DOOR;
  doorBoards(r, 0.3, add);
  add(hoop(r + 0.21, r - 0.03, 1.1).translate(0, y, z - 1.06), STEEL);
  add(hoop(r + 0.3, r - 0.04, 0.17).translate(0, y, z - 0.08), RIM);
  const BOLTS = 12;
  for (let i = 0; i < BOLTS; i++) {
    const a = ((i + 0.5) / BOLTS) * TURN;
    const at = r + 0.14;
    add(
      drum(0.055, 0.06, 6)
        .rotateX(DOOR_AT)
        .translate(Math.cos(a) * at, y + Math.sin(a) * at, z + 0.08),
      IRON_DARK,
    );
  }
  add(raisedStar(0.16, 0.09, 0.08).translate(0.5, y - 0.14, z + 0.05), GOLD);
  add(
    hoop(PEEPHOLE.r + 0.08, PEEPHOLE.r - 0.02, 0.09, 14).translate(
      0,
      y + PEEPHOLE.y,
      z - 0.02,
    ),
    RIM,
  );
  for (const dy of [-0.42, 0.42]) {
    add(box(0.42, 0.09, 0.05, -0.6, y + dy, z + 0.02), GOLD_DEEP);
  }
  // The ramp, down to the ground, with treads across it.
  const RAMP = { wide: 1.35, long: 1.15, high: 0.17 };
  const pitch = Math.asin(RAMP.high / RAMP.long);
  const ramp = (g: Geometry, color: string) =>
    add(
      g
        .rotateX(pitch)
        .rotateY(0.05)
        .translate(0.02, RAMP.high / 2, z + 0.1 + RAMP.long / 2),
      color,
    );
  ramp(box(RAMP.wide, 0.09, RAMP.long, 0, 0, 0), IRON);
  for (let i = 0; i < 4; i++) {
    const along = -RAMP.long / 2 + 0.2 + i * 0.26;
    ramp(box(RAMP.wide - 0.24, 0.05, 0.07, 0, 0.06, along), STONES[1]);
  }
}

// ---- The windows, and what's on its side. ----

/** His round windows: how far up the hull, how far round it, and how big. */
const WINDOWS = [
  { y: 2.88, angle: DOOR_AT, r: 0.36 },
  { y: 2.52, angle: DOOR_AT + 0.96, r: 0.34 },
  { y: 2.04, angle: DOOR_AT - 1.14, r: 0.34 },
  { y: 2.7, angle: -DOOR_AT - 0.62, r: 0.36 },
  { y: 2.12, angle: -DOOR_AT + 0.72, r: 0.36 },
];

/** Their brass rims, each with a star in its glazing. */
function windowFrames(add: Add) {
  for (const { y, angle, r } of WINDOWS) {
    const set = (g: Geometry, color: string) =>
      add(g.applyMatrix4(onHull(y, angle)), color);
    set(hoop(r + 0.13, r - 0.02, 0.3, 14).translate(0, 0, -0.18), RIM);
    set(starOutline(r, 0.07, 0.05).translate(0, 0, 0.05), RIM);
  }
}

/** The hatch his telescope looks out of, in the tail. */
const HATCH = { y: 4.3, angle: DOOR_AT - 0.74, r: 0.38 };

/** His telescope: three tubes, each wider than the last, a ring at each end;
 * and the hatch it looks out of, its lid hanging open. */
function telescope(add: Add) {
  const { y, angle, r } = HATCH;
  const set = (g: Geometry, color: string) =>
    add(g.applyMatrix4(onHull(y, angle)), color);
  set(hoop(r + 0.13, r - 0.03, 0.26, 14).translate(0, 0, -0.12), RIM);
  set(disc(r, 0.04).translate(0, 0, 0.04), "#1d1c2b");
  const hinge = r + 0.14;
  const lid = (g: Geometry, color: string) =>
    set(
      g.translate(-hinge, 0, 0).rotateY(2.1).translate(hinge, 0, 0.12),
      color,
    );
  lid(disc(r, 0.06), STEEL);
  lid(hoop(r + 0.09, r - 0.03, 0.1, 14).translate(0, 0, -0.05), RIM);
  const tube = (from: number, long: number, wide: number, color: string) =>
    set(
      drum(wide, long, 9)
        .translate(0, from, 0)
        .rotateX(DOOR_AT - 0.5)
        .translate(0, -0.1, -0.12),
      color,
    );
  tube(0, 0.6, 0.11, BRASS);
  tube(0.5, 0.42, 0.145, "#c8963a");
  tube(0.86, 0.36, 0.185, BRASS);
  tube(0.84, 0.07, 0.21, "#a8762c");
  tube(1.18, 0.08, 0.215, "#a8762c");
  tube(1.235, 0.03, 0.17, "#9fd4ea");
}

/** The hole's shape, jagged as a star, this much bigger than it is and this
 * far off the hull. */
export const torn = (bigger: number, off: number) =>
  raisedStar(HOLE.r + bigger, 0, 0, 7)
    .rotateZ(0.2)
    .applyMatrix4(onHull(HOLE.y, HOLE.angle, off));

/** The plates he's patched it with, that never came off this rocket: how far
 * up it and round it, how big, and how crooked. */
const PLATES = [
  { y: 2.05, angle: DOOR_AT + 1.62, w: 0.86, h: 0.6, roll: 0.14 },
  { y: 2.85, angle: -DOOR_AT + 0.1, w: 0.74, h: 0.74, roll: -0.2 },
  { y: 4.7, angle: DOOR_AT + 0.75, w: 0.6, h: 0.5, roll: 0.18 },
];
const PLATE_COLORS = ["#8fb8b4", "#c98a5a", "#8fb8b4"];

/** What he's mended it with: boards nailed over the hole, and plates. */
function patches(add: Add) {
  add(torn(0.1, 0.055), STEEL);
  add(torn(0, 0.065), "#1d1a24");
  for (const [i, [up, roll, long]] of [
    [-0.3, 0.16, 0.9],
    [0.02, -0.12, 1.06],
    [0.31, 0.08, 0.8],
  ].entries()) {
    const board = (g: Geometry, color: string) =>
      add(
        g
          .rotateZ(roll)
          .translate(0, up, 0)
          .applyMatrix4(onHull(HOLE.y, HOLE.angle, 0.13)),
        color,
      );
    board(box(long, 0.17, 0.07, 0, 0, 0), WOODS[i]);
    for (const end of [-1, 1]) {
      board(
        box(0.06, 0.06, 0.04, end * (long / 2 - 0.1), 0, 0.045),
        TOWN_HALL_IRON,
      );
    }
  }
  for (const [i, { y, angle, w, h, roll }] of PLATES.entries()) {
    const plate = (g: Geometry, color: string) =>
      add(g.rotateZ(roll).applyMatrix4(onHull(y, angle, 0.03)), color);
    plate(box(w, h, 0.09, 0, 0, 0), PLATE_COLORS[i]);
    for (const x of [-1, 1]) {
      for (const up of [-1, 1]) {
        plate(
          box(0.08, 0.08, 0.05, x * (w / 2 - 0.09), up * (h / 2 - 0.09), 0.05),
          IRON_DARK,
        );
      }
    }
  }
}

/** Its aerial, bent, and where the little light on the end of it is. */
const AERIAL: V3[] = [
  [0, 0, 0],
  [0, 0.12, 0.42],
  [0.12, 0.5, 0.5],
  [-0.08, 0.72, 0.72],
];
const AERIAL_AT = { y: 5.15, angle: DOOR_AT + 0.72 };
const AERIAL_FOOT = onHull(AERIAL_AT.y, AERIAL_AT.angle);
export const BEACON = new THREE.Vector3(...AERIAL[3])
  .applyMatrix4(AERIAL_FOOT)
  .toArray();

function aerial(add: Add) {
  for (const [i, to] of AERIAL.slice(1).entries()) {
    add(beam(AERIAL[i], to, 0.06).applyMatrix4(AERIAL_FOOT), IRON_DARK);
  }
  add(drum(0.13, 0.08, 7).rotateX(DOOR_AT).applyMatrix4(AERIAL_FOOT), RIM);
}

/** What's on the tail besides its stars: how far up it and round it, and how
 * much room it takes. */
export const ON_TAIL = [
  { ...HATCH, room: HATCH.r + 0.16 },
  { ...PLATES[2], room: PLATES[2].w * 0.65 },
  { ...AERIAL_AT, room: 0.2 },
];

// ---- All of it. ----

/** The outside of the rocket, door and all (in the house's frame). */
export function rocketOutside(add: Add) {
  const aboard: Add = (g, color) => add(g.applyMatrix4(ROCKET), color);
  hull(aboard);
  fins(aboard);
  engine(aboard);
  windowFrames(aboard);
  telescope(aboard);
  patches(aboard);
  aerial(aboard);
  door(add);
}

/** Its windows' glass, each lit at dusk in its own turn (see windowPhase). */
export function rocketGlass(): Geometry[] {
  const pane = (g: Geometry, color: string, at: V3) => {
    const glass = painted(g, color);
    const n = glass.attributes.position.count;
    glass.setAttribute(
      "phase",
      new THREE.BufferAttribute(
        new Float32Array(n).fill(windowPhase(...at)),
        1,
      ),
    );
    return glass;
  };
  const peephole: V3 = [0, DOOR.y + PEEPHOLE.y, DOOR.z + 0.02];
  return [
    pane(disc(PEEPHOLE.r, 0.04).translate(...peephole), "#ffd9a0", peephole),
    ...WINDOWS.flatMap(({ y, angle, r }) => {
      const at = onHull(y, angle).premultiply(ROCKET);
      const spot = hullAt(y, angle);
      return [
        pane(disc(r, 0.04).applyMatrix4(at), "#ffd9a0", spot),
        pane(
          raisedStar(r * 0.86, 0, 0)
            .translate(0, 0, 0.03)
            .applyMatrix4(at),
          "#ffffff",
          spot,
        ),
      ];
    }),
  ];
}
