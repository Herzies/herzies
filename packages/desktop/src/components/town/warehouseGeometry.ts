import { mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  BRICK,
  box,
  disc,
  FOOTING_COLOR,
  LIT_WINDOW,
  PLANKS,
  painted,
  type Surface,
  TOWN_HALL_BRICK,
  TOWN_HALL_IRON,
  TOWN_HALL_RED,
  TOWN_HALL_SANDSTONE,
  tris,
} from "./Buildings";
import { barrelGeometry, potsGeometry } from "./clutter";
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
import { GLASS, type InsideLamp, lampLit, shining } from "./lamplight";
import {
  WAREHOUSE_COUNTER,
  WAREHOUSE_DEPTH,
  WAREHOUSE_DOOR,
  WAREHOUSE_LANTERN,
  WAREHOUSE_WIDTH,
} from "./townHallPlan";

// The bands' warehouse, as geometry: a timber barn on the Town Hall's brick
// and sandstone, its gable to the yard. Under a steep slate roof whose
// point juts out over a hoist, a loft with its hatch open; below it, big red
// doors standing open on a counter and shelves of what bands leave behind.
//
// All in the warehouse's own frame: the middle of its doorway at the
// origin, x along its front (the Hall's end wall is at x = -3), y up, z out
// into the yard. In three pieces (see BandWarehouse.tsx): the outside; what
// the lamps inside shine on; and the crate on the hoist, which swings.

const HALF = WAREHOUSE_WIDTH / 2;
const BACK = -WAREHOUSE_DEPTH;
/** The walls: how thick, and how high the brick at their foot is. */
const THICK = 0.18;
const FOOT = 0.8;
/** The roof: its ridge, how far it sags in the middle, how far it reaches
 * past the outer wall, the gables, and (at its point) out over the hoist,
 * how wide that point is either side, and how thick it is. It falls as far
 * as it runs, easing off toward the eave. */
const RIDGE = 6;
const SAG = 0.2;
const EAVE = 0.52;
const OVERHANG = 0.5;
const POINT_OUT = 0.75;
const POINT_HALF = 1.15;
const ROOF_THICK = 0.16;
const ROOF_BACK = BACK - 0.25;
/** How many strips of slate a slope is laid in, and slates along a strip. */
const COURSES = 9;
const SLATES_ALONG = 7;
/** How high the doorway is, and the floor of the loft over it. */
const DOOR_TOP = 2.72;
const LOFT_FLOOR = 3.2;
const LOFT_TOP = 4.4;
const LOFT_HALF = 0.58;
/** The back of what you see of the inside: a wall of shelves, well short of
 * the building's own back wall, so it's near enough to make out. */
const SHELF_WALL = -3.7;
/** Where the rope runs over the hoist's pulley: what its crate swings
 * from. */
export const HOIST = { y: 5.05, z: 0.98 };

/** What stands in the yard that you can't walk through: a middle, half its
 * width and depth, and how it's turned. */
export type YardThing = {
  x: number;
  z: number;
  halfWidth: number;
  halfDepth: number;
  yaw: number;
};
const CASES = { x: 2.35, z: 1.75, yaw: -0.22 };
const CART = { x: 2.55, z: 3.45, yaw: 0.5 };
const SIGN = { x: 3.35, z: 2.3, yaw: -0.75 };
const POTS = { x: -2.2, z: 1.75 };
/** The doors: how wide a leaf is, what it hangs from, and how far round
 * it's swung (0: flat against the wall). */
const LEAF = { width: 1.34, height: 2.6, x: WAREHOUSE_DOOR + 0.12, z: 0.14 };
const LEAF_TURN = 0.6;
export const YARD_THINGS: readonly YardThing[] = [
  { ...CASES, halfWidth: 0.6, halfDepth: 0.36 },
  { ...CART, halfWidth: 0.55, halfDepth: 0.85 },
  { ...SIGN, halfWidth: 0.12, halfDepth: 0.12 },
  { ...POTS, halfWidth: 0.36, halfDepth: 0.3, yaw: 0 },
  ...[-1, 1].map((side) => ({
    x: side * (LEAF.x + (Math.cos(LEAF_TURN) * LEAF.width) / 2),
    z: LEAF.z + (Math.sin(LEAF_TURN) * LEAF.width) / 2,
    halfWidth: LEAF.width / 2,
    halfDepth: 0.08,
    yaw: -side * LEAF_TURN,
  })),
];

const SLATE: [string, string] = ["#5c7284", "#4b5f71"];
const SLATE_ODD = ["#6d8494", "#55697a", "#435565"];
const SLATE_LIP = "#35424f";
const LEAD = "#6f747c";
const ROPE = "#dcc590";
const SACK = "#c4a877";
const TOLEX = "#2a2a33";
const STEEL = "#b9bec7";

/** A clutter geometry (see clutter.ts), marked as plain paint so it merges
 * with the rest. */
function plain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.setAttribute(
    "surface",
    new THREE.Float32BufferAttribute(
      new Float32Array(out.attributes.position.count),
      1,
    ),
  );
  return out;
}

// ---- What's kept in it. Each stands on y = 0 and faces +z. ----

/** A wooden crate: boards in a frame of battens, a brace across its front. */
function crate(w: number, h: number, wood: string, d = w) {
  const b = Math.min(0.11, w * 0.14);
  const parts = [painted(box(w - 0.05, h - 0.05, d - 0.05, 0, h / 2, 0), wood)];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(
        painted(
          box(b, h, b, (sx * (w - b)) / 2, h / 2, (sz * (d - b)) / 2),
          TIMBER,
        ),
      );
    }
    for (const y of [b / 2, h - b / 2]) {
      parts.push(
        painted(box(w, b, b, 0, y, (sx * (d - b)) / 2), TIMBER),
        painted(box(b, b, d, (sx * (w - b)) / 2, y, 0), TIMBER),
      );
    }
  }
  parts.push(
    painted(
      beam(
        [-w / 2 + b, b, d / 2 - 0.03],
        [w / 2 - b, h - b, d / 2 - 0.03],
        b,
        0.05,
      ),
      TIMBER,
    ),
  );
  return parts;
}

