import { mulberry32 } from "@herzies/shared";
import {
  bridgesOf,
  buildingsOf,
  cellAt,
  cellCenter,
  isPaved,
  isSunk,
  type LaidPaving,
  laidPavings,
  type TownMap,
  terrainAt,
} from "./map";
import {
  type HallCobbles,
  hallApron,
  hallRoads,
  hallYard,
} from "./townHallPlan";

// What the ground is made of at a point: the painted terrain blended at
// its edges, and over that the cobblestone that's laid with a ruled edge:
// a laid paving (see map's Paving), a Town Hall's apron and its roads.

/** How far round a point the ground blends what's there: the half-width
 * of the square the terrain is averaged over. Under a cell, so a 1-wide
 * stream still reads as water down its middle. */
export const BLEND_RADIUS = 0.6;

/** How wide a ruled edge is, either side of the line: no finer than the
 * ground's mesh, which draws it. */
const RULE = 0.25;

/** How much of the square `h` round a point (as the paving's turned) is
 * laid paving `i`: 1 inside, 0 outside, half on a straight edge. */
function pavingCover(
  size: number,
  of: Int16Array,
  i: number,
  p: LaidPaving,
  x: number,
  z: number,
  h: number,
): number {
  const dx = x - p.pivot[0];
  const dz = z - p.pivot[1];
  const far = p.reach + h * Math.SQRT2;
  if (dx * dx + dz * dz > far * far) return 0;
  // Back to where it was painted (`turned`, undone), in cells.
  const u = p.pivot[0] + dx * p.cos - dz * p.sin + size / 2;
  const v = p.pivot[1] + dx * p.sin + dz * p.cos + size / 2;
  const c1 = Math.floor(u + h);
  const r1 = Math.floor(v + h);
  let area = 0;
  for (let r = Math.floor(v - h); r <= r1; r++) {
    if (r < 0 || r >= size) continue;
    const dv = Math.min(v + h, r + 1) - Math.max(v - h, r);
    for (let c = Math.floor(u - h); c <= c1; c++) {
      if (c < 0 || c >= size || of[r * size + c] !== i) continue;
      area += dv * (Math.min(u + h, c + 1) - Math.max(u - h, c));
    }
  }
  return area / (4 * h * h);
}

const apronCache = new WeakMap<TownMap, HallCobbles[]>();

/** What every Town Hall on the map lays: its apron, its warehouse's yard,
 * and its roads out to the bridges. Cached per map. */
function aprons(map: TownMap): HallCobbles[] {
  let out = apronCache.get(map);
  if (!out) {
    out = buildingsOf(map)
      .filter((b) => b.kind === "hall")
      .flatMap((b) => [
        hallApron(b),
        hallYard(b),
        ...hallRoads(b, bridgesOf(map)),
      ]);
    apronCache.set(map, out);
  }
  return out;
}

/** How much of the square `h` round a point (as the rect's turned) is on
 * one of those rects of cobblestone: as pavingCover. */
function apronCover(a: HallCobbles, x: number, z: number, h: number): number {
  const dx = x - a.x;
  const dz = z - a.z;
  const u = dx * a.cos - dz * a.sin;
  const v = dx * a.sin + dz * a.cos;
  const du = Math.min(u + h, a.rect.x1) - Math.max(u - h, a.rect.x0);
  if (du <= 0) return 0;
  const dv = Math.min(v + h, a.rect.z1) - Math.max(v - h, a.rect.z0);
  return dv <= 0 ? 0 : (du * dv) / (4 * h * h);
}

/** The kinds of ground there are to blend. */
const GRASS = 0;
const GRAVEL = 1;
const COBBLE = 2;
const WET = 3;

const kindCache = new WeakMap<TownMap, Uint8Array>();

/** What each cell of a map blends as, a row at a time: a laid paving's
 * cells are what's under it (the paving's laid over the blend, where it
 * lies). Once a map: every point of the ground's mesh asks for dozens. */
function kindsOf(map: TownMap): Uint8Array {
  let out = kindCache.get(map);
  if (!out) {
    const { laid, of } = laidPavings(map);
    out = new Uint8Array(map.size * map.size);
    for (let i = 0; i < out.length; i++) {
      let t = terrainAt(map, i % map.size, Math.floor(i / map.size));
      if (t === "c" && laid.length > 0 && of[i] >= 0) t = laid[of[i]].under;
      if (isSunk(t)) out[i] = WET;
      else if (isPaved(t)) out[i] = t === "g" ? GRAVEL : COBBLE;
    }
    kindCache.set(map, out);
  }
  return out;
}

/** The kind of ground at a cell; past the grid's edge, grass. */
function kindAt(
  kinds: Uint8Array,
  size: number,
  col: number,
  row: number,
): number {
  return col < 0 || row < 0 || col >= size || row >= size
    ? GRASS
    : kinds[row * size + col];
}

/** What the ground at a point is, blended: how much of the square round it
 * is grass, gravel, cobblestone and water (bridges count as water —
 * they're over it); these sum to 1. Edges between them blur into slopes
 * and soft borders, and a corner's blend curves round it rather than
 * squaring off — but for what's laid, ruled straight. `turn`: how the
 * cobbles there are turned (a yaw): as what's laid there is. */
export type GroundBlend = Shares & { turn: number };
type Shares = { grass: number; gravel: number; cobble: number; wet: number };

