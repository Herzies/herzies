import { type Headland, headlandOut, mulberry32 } from "@herzies/shared";

export type { Headland };

/**
 * An island as a map: two layers of characters on a square grid of 1-unit
 * cells centred on the island's middle — what the ground is, and what
 * stands on it — plus where the visitors stand and where you start.
 * Written by the map editor (`pnpm map-editor`) to maps/<id>.json, one row
 * per line, so a map reads (and diffs) as a picture.
 *
 * Every island is round and fills its grid: its radius is half the grid's
 * size. Cell (col, row) covers x in [col - size/2, col - size/2 + 1], z
 * likewise with the row: row 0 is the north edge (-z), col 0 the west (-x).
 * A headland is land past the round edge, out toward a corner of the grid,
 * where there's room for it.
 */

/** How far short of an island's edge you can walk: you can look over the
 * edge but not fall off it. */
export const EDGE_MARGIN = 3;
/** The home island's grid: cells per side. */
export const MAP_SIZE = 86;
/** Smallest and largest islands the editor makes. */
export const MIN_MAP_SIZE = 24;
export const MAX_MAP_SIZE = 180;

/** Anything with a grid: a map, or just its size (and its headlands, if
 * it's to be more than round). */
export type Grid = { size: number; headlands?: readonly Headland[] };

/** How far an island's round edge is from its middle. */
export function islandRadius(g: Grid): number {
  return g.size / 2;
}

/** How far past its round edge an island reaches toward (x, z): 0, but on
 * a headland. */
export function headlandAt(g: Grid, x: number, z: number): number {
  return headlandOut(g.headlands, x, z);
}

/** How far an island reaches from its middle toward (x, z): its edge. */
export function rimAt(g: Grid, x: number, z: number): number {
  return islandRadius(g) + headlandAt(g, x, z);
}

/** The furthest an island reaches from its middle, any way. */
export function islandReach(g: Grid): number {
  return (
    islandRadius(g) + Math.max(0, ...(g.headlands ?? []).map((h) => h.out))
  );
}

/** How far in from the island's edge a point is: less than 0 off it. */
export function inFromRim(g: Grid, x: number, z: number): number {
  return rimAt(g, x, z) - Math.hypot(x, z);
}

/** A point brought in to at least `inset` from the island's edge. */
export function ontoLand(g: Grid, x: number, z: number, inset = 0): Point {
  const r = Math.hypot(x, z);
  const edge = rimAt(g, x, z) - inset;
  return r > edge ? [(x / r) * edge, (z / r) * edge] : [x, z];
}

/** What's wrong with a headland on an island `size` across, if anything.
 * The grid is a square round the round island, so there's room past the
 * round edge only toward its corners. */
export function headlandFault(size: number, h: unknown): string | null {
  if (!h || typeof h !== "object") return "expected { at, width, out }";
  const { at, width, out } = h as Headland;
  if (![at, width, out].every((n) => Number.isFinite(n))) {
    return "expected { at, width, out }";
  }
  if (at < 0 || at >= 360) return "at: expected degrees, 0 up to 360";
  if (!(width > 0 && width <= 180)) return "width: expected degrees, to 180";
  if (!(out > 0)) return "out: expected more than 0";
  const r = size / 2;
  for (let d = -width / 2; d <= width / 2; d += 0.5) {
    const a = ((at + d) * Math.PI) / 180;
    const [x, z] = [Math.sin(a), -Math.cos(a)];
    const edge = r + headlandOut([{ at, width, out }], x, z);
    if (edge * Math.max(Math.abs(x), Math.abs(z)) > r + 1e-6) {
      return "reaches past the grid: there's room only toward its corners";
    }
  }
  return null;
}

/** A steady 0–1 from two numbers, the same every run: the shader-style
 * `sin` hash the Town scatters its little differences with (which lamp
 * flickers when, which nights have northern lights, which slots rain). */
export function hash01(a: number, b: number): number {
  return Math.abs(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) % 1;
}

/** How far you can walk from an island's middle — and as much further on
 * a headland as it reaches (see headlandAt). */
export function worldRadius(g: Grid): number {
  return islandRadius(g) - EDGE_MARGIN;
}

/** Whether a herzie may stand at a point, as far as the island's edge goes:
 * back from it. (What stands there, and the water, are the physics' to
 * say.) */
export function walkableAt(g: Grid, x: number, z: number): boolean {
  return inFromRim(g, x, z) >= EDGE_MARGIN - 1e-3;
}

/** The home island's walkable radius (the town server checks moves
 * against it). */
export const WORLD_RADIUS = worldRadius({ size: MAP_SIZE });
export const ISLAND_RADIUS = islandRadius({ size: MAP_SIZE });

export const TERRAIN = {
  ".": { name: "Grass", color: "#2f5233" },
  g: { name: "Gravel", color: "#6b6155" },
  c: { name: "Cobblestone", color: "#8f887c" },
  "~": { name: "Water", color: "#2e6a9a" },
} as const;
export type TerrainChar = keyof typeof TERRAIN;
/** Off the island (fixed by its shape, not painted). */
export const OFF = " ";

export const OBJECTS = {
  ".": { name: "Nothing", color: "transparent" },
  T: { name: "Tree", color: "#4f9a5e" },
  R: { name: "Rock", color: "#a8a2a8" },
  S: { name: "Stump", color: "#b07a4a" },
  v: { name: "Tall grass", color: "#7fb069" },
  "*": { name: "Flowers", color: "#f2d03b" },
  m: { name: "Mushrooms", color: "#d0473a" },
  B: { name: "Bush", color: "#3f7f3a" },
  L: { name: "Lamp post", color: "#ffd98a" },
  b: { name: "Barrel", color: "#9a6a3a" },
  p: { name: "Pots", color: "#c0663a" },
  x: { name: "Crates", color: "#c79a5e" },
  s: { name: "Bags", color: "#d8c08a" },
  _: { name: "Bench", color: "#a8743f" },
  M: { name: "Stand", color: "#e8667f" },
  N: { name: "Bulletin board", color: "#f2e3b8" },
  H: { name: "Home", color: "#c9a27a" },
  $: { name: "Shop", color: "#6a9ae0" },
  C: { name: "Cave", color: "#8a8070" },
  A: { name: "Auction house", color: "#e9dfc9" },
  "@": { name: "Statue", color: "#d8d4cc" },
  D: { name: "Training dummy", color: "#d9b26a" },
  O: { name: "Portal", color: "#b07aff" },
  Q: { name: "Crystal", color: "#7fe8ff" },
  I: { name: "Tower", color: "#d7c7f0" },
  // Where the sky ship ties up: a pier out to the rim, the ship moored
  // alongside past it (see airship/berth.ts). Faces out of the island.
  X: { name: "Sky dock", color: "#c58a4a" },
  // The Wilds' meter for its next cache: listening fills it (see
  // wilds/HuntCrystal.tsx).
  G: { name: "Hunt crystal", color: "#ffc61a" },
  // A big decorated tree for the middle of town, up only at Christmas
  // (see ChristmasTree.tsx): out of season, its cell is empty ground.
  Y: { name: "Christmas tree", color: "#1f6b45" },
  // A hobbit hole in a hill (see clubHill.ts).
  K: { name: "Club", color: "#5fae4a" },
  // A footbridge: painted over water, as long as it should be.
  "#": { name: "Bridge", color: "#8a6a48" },
  // A humpbacked bridge of brick, painted the same way: wider than its
  // cells, and arching up over the water (see Bridges.tsx).
  "^": { name: "Brick bridge", color: "#96443a" },
  // The Town Hall (see Buildings' hallGeometry): the biggest building
  // there is, so paint it a big patch, a cell or more further forward at
  // either end for its wings.
  F: { name: "Town Hall", color: "#a04a3a" },
  // On the water, and nowhere else (see isWaterObject).
  l: { name: "Water lilies", color: "#5fae5a" },
  r: { name: "Reeds", color: "#a5a04a" },
  w: { name: "Rowboat", color: "#b0523c" },
  d: { name: "Ducks", color: "#f4efe2" },
  // The garden's. Hedges join up with the ones beside them.
  h: { name: "Hedge", color: "#3a7a3a" },
  y: { name: "Topiary", color: "#5c9a48" },
  P: { name: "Planter", color: "#e86fa8" },
  a: { name: "Flower arch", color: "#f2a6c4" },
  // The square's.
  f: { name: "Fountain", color: "#8fc4dc" },
  W: { name: "Well", color: "#9c9588" },
  t: { name: "Handcart", color: "#c98a4a" },
  u: { name: "Cafe table", color: "#e2604a" },
  n: { name: "Street piano", color: "#2f9a96" },
  i: { name: "Signpost", color: "#c79a5e" },
  // A market stand's bigger cousin: a witch's, all bottles (see
  // PotionStall.ts).
  V: { name: "Potion stall", color: "#b04fc0" },
  // The rocket the Lil Prince crashed and lives in, his volcano and his
  // chair round it (see PrinceHouse.ts).
  E: { name: "Prince's rocket", color: "#4353ad" },
} as const;
export type ObjectChar = keyof typeof OBJECTS;
export const CHRISTMAS_TREE = "Y";
export const HEDGE = "h";

