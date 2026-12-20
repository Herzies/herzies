import { mulberry32 } from "@herzies/shared";
import { CuboidCollider, CylinderCollider } from "@react-three/rapier";
import { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ambient, inSeason, seeThrough } from "./ambient";
import { useCastsShadows } from "./castsShadows";
import {
  CLUB_CROWN_BACK,
  CLUB_EXTRA_DEPTH,
  CLUB_SKIRT,
  clubHillHeight,
} from "./clubHill";
import type { Bulb } from "./fairyLights";
import {
  type Building,
  type BuildingRect,
  buildingsOf,
  groundBlend,
  groundY,
  objectAt,
  objectJitter,
  TERRAIN,
  type TownMap,
  turned,
} from "./map";
import { TOWER_PLINTH, towerPlace, towerWindowLights } from "./towerPlan";

// Houses after the early Pokémon towns: short plank walls on a dark
// footing, a big striped roof in a bold colour that does most of the
// talking, a round framed door with a step and a mailbox, framed windows either
// side of it, and a chimney on the bigger ones.

/** Doors are sized for a stage-3 herzie (about 2.35 tall and round):
 * this wide across, their bottom a little sunk into the step. */
export const DOOR_RADIUS = 1.25;
export const DOOR_Y = 1.15;
/** Window heights (their middles): downstairs, tops level with the door's;
 * upstairs (only the round window over a home's door), in the middle of
 * the second storey. Between them, a trim band marks the floor. */
const GROUND_FLOOR = 1.95;
const UPSTAIRS = 3.6;
const FLOOR_BAND = 2.86;

/** Wall height, and how far the roof reaches past the walls. */
const WALL = 4.6;
const OVERHANG = 0.35;
const FOOTING = 0.28;
/** Roof strips are about this deep, alternating light and dark. */
const STRIP = 0.32;
/** Plank walls, in pale woods: pine, driftwood, birch, oak. */
const WALLS = ["#e6c898", "#dcc6a2", "#ebd3a8", "#d4b68a"];
/** Roof colours, light and dark strip: red, blue, green, orange, purple. */
const ROOFS: [string, string][] = [
  ["#d4483b", "#a8332b"],
  ["#4a7fd0", "#3560a6"],
  ["#4fa35c", "#3a7d45"],
  ["#e08a3a", "#b86a28"],
  ["#8f5cc2", "#6f449c"],
];
const FOOTING_COLOR = "#7c7268";
const TRIM = "#fbf8f0";
/** Hobbit-door colours: green, brown, red, blue. */
const DOORS = ["#3f7a3a", "#5a3a24", "#9a3a2c", "#3a5a8a"];
const DOOR_FRAME = "#c9b28a";
const STEP = "#a29c92";
const CHIMNEY = "#9a5a44";
const MAILBOX = "#d4483b";
const POST = "#6a4a30";

/** A rect's extent in the world. */
function bounds(r: BuildingRect) {
  const { x0, z0 } = r;
  return { x0, x1: x0 + r.w, z0, z1: z0 + r.h };
}
type Bounds = ReturnType<typeof bounds>;

/** What a wall is made of, drawn on by the building shader (see
 * `patterned`): plain paint, wooden planks, or brick. */
const PLAIN = 0;
const PLANKS = 1;
const BRICK = 2;
type Surface = typeof PLAIN | typeof PLANKS | typeof BRICK;

/** Mark what a geometry is made of (every part gets a mark, as
 * mergeGeometries wants the same attributes on all of them). */
function madeOf(g: THREE.BufferGeometry, surface: Surface) {
  g.setAttribute(
    "surface",
    new THREE.Float32BufferAttribute(
      new Array(g.attributes.position.count).fill(surface),
      1,
    ),
  );
  return g;
}

/** Paint a geometry one colour, in the shape mergeGeometries wants: no
 * index, no uvs, normals, colours and what it's made of. */
function painted(
  g: THREE.BufferGeometry,
  color: string,
  surface: Surface = PLAIN,
): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute("uv");
  if (!out.attributes.normal) out.computeVertexNormals();
  const c = new THREE.Color(color);
  const n = out.attributes.position.count;
  out.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(
      Array.from({ length: n * 3 }, (_, i) => [c.r, c.g, c.b][i % 3]),
      3,
    ),
  );
  return madeOf(out, surface);
}

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

/** A round, flat thing facing out of a wall (+z): a door, a porthole. */
function disc(radius: number, depth: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(radius, radius, depth, 18).rotateX(
    Math.PI / 2,
  );
}

/** Triangles from points, as one geometry. */
function tris(...pts: number[][]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts.flat(), 3));
  g.computeVertexNormals();
  return g;
}

const lerp3 = (a: number[], b: number[], t: number) =>
  a.map((v, i) => v + (b[i] - v) * t);

/** How a rect's roof sits: the ridge along its longer side. */
function roofShape({ x0, x1, z0, z1 }: Bounds) {
  const alongX = x1 - x0 >= z1 - z0;
  // Worked as if the ridge runs along a (x), across b (z); swapped if not.
  const [a0, a1, b0, b1] = alongX ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
  const half = (b1 - b0) / 2;
  const rise = Math.min(4.6, half * 1.5 + 1.5);
  return {
    alongX,
    a0,
    a1,
    b0,
    b1,
    bc: (b0 + b1) / 2,
    half,
    rise,
    top: WALL + rise,
    /** The roof's height above a point `d` across from the ridge. */
    heightAt: (d: number) => WALL + rise - (rise / half) * Math.abs(d),
    p: (a: number, y: number, b: number) => (alongX ? [a, y, b] : [b, y, a]),
  };
}

/** A gabled roof over a rect: each slope in strips, light and dark, a
 * ridge cap, a dark underside, and wall-coloured gable ends. */
function roof(
  e: Bounds,
  colors: [string, string],
  wall: string,
  wallSurface: Surface,
) {
  const s = roofShape(e);
  const { a0, a1, b0, b1, bc, half, top, p } = s;
  const o = OVERHANG;
  const eave = s.heightAt(half + o);
  const out: THREE.BufferGeometry[] = [];
  for (const [edge, sign] of [
    [b0 - o, -1],
    [b1 + o, 1],
  ] as const) {
    const A = p(a0 - o, eave, edge);
    const B = p(a1 + o, eave, edge);
    const R0 = p(a0 - o, top, bc);
    const R1 = p(a1 + o, top, bc);
    const length = Math.hypot(half + o, top - eave);
    const n = Math.max(3, Math.round(length / STRIP));
    for (let i = 0; i < n; i++) {
      const [t0, t1] = [i / n, (i + 1) / n];
      const P0 = lerp3(A, R0, t0);
      const Q0 = lerp3(B, R1, t0);
      const P1 = lerp3(A, R0, t1);
      const Q1 = lerp3(B, R1, t1);
      out.push(painted(tris(P0, Q0, Q1, P0, Q1, P1), colors[i % 2]));
    }
    // The underside of the overhang.
    const Ai = p(a0 - o, eave, edge - sign * o);
    const Bi = p(a1 + o, eave, edge - sign * o);
    out.push(painted(tris(A, B, Bi, A, Bi, Ai), "#3a3430"));
  }
  // Ridge cap.
  const len = a1 - a0 + 2 * o;
  const cap = s.alongX
    ? box(len, 0.14, 0.26, (a0 + a1) / 2, top, bc)
    : box(0.26, 0.14, len, bc, top, (a0 + a1) / 2);
  out.push(painted(cap, colors[1]));
  // Gable ends, in the wall planes.
  out.push(
    painted(
      tris(
        p(a0, WALL, b0),
        p(a0, top, bc),
        p(a0, WALL, b1),
        p(a1, WALL, b0),
        p(a1, WALL, b1),
        p(a1, top, bc),
      ),
      wall,
      wallSurface,
    ),
  );
  return out;
}

type Wall = {
  side: "n" | "s" | "e" | "w";
  x: number;
  z: number;
  yaw: number;
  /** Where along this side of the rect, and how long the side is. */
  i: number;
  length: number;
};

/** Each cell's stretch of outside wall: its middle, and which way it
 * faces. */
function outsideWalls(
  r: BuildingRect,
  isH: (c: number, row: number) => boolean,
): Wall[] {
  const { x0, x1, z0, z1 } = bounds(r);
  const out: Wall[] = [];
  for (let i = 0; i < r.w; i++) {
    const x = x0 + i + 0.5;
    if (!isH(r.col + i, r.row - 1)) {
      out.push({ side: "n", x, z: z0, yaw: Math.PI, i, length: r.w });
    }
    if (!isH(r.col + i, r.row + r.h)) {
      out.push({ side: "s", x, z: z1, yaw: 0, i, length: r.w });
    }
  }
  for (let i = 0; i < r.h; i++) {
    const z = z0 + i + 0.5;
    if (!isH(r.col - 1, r.row + i)) {
      out.push({ side: "w", x: x0, z, yaw: -Math.PI / 2, i, length: r.h });
    }
    if (!isH(r.col + r.w, r.row + i)) {
      out.push({ side: "e", x: x1, z, yaw: Math.PI / 2, i, length: r.h });
    }
  }
  return out;
}

/** A spot on a wall, facing out of it (yaw). */
type Spot = { x: number; z: number; yaw: number };
type Door = Spot;