/** A tied sack, slumped. */
function sack(s: number, color = SACK) {
  return [
    painted(
      new THREE.IcosahedronGeometry(0.3 * s, 1)
        .scale(1.08, 0.8, 0.95)
        .translate(0, 0.22 * s, 0),
      color,
    ),
    painted(
      new THREE.CylinderGeometry(0.16 * s, 0.08 * s, 0.12 * s, 6).translate(
        0,
        0.52 * s,
        0,
      ),
      color,
    ),
    painted(drum(0.1 * s, 0.06 * s, 7).translate(0, 0.42 * s, 0), TIMBER),
  ];
}

/** A flight case: a dark box in aluminium edging, latches on its front. */
function flightCase(w: number, h: number, d: number, color: string) {
  const e = 0.07;
  const parts = [painted(box(w, h, d, 0, h / 2, 0), color)];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(
        painted(box(e, h + 0.03, e, (sx * w) / 2, h / 2, (sz * d) / 2), STEEL),
      );
    }
    for (const y of [0, h]) {
      parts.push(
        painted(box(w, e, e, 0, y, (sx * d) / 2), STEEL),
        painted(box(e, e, d, (sx * w) / 2, y, 0), STEEL),
      );
    }
    parts.push(
      painted(box(0.13, 0.16, 0.04, sx * w * 0.26, h * 0.62, d / 2), BRASS),
    );
  }
  // The line its lid opens along.
  parts.push(painted(box(w, 0.045, d + 0.03, 0, h * 0.62, 0), STEEL));
  return parts;
}

/** An amp on two speaker cabinets, piped in cream: taller than most who
 * play through it. */
function ampStack() {
  const parts: THREE.BufferGeometry[] = [];
  const cab = (y: number, h: number) => {
    parts.push(
      painted(box(0.98, h, 0.5, 0, y + h / 2, 0), TOLEX),
      painted(box(0.88, h - 0.1, 0.03, 0, y + h / 2, 0.25), CREAM),
      painted(box(0.8, h - 0.18, 0.04, 0, y + h / 2, 0.26), "#5a4a42"),
    );
  };
  cab(0.02, 0.84);
  cab(0.88, 0.84);
  for (const y of [0.44, 1.3]) {
    for (const x of [-0.2, 0.2]) {
      parts.push(
        painted(disc(0.17, 0.02).translate(x, y, 0.29), "#3a302e"),
        painted(disc(0.07, 0.03).translate(x, y, 0.295), "#857468"),
      );
    }
  }
  parts.push(
    painted(box(0.94, 0.34, 0.42, 0, 1.92, 0), TOLEX),
    painted(box(0.84, 0.16, 0.03, 0, 1.96, 0.21), BRASS),
    painted(box(0.84, 0.05, 0.03, 0, 1.82, 0.21), CREAM),
  );
  for (const x of [-0.28, -0.12, 0.04]) {
    parts.push(painted(disc(0.045, 0.05).translate(x, 1.96, 0.23), TOLEX));
  }
  parts.push(painted(disc(0.045, 0.05).translate(0.3, 1.96, 0.23), "#ff5a3a"));
  return parts;
}

/** A pair of quavers, flat, facing +z: what the bands' things are marked
 * with, and what turns on the roof. `s` tall. */
function note(s: number, deep: number, color: string) {
  const parts: THREE.BufferGeometry[] = [];
  for (const x of [-0.24, 0.24]) {
    parts.push(
      painted(
        disc(0.17, deep)
          .scale(1.25, 0.9, 1)
          .rotateZ(0.35)
          .translate(x - 0.13, 0.15 + x * 0.16, 0),
        color,
      ),
      painted(box(0.09, 0.72, deep, x + 0.03, 0.5 + x * 0.16, 0), color),
    );
  }
  parts.push(
    painted(
      beam([-0.255, 0.77, 0], [0.315, 0.86, 0], 0.18, deep * 1.02),
      color,
    ),
  );
  return parts.map((g) => g.scale(s, s, 1));
}

/** A kick drum lying on its spurs, a note on its cream head, a small tom and
 * a cymbal over it. */
function kit() {
  const r = 0.56;
  const parts = [
    painted(disc(r, 0.55).translate(0, r, 0), "#c23b2e"),
    painted(disc(r + 0.04, 0.08).translate(0, r, 0.25), STEEL),
    painted(disc(r - 0.05, 0.04).translate(0, r, 0.29), CREAM),
    ...note(0.62, 0.03, TOLEX).map((g) => g.translate(0.03, r - 0.3, 0.32)),
    // The tom, tipped toward whoever plays it.
    painted(
      drum(0.27, 0.3)
        .rotateX(-0.35)
        .translate(-0.12, r * 2 + 0.12, -0.05),
      "#c23b2e",
    ),
    painted(
      drum(0.28, 0.05)
        .translate(0, 0.28, 0)
        .rotateX(-0.35)
        .translate(-0.12, r * 2 + 0.12, -0.05),
      CREAM,
    ),
    painted(beam([0.5, 0, -0.3], [0.5, 1.95, -0.3], 0.05), STEEL),
    painted(
      new THREE.CylinderGeometry(0.06, 0.4, 0.07, 12)
        .rotateZ(0.22)
        .translate(0.5, 1.93, -0.3),
      BRASS,
    ),
  ];
  return parts;
}

/** An electric guitar hung up by its head: that's at (0, 0, 0), its body
 * down below. */
function guitar(body: string) {
  return [
    painted(disc(0.25, 0.1).scale(1.1, 1, 1).translate(0, -1.08, 0), body),
    painted(disc(0.2, 0.1).translate(-0.02, -0.8, 0), body),
    // Its two horns.
    painted(beam([-0.12, -0.8, 0], [-0.24, -0.56, 0], 0.13, 0.1), body),
    painted(beam([0.1, -0.8, 0], [0.2, -0.6, 0], 0.12, 0.1), body),
    painted(box(0.16, 0.06, 0.04, 0, -0.9, 0.07), TOLEX),
    painted(box(0.2, 0.05, 0.04, 0, -1.14, 0.07), STEEL),
    painted(box(0.1, 0.84, 0.06, 0, -0.42, 0.05), "#efd09a"),
    painted(box(0.17, 0.22, 0.07, 0.02, 0.06, 0.05), body),
  ];
}