/** What floats or grows on the water: it stands there and nowhere else,
 * clear of the bridges. */
const WATER_OBJECTS: ReadonlySet<string> = new Set(["l", "r", "w", "d"]);
export const isWaterObject = (ch: string): boolean => WATER_OBJECTS.has(ch);

/** Whether an object can stand on this terrain: a bridge on any, what
 * belongs on the water only there, and everything else only on land. */
export function standsOn(ch: string, terrain: string): boolean {
  if (ch === "." || isBridgeChar(ch)) return true;
  return isWaterObject(ch) === isSunk(terrain);
}

/** How far the things too big for their own cell reach from its middle:
 * nobody should be put down that close to one. */
const REACHES: Record<string, number> = {
  f: 1.25,
  W: 0.75,
  t: 1.05,
  u: 1.1,
  n: 1,
  a: 1.1,
  V: 2.05,
  E: 4.2,
};
const FURTHEST_REACH = Math.ceil(Math.max(...Object.values(REACHES)));

/** Whether a point is within `room` of one of the things that reach out of
 * their own cell (a fountain, a cart). */
export function besideBigThing(
  map: TownMap,
  x: number,
  z: number,
  room: number,
): boolean {
  const [col, row] = cellAt(map, x, z);
  const cells = FURTHEST_REACH + Math.ceil(room);
  for (let r = row - cells; r <= row + cells; r++) {
    for (let c = col - cells; c <= col + cells; c++) {
      const reach = REACHES[objectAt(map, c, r)];
      if (reach === undefined) continue;
      const [ox, oz] = cellCenter(map, c, r);
      if (Math.hypot(ox - x, oz - z) < reach + room) return true;
    }
  }
  return false;
}

export type Point = [x: number, z: number];

/** A map's name in files, URLs and the town server's rooms. */
export type MapId = string;
export const MAP_ID = /^[a-z][a-z0-9-]{1,23}$/;

/** Where a portal leads. `next`: the Tower's way on — it leads to this
 * same island's next floor, and only opens once the floor is cleared. */
export type PortalLink = { to: MapId; next?: true };

/** The kinds of enclosed room a map can be (see TownMap's `room`). */
export const ROOM_KINDS = ["dark", "tower"] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export type TownMap = {
  version: 2;
  id: MapId;
  /** What the game calls it ("The Wilds"). */
  name: string;
  size: number;
  /** Where the island floats in the one sky every island shares: the
   * island you're on is drawn at the origin, the others where they float
   * relative to it. Home is at [0, 0, 0]. */
  origin: [x: number, y: number, z: number];
  /** Land past the island's round edge (see Headland): its grids hold
   * that land's cells too. Not for a room or a deck. */
  headlands?: Headland[];
  /** Whether you can fight here (the boss's cave, the Tower). */
  combat?: boolean;
  /** An enclosed room instead of an island in the sky: no sky, clouds or
   * other islands, a floor and walls. "dark": the boss's cave, rough rock
   * round a lamp-lit dark, entered through a cave's mouth. "tower": the
   * Tower's hall inside, a round stone hall lit by torches and its
   * windows (see TowerHall). Room maps aren't drawn as islands in anyone
   * else's sky. */
  room?: RoomKind;
  /** A sky ship's deck rather than an island: walked on in the ship's own
   * frame, drawn by the ship (see airship/), never as ground, and never as
   * an island in anyone's sky. Its round grid only holds what's on deck. */
  ship?: true;
  /** Where each portal ("O") leads: "col,row" → link. */
  portals?: Record<string, PortalLink>;
  /** size rows of size terrain chars (OFF where off the island). */
  terrain: string[];
  /** Same shape: what stands on each cell ('.' nothing, OFF off-island). */
  objects: string[];
  /** Same shape: how many levels up each cell's ground is, '0'–'9' (OFF
   * off-island). The ground rolls smoothly between them. Left out: flat. */
  heights?: string[];
  /** Where each kind of visitor stands. */
  spots: Record<string, Point>;
  /** Where any other visitor stands, in turn. */
  spare: Point[];
  /** Where you start, and which way you face (forward is (sin, cos)). */
  spawn: { at: Point; heading: number };
  /** Objects turned by hand in the editor: "col,row" → eighths of a turn
   * (0–7, 0 facing +z). Anything not listed faces its own way (a bench
   * the nearest path, a rock wherever it fell). */
  facing?: Record<string, number>;
  /** Buildings turned by hand in the editor: their anchor cell (the
   * first of their cells, top row first) → degrees of yaw, as `turn` (so
   * negative turns clockwise, seen from above). A building not listed is
   * square to the grid, or, the auction house, leans toward town. */
  turns?: Record<string, number>;
  /** Cobblestone laid by hand in the editor: a patch's anchor cell → the
   * degrees it's turned, as `turns`. A patch not listed is left as
   * painted (see Paving). */
  paving?: Record<string, number>;
};

/** An eighth of a turn: the steps objects are turned in. */
export const EIGHTH = Math.PI / 4;

/** Which way an object was turned to by hand (forward is (sin, cos)), or
 * undefined if it faces its own way. */
export function facingAt(
  map: TownMap,
  col: number,
  row: number,
): number | undefined {
  const n = map.facing?.[`${col},${row}`];
  return n === undefined ? undefined : n * EIGHTH;
}

/** The map with one object turned to `n` eighths (undefined: back to its
 * own way). */
export function withFacing(
  map: TownMap,
  col: number,
  row: number,
  n: number | undefined,
): TownMap {
  const facing = { ...map.facing };
  if (n === undefined) delete facing[`${col},${row}`];
  else facing[`${col},${row}`] = ((Math.round(n) % 8) + 8) % 8;
  return { ...map, facing };
}

/** The map with the building anchored at (col, row) turned to `degrees`
 * (undefined: back to its own way). */
export function withTurn(
  map: TownMap,
  col: number,
  row: number,
  degrees: number | undefined,
): TownMap {
  const turns = { ...map.turns };
  if (degrees === undefined) delete turns[`${col},${row}`];
  else turns[`${col},${row}`] = wholeDegrees(degrees);
  return { ...map, turns };
}

/** Degrees kept in (−180, 180], and whole: the file stays readable. */
function wholeDegrees(degrees: number): number {
  const d = ((((Math.round(degrees) + 180) % 360) + 360) % 360) - 180;
  return d === -180 ? 180 : d;
}

/** The map with the cobblestone patch anchored at (col, row) laid, turned
 * to `degrees` (undefined: left as painted). */
export function withPaving(
  map: TownMap,
  col: number,
  row: number,
  degrees: number | undefined,
): TownMap {
  const paving = { ...map.paving };
  if (degrees === undefined) delete paving[`${col},${row}`];
  else paving[`${col},${row}`] = wholeDegrees(degrees);
  return { ...map, paving };
}

/** Pavings only for patches still anchored where they were: painting one
 * away (or over its first cell, or more of it up and to the left) leaves
 * it as painted. */
export function prunePaving(map: TownMap): TownMap {
  if (!map.paving) return map;
  const anchors = new Set(pavingsOf(map).map((p) => p.anchor.join(",")));
  const paving = Object.fromEntries(
    Object.entries(map.paving).filter(([k]) => anchors.has(k)),
  );
  return Object.keys(paving).length === Object.keys(map.paving).length
    ? map
    : { ...map, paving };
}

/** Turns only for buildings still anchored where they were: painting a
 * building away (or over its first cell) forgets its turn. */
export function pruneTurns(map: TownMap): TownMap {
  if (!map.turns) return map;
  const anchors = new Set(
    [...buildingsOf(map), ...bridgesOf(map)].map((b) => b.anchor.join(",")),
  );
  const turns = Object.fromEntries(
    Object.entries(map.turns).filter(([k]) => anchors.has(k)),
  );
  return Object.keys(turns).length === Object.keys(map.turns).length
    ? map
    : { ...map, turns };
}

/** The cells that move together with the one at (col, row): all of a
 * building, or just the one object. */
export function objectGroup(
  map: TownMap,
  col: number,
  row: number,
): [number, number][] {
  const ch = objectAt(map, col, row);
  if (ch === "." || ch === OFF) return [];
  if (!isBuildingChar(ch) && !isBridgeChar(ch)) return [[col, row]];
  const seen = new Set<string>();
  const out: [number, number][] = [];
  const stack: [number, number][] = [[col, row]];
  while (stack.length > 0) {
    const [c, r] = stack.pop() as [number, number];
    const k = `${c},${r}`;
    if (seen.has(k) || objectAt(map, c, r) !== ch) continue;
    seen.add(k);
    out.push([c, r]);
    stack.push([c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]);
  }
  return out;
}