/** Windows (on homes and shops' sides) about this far apart. */
const WINDOW_SPACING = 3.2;
/** Shop windows along the front, closer together. */
const SHOP_WINDOW_SPACING = 2.4;
/** A stretch of wall shorter than this gets no window. */
const MIN_WINDOW_WALL = 1.4;

/**
 * Where windows go on a rect's outside walls: each straight run of wall
 * gets a few, evenly spaced along it and centred, the door's run split
 * either side of the door. Grouped by run, ground floor (upstairs ones
 * stand over them).
 */
function windowRuns(
  r: BuildingRect,
  isPart: (c: number, row: number) => boolean,
  door: Door | null,
  spacing: (yaw: number) => number,
): Spot[][] {
  // outsideWalls lists the sides interleaved (n, s, n, s…): by side first,
  // then into runs of neighbouring cells.
  const runs: Wall[][] = [];
  for (const side of ["n", "s", "w", "e"] as const) {
    let last: Wall | undefined;
    for (const w of outsideWalls(r, isPart)) {
      if (w.side !== side) continue;
      if (last && last.i === w.i - 1) runs[runs.length - 1].push(w);
      else runs.push([w]);
      last = w;
    }
  }
  return runs.flatMap((run) => {
    const { yaw } = run[0];
    const alongX = Math.abs(Math.cos(yaw)) > 0.5;
    // The run as a line: the fixed coordinate, and from where to where.
    const fixed = alongX ? run[0].z : run[0].x;
    const at = (w: Wall) => (alongX ? w.x : w.z);
    let pieces: [number, number][] = [
      [at(run[0]) - 0.5, at(run[run.length - 1]) + 0.5],
    ];
    if (
      door &&
      Math.abs(yaw - door.yaw) < 1e-6 &&
      Math.abs((alongX ? door.z : door.x) - fixed) < 0.01
    ) {
      const d = alongX ? door.x : door.z;
      const gap = DOOR_RADIUS + 0.5;
      pieces = pieces.flatMap(([a, b]): [number, number][] => [
        [a, Math.min(b, d - gap)],
        [Math.max(a, d + gap), b],
      ]);
    }
    return pieces.flatMap(([a, b]) => {
      const len = b - a;
      if (len < MIN_WINDOW_WALL) return [];
      const n = Math.max(1, Math.round(len / spacing(yaw)));
      return [
        Array.from({ length: n }, (_, k) => {
          const t = a + ((k + 0.5) * len) / n;
          return alongX ? { x: t, z: fixed, yaw } : { x: fixed, z: t, yaw };
        }),
      ];
    });
  });
}

/** Something flat on a wall: `out` in front of it, at `y`, facing `yaw`. */
function onWall(
  g: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  yaw: number,
  out: number,
): THREE.BufferGeometry {
  g.translate(0, y, out);
  g.rotateY(yaw);
  return g.translate(x, 0, z);
}

/** Whether a cell is part of this building. */
function partOf(b: Building): (c: number, r: number) => boolean {
  const cells = new Set(
    b.rects.flatMap((r) =>
      Array.from(
        { length: r.w * r.h },
        (_, i) => `${r.col + (i % r.w)},${r.row + Math.floor(i / r.w)}`,
      ),
    ),
  );
  return (c, r) => cells.has(`${c},${r}`);
}

/** Where the door is: mid-way along its side, facing out (yaw). */
function doorAt(b: Building): Door | null {
  if (!b.door) return null;
  const r = bounds(b.rects[b.door.rect]);
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const [x, z, yaw] = {
    n: [cx, r.z0, Math.PI],
    s: [cx, r.z1, 0],
    w: [r.x0, cz, -Math.PI / 2],
    e: [r.x1, cz, Math.PI / 2],
  }[b.door.side];
  return { x, z, yaw };
}

/** Steady per building, but neighbours differ. */
const randomFor = (b: Building) =>
  mulberry32(Math.imul(b.seed, 2654435761) ^ 0x9e3779b9);

/** A framed window, lit from inside, with a cross of glazing bars. */
function framedWindow(
  w: Spot,
  body: THREE.BufferGeometry[],
  glow: THREE.BufferGeometry[],
  y = GROUND_FLOOR,
) {
  const on = (g: THREE.BufferGeometry, dy: number, out: number) =>
    onWall(g, w.x, y + dy, w.z, w.yaw, out);
  body.push(
    painted(on(new THREE.BoxGeometry(0.78, 0.98, 0.06), 0, 0.02), TRIM),
    painted(on(new THREE.BoxGeometry(0.05, 0.82, 0.04), 0, 0.08), TRIM),
    painted(on(new THREE.BoxGeometry(0.62, 0.05, 0.04), 0, 0.08), TRIM),
    painted(on(new THREE.BoxGeometry(0.88, 0.07, 0.14), -0.52, 0.05), TRIM),
  );
  glow.push(on(new THREE.BoxGeometry(0.62, 0.82, 0.04), 0, 0.05));
}

/** Where a home's chimney stands (if it's big enough for one): its
 * footing on the roof, and how tall it is. */
function chimneyAt(b: Building) {
  const main = b.rects[0];
  if (main.w * main.h < 4) return null;
  const s = roofShape(bounds(main));
  const a = s.a0 + (s.a1 - s.a0) * 0.72;
  const d = s.half * 0.45;
  const base = s.heightAt(d) - 0.25;
  const h = s.top + 0.45 - base;
  const [x, , z] = s.p(a, 0, s.bc + d);
  return { x, z, base, h };
}

/** The tops of every chimney on the map, for smoke (see Particles). */
export function chimneysOf(map: TownMap): [number, number, number][] {
  return buildingsOf(map).flatMap((b) => {
    if (b.kind !== "home") return [];
    // The same draws, in the same order, as homeGeometry makes.
    const rand = randomFor(b);
    rand();
    rand();
    const c = rand() < 0.65 ? chimneyAt(b) : null;
    if (!c) return [];
    const [x, z] = turned(b, c.x, c.z);
    return [[x, b.y + c.base + c.h + 0.1, z] as [number, number, number]];
  });
}

/** Somewhere a bird can sit: a spot and which way along it faces. */
export type Perch = { x: number; y: number; z: number; yaw: number };

/** The roof ridges, as perches (see Birds): two spots along each
 * building's main ridge, a third of the way in from either end. */
export function ridgePerchesOf(map: TownMap): Perch[] {
  return buildingsOf(map).flatMap((b) => {
    // Only the homes have a ridge (the shops' roofs are flat).
    if (b.kind !== "home") return [];
    const s = roofShape(bounds(b.rects[0]));
    const along = s.alongX ? 0 : Math.PI / 2;
    return [0.3, 0.7].map((k) => {
      const a = s.a0 + (s.a1 - s.a0) * k;
      const [x, , z] = s.p(a, 0, s.bc);
      const [wx, wz] = turned(b, x, z);
      return {
        x: wx,
        y: b.y + s.top + 0.05,
        z: wz,
        yaw: along + b.turn + (k < 0.5 ? Math.PI : 0),
      };
    });
  });
}

/** At Christmas, fairy lights along the roofs (see Bunting): a home's
 * outlined, along both eaves and up the gables to the ridge; a shop's
 * round under its cornice. Each string loops a little between the hooks
 * it hangs from, and stops where one part of a building meets another. */
const ROOF_BULB_EVERY = 0.3;
const ROOF_HOOKS = 1.1;
const ROOF_SAG = 0.12;
const ROOF_BULB = 1.3;
const ROOF_HALO = 1.15;

export function roofLightsOf(map: TownMap): Bulb[] {
  return buildingsOf(map).flatMap((b) => {
    if (b.kind !== "home" && b.kind !== "shop") return [];
    // Each string: from, to, whether its first bulb is already another's
    // last (a gable's, starting at the eave's corner; a shop's sides, end
    // to end), and which part of the building it's on.
    const strings: [number[], number[], boolean, number][] = [];
    b.rects.forEach((r, i) => {
      const e = bounds(r);
      if (b.kind === "home") {
        const s = roofShape(e);
        const o = OVERHANG + 0.04;
        const eave = s.heightAt(s.half + OVERHANG) - 0.06;
        for (const edge of [s.b0 - o, s.b1 + o]) {
          strings.push([
            s.p(s.a0 - o, eave, edge),
            s.p(s.a1 + o, eave, edge),
            false,
            i,
          ]);
          for (const a of [s.a0 - o, s.a1 + o]) {
            strings.push([
              s.p(a, eave, edge),
              s.p(a, s.top + 0.02, s.bc),
              true,
              i,
            ]);
          }
        }
      } else {
        const y = SHOP_WALL_HEIGHT - 0.08;
        const m = 0.27;
        const c = [
          [e.x0 - m, y, e.z0 - m],
          [e.x1 + m, y, e.z0 - m],
          [e.x1 + m, y, e.z1 + m],
          [e.x0 - m, y, e.z1 + m],
        ];
        c.forEach((p, k) => {
          strings.push([p, c[(k + 1) % 4], true, i]);
        });
      }
    });
    // Not under another part of the building's roof.
    const inside = (x: number, z: number, own: number) =>
      b.rects.some((r, i) => {
        if (i === own) return false;
        const e = bounds(r);
        const o = OVERHANG;
        return x > e.x0 - o && x < e.x1 + o && z > e.z0 - o && z < e.z1 + o;
      });
    const out: Bulb[] = [];
    for (const [from, to, joined, own] of strings) {
      const length = Math.hypot(
        to[0] - from[0],
        to[1] - from[1],
        to[2] - from[2],
      );
      const n = Math.max(1, Math.round(length / ROOF_BULB_EVERY));
      const hooks = Math.max(1, Math.round(length / ROOF_HOOKS));
      for (let k = joined ? 1 : 0; k <= n; k++) {
        const t = k / n;
        const [x, y, z] = lerp3(from, to, t);
        if (inside(x, z, own)) continue;
        const u = (t * hooks) % 1;
        const loop = 4 * u * (1 - u);
        const [wx, wz] = turned(b, x, z);
        out.push({
          x: wx,
          y: b.y + y - ROOF_SAG * loop,
          z: wz,
          hang: 0.25 * loop,
          size: ROOF_BULB,
          halo: ROOF_HALO,
        });
      }
    }
    return out;
  });
}

