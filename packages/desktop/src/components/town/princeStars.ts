import { mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import { painted, TOWN_HALL_IRON, tris, windowPhase } from "./Buildings";
import { beam, type V3 } from "./joinery";
import { ROCKET, VOLCANO } from "./princeHousePlan";
import {
  between,
  type Geometry,
  GOLD,
  GOLD_DEEP,
  raisedStar,
  starOutline,
  TURN,
} from "./princeHouseShapes";
import {
  AS_IT_FELL,
  BEACON,
  FIN,
  FIN_TIP,
  FINS,
  girth,
  HOLE,
  hullAt,
  MIDDLE,
  ON_TAIL,
  onHull,
  TAIL,
  torn,
} from "./princeRocket";
import { HOOK } from "./princeYard";

// The stars of the Lil Prince's house (in its frame, see princeHousePlan.ts):
// the ones painted on his rocket's tail and its fins, the one that hangs from
// the end of a fin, and his lantern; and the shine round them at night. They
// come out at dusk one by one (see `comingOut` in PrinceHouse.ts).

/** How a star is: how strongly it shines at night, whether it only comes out
 * then, and how far it swings, if it hangs (radians); or that it's a light
 * that goes on and off. */
type Shine = { night: number; hidden?: true; swing?: number; blinks?: true };

/** A star's part, with all its shader needs to know: the point it's about
 * (its middle, or what it hangs from), when in the evening it comes out, and
 * how it shines. */
function starry(
  g: Geometry,
  about: V3,
  { night, hidden, swing = 0, blinks }: Shine,
  phase = windowPhase(...about),
): Geometry {
  const n = g.attributes.position.count;
  const star = new Float32Array(n * 4);
  const shine = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    star.set([...about, phase], i * 4);
    shine.set([night, blinks ? -1 : swing, hidden ? 1 : 0], i * 3);
  }
  g.setAttribute("star", new THREE.BufferAttribute(star, 4));
  g.setAttribute("shine", new THREE.BufferAttribute(shine, 3));
  return g;
}

/** A spot in the rocket's frame, in the house's. */
const inHouse = (at: V3): V3 =>
  new THREE.Vector3(...at).applyMatrix4(ROCKET).toArray();

/** A star on the tail: how far up the rocket, how far round it, and how big;
 * and whether you only see it at night. */
export type TailStar = {
  y: number;
  angle: number;
  r: number;
  hidden?: true;
};

/** How far off the hull the golden stars lie. */
const STAR_OFF = 0.05;

/** Where the stars on the tail are: the golden ones, as evenly as they'll go,
 * and in between them little ones you only see at night. */
export function tailStars(): TailStar[] {
  const rand = mulberry32(612);
  const taken = ON_TAIL.map(({ y, angle, room }) => ({
    at: new THREE.Vector3(...hullAt(y, angle)),
    room,
  }));
  /** How far a spot is from what's nearest it. */
  const roomAt = (y: number, angle: number) => {
    const at = new THREE.Vector3(...hullAt(y, angle));
    // (There's a fin every quarter turn, or what's left of one.)
    const fin = Math.min(
      ...[0, 1, 2, 3].map((k) => between(angle, k * (TURN / 4))),
    );
    return Math.min(
      fin * girth(y) - FIN,
      ...taken.map((t) => t.at.distanceTo(at) - t.room),
    );
  };
  const stars: TailStar[] = [];
  /** So many of them, each at the roomiest of a few spots at random, and
   * between so small and so big, as it'll fit. */
  const scatter = (
    n: number,
    spots: number,
    [small, big]: [number, number],
    hidden?: true,
  ) => {
    for (let i = 0; i < n; i++) {
      let best = { y: 0, angle: 0, room: 0 };
      for (let k = 0; k < spots; k++) {
        const y = MIDDLE + 0.36 + (TAIL - MIDDLE - 0.98) * rand();
        const angle = rand() * TURN;
        const room = roomAt(y, angle);
        if (room > best.room) best = { y, angle, room };
      }
      const { y, angle, room } = best;
      const r = Math.min(small + rand() * (big - small), room * 0.85);
      if (r < small) continue;
      taken.push({ at: new THREE.Vector3(...hullAt(y, angle)), room: r });
      stars.push({ y, angle, r, hidden });
    }
  };
  scatter(26, 80, [0.15, 0.27]);
  scatter(40, 5, [0.045, 0.08], true);
  return stars;
}