/** A coil of cable, lying flat (or hung up, turned). */
function coil(color: string, r = 0.2) {
  return [
    painted(
      new THREE.TorusGeometry(r, 0.055, 5, 12)
        .rotateX(Math.PI / 2)
        .translate(0, 0.055, 0),
      color,
    ),
    painted(
      new THREE.TorusGeometry(r * 0.92, 0.05, 5, 12)
        .rotateX(Math.PI / 2)
        .translate(0.02, 0.14, 0.01),
      color,
    ),
  ];
}

/** A box of records, their sleeves standing in it. */
function records() {
  const sleeves = [
    "#d4483b",
    "#e8b04a",
    "#3f7fb5",
    CREAM,
    "#4f9a6a",
    "#8f5cc2",
  ];
  return [
    painted(box(0.52, 0.26, 0.46, 0, 0.13, 0), WOODS[1]),
    ...sleeves.map((color, i) =>
      painted(
        new THREE.BoxGeometry(0.44, 0.4, 0.045)
          .rotateX(-0.12)
          .translate(0, 0.27 + (i % 2) * 0.03, 0.16 - i * 0.065),
        color,
      ),
    ),
  ];
}

/** A small drum on a shelf: its shell, and a cream head in a hoop. */
function smallDrum(color: string, r = 0.24, h = 0.28) {
  return [
    painted(drum(r, h), color),
    painted(drum(r + 0.025, 0.05), STEEL),
    painted(drum(r + 0.025, 0.05).translate(0, h - 0.04, 0), STEEL),
    painted(drum(r - 0.02, 0.03).translate(0, h, 0), CREAM),
  ];
}

/** A guitar case standing on its end. */
function guitarCase(color: string) {
  return [
    painted(disc(0.27, 0.18).translate(0, 0.28, 0), color),
    painted(disc(0.21, 0.18).translate(0, 0.62, 0), color),
    painted(box(0.18, 0.6, 0.16, 0, 1, 0), color),
    painted(box(0.24, 0.24, 0.17, 0, 1.32, 0), color),
    painted(box(0.06, 0.2, 0.06, 0.27, 0.46, 0), BRASS),
  ];
}

// ---- The building. ----

/** How high the roof's top is at `x` across it and `z` along it. */
function roofY(x: number, z: number): number {
  const mid = (ROOF_BACK + OVERHANG) / 2;
  const t = Math.min(1, Math.abs(z - mid) / ((OVERHANG - ROOF_BACK) / 2));
  const flat = Math.max(0, Math.abs(x) - 2.7);
  return RIDGE - SAG * (1 - t * t) - Math.abs(x) + 0.5 * flat * flat;
}

/** How far out its front edge is, `x` across it: a point over the hoist. */
function roofFront(x: number): number {
  return OVERHANG + POINT_OUT * Math.max(0, 1 - Math.abs(x) / POINT_HALF);
}

/** The slate roof: each slope in strips, light and dark, a slate here and
 * there its own shade; its underside, its edge boards and its ridge. The
 * inner slope runs down to the Hall's wall, sealed with lead. */
function roof(add: (g: THREE.BufferGeometry, color: string) => void) {
  const rand = mulberry32(4117);
  for (const side of [-1, 1]) {
    const edge = side < 0 ? HALF : HALF + EAVE;
    /** A point of the slope: `u` from the ridge (0) to the eave (1), `v`
     * from its back (0) to its front (1), `up` off it. */
    const at = (u: number, v: number, up: number): V3 => {
      const x = side * edge * u;
      const z = ROOF_BACK + (roofFront(x) - ROOF_BACK) * v;
      return [x, roofY(x, z) + up, z];
    };
    const quad = (a: V3, b: V3, c: V3, d: V3) => tris(a, b, c, a, c, d);
    for (let i = 0; i < COURSES; i++) {
      const [u0, u1] = [i / COURSES, (i + 1) / COURSES];
      for (let k = 0; k < SLATES_ALONG; k++) {
        const [v0, v1] = [k / SLATES_ALONG, (k + 1) / SLATES_ALONG];
        const odd = rand() < 0.16;
        const color = odd
          ? SLATE_ODD[Math.floor(rand() * SLATE_ODD.length)]
          : SLATE[i % 2];
        // Each strip's lower edge laps over the next one down.
        add(
          quad(
            at(u0, v0, 0),
            at(u0, v1, 0),
            at(u1, v1, 0.06),
            at(u1, v0, 0.06),
          ),
          color,
        );
        add(
          quad(
            at(u1, v0, 0.06),
            at(u1, v1, 0.06),
            at(u1, v1, 0),
            at(u1, v0, 0),
          ),
          SLATE_LIP,
        );
        add(
          quad(
            at(u0, v0, -ROOF_THICK),
            at(u0, v1, -ROOF_THICK),
            at(u1, v1, -ROOF_THICK),
            at(u1, v0, -ROOF_THICK),
          ),
          "#5a412e",
        );
        if (i + 1 < COURSES) continue;
        add(
          quad(
            at(1, v0, 0.06),
            at(1, v1, 0.06),
            at(1, v1, -ROOF_THICK),
            at(1, v0, -ROOF_THICK),
          ),
          TIMBER_DARK,
        );
      }
      // The boards along its front and back edges, following its line: their
      // face, and their top and underside back to the slates.
      for (const v of [0, 1]) {
        const [a, b] = [at(u0, v, 0), at(u1, v, 0)];
        const out = v === 1 ? 0.07 : -0.07;
        const edgeOf = ([x, y, z]: V3, up: number, away: number): V3 => [
          x,
          y + up,
          z + away,
        ];
        for (const [y0, z0, y1, z1] of [
          [0.09, out, -0.27, out],
          [0.09, out, 0.09, -out],
          [-0.27, out, -0.27, -out],
        ]) {
          add(
            quad(
              edgeOf(a, y0, z0),
              edgeOf(b, y0, z0),
              edgeOf(b, y1, z1),
              edgeOf(a, y1, z1),
            ),
            TOWN_HALL_SANDSTONE,
          );
        }
      }
    }
  }
  // The ridge, sagging with the roof, and lead along the foot of the other
  // slope, where it meets the Hall's brick.
  const front = roofFront(0) + 0.08;
  const back = ROOF_BACK - 0.08;
  for (let k = 0; k < 6; k++) {
    const [z0, z1] = [0, 1].map((j) => back + ((front - back) * (k + j)) / 6);
    add(
      beam(
        [0, roofY(0, z0) + 0.04, z0],
        [0, roofY(0, z1) + 0.04, z1],
        0.3,
        0.16,
      ),
      SLATE_ODD[2],
    );
    const x = -HALF + 0.07;
    const [f0, f1] = [z0, z1].map((z) => Math.min(z, OVERHANG));
    add(
      beam(
        [x, roofY(x, f0) + 0.1, f0],
        [x, roofY(x, f1) + 0.1, f1],
        0.18,
        0.16,
      ),
      LEAD,
    );
  }
}