/** How far apart a building's windows are on a wall facing `yaw`: shop
 * windows along a shop's front closer together. */
function spacingFor(b: Building, door: Door | null) {
  return (yaw: number) =>
    b.kind === "shop" && door !== null && Math.abs(yaw - door.yaw) < 1e-6
      ? SHOP_WINDOW_SPACING
      : WINDOW_SPACING;
}

/** A lit window at night: where it is (on the glass, at its middle), and
 * which way it looks out (see NightLights). */
export type WindowLight = {
  at: [number, number, number];
  out: [number, number];
};

/** Every ground-floor window that lights up at night. */
export function windowLightsOf(map: TownMap): WindowLight[] {
  return buildingsOf(map).flatMap((b) => {
    if (b.kind === "cave") return [];
    if (b.kind === "tower") return towerWindowLights(b);
    if (b.kind === "club") {
      return clubWindows(b).map((w) => {
        const [x, z] = turned(b, w.x, w.z);
        const yaw = w.yaw + b.turn;
        const out: [number, number] = [Math.sin(yaw), Math.cos(yaw)];
        // The glass stands CLUB_GLASS_OUT off the wall; a window light
        // is placed GLASS_OUT short of its glass (see glowsOf).
        const back = CLUB_GLASS_OUT - GLASS_OUT;
        return {
          at: [x + out[0] * back, b.y + w.y, z + out[1] * back] as [
            number,
            number,
            number,
          ],
          out,
        };
      });
    }
    const isPart = partOf(b);
    const door = doorAt(b);
    return b.rects.flatMap((r) =>
      (b.kind === "auction"
        ? auctionWindows(b, r, isPart, door)
        : windowRuns(r, isPart, door, spacingFor(b, door)).flat()
      ).map((w) => {
        const [x, z] = turned(b, w.x, w.z);
        const yaw = w.yaw + b.turn;
        return {
          at: [x, b.y + GROUND_FLOOR, z] as [number, number, number],
          out: [Math.sin(yaw), Math.cos(yaw)] as [number, number],
        };
      }),
    );
  });
}

/** A home: plank walls, a big striped gabled roof, a framed door with a
 * step and a mailbox, windows either side, maybe a chimney. */
function homeGeometry(b: Building) {
  const isH = partOf(b);
  const rand = randomFor(b);
  const wall = WALLS[Math.floor(rand() * WALLS.length)];
  const roofColors = ROOFS[Math.floor(rand() * ROOFS.length)];
  const chimney = rand() < 0.65;
  const doorColor = DOORS[Math.floor(rand() * DOORS.length)];
  const body: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];

  // The door, with its frame, a step and a mailbox.
  const door = doorAt(b);
  if (door) {
    const { x, z, yaw } = door;
    const at = (
      g: THREE.BufferGeometry,
      y: number,
      out: number,
      color: string,
    ) => body.push(painted(onWall(g, x, y, z, yaw, out), color));
    // A round door, like a hobbit's (herzies are round too), in a frame,
    // with its knob in the middle.
    at(disc(DOOR_RADIUS + 0.14, 0.08), DOOR_Y, 0.03, DOOR_FRAME);
    at(disc(DOOR_RADIUS, 0.08), DOOR_Y, 0.07, doorColor);
    at(disc(0.11, 0.08), DOOR_Y, 0.14, "#e0c060");
    at(new THREE.BoxGeometry(2.1, 0.12, 0.6), 0.06, 0.32, STEP);
    // The mailbox, on a post off to the door's right.
    const side = new THREE.Vector3(1, 0, 0).applyAxisAngle(
      new THREE.Vector3(0, 1, 0),
      yaw,
    );
    const mx = x + side.x * 1.75;
    const mz = z + side.z * 1.75;
    body.push(
      painted(
        onWall(new THREE.BoxGeometry(0.07, 0.7, 0.07), mx, 0.35, mz, yaw, 0.7),
        POST,
      ),
      painted(
        onWall(new THREE.BoxGeometry(0.22, 0.2, 0.3), mx, 0.78, mz, yaw, 0.7),
        MAILBOX,
      ),
    );
  }

  for (const r of b.rects) {
    const e = bounds(r);
    const cx = (e.x0 + e.x1) / 2;
    const cz = (e.z0 + e.z1) / 2;
    body.push(
      painted(box(r.w, WALL, r.h, cx, WALL / 2, cz), wall, PLANKS),
      // A dark footing, and a white band under the eaves.
      painted(
        box(r.w + 0.08, FOOTING, r.h + 0.08, cx, FOOTING / 2, cz),
        FOOTING_COLOR,
      ),
      // (Kept below the roof: it stands proud of the walls, and the roof
      // slopes down past them.)
      painted(box(r.w + 0.04, 0.1, r.h + 0.04, cx, WALL - 0.17, cz), TRIM),
      painted(box(r.w + 0.04, 0.1, r.h + 0.04, cx, FLOOR_BAND, cz), TRIM),
      ...roof(e, roofColors, wall, PLANKS),
    );
    // Windows downstairs only (upstairs, just the round one over the door).
    for (const w of windowRuns(r, isH, door, () => WINDOW_SPACING).flat()) {
      framedWindow(w, body, glow);
    }
  }
  // A round window over the door.
  if (door) {
    const at = (g: THREE.BufferGeometry, out: number) =>
      onWall(g, door.x, UPSTAIRS, door.z, door.yaw, out);
    body.push(painted(at(disc(0.46, 0.06), 0.02), TRIM));
    glow.push(at(disc(0.34, 0.04), 0.05));
  }

  // A brick chimney on the bigger houses, poking out of the back slope.
  const c = chimney ? chimneyAt(b) : null;
  if (c) {
    const { x, z, base, h } = c;
    body.push(
      painted(box(0.36, h, 0.36, x, base + h / 2, z), CHIMNEY, BRICK),
      painted(box(0.44, 0.1, 0.44, x, base + h, z), "#6a3a2c"),
    );
  }

  return { body, glow };
}

/** Shops: brick walls a little taller than a home's, a flat roof in the
 * shop's colour with a dark cornice, a sign over glass double doors, and
 * big lit shop windows under striped awnings along the front — a Poké
 * Mart, more or less. Other walls get ordinary windows. */
const SHOP_WALL_HEIGHT = 5.2;
const SHOP_WALL = "#b25c42";
/** The sign: just over the door, however tall the shop. */
const SIGN_Y = 3.0;
/** The band marking the shop's upper storey. */
const SHOP_FLOOR_BAND = 3.55;
const SHOPS: [string, string][] = [
  ["#3f72d0", "#2c559f"],
  ["#d4483b", "#a8332b"],
  ["#4fa35c", "#3a7d45"],
  ["#e08a3a", "#b86a28"],
];

function shopGeometry(b: Building) {
  const isPart = partOf(b);
  const [color, dark] = SHOPS[Math.floor(randomFor(b)() * SHOPS.length)];
  const H = SHOP_WALL_HEIGHT;
  const body: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];
  const door = doorAt(b);
  if (door) {
    const { x, z, yaw } = door;
    const at = (g: THREE.BufferGeometry, y: number, out: number, c: string) =>
      body.push(painted(onWall(g, x, y, z, yaw, out), c));
    // A round, solid door in the shop's colour, in a dark frame, with a
    // brass knob in the middle.
    at(disc(DOOR_RADIUS + 0.14, 0.08), DOOR_Y, 0.03, "#3a3a44");
    at(disc(DOOR_RADIUS, 0.08), DOOR_Y, 0.07, dark);
    at(disc(0.11, 0.08), DOOR_Y, 0.14, "#e0c060");
    at(new THREE.BoxGeometry(2.3, 0.12, 0.6), 0.06, 0.32, STEP);
    // The sign: a board in the shop's colour with a white band across it.
    at(new THREE.BoxGeometry(2.4, 0.6, 0.1), SIGN_Y, 0.06, color);
    at(new THREE.BoxGeometry(2.0, 0.14, 0.06), SIGN_Y, 0.13, TRIM);
  }

  for (const r of b.rects) {
    const e = bounds(r);
    const cx = (e.x0 + e.x1) / 2;
    const cz = (e.z0 + e.z1) / 2;
    body.push(
      painted(box(r.w, H, r.h, cx, H / 2, cz), SHOP_WALL, BRICK),
      painted(
        box(r.w + 0.08, FOOTING, r.h + 0.08, cx, FOOTING / 2, cz),
        FOOTING_COLOR,
      ),
      // The flat roof: a cornice, the roof itself, and a low step on top.
      painted(box(r.w + 0.04, 0.1, r.h + 0.04, cx, SHOP_FLOOR_BAND, cz), dark),
      painted(box(r.w + 0.5, 0.12, r.h + 0.5, cx, H + 0.02, cz), dark),
      painted(box(r.w + 0.4, 0.28, r.h + 0.4, cx, H + 0.22, cz), color),
      painted(
        box(
          Math.max(0.3, r.w - 0.4),
          0.18,
          Math.max(0.3, r.h - 0.4),
          cx,
          H + 0.44,
          cz,
        ),
        dark,
      ),
    );
    const front = (yaw: number) =>
      door !== null && Math.abs(yaw - door.yaw) < 1e-6;
    const runs = windowRuns(r, isPart, door, spacingFor(b, door));
    for (const w of runs.flat()) {
      if (front(w.yaw)) {
        // Shop window: big, framed, under a striped awning.
        const on = (g: THREE.BufferGeometry, y: number, out: number) =>
          onWall(g, w.x, y, w.z, w.yaw, out);
        body.push(
          painted(
            on(new THREE.BoxGeometry(0.94, 1.32, 0.06), 1.5, 0.02),
            "#3a3a44",
          ),
        );
        glow.push(on(new THREE.BoxGeometry(0.82, 1.2, 0.04), 1.5, 0.05));
        for (let i = 0; i < 4; i++) {
          const strip = new THREE.BoxGeometry(0.25, 0.04, 0.6).rotateX(0.45);
          strip.translate(-0.375 + i * 0.25, 0, 0);
          body.push(painted(on(strip, 2.4, 0.3), i % 2 === 0 ? color : TRIM));
        }
      } else framedWindow(w, body, glow);
    }
  }
  return { body, glow };
}

