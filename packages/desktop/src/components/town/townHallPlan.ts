import {
  BRIDGE_CLEARANCE,
  BRIDGE_PARAPET,
  type Bridge,
  type Building,
  turned,
} from "./map";

/**
 * The Town Hall: a rådhus in dark red brick dressed with sandstone. A long
 * two-storey range between two cross-wings, each ending in a crow-stepped
 * gable; steep roofs of dark tile; across the front, between the wings, an
 * arcade of round arches up a short flight of steps, carrying a balcony;
 * and a square clock tower rising out of the middle, with a belfry, a spire
 * and a flag. By far the biggest building in Town, its tower seen from all
 * over the island. Nobody goes in.
 *
 * Nothing of it is the market's: no pale ashlar, columns, pediment, dome or
 * gold. Beside each other, the two are a temple and a town hall.
 *
 * Against its right-hand end (as you face it) stands the bands' warehouse, a
 * low timber wing with a yard in front: wherever there's a Town Hall there's
 * one of those (see hallWarehouse, and BandWarehouse.tsx, which draws it).
 *
 * This file has the parts that are only numbers: its sizes, and where on a
 * painted patch its door, arcade, roofs, tower, clock faces and flag are.
 * The brick is in Buildings.tsx (hallGeometry), merged with every other
 * building's; the clock's hands and the flag, the only parts that move,
 * are in TownHall.tsx.
 *
 * Built for a patch 15 cells wide and 7 deep with a 3×1 wing in front of
 * either end: its front is the side the wings are on, and facing it the
 * right way is the editor's turn. Other patches work: the biggest
 * rectangle is the hall (its front the side `buildingsOf` gave the door),
 * anything else a wing, and the arcade and the tower shrink to fit a small
 * one.
 */

/** The plinth the Hall stands on: how high its floor is above the ground,
 * and how far the plinth stands out past the walls, all round. Every
 * height below is above that floor. */
export const HALL_PODIUM = 1;
export const HALL_PODIUM_OUT = 0.35;
/** The flight of steps up to it: how many, and each tread's depth. */
export const HALL_STEPS = 5;
export const HALL_TREAD = 0.36;
/** How far the flight runs out from the arcade's floor. */
const STEPS_RUN = (HALL_STEPS - 1) * HALL_TREAD;

/** The top of the walls, where the eaves' course runs and the roofs start,
 * and the floor between its two storeys: the balcony's. */
export const HALL_WALL = 7.6;
export const HALL_STOREY = 4;
/** How far the roofs reach past the walls, along their eaves. */
export const HALL_EAVE = 0.3;
/** The main roof's pitch (rise per unit run), and the most it rises: the
 * ridge of a hall 7 deep is about 11.5 above the ground. */
export const HALL_PITCH = 0.8;
export const HALL_ROOF_RISE = 3;
/** A cross-wing's roof runs front to back, through the hall, its ridge
 * this far over the hall's own (so the hall's roof dies into it), as long
 * as that makes it no steeper than this. */
export const HALL_WING_RIDGE_OVER = 0.2;
const WING_PITCH_MAX = 2.2;

/** The arcade: how far its front stands out from the wall (before the
 * steps start down), how thick its piers are, and how high its arches'
 * crowns reach, under the balcony. */
export const HALL_PORCH_DEPTH = 2.2;
export const HALL_PIER = 0.5;
export const HALL_ARCH_CROWN = 3.45;
/** The lanterns on the blocks of stone either side of the steps: how high
 * their glass is above the Hall's floor, and how bright they shine at
 * night (a lamp post's is 16: these are smaller, and much nearer the
 * ground and the arcade's piers). */
export const HALL_LANTERN_Y = 1;
export const HALL_LANTERN_INTENSITY = 6;
/** How far the cobblestone the Hall lays round its steps reaches past
 * them: out from their foot, and either side. */
export const HALL_APRON = 1.2;
/** The road it lays out to a bridge: how far from its apron a bridge's end
 * may be, how nearly the bridge has to run at the Hall's front (the cosine
 * of the most it may be off square), and how far the road goes on under
 * the bridge's end. */
const ROAD_REACH = 10;
const ROAD_SQUARE = 0.8;
const ROAD_UNDER = 0.5;
/** The middle pair of piers stand this far either side of the door: a
 * round door 1.25 in radius and its frame show whole between them. */
const INNER_PIER = 1.75;
/** The widest the arcade gets: half its width along the wall. */
const PORCH_HALF = 4.25;

