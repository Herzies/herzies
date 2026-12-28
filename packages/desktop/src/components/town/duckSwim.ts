import { mulberry32 } from "@herzies/shared";

/**
 * How a family of ducks lives on its water: a mother and her ducklings,
 * kept apart from the scene (no THREE, no React) so it can be tested on its
 * own; Ducks draws them, duckPlan says where they live.
 *
 * What makes them ducks:
 *  - The mother picks somewhere to go, finds her way round what's afloat,
 *    and swims there in easy curves: along the shore and past the lilies
 *    one time, straight out over open water the next. Then she stops a
 *    while. She remembers where she's been lately, and goes elsewhere.
 *  - The ducklings follow the very way she swam, each as far behind as it
 *    likes, on its own side of it. Now and then one dawdles, then hurries
 *    after the rest. When she stops they gather and poke about round her.
 *  - Whoever floats still tips up for something under the water, shakes its
 *    tail, or stands up and flaps.
 *  - Somebody walking up sends them off the other way, all together.
 *
 * Everything moves in fixed steps, drawn part way between the last two, so
 * it goes the same at any frame rate; and nothing's allocated per step.
 */

/** Every number that sets the feel, in units and seconds. */
export const DUCK = {
  /** The fastest anything of theirs moves, whatever it's doing. */
  top: 1.1,
  /** How fast the mother swims on a short trip, and on a long one. */
  cruise: [0.34, 0.6],
  /** ...and with somebody after her. */
  hurry: 0.98,
  /** How fast a duckling goes to catch up. */
  catchUp: 0.92,
  /** Somebody this close sends them off; this far off, they settle. */
  shy: 4.5,
  calm: 7.5,
  /** How long the mother stops for. */
  rest: [5, 16],
  /** How far behind her the first duckling likes to be, and each behind
   * the one before. */
  first: [0.95, 1.25],
  next: [0.5, 1.05],
  /** How near the ducklings stay when she stops. */
  gather: 2,
} as const;

type Span = readonly [number, number];

/** The fixed step everything moves at. */
const STEP = 1 / 30;
/** The most of a frame that counts: longer than this, nobody was looking. */
const LONGEST_FRAME = 0.25;

const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v;
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** An exponential approach, `rate` a second. */
const approach = (v: number, to: number, rate: number) =>
  v + (to - v) * (1 - Math.exp(-rate * STEP));

// --- Their water -------------------------------------------------------------

/** Their stretch of water, sounded on a grid of points: how much room there
 * is at each, and where they go. */
export type Water = {
  /** The grid's first point, and how many a side. */
  x0: number;
  z0: number;
  n: number;
  /** How far each point is from the nearest bank, or thing afloat. */
  room: Float32Array;
  /** The points the mother goes to: all to be reached from home. */
  open: Int32Array;
  isOpen: Uint8Array;
  /** Where home is: the roomiest spot by where they were painted. */
  x: number;
  z: number;
  /** How far the mother's middle, and a duckling's, keep off the banks. */
  berth: number;
  littleBerth: number;
  /** How much water there is for ducklings, in square units. */
  area: number;
};

/** Something afloat they go round: a circle on the water. */
export type Obstacle = { x: number; z: number; r: number };

/** How far apart the grid's points are. */
const GRID = 0.25;
/** Further than this from something afloat, it makes no difference to
 * them. */
const MINDS = 3;
/** The grid goes on this far past where the mother goes. */
const BEYOND = 1.5;
/** Home's looked for this near where they were painted. */
const BY_HOME = 0.75;
/** How far they keep off, where there's room to. */
const BERTH = 0.45;
const LITTLE_BERTH = 0.3;

/** Sounds the water within `reach` of (x, z): `floats` says where there's
 * enough of it, `things` what's in the way. */
export function soundWater(
  x: number,
  z: number,
  reach: number,
  floats: (x: number, z: number) => boolean,
  things: readonly Obstacle[],
): Water {
  const half = Math.ceil((reach + BEYOND) / GRID);
  const n = half * 2 + 1;
  const [x0, z0] = [x - half * GRID, z - half * GRID];
  const room = new Float32Array(n * n);
  const off = (k: number) =>
    Math.hypot(x0 + (k % n) * GRID - x, z0 + Math.floor(k / n) * GRID - z);

  // Out from home over the water joined to it, so a pond costs a pond.
  const asked = new Uint8Array(n * n);
  const found: number[] = [];
  const ask = (i: number, j: number) => {
    const k = j * n + i;
    if (i < 0 || j < 0 || i >= n || j >= n || asked[k]) return;
    asked[k] = 1;
    if (floats(x0 + i * GRID, z0 + j * GRID)) found.push(k);
  };
  const near = Math.ceil(BY_HOME / GRID);
  for (let j = -near; j <= near; j++) {
    for (let i = -near; i <= near; i++) ask(half + i, half + j);
  }
  for (let at = 0; at < found.length; at++) {
    const [i, j] = [found[at] % n, Math.floor(found[at] / n)];
    ask(i + 1, j);
    ask(i - 1, j);
    ask(i, j + 1);
    ask(i, j - 1);
  }

  // How far each is from the bank: passed along from point to point, down
  // the grid and back up.
  for (const k of found) room[k] = reach;
  const DIAGONAL = GRID * Math.SQRT2;
  const on = (i: number) => i >= 0 && i < n;
  for (const s of [-1, 1]) {
    for (let at = 0; at < n * n; at++) {
      const k = s < 0 ? at : n * n - 1 - at;
      if (room[k] === 0) continue;
      const [i, j] = [k % n, Math.floor(k / n)];
      let least = room[k];
      if (on(i + s)) least = Math.min(least, room[k + s] + GRID);
      if (on(j + s)) {
        const next = k + s * n;
        least = Math.min(least, room[next] + GRID);
        if (on(i + s)) least = Math.min(least, room[next + s] + DIAGONAL);
        if (on(i - s)) least = Math.min(least, room[next - s] + DIAGONAL);
      }
      room[k] = least;
    }
  }
  // The bank's somewhere between the last point afloat and the next.
  for (const k of found) room[k] -= GRID / 2;
  for (const t of things) {
    const far = t.r + MINDS;
    const [i0, i1] = [t.x - far - x0, t.x + far - x0].map((d) => d / GRID);
    const [j0, j1] = [t.z - far - z0, t.z + far - z0].map((d) => d / GRID);
    for (let j = Math.max(0, Math.ceil(j0)); j <= Math.min(n - 1, j1); j++) {
      for (let i = Math.max(0, Math.ceil(i0)); i <= Math.min(n - 1, i1); i++) {
        const k = j * n + i;
        if (room[k] === 0) continue;
        const off = Math.hypot(x0 + i * GRID - t.x, z0 + j * GRID - t.z) - t.r;
        room[k] = Math.max(0, Math.min(room[k], off));
      }
    }
  }

  // Home, and all there is to reach from it without squeezing.
  let home = half * n + half;
  for (const k of found) {
    if (off(k) <= BY_HOME && room[k] > room[home]) home = k;
  }
  const berth = Math.min(BERTH, room[home] * 0.75);
  const littleBerth = Math.min(LITTLE_BERTH, berth);
  const isOpen = new Uint8Array(n * n);
  const open = [home];
  isOpen[home] = 1;
  for (let at = 0; at < open.length; at++) {
    for (const step of [1, -1, n, -n]) {
      const k = open[at] + step;
      if (isOpen[k] || off(k) > reach || room[k] <= 0 || room[k] < berth)
        continue;
      isOpen[k] = 1;
      open.push(k);
    }
  }
  return {
    x0,
    z0,
    n,
    room,
    open: Int32Array.from(open),
    isOpen,
    x: x0 + (home % n) * GRID,
    z: z0 + Math.floor(home / n) * GRID,
    berth,
    littleBerth,
    area: room[home] > 0 ? open.length * GRID * GRID : 0,
  };
}