/** The star painted on both sides of a fin: how far out, how far up, and how
 * big. */
const FIN_STAR = { x: 1.8, y: 5.65, r: 0.3 };

/** Where the star on the end of the fin hangs from, how long its thread is,
 * and how big it is. */
const TIP = inHouse([-FIN_TIP.x + 0.03, FIN_TIP.y - 0.05, 0]);
const THREAD = 0.28;
const TIP_STAR = 0.36;

/** How far below its hook the lantern's middle is, and how big it is. */
const LANTERN_DROP = 0.52;
const LANTERN_STAR = 0.34;

/** A star seen from both sides, facing +z and -z, this far off the middle. */
const bothSides = (made: () => Geometry, off = 0): Geometry[] => [
  made().translate(0, 0, off),
  made().rotateY(Math.PI).translate(0, 0, -off),
];

/** All of them, given the ones on the tail. */
export function starParts(tail: TailStar[]): Geometry[] {
  const parts: Geometry[] = tail.map(({ y, angle, r, hidden }, i) => {
    const g = hidden
      ? raisedStar(r, 0.02, 0.05, 4)
      : raisedStar(r, r * 0.38, 0.1);
    return starry(
      painted(
        g
          .rotateZ(Math.sin(i * 2.7) * 0.5)
          .applyMatrix4(onHull(y, angle, STAR_OFF))
          .applyMatrix4(ROCKET),
        hidden ? "#fff3cf" : GOLD,
      ),
      inHouse(hullAt(y, angle, STAR_OFF)),
      { night: hidden ? 1 : 0.85, hidden },
    );
  });

  // On the fins, and on the one that broke off.
  const { x, y, r } = FIN_STAR;
  const onFin = () =>
    bothSides(() => raisedStar(r, 0.07, 0.03), FIN / 2 + 0.02).map((g) =>
      g.translate(x, y, 0),
    );
  for (const fin of [
    ...FINS.map((angle) =>
      new THREE.Matrix4().makeRotationY(-angle).premultiply(ROCKET),
    ),
    AS_IT_FELL,
  ]) {
    const about = new THREE.Vector3(x, y, 0).applyMatrix4(fin).toArray();
    for (const g of onFin()) {
      g.applyMatrix4(fin);
      parts.push(starry(painted(g, GOLD), about, { night: 0.8 }));
    }
  }

  // The one on the end of the fin: the first out.
  const swing = 0.13;
  const middle = TIP[1] - THREAD - TIP_STAR;
  const tip = (g: Geometry, color: string, night: number) =>
    parts.push(starry(painted(g, color), TIP, { night, swing }, 0));
  tip(beam(TIP, [TIP[0], middle, TIP[2]], 0.035), GOLD_DEEP, 0.1);
  for (const g of bothSides(() => raisedStar(TIP_STAR, 0.15, 0))) {
    tip(g.translate(TIP[0], middle, TIP[2]), GOLD, 0.9);
  }

  // The lantern: a star of glass in a golden rim.
  const hung = (g: Geometry, color: string, night: number) =>
    parts.push(
      starry(
        painted(g.translate(HOOK[0], HOOK[1] - LANTERN_DROP, HOOK[2]), color),
        HOOK,
        { night, swing: 0.07 },
        0,
      ),
    );
  for (const g of bothSides(() => raisedStar(LANTERN_STAR, 0.17, 0))) {
    hung(g, "#ffd36a", 0.85);
  }
  hung(
    starOutline(LANTERN_STAR * 1.24, 0.09, 0.1).translate(0, 0, -0.05),
    GOLD_DEEP,
    0.12,
  );
  hung(
    beam([0, LANTERN_STAR, 0], [0, LANTERN_DROP, 0], 0.045),
    TOWN_HALL_IRON,
    0,
  );

  // And the light on its aerial, still calling.
  const beacon = inHouse(BEACON);
  parts.push(
    starry(
      painted(
        new THREE.IcosahedronGeometry(0.1, 1).translate(...beacon),
        "#f0483a",
      ),
      beacon,
      { night: 1.3, blinks: true },
      0,
    ),
  );
  return parts;
}