/** The clock tower: half its width, and where its shaft ends under the
 * belfry. */
const TOWER_HALF = 1.5;
export const HALL_TOWER_SHAFT = 13.7;
/** The belfry over it (a little narrower), and its spire. */
export const HALL_BELFRY_FOOT = 13.95;
export const HALL_BELFRY_TOP = 15.45;
export const HALL_SPIRE_FOOT = 15.65;
export const HALL_SPIRE_TOP = 18.8;
/** The clock faces: one a side, this high, this big (the rim's radius on a
 * full-size tower). */
export const HALL_CLOCK_Y = 12.3;
const CLOCK_RADIUS = 1.1;
/** The flagpole on the spire's point: where the flag's top edge is, how
 * long the flag flies and how tall it is. */
export const HALL_FLAG_TOP = 20.4;
export const HALL_FLAG_LENGTH = 2;
export const HALL_FLAG_HEIGHT = 1.15;

/** A rect in the hall's own frame: `x` along the front wall (0 at the
 * door), `z` out of it (0 at the front wall, negative back into the hall). */
export type HallRect = { x0: number; x1: number; z0: number; z1: number };

export type HallPlan = {
  /** The hall's own frame, on the map: the door's spot on the front wall,
   * and which way it faces (forward is (sin, cos)). Before the building's
   * own turn (see `turned`). */
  x: number;
  z: number;
  yaw: number;
  /** The hall itself: how wide across the front, how deep. */
  w: number;
  d: number;
  /** The wings, in the hall's frame. */
  wings: HallRect[];
  /** The arcade: half its width along the wall, and where its piers stand
   * (their middles, offsets from the door), an arch between each two. None
   * on a front too narrow for one arch round the door: just the door, up
   * its steps. */
  porch: number;
  piers: number[];
  /** The clock tower, over the middle of the hall: half its width. */
  tower: number;
  /** How much smaller than full size the tower is (1: full size): its
   * clock faces shrink with it. */
  scale: number;
};

const SIDE_YAW = { n: Math.PI, s: 0, w: -Math.PI / 2, e: Math.PI / 2 };

/** A Town Hall's plan, from the patch it was painted as. */
export function hallPlan(b: Building): HallPlan {
  const main = b.rects[0];
  // A hall walled in on every side still faces somewhere: south.
  const side = b.door?.side ?? "s";
  const yaw = SIDE_YAW[side];
  const cx = main.x0 + main.w / 2;
  const cz = main.z0 + main.h / 2;
  const alongX = side === "n" || side === "s";
  const [x, z] = {
    n: [cx, main.z0],
    s: [cx, main.z0 + main.h],
    w: [main.x0, cz],
    e: [main.x0 + main.w, cz],
  }[side];
  const w = alongX ? main.w : main.h;
  const d = alongX ? main.h : main.w;
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  /** A point of the map, in the hall's frame. */
  const local = (wx: number, wz: number): [number, number] => {
    const [dx, dz] = [wx - x, wz - z];
    return [dx * c - dz * s, dx * s + dz * c];
  };
  const wings = b.rects.slice(1).map((r): HallRect => {
    const [ax, az] = local(r.x0, r.z0);
    const [bx, bz] = local(r.x0 + r.w, r.z0 + r.h);
    return {
      x0: Math.min(ax, bx),
      x1: Math.max(ax, bx),
      z0: Math.min(az, bz),
      z1: Math.max(az, bz),
    };
  });
  // The arcade fills the front wall between the wings that stand out in
  // front of it, its ends against them (or the whole of a short wall, less
  // a strip at each end).
  let room = w / 2 - 0.55;
  for (const wing of wings) {
    if (wing.z1 <= 0.01) continue;
    if (wing.x1 <= 0.01) room = Math.min(room, -wing.x1 - 0.25);
    else if (wing.x0 >= -0.01) room = Math.min(room, wing.x0 - 0.25);
    else room = 0;
  }
  const porch = Math.max(1.2, Math.min(PORCH_HALF, room));
  // Three arches where there's room: a wide one round the door, and one
  // either side of it, the end piers at the arcade's corners. One on a
  // narrower front; none on one narrower still.
  const outer = porch + 0.25 - HALL_PIER / 2;
  const piers =
    outer - INNER_PIER >= 1.4
      ? [-outer, -INNER_PIER, INNER_PIER, outer]
      : outer >= INNER_PIER
        ? [-INNER_PIER, INNER_PIER]
        : [];
  const tower = Math.min(TOWER_HALF, (Math.min(w, d) / 2) * 0.62);
  return {
    x,
    z,
    yaw,
    w,
    d,
    wings,
    porch,
    piers,
    tower,
    scale: tower / TOWER_HALF,
  };
}