/**
 * The map with what's at (col, row) — a whole building, or one object —
 * moved `dc` columns and `dr` rows, along with which way it's turned and
 * where a portal leads. Null when it won't fit there: off the island, in
 * water (or out of it, for what floats), on top of something else, or a
 * bridge over something afloat.
 */
export function moveObjects(
  map: TownMap,
  col: number,
  row: number,
  dc: number,
  dr: number,
): TownMap | null {
  const group = objectGroup(map, col, row);
  if (group.length === 0) return null;
  if (dc === 0 && dr === 0) return map;
  const objects = map.objects.map((r) => [...r]);
  const chars = group.map(([c, r]) => objects[r][c]);
  for (const [c, r] of group) objects[r][c] = ".";
  for (const [i, [c, r]] of group.entries()) {
    const [nc, nr] = [c + dc, r + dr];
    if (
      !onIsland(map, nc, nr) ||
      !standsOn(chars[i], map.terrain[nr][nc]) ||
      objects[nr][nc] !== "."
    ) {
      return null;
    }
    objects[nr][nc] = chars[i];
  }
  const moved = new Set(group.map(([c, r]) => `${c},${r}`));
  /** A "col,row" table with the moved cells' entries moved too. */
  const shift = <T>(table: Record<string, T> | undefined) =>
    table &&
    Object.fromEntries(
      Object.entries(table).map(([k, v]) => {
        if (!moved.has(k)) return [k, v];
        const [c, r] = k.split(",").map(Number);
        return [`${c + dc},${r + dr}`, v];
      }),
    );
  const out: TownMap = {
    ...map,
    objects: objects.map((r) => r.join("")),
  };
  if (map.facing) out.facing = shift(map.facing);
  if (map.turns) out.turns = shift(map.turns);
  if (map.portals) out.portals = shift(map.portals);
  return pruneAfloat(out) === out ? out : null;
}

/** What's on the water, only where there's still open water under it:
 * a bridge laid (or turned) over some lilies takes their place, and a pond
 * filled in takes them with it. */
export function pruneAfloat(map: TownMap): TownMap {
  let changed = false;
  const objects = map.objects.map((line, row) => {
    if (!Array.from(line).some(isWaterObject)) return line;
    return Array.from(line, (ch, col) => {
      if (!isWaterObject(ch) || isOpenWater(map, col, row)) return ch;
      changed = true;
      return ".";
    }).join("");
  });
  return changed ? { ...map, objects } : map;
}

/** Turns only on cells that still have something on them: painting an
 * object away forgets its turn. */
export function pruneFacing(map: TownMap): TownMap {
  if (!map.facing) return map;
  const facing = Object.fromEntries(
    Object.entries(map.facing).filter(([k]) => {
      const [c, r] = k.split(",").map(Number);
      const o = objectAt(map, c, r);
      return o !== "." && o !== OFF;
    }),
  );
  return Object.keys(facing).length === Object.keys(map.facing).length
    ? map
    : { ...map, facing };
}

/** The map with its headlands changed, and its grids fitted to the new
 * edge: land that's new is bare grass at level 0, and what was where
 * there's none now is gone (a pond left on the rim, too). */
export function withHeadlands(map: TownMap, headlands: Headland[]): TownMap {
  const g: Grid = { size: map.size, headlands };
  const fitted = (rows: string[], fill: string) =>
    rows.map((row, r) =>
      Array.from(row, (ch, c) =>
        !onIsland(g, c, r)
          ? OFF
          : ch === OFF || (isSunk(ch) && !inland(g, c, r))
            ? fill
            : ch,
      ).join(""),
    );
  const { headlands: _, ...rest } = map;
  return prunePaving(
    pruneTurns(
      pruneFacing({
        ...rest,
        ...(headlands.length ? { headlands } : {}),
        terrain: fitted(map.terrain, "."),
        objects: fitted(map.objects, "."),
        ...(map.heights ? { heights: fitted(map.heights, "0") } : {}),
      }),
    ),
  );
}

/** Visitor kinds with a spot of their own, as the editor names them. (The
 * boss has none: it is in its cave, not in town.) */
export const SPOT_NAMES: Record<string, string> = {
  merchant: "George",
  song_hunt: "Orphiez",
  treat_trader: "Nandor",
  boboku: "Boboku",
  medea: "Medea",
  market: "Plutus",
  tower_guard: "Tower Guard",
  pip: "Pip",
  nakata: "Nakata",
  skipper: "Blåmann",
  madas: "Madas",
  lil_prince: "The Lil Prince",
  touch_grass: "Grass",
  void: "The Void",
  pepper: "Pepper",
};

/** The centre of a cell, in world (x, z). */
export function cellCenter(g: Grid, col: number, row: number): Point {
  const half = g.size / 2;
  return [col - half + 0.5, row - half + 0.5];
}

/** The cell a world point falls in (may be off the grid). */
export function cellAt(
  g: Grid,
  x: number,
  z: number,
): [col: number, row: number] {
  const half = g.size / 2;
  return [Math.floor(x + half), Math.floor(z + half)];
}

function cellCorners(g: Grid, col: number, row: number): Point[] {
  const x = col - g.size / 2;
  const z = row - g.size / 2;
  return [
    [x, z],
    [x + 1, z],
    [x + 1, z + 1],
    [x, z + 1],
  ];
}

/** Whether any of the cell is on the island. */
export function onIsland(g: Grid, col: number, row: number): boolean {
  if (col < 0 || row < 0 || col >= g.size || row >= g.size) return false;
  const x0 = col - g.size / 2;
  const z0 = row - g.size / 2;
  // The cell's nearest point to the island's middle.
  const nx = Math.max(x0, Math.min(0, x0 + 1));
  const nz = Math.max(z0, Math.min(0, z0 + 1));
  if (Math.hypot(nx, nz) < islandRadius(g)) return true;
  // Past the round edge: on a headland, where its edge may cut a corner
  // off the cell that isn't its nearest.
  if (!g.headlands?.length) return false;
  return [[nx, nz] as Point, ...cellCorners(g, col, row)].some(
    ([x, z]) => inFromRim(g, x, z) > 0,
  );
}

/** Whether the whole cell is on the island — only those can hold water
 * (a pond cut into the rim would open a hole in the island's side). */
export function inland(g: Grid, col: number, row: number): boolean {
  return cellCorners(g, col, row).every(([x, z]) => inFromRim(g, x, z) >= 0);
}

/** Water: the ground there is sunk. */
export function isSunk(t: string): boolean {
  return t === "~";
}

/** Trodden ground, a path or a square: gravel or cobblestone. */
export function isPaved(t: string): boolean {
  return t === "g" || t === "c";
}

export function terrainAt(map: TownMap, col: number, row: number): string {
  return map.terrain[row]?.[col] ?? OFF;
}

export function objectAt(map: TownMap, col: number, row: number): string {
  return map.objects[row]?.[col] ?? OFF;
}

/** A blank island: all grass, nothing on it, everyone in the middle. */
export function emptyMap(
  size = MAP_SIZE,
  id: MapId = "home",
  name = "Town",
): TownMap {
  const g = { size };
  const rows = (fill: string) =>
    Array.from({ length: size }, (_, r) =>
      Array.from({ length: size }, (_, c) =>
        onIsland(g, c, r) ? fill : OFF,
      ).join(""),
    );
  return {
    version: 2,
    id,
    name,
    size,
    origin: [0, 0, 0],
    terrain: rows("."),
    objects: rows("."),
    spots: {},
    spare: [[0, 5]],
    spawn: { at: [0, 0], heading: Math.PI },
  };
}

const isPoint = (p: unknown): p is Point =>
  Array.isArray(p) &&
  p.length === 2 &&
  p.every((n) => typeof n === "number" && Number.isFinite(n));

const isOrigin = (p: unknown): p is TownMap["origin"] =>
  Array.isArray(p) &&
  p.length === 3 &&
  p.every((n) => typeof n === "number" && Number.isFinite(n));

/** The cells holding a portal, as "col,row" keys. */
export function portalCells(map: TownMap): string[] {
  const out: string[] = [];
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      if (objectAt(map, col, row) === "O") out.push(`${col},${row}`);
    }
  }
  return out;
}

/**
 * Check a map read from JSON. Throws with every problem found (up to a
 * few), rather than drawing a world from a broken file. A version 1 file
 * (before there was more than one island) is the home island.
 *
 * Where portals lead is only checked against the other maps by the map
 * registry (maps/index.ts), which knows them all.
 */