/** Caves: a mound of mossy rock over the patch, highest in the middle,
 * with a dark arched mouth (framed in boulders) facing town. */
const ROCK = new THREE.Color("#8a8072");
const DEEP_ROCK = new THREE.Color("#5e564d");
const MOSS = new THREE.Color("#567f40");

function caveGeometry(b: Building) {
  const isPart = partOf(b);
  const body: THREE.BufferGeometry[] = [];
  const cells = b.rects.flatMap((r) =>
    Array.from({ length: r.w * r.h }, (_, i) => [
      r.col + (i % r.w),
      r.row + Math.floor(i / r.w),
    ]),
  );
  // How far in from the edge each cell is (1 at the edge).
  const depth = (c: number, r: number) => {
    for (let d = 1; d < 8; d++) {
      for (let dr = -d; dr <= d; dr++) {
        for (let dc = -d; dc <= d; dc++) {
          if (!isPart(c + dc, r + dr)) return d;
        }
      }
    }
    return 8;
  };
  for (const [c, r] of cells) {
    const rand = mulberry32(c * 7919 + r * 104729 + 31);
    const h = Math.min(7.5, 2.4 + depth(c, r) * 1.7) + (rand() - 0.5) * 0.6;
    const wide = 1.2 + rand() * 0.3;
    const g = new THREE.IcosahedronGeometry(1, 1);
    g.scale(wide, h, wide);
    g.rotateY(rand() * Math.PI);
    g.translate(c - b.half + 0.5, 0, r - b.half + 0.5);
    // Rock darkening toward the ground, moss on top.
    const pos = g.attributes.position;
    const colors: number[] = [];
    const col = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, pos.getY(i)) / h;
      if (t > 0.86) col.copy(MOSS);
      else col.lerpColors(DEEP_ROCK, ROCK, Math.min(1, t * 1.6));
      colors.push(col.r, col.g, col.b);
    }
    g.deleteAttribute("uv");
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    body.push(madeOf(g, PLAIN));
  }
  const door = doorAt(b);
  if (door) {
    const { x, z, yaw } = door;
    // The mouth: round, like every door here, and running back into the
    // rock, so it reads as a hole from any angle. (Its bottom sinks into
    // the ground.)
    body.push(
      painted(
        onWall(disc(DOOR_RADIUS + 0.1, 2.4), x, DOOR_Y, z, yaw, -0.3),
        "#15120f",
      ),
    );
    // Boulders framing it.
    for (const [dx, y, s] of [
      [-1.55, 0.6, 0.7],
      [1.55, 0.6, 0.7],
      [-0.95, 2.2, 0.65],
      [0.95, 2.3, 0.68],
      [0, 2.65, 0.6],
    ]) {
      const g = new THREE.IcosahedronGeometry(s, 0);
      g.translate(dx, 0, 0);
      body.push(painted(onWall(g, x, y, z, yaw, 1.0), "#6b6258"));
    }
  }
  return { body, glow: [] as THREE.BufferGeometry[] };
}

/** The auction house: a civic hall in pale ashlar, two storeys, a columned
 * portico with a pediment round its door, a slate roof behind a gilded
 * cornice and a copper dome gone green, with a gold finial — the grandest
 * thing in Town, where Plutus keeps the board. */
const HALL_WALL_HEIGHT = 5.6;
const HALL_STONE = "#e9dfc9";
const HALL_COLUMN = "#f6f1e4";
const HALL_SLATE = "#5a5f6e";
const GOLD = "#d9b04a";
const WINE = "#7a2338";
const PATINA = "#4f9a8a";
const PATINA_DARK = "#3b7a6c";
/** The portico: how far it stands out from the wall, and how high its
 * columns reach (the entablature sits on them, the pediment on that). */
const PORTICO_DEPTH = 1.25;
const COLUMN_TOP = 4.5;
const COLUMN_RADIUS = 0.22;

/** How far along the door's wall the portico reaches either side of the
 * door, and where its columns stand (offsets from the door, along the
 * wall): a pair flanking the door, and another pair at the ends when the
 * wall is long enough. */
function porticoOf(b: Building, door: Door) {
  const r = b.rects[b.door?.rect ?? 0];
  const sideLength = b.door?.side === "n" || b.door?.side === "s" ? r.w : r.h;
  // A strip of wall left showing at either end.
  const half = Math.min(3.4, sideLength / 2 - 1.0);
  const inner = DOOR_RADIUS + 0.45;
  const outer = half - 0.15;
  const columns =
    outer - inner >= 0.6 ? [-outer, -inner, inner, outer] : [-inner, inner];
  return { door, half, columns };
}

/** The auction house's windows: like a home's, but none behind the
 * portico, where the columns would stand in front of them. Shared with the
 * night lights, so they light the same windows. */
function auctionWindows(
  b: Building,
  r: BuildingRect,
  isPart: (c: number, row: number) => boolean,
  door: Door | null,
): Spot[] {
  const portico = door ? porticoOf(b, door) : null;
  return windowRuns(r, isPart, door, () => WINDOW_SPACING)
    .flat()
    .filter((w) => {
      if (!portico || Math.abs(w.yaw - portico.door.yaw) > 1e-6) return true;
      const along = Math.abs(w.yaw) < 1e-6 || Math.abs(w.yaw - Math.PI) < 1e-6;
      const sameWall = along
        ? Math.abs(w.z - portico.door.z) < 0.01
        : Math.abs(w.x - portico.door.x) < 0.01;
      const offset = along ? w.x - portico.door.x : w.z - portico.door.z;
      return !sameWall || Math.abs(offset) > portico.half + 0.5;
    });
}