/** A point of the hall's frame (see HallRect), on the map: turned as the
 * building is. */
export function hallPoint(
  b: Building,
  plan: HallPlan,
  lx: number,
  lz: number,
): [number, number] {
  const [c, s] = [Math.cos(plan.yaw), Math.sin(plan.yaw)];
  return turned(b, plan.x + lx * c + lz * s, plan.z - lx * s + lz * c);
}

/** The main roof's rise for a hall `d` deep. */
export function hallRoofRise(d: number): number {
  return Math.min(HALL_ROOF_RISE, (d / 2 + HALL_EAVE) * HALL_PITCH);
}

/** One of the Hall's roofs: gabled, over `rect` (its walls' extent, in the
 * hall's frame), the ridge along x or along z, `rise` above the top of the
 * walls, with a crow-stepped gable at its low end and at its high end
 * (along the ridge) where `gables` says so. */
export type HallRoof = {
  rect: HallRect;
  alongX: boolean;
  rise: number;
  gables: [low: boolean, high: boolean];
};

/**
 * The Hall's roofs. The hall's own runs along its longer side. A wing in
 * front of the hall or behind it is a cross-wing: its roof runs front to
 * back right through the hall, a stepped gable at either end, its ridge a
 * little over the hall's, and where it stands at an end of the hall, the
 * hall's roof stops under its ridge and has no gable of its own there. Any
 * other wing has a small roof to itself. The hall's is first.
 */
export function hallRoofs(plan: HallPlan): HallRoof[] {
  const { w, d } = plan;
  const alongX = w >= d;
  const rise = hallRoofRise(Math.min(w, d));
  const main: HallRoof = {
    rect: { x0: -w / 2, x1: w / 2, z0: -d, z1: 0 },
    alongX,
    rise,
    gables: [true, true],
  };
  const roofs = [main];
  for (const wing of plan.wings) {
    const [ww, wd] = [wing.x1 - wing.x0, wing.z1 - wing.z0];
    const cross =
      alongX &&
      wing.x0 > -w / 2 - 0.01 &&
      wing.x1 < w / 2 + 0.01 &&
      (wing.z0 > -0.01 || wing.z1 < -d + 0.01);
    if (!cross) {
      roofs.push({
        rect: wing,
        alongX: ww >= wd,
        rise: hallRoofRise(Math.min(ww, wd)),
        gables: [true, true],
      });
      continue;
    }
    const over = Math.min(
      rise + HALL_WING_RIDGE_OVER,
      (ww / 2 + HALL_EAVE) * WING_PITCH_MAX,
    );
    roofs.push({
      rect: {
        x0: wing.x0,
        x1: wing.x1,
        z0: Math.min(wing.z0, -d),
        z1: Math.max(wing.z1, 0),
      },
      alongX: false,
      rise: over,
      gables: [true, true],
    });
    if (over < rise) continue;
    const ridge = (wing.x0 + wing.x1) / 2;
    if (wing.x0 < -w / 2 + 0.01) {
      main.rect.x0 = Math.max(main.rect.x0, ridge);
      main.gables[0] = false;
    }
    if (wing.x1 > w / 2 - 0.01) {
      main.rect.x1 = Math.min(main.rect.x1, ridge);
      main.gables[1] = false;
    }
  }
  return roofs;
}

/** A clock face: its middle, on the tower's wall, which way it looks out
 * (forward is (sin, cos)) and its rim's radius. */
export type HallClock = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  radius: number;
};

/** The four clock faces of a Town Hall, one on each side of its tower. */
export function hallClocks(b: Building): HallClock[] {
  const plan = hallPlan(b);
  const t = plan.tower;
  return [0, 1, 2, 3].map((k) => {
    // Out of the tower's front, its right, its back, its left.
    const a = (k * Math.PI) / 2;
    const [x, z] = hallPoint(
      b,
      plan,
      Math.sin(a) * t,
      -plan.d / 2 + Math.cos(a) * t,
    );
    return {
      x,
      y: b.y + HALL_PODIUM + HALL_CLOCK_Y,
      z,
      yaw: plan.yaw + a + b.turn,
      radius: CLOCK_RADIUS * plan.scale,
    };
  });
}