/** A gable's outline from the brick up, a little inside the roof. */
function gable(): THREE.Shape {
  const eave = roofY(HALF, 0) - 0.12;
  return new THREE.Shape([
    new THREE.Vector2(-HALF, FOOT),
    new THREE.Vector2(HALF, FOOT),
    new THREE.Vector2(HALF, eave),
    new THREE.Vector2(0, RIDGE - 0.22),
    new THREE.Vector2(-HALF, eave),
  ]);
}

/** The front: the same outline, cut for the doorway and the loft's hatch. */
function frontWall(): THREE.Shape {
  const eave = roofY(HALF, 0) - 0.12;
  const D = WAREHOUSE_DOOR;
  const shape = new THREE.Shape(
    [
      [-HALF, FOOT],
      [-D, FOOT],
      [-D, DOOR_TOP],
      [D, DOOR_TOP],
      [D, FOOT],
      [HALF, FOOT],
      [HALF, eave],
      [0, RIDGE - 0.22],
      [-HALF, eave],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
  );
  shape.holes.push(
    new THREE.Path(
      [
        [-LOFT_HALF, LOFT_FLOOR],
        [-LOFT_HALF, LOFT_TOP],
        [LOFT_HALF, LOFT_TOP],
        [LOFT_HALF, LOFT_FLOOR],
      ].map(([x, y]) => new THREE.Vector2(x, y)),
    ),
  );
  return shape;
}

const slab = (shape: THREE.Shape, z: number) =>
  new THREE.ExtrudeGeometry(shape, {
    depth: THICK,
    bevelEnabled: false,
  }).translate(0, 0, z);

/** A leaf of the doors (or of the loft's hatch), hung at x = 0 and reaching
 * out along +x: red boards in a cream frame with a brace across, the same on
 * both faces, on iron straps. */
function leaf(w: number, h: number, rail: number) {
  const parts = [painted(box(w, h, 0.07, w / 2, h / 2, 0), TOWN_HALL_RED)];
  const deep = 0.11;
  for (const y of [rail / 2, h - rail / 2]) {
    parts.push(painted(box(w, rail, deep, w / 2, y, 0), CREAM));
  }
  for (const x of [rail / 2, w - rail / 2]) {
    parts.push(painted(box(rail, h, deep, x, h / 2, 0), CREAM));
  }
  parts.push(
    painted(
      beam([rail, rail, 0], [w - rail, h - rail, 0], rail * 0.9, deep - 0.01),
      CREAM,
    ),
  );
  return parts;
}

/** All of the outside but the crate on the hoist: walls, frame, roof, doors
 * and what's about the yard. */
function outsideParts(): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string, surface?: Surface) =>
    parts.push(painted(g, color, surface));
  const put = (made: THREE.BufferGeometry[]) => parts.push(...made);
  const D = WAREHOUSE_DOOR;

  // The Hall's brick and sandstone at the foot of the walls, boards above.
  for (const side of [-1, 1]) {
    const w = HALF - D;
    const x = (side * (HALF + D)) / 2;
    add(
      box(w, FOOT, THICK + 0.1, x, FOOT / 2, -THICK / 2 + 0.05),
      TOWN_HALL_BRICK,
      BRICK,
    );
    add(
      box(w, 0.12, THICK + 0.2, x, FOOT + 0.04, -THICK / 2 + 0.06),
      TOWN_HALL_SANDSTONE,
    );
  }
  const depth = WAREHOUSE_DEPTH;
  add(
    box(
      THICK + 0.1,
      FOOT,
      depth,
      HALF - THICK / 2 + 0.05,
      FOOT / 2,
      -depth / 2,
    ),
    TOWN_HALL_BRICK,
    BRICK,
  );
  add(
    box(
      THICK + 0.2,
      0.12,
      depth + 0.06,
      HALF - THICK / 2 + 0.06,
      FOOT + 0.04,
      -depth / 2,
    ),
    TOWN_HALL_SANDSTONE,
  );
  add(
    box(HALF * 2, FOOT, THICK + 0.1, 0, FOOT / 2, BACK + THICK / 2 - 0.05),
    TOWN_HALL_BRICK,
    BRICK,
  );
  add(
    box(HALF * 2, 0.12, THICK + 0.2, 0, FOOT + 0.04, BACK + THICK / 2 - 0.06),
    TOWN_HALL_SANDSTONE,
  );
  add(slab(frontWall(), -THICK), BOARDS, PLANKS);
  add(slab(gable(), BACK), BOARDS, PLANKS);
  const eave = roofY(HALF, -depth / 2) - 0.1;
  add(
    box(
      THICK,
      eave - FOOT,
      depth,
      HALF - THICK / 2,
      (eave + FOOT) / 2,
      -depth / 2,
    ),
    BOARDS,
    PLANKS,
  );

  // The frame: posts at the corners and the doorway, a heavy beam across
  // over the doors, braces in the doorway's corners and up the gable.
  const post = 0.28;
  for (const z of [-0.06, BACK + 0.06]) {
    add(box(post, 2.95, post, HALF - 0.1, 1.475, z), TIMBER);
  }
  for (const z of [-depth / 3, (-depth * 2) / 3]) {
    add(box(0.12, eave - FOOT, 0.2, HALF + 0.02, (eave + FOOT) / 2, z), TIMBER);
  }
  add(box(HALF * 2 + 0.1, 0.36, 0.32, 0.05, 2.9, -0.04), TIMBER);
  add(box(HALF * 2, 0.24, 0.2, 0, 2.9, BACK), TIMBER);
  for (const side of [-1, 1]) {
    add(
      box(0.24, DOOR_TOP, 0.32, side * (D + 0.1), DOOR_TOP / 2, -0.04),
      TIMBER,
    );
    add(
      beam([side * D, 2.1, -0.02], [side * (D - 0.62), 2.76, -0.02], 0.16, 0.2),
      TIMBER,
    );
    add(
      beam([side * 2.35, 3.05, 0], [side * 0.85, 4.5, 0], 0.17, 0.12),
      TIMBER,
    );
  }

  // The loft's hatch: a frame, its two leaves folded back against the wall.
  for (const side of [-1, 1]) {
    add(
      box(
        0.14,
        LOFT_TOP - LOFT_FLOOR + 0.14,
        0.26,
        side * (LOFT_HALF + 0.05),
        (LOFT_FLOOR + LOFT_TOP) / 2 + 0.07,
        -0.02,
      ),
      TIMBER,
    );
    put(
      stand(
        leaf(0.52, 1.02, 0.1).map((g) => (side < 0 ? g.scale(-1, 1, 1) : g)),
        side * (LOFT_HALF + 0.14),
        LOFT_FLOOR + 0.03,
        0.12,
        -side * 0.16,
      ),
    );
  }
  add(box(LOFT_HALF * 2 + 0.36, 0.18, 0.3, 0, LOFT_TOP + 0.09, 0), TIMBER);
  add(box(LOFT_HALF * 2 + 0.3, 0.1, 0.42, 0, LOFT_FLOOR - 0.03, 0.05), TIMBER);

  // The hoist: a beam out under the roof's point, braced back to the wall,
  // and an iron pulley. (Its rope and crate swing: see hoistGeometry.)
  add(box(0.22, 0.24, 1.75, 0, HOIST.y + 0.35, 0.34), TIMBER_DARK);
  add(beam([0, LOFT_TOP + 0.2, 0.08], [0, HOIST.y + 0.28, 0.6], 0.14), TIMBER);
  add(box(0.05, 0.36, 0.1, 0, HOIST.y + 0.1, HOIST.z), TOWN_HALL_IRON);

  roof((g, color) => add(g, color));

  // A pair of quavers for a weathervane, over the point of the roof.
  const vane = 0.8;
  const top = roofY(0, vane);
  add(beam([0, top, vane], [0, top + 0.62, vane], 0.07), TOWN_HALL_IRON);
  add(
    beam([-0.42, top + 0.42, vane], [0.42, top + 0.42, vane], 0.06),
    TOWN_HALL_IRON,
  );
  // (Turned to be read from the Hall's front as well as from the yard.)
  put(stand(note(0.74, 0.12, BRASS), 0, top + 0.5, vane, -0.55));

  // The doors, swung open into the yard.
  for (const side of [-1, 1]) {
    const made = leaf(LEAF.width, LEAF.height, 0.18);
    for (const y of [0.5, LEAF.height - 0.42]) {
      made.push(painted(box(0.62, 0.09, 0.15, 0.31, y, 0), TOWN_HALL_IRON));
    }
    put(
      stand(
        side < 0 ? made.map((g) => g.scale(-1, 1, 1)) : made,
        side * LEAF.x,
        0.05,
        LEAF.z,
        -side * LEAF_TURN,
      ),
    );
  }
  // A worn stone sill between them.
  add(box(D * 2, 0.05, 0.62, 0, 0.025, 0.02), TOWN_HALL_SANDSTONE);

  // The lantern's bracket and its iron (its glass is with the lamplight).
  const lamp = WAREHOUSE_LANTERN;
  const hung = lamp.y + 0.42;
  add(box(0.08, 0.5, 0.06, lamp.x, hung - 0.06, 0.03), TOWN_HALL_IRON);
  add(
    beam([lamp.x, hung, 0], [lamp.x, hung, lamp.out + 0.08], 0.07),
    TOWN_HALL_IRON,
  );
  put(lanternIron().map((g) => g.translate(lamp.x, hung, lamp.out)));

  outerWall(add);
  yard(put);
  return parts;
}