/** How much room there is at (x, z): 0 on the bank, and off the grid. */
function roomAt(w: Water, x: number, z: number): number {
  const u = (x - w.x0) / GRID;
  const v = (z - w.z0) / GRID;
  const i = Math.floor(u);
  const j = Math.floor(v);
  if (!(i >= 0 && j >= 0 && i < w.n - 1 && j < w.n - 1)) return 0;
  const [fu, fv] = [u - i, v - j];
  const k = j * w.n + i;
  const { room, n } = w;
  return (
    (room[k] * (1 - fu) + room[k + 1] * fu) * (1 - fv) +
    (room[k + n] * (1 - fu) + room[k + n + 1] * fu) * fv
  );
}

/** Whether it's clear water, `berth` to either side, all the way from one
 * point to another. */
function clearWay(
  w: Water,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  berth: number,
): boolean {
  const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.2);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (roomAt(w, ax + (bx - ax) * t, az + (bz - az) * t) < berth) return false;
  }
  return true;
}

/** Which way there's more room, from a point (written to `uphill`). */
const uphill = { x: 0, z: 0 };
function towardRoom(w: Water, x: number, z: number) {
  const gx = roomAt(w, x + GRID, z) - roomAt(w, x - GRID, z);
  const gz = roomAt(w, x, z + GRID) - roomAt(w, x, z - GRID);
  const l = Math.hypot(gx, gz);
  uphill.x = l > 1e-6 ? gx / l : 0;
  uphill.z = l > 1e-6 ? gz / l : 0;
}

// --- The ducks -----------------------------------------------------------------

/** What to draw: where a duck is, how it's turned and tilted, and what its
 * head, tail and wings are doing. */
export type Pose = {
  x: number;
  z: number;
  heading: number;
  /** Bill down is positive: tipped right up, a good quarter turn. */
  pitch: number;
  roll: number;
  /** Up out of the water a little, or down in it. */
  lift: number;
  /** Which way its head's turned, from straight ahead. */
  look: number;
  /** How far it's holding its head up. */
  neck: number;
  /** Its tail, wagged to one side or the other. */
  wag: number;
  /** Its wings: 0 folded, 1 up and out. */
  flap: number;
  /** The V of ripples behind it, 0 to 1. */
  wake: number;
  /** The ring going out from where it tipped up: 0 setting out, 1 gone. */
  ring: number;
};

/** What a duck does when it's floating still. */
type Act = "none" | "dip" | "shake" | "flap";
/** How long each takes. */
const ACT_FOR = { none: 0, dip: 3, shake: 1, flap: 1.7 } as const;

export type Duck = {
  little: boolean;
  x: number;
  z: number;
  heading: number;
  speed: number;
  /** How fast it's turning (radians a second). */
  spin: number;
  act: Act;
  actT: number;
  /** When it next feels like something. */
  actIn: number;
  look: number;
  lookTo: number;
  lookIn: number;
  neck: number;
  /** Its feet, as a phase: it rocks as it paddles. */
  stroke: number;
  wake: number;
  ring: number;
  /** A number of its own, for its habits. */
  own: number;
  /** Where it's poking about, or the heading the mother's drifting to, and
   * how long it stays at that. */
  toX: number;
  toZ: number;
  idle: number;
  // A duckling's, following:
  /** How far behind its mother it likes to be, along the way she swam. */
  lag: number;
  /** How far back along it it's making for, and when it looks again. */
  back: number;
  backIn: number;
  /** How long till it notices she's off. */
  setOff: number;
  /** How long it goes on dawdling, and when it next does. */
  dawdle: number;
  dawdleIn: number;
  /** As it was a step ago, and as it is. */
  was: Pose;
  is: Pose;
};

/** What the mother's doing: stopped, off somewhere, or getting away. */
type Mode = "rest" | "swim" | "flee";

export type Family = {
  water: Water;
  rand: () => number;
  mode: Mode;
  /** How long she's been at it, and when she'll have had enough. */
  t: number;
  until: number;
  mother: Duck;
  ducklings: Duck[];
  /** Everyone, the mother first. */
  ducks: Duck[];
  /** Where she's going, how fast, and the way there, point by point. */
  goal: number;
  cruise: number;
  route: number[];
  /** The point on it she's making for, and how far ahead she looks. */
  next: number;
  ahead: number;
  /** Where she's been lately, the last first. */
  been: number[];
  /** How long before she'll think about getting away again. */
  wary: number;
  /** The way she swam: a ring of points, the newest at `head`. */
  trailX: Float32Array;
  trailZ: Float32Array;
  head: number;
  trail: number;
  /** Finding the way: how far to each point, and from which. */
  cost: Float32Array;
  from: Int32Array;
};