export function parseMap(json: unknown): TownMap {
  const errors: string[] = [];
  const raw = json as Partial<TownMap> | null;
  if (!raw || typeof raw !== "object") throw new Error("map: not an object");
  const m: Partial<TownMap> =
    (raw.version as number) === 1
      ? { ...raw, version: 2, id: "home", name: "Town", origin: [0, 0, 0] }
      : { ...raw };
  if (m.version !== 2) errors.push(`version ${m.version}, expected 2`);
  if (typeof m.id !== "string" || !MAP_ID.test(m.id)) {
    errors.push(`id ${JSON.stringify(m.id)}: expected a-z, 0-9 and -`);
  }
  if (typeof m.name !== "string" || m.name.trim() === "") {
    errors.push("name: missing");
  }
  if (!isOrigin(m.origin)) errors.push("origin: expected [x, y, z]");
  if (m.combat !== undefined && typeof m.combat !== "boolean") {
    errors.push("combat: expected true or false");
  }
  if (m.room !== undefined && !ROOM_KINDS.includes(m.room as RoomKind)) {
    errors.push(`room: expected one of ${ROOM_KINDS.join(", ")}`);
  }
  if (m.ship !== undefined && m.ship !== true) {
    errors.push("ship: expected true");
  }
  if (m.ship && m.room) errors.push("ship: a deck can't also be a room");
  const size = m.size as number;
  if (
    !Number.isInteger(size) ||
    size % 2 !== 0 ||
    size < MIN_MAP_SIZE ||
    size > MAX_MAP_SIZE
  ) {
    errors.push(
      `size ${m.size}, expected an even number from ${MIN_MAP_SIZE} to ${MAX_MAP_SIZE}`,
    );
    throw new Error(`map: ${errors.join("; ")}`);
  }
  // The grids are checked against the island's edge: its headlands first.
  if (m.headlands !== undefined) {
    const faults = !Array.isArray(m.headlands)
      ? ["headlands: expected [{ at, width, out }]"]
      : m.room || m.ship
        ? ["headlands: only an island in the sky has them"]
        : m.headlands.flatMap((h, i) => {
            const fault = headlandFault(size, h);
            return fault ? [`headlands[${i}]: ${fault}`] : [];
          });
    if (faults.length > 0) {
      throw new Error(`map: ${[...errors, ...faults].join("; ")}`);
    }
  }
  const g: Grid = { size, headlands: m.headlands };

  const grid = (name: "terrain" | "objects" | "heights", chars: string) => {
    const rows = m[name];
    if (!Array.isArray(rows) || rows.length !== size) {
      errors.push(`${name}: expected ${size} rows`);
      return;
    }
    rows.forEach((row, r) => {
      if (typeof row !== "string" || row.length !== size) {
        errors.push(`${name} row ${r}: expected ${size} chars`);
        return;
      }
      for (let c = 0; c < size; c++) {
        const ch = row[c];
        if (!onIsland(g, c, r)) {
          if (ch !== OFF) errors.push(`${name} (${c}, ${r}): off the island`);
        } else if (!chars.includes(ch)) {
          errors.push(`${name} (${c}, ${r}): unknown "${ch}"`);
        }
      }
    });
  };
  grid("terrain", Object.keys(TERRAIN).join(""));
  grid("objects", Object.keys(OBJECTS).join(""));
  if (m.heights !== undefined) grid("heights", LEVEL_CHARS);

  if (errors.length === 0) {
    const map = m as TownMap;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const t = terrainAt(map, c, r);
        if (isSunk(t) && !inland(g, c, r)) {
          errors.push(`terrain (${c}, ${r}): water on the rim`);
        }
        if (t === OFF) continue;
        const o = objectAt(map, c, r) as ObjectChar;
        const fault = !standsOn(o, t)
          ? isSunk(t)
            ? "standing in water"
            : "on land: only stands on water"
          : isWaterObject(o) && !isOpenWater(map, c, r)
            ? "under a bridge"
            : null;
        if (fault) {
          errors.push(`objects (${c}, ${r}): ${OBJECTS[o].name} ${fault}`);
        }
      }
    }
    // Every portal leads somewhere, and only portals have links.
    const cells = new Set(portalCells(map));
    const links = m.portals ?? {};
    if (!links || typeof links !== "object") {
      errors.push('portals: expected { "col,row": { to } }');
    } else {
      for (const k of cells) {
        if (!links[k]) errors.push(`portals.${k}: leads nowhere`);
      }
      for (const [k, link] of Object.entries(links)) {
        if (!cells.has(k)) errors.push(`portals.${k}: no portal there`);
        else if (
          !link ||
          typeof link.to !== "string" ||
          !MAP_ID.test(link.to)
        ) {
          errors.push(`portals.${k}: expected { to: map id }`);
        } else if (link.next !== undefined && link.next !== true) {
          errors.push(`portals.${k}: next: expected true`);
        } else if (link.to === m.id && !link.next) {
          errors.push(`portals.${k}: leads back to this island`);
        } else if (link.next && link.to !== m.id) {
          errors.push(`portals.${k}: a next floor is on this island`);
        }
      }
    }
  }

  const reach = worldRadius(g);
  const where = (label: string, p: unknown) => {
    if (!isPoint(p)) errors.push(`${label}: expected [x, z]`);
    else if (Math.hypot(p[0], p[1]) > reach + headlandAt(g, p[0], p[1])) {
      errors.push(`${label}: past the edge`);
    }
  };
  if (!m.spots || typeof m.spots !== "object") errors.push("spots: missing");
  else for (const [k, p] of Object.entries(m.spots)) where(`spots.${k}`, p);
  if (!Array.isArray(m.spare) || m.spare.length === 0) {
    errors.push("spare: expected at least one spot");
  } else {
    for (const [i, p] of m.spare.entries()) where(`spare[${i}]`, p);
  }
  if (m.facing !== undefined) {
    if (!m.facing || typeof m.facing !== "object") {
      errors.push('facing: expected { "col,row": eighths }');
    } else {
      for (const [k, n] of Object.entries(m.facing)) {
        const [c, r] = k.split(",").map(Number);
        if (
          !Number.isInteger(c) ||
          !Number.isInteger(r) ||
          !onIsland(g, c, r)
        ) {
          errors.push(`facing.${k}: not a cell on the island`);
        } else if (!Number.isInteger(n) || n < 0 || n > 7) {
          errors.push(`facing.${k}: expected 0–7`);
        }
      }
    }
  }
  if (!m.spawn || typeof m.spawn.heading !== "number") {
    errors.push("spawn: expected { at, heading }");
  } else where("spawn.at", m.spawn.at);
  // Last, once the grids are known good: buildingsOf reads them.
  if (m.turns !== undefined && errors.length === 0) {
    if (!m.turns || typeof m.turns !== "object") {
      errors.push('turns: expected { "col,row": degrees }');
    } else {
      const anchors = new Set(
        [...buildingsOf(m as TownMap), ...bridgesOf(m as TownMap)].map((b) =>
          b.anchor.join(","),
        ),
      );
      for (const [k, d] of Object.entries(m.turns)) {
        if (!anchors.has(k)) {
          errors.push(`turns.${k}: not the first cell of a building or bridge`);
        } else if (typeof d !== "number" || !(d > -180 && d <= 180)) {
          errors.push(`turns.${k}: expected degrees, −180 to 180`);
        }
      }
    }
  }
  if (m.paving !== undefined && errors.length === 0) {
    if (!m.paving || typeof m.paving !== "object") {
      errors.push('paving: expected { "col,row": degrees }');
    } else {
      const anchors = new Set(
        pavingsOf(m as TownMap).map((p) => p.anchor.join(",")),
      );
      for (const [k, d] of Object.entries(m.paving)) {
        if (!anchors.has(k)) {
          errors.push(`paving.${k}: not the first cell of a cobblestone patch`);
        } else if (typeof d !== "number" || !(d > -180 && d <= 180)) {
          errors.push(`paving.${k}: expected degrees, −180 to 180`);
        }
      }
    }
  }

  if (errors.length > 0) {
    const shown = errors.slice(0, 8).join("; ");
    const more = errors.length > 8 ? ` (+${errors.length - 8} more)` : "";
    throw new Error(`map: ${shown}${more}`);
  }
  return m as TownMap;
}