type Add = (g: THREE.BufferGeometry, color: string, surface?: Surface) => void;
type Put = (made: THREE.BufferGeometry[]) => void;

/** Where the outer end wall's window is: along the wall, and up it. */
const SIDE_WINDOW = { z: -1.55, y: 1.85, w: 0.8, h: 0.86 };

/** Round the outer end: a shuttered window over a box of flowers, a stack of
 * firewood kept dry under the eave, ivy up the corner. */
function outerWall(add: Add) {
  const { z, y, w, h } = SIDE_WINDOW;
  const out = HALF;
  add(box(0.08, h + 0.2, w + 0.2, out + 0.02, y, z), CREAM);
  add(box(0.05, h, 0.06, out + 0.08, y, z), CREAM);
  add(box(0.05, 0.06, w, out + 0.08, y, z), CREAM);
  for (const side of [-1, 1]) {
    add(
      box(0.07, h + 0.16, 0.36, out + 0.05, y, z + side * (w / 2 + 0.32)),
      TOWN_HALL_RED,
    );
    for (const dy of [-0.26, 0.26]) {
      add(
        box(0.09, 0.09, 0.36, out + 0.05, y + dy, z + side * (w / 2 + 0.32)),
        CREAM,
      );
    }
  }
  const sill = y - h / 2 - 0.2;
  add(box(0.32, 0.24, w + 0.35, out + 0.18, sill, z), TIMBER);
  const rand = mulberry32(88);
  const petals = ["#e86fa8", "#f2d03b", CREAM, "#e0583a"];
  for (let i = 0; i < 6; i++) {
    const at = z + (i / 5 - 0.5) * (w + 0.12);
    add(
      new THREE.IcosahedronGeometry(0.15, 0).translate(
        out + 0.2,
        sill + 0.17,
        at,
      ),
      LEAVES[i % 3],
    );
    add(
      new THREE.OctahedronGeometry(0.085, 0).translate(
        out + 0.26 + rand() * 0.06,
        sill + 0.28 + rand() * 0.05,
        at + (rand() - 0.5) * 0.08,
      ),
      petals[i % petals.length],
    );
  }

  // The firewood: rows of split logs between two posts.
  const r = 0.135;
  const [from, to] = [BACK + 0.35, -2.95];
  const across = Math.floor((to - from) / (r * 2));
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i < across - (row % 2); i++) {
      const size = r * (0.86 + rand() * 0.16);
      const poke = rand() * 0.07;
      const log = (radius: number, length: number, x: number, color: string) =>
        add(
          new THREE.CylinderGeometry(radius, radius, length, 6)
            .rotateX(rand())
            .rotateZ(Math.PI / 2)
            .translate(
              out + x,
              r + row * r * 1.76,
              from + r * (1 + (row % 2)) + i * r * 2,
            ),
          color,
        );
      log(size, 0.46, 0.28 + poke, rand() < 0.5 ? "#7a5436" : "#694731");
      log(size * 0.78, 0.03, 0.52 + poke, rand() < 0.5 ? "#dcb27a" : "#cfa069");
    }
  }
  for (const at of [from - 0.07, to + 0.05]) {
    add(box(0.12, 1.45, 0.12, out + 0.42, 0.725, at), TIMBER);
  }

  // Ivy, up the front corner and in under the eave.
  const climb: [number, number, number][] = [];
  for (let i = 0; i < 15; i++) {
    const up = i / 14;
    climb.push([
      out + 0.06 - Math.max(0, up - 0.7) * 1.4,
      0.12 + up * 3,
      -0.32 + Math.sin(i * 1.9) * 0.2 + up * 0.36,
    ]);
  }
  for (const [i, [x, py, pz]] of climb.entries()) {
    const s = 0.2 + rand() * 0.12;
    add(
      new THREE.IcosahedronGeometry(s, 0)
        .rotateY(rand() * 3)
        .scale(0.75, 1, 1)
        .translate(x, py, pz),
      LEAVES[i % 3],
    );
  }
}