/** Every family on a map: they keep clear of one another, too. */
export type Flock = {
  families: Family[];
  ducks: Duck[];
  /** Time not yet stepped. */
  left: number;
  t: number;
};

/** A duck's shape on the water: two circles, one toward the bill and one
 * toward the tail. How far each is from its middle, and how big. */
const HULL = {
  mother: { out: 0.32, r: 0.29 },
  duckling: { out: 0.17, r: 0.2 },
};
/** Water a duckling wants for itself. */
const EACH = 0.9;
const DUCKLINGS = 4;

const between = (rand: () => number, [a, b]: Span) => a + rand() * (b - a);

const blankPose = (): Pose => ({
  x: 0,
  z: 0,
  heading: 0,
  pitch: 0,
  roll: 0,
  lift: 0,
  look: 0,
  neck: 0,
  wag: 0,
  flap: 0,
  wake: 0,
  ring: 1,
});

function hatch(
  little: boolean,
  x: number,
  z: number,
  heading: number,
  rand: () => number,
): Duck {
  const d: Duck = {
    little,
    x,
    z,
    heading,
    speed: 0,
    spin: 0,
    act: "none",
    actT: 0,
    actIn: 1 + rand() * 7,
    look: 0,
    lookTo: 0,
    lookIn: rand() * 3,
    neck: 0,
    stroke: rand() * 6,
    wake: 0,
    ring: 1,
    own: rand() * 6.28,
    toX: x,
    toZ: z,
    idle: rand() * 3,
    lag: 1,
    back: 1,
    backIn: 0,
    setOff: 0,
    dawdle: 0,
    dawdleIn: 8 + rand() * 25,
    was: blankPose(),
    is: blankPose(),
  };
  writePose(d);
  Object.assign(d.was, d.is);
  return d;
}

/** How many points of the way she swam are kept, and how far apart. */
const TRAIL = 128;
const TRAIL_STEP = 0.1;

/** A family at home on its water, the mother facing `heading`. */
export function duckFamily(
  water: Water,
  seed: number,
  heading?: number,
): Family {
  const rand = mulberry32(seed);
  const mother = hatch(
    false,
    water.x,
    water.z,
    heading ?? rand() * Math.PI * 2,
    rand,
  );
  const ducks = [mother];
  // As many ducklings as there's water for, set down round her.
  const most = Math.min(DUCKLINGS, Math.floor(water.area / EACH));
  for (let tries = 0; ducks.length <= most && tries < 60; tries++) {
    const a = rand() * Math.PI * 2;
    const r = 0.8 + rand() * 1.1;
    const [x, z] = [water.x + Math.sin(a) * r, water.z + Math.cos(a) * r];
    if (!clearWay(water, water.x, water.z, x, z, water.littleBerth)) continue;
    const d = hatch(true, x, z, rand() * Math.PI * 2, rand);
    if (ducks.every((o) => gapBetween(d, o) > 0.1)) ducks.push(d);
  }
  const family: Family = {
    water,
    rand,
    mode: "rest",
    t: 0,
    until: 1.5 + rand() * 4,
    mother,
    ducklings: ducks.slice(1),
    ducks,
    goal: -1,
    cruise: 0,
    route: [],
    next: 0,
    ahead: 0,
    been: [],
    wary: 0,
    trailX: new Float32Array(TRAIL),
    trailZ: new Float32Array(TRAIL),
    head: 0,
    trail: 1,
    cost: new Float32Array(water.n * water.n),
    from: new Int32Array(water.n * water.n),
  };
  family.trailX[0] = mother.x;
  family.trailZ[0] = mother.z;
  lineUp(family);
  return family;
}

export function duckFlock(families: Family[]): Flock {
  return {
    families,
    ducks: families.flatMap((f) => f.ducks),
    left: 0,
    t: 0,
  };
}

/** One frame: moves them all on by `dt`, with somebody standing at
 * `you`. */
export function swimOn(
  flock: Flock,
  dt: number,
  you: { x: number; z: number },
) {
  flock.left += clamp(dt, 0, LONGEST_FRAME);
  while (flock.left >= STEP) {
    flock.left -= STEP;
    flock.t += STEP;
    for (const d of flock.ducks) Object.assign(d.was, d.is);
    for (const f of flock.families) {
      lead(f, flock, you);
      for (const d of f.ducklings) follow(f, d, flock, you);
    }
    for (const d of flock.ducks) writePose(d);
  }
}

/** How a duck's drawn at this very moment, between its last two steps. */
export function poseOf(flock: Flock, d: Duck, out: Pose): Pose {
  const u = flock.left / STEP;
  const { was, is } = d;
  const mix = (a: number, b: number) => a + (b - a) * u;
  out.x = mix(was.x, is.x);
  out.z = mix(was.z, is.z);
  out.heading = was.heading + wrap(is.heading - was.heading) * u;
  out.pitch = mix(was.pitch, is.pitch);
  out.roll = mix(was.roll, is.roll);
  out.lift = mix(was.lift, is.lift);
  out.look = mix(was.look, is.look);
  out.neck = mix(was.neck, is.neck);
  out.wag = mix(was.wag, is.wag);
  out.flap = mix(was.flap, is.flap);
  out.wake = mix(was.wake, is.wake);
  // A fresh ring starts over: nothing to go between.
  out.ring = is.ring < was.ring ? is.ring : mix(was.ring, is.ring);
  return out;
}

// --- Finding the way --------------------------------------------------------------

/** Points still to look at, the nearest first: a heap, and how far each
 * was when it went in. */
const heap: number[] = [];
const heapCost: number[] = [];

function push(k: number, cost: number) {
  let at = heap.length;
  heap.push(k);
  heapCost.push(cost);
  while (at > 0) {
    const up = (at - 1) >> 1;
    if (heapCost[up] <= cost) break;
    heap[at] = heap[up];
    heapCost[at] = heapCost[up];
    at = up;
  }
  heap[at] = k;
  heapCost[at] = cost;
}