/** The map as its file: JSON, with each grid row on a line of its own. */
export function serializeMap(map: TownMap): string {
  const rows = (rs: string[]) =>
    `[\n${rs.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]`;
  const pt = ([x, z]: Point) => `[${x}, ${z}]`;
  // A top-level field on one line when it fits in 80 columns, else one item
  // per line: how Biome formats it, so saved maps pass `biome ci`.
  const field = (key: string, [open, close]: string, items: string[]) => {
    const line = `  ${JSON.stringify(key)}: ${open}${
      open === "{" && items.length ? ` ${items.join(", ")} ` : items.join(", ")
    }${close},`;
    if (line.length <= 80 || !items.length) return `\n${line}`;
    return `\n  ${JSON.stringify(key)}: ${open}\n${items
      .map((i) => `    ${i}`)
      .join(",\n")}\n  ${close},`;
  };
  /** A "col,row" table's entries, top row first. */
  const cells = (table: Record<string, number> | undefined) =>
    Object.entries(table ?? {}).sort(([a], [b]) => {
      const [ac, ar] = a.split(",").map(Number);
      const [bc, br] = b.split(",").map(Number);
      return ar - br || ac - bc;
    });
  const turned = cells(map.facing);
  const facing = turned.length
    ? field(
        "facing",
        "{}",
        turned.map(([k, n]) => `${JSON.stringify(k)}: ${n}`),
      )
    : "";
  const buildingTurns = cells(map.turns);
  const turns = buildingTurns.length
    ? field(
        "turns",
        "{}",
        buildingTurns.map(([k, d]) => `${JSON.stringify(k)}: ${d}`),
      )
    : "";
  const laid = cells(map.paving);
  const paving = laid.length
    ? field(
        "paving",
        "{}",
        laid.map(([k, d]) => `${JSON.stringify(k)}: ${d}`),
      )
    : "";
  const spots = Object.entries(map.spots)
    .map(([k, p]) => `    ${JSON.stringify(k)}: ${pt(p)}`)
    .join(",\n");
  const links = Object.entries(map.portals ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const portals = links.length
    ? field(
        "portals",
        "{}",
        links.map(
          ([k, l]) =>
            `${JSON.stringify(k)}: { "to": ${JSON.stringify(l.to)}${l.next ? `, "next": true` : ""} }`,
        ),
      )
    : "";
  const headlands = map.headlands?.length
    ? field(
        "headlands",
        "[]",
        map.headlands.map(
          (h) => `{ "at": ${h.at}, "width": ${h.width}, "out": ${h.out} }`,
        ),
      )
    : "";
  const combat = map.combat ? `\n  "combat": true,` : "";
  const room = map.room ? `\n  "room": ${JSON.stringify(map.room)},` : "";
  const ship = map.ship ? `\n  "ship": true,` : "";
  return `{
  "version": ${map.version},
  "id": ${JSON.stringify(map.id)},
  "name": ${JSON.stringify(map.name)},
  "size": ${map.size},
  "origin": [${map.origin.join(", ")}],${headlands}${combat}${room}${ship}${portals}
  "spawn": { "at": ${pt(map.spawn.at)}, "heading": ${map.spawn.heading} },
  "spots": {${spots ? `\n${spots}\n  ` : ""}},${field("spare", "[]", map.spare.map(pt))}${facing}${turns}${paving}
  "terrain": ${rows(map.terrain)},
  "objects": ${rows(map.objects)}${
    hasHills(map) ? `,\n  "heights": ${rows(map.heights as string[])}` : ""
  }
}
`;
}

/** Where a pet on foot (the cat spirit) may walk: wherever a herzie may
 * (see walkableAt), but on open water. Cached per map. */
const petWalkCache = new WeakMap<TownMap, (x: number, z: number) => boolean>();
export function petWalkable(map: TownMap): (x: number, z: number) => boolean {
  let fn = petWalkCache.get(map);
  if (!fn) {
    fn = (x, z) =>
      walkableAt(map, x, z) && !isOpenWater(map, ...cellAt(map, x, z));
    petWalkCache.set(map, fn);
  }
  return fn;
}

/** How far water's colliders stand back from a bridge's sides: a herzie
 * (1.1 across) has to fit across a 1-cell bridge. */
export const BRIDGE_CLEARANCE = 0.3;
/** How thick a brick bridge's parapets are: they stand along its roadway,
 * outside it. */
export const BRIDGE_PARAPET = 0.34;

/** A box of open water, for one collider: world extents on the ground. */
export type WaterBox = { x0: number; x1: number; z0: number; z1: number };

/** The bridges' chars: a plank footbridge, level with its banks, and a
 * humpbacked bridge of brick. */
export const BRIDGE_KINDS = { "#": "wood", "^": "brick" } as const;
export type BridgeKind = (typeof BRIDGE_KINDS)[keyof typeof BRIDGE_KINDS];
export const isBridgeChar = (ch: string): ch is keyof typeof BRIDGE_KINDS =>
  ch in BRIDGE_KINDS;

/** How far a brick bridge's crown stands over its ends, for each unit of
 * its length, and the most it does. */
const BRIDGE_CROWN_PER_LENGTH = 0.11;
const BRIDGE_MAX_CROWN = 1;

/**
 * A bridge: a rectangle of cells painted over water, long one way. Its
 * deck runs along the longer side (along x when it's square), turned about
 * the rectangle's middle like a building (TownMap.turns, by its first
 * cell).
 */
export type Bridge = {
  kind: BridgeKind;
  /** The cells' rectangle, in the world (before it's turned). */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Which way the deck runs, before it's turned. */
  along: "x" | "z";
  /** Its length, and its width. */
  length: number;
  width: number;
  /** How far it's turned off the grid (a yaw), and the point it turns about. */
  turn: number;
  pivot: [x: number, z: number];
  /** The deck's height: the highest land under it. */
  y: number;
  /** Its first cell, top row first: what TownMap.turns keys it by. */
  anchor: [col: number, row: number];
  seed: number;
};

const bridgeCache = new WeakMap<TownMap, Bridge[]>();

/** Every bridge on the map: touching bridge cells of a kind are one, whose
 * deck is their bounding rectangle. Cached per map. */
export function bridgesOf(map: TownMap): Bridge[] {
  const cached = bridgeCache.get(map);
  if (cached) return cached;
  const size = map.size;
  const half = size / 2;
  const seen = new Set<number>();
  const out: Bridge[] = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const ch = objectAt(map, col, row);
      if (!isBridgeChar(ch) || seen.has(row * size + col)) continue;
      let [c0, c1, r0, r1] = [col, col, row, row];
      const stack: [number, number][] = [[col, row]];
      while (stack.length > 0) {
        const [c, r] = stack.pop() as [number, number];
        if (seen.has(r * size + c) || objectAt(map, c, r) !== ch) continue;
        seen.add(r * size + c);
        [c0, c1, r0, r1] = [
          Math.min(c0, c),
          Math.max(c1, c),
          Math.min(r0, r),
          Math.max(r1, r),
        ];
        stack.push([c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]);
      }
      const [x0, x1, z0, z1] = [
        c0 - half,
        c1 + 1 - half,
        r0 - half,
        r1 + 1 - half,
      ];
      let y = Number.NEGATIVE_INFINITY;
      for (const [x, z] of [
        [x0, z0],
        [x1, z0],
        [x0, z1],
        [x1, z1],
      ])
        y = Math.max(y, elevation(map, x, z));
      const along = x1 - x0 >= z1 - z0 ? "x" : "z";
      const deg = map.turns?.[`${col},${row}`];
      out.push({
        kind: BRIDGE_KINDS[ch],
        x0,
        z0,
        x1,
        z1,
        along,
        length: along === "x" ? x1 - x0 : z1 - z0,
        width: along === "x" ? z1 - z0 : x1 - x0,
        turn: deg === undefined ? 0 : (deg * Math.PI) / 180,
        pivot: [(x0 + x1) / 2, (z0 + z1) / 2],
        y,
        anchor: [col, row],
        seed: row * size + col,
      });
    }
  }
  bridgeCache.set(map, out);
  return out;
}

/** A world point in a bridge's own frame (as if it weren't turned). */
function inBridgeFrame(b: Bridge, x: number, z: number): [number, number] {
  return turned({ turn: -b.turn, pivot: b.pivot }, x, z);
}

/** How high a bridge's deck stands over its ends, `along` its length from
 * its middle: nothing on a footbridge; on a brick one an arch from bank to
 * bank, highest in the middle. */
export function bridgeRise(b: Bridge, along: number): number {
  if (b.kind !== "brick") return 0;
  const crown = Math.min(BRIDGE_MAX_CROWN, b.length * BRIDGE_CROWN_PER_LENGTH);
  const u = (2 * along) / b.length;
  return Math.max(0, crown * (1 - u * u));
}

const humpbackCache = new WeakMap<TownMap, Bridge[]>();

/** How far over the land you stand at a point: a brick bridge's rise
 * there, across its roadway (which reaches as far past its cells as the
 * water's colliders stand back from them). */
function deckRise(map: TownMap, x: number, z: number): number {
  let humpbacks = humpbackCache.get(map);
  if (!humpbacks) {
    humpbacks = bridgesOf(map).filter((b) => b.kind === "brick");
    humpbackCache.set(map, humpbacks);
  }
  for (const b of humpbacks) {
    const [px, pz] = inBridgeFrame(b, x, z);
    const [dx, dz] = [px - b.pivot[0], pz - b.pivot[1]];
    const [len, lat] = b.along === "x" ? [dx, dz] : [dz, dx];
    if (
      Math.abs(len) <= b.length / 2 &&
      Math.abs(lat) <= b.width / 2 + BRIDGE_CLEARANCE
    )
      return bridgeRise(b, len);
  }
  return 0;
}