/** Where a Town Hall's flag is tied on: the top of its pole. */
export function hallFlag(b: Building): [x: number, y: number, z: number] {
  const plan = hallPlan(b);
  const [x, z] = hallPoint(b, plan, 0, -plan.d / 2);
  return [x, b.y + HALL_PODIUM + HALL_FLAG_TOP, z];
}

/** The arcade's floor and its steps, as a box you can't walk through: its
 * middle, half its width along the wall and half its depth out from it (to
 * the foot of the steps), and which way it's turned. */
export function hallPorch(b: Building): {
  x: number;
  z: number;
  halfWidth: number;
  halfDepth: number;
  yaw: number;
} {
  const plan = hallPlan(b);
  const depth = HALL_PORCH_DEPTH + STEPS_RUN;
  const [x, z] = hallPoint(b, plan, 0, depth / 2);
  return {
    x,
    z,
    halfWidth: plan.porch + 0.25,
    halfDepth: depth / 2,
    yaw: plan.yaw + b.turn,
  };
}

/** Where the two lanterns by the steps stand, in the hall's frame: on the
 * blocks either side of the flight, half way down it. */
export function hallLanternSpots(plan: HallPlan): [x: number, z: number][] {
  const x = plan.porch - 0.025;
  const z = HALL_PORCH_DEPTH + STEPS_RUN / 2;
  return [
    [-x, z],
    [x, z],
  ];
}

/** A Town Hall's lanterns on the map: the middle of each one's glass,
 * where its light comes from. */
export function hallLanterns(b: Building): [x: number, y: number, z: number][] {
  const plan = hallPlan(b);
  return hallLanternSpots(plan).map(([lx, lz]) => {
    const [x, z] = hallPoint(b, plan, lx, lz);
    return [x, b.y + HALL_PODIUM + HALL_LANTERN_Y, z];
  });
}

/** Cobblestone a Town Hall lays, its edges ruled straight: a rect in a
 * frame of its own, with where on the map the frame's origin is and how
 * it's turned (its yaw's cosine and sine: the rect's z runs out along
 * (sin, cos)). `turn`: how its stones are turned (a yaw): as the Hall is,
 * so they run on from one rect to the next. */
export type HallCobbles = {
  x: number;
  z: number;
  cos: number;
  sin: number;
  rect: HallRect;
  turn: number;
};

/** The apron a Town Hall lays round its steps, in the hall's frame (its
 * origin the door's spot on the front wall): from the front wall out past
 * the foot of the steps, and as far either side of them. */
export function hallApron(b: Building): HallCobbles {
  const plan = hallPlan(b);
  const [x, z] = hallPoint(b, plan, 0, 0);
  const yaw = plan.yaw + b.turn;
  const side = plan.porch + 0.25 + HALL_APRON;
  return {
    x,
    z,
    cos: Math.cos(yaw),
    sin: Math.sin(yaw),
    rect: {
      x0: -side,
      x1: side,
      z0: 0,
      z1: HALL_PORCH_DEPTH + STEPS_RUN + HALL_APRON,
    },
    turn: yaw,
  };
}

/** The bands' warehouse, against the Hall's right-hand end: how wide its
 * front is, how deep it goes back, and how far its front is behind the
 * Hall's own front wall (the Hall's cross-wing stands a cell in front of
 * that, so the two never read as one front). */
export const WAREHOUSE_WIDTH = 6;
export const WAREHOUSE_DEPTH = 5.5;
const WAREHOUSE_SET_BACK = 0.25;
/** Its open doorway, in the middle of its front: half its width, and how
 * far in from it the counter is, where you stop. */
export const WAREHOUSE_DOOR = 1.41;
export const WAREHOUSE_COUNTER = 1.95;
/** The lantern on its front: the middle of its glass, right of the doorway's
 * middle, up from the ground and out from the front wall. */
export const WAREHOUSE_LANTERN = { x: -1.95, y: 2.98, out: 0.72 };
/** Its yard: how far past its outer end wall the cobblestone goes, and how
 * far under the Hall's own apron, so no line of grass is left between the
 * two. */
const YARD_PAST = 0.6;
const YARD_LAP = 0.6;
/** How near the warehouse's walls the Hall can't have a ground window: half
 * a window and its sill. */
const WINDOW_CLEAR = 0.6;

/** The ground the warehouse's walls take up, in the hall's frame. */
export function warehouseRect(plan: HallPlan): HallRect {
  return {
    x0: plan.w / 2,
    x1: plan.w / 2 + WAREHOUSE_WIDTH,
    z0: -WAREHOUSE_SET_BACK - WAREHOUSE_DEPTH,
    z1: -WAREHOUSE_SET_BACK,
  };
}