function pop(): number {
  const top = heap[0];
  const k = heap.pop() as number;
  const cost = heapCost.pop() as number;
  const size = heap.length;
  if (size === 0) return top;
  let at = 0;
  for (;;) {
    let down = at * 2 + 1;
    if (down >= size) break;
    if (down + 1 < size && heapCost[down + 1] < heapCost[down]) down++;
    if (heapCost[down] >= cost) break;
    heap[at] = heap[down];
    heapCost[at] = heapCost[down];
    at = down;
  }
  heap[at] = k;
  heapCost[at] = cost;
  return top;
}

/** How far off the bank she keeps when she follows it. */
const ALONGSIDE = 1.1;
/** How far round somebody she goes, on her way. */
const WIDE_OF_YOU = 6;

/** Finds the way to point `goal`, into the family's route. `hug`: along the
 * banks and past the lilies, rather than the shortest; and round `you`. */
function findWay(
  f: Family,
  goal: number,
  hug: boolean,
  you: { x: number; z: number },
) {
  const { water: w, cost, from, route } = f;
  const { n, room, isOpen } = w;
  const start = openNear(w, f.mother.x, f.mother.z);
  cost.fill(Number.POSITIVE_INFINITY);
  heap.length = 0;
  heapCost.length = 0;
  cost[start] = 0;
  from[start] = start;
  push(start, 0);
  while (heap.length > 0) {
    const k = pop();
    if (k === goal) break;
    const x = w.x0 + (k % n) * GRID;
    const z = w.z0 + Math.floor(k / n) * GRID;
    const wide = WIDE_OF_YOU - Math.hypot(x - you.x, z - you.z);
    // What a step from here costs: more where she'd rather not be.
    const each =
      1 +
      2 * Math.max(0, 0.8 - room[k]) +
      (hug ? 2.5 * Math.min(1, Math.abs(room[k] - ALONGSIDE)) : 0) +
      2 * Math.max(0, wide);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const o = k + dj * n + di;
        if (o === k || !isOpen[o]) continue;
        const c = cost[k] + each * (di && dj ? Math.SQRT2 : 1);
        if (c >= cost[o]) continue;
        cost[o] = c;
        from[o] = k;
        push(o, c);
      }
    }
  }
  route.length = 0;
  for (let k = goal; k !== start; k = from[k]) route.push(k);
  route.reverse();
  f.goal = goal;
  f.next = 0;
  f.ahead = hug ? 1.8 : 5;
}

/** The point of hers nearest (x, z). */
function openNear(w: Water, x: number, z: number): number {
  const i = Math.round((x - w.x0) / GRID);
  const j = Math.round((z - w.z0) / GRID);
  const k = j * w.n + i;
  if (w.isOpen[k]) return k;
  let best = w.open[0];
  let near = Number.POSITIVE_INFINITY;
  for (const o of w.open) {
    const d = Math.hypot((o % w.n) - i, Math.floor(o / w.n) - j);
    if (d < near) {
      near = d;
      best = o;
    }
  }
  return best;
}

// --- The mother ----------------------------------------------------------------------

/** How long a trip she fancies: a potter, a proper swim, or right across. */
const TRIPS: readonly { upTo: number; far: Span }[] = [
  { upTo: 0.3, far: [2, 4.5] },
  { upTo: 0.75, far: [5, 9] },
  { upTo: 1, far: [10, 18] },
];
/** How many of her trips keep to the banks. */
const ALONG_THE_BANK = 0.4;
/** How many places she thinks over, and how many she remembers. */
const PLACES = 40;
const REMEMBERS = 6;
/** How near counts as the same place. */
const SAME_PLACE = 4;

/** Off somewhere else: about as far as she fancies, not where she's lately
 * been, and not by you. */
function setOut(f: Family, you: { x: number; z: number }) {
  const { water: w, rand, mother: m } = f;
  const pick = rand();
  const trip = TRIPS.find((t) => pick < t.upTo) ?? TRIPS[0];
  const far = between(rand, trip.far);
  const hug = rand() < ALONG_THE_BANK;
  let best = -1;
  let most = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < PLACES; i++) {
    const k = w.open[Math.floor(rand() * w.open.length)];
    const x = w.x0 + (k % w.n) * GRID;
    const z = w.z0 + Math.floor(k / w.n) * GRID;
    const d = Math.hypot(x - m.x, z - m.z);
    let good = rand() * 0.5 - (Math.abs(d - far) / far) * 1.5;
    for (let b = 0; b < f.been.length; b++) {
      const o = f.been[b];
      const near = Math.hypot(
        x - w.x0 - (o % w.n) * GRID,
        z - w.z0 - Math.floor(o / w.n) * GRID,
      );
      good -= Math.max(0, 1 - near / SAME_PLACE) * (b === 0 ? 4 : 1.5);
    }
    good -= 5 * Math.max(0, 1 - Math.hypot(x - you.x, z - you.z) / 7);
    good += hug
      ? -Math.min(1, Math.abs(w.room[k] - ALONGSIDE))
      : 0.3 * Math.min(w.room[k], 2.5);
    if (good > most) {
      most = good;
      best = k;
    }
  }
  goTo(f, best, hug, you);
  f.mode = "swim";
  const [slow, fast] = DUCK.cruise;
  const long = f.route.length * GRID;
  f.cruise = slow + (fast - slow) * clamp(long / 9 + rand() * 0.3, 0, 1);
  // Long enough to get there; she thinks again if something's stopped her.
  f.until = 12 + (long / f.cruise) * 2;
  lineUp(f);
}

function goTo(
  f: Family,
  goal: number,
  hug: boolean,
  you: { x: number; z: number },
) {
  findWay(f, goal, hug, you);
  f.been.unshift(goal);
  if (f.been.length > REMEMBERS) f.been.length = REMEMBERS;
  f.t = 0;
}

/** The ducklings fall in behind her in no order in particular, each as far
 * back as it likes this time, and each a moment late. */