/** Whether a point is over a bridge's deck, `side` beyond its long edges. */
export function onBridge(
  map: TownMap,
  x: number,
  z: number,
  side = 0,
): boolean {
  for (const b of bridgesOf(map)) {
    const [px, pz] = inBridgeFrame(b, x, z);
    const [lat0, lat1] =
      b.along === "x" ? [b.z0 - side, b.z1 + side] : [b.x0 - side, b.x1 + side];
    const [len0, len1] = b.along === "x" ? [b.x0, b.x1] : [b.z0, b.z1];
    const [len, lat] = b.along === "x" ? [px, pz] : [pz, px];
    if (len >= len0 && len <= len1 && lat >= lat0 && lat <= lat1) return true;
  }
  return false;
}

/** Whether two convex polygons overlap by more than a sliver
 * (separating axis). */
function overlap(a: [number, number][], b: [number, number][]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i];
      const [x1, z1] = poly[(i + 1) % poly.length];
      const [nx, nz] = [z0 - z1, x1 - x0];
      const range = (p: [number, number][]) => {
        const d = p.map(([x, z]) => x * nx + z * nz);
        return [Math.min(...d), Math.max(...d)];
      };
      const [a0, a1] = range(a);
      const [b0, b1] = range(b);
      const depth = Math.min(a1, b1) - Math.max(a0, b0);
      if (depth <= 0.001 * Math.hypot(nx, nz)) return false;
    }
  }
  return true;
}

const coverageCache = new WeakMap<TownMap, Map<number, Set<number>>>();

/** Every cell a bridge's deck, `side` beyond its long edges, crosses, as
 * row * size + col. Cached per map. */
function coveredCells(map: TownMap, side: number): Set<number> {
  let bySide = coverageCache.get(map);
  if (!bySide) {
    bySide = new Map();
    coverageCache.set(map, bySide);
  }
  const cached = bySide.get(side);
  if (cached) return cached;
  const half = map.size / 2;
  const out = new Set<number>();
  for (const b of bridgesOf(map)) {
    const [sx, sz] = b.along === "x" ? [0, side] : [side, 0];
    // The deck, in its own frame, turned into the world.
    const deck = (
      [
        [b.x0 - sx, b.z0 - sz],
        [b.x1 + sx, b.z0 - sz],
        [b.x1 + sx, b.z1 + sz],
        [b.x0 - sx, b.z1 + sz],
      ] as [number, number][]
    ).map(([x, z]) => turned(b, x, z));
    const reach = Math.hypot(b.length, b.width) / 2 + side + 1;
    const [c0, c1] = [b.pivot[0] - reach, b.pivot[0] + reach].map((v) =>
      Math.floor(v + half),
    );
    const [r0, r1] = [b.pivot[1] - reach, b.pivot[1] + reach].map((v) =>
      Math.floor(v + half),
    );
    for (let row = Math.max(0, r0); row <= Math.min(map.size - 1, r1); row++) {
      for (
        let col = Math.max(0, c0);
        col <= Math.min(map.size - 1, c1);
        col++
      ) {
        const [x, z] = [col - half, row - half];
        const cell: [number, number][] = [
          [x, z],
          [x + 1, z],
          [x + 1, z + 1],
          [x, z + 1],
        ];
        if (overlap(deck, cell)) out.add(row * map.size + col);
      }
    }
  }
  bySide.set(side, out);
  return out;
}

/** Whether a bridge's deck (and `side` beyond its edges) crosses a cell. */
function bridgeTouches(
  map: TownMap,
  col: number,
  row: number,
  side: number,
): boolean {
  return coveredCells(map, side).has(row * map.size + col);
}

/** Whether a cell blocks walking: open water (under a bridge, there's a
 * way across). */
export function isOpenWater(map: TownMap, col: number, row: number): boolean {
  return terrainAt(map, col, row) === "~" && !bridgeTouches(map, col, row, 0);
}

/** Water's colliders: a box per run of open water, merged along each row
 * — a handful instead of one per cell. Round a bridge, the cells its deck
 * crosses (and its sides' clearance) are split finer, and only the
 * pieces beyond the deck's clearance block, so a turned deck gets a
 * stair-stepped passage, not a gap the width of a cell. */
export function waterRuns(map: TownMap): WaterBox[] {
  const bridges = bridgesOf(map);
  const runs: WaterBox[] = [];
  const SUB = 4;
  const near = (c: number, r: number) =>
    bridges.length > 0 &&
    terrainAt(map, c, r) === "~" &&
    bridgeTouches(map, c, r, BRIDGE_CLEARANCE);
  for (let row = 0; row < map.size; row++) {
    let start = -1;
    const close = (end: number) => {
      const [x0, z0] = cellCenter(map, start, row).map((v) => v - 0.5);
      runs.push({ x0, x1: x0 + (end - start), z0, z1: z0 + 1 });
      start = -1;
    };
    for (let col = 0; col <= map.size; col++) {
      const wet =
        col < map.size && terrainAt(map, col, row) === "~" && !near(col, row);
      if (start >= 0 && !wet) close(col);
      if (wet && start < 0) start = col;
      if (col < map.size && near(col, row)) {
        const [x0, z0] = cellCenter(map, col, row).map((v) => v - 0.5);
        // Each strip of the cell, merged along x where it blocks.
        for (let j = 0; j < SUB; j++) {
          const sz = z0 + j / SUB;
          let from = -1;
          for (let i = 0; i <= SUB; i++) {
            const open =
              i < SUB &&
              !onBridge(
                map,
                x0 + (i + 0.5) / SUB,
                sz + 0.5 / SUB,
                BRIDGE_CLEARANCE,
              );
            if (open && from < 0) from = i;
            if (!open && from >= 0) {
              runs.push({
                x0: x0 + from / SUB,
                x1: x0 + i / SUB,
                z0: sz,
                z1: sz + 1 / SUB,
              });
              from = -1;
            }
          }
        }
      }
    }
  }
  return runs;
}

/** A thing's place within its cell: nudged off-centre, sized and turned a
 * little, the same every time — so a forest doesn't look planted in rows. */
export function objectJitter(
  g: Grid,
  col: number,
  row: number,
): { x: number; z: number; scale: number; yaw: number } {
  const rand = mulberry32(col * 7919 + row * 104729 + 20261008);
  const [cx, cz] = cellCenter(g, col, row);
  return {
    x: cx + (rand() - 0.5) * 0.5,
    z: cz + (rand() - 0.5) * 0.5,
    scale: 0.85 + rand() * 0.4,
    yaw: rand() * Math.PI * 2,
  };
}

/** A thing's place within its cell (see objectJitter), turned the way it
 * was turned in the editor, if it was, and standing on the ground there. */
export function objectPlace(map: TownMap, col: number, row: number) {
  const place = objectJitter(map, col, row);
  return {
    ...place,
    y: groundY(map, place.x, place.z),
    yaw: facingAt(map, col, row) ?? place.yaw,
  };
}

/** Every Christmas tree on the map: square in its cell, all the same size,
 * turned the way it was turned in the editor (else its own way). */
export function christmasTreesOf(map: TownMap) {
  const out: { x: number; y: number; z: number; scale: number; yaw: number }[] =
    [];
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      if (objectAt(map, col, row) !== CHRISTMAS_TREE) continue;
      const [x, z] = cellCenter(map, col, row);
      out.push({
        x,
        y: groundY(map, x, z),
        z,
        scale: 1,
        yaw: facingAt(map, col, row) ?? objectJitter(map, col, row).yaw,
      });
    }
  }
  return out;
}

/** A rectangle of cells. */
export type CellRect = { col: number; row: number; w: number; h: number };

/** One building: a connected patch of building cells, as the rectangles
 * it's built from (each gets its own walls and gabled roof), and the side
 * its door is on. */
/** What each building char builds. */
export const BUILDING_KINDS = {
  H: "home",
  $: "shop",
  C: "cave",
  A: "auction",
  I: "tower",
  K: "club",
  F: "hall",
} as const;
export type BuildingKind = (typeof BUILDING_KINDS)[keyof typeof BUILDING_KINDS];
export const isBuildingChar = (ch: string): ch is keyof typeof BUILDING_KINDS =>
  ch in BUILDING_KINDS;

/** A building's rectangle, with where its north-west corner is in the
 * world. */
export type BuildingRect = CellRect & { x0: number; z0: number };

export type Building = {
  kind: BuildingKind;
  rects: BuildingRect[];
  /** The door: which rect, and which way it faces. */
  door: { rect: number; side: "n" | "s" | "e" | "w" } | null;
  /** Steady per building, for its colours. */
  seed: number;
  /** Half its island's size: a cell's offset from the world's origin. */
  half: number;
  /** Where its floor is: the highest ground under it, so no side is
   * buried in a slope. */
  y: number;
  /** The lowest ground under it: a plinth fills in down to there. */
  foot: number;
  /** How far it's turned off the grid (a yaw, added to every part's), and
   * the point it turns round: the middle of its rects. As turned in the
   * editor (TownMap.turns), else 0 for all but the auction house (see
   * turnOf). */
  turn: number;
  pivot: [x: number, z: number];
  /** Its first cell, top row first: what TownMap.turns keys it by. */
  anchor: [col: number, row: number];
};