function auctionGeometry(b: Building) {
  const isPart = partOf(b);
  const H = HALL_WALL_HEIGHT;
  const body: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];
  const door = doorAt(b);

  for (const r of b.rects) {
    const e = bounds(r);
    const cx = (e.x0 + e.x1) / 2;
    const cz = (e.z0 + e.z1) / 2;
    body.push(
      // Ashlar: the brick pattern, in pale stone, reads as dressed blocks.
      painted(box(r.w, H, r.h, cx, H / 2, cz), HALL_STONE, BRICK),
      painted(
        box(r.w + 0.12, FOOTING + 0.1, r.h + 0.12, cx, (FOOTING + 0.1) / 2, cz),
        FOOTING_COLOR,
      ),
      // A string course between the storeys, and a gilded cornice.
      painted(
        box(r.w + 0.06, 0.12, r.h + 0.06, cx, FLOOR_BAND + 0.3, cz),
        HALL_COLUMN,
      ),
      painted(box(r.w + 0.5, 0.16, r.h + 0.5, cx, H + 0.02, cz), GOLD),
      painted(box(r.w + 0.3, 0.3, r.h + 0.3, cx, H + 0.25, cz), HALL_STONE),
      painted(
        box(
          Math.max(0.3, r.w - 0.2),
          0.16,
          Math.max(0.3, r.h - 0.2),
          cx,
          H + 0.46,
          cz,
        ),
        HALL_SLATE,
      ),
    );
    // Tall windows on both storeys.
    for (const w of auctionWindows(b, r, isPart, door)) {
      framedWindow(w, body, glow);
      framedWindow(w, body, glow, UPSTAIRS + 0.4);
    }
  }

  // The dome, on a drum over the middle of the main hall, with a gold
  // finial on top.
  {
    const e = bounds(b.rects[0]);
    const cx = (e.x0 + e.x1) / 2;
    const cz = (e.z0 + e.z1) / 2;
    const radius = Math.min(
      2.2,
      (Math.min(b.rects[0].w, b.rects[0].h) / 2) * 0.72,
    );
    const base = H + 0.54;
    const drum = 0.7;
    body.push(
      painted(
        new THREE.CylinderGeometry(
          radius + 0.12,
          radius + 0.12,
          drum,
          16,
        ).translate(cx, base + drum / 2, cz),
        HALL_STONE,
      ),
      painted(
        new THREE.CylinderGeometry(
          radius + 0.2,
          radius + 0.2,
          0.1,
          16,
        ).translate(cx, base + drum, cz),
        GOLD,
      ),
    );
    // Copper ribs and panels: alternating shades of patina round the dome.
    const segments = 12;
    for (let i = 0; i < segments; i++) {
      const panel = new THREE.SphereGeometry(
        radius,
        2,
        5,
        (i / segments) * Math.PI * 2,
        (Math.PI * 2) / segments,
        0,
        Math.PI / 2,
      ).translate(cx, base + drum + 0.05, cz);
      body.push(painted(panel, i % 2 === 0 ? PATINA : PATINA_DARK));
    }
    const top = base + drum + 0.05 + radius;
    body.push(
      painted(
        new THREE.CylinderGeometry(0.06, 0.1, 0.35, 8).translate(
          cx,
          top + 0.15,
          cz,
        ),
        GOLD,
      ),
      painted(
        new THREE.SphereGeometry(0.17, 8, 6).translate(cx, top + 0.45, cz),
        GOLD,
      ),
      painted(
        new THREE.ConeGeometry(0.07, 0.4, 8).translate(cx, top + 0.78, cz),
        GOLD,
      ),
    );
  }

  if (door) {
    const { x, z, yaw } = door;
    const { half, columns } = porticoOf(b, door);
    // Built facing out of the wall (+z), along it in x, then turned and
    // moved onto the door.
    const at = (g: THREE.BufferGeometry, color: string, surface?: Surface) =>
      body.push(painted(onWall(g, x, 0, z, yaw, 0), color, surface));
    const D = PORTICO_DEPTH;
    const width = half * 2;

    // Steps up to the portico, the lower one wider.
    at(box(width + 0.9, 0.16, D + 0.75, 0, 0.08, (D + 0.75) / 2), STEP);
    at(box(width + 0.4, 0.16, D + 0.3, 0, 0.24, (D + 0.3) / 2), STEP);

    // A round door like every door here, in wine red, in a gold frame.
    at(disc(DOOR_RADIUS + 0.16, 0.08).translate(0, DOOR_Y + 0.2, 0.03), GOLD);
    at(disc(DOOR_RADIUS, 0.08).translate(0, DOOR_Y + 0.2, 0.07), WINE);
    at(disc(0.11, 0.08).translate(0, DOOR_Y + 0.2, 0.14), GOLD);
    // The sign over it: a gold board with a wine band.
    at(box(2.6, 0.55, 0.1, 0, SIGN_Y + 0.35, 0.06), GOLD);
    at(box(2.2, 0.16, 0.06, 0, SIGN_Y + 0.35, 0.13), WINE);

    // The columns: base, shaft, capital.
    const foot = 0.32;
    const shaft = COLUMN_TOP - foot - 0.3;
    for (const u of columns) {
      const out = D - 0.35;
      at(box(0.56, 0.14, 0.56, u, foot + 0.07, out), HALL_COLUMN);
      at(
        new THREE.CylinderGeometry(
          COLUMN_RADIUS * 0.88,
          COLUMN_RADIUS,
          shaft,
          10,
        ).translate(u, foot + 0.14 + shaft / 2, out),
        HALL_COLUMN,
      );
      at(box(0.56, 0.16, 0.56, u, COLUMN_TOP - 0.08, out), HALL_COLUMN);
    }

    // The entablature over them: a gold band along its face.
    const ent = 0.45;
    at(
      box(width + 0.3, ent, D + 0.1, 0, COLUMN_TOP + ent / 2, (D + 0.1) / 2),
      HALL_STONE,
    );
    at(box(width + 0.32, 0.1, 0.04, 0, COLUMN_TOP + ent / 2, D + 0.12), GOLD);

    // The pediment: a low gable over the portico, its face and its two
    // slopes, with a lit round window in the tympanum.
    const y0 = COLUMN_TOP + ent;
    const y1 = y0 + Math.min(1.3, width * 0.2);
    const hw = half + 0.2;
    const d = D + 0.1;
    at(
      tris(
        [-hw, y0, d],
        [hw, y0, d],
        [0, y1, d],
        [-hw, y0, 0],
        [0, y1, 0],
        [hw, y0, 0],
      ),
      HALL_STONE,
    );
    at(
      tris(
        [-hw - 0.15, y0, d + 0.12],
        [0, y1 + 0.12, d + 0.12],
        [0, y1 + 0.12, -0.05],
        [-hw - 0.15, y0, d + 0.12],
        [0, y1 + 0.12, -0.05],
        [-hw - 0.15, y0, -0.05],
        [hw + 0.15, y0, d + 0.12],
        [hw + 0.15, y0, -0.05],
        [0, y1 + 0.12, -0.05],
        [hw + 0.15, y0, d + 0.12],
        [0, y1 + 0.12, -0.05],
        [0, y1 + 0.12, d + 0.12],
      ),
      HALL_SLATE,
    );
    const oculus = (y0 + y1) / 2 - 0.05;
    at(disc(0.3, 0.06).translate(0, oculus, d + 0.01), GOLD);
    glow.push(
      onWall(disc(0.22, 0.04).translate(0, oculus, d + 0.04), x, 0, z, yaw, 0),
    );
  }
  return { body, glow };
}

/**
 * The club: a hobbit hole, built the way a hill with a door in it is:
 * one round hill, cut straight across at the front (the door's side) into
 * a wall of dark boards, and the round door and windows set into that
 * wall. The wall's top edge IS the hill's profile there, so door and hill
 * are one form. The windows are pink and cyan, lit at night as if a party's
 * going on inside; fairy lights run along the wall's top.
 *
 * Built in the door's own frame (`lat` along the wall, `dep` back from it,
 * out of the door being +z) and placed with the door, so every way a club
 * faces is the same shape.
 */
const CLUB_GLASS_OUT = 0.12;
/** The wall stands this far out from the hill's plane, in front of the
 * grass's steep face, so the grass never cuts through it. */
const CLUB_WALL_OUT = 0.2;
/** The portholes either side of the door: how high, and how big (see
 * clubWindowOffset for how far out). */
const CLUB_WINDOW_Y = 1.35;
const CLUB_WINDOW_R = 0.27;
/** The party windows' glass, and the string lights' bulbs. */
const CLUB_BULBS = ["#ff3fb0", "#38d6ff", "#ffe14a", "#8dff6a", "#b06aff"];
const CLUB_WOOD = "#6a4a30";
const CLUB_TIMBER = "#3a2616";
const CLUB_STONE = "#8a7c68";
const CLUB_STONE_DARK = "#a99b86";
const CLUB_LEAF = "#2f6a35";
const LIT = new THREE.Color("#ffd98a");

/** How far from the door's middle the club's windows sit: halfway between
 * the door's ring of stones and where the wall runs out at the windows'
 * height (the hill's own edge there), so they're centred in what's left. */
function clubWindowOffset(len: number, depth: number): number {
  const ringEdge = DOOR_RADIUS + 0.45;
  const top = CLUB_WINDOW_Y + CLUB_WINDOW_R + 0.1;
  let edge = ringEdge;
  for (let lat = ringEdge; lat <= len / 2; lat += 0.02) {
    if (clubHillHeight(len, depth, lat, 0) < top) break;
    edge = lat;
  }
  return (ringEdge + edge) / 2;
}

/** The club's two windows, either side of its door: where on the wall
 * (x, z, yaw as for every wall thing), how high, and their glass colour. */
function clubWindows(b: Building) {
  const door = doorAt(b);
  if (!door || !b.door) return [];
  const r = b.rects[b.door.rect];
  const side = b.door.side;
  const [len, depth] = side === "n" || side === "s" ? [r.w, r.h] : [r.h, r.w];
  const offset = clubWindowOffset(len, depth);
  const sx = Math.cos(door.yaw);
  const sz = -Math.sin(door.yaw);
  const [ox, oz] = [
    Math.sin(door.yaw) * CLUB_WALL_OUT,
    Math.cos(door.yaw) * CLUB_WALL_OUT,
  ];
  return [{ k: -1 }, { k: 1 }].map(({ k }) => ({
    x: door.x + sx * offset * k + ox,
    z: door.z + sz * offset * k + oz,
    yaw: door.yaw,
    y: CLUB_WINDOW_Y,
  }));
}

/** Tint a glow geometry's glass: its colour is the vertex colour times
 * the lit-window colour, so the vertex colour is the wanted one divided
 * by it. */
function glassTint(g: THREE.BufferGeometry, colour: string) {
  const want = new THREE.Color(colour);
  const n = g.attributes.position.count;
  g.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(
      Array.from(
        { length: n * 3 },
        (_, i) => [want.r / LIT.r, want.g / LIT.g, want.b / LIT.b][i % 3],
      ),
      3,
    ),
  );
  return g;
}

/** The lamp post nearest the club's door (within reach of a string of
 * lights), where it stands in the world and how big it is. */
function nearestLamp(map: TownMap, b: Building) {
  const door = doorAt(b);
  if (!door) return null;
  const [dx, dz] = turned(b, door.x, door.z);
  let best: { x: number; y: number; z: number; scale: number } | null = null;
  let bestD = 18;
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      if (objectAt(map, col, row) !== "L") continue;
      const { x, z, scale } = objectJitter(map, col, row);
      const d = Math.hypot(x - dx, z - dz);
      if (d >= bestD) continue;
      bestD = d;
      best = { x, y: groundY(map, x, z), z, scale };
    }
  }
  return best;
}