function lineUp(f: Family) {
  const { ducklings, rand } = f;
  for (let i = ducklings.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const d = ducklings[i];
    ducklings[i] = ducklings[j];
    ducklings[j] = d;
  }
  let lag = 0;
  for (const [i, d] of ducklings.entries()) {
    lag += between(rand, i === 0 ? DUCK.first : DUCK.next);
    d.lag = lag;
    d.setOff = 0.3 + rand() * 2.4;
  }
}

/** How much further from you a place has to be to be worth going to. */
const BETTER = 0.8;

/** Away from you, to somewhere not too far. False if this is as far off as
 * there is. */
function getAway(f: Family, you: { x: number; z: number }): boolean {
  const { water: w, rand, mother: m } = f;
  const [ax, az] = [m.x - you.x, m.z - you.z];
  const off = Math.max(0.01, Math.hypot(ax, az));
  let best = -1;
  let most = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < PLACES * 2; i++) {
    const k = w.open[Math.floor(rand() * w.open.length)];
    const x = w.x0 + (k % w.n) * GRID;
    const z = w.z0 + Math.floor(k / w.n) * GRID;
    const clear = Math.hypot(x - you.x, z - you.z);
    if (clear < off + BETTER) continue;
    const [dx, dz] = [x - m.x, z - m.z];
    const d = Math.max(0.01, Math.hypot(dx, dz));
    const straight = (dx * ax + dz * az) / (d * off);
    const good =
      Math.min(clear, 10) * 0.8 + straight * 3 - d * 0.45 + rand() * 0.5;
    if (good > most) {
      most = good;
      best = k;
    }
  }
  if (best < 0) return false;
  goTo(f, best, false, you);
  f.mode = "flee";
  f.cruise = DUCK.hurry;
  f.until = 12;
  for (const d of f.ducklings) {
    d.setOff = rand() * 0.25;
    d.dawdle = 0;
  }
  return true;
}

function settle(f: Family, seconds: number) {
  f.mode = "rest";
  f.t = 0;
  f.until = seconds;
}

/** A point being made for. */
const aim = { x: 0, z: 0 };
/** Which way a duck means to swim on its next step, and how fast. */
const wish = { x: 0, z: 0, speed: 0 };

/** One step of the mother: thinks about where to go, and swims. */
function lead(f: Family, flock: Flock, you: { x: number; z: number }) {
  const { mother: m, water: w } = f;
  f.t += STEP;
  f.wary -= STEP;
  let near = Number.POSITIVE_INFINITY;
  for (const d of f.ducks) {
    near = Math.min(near, Math.hypot(d.x - you.x, d.z - you.z));
  }
  if (near < DUCK.shy && f.wary <= 0) {
    // Already off somewhere well away from you? Then on she goes.
    const gx = w.x0 + (f.goal % w.n) * GRID;
    const gz = w.z0 + Math.floor(f.goal / w.n) * GRID;
    const going =
      f.mode === "flee" && Math.hypot(gx - you.x, gz - you.z) > DUCK.calm;
    if (going) f.wary = 0.5;
    else if (getAway(f, you)) f.wary = 1.2;
    // As far off as there is: she stays put, and thinks again in a while.
    else {
      if (f.mode !== "rest") settle(f, 6);
      f.wary = 3;
    }
  } else if (f.mode === "rest" && f.t > f.until) {
    setOut(f, you);
  } else if (f.mode !== "rest" && f.t > f.until) {
    settle(f, between(f.rand, DUCK.rest));
  }

  gestures(f, m, you);
  if (f.mode === "rest") {
    // Adrift, turning a little one way and then the other.
    m.idle -= STEP;
    if (m.idle <= 0) {
      m.idle = 2.5 + f.rand() * 5;
      const a = m.heading + (f.rand() - 0.5) * 2.4;
      m.toX = Math.sin(a);
      m.toZ = Math.cos(a);
    }
    wish.x = m.toX;
    wish.z = m.toZ;
    wish.speed = 0.05;
    paddle(f, m, flock, CALM.adrift);
  } else {
    onward(f, flock);
  }

  // The way she swam, for the ducklings.
  const [tx, tz] = [f.trailX[f.head], f.trailZ[f.head]];
  if (Math.hypot(m.x - tx, m.z - tz) >= TRAIL_STEP) {
    f.head = (f.head + 1) % TRAIL;
    f.trailX[f.head] = m.x;
    f.trailZ[f.head] = m.z;
    f.trail = Math.min(TRAIL, f.trail + 1);
  }
}

/** How hard she can brake for the end of a trip, and how near is there. */
const BRAKE = 0.12;
const THERE = 0.3;
/** How far a duckling can fall behind before she waits for it. */
const WAITS_AT = 3.4;

/** A point of her route, into `aim`. */
function routeAt(f: Family, i: number) {
  const { x0, z0, n } = f.water;
  const k = f.route[i];
  aim.x = x0 + (k % n) * GRID;
  aim.z = z0 + Math.floor(k / n) * GRID;
}

/** On along her route: making for the furthest point of it she can see, and
 * swinging a little to one side and the other as she goes. */
function onward(f: Family, flock: Flock) {
  const { mother: m, water: w, route } = f;
  const fleeing = f.mode === "flee";
  // A look ahead at a time: a point or two further each step.
  for (let i = 0; i < 2 && f.next < route.length - 1; i++) {
    routeAt(f, f.next + 1);
    if (Math.hypot(aim.x - m.x, aim.z - m.z) > f.ahead) break;
    if (!clearWay(w, m.x, m.z, aim.x, aim.z, w.berth * 0.95)) break;
    f.next++;
  }
  // (She may be there already: a small pond's soon crossed.)
  if (route.length > 0) routeAt(f, f.next);
  else [aim.x, aim.z] = [m.x, m.z];
  const [dx, dz] = [aim.x - m.x, aim.z - m.z];
  const left = Math.hypot(dx, dz) + (route.length - 1 - f.next) * GRID;
  if (left < THERE) settle(f, between(f.rand, DUCK.rest));
  // Easy curves, where there's room for them; straight, in a hurry.
  const sway =
    (0.36 * Math.sin(flock.t * 0.31 + m.own) +
      0.26 * Math.sin(flock.t * 0.17 + m.own * 2.3)) *
    smooth(0.7, 1.8, roomAt(w, m.x, m.z)) *
    smooth(0.8, 3, left) *
    (fleeing ? 0.3 : 1);
  const a = Math.atan2(dx, dz) + sway;
  wish.x = Math.sin(a);
  wish.z = Math.cos(a);
  let speed = f.cruise;
  if (!fleeing) speed *= 0.88 + 0.12 * Math.sin(flock.t * 0.4 + m.own * 1.7);
  let last = 0;
  for (const o of f.ducklings) {
    last = Math.max(last, Math.hypot(o.x - m.x, o.z - m.z));
  }
  speed *= clamp(1 - (last - WAITS_AT) / 2, fleeing ? 0.7 : 0.25, 1);
  wish.speed = Math.min(speed, 0.06 + Math.sqrt(2 * BRAKE * Math.max(0, left)));
  paddle(f, m, flock, fleeing ? HURRIED.mother : CALM.mother);
}

