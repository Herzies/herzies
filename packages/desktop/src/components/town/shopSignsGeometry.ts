import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { box, painted, type ShopFront } from "./Buildings";
import { boardMiddle, FACE_THICK, hangingBoard, hung } from "./hangingSign";
import { BRASS, beam, CREAM, drum, TIMBER, TIMBER_DARK } from "./joinery";
import { shining } from "./lamplight";
import {
  BEAM_PAST,
  SHOP_BOARDS,
  type ShopSign,
  SIGN_BEAM,
  SIGN_SWING,
  signsOn,
} from "./shopSignsPlan";

// The signs on Boboku's shop, as geometry, in the front's own frame (see
// shopSignsPlan.ts). In two pieces: the beam and its brackets, which take
// the snow, and the boards hung from it, which swing.
//
// A picture is one big flat shape, cut out in ink and coloured in, right
// through its board, so it's on both faces. Each layer stands a little
// prouder than the one under it. Its colours are the item's own.

type Geometry = THREE.BufferGeometry;

/** How deep each layer of a picture goes, front to back: the ink round it,
 * its colour, and what's on that. */
const INK_DEEP = FACE_THICK + 0.05;
const FILL_DEEP = INK_DEEP + 0.05;
const TOP_DEEP = FILL_DEEP + 0.05;
const LAST_DEEP = TOP_DEEP + 0.04;
/** How far the ink shows round a shape. */
const INK = 0.055;

/** The ink: the shop's own dark colour, nearly black. */
const inkOf = (dark: string) =>
  `#${new THREE.Color(dark).multiplyScalar(0.28).getHexString()}`;

/** A flat shape right through a board, `deep` front to back. */
function cut(shape: THREE.Shape, deep: number): Geometry {
  return new THREE.ExtrudeGeometry(shape, {
    depth: deep,
    bevelEnabled: false,
    curveSegments: 10,
  }).translate(0, 0, -deep / 2);
}

/** An oval through a board, `rx` by `ry` from its middle. */
const oval = (rx: number, ry: number, deep: number): Geometry =>
  new THREE.CylinderGeometry(1, 1, deep, 28)
    .rotateX(Math.PI / 2)
    .scale(rx, ry, 1);

// ---- The lute. ----

const LUTE = {
  body: "#d08f4c",
  hole: "#2b1a0e",
  neck: "#6b4226",
  pegbox: "#4a2c18",
  strings: "#f0d9a8",
};

/** A lute's body, face on: a pear, its neck end up, `grow` bigger all
 * round. */
function pear(grow: number): THREE.Shape {
  const wide = 0.37 + grow;
  const [top, belly, foot] = [0.2 + grow, -0.3, -0.62 - grow];
  const neck = 0.075 + grow * 0.7;
  const shape = new THREE.Shape();
  shape.moveTo(neck, top);
  shape.bezierCurveTo(neck + 0.05, 0.02, wide, -0.04, wide, belly);
  shape.bezierCurveTo(wide, foot + 0.1, wide * 0.55, foot, 0, foot);
  shape.bezierCurveTo(-wide * 0.55, foot, -wide, foot + 0.1, -wide, belly);
  shape.bezierCurveTo(-wide, -0.04, -neck - 0.05, 0.02, -neck, top);
  shape.closePath();
  return shape;
}

/** A lute, leaning over to the right as it's drawn on its card: a pear of a
 * body, a neck, and a head bent back from it with its pegs. */
function lute(ink: string): Geometry[] {
  const neck = (grow: number, deep: number) =>
    box(0.13 + grow * 2, 0.5, deep, 0, 0.38, 0);
  // The head, and a peg out of either side of it.
  const head = (g: Geometry) => g.rotateZ(-1.05).translate(0.02, 0.63, 0);
  const pegbox = (grow: number, deep: number) =>
    head(box(0.15 + grow * 2, 0.34 + grow * 2, deep, 0, 0.12, 0));
  const pegs = (grow: number, deep: number) =>
    head(box(0.34 + grow * 2, 0.08 + grow * 2, deep, 0, 0.17, 0));
  return [
    painted(cut(pear(INK), INK_DEEP), ink),
    painted(neck(INK, INK_DEEP), ink),
    painted(pegbox(INK, INK_DEEP), ink),
    painted(pegs(INK * 0.6, INK_DEEP), ink),
    painted(cut(pear(0), FILL_DEEP), LUTE.body),
    painted(pegs(0, FILL_DEEP - 0.01), LUTE.body),
    painted(neck(0, TOP_DEEP), LUTE.neck),
    painted(pegbox(0, TOP_DEEP + 0.01), LUTE.pegbox),
    painted(oval(0.13, 0.13, TOP_DEEP).translate(0, -0.16, 0), LUTE.hole),
    painted(box(0.3, 0.07, TOP_DEEP, 0, -0.44, 0), LUTE.neck),
    painted(box(0.045, 1.02, LAST_DEEP, 0, 0.07, 0), LUTE.strings),
  ].map((g) => g.rotateZ(-0.7).translate(-0.085, -0.003, 0));
}