function clubGeometry(b: Building, map: TownMap) {
  const body: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];
  const door = doorAt(b);
  if (!door || !b.door) return { body, glow };
  const r = b.rects[b.door.rect];
  const side = b.door.side;
  // The wall's length, and how deep the building goes back from it.
  const len = side === "n" || side === "s" ? r.w : r.h;
  const depth = side === "n" || side === "s" ? r.h : r.w;
  const { x: dx, z: dz, yaw } = door;
  // The door's frame in the world: out of the door, and along the wall.
  const ox = Math.sin(yaw);
  const oz = Math.cos(yaw);
  const sx = Math.cos(yaw);
  const sz = -Math.sin(yaw);
  const place = (lat: number, dep: number): [number, number] => [
    dx + sx * lat - ox * dep,
    dz + sz * lat - oz * dep,
  ];
  const half = len / 2;
  // The hill runs on past the cells' back wall.
  const deep = depth + CLUB_EXTRA_DEPTH;
  const crown = deep * CLUB_CROWN_BACK;
  const back = deep - crown;
  const apron = CLUB_SKIRT / ((half + back) / 2);
  const hx = half * (1 + apron);
  /** How wet the ground is at a spot of the hill's frame. */
  const wetAt = (lat: number, dep: number) => {
    const [x, z] = place(lat, dep);
    const [wx, wz] = turned(b, x, z);
    return groundBlend(map, wx, wz).wet;
  };
  const hillAt = (lat: number, dep: number) =>
    clubHillHeight(len, depth, lat, dep, wetAt(lat, dep));
  /** How far the ground is below the building's floor at a point (the
   * floor is its highest ground): the hill follows the land. */
  const below = (x: number, z: number): number => {
    const [wx, wz] = turned(b, x, z);
    return Math.min(0, groundY(map, wx, wz) - b.y);
  };
  /** The ground itself, above or below the floor. */
  const groundAt = (lat: number, dep: number): number => {
    const [x, z] = place(lat, dep);
    const [wx, wz] = turned(b, x, z);
    return groundY(map, wx, wz) - b.y;
  };
  const lift = (lat: number, dep: number, h: number) => {
    const [x, z] = place(lat, dep);
    return [x, below(x, z) + h, z] as const;
  };

  const rand = randomFor(b);

  // The wall: stone from the ground up to the hill's edge across the
  // building's front, so the hill and its door are joined with no gap, and
  // it ends where the hill carries on round the corners.
  const wall: number[] = [];
  const cap: number[] = [];
  const cuts = Math.round((2 * hx) / 0.2);
  for (let k = 0; k < cuts; k++) {
    const l0 = -hx + (k / cuts) * 2 * hx;
    const l1 = -hx + ((k + 1) / cuts) * 2 * hx;
    const h0 = hillAt(l0, 0);
    const h1 = hillAt(l1, 0);
    if (h0 <= 0.001 && h1 <= 0.001) continue;
    const [ax, az] = place(l0, -CLUB_WALL_OUT);
    const [bx, bz] = place(l1, -CLUB_WALL_OUT);
    const a0 = [ax, below(ax, az) - 0.2, az];
    const b0 = [bx, below(bx, bz) - 0.2, bz];
    const a1 = [ax, below(ax, az) + h0 + 0.03, az];
    const b1 = [bx, below(bx, bz) + h1 + 0.03, bz];
    wall.push(...a0, ...b0, ...a1, ...b0, ...b1, ...a1);
    // A skin of turf from the wall's top back over the hill's own surface,
    // a hair above it and thinning to nothing, so the ground's coarse
    // facets never poke through the edge as teeth.
    const rows = 7;
    for (let i = 0; i < rows; i++) {
      const row = (d: number, t: number) => {
        const lift2 = 0.04 + 0.1 * (1 - t);
        const at = (l: number) => {
          const [x, z] = place(l, d);
          return [
            x,
            below(x, z) + hillAt(l, Math.max(d, 0)) + (h0 + h1 > 0 ? lift2 : 0),
            z,
          ];
        };
        return [at(l0), at(l1)];
      };
      const d0 = -CLUB_WALL_OUT + (i / rows) * 0.9;
      const d1 = -CLUB_WALL_OUT + ((i + 1) / rows) * 0.9;
      const [p0, p1] = row(d0, i / rows);
      const [q0, q1] = row(d1, (i + 1) / rows);
      cap.push(...p0, ...p1, ...q0, ...p1, ...q1, ...q0);
    }
  }
  const capGeometry = new THREE.BufferGeometry();
  capGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(cap, 3),
  );
  capGeometry.computeVertexNormals();
  body.push(painted(capGeometry, TERRAIN["."].color));
  const wallGeometry = new THREE.BufferGeometry();
  wallGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(wall, 3),
  );
  wallGeometry.computeVertexNormals();
  body.push(painted(wallGeometry, CLUB_WOOD, PLANKS));

  // Flowers and stones over the crown, a brick chimney toward the back.
  for (let i = 0; i < 18; i++) {
    const lat = (rand() - 0.5) * len * 0.95;
    const dep = 0.8 + rand() * (depth + CLUB_EXTRA_DEPTH - 1.2);
    if (hillAt(lat, dep) < 0.6) continue;
    const colour = ["#f27ab8", "#ffe14a", "#f4f1ea", "#b48aff", "#8f8a82"][
      Math.floor(rand() * 5)
    ];
    const size = 0.09 + rand() * 0.1;
    const [x, y, z] = lift(lat, dep, hillAt(lat, dep) + size * 0.2);
    body.push(
      painted(
        new THREE.IcosahedronGeometry(size, 0).translate(x, y, z),
        colour,
      ),
    );
  }
  {
    const lat = len * 0.18;
    const dep = crown + (depth + CLUB_EXTRA_DEPTH) * 0.18;
    const [x, y, z] = lift(lat, dep, hillAt(lat, dep) - 0.3);
    body.push(
      painted(box(0.5, 1.4, 0.5, x, y + 0.7, z), CHIMNEY, BRICK),
      // A rim round the top, and the flue's dark mouth inside it.
      painted(box(0.62, 0.12, 0.14, x, y + 1.42, z - 0.24), "#6a3a2c"),
      painted(box(0.62, 0.12, 0.14, x, y + 1.42, z + 0.24), "#6a3a2c"),
      painted(box(0.14, 0.12, 0.34, x - 0.24, y + 1.42, z), "#6a3a2c"),
      painted(box(0.14, 0.12, 0.34, x + 0.24, y + 1.42, z), "#6a3a2c"),
      painted(box(0.34, 0.02, 0.34, x, y + 1.4, z), "#120d0a"),
    );
  }

  const [wdx, wdz] = [dx + ox * CLUB_WALL_OUT, dz + oz * CLUB_WALL_OUT];
  // The door and windows, set in the wall.
  const put = (
    g: THREE.BufferGeometry,
    y: number,
    out: number,
    color: string,
    surface: Surface = PLAIN,
  ) => body.push(painted(onWall(g, wdx, y, wdz, yaw, out), color, surface));
  // A ring of stones round the door: an arch of blocks, each a little
  // proud of the wall, alternating shades.
  const STONES = 18;
  for (let k = 0; k < STONES; k++) {
    const a = ((k + 0.5) / STONES) * Math.PI * 2;
    const rr = DOOR_RADIUS + 0.3;
    const blockGeom = new THREE.BoxGeometry(
      0.46,
      0.3 + (k % 2) * 0.06,
      0.34,
    ).rotateZ(a);
    blockGeom.translate(Math.cos(a) * rr, DOOR_Y + Math.sin(a) * rr, 0);
    body.push(
      painted(
        onWall(blockGeom, wdx, 0, wdz, yaw, 0.1),
        k % 2 ? CLUB_STONE : CLUB_STONE_DARK,
      ),
    );
  }
  // The round dark-brown door in a timber ring, brass knob, a stone step.
  put(
    new THREE.TorusGeometry(DOOR_RADIUS + 0.06, 0.1, 6, 28),
    DOOR_Y,
    0.1,
    CLUB_TIMBER,
  );
  put(disc(DOOR_RADIUS, 0.1), DOOR_Y, 0.06, "#5a3a24");
  // Boards across the door.
  for (const bx of [-0.75, -0.25, 0.25, 0.75]) {
    const w = Math.sqrt(DOOR_RADIUS ** 2 - bx * bx) * 2 - 0.1;
    body.push(
      painted(
        onWall(
          new THREE.BoxGeometry(0.03, w, 0.04).translate(bx, 0, 0),
          wdx,
          DOOR_Y,
          wdz,
          yaw,
          0.14,
        ),
        "#4a2e1c",
      ),
    );
  }
  put(
    new THREE.BoxGeometry(0.1, 2 * DOOR_RADIUS - 0.2, 0.06).rotateZ(
      Math.PI / 2,
    ),
    DOOR_Y,
    0.16,
    "#3e2616",
  );
  put(disc(0.13, 0.1), DOOR_Y, 0.2, "#e8c24a");
  put(new THREE.BoxGeometry(2.6, 0.12, 0.8), 0.06, 0.4, STEP);
  put(new THREE.BoxGeometry(2.1, 0.12, 0.5), 0.18, 0.28, STEP);
  // Two round windows, glass lit in party colours, in stone rings, with
  // glazing bars.
  for (const w of clubWindows(b)) {
    const on = (g: THREE.BufferGeometry, out: number) =>
      onWall(g, w.x, w.y, w.z, w.yaw, out);
    body.push(
      painted(
        on(new THREE.TorusGeometry(CLUB_WINDOW_R + 0.05, 0.08, 6, 16), 0.08),
        CLUB_TIMBER,
      ),
      painted(on(disc(CLUB_WINDOW_R + 0.05, 0.08), 0.04), CLUB_TIMBER),
      painted(
        on(
          new THREE.BoxGeometry(0.05, CLUB_WINDOW_R * 2, 0.04),
          CLUB_GLASS_OUT + 0.05,
        ),
        CLUB_TIMBER,
      ),
      painted(
        on(
          new THREE.BoxGeometry(CLUB_WINDOW_R * 2, 0.05, 0.04),
          CLUB_GLASS_OUT + 0.05,
        ),
        CLUB_TIMBER,
      ),
    );
    glow.push(on(disc(CLUB_WINDOW_R, 0.04), CLUB_GLASS_OUT));
  }

  // Shrubs and flowers hugging the foot of the wall either side of the
  // step, and a lantern on a post by each.
  for (const k of [1]) {
    for (let i = 0; i < 3; i++) {
      const lat = k * (2.3 + i * 0.28);
      const dep = -(0.5 + (i % 2) * 0.35);
      if (Math.abs(lat) > half + 0.5) continue;
      const [x, , z] = lift(lat, dep, 0);
      const y = groundAt(lat, dep);
      const size = 0.28 + ((i * 53) % 3) * 0.07;
      body.push(
        painted(
          new THREE.IcosahedronGeometry(size, 0).translate(
            x,
            y + size * 0.6,
            z,
          ),
          CLUB_LEAF,
        ),
        painted(
          new THREE.IcosahedronGeometry(0.07, 0).translate(
            x + 0.1,
            y + size * 1.1,
            z - 0.1,
          ),
          i % 2 ? "#f27ab8" : "#ffe14a",
        ),
      );
    }
  }

  // Fairy lights hung from the nearest lamp post to the house, in swags,
  // like party lights between posts.
  const post = nearestLamp(map, b);
  if (post) {
    const [px, pz] = turned({ turn: -b.turn, pivot: b.pivot }, post.x, post.z);
    const from = new THREE.Vector3(
      px,
      post.y - b.y + (LANTERN_Y - 0.4) * post.scale,
      pz,
    );
    // Which side of the door the post is on.
    const [dxl] = [(px - dx) * sx + (pz - dz) * sz];
    const side = dxl < 0 ? -1 : 1;
    let n = 0;
    for (const lat of [side * 1.0, side * (half - 0.5)]) {
      const [x, y, z] = lift(lat, 0, hillAt(lat, 0) + 0.1);
      const to = new THREE.Vector3(x, y, z);
      const run = from.distanceTo(to);
      const sag = Math.min(1.1, 0.12 * run + 0.3);
      const steps = Math.max(4, Math.round(run / 0.45));
      let last = from.clone();
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const at = from.clone().lerp(to, t);
        at.y -= sag * 4 * t * (1 - t);
        // A thin wire to the last bulb.
        const seg = at.clone().sub(last);
        const len = seg.length();
        body.push(
          painted(
            new THREE.CylinderGeometry(0.012, 0.012, len, 4)
              .applyQuaternion(
                new THREE.Quaternion().setFromUnitVectors(
                  new THREE.Vector3(0, 1, 0),
                  seg.clone().normalize(),
                ),
              )
              .translate(
                (at.x + last.x) / 2,
                (at.y + last.y) / 2,
                (at.z + last.z) / 2,
              ),
            "#1c1612",
          ),
        );
        last = at;
        if (i < steps)
          glow.push(
            glassTint(
              new THREE.SphereGeometry(0.1, 6, 4).translate(
                at.x,
                at.y - 0.08,
                at.z,
              ),
              CLUB_BULBS[n++ % CLUB_BULBS.length],
            ),
          );
      }
    }
  }
  return { body, glow };
}