// --- The ducklings --------------------------------------------------------------------

/** Where the mother was `back` ago along the way she swam, into `aim`. */
function trailAt(f: Family, back: number) {
  const { trailX, trailZ, head, trail, mother: m } = f;
  // From where she is to the newest point, then from point to point.
  const u = Math.hypot(m.x - trailX[head], m.z - trailZ[head]);
  const s = Math.max(0, (back - u) / TRAIL_STEP);
  const i = Math.min(Math.floor(s), trail - 1);
  const j = Math.min(i + 1, trail - 1);
  const t = Math.min(1, s - i);
  const a = (head - i + TRAIL) % TRAIL;
  const b = (head - j + TRAIL) % TRAIL;
  aim.x = trailX[a] + (trailX[b] - trailX[a]) * t;
  aim.z = trailZ[a] + (trailZ[b] - trailZ[a]) * t;
}

/** One step of a duckling: after its mother, or poking about by her. */
function follow(
  f: Family,
  d: Duck,
  flock: Flock,
  you: { x: number; z: number },
) {
  const { mother: m, water: w, rand } = f;
  const fleeing = f.mode === "flee";
  const resting = f.mode === "rest";
  const off = Math.hypot(d.x - m.x, d.z - m.z);
  gestures(f, d, you);
  if (!resting) d.setOff -= STEP;
  if (off < DUCK.gather && (resting || d.setOff > 0)) {
    potter(f, d, flock);
    return;
  }
  // Something's caught its eye: it hangs back, and has to hurry after.
  if (!fleeing && !resting) d.dawdleIn -= STEP;
  if (d.dawdleIn <= 0) {
    d.dawdle = 2.5 + rand() * 4;
    d.dawdleIn = 14 + rand() * 32;
  }
  d.dawdle -= STEP;

  // Its place in the line, wandering up and down it; close in when she's
  // stopped, or they're all off in a hurry.
  const lag =
    d.lag *
    (1 + 0.2 * Math.sin(flock.t * 0.23 + d.own)) *
    (resting ? 0.5 : fleeing ? 0.7 : 1);
  d.backIn -= STEP;
  d.back = Math.max(d.back, lag);
  if (d.backIn <= 0) {
    // Round something, not through it: as far up the line as it can see.
    d.backIn = 0.2 + rand() * 0.15;
    d.back = lag;
    for (;;) {
      trailAt(f, d.back);
      if (clearWay(w, d.x, d.z, aim.x, aim.z, w.littleBerth * 0.95)) break;
      if (d.back >= f.trail * TRAIL_STEP) break;
      d.back += 0.4;
    }
  }
  // Beside her track rather than on it, first one side and then the other.
  trailAt(f, d.back + 0.3);
  const [bx, bz] = [aim.x, aim.z];
  trailAt(f, d.back);
  const [tx, tz] = [aim.x - bx, aim.z - bz];
  const l = Math.hypot(tx, tz);
  if (l > 0.05) {
    const side = 0.3 * Math.sin(flock.t * 0.37 + d.own * 3);
    const [sx, sz] = [aim.x + (tz / l) * side, aim.z - (tx / l) * side];
    if (roomAt(w, sx, sz) > w.littleBerth + 0.1) {
      aim.x = sx;
      aim.z = sz;
    }
  }
  const [dx, dz] = [aim.x - d.x, aim.z - d.z];
  const far = Math.hypot(dx, dz);
  // Near its place it swims as she does; behind, it paddles for it.
  const u = smooth(0.1, 0.5, far);
  wish.x = Math.sin(m.heading) * (1 - u) + (dx / Math.max(far, 0.01)) * u;
  wish.z = Math.cos(m.heading) * (1 - u) + (dz / Math.max(far, 0.01)) * u;
  // Not back past you, whatever the way she went.
  const [yx, yz] = [d.x - you.x, d.z - you.z];
  const from = Math.max(0.01, Math.hypot(yx, yz));
  const shy = 1.5 * smooth(DUCK.shy, 2, from);
  wish.x += (yx / from) * shy;
  wish.z += (yz / from) * shy;
  const behind = far * Math.sign(dx * wish.x + dz * wish.z);
  wish.speed = clamp(
    m.speed + 0.9 * (behind + (d.back - lag) - 0.1),
    0.04,
    fleeing ? DUCK.top : DUCK.catchUp,
  );
  if (d.dawdle > 0 && off < WAITS_AT) wish.speed = Math.min(wish.speed, 0.1);
  paddle(f, d, flock, fleeing ? HURRIED.duckling : CALM.duckling);
}