/** What stands about the yard: flight cases waiting to go in, a handcart
 * just come, the sign, a barrel behind one door and flowers by the Hall. */
function yard(put: Put) {
  put(
    stand(
      [
        ...flightCase(1.12, 0.62, 0.62, "#3a3f63"),
        ...stand(flightCase(0.72, 0.42, 0.5, "#2c2f38"), -0.12, 0.66, 0, 0.28),
        // Cable, thrown down on top.
        ...stand(coil("#e0793a", 0.17), -0.12, 1.1, 0),
      ].map((g) => g.translate(0, 0.08, 0)),
      CASES.x,
      0,
      CASES.z,
      CASES.yaw,
    ),
  );
  for (const x of [-0.42, 0.42]) {
    for (const z of [-0.2, 0.2]) {
      put(
        stand(
          [painted(box(0.12, 0.1, 0.12, x, 0.05, z), TOWN_HALL_IRON)],
          CASES.x,
          0,
          CASES.z,
          CASES.yaw,
        ),
      );
    }
  }
  put([
    plain(barrelGeometry()).translate(2.5, 0, 0.47),
    plain(potsGeometry()).translate(POTS.x, 0, POTS.z),
  ]);

  // The handcart: two big wheels, a bed with low sides, its shafts let down
  // on the stones toward the yard.
  const cart: THREE.BufferGeometry[] = [];
  const on = (g: THREE.BufferGeometry, color: string) =>
    cart.push(painted(g, color));
  const wheel = 0.44;
  on(box(0.84, 0.09, 1.3, 0, 0.62, 0), WOODS[1]);
  for (const side of [-1, 1]) {
    on(box(0.07, 0.24, 1.3, side * 0.42, 0.78, 0), WOODS[2]);
    for (const z of [-0.6, 0, 0.6]) {
      on(box(0.1, 0.36, 0.1, side * 0.43, 0.74, z), TIMBER);
    }
    on(beam([side * 0.36, 0.6, 0.6], [side * 0.3, 0.09, 1.75], 0.09), TIMBER);
    const x = side * 0.56;
    on(
      new THREE.TorusGeometry(wheel - 0.05, 0.06, 4, 12)
        .rotateY(Math.PI / 2)
        .translate(x, wheel, -0.1),
      TIMBER_DARK,
    );
    for (let i = 0; i < 3; i++) {
      on(
        box(0.05, wheel * 1.75, 0.07, 0, 0, 0)
          .rotateX((i * Math.PI) / 3)
          .translate(x, wheel, -0.1),
        WOODS[1],
      );
    }
    on(
      new THREE.CylinderGeometry(0.1, 0.1, 0.14, 8)
        .rotateZ(Math.PI / 2)
        .translate(x, wheel, -0.1),
      TOWN_HALL_IRON,
    );
  }
  on(box(1.05, 0.08, 0.08, 0, wheel, -0.1), TOWN_HALL_IRON);
  on(box(0.68, 0.08, 0.08, 0, 0.1, 1.72), TIMBER);
  on(box(0.84, 0.24, 0.07, 0, 0.78, -0.62), WOODS[2]);
  cart.push(
    ...stand(crate(0.56, 0.5, WOODS[0]), -0.08, 0.67, -0.28, 0.1),
    ...stand(sack(0.8), 0.14, 0.67, 0.3, 0.5),
    // A guitar in its case, laid across the load.
    ...guitarCase("#7c3f2a").map((g) =>
      g
        .translate(0, -0.7, 0)
        .rotateZ(-1.15)
        .rotateY(Math.PI / 2 + 0.25)
        .translate(0.3, 1.12, 0.1),
    ),
  );
  put(stand(cart, CART.x, 0, CART.z, CART.yaw));

  // The sign: a post with an arm, a crate on the board that hangs from it.
  const sign: THREE.BufferGeometry[] = [];
  const nail = (g: THREE.BufferGeometry, color: string) =>
    sign.push(painted(g, color));
  nail(box(0.2, 3.05, 0.2, 0, 1.525, 0), TIMBER);
  nail(box(0.34, 0.24, 0.34, 0, 0.12, 0), FOOTING_COLOR);
  nail(
    new THREE.ConeGeometry(0.2, 0.18, 4)
      .rotateY(Math.PI / 4)
      .translate(0, 3.14, 0),
    TIMBER_DARK,
  );
  nail(box(1.35, 0.13, 0.13, -0.58, 2.82, 0), TIMBER);
  nail(beam([0, 2.3, 0], [-0.44, 2.78, 0], 0.1), TIMBER);
  for (const x of [-0.98, -0.32]) {
    nail(box(0.05, 0.16, 0.05, x, 2.7, 0), TOWN_HALL_IRON);
  }
  nail(box(1.02, 0.86, 0.09, -0.65, 2.2, 0), TIMBER_DARK);
  nail(box(0.88, 0.72, 0.13, -0.65, 2.2, 0), CREAM);
  // The same crate on both its faces.
  for (const face of [-1, 1]) {
    const z = face * 0.08;
    nail(box(0.52, 0.46, 0.05, -0.65, 2.2, z), WOODS[0]);
    for (const side of [-1, 1]) {
      nail(box(0.09, 0.52, 0.07, -0.65 + side * 0.25, 2.2, z), TIMBER_DARK);
      nail(box(0.58, 0.09, 0.07, -0.65, 2.2 + side * 0.22, z), TIMBER_DARK);
    }
    nail(beam([-0.86, 2.02, z], [-0.44, 2.38, z], 0.09, 0.06), TIMBER_DARK);
  }
  put(stand(sign, SIGN.x, 0, SIGN.z, SIGN.yaw));
}