/** The stone a building stands on where the ground falls away under it. */
const PLINTH = "#8a8278";

/** Every part of a building, by kind, merged, raised to its floor — on a
 * plinth down to the lowest ground under it, if that's any lower. */
function buildingGeometry(b: Building, map: TownMap) {
  const made =
    b.kind === "shop"
      ? shopGeometry(b)
      : b.kind === "cave"
        ? caveGeometry(b)
        : b.kind === "auction"
          ? auctionGeometry(b)
          : b.kind === "club"
            ? clubGeometry(b, map)
            : homeGeometry(b);
  const { body, glow } = made;
  for (const g of [...body, ...glow]) g.translate(0, b.y, 0);
  const drop = b.y - b.foot;
  if (drop > 0.02) {
    for (const r of b.rects) {
      const e = bounds(r);
      // Sunk a little into the ground, and a hair wider than the walls.
      const h = drop + 0.2;
      body.push(
        painted(
          box(
            r.w + 0.1,
            h,
            r.h + 0.1,
            (e.x0 + e.x1) / 2,
            b.y - h / 2,
            (e.z0 + e.z1) / 2,
          ),
          PLINTH,
          BRICK,
        ),
      );
    }
  }
  if (b.turn !== 0) {
    const [px, pz] = b.pivot;
    for (const g of [...body, ...glow]) {
      g.translate(-px, 0, -pz).rotateY(b.turn).translate(px, 0, pz);
    }
  }
  // Every glass has a colour (white, but the club's): merged glass must
  // all have the same attributes.
  for (const g of glow) {
    if (g.attributes.color) continue;
    const n = g.attributes.position.count;
    g.setAttribute(
      "color",
      new THREE.Float32BufferAttribute(new Array(n * 3).fill(1), 3),
    );
  }
  // Each window its own turn to light up at dusk (see windowPhase).
  const centre = new THREE.Vector3();
  for (const g of glow) {
    g.computeBoundingBox();
    g.boundingBox?.getCenter(centre);
    const phase = windowPhase(centre.x, centre.y, centre.z);
    g.setAttribute(
      "phase",
      new THREE.BufferAttribute(
        new Float32Array(g.attributes.position.count).fill(phase),
        1,
      ),
    );
  }
  return {
    body: mergeGeometries(body) as THREE.BufferGeometry,
    glow:
      glow.length > 0 ? (mergeGeometries(glow) as THREE.BufferGeometry) : null,
  };
}

/**
 * When a window lights up at dusk, 0–1: the earliest at 0, the last at 1,
 * from where its glass is (to the nearest 5cm, so the same window's light
 * in NightLights, placed from the plan rather than the geometry, agrees).
 * Each house keeps its own hours.
 */
export function windowPhase(x: number, y: number, z: number): number {
  const q = (v: number) => Math.round(v * 20);
  const s = Math.sin(q(x) * 12.9898 + q(y) * 78.233 + q(z) * 37.719);
  return Math.abs(s * 43758.5453) % 1;
}

/** Where the lantern's light comes from, on a lamp post of scale 1 (see
 * Lamps). Here, not there: the club hangs its string lights from a post,
 * and Lamps imports this file. */
export const LANTERN_Y = 3.3;

/** Where a window light's glass is, from its plan (see windowLightsOf):
 * just out from the wall, as framedWindow sets it. */
export const GLASS_OUT = 0.05;

/** How lit a window with this phase is when the town's lights are at
 * `level` (0 by day, 1 at night): they come on one by one through dusk,
 * each over a few minutes, and the same in reverse at dawn. */
export function windowLit(phase: number, level: number): number {
  const from = phase * 0.75;
  return THREE.MathUtils.smoothstep(level, from, from + 0.25);
}

/** The gas lamps' flicker, 1 give or take a little: a slow waver under a
 * quick one, with now and then a sputter. `seed` sets one lamp apart from
 * the next. The same curve as the lantern glass's shader. */
export function lampFlicker(t: number, seed: number): number {
  const waver = Math.sin(t * 6.1 + seed) * Math.sin(t * 2.3 + seed * 1.7);
  const sputter =
    (t * 0.37 + seed) % 1 > 0.8 ? Math.sin(t * 13.7 + seed * 3.1) : 0;
  return 1 + 0.07 * waver + 0.06 * sputter;
}

/** Brick courses and plank boards: chunky enough to read at the Town's
 * big pixels. */
const BRICK_HEIGHT = 0.3;
const BRICK_LENGTH = 0.66;
const PLANK_HEIGHT = 0.4;

/**
 * Draw what walls are made of onto a material: brick (a running bond,
 * each brick its own shade, in pale mortar) or planks (clapboard: each
 * board shaded under the lip of the one above, its own tone, with butt
 * joints and a faint grain). Worked from the wall's own position, so it
 * runs on across walls and gables of any size; only upright faces.
 */