// ---- The shine round them. ----

/** Something painted in light: a colour to each of its corners. */
function lit(g: Geometry, colors: number[]): Geometry {
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return g;
}

/** How far a star's shine reaches over the hull, in stars, and its colour
 * where it's strongest: it's added to the hull's, fading out to nothing. */
const SHINE_REACH = 2.5;
const SHINE = new THREE.Color("#5a4a2c");
/** How far off the hull it lies: under the stars. */
const SHINE_OFF = 0.02;

/** The shine round one star on the tail: a round patch lying on it. */
function starShine({ y, angle, r, hidden }: TailStar): Geometry {
  const EDGE = 9;
  const wide = girth(y);
  const reach = r * SHINE_REACH;
  const at = (a: number, out: number): V3 =>
    inHouse(
      hullAt(
        THREE.MathUtils.clamp(y + Math.cos(a) * out, MIDDLE, TAIL),
        angle + (Math.sin(a) * out) / wide,
        SHINE_OFF,
      ),
    );
  const points: V3[] = [];
  const colors: number[] = [];
  const bright = SHINE.clone()
    .multiplyScalar(hidden ? 0.5 : 1)
    .toArray();
  const half = bright.map((v) => v * 0.4);
  const none = [0, 0, 0];
  for (let i = 0; i < EDGE; i++) {
    const [a, b] = [i, i + 1].map((k) => (k / EDGE) * TURN);
    const mid = reach * 0.45;
    points.push(at(0, 0), at(b, mid), at(a, mid));
    colors.push(...bright, ...half, ...half);
    points.push(at(a, mid), at(b, mid), at(b, reach));
    colors.push(...half, ...half, ...none);
    points.push(at(a, mid), at(b, reach), at(a, reach));
    colors.push(...half, ...none, ...none);
  }
  // Lit with its star, so from where that is.
  return starry(
    lit(tris(...points), colors),
    inHouse(hullAt(y, angle, STAR_OFF)),
    { night: 1 },
  );
}

/** The volcano's glow on the grass round it: how far it reaches, and its
 * colour. */
const FIRESIDE = { reach: 2.2, color: new THREE.Color("#43290f") };

/** A round patch of it, lying just over the ground. */
function fireside(): Geometry {
  const EDGE = 16;
  const at = (a: number, r: number): V3 => [
    VOLCANO.x + Math.cos(a) * r,
    0.04,
    VOLCANO.z + Math.sin(a) * r,
  ];
  const bright = FIRESIDE.color.toArray();
  const points: V3[] = [];
  const colors: number[] = [];
  for (let i = 0; i < EDGE; i++) {
    const [a, b] = [i, i + 1].map((k) => (k / EDGE) * TURN);
    const [near, far] = [VOLCANO.r * 0.8, FIRESIDE.reach];
    points.push(at(a, near), at(b, near), at(b, far));
    colors.push(...bright, ...bright, 0, 0, 0);
    points.push(at(a, near), at(b, far), at(a, far));
    colors.push(...bright, 0, 0, 0, 0, 0, 0);
  }
  return starry(lit(tris(...points), colors), at(0, 0), { night: 1 }, 0);
}

const LAMPLIGHT = new THREE.Color("#c9822f");

/** The lamp in his room, showing between the boards. */
function lampThroughHole(): Geometry {
  const hole = torn(0, 0.075).applyMatrix4(ROCKET);
  const { count } = hole.attributes.position;
  const colors = Array.from({ length: count }, () => LAMPLIGHT.toArray());
  return starry(lit(hole, colors.flat()), inHouse(hullAt(HOLE.y, HOLE.angle)), {
    night: 1,
  });
}

/** The shine round the stars on the tail, and the other light it throws. */
export const shineParts = (tail: TailStar[]): Geometry[] => [
  ...tail.map(starShine),
  fireside(),
  lampThroughHole(),
];