/** Whether a spot on the Hall's walls (on the map, before the building's
 * own turn) is one the warehouse is built against: no window there. */
export function behindWarehouse(plan: HallPlan, x: number, z: number): boolean {
  const [c, s] = [Math.cos(plan.yaw), Math.sin(plan.yaw)];
  const [dx, dz] = [x - plan.x, z - plan.z];
  const [lx, lz] = [dx * c - dz * s, dx * s + dz * c];
  const r = warehouseRect(plan);
  return (
    Math.abs(lx - r.x0) < 0.01 &&
    lz > r.z0 - WINDOW_CLEAR &&
    lz < r.z1 + WINDOW_CLEAR
  );
}

/** A Town Hall's warehouse on the map: the middle of its doorway, the
 * ground there, and which way it faces (forward is (sin, cos)). */
export function hallWarehouse(b: Building): {
  x: number;
  y: number;
  z: number;
  yaw: number;
} {
  const plan = hallPlan(b);
  const r = warehouseRect(plan);
  const [x, z] = hallPoint(b, plan, (r.x0 + r.x1) / 2, r.z1);
  return { x, y: b.y, z, yaw: plan.yaw + b.turn };
}

/** The lantern on a warehouse's front, on the map: the middle of its glass,
 * where its light comes from. */
export function warehouseLantern(
  b: Building,
): [x: number, y: number, z: number] {
  const { x, y, z, yaw } = hallWarehouse(b);
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const at = WAREHOUSE_LANTERN;
  return [x + at.x * c + at.out * s, y + at.y, z - at.x * s + at.out * c];
}

/** The yard in front of the warehouse, in the hall's frame: cobblestone from
 * the Hall's apron along to its doors, their front edges in one line, and
 * on in under its floor. */
export function hallYard(b: Building): HallCobbles {
  const apron = hallApron(b);
  const r = warehouseRect(hallPlan(b));
  return {
    ...apron,
    rect: {
      x0: apron.rect.x1 - YARD_LAP,
      x1: r.x1 + YARD_PAST,
      z0: r.z0,
      z1: apron.rect.z1,
    },
  };
}

/** The roads a Town Hall lays: from its apron out to the end of every
 * bridge that lands in front of it and runs at it, each along its bridge's
 * own line and as wide as the bridge (a brick one's parapets and all). A
 * rect in a frame at the bridge's end, running in toward the Hall. */
export function hallRoads(b: Building, bridges: Bridge[]): HallCobbles[] {
  const apron = hallApron(b);
  const roads: HallCobbles[] = [];
  for (const bridge of bridges) {
    // Which way the bridge runs, as it lies, and its end nearer the Hall:
    // (ux, uz) on from that end, off the bridge.
    const [ax, az] = turned(
      { turn: bridge.turn, pivot: [0, 0] },
      bridge.along === "x" ? 1 : 0,
      bridge.along === "x" ? 0 : 1,
    );
    const [px, pz] = bridge.pivot;
    const toHall = (apron.x - px) * ax + (apron.z - pz) * az > 0 ? 1 : -1;
    const [ux, uz] = [toHall * ax, toHall * az];
    const [ex, ez] = [
      px + (ux * bridge.length) / 2,
      pz + (uz * bridge.length) / 2,
    ];
    // How far out past the apron the end is, and how squarely the bridge
    // runs at the Hall's front.
    const gap =
      (ex - apron.x) * apron.sin + (ez - apron.z) * apron.cos - apron.rect.z1;
    const square = -(ux * apron.sin + uz * apron.cos);
    if (square < ROAD_SQUARE || gap <= 0 || gap > ROAD_REACH) continue;
    const length = gap / square;
    const wide =
      bridge.width / 2 +
      BRIDGE_CLEARANCE +
      (bridge.kind === "brick" ? BRIDGE_PARAPET : 0);
    // Where it meets the apron's edge: all of its width, within the apron.
    const meets =
      (ex + ux * length - apron.x) * apron.cos -
      (ez + uz * length - apron.z) * apron.sin;
    if (Math.abs(meets) > apron.rect.x1 - wide) continue;
    roads.push({
      x: ex,
      z: ez,
      cos: uz,
      sin: ux,
      // On into the apron by as much, so no corner of it is left short.
      rect: { x0: -wide, x1: wide, z0: -ROAD_UNDER, z1: length + wide },
      turn: apron.turn,
    });
  }
  return roads;
}