/** The crate on the hoist, in rope, hanging from where the rope runs over
 * the pulley (at the origin). */
function hoistParts(): THREE.BufferGeometry[] {
  const top = -1.3;
  const w = 0.74;
  const parts = [
    painted(
      new THREE.CylinderGeometry(0.17, 0.17, 0.1, 10).rotateZ(Math.PI / 2),
      TOWN_HALL_IRON,
    ),
    painted(beam([0, -0.05, 0.02], [0, top + 0.34, 0], 0.07), ROPE),
    painted(box(0.13, 0.14, 0.13, 0, top + 0.36, 0), TOWN_HALL_IRON),
    ...stand(crate(w, 0.68, WOODS[2]), 0, top - 0.68, 0, 0.35),
  ];
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      parts.push(
        painted(
          beam(
            [0, top + 0.32, 0],
            [x * w * 0.46, top, z * w * 0.46],
            0.05,
          ).rotateY(0.35),
          ROPE,
        ),
      );
    }
  }
  return parts;
}

// ---- The inside, and the light on it. ----

/** The lamps inside. The loft has its own, and its floor keeps the two
 * apart. */
const SHOP_LAMPS: InsideLamp[] = [
  { at: [0, 2.12, -2.2], bright: 1.15 },
  { at: [0.62, 1.4, -2.2], bright: 0.35 },
];
const LOFT_LAMPS: InsideLamp[] = [{ at: [0, 4.35, -0.55], bright: 1 }];
function insideParts(): THREE.BufferGeometry[] {
  const shop: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string, surface?: Surface) =>
    shop.push(painted(g, color, surface));
  const put = (made: THREE.BufferGeometry[]) => shop.push(...made);

  // The room: a boarded floor, walls and ceiling, clear of the Hall's
  // plinth on that side.
  const [x0, x1] = [-2.6, 2.76];
  const [mid, wide] = [(x0 + x1) / 2, x1 - x0];
  const deep = -SHELF_WALL;
  const boards = 9;
  for (let i = 0; i < boards; i++) {
    const w = wide / boards;
    add(
      panel(w - 0.02, 0.04, deep, x0 + (i + 0.5) * w, 0.02, -deep / 2 - THICK),
      ["#a9764a", "#b98554", "#9d6c43"][(i * 2) % 3],
    );
  }
  add(panel(wide, 2.9, 0.06, mid, 1.45, SHELF_WALL), BOARDS_INSIDE, PLANKS);
  for (const x of [x0, x1]) {
    add(
      panel(0.06, 2.9, deep - THICK, x, 1.45, (SHELF_WALL - THICK) / 2),
      BOARDS_INSIDE,
      PLANKS,
    );
  }
  add(
    panel(wide, 0.06, deep - THICK, mid, 2.88, (SHELF_WALL - THICK) / 2),
    "#7d5636",
  );
  for (const z of [-1.1, -2.2, -3.2]) {
    add(box(wide, 0.16, 0.18, mid, 2.78, z), TIMBER);
  }

  // Shelves either side of the back wall, guitars between them.
  const levels = [0.5, 1.2, 1.9];
  const sz = SHELF_WALL + 0.33;
  for (const side of [-1, 1]) {
    const x = side * 1.62;
    for (const y of levels) add(box(1.76, 0.08, 0.56, x, y, sz), "#8f6038");
    for (const ux of [-0.9, 0.9]) {
      add(box(0.1, 2.5, 0.56, x + ux, 1.25, sz), TIMBER);
    }
  }
  const shelf = (
    made: THREE.BufferGeometry[],
    level: number,
    x: number,
    yaw = 0,
  ) => put(stand(made, x, levels[level] + 0.04, sz + 0.04, yaw));
  shelf(crate(0.5, 0.46, WOODS[0]), 0, -2.12);
  shelf(sack(0.85), 0, -1.55);
  shelf(sack(0.75, "#b89a68"), 0, -1.1, 0.8);
  shelf(records(), 1, -2.08, 0.06);
  shelf(smallDrum("#3f7fb5"), 1, -1.42);
  shelf(coil("#d4483b", 0.17), 1, -0.95);
  shelf(flightCase(0.72, 0.4, 0.42, "#3a3f63"), 2, -1.95);
  shelf(smallDrum("#e0a03a", 0.21, 0.36), 2, -1.2);
  shelf(crate(0.62, 0.48, WOODS[2]), 0, 1.25);
  shelf(smallDrum("#4f9a6a", 0.27, 0.42), 0, 2.02);
  shelf(coil("#e8b04a", 0.18), 1, 1.02);
  shelf(records(), 1, 1.62, -0.05);
  shelf(crate(0.38, 0.4, WOODS[1]), 1, 2.18, 0.12);
  shelf(smallDrum("#c23b2e", 0.24, 0.26), 2, 1.12);
  shelf(sack(0.7), 2, 1.68, 1);
  shelf(flightCase(0.46, 0.44, 0.4, TOLEX), 2, 2.18);
  const wall = SHELF_WALL + 0.1;
  add(box(1.2, 0.1, 0.08, 0, 2.3, wall), TIMBER);
  for (const [x, color] of [
    [-0.36, "#e0583a"],
    [0.38, "#3aa0a8"],
  ] as const) {
    add(box(0.06, 0.06, 0.16, x, 2.24, wall + 0.05), BRASS);
    put(guitar(color).map((g) => g.translate(x, 2.16, wall + 0.08)));
  }

  // The counter, with the ledger open on it, a lamp to read it by, and a
  // bell.
  const cz = -WAREHOUSE_COUNTER - 0.3;
  add(panel(3.3, 0.92, 0.5, 0, 0.46, cz), "#b27a45", PLANKS);
  for (const x of [-1.62, -0.55, 0.55, 1.62]) {
    add(box(0.13, 0.92, 0.56, x, 0.46, cz), TIMBER);
  }
  add(panel(3.5, 0.1, 0.68, 0, 0.97, cz), "#d0a066");
  const book: THREE.BufferGeometry[] = [
    painted(box(0.78, 0.04, 0.5, 0, 0.02, 0), TOWN_HALL_RED),
  ];
  for (const side of [-1, 1]) {
    book.push(
      painted(
        box(0.35, 0.06, 0.44, side * 0.175, 0, 0)
          .rotateZ(side * 0.14)
          .translate(0, 0.08, 0),
        CREAM,
      ),
    );
    for (const z of [-0.12, 0, 0.12]) {
      book.push(
        painted(
          box(0.24, 0.02, 0.035, side * 0.18, 0.035, z)
            .rotateZ(side * 0.14)
            .translate(0, 0.08, 0),
          "#8a7a66",
        ),
      );
    }
  }
  put(stand(book, -0.5, 1.02, cz, 0.12));
  add(drum(0.13, 0.06).translate(0.62, 1.02, cz), BRASS);
  add(drum(0.05, 0.16).translate(0.62, 1.05, cz), BRASS);
  add(
    new THREE.SphereGeometry(
      0.11,
      8,
      4,
      0,
      Math.PI * 2,
      0,
      Math.PI / 2,
    ).translate(1.2, 1.03, cz),
    BRASS,
  );

  // Either side of the way in: an amp stack, and a drum kit.
  put(stand(ampStack(), -1.98, 0.04, -1.2, 0.62));
  put(stand(kit(), 2.02, 0.04, -1.12, -0.72));
  put(
    stand(coil("#2f3038", 0.24), -1.72, 0.04, -0.46).concat(
      stand(coil("#e0793a", 0.2), 1.75, 0.04, -0.42),
    ),
  );

  // The lamp over the counter: its cord and its shade.
  add(box(0.04, 0.5, 0.04, 0, 2.58, cz + 0.05), TOWN_HALL_IRON);
  add(
    new THREE.CylinderGeometry(0.08, 0.32, 0.2, 10, 1, true).translate(
      0,
      2.32,
      cz + 0.05,
    ),
    "#2f6b52",
  );

  // The loft, through its hatch: sacks and a crate against a boarded back.
  const loft: THREE.BufferGeometry[] = [];
  const up = (g: THREE.BufferGeometry, color: string, surface?: Surface) =>
    loft.push(painted(g, color, surface));
  up(panel(1.7, 0.06, 1.3, 0, LOFT_FLOOR - 0.05, -0.8), "#a9764a");
  up(panel(1.7, 1.4, 0.06, 0, LOFT_FLOOR + 0.65, -1.4), BOARDS_INSIDE, PLANKS);
  for (const x of [-0.84, 0.84]) {
    up(
      panel(0.06, 1.4, 1.25, x, LOFT_FLOOR + 0.65, -0.8),
      BOARDS_INSIDE,
      PLANKS,
    );
  }
  up(panel(1.7, 0.06, 1.25, 0, LOFT_FLOOR + 1.36, -0.8), "#7d5636");
  loft.push(
    ...stand(sack(1.1), -0.35, LOFT_FLOOR, -0.55, 0.4),
    ...stand(crate(0.6, 0.55, WOODS[0]), 0.36, LOFT_FLOOR, -0.8, -0.2),
    ...stand(sack(0.7), 0.36, LOFT_FLOOR + 0.55, -0.8, 1.2),
    ...stand(sack(0.9, "#b89a68"), -0.1, LOFT_FLOOR, -1.05),
  );

  // What shines: the lamps' own glass, the lantern outside and the panes of
  // the window.
  const lantern = WAREHOUSE_LANTERN;
  const { z, y, w, h } = SIDE_WINDOW;
  return [
    ...shop.map((g) => lampLit(g, SHOP_LAMPS)),
    ...loft.map((g) => lampLit(g, LOFT_LAMPS)),
    shining(
      painted(
        new THREE.SphereGeometry(0.15, 8, 6).translate(0, 2.2, cz + 0.05),
        "#ffe6ae",
      ),
      1.5,
      1,
    ),
    shining(
      painted(drum(0.1, 0.24, 8).translate(0.62, 1.2, cz), "#ffd98a"),
      1.5,
      1,
    ),
    shining(
      painted(
        box(0.24, 0.34, 0.24, lantern.x, lantern.y, lantern.out),
        LIT_WINDOW,
      ),
      1,
      GLASS,
    ),
    shining(
      painted(box(0.05, h, w, HALF + 0.05, y, z), LIT_WINDOW),
      0.9,
      GLASS,
    ),
  ];
}

const merged = (parts: THREE.BufferGeometry[]) =>
  mergeGeometries(parts) as THREE.BufferGeometry;

/** The outside; the inside, with the lamplight on it (`lamp`); and the crate
 * on the hoist, hung at the origin (see HOIST). */
export const WAREHOUSE_OUTSIDE = merged(outsideParts());
export const WAREHOUSE_INSIDE = merged(insideParts());
export const WAREHOUSE_CRATE = merged(hoistParts());