// ---- The compact disc. ----

const DISC = {
  silver: "#b9c0e2",
  light: "#f4f2ff",
  blue: "#6aa8ff",
  pink: "#f08fd6",
  hub: "#8d92b8",
};

/** A slice of a ring, from `r0` to `r1` out, `wide` across (radians) round
 * the angle `at`. */
function slice(r0: number, r1: number, at: number, wide: number, deep: number) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r1, at - wide / 2, at + wide / 2, false);
  shape.absarc(0, 0, r0, at + wide / 2, at - wide / 2, true);
  shape.closePath();
  return cut(shape, deep);
}

/** A compact disc: silver, the light fanning across it in two wedges, and
 * the hole in its middle. */
function disc(ink: string): Geometry[] {
  const R = 0.41;
  const wedges: [at: number, wide: number, color: string][] = [
    [0.95, 0.34, DISC.light],
    [0.54, 0.5, DISC.blue],
    [1.36, 0.5, DISC.pink],
  ];
  return [
    painted(oval(R + INK, R + INK, INK_DEEP), ink),
    painted(oval(R, R, FILL_DEEP), DISC.silver),
    ...wedges.flatMap(([at, wide, color]) =>
      [0, Math.PI].map((across) =>
        painted(slice(0.13, R, at + across, wide, TOP_DEEP), color),
      ),
    ),
    painted(oval(0.16, 0.16, TOP_DEEP + 0.01), DISC.hub),
    painted(oval(0.085, 0.085, LAST_DEEP), CREAM),
  ];
}

// ---- The cymbal and the drumstick. ----

const CYMBAL = {
  metal: "#efb524",
  glint: "#ffe07a",
  bell: "#8a6a2a",
  dome: "#ffd44f",
};
const STICK = { shaft: "#9a5529", tip: "#f6e6c2" };

/** A drumstick lying along y, its tip up, `grow` bigger all round: thick at
 * the butt, thin at the neck, and a bead for a tip. */
function stick(grow: number, deep: number): { shaft: Geometry; tip: Geometry } {
  const [butt, neck] = [0.062 + grow, 0.042 + grow];
  const shape = new THREE.Shape();
  shape.moveTo(-butt, -0.52 - grow);
  shape.lineTo(butt, -0.52 - grow);
  shape.lineTo(butt, -0.05);
  shape.lineTo(neck, 0.42);
  shape.lineTo(-neck, 0.42);
  shape.lineTo(-butt, -0.05);
  shape.closePath();
  return {
    shaft: cut(shape, deep),
    tip: oval(0.075 + grow, 0.1 + grow, deep + 0.01).translate(0, 0.47, 0),
  };
}

/** A cymbal, tipped toward you, the light catching it either side of its
 * bell, and a drumstick across the front of it. */
function cymbal(ink: string): Geometry[] {
  const [R, SQUASH] = [0.47, 0.84];
  const tipped = (g: Geometry) =>
    g.scale(1, SQUASH, 1).rotateZ(-0.35).translate(0.06, 0.05, 0);
  const across = (g: Geometry) => g.rotateZ(0.88).translate(-0.08, -0.1, 0);
  const [round, wood] = [stick(INK * 0.8, TOP_DEEP), stick(0, LAST_DEEP)];
  return [
    painted(tipped(oval(R + INK, R + INK / SQUASH, INK_DEEP)), ink),
    painted(tipped(oval(R, R, FILL_DEEP)), CYMBAL.metal),
    ...[1.1, 1.1 + Math.PI].map((at) =>
      painted(
        tipped(slice(0.1, R * 0.96, at, 0.5, FILL_DEEP + 0.02)),
        CYMBAL.glint,
      ),
    ),
    painted(tipped(oval(0.17, 0.17, FILL_DEEP + 0.03)), CYMBAL.bell),
    painted(
      tipped(oval(0.115, 0.115, FILL_DEEP + 0.04).translate(0, 0.03, 0)),
      CYMBAL.dome,
    ),
    painted(across(round.shaft), ink),
    painted(across(round.tip), ink),
    painted(across(wood.shaft), STICK.shaft),
    painted(across(wood.tip), STICK.tip),
  ];
}