export function groundBlend(map: TownMap, x: number, z: number): GroundBlend {
  const paved = laidPavings(map);
  // The spot nudged by noise, so edges wander: the same noise for both
  // blurs, only scaled differently.
  const coarseX = wobble(x * 0.22, z * 0.22, 1);
  const fineX = wobble(x * 0.9, z * 0.9, 2);
  const coarseZ = wobble(x * 0.22, z * 0.22, 3);
  const fineZ = wobble(x * 0.9, z * 0.9, 4);
  // The dry ground keeps a tight look (a 1-wide path must survive); the
  // water's edge is taken from a much wider blur, so a painted staircase
  // of cells becomes one long, gently wandering curve.
  const tight = kernel(
    map,
    x + 0.15 * coarseX + 0.05 * fineX,
    z + 0.15 * coarseZ + 0.05 * fineZ,
    1.2,
  );
  const wide = kernel(
    map,
    x + 0.3 * coarseX + 0.08 * fineX,
    z + 0.3 * coarseZ + 0.08 * fineZ,
    WIDE_REACH,
  );
  // Steepen the wide field back to the usual bank width, around its 0.5
  // contour (where the painted shore is).
  const wet = Math.min(1, Math.max(0, 0.5 + (wide.wet - 0.5) * WIDE_GAIN));
  const dry = tight.grass + tight.gravel + tight.cobble;
  const k = dry > 0 ? (1 - wet) / dry : 0;
  const out = {
    grass: tight.grass * k,
    gravel: tight.gravel * k,
    cobble: tight.cobble * k,
    wet,
    turn: 0,
  };
  // The cobblestone laid over it, whatever's most of the square there (a
  // laid paving, a Town Hall's apron or road): at the point itself, not
  // nudged, so its edges are straight. Over anything dry.
  let cover = 0;
  for (let i = 0; i < paved.laid.length; i++) {
    const c = pavingCover(map.size, paved.of, i, paved.laid[i], x, z, RULE);
    if (c <= cover) continue;
    cover = c;
    out.turn = paved.laid[i].turn;
  }
  for (const a of aprons(map)) {
    const c = apronCover(a, x, z, RULE);
    if (c <= cover) continue;
    cover = c;
    out.turn = a.turn;
  }
  if (cover > 0) {
    out.grass *= 1 - cover;
    out.gravel *= 1 - cover;
    out.cobble += (1 - wet - out.cobble) * cover;
  }
  return out;
}

/** How far the water's edge blurs (a 1-wide stream still peaks past 0.5),
 * and how much that is steepened to keep the bank's width. */
export const WIDE_REACH = 2;
const WIDE_GAIN = 1.65;

/** The terrain round a point averaged by a round, smooth kernel over the
 * cell centres. */
function kernel(map: TownMap, wx: number, wz: number, reach: number): Shares {
  const kinds = kindsOf(map);
  const out = { grass: 0, gravel: 0, cobble: 0, wet: 0 };
  const half = map.size / 2;
  const [c0, r0] = cellAt(map, wx - reach, wz - reach);
  const [c1, r1] = cellAt(map, wx + reach, wz + reach);
  let total = 0;
  for (let row = r0; row <= r1; row++) {
    const dz = row - half + 0.5 - wz;
    for (let col = c0; col <= c1; col++) {
      const dx = col - half + 0.5 - wx;
      const u = (dx * dx + dz * dz) / (reach * reach);
      if (u >= 1) continue;
      const w = (1 - u) * (1 - u);
      const kind = kindAt(kinds, map.size, col, row);
      if (kind === GRASS) out.grass += w;
      else if (kind === GRAVEL) out.gravel += w;
      else if (kind === COBBLE) out.cobble += w;
      else out.wet += w;
      total += w;
    }
  }
  if (total > 0) {
    out.grass /= total;
    out.gravel /= total;
    out.cobble /= total;
    out.wet /= total;
  }
  return out;
}

/** Smooth value noise in -1..1, for nudging edges. */
function wobble(x: number, z: number, seed: number): number {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const fx = x - i;
  const fz = z - j;
  const h = (a: number, b: number) =>
    mulberry32(a * 73856093 + b * 19349663 + seed * 83492791)() * 2 - 1;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  return (
    (h(i, j) * (1 - ux) + h(i + 1, j) * ux) * (1 - uz) +
    (h(i, j + 1) * (1 - ux) + h(i + 1, j + 1) * ux) * uz
  );
}

/** Whether a cell's ground is the same all over: it and every cell round
 * it (within the blend) are one kind, and no ruled edge comes near it, so
 * it needs no finer mesh. */
export function blendsFlat(map: TownMap, col: number, row: number): boolean {
  const kinds = kindsOf(map);
  const kind = kindAt(kinds, map.size, col, row);
  // The wide blur reaches two cells out.
  for (let r = row - 2; r <= row + 2; r++) {
    for (let c = col - 2; c <= col + 2; c++) {
      if (kindAt(kinds, map.size, c, r) !== kind) return false;
    }
  }
  // All of it under what's laid, or none: far enough round its middle to
  // take in its corners and the edge's rule past them.
  const paved = laidPavings(map);
  const [x, z] = cellCenter(map, col, row);
  const whole = (c: number) => c < 1e-6 || c > 1 - 1e-6;
  for (let i = 0; i < paved.laid.length; i++) {
    if (!whole(pavingCover(map.size, paved.of, i, paved.laid[i], x, z, 1.1)))
      return false;
  }
  for (const a of aprons(map)) {
    if (!whole(apronCover(a, x, z, 1.1))) return false;
  }
  return true;
}