/** Poking about near its mother: over there, a pause, somewhere else. */
function potter(f: Family, d: Duck, flock: Flock) {
  const { mother: m, water: w, rand } = f;
  let [dx, dz] = [d.toX - d.x, d.toZ - d.z];
  let far = Math.hypot(dx, dz);
  // Not after a place she's drifted away from.
  if (Math.hypot(d.toX - m.x, d.toZ - m.z) > DUCK.gather) {
    d.idle = Math.min(d.idle, 0);
  }
  if (far < 0.12 || d.idle <= 0) {
    d.idle -= STEP;
    if (d.idle <= 0) {
      d.idle = 1.5 + rand() * 5;
      const a = rand() * Math.PI * 2;
      const r = 0.95 + rand() * 0.85;
      const [x, z] = [m.x + Math.sin(a) * r, m.z + Math.cos(a) * r];
      if (clearWay(w, d.x, d.z, x, z, w.littleBerth)) {
        d.toX = x;
        d.toZ = z;
        [dx, dz] = [x - d.x, z - d.z];
        far = Math.hypot(dx, dz);
      }
    }
  }
  if (far < 0.12) {
    wish.x = Math.sin(d.heading + 0.5 * Math.sin(flock.t * 0.4 + d.own));
    wish.z = Math.cos(d.heading + 0.5 * Math.sin(flock.t * 0.4 + d.own));
    wish.speed = 0;
  } else {
    wish.x = dx / far;
    wish.z = dz / far;
    wish.speed = Math.min(0.2 + 0.12 * Math.sin(d.own * 5), far * 0.9);
  }
  paddle(f, d, flock, CALM.duckling);
}

// --- Swimming --------------------------------------------------------------------------

/** How it handles: how fast it turns (radians a second), and gets going. */
type Handling = { turn: number; push: number };
const CALM = {
  adrift: { turn: 0.35, push: 0.15 },
  mother: { turn: 0.8, push: 0.2 },
  duckling: { turn: 2, push: 0.7 },
};
const HURRIED = {
  mother: { turn: 2.1, push: 1.1 },
  duckling: { turn: 3, push: 1.6 },
};

/** How far off it notices another duck, and starts round it. */
const NOTICES = 0.5;
/** The room it likes to one side; any less and it drifts off. */
const ELBOW = 0.2;
/** This near, it's up against it, and goes no further that way. */
const AGAINST = 0.06;
/** What the others ask of a duck: which way to turn, which way to drift, how
 * much to slow down, and the way off whoever it's up against. */
const crowd = {
  turnX: 0,
  turnZ: 0,
  driftX: 0,
  driftZ: 0,
  slow: 1,
  offX: 0,
  offZ: 0,
};

/** The way from the nearer end of one duck to the other's (see
 * gapBetween). */
const apart = { x: 0, z: 0 };

/** How much water there is between two ducks: under 0, they'd touch. */
export function gapBetween(a: Duck, b: Duck): number {
  const ha = a.little ? HULL.duckling : HULL.mother;
  const hb = b.little ? HULL.duckling : HULL.mother;
  const [asx, asz] = [Math.sin(a.heading), Math.cos(a.heading)];
  const [bsx, bsz] = [Math.sin(b.heading), Math.cos(b.heading)];
  let least = Number.POSITIVE_INFINITY;
  for (let i = -1; i <= 1; i += 2) {
    for (let j = -1; j <= 1; j += 2) {
      const x = a.x + asx * ha.out * i - b.x - bsx * hb.out * j;
      const z = a.z + asz * ha.out * i - b.z - bsz * hb.out * j;
      const d = Math.hypot(x, z);
      if (d >= least) continue;
      least = d;
      apart.x = d > 1e-4 ? x / d : 1;
      apart.z = d > 1e-4 ? z / d : 0;
    }
  }
  return least - ha.r - hb.r;
}

function minding(d: Duck, ducks: readonly Duck[]) {
  crowd.turnX = 0;
  crowd.turnZ = 0;
  crowd.driftX = 0;
  crowd.driftZ = 0;
  crowd.slow = 1;
  crowd.offX = 0;
  crowd.offZ = 0;
  let nearest = AGAINST;
  const [fx, fz] = [Math.sin(d.heading), Math.cos(d.heading)];
  for (const o of ducks) {
    if (o === d || Math.abs(o.x - d.x) > 2 || Math.abs(o.z - d.z) > 2) continue;
    const gap = gapBetween(d, o);
    if (gap > NOTICES) continue;
    // A mother goes where she's going, and the little ones make way.
    const yields = !d.little && o.little ? 0.25 : 1;
    const turn = yields * (1 - Math.max(0, gap) / NOTICES);
    crowd.turnX += apart.x * turn;
    crowd.turnZ += apart.z * turn;
    if (gap < nearest) {
      nearest = gap;
      crowd.offX = apart.x;
      crowd.offZ = apart.z;
    }
    if (gap < ELBOW) {
      const drift = yields * Math.min(0.7, (ELBOW - gap) * 1.6);
      crowd.driftX += apart.x * drift;
      crowd.driftZ += apart.z * drift;
    }
    // Something in front of its bill: it holds back.
    if (-(apart.x * fx + apart.z * fz) > 0.6) {
      crowd.slow = Math.min(crowd.slow, clamp(gap / 0.35, 0.1, 1));
    }
  }
}

/** One step of swimming, the way and as fast as wished (see `wish`): round
 * the others, clear of the banks, and never faster than it can. */