/** Each sign's picture, and how much bigger than it's drawn here it is on
 * its board. */
const PICTURES: Record<
  ShopSign,
  { draw: (ink: string) => Geometry[]; size: number }
> = {
  lute: { draw: lute, size: 1.06 },
  disc: { draw: disc, size: 1.16 },
  cymbal: { draw: cymbal, size: 1 },
};

/** How strongly the boards shine by night, to be read by, and by day: as
 * Medea's does. */
const SHINE = { night: 0.14, day: 0.12 };

/** The boards along a front, each hung from the beam's underside. Null: it
 * has no room for any. */
export function shopSignBoards(front: ShopFront): Geometry | null {
  const [, dark] = front.colors;
  const ink = inkOf(dark);
  const parts = signsOn(front).flatMap(({ sign, x }) => {
    const board = SHOP_BOARDS[sign];
    const { y, out } = SIGN_BEAM;
    const { draw, size } = PICTURES[sign];
    return [
      ...hangingBoard(board, dark),
      ...draw(ink).map((g) =>
        g.scale(size, size, 1).translate(0, boardMiddle(board), 0),
      ),
    ].map((g) =>
      hung(
        shining(g.translate(x, y, out), SHINE.night, SHINE.day),
        [x, y, out],
        SIGN_SWING,
      ),
    );
  });
  return parts.length > 0 ? (mergeGeometries(parts) as Geometry) : null;
}

/** How far in from the beam's ends its last brackets are. */
const BRACKET_IN = 0.1;
/** Where a bracket's knee meets the wall, below the beam, and how far out
 * along its arm it comes up to. */
const KNEE = { down: 0.58, out: SIGN_BEAM.out - 0.1 };

/** The beam the boards hang from, brass on its ends, and the brackets that
 * hold it off the wall: at its ends, and between the boards. Null: there's
 * nothing to hang. */
export function shopSignBeam(front: ShopFront): Geometry | null {
  const signs = signsOn(front).sort((a, b) => a.x - b.x);
  if (signs.length === 0) return null;
  const edges = signs.map(({ sign, x }) => {
    const half = SHOP_BOARDS[sign].w / 2;
    return [x - half, x + half];
  });
  const from = edges[0][0] - BEAM_PAST;
  const to = edges[edges.length - 1][1] + BEAM_PAST;
  const { y: under, thick, out } = SIGN_BEAM;
  const y = under + thick / 2;
  const parts = [
    painted(box(to - from, thick, thick, (from + to) / 2, y, out), TIMBER),
  ];
  for (const [end, side] of [
    [from, -1],
    [to, 1],
  ]) {
    parts.push(
      painted(
        box(0.07, thick + 0.05, thick + 0.05, end, y, out),
        front.colors[0],
      ),
      painted(
        drum(0.075, 0.09, 8)
          .rotateZ((-side * Math.PI) / 2)
          .translate(end + side * 0.03, y, out),
        BRASS,
      ),
    );
  }
  const brackets = [
    from + BRACKET_IN,
    ...edges.slice(1).map(([left], i) => (edges[i][1] + left) / 2),
    to - BRACKET_IN,
  ];
  for (const x of brackets) {
    parts.push(
      // The post on the wall, the arm out of it over the beam, and the knee.
      painted(
        box(0.15, KNEE.down + 0.32, 0.09, x, y - KNEE.down / 2 + 0.04, 0.045),
        TIMBER_DARK,
      ),
      painted(box(0.12, 0.12, out + 0.14, x, y + 0.07, out / 2 + 0.07), TIMBER),
      painted(
        beam([x, y - KNEE.down + 0.08, 0.06], [x, y + 0.02, KNEE.out], 0.1),
        TIMBER,
      ),
    );
  }
  return mergeGeometries(parts) as Geometry;
}