/** The most the auction house turns off the grid toward the middle of
 * town: enough to look like it's facing the square, not so much that its
 * corners leave its cells far behind. */
export const AUCTION_MAX_TURN = (20 * Math.PI) / 180;

const DOOR_YAW = { n: Math.PI, s: 0, w: -Math.PI / 2, e: Math.PI / 2 };

/** The auction house turns its door toward the middle of town (the world's
 * origin), by up to AUCTION_MAX_TURN. Everything else is square to the
 * grid. */
function turnOf(
  kind: BuildingKind,
  door: Building["door"],
  [px, pz]: [number, number],
): number {
  if (kind !== "auction" || !door) return 0;
  const toward = Math.atan2(-px, -pz);
  let delta = toward - DOOR_YAW[door.side];
  delta = Math.atan2(Math.sin(delta), Math.cos(delta));
  return Math.max(-AUCTION_MAX_TURN, Math.min(AUCTION_MAX_TURN, delta));
}

/** A point of a building, turned as the building is. */
export function turned(
  b: Pick<Building, "turn" | "pivot">,
  x: number,
  z: number,
): [number, number] {
  if (b.turn === 0) return [x, z];
  const [px, pz] = b.pivot;
  const [dx, dz] = [x - px, z - pz];
  const [c, s] = [Math.cos(b.turn), Math.sin(b.turn)];
  // As three's rotateY: a yaw of `turn` added to every direction.
  return [px + dx * c + dz * s, pz - dx * s + dz * c];
}

const buildingsCache = new WeakMap<TownMap, Building[]>();

/**
 * Every building on the map — homes, shops, caves and the auction house. Painted cells of
 * the same kind that touch are one building; an L or T shape is split into rectangles, largest first.
 * The door goes in the middle of the biggest rectangle's side that faces
 * the middle of town (or the next best side that's an outside wall); the
 * Town Hall's goes where its wings are (hallDoorOf).
 * Worked out once per map (maps aren't changed in place: the editor makes
 * a new one), as many things on the island read them.
 */
export function buildingsOf(map: TownMap): Building[] {
  const cached = buildingsCache.get(map);
  if (cached) return cached;
  const seen = new Set<number>();
  const size = map.size;
  const key = (c: number, r: number) => r * size + c;
  const out: Building[] = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const ch = objectAt(map, col, row);
      if (!isBuildingChar(ch) || seen.has(key(col, row))) continue;
      // Cells of the same kind that touch are one building.
      const isH = (c: number, r: number) => objectAt(map, c, r) === ch;
      // The patch, by flood fill.
      const cells = new Set<number>();
      const stack: [number, number][] = [[col, row]];
      while (stack.length > 0) {
        const [c, r] = stack.pop() as [number, number];
        const k = key(c, r);
        if (cells.has(k) || !isH(c, r)) continue;
        cells.add(k);
        seen.add(k);
        stack.push([c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]);
      }
      // Cut into rectangles: take the biggest one left, until none are.
      const left = new Set(cells);
      const has = (c: number, r: number) => left.has(key(c, r));
      const rects: CellRect[] = [];
      while (left.size > 0) {
        let best: CellRect | null = null;
        for (const k of left) {
          const c0 = k % size;
          const r0 = Math.floor(k / size);
          let maxW = Infinity;
          for (let r = r0; has(c0, r); r++) {
            let w = 0;
            while (w < maxW && has(c0 + w, r)) w++;
            maxW = w;
            const h = r - r0 + 1;
            if (!best || w * h > best.w * best.h) {
              best = { col: c0, row: r0, w, h };
            }
          }
        }
        const b = best as CellRect;
        for (let r = b.row; r < b.row + b.h; r++) {
          for (let c = b.col; c < b.col + b.w; c++) left.delete(key(c, r));
        }
        rects.push(b);
      }
      const half = size / 2;
      // The ground at every corner of its cells.
      let y = Number.NEGATIVE_INFINITY;
      let foot = Number.POSITIVE_INFINITY;
      for (const k of cells) {
        const c = (k % size) - half;
        const r = Math.floor(k / size) - half;
        for (const [x, z] of [
          [c, r],
          [c + 1, r],
          [c, r + 1],
          [c + 1, r + 1],
        ]) {
          const e = elevation(map, x, z);
          y = Math.max(y, e);
          foot = Math.min(foot, e);
        }
      }
      const kind = BUILDING_KINDS[ch];
      const door =
        kind === "hall"
          ? hallDoorOf(map, rects, isH)
          : doorOf(map, rects[0], isH);
      const c0 = Math.min(...rects.map((r) => r.col)) - half;
      const c1 = Math.max(...rects.map((r) => r.col + r.w)) - half;
      const r0 = Math.min(...rects.map((r) => r.row)) - half;
      const r1 = Math.max(...rects.map((r) => r.row + r.h)) - half;
      const pivot: [number, number] = [(c0 + c1) / 2, (r0 + r1) / 2];
      out.push({
        kind,
        rects: rects.map((r) => ({ ...r, x0: r.col - half, z0: r.row - half })),
        door,
        seed: key(col, row),
        half,
        y,
        foot,
        turn:
          map.turns?.[`${col},${row}`] !== undefined
            ? (map.turns[`${col},${row}`] * Math.PI) / 180
            : turnOf(kind, door, pivot),
        pivot,
        anchor: [col, row],
      });
    }
  }
  buildingsCache.set(map, out);
  return out;
}

/** The sides of `rect` a door could go in (outside walls: the cell out
 * from the side's middle isn't the building's), the one facing the middle
 * of town most first. */
function doorSides(
  g: Grid,
  rect: CellRect,
  isH: (c: number, r: number) => boolean,
): { side: "n" | "s" | "e" | "w"; facing: number }[] {
  const midC = rect.col + Math.floor(rect.w / 2);
  const midR = rect.row + Math.floor(rect.h / 2);
  // Toward the middle of town, from the rect's centre.
  const [cx, cz] = cellCenter(g, rect.col, rect.row).map(
    (v, i) => v - 0.5 + (i === 0 ? rect.w : rect.h) / 2,
  );
  return (
    [
      ["n", 0, -1, midC, rect.row - 1],
      ["s", 0, 1, midC, rect.row + rect.h],
      ["w", -1, 0, rect.col - 1, midR],
      ["e", 1, 0, rect.col + rect.w, midR],
    ] as const
  )
    .filter(([, , , c, r]) => !isH(c, r))
    .map(([side, dx, dz]) => ({ side, facing: -(dx * cx + dz * cz) }))
    .sort((a, b) => b.facing - a.facing);
}

function doorOf(
  g: Grid,
  rect: CellRect,
  isH: (c: number, r: number) => boolean,
): Building["door"] {
  const sides = doorSides(g, rect, isH);
  return sides.length > 0 ? { rect: 0, side: sides[0].side } : null;
}

/** A Town Hall's door: on the side of its hall (the biggest rectangle) its
 * wings stand out from, wherever the middle of town is. It's painted with
 * a wing in front of either end, then moved and turned in the editor as
 * one piece, so its front is the patch's own: facing town is the turn's
 * job. Painted with no wings, it faces town from a long side, never from
 * an end. */
function hallDoorOf(
  g: Grid,
  rects: CellRect[],
  isH: (c: number, r: number) => boolean,
): Building["door"] {
  const [hall] = rects;
  /** How many of the patch's cells lie along a side of the hall, just
   * outside it: its wings there. */
  const wings = (side: "n" | "s" | "e" | "w"): number => {
    let n = 0;
    if (side === "n" || side === "s") {
      const r = side === "n" ? hall.row - 1 : hall.row + hall.h;
      for (let c = hall.col; c < hall.col + hall.w; c++) if (isH(c, r)) n++;
    } else {
      const c = side === "w" ? hall.col - 1 : hall.col + hall.w;
      for (let r = hall.row; r < hall.row + hall.h; r++) if (isH(c, r)) n++;
    }
    return n;
  };
  const long = (side: "n" | "s" | "e" | "w"): boolean =>
    side === "n" || side === "s" ? hall.w >= hall.h : hall.h >= hall.w;
  // Already in order of facing town: the sort keeps that among equals.
  const sides = doorSides(g, hall, isH).sort(
    (a, b) =>
      wings(b.side) - wings(a.side) ||
      Number(long(b.side)) - Number(long(a.side)),
  );
  return sides.length > 0 ? { rect: 0, side: sides[0].side } : null;
}

/** A small, steady shade wobble per cell (±1), so a field isn't one flat
 * colour. */
export function cellShade(col: number, row: number): number {
  return mulberry32(col * 31 + row * 1009 + 7)() * 2 - 1;
}

/**
 * A paving: touching cobblestone cells. Left as painted, it blends at its
 * edges like any ground. Laid in the editor (TownMap.paving, by its first
 * cell), its edges are ruled straight, and the whole of it — the rows of
 * its stones too — is turned about the middle of its cells like a
 * building. Water stays water where it's turned over some.
 */