function paddle(f: Family, d: Duck, flock: Flock, how: Handling) {
  const { water: w } = f;
  const berth = d.little ? w.littleBerth : w.berth;
  minding(d, flock.ducks);
  towardRoom(w, d.x, d.z);
  const room = roomAt(w, d.x, d.z);
  const bank = 1.2 * (1 - smooth(berth, berth + 0.35, room));
  const tail = d.act === "none" ? 1 : 0;
  const l = Math.max(0.01, Math.hypot(wish.x, wish.z));
  const x = wish.x / l + crowd.turnX + uphill.x * bank;
  const z = wish.z / l + crowd.turnZ + uphill.z * bank;
  const err = wrap(Math.atan2(x, z) - d.heading);
  d.spin = approach(d.spin, tail * clamp(err * 2.2, -how.turn, how.turn), 5);
  d.heading = wrap(d.heading + d.spin * STEP);
  // It turns before it goes: slower the further round it has to.
  const speed =
    tail * wish.speed * crowd.slow * Math.max(0.12, Math.cos(err)) ** 1.5;
  d.speed += clamp(speed - d.speed, -how.push * 1.6 * STEP, how.push * STEP);

  // How far it gets: swimming, and drifting off the others and the bank.
  let sx = Math.sin(d.heading) * d.speed;
  let sz = Math.cos(d.heading) * d.speed;
  const at = Math.min(0, sx * crowd.offX + sz * crowd.offZ);
  sx += crowd.driftX - crowd.offX * at;
  sz += crowd.driftZ - crowd.offZ * at;
  if (room < berth + 0.1) {
    sx += uphill.x * 0.08;
    sz += uphill.z * 0.08;
  }
  const most = DUCK.top * STEP;
  const go = Math.min(STEP, most / Math.max(1e-6, Math.hypot(sx, sz)));
  sx *= go;
  sz *= go;
  if (!drift(w, d, sx, sz, berth, room)) {
    // Along the bank, if not at it.
    const into = Math.min(0, sx * uphill.x + sz * uphill.z);
    if (!drift(w, d, sx - uphill.x * into, sz - uphill.z * into, berth, room)) {
      d.speed *= 0.8;
    }
  }

  d.stroke += (2 + d.speed * 11) * STEP;
  const wake = d.speed < 0.08 ? 0 : clamp(d.speed / 0.75, 0, 1) ** 0.7;
  d.wake = approach(d.wake, wake, 2.5);
  if (wake === 0 && d.wake < 0.02) d.wake = 0;
}

/** Moves a duck, if there's water for it there (or at least more than where
 * it is). */
function drift(
  w: Water,
  d: Duck,
  sx: number,
  sz: number,
  berth: number,
  room: number,
): boolean {
  const there = roomAt(w, d.x + sx, d.z + sz);
  if (there <= 0 || (there < berth && there < room)) return false;
  d.x += sx;
  d.z += sz;
  return true;
}

// --- What they do meanwhile ---------------------------------------------------------------

/** How fast a duck can be going and still tip up. */
const STILL = 0.14;
/** How many of a family are at it at once. */
const AT_ONCE = 2;

function gestures(f: Family, d: Duck, you: { x: number; z: number }) {
  const { rand } = f;
  d.ring = Math.min(1, d.ring + STEP / 1.5);
  // Its head: this way and that, and round to anybody who's near.
  const [yx, yz] = [you.x - d.x, you.z - d.z];
  const near = Math.hypot(yx, yz);
  d.lookIn -= STEP;
  if (d.lookIn <= 0) {
    d.lookIn = 0.8 + rand() * 3.5;
    const watches = near < DUCK.calm + 1 && rand() < 0.7;
    d.lookTo = watches
      ? clamp(wrap(Math.atan2(yx, yz) - d.heading), -1.1, 1.1)
      : rand() < 0.4
        ? 0
        : (rand() - 0.5) * 1.8;
  }
  const busy = clamp(d.speed / 0.5, 0, 1);
  const look = d.lookTo * (1 - 0.6 * busy) + clamp(d.spin * 0.5, -0.6, 0.6);
  d.look = approach(d.look, d.act === "none" ? look : 0, 7);
  d.neck = approach(d.neck, f.mode === "flee" ? 1 : 0, 6);

  if (d.act !== "none") {
    // Whatever it's at, it's soon done with it when they have to be off.
    const step = STEP * (f.mode === "flee" ? 5 : 1);
    d.actT += step;
    // Up it comes: another ring where it was.
    const up = ACT_FOR.dip * 0.84;
    if (d.act === "dip" && d.actT >= up && d.actT - step < up) d.ring = 0;
    if (d.actT < ACT_FOR[d.act]) return;
    d.act = "none";
    d.actIn = 3 + rand() * 9;
  }
  d.actIn -= STEP;
  if (d.actIn > 0) return;
  let at = 0;
  for (const o of f.ducks) if (o.act !== "none") at++;
  if (d.speed > STILL || at >= AT_ONCE || f.mode === "flee") {
    d.actIn = 0.5 + rand() * 2;
    return;
  }
  const pick = rand();
  d.act = pick < 0.58 ? "dip" : pick < 0.82 ? "shake" : "flap";
  d.actT = 0;
  if (d.act !== "shake") d.ring = 0;
}

/** Where a duck is and what it's doing, as it's drawn. */
function writePose(d: Duck) {
  const p = d.is;
  p.x = d.x;
  p.z = d.z;
  p.heading = d.heading;
  p.look = d.look;
  p.neck = d.neck;
  p.wake = d.wake;
  p.ring = d.ring;
  // Rocking as it paddles, and leaning into a turn.
  const going = clamp(d.speed / DUCK.top, 0, 1);
  p.roll = Math.sin(d.stroke) * (0.025 + 0.09 * going) - d.spin * 0.05;
  p.pitch = -0.07 * going;
  p.lift = 0;
  p.wag = Math.sin(d.stroke) * 0.25 * going;
  p.flap = 0;
  const u = d.actT / Math.max(0.01, ACT_FOR[d.act]);
  if (d.act === "dip") {
    // Over on its bill with a kick, tail waving, and up again with a bob.
    const over = smooth(0, 0.17, u) * (1 - smooth(0.8, 0.97, u));
    p.pitch += 1.35 * over + 0.09 * Math.sin(d.actT * 5) * over;
    p.pitch += 0.16 * Math.sin(smooth(0.9, 1, u) * Math.PI);
    p.lift = -0.05 * over;
    p.wag = 0.7 * Math.sin(d.actT * 11) * over;
    p.roll += 0.1 * Math.sin(d.actT * 3.3) * over;
  } else if (d.act === "shake") {
    const much = Math.sin(Math.min(1, u) * Math.PI);
    p.wag = 1.1 * Math.sin(d.actT * 30) * much;
    p.roll += 0.1 * Math.sin(d.actT * 30) * much;
    p.neck = Math.max(p.neck, 0.3 * much);
  } else if (d.act === "flap") {
    // Up on its tail, chest out, a few good beats, and down.
    const up = smooth(0, 0.22, u) * (1 - smooth(0.72, 0.98, u));
    p.pitch -= 0.6 * up;
    p.lift = 0.08 * up;
    p.neck = Math.max(p.neck, up);
    p.flap = up * (0.62 + 0.38 * Math.sin(d.actT * 17));
  }
}
