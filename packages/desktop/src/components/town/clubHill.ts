import { buildingsOf, type TownMap, turned } from "./map";

// The club's hill. It isn't a mesh of its own: the ground itself is raised
// into it (see Ground), so grass, colour, light and shade run on over it
// as one surface, with no seam where hill meets field. Visual only: you
// walk on the flat ground (the building's cells are solid).

/** The hill's height at its crown, how high it stands at the building's
 * edge (knee-high: it can't be walked into), how far past the cells it
 * eases out to the ground, and where its crown is (a share of the depth
 * back from the wall). */
export const CLUB_MOUND_HEIGHT = 3.9;
export const CLUB_EDGE_HEIGHT = 0.5;
export const CLUB_SKIRT = 2.6;
export const CLUB_CROWN_BACK = 0.28;
/** How much deeper the hill runs back than the building's cells: the
 * cells are solid to this depth too (see BuildingColliders). */
export const CLUB_EXTRA_DEPTH = 3.5;

export const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The hill's height at `u`, from 0 at the crown to 1 at the edge of the
 * cells, and on over its apron (`apron` long, in the same units) to level
 * ground. One smooth surface, no kink at the cells' edge: the dome comes
 * down to CLUB_EDGE_HEIGHT there at the very slope the apron leaves with,
 * and the apron (a Hermite curve) runs out flat.
 */
export function hillProfile(u: number, apron: number): number {
  const edge = CLUB_EDGE_HEIGHT;
  if (u > 1) {
    const t = (u - 1) / apron;
    return t >= 1 ? 0 : edge * (1 - 1.5 * t + 0.5 * t ** 3);
  }
  // h(u) = crown + b u² + c u⁴, with h(1) = edge, and the slope at 1 the
  // apron's.
  const slope = (-1.5 * edge) / apron;
  const drop = edge - CLUB_MOUND_HEIGHT;
  const c = (slope - 2 * drop) / 2;
  const b = drop - c;
  return CLUB_MOUND_HEIGHT + b * u * u + c * u ** 4;
}

/**
 * The club's hill, in the door's own frame: `lat` along the wall, `dep`
 * back from it. Its height there (0 in front of the wall, and wherever
 * the ground is wet: the hill stops short of any pond so grass never hangs
 * over the water). `wet` is how wet the ground is at that spot, 0 to 1.
 */
export function clubHillHeight(
  len: number,
  depth: number,
  lat: number,
  dep: number,
  wet = 0,
): number {
  // The hill runs on past the building's back wall.
  depth += CLUB_EXTRA_DEPTH;
  const half = len / 2;
  const crown = depth * CLUB_CROWN_BACK;
  const back = depth - crown;
  const apron = CLUB_SKIRT / ((half + back) / 2);
  // 1 at the cells' edge, 0 at the crown.
  const nl = Math.abs(lat) / half;
  const nd = (dep - crown) / back;
  // Fuller across than along: a loaf, so there's wall either side of the
  // door to put windows in.
  const u = (nl ** 6 + Math.abs(nd) ** 2.6) ** (1 / 2.6);
  // In front of the wall the ground is bare: the hill stops at its plane.
  if (dep < 0) return 0;
  // And gone before the bank starts.
  return hillProfile(u, apron) * (1 - smoothstep(0, 0.1, wet));
}

type ClubHill = {
  len: number;
  depth: number;
  /** The door, in the building's own (unturned) frame, and its frame. */
  dx: number;
  dz: number;
  ox: number;
  oz: number;
  turn: number;
  pivot: [number, number];
  /** A circle round the whole hill, and its apron. */
  reach: number;
};

const cache = new WeakMap<TownMap, ClubHill[]>();

function hillsOf(map: TownMap): ClubHill[] {
  let hills = cache.get(map);
  if (hills) return hills;
  hills = [];
  for (const b of buildingsOf(map)) {
    if (b.kind !== "club" || !b.door) continue;
    const r = b.rects[b.door.rect];
    const side = b.door.side;
    const [cx, cz] = [r.x0 + r.w / 2, r.z0 + r.h / 2];
    const [dx, dz, yaw] = {
      n: [cx, r.z0, Math.PI],
      s: [cx, r.z0 + r.h, 0],
      w: [r.x0, cz, -Math.PI / 2],
      e: [r.x0 + r.w, cz, Math.PI / 2],
    }[side];
    const [len, depth] = side === "n" || side === "s" ? [r.w, r.h] : [r.h, r.w];
    hills.push({
      len,
      depth,
      dx,
      dz,
      ox: Math.sin(yaw),
      oz: Math.cos(yaw),
      turn: b.turn,
      pivot: b.pivot,
      reach:
        Math.hypot(len, depth + CLUB_EXTRA_DEPTH) / 2 +
        CLUB_SKIRT +
        CLUB_EXTRA_DEPTH +
        2,
    });
  }
  cache.set(map, hills);
  return hills;
}

/** How high the club's hill raises the ground at a world point, given how
 * wet the ground is there (0 where there's no club near). */
export function moundAt(map: TownMap, x: number, z: number, wet = 0): number {
  let h = 0;
  for (const c of hillsOf(map)) {
    if (Math.hypot(x - c.pivot[0], z - c.pivot[1]) > c.reach) continue;
    const [px, pz] = turned({ turn: -c.turn, pivot: c.pivot }, x, z);
    const [rx, rz] = [px - c.dx, pz - c.dz];
    // Along the wall (as the door's `place` has it), and back from it.
    const lat = rx * c.oz - rz * c.ox;
    const dep = -(rx * c.ox + rz * c.oz);
    h = Math.max(h, clubHillHeight(c.len, c.depth, lat, dep, wet));
  }
  return h;
}

/** Whether a cell is near enough a club's hill to need a finer mesh. */
export function moundNear(map: TownMap, col: number, row: number): boolean {
  const half = map.size / 2;
  const [x, z] = [col - half + 0.5, row - half + 0.5];
  return hillsOf(map).some(
    (c) => Math.hypot(x - c.pivot[0], z - c.pivot[1]) <= c.reach + 1,
  );
}