export type Paving = {
  /** Its first cell, top row first: what TownMap.paving keys it by. */
  anchor: [col: number, row: number];
  cells: [col: number, row: number][];
  /** How far it's turned off the grid (a yaw), and the point it turns
   * about. Null: left as painted. */
  turn: number | null;
  pivot: [x: number, z: number];
};

/** A laid paving, as the ground's blend reads it (see groundBlend.ts). */
export type LaidPaving = {
  turn: number;
  cos: number;
  sin: number;
  pivot: [x: number, z: number];
  /** How far its cells reach from its pivot. */
  reach: number;
  /** What's left where it was painted but, turned, doesn't lie: the dry
   * ground most of what's round it is. */
  under: "." | "g";
};
export type Pavings = {
  all: Paving[];
  laid: LaidPaving[];
  /** Which laid paving each cell was painted as (-1: none). Empty when
   * none's laid. */
  of: Int16Array;
};

const NO_CELLS = new Int16Array(0);
const pavingCache = new WeakMap<TownMap, Pavings>();

/** Every cobblestone patch on the map, and the laid ones as the ground's
 * blend reads them. Cached per map. */
export function laidPavings(map: TownMap): Pavings {
  const cached = pavingCache.get(map);
  if (cached) return cached;
  const size = map.size;
  const half = size / 2;
  const all: Paving[] = [];
  const laid: LaidPaving[] = [];
  let of = NO_CELLS;
  const seen = new Uint8Array(size * size);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (seen[row * size + col] || terrainAt(map, col, row) !== "c") continue;
      const cells: [number, number][] = [];
      let [c0, c1, r0, r1] = [col, col, row, row];
      // How much more of its border is grass than gravel.
      let grass = 0;
      const stack: [number, number][] = [[col, row]];
      while (stack.length > 0) {
        const [c, r] = stack.pop() as [number, number];
        const t = terrainAt(map, c, r);
        if (t !== "c") {
          grass += t === "." ? 1 : t === "g" ? -1 : 0;
          continue;
        }
        if (seen[r * size + c]) continue;
        seen[r * size + c] = 1;
        cells.push([c, r]);
        [c0, c1, r0, r1] = [
          Math.min(c0, c),
          Math.max(c1, c),
          Math.min(r0, r),
          Math.max(r1, r),
        ];
        stack.push([c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]);
      }
      const deg = map.paving?.[`${col},${row}`];
      const turn = deg === undefined ? null : (deg * Math.PI) / 180;
      const pivot: [number, number] = [
        (c0 + c1 + 1) / 2 - half,
        (r0 + r1 + 1) / 2 - half,
      ];
      all.push({ anchor: [col, row], cells, turn, pivot });
      if (turn === null) continue;
      if (of === NO_CELLS) of = new Int16Array(size * size).fill(-1);
      for (const [c, r] of cells) of[r * size + c] = laid.length;
      laid.push({
        turn,
        cos: Math.cos(turn),
        sin: Math.sin(turn),
        pivot,
        reach: Math.hypot(c1 + 1 - c0, r1 + 1 - r0) / 2,
        under: grass < 0 ? "g" : ".",
      });
    }
  }
  const out = { all, laid, of };
  pavingCache.set(map, out);
  return out;
}

/** Every cobblestone patch on the map, laid or not. Cached per map. */
export function pavingsOf(map: TownMap): Paving[] {
  return laidPavings(map).all;
}

/** Names a point on a grid of 1/`per` steps over the map, as one number.
 * The mesh builders' vertices sit on cell corners split `per` ways, and
 * each is shared by several triangles: keyed by this, it's worked out
 * once. */
export function gridKey(
  map: Grid,
  per: number,
): (x: number, z: number) => number {
  const half = map.size / 2;
  const stride = map.size * per + 1;
  return (x, z) =>
    Math.round((x + half) * per) * stride + Math.round((z + half) * per);
}

/** How many names gridKey gives out: every one is under this. */
export function gridPoints(map: Grid, per: number): number {
  const stride = map.size * per + 1;
  return stride * stride;
}

/** How deep a pond's bed sits under the ground (at 0). */
export const BED = -0.6;
/** Where between dry (0) and all water (1) the bank starts down, and where
 * it reaches the bed. Starting past half keeps the ground at a pond's edge
 * cell all but level, so what you walk on doesn't dip. */
const BANK_TOP = 0.45;
const BANK_FOOT = 0.9;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The ground's height for how wet it is there (`groundBlend`'s `wet`). */
export function groundHeight(wet: number): number {
  return BED * smooth(BANK_TOP, BANK_FOOT, wet);
}

/** How wet the ground is where it goes under a surface at `level` — the
 * shoreline. */
export function wetAtHeight(level: number): number {
  let lo = BANK_TOP;
  let hi = BANK_FOOT;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (groundHeight(mid) > level) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Elevation: each cell is painted a level, 0 to MAX_LEVEL, and the
 * ground rolls smoothly between them — a hill, not steps. */
export const MAX_LEVEL = 9;
const LEVEL_CHARS = "0123456789";
/** How high a level raises the ground, in world units. */
export const LEVEL_HEIGHT = 0.5;
/** Hills sink back to the island's own height over this far in from its
 * edge, so the ground meets the rock's rim (and you can't walk to where
 * it hasn't). */
export const RIM_FADE = 4;

/** A cell's painted level (0 off the island, or with no heights). */
export function levelAt(map: TownMap, col: number, row: number): number {
  const ch = map.heights?.[row]?.[col];
  if (!ch || ch === OFF) return 0;
  const n = ch.charCodeAt(0) - 48;
  return n >= 0 && n <= MAX_LEVEL ? n : 0;
}

/** Whether any of the map is above level 0. */
export function hasHills(map: TownMap): boolean {
  return !!map.heights?.some((row) => /[1-9]/.test(row));
}

/** The map with a cell set to `level` (making the heights layer if it has
 * none). Off the island, or already that level: the same map. */
export function withLevel(
  map: TownMap,
  col: number,
  row: number,
  level: number,
): TownMap {
  if (!onIsland(map, col, row) || levelAt(map, col, row) === level) return map;
  const heights =
    map.heights ?? map.terrain.map((r) => r.replace(/[^ ]/g, "0"));
  const next = heights.slice();
  const line = next[row];
  next[row] = line.slice(0, col) + String(level) + line.slice(col + 1);
  return { ...map, heights: next };
}

/** Heights at every cell corner, (size + 1)² of them: the average of the
 * four cells round the corner, eased down near the rim. Between corners
 * the ground is bilinear — the same as averaging the levels over a square
 * 2 across round each point, so a step of one level becomes a 2-unit
 * slope. Cached per map. */
const cornerCache = new WeakMap<TownMap, Float32Array | null>();
function cornerHeights(map: TownMap): Float32Array | null {
  let out = cornerCache.get(map);
  if (out !== undefined) return out;
  out = null;
  if (hasHills(map)) {
    const n = map.size + 1;
    const half = map.size / 2;
    out = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const sum =
          levelAt(map, i - 1, j - 1) +
          levelAt(map, i, j - 1) +
          levelAt(map, i - 1, j) +
          levelAt(map, i, j);
        const [x, z] = [i - half, j - half];
        const fade = sum > 0 ? smooth(0, RIM_FADE, inFromRim(map, x, z)) : 0;
        out[j * n + i] = (sum / 4) * LEVEL_HEIGHT * fade;
      }
    }
  }
  cornerCache.set(map, out);
  return out;
}

/** How high the land is at a point, from the painted levels (0 where
 * it's flat or off the map). */
export function elevation(map: TownMap, x: number, z: number): number {
  const h = cornerHeights(map);
  if (!h) return 0;
  const n = map.size + 1;
  const u = Math.min(Math.max(x + map.size / 2, 0), map.size);
  const v = Math.min(Math.max(z + map.size / 2, 0), map.size);
  const i = Math.min(Math.floor(u), map.size - 1);
  const j = Math.min(Math.floor(v), map.size - 1);
  const fu = u - i;
  const fv = v - j;
  const a = h[j * n + i];
  const b = h[j * n + i + 1];
  const c = h[(j + 1) * n + i];
  const d = h[(j + 1) * n + i + 1];
  return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
}

/** Whether the land is level across a cell (all four corners alike). */
export function levelCell(map: TownMap, col: number, row: number): boolean {
  const h = cornerHeights(map);
  if (!h) return true;
  const n = map.size + 1;
  const a = h[row * n + col];
  return (
    a === h[row * n + col + 1] &&
    a === h[(row + 1) * n + col] &&
    a === h[(row + 1) * n + col + 1]
  );
}

/** Where you walk and things stand at a point: the land's height, and on
 * a brick bridge its arch over that. (Not the pond beds the ground mesh
 * dips into: nothing stands in water, and a footbridge's deck is at the
 * land's height, over the dip.) */
export function groundY(map: TownMap, x: number, z: number): number {
  return elevation(map, x, z) + deckRise(map, x, z);
}