function patterned<M extends THREE.Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute float surface;
varying float vSurface;
varying vec3 vWallPos;
varying vec3 vWallNormal;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
vSurface = surface;
vWallPos = position;
vWallNormal = normal;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
varying float vSurface;
varying vec3 vWallPos;
varying vec3 vWallNormal;
float wallHash( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
if ( vSurface > 0.5 && abs( vWallNormal.y ) < 0.5 ) {
  // Along the wall, and up it.
  float u = abs( vWallNormal.x ) > abs( vWallNormal.z ) ? vWallPos.z : vWallPos.x;
  float v = vWallPos.y;
  // How much wall a pixel covers, to keep the lines soft but solid.
  float px = max( fwidth( u ), fwidth( v ) );
  if ( vSurface > 1.5 ) {
    const float H = ${BRICK_HEIGHT.toFixed(3)};
    const float L = ${BRICK_LENGTH.toFixed(3)};
    float row = floor( v / H );
    float along = u / L + mod( row, 2.0 ) * 0.5;
    float col = floor( along );
    vec2 f = vec2( fract( along ) * L, fract( v / H ) * H );
    float edge = min( min( f.x, L - f.x ), min( f.y, H - f.y ) );
    float mortar = 1.0 - smoothstep( 0.02, 0.02 + px, edge );
    float tone = 0.8 + 0.32 * wallHash( vec2( col, row ) );
    vec3 brick = mix( diffuseColor.rgb * tone, vec3( 0.8, 0.76, 0.7 ), mortar );
    // Far off, a brick's smaller than a pixel: the pattern would only
    // alias into stripes that swim as the camera moves, so it gives way to
    // its average (the mean tone, a fifth of it mortar).
    vec3 average = mix( diffuseColor.rgb * 0.96, vec3( 0.8, 0.76, 0.7 ), 0.2 );
    diffuseColor.rgb = mix( brick, average, smoothstep( 0.3 * H, 0.7 * H, px ) );
  } else {
    const float H = ${PLANK_HEIGHT.toFixed(3)};
    float row = floor( v / H );
    float f = fract( v / H );
    // Butt joints, staggered row to row.
    float along = u / 2.3 + wallHash( vec2( row, 7.0 ) );
    float joint = floor( along );
    float tone = 0.84 + 0.26 * wallHash( vec2( row, joint ) );
    // Lit along its bottom lip, shaded up under the board above.
    float lap = mix( 1.06, 0.8, f );
    float seam = 1.0 - smoothstep( 0.0, px * 1.5 / H, min( f, 1.0 - f ) );
    float butt = 1.0 - smoothstep( 0.0, px * 1.5, fract( along ) * 2.3 );
    float grain = 1.0 + 0.05 * sin( u * 7.0 + sin( u * 1.3 + row ) * 2.5 + row * 13.0 );
    float shade = tone * lap * grain * ( 1.0 - 0.45 * max( seam, butt ) );
    // Far off, the boards give way to their average (as the bricks do).
    diffuseColor.rgb *= mix( shade, 0.82, smoothstep( 0.3 * H, 0.7 * H, px ) );
  }
}`,
      );
  };
  material.customProgramCacheKey = () => "patterned";
  return material;
}

const bodyMaterial = seeThrough(
  inSeason(
    patterned(
      new THREE.MeshLambertMaterial({
        vertexColors: true,
        flatShading: true,
        side: THREE.DoubleSide,
      }),
    ),
  ),
);
/** How lit the town's windows and lanterns are, 0 by day to 1 at night
 * (set by DayLight), as the uniform their glass reads. */
export const windowGlow = {
  uWindows: { value: 0 },
  uDayWindow: { value: new THREE.Color("#9fb3c4") },
};
export const LIT_WINDOW = "#ffd98a";

/** Window glass that lights up at dusk, each pane in its own turn (see
 * windowPhase, carried by a `phase` attribute), from the daytime's dull
 * blue to a warm glow. */
export function glassLighting<M extends THREE.Material>(
  material: M,
  /** The lanterns: flickering, each its own way (see lampFlicker). */
  flicker: boolean,
): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windowGlow, { uTime: ambient.uTime });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
${flicker ? "" : "attribute float phase;"}
varying float vLit;
uniform float uWindows;
uniform float uTime;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
{
${
  flicker
    ? /* glsl */ `  // The lanterns: all lit together, each flickering its own way.
  float seed = 0.0;
  #ifdef USE_INSTANCING
    seed = fract( sin( dot( instanceMatrix[3].xz, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) * 100.0;
  #endif
  float waver = sin( uTime * 6.1 + seed ) * sin( uTime * 2.3 + seed * 1.7 );
  float sputter = step( 0.8, fract( uTime * 0.37 + seed ) ) * sin( uTime * 13.7 + seed * 3.1 );
  vLit = smoothstep( 0.0, 0.25, uWindows ) * ( 1.0 + 0.07 * waver + 0.06 * sputter );`
    : /* glsl */ `  float from = phase * 0.75;
  vLit = smoothstep( from, from + 0.25, uWindows );`
}
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
uniform vec3 uDayWindow;
varying float vLit;`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
diffuseColor.rgb = mix( uDayWindow, diffuseColor.rgb * max( vLit, 1.0 ), min( vLit, 1.0 ) );`,
      );
  };
  material.customProgramCacheKey = () => `glass:${flicker}`;
  return material;
}

/** Unlit, so the windows glow against the evening sky; the day cycle
 * turns them down by day (see DayLight), one by one. */
export const windowMaterial = seeThrough(
  glassLighting(
    new THREE.MeshBasicMaterial({ color: LIT_WINDOW, vertexColors: true }),
    false,
  ),
);
/** A lantern's glass: lit like the windows, flickering, but never
 * see-through — like the post it sits on, too slight to hide the player,
 * so dithering it would only speckle whoever's behind it. */
export const lanternMaterial = glassLighting(
  new THREE.MeshBasicMaterial({ color: LIT_WINDOW }),
  true,
);

/**
 * The buildings — homes, shops, caves and the auction house — each patch of cells as one,
 * its door toward the middle of town. All of them merged into one mesh
 * (plus one for the lit windows). The Tower is drawn on its own (see
 * Tower), fading into the sky as no other building does.
 */
export function Buildings({ map }: { map: TownMap }) {
  const casts = useCastsShadows();
  const built = useMemo(() => {
    const parts = buildingsOf(map)
      .filter((b) => b.kind !== "tower")
      .map((b) => buildingGeometry(b, map));
    if (parts.length === 0) return null;
    const glows = parts.flatMap((p) => (p.glow ? [p.glow] : []));
    return {
      body: mergeGeometries(parts.map((p) => p.body)) as THREE.BufferGeometry,
      glow:
        glows.length > 0
          ? (mergeGeometries(glows) as THREE.BufferGeometry)
          : null,
    };
  }, [map]);
  useLayoutEffect(
    () => () => {
      built?.body.dispose();
      built?.glow?.dispose();
    },
    [built],
  );
  if (!built) return null;
  return (
    <>
      <mesh
        geometry={built.body}
        material={bodyMaterial}
        castShadow={casts}
        receiveShadow
      />
      {built.glow && <mesh geometry={built.glow} material={windowMaterial} />}
    </>
  );
}

/** A box collider per building rectangle; a round one round the Tower's
 * plinth. */
export function BuildingColliders({ map }: { map: TownMap }) {
  const all = useMemo(() => buildingsOf(map), [map]);
  const rects = useMemo(
    () =>
      all
        .filter((b) => b.kind !== "tower")
        .flatMap((b) => b.rects.map((r) => ({ ...r, b }))),
    [all],
  );
  const towers = useMemo(
    () =>
      all
        .filter((b) => b.kind === "tower")
        .map((b) => ({ b, at: towerPlace(b) })),
    [all],
  );
  const backs = useMemo(
    () =>
      buildingsOf(map).flatMap((b) => {
        const door = doorAt(b);
        if (b.kind !== "club" || !door || !b.door) return [];
        // The hill runs on behind the cells: solid there too.
        const r = b.rects[b.door.rect];
        const side = b.door.side;
        const [len, depth] =
          side === "n" || side === "s" ? [r.w, r.h] : [r.h, r.w];
        const back = depth + CLUB_EXTRA_DEPTH / 2;
        const [x, z] = turned(
          b,
          door.x - Math.sin(door.yaw) * back,
          door.z - Math.cos(door.yaw) * back,
        );
        return [{ b, x, z, len, yaw: door.yaw + b.turn }];
      }),
    [map],
  );
  return (
    <>
      {backs.map((k) => (
        <CuboidCollider
          key={`back${k.x},${k.z}`}
          args={[
            k.len / 2,
            (k.b.y + WALL - k.b.foot) / 2,
            CLUB_EXTRA_DEPTH / 2,
          ]}
          position={[k.x, k.b.foot + (k.b.y + WALL - k.b.foot) / 2, k.z]}
          rotation={[0, k.yaw, 0]}
        />
      ))}
      {rects.map((r) => {
        const e = bounds(r);
        // From the lowest ground under it to the top of its walls.
        const half = (r.b.y + WALL - r.b.foot) / 2;
        // Turned with the building (the auction house), round its pivot.
        const [x, z] = turned(r.b, (e.x0 + e.x1) / 2, (e.z0 + e.z1) / 2);
        return (
          <CuboidCollider
            key={`h${r.col},${r.row}`}
            args={[r.w / 2, half, r.h / 2]}
            position={[x, r.b.foot + half, z]}
            rotation={[0, r.b.turn, 0]}
          />
        );
      })}
      {towers.map(({ b, at }) => {
        // As high as a house's walls from the lowest ground under it:
        // nobody jumps any higher.
        const half = (b.y + WALL - b.foot) / 2;
        return (
          <CylinderCollider
            key={`t${b.anchor.join(",")}`}
            args={[half, TOWER_PLINTH * at.scale]}
            position={[at.x, b.foot + half, at.z]}
          />
        );
      })}
    </>
  );
}
