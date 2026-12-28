import { describe, expect, it } from "vitest";
import { groundBlend } from "./groundBlend";
import {
  type Building,
  buildingsOf,
  emptyMap,
  MAP_SIZE,
  type TownMap,
  withTurn,
} from "./map";
import { mapById } from "./maps";
import {
  HALL_FLAG_TOP,
  HALL_PIER,
  HALL_PODIUM,
  HALL_ROOF_RISE,
  HALL_SPIRE_TOP,
  HALL_WALL,
  HALL_WING_RIDGE_OVER,
  hallClocks,
  hallFlag,
  hallPlan,
  hallPoint,
  hallPorch,
  hallRoofRise,
  hallRoofs,
  warehouseRect,
} from "./townHallPlan";

const MID = MAP_SIZE / 2;

/** A map painted with `rows` of object chars, their top-left cell at
 * (col, row). */
function paintedMap(rows: string[], col: number, row: number): TownMap {
  const map = emptyMap();
  rows.forEach((cells, i) => {
    const line = map.objects[row + i];
    map.objects[row + i] =
      `${line.slice(0, col)}${cells}${line.slice(col + cells.length)}`;
  });
  return map;
}

/** The one building painted as `rows` (see paintedMap). */
function painted(rows: string[], col: number, row: number): Building {
  const [b] = buildingsOf(paintedMap(rows, col, row));
  return b;
}

/** The home island's patch: a hall 15 by 7, a 3×1 wing in front of either
 * end of its south side. */
const HALL_ROWS = [
  ...Array<string>(7).fill("F".repeat(15)),
  `FFF${".".repeat(9)}FFF`,
];

/** That patch square to the grid north of the middle: x -7 to 8, its front
 * wall at z -23, facing south down the island. */
const northHall = () => painted(HALL_ROWS, MID - 7, MID - 30);

/** The home island's own, wherever it's been moved and turned to. */
const homeHall = () =>
  buildingsOf(mapById("home")).find((b) => b.kind === "hall") as Building;

describe("the Town Hall's plan", () => {
  it("reads the home island's patch as a hall with a wing at either end", () => {
    const plan = hallPlan(homeHall());
    expect([plan.w, plan.d]).toEqual([15, 7]);
    // The wings: three cells wide, a cell further forward, one each end.
    const wings = [...plan.wings].sort((a, b) => a.x0 - b.x0);
    expect(wings).toEqual([
      { x0: -7.5, x1: -4.5, z0: 0, z1: 1 },
      { x0: 4.5, x1: 7.5, z0: 0, z1: 1 },
    ]);
  });

  it("stands three arches between the wings, the door's the widest", () => {
    const { piers, porch } = hallPlan(homeHall());
    expect(piers).toHaveLength(4);
    // Mirrored either side of the door.
    for (let i = 0; i < 2; i++) expect(piers[i]).toBeCloseTo(-piers[3 - i]);
    // The door (1.25 in radius) and its frame show whole through the
    // middle arch.
    expect(piers[2] - piers[1] - HALL_PIER).toBeGreaterThan(2 * (1.25 + 0.2));
    expect(piers[2] - piers[1]).toBeGreaterThan(piers[3] - piers[2]);
    // And the arcade stops at the wings, its end piers against them.
    expect(porch + 0.25).toBeLessThanOrEqual(4.5);
    expect(piers[3] + HALL_PIER / 2).toBeCloseTo(4.5, 9);
  });

  it("blocks the arcade from the wall to the foot of the steps", () => {
    const porch = hallPorch(northHall());
    // In front of the hall's wall (z -23), between the wings: as wide as
    // the arcade and the blocks either side of the steps (x -4 to 5).
    expect(porch.x).toBe(0.5);
    expect(porch.z - porch.halfDepth).toBeCloseTo(-23, 9);
    expect(porch.halfWidth).toBeCloseTo(4.5, 9);
    // Out to the foot of the steps: the arcade's 2.2 and four treads of
    // 0.36 below it, the lowest ending at z -19.36.
    expect(porch.halfDepth * 2).toBeCloseTo(3.64, 9);
    expect(porch.z + porch.halfDepth).toBeCloseTo(-19.36, 9);
  });

  it("lays cobblestone round its steps, turned as it is, and no further", () => {
    for (const turn of [0, 55]) {
      const map = withTurn(
        paintedMap(HALL_ROWS, MID - 7, MID - 30),
        MID - 7,
        MID - 30,
        turn,
      );
      const [b] = buildingsOf(map);
      const porch = hallPorch(b);
      const [fx, fz] = [Math.sin(porch.yaw), Math.cos(porch.yaw)];
      /** `out` past the foot of the steps, `side` along them. */
      const at = (out: number, side: number) =>
        groundBlend(
          map,
          porch.x + fx * (porch.halfDepth + out) + fz * side,
          porch.z + fz * (porch.halfDepth + out) - fx * side,
        );
      expect(at(0.6, 0).cobble).toBeCloseTo(1, 9);
      expect(at(0.6, 0).turn).toBeCloseTo(porch.yaw, 9);
      expect(at(0.6, porch.halfWidth + 0.6).cobble).toBeCloseTo(1, 9);
      expect(at(2.2, 0).grass).toBeCloseTo(1, 9);
      // (Its other side goes on into the warehouse's yard.)
      expect(at(0.6, -porch.halfWidth - 2.2).grass).toBeCloseTo(1, 9);
    }
  });

  it("paves the way from its apron to the warehouse's doors, with no gap", () => {
    const map = withTurn(
      paintedMap(HALL_ROWS, MID - 7, MID - 30),
      MID - 7,
      MID - 30,
      55,
    );
    const [b] = buildingsOf(map);
    const plan = hallPlan(b);
    const { x0, x1, z1 } = warehouseRect(plan);
    const doors = (x0 + x1) / 2;
    const cobbled = (lx: number, lz: number) =>
      groundBlend(map, ...hallPoint(b, plan, lx, lz)).cobble;
    // Along the front of the steps to in front of the doors, then up to them.
    for (let x = 0; x <= doors; x += 0.25) {
      expect(cobbled(x, z1 + 3.5)).toBeCloseTo(1, 9);
    }
    for (let z = z1 + 3.5; z >= z1; z -= 0.25) {
      expect(cobbled(doors, z)).toBeCloseTo(1, 9);
    }
  });

  it("lays a road out to a bridge that lands in front of it, and to no other", () => {
    /** The north hall (its door at x 0.5, its apron out to z -18.16), and
     * across a river to the south of it a brick bridge 2 wide from z -15,
     * its west side at `x`. */
    const bridged = (x: number) => {
      const map = paintedMap(HALL_ROWS, MID - 7, MID - 30);
      for (let row = MID - 15; row < MID - 11; row++) {
        map.terrain[row] = map.terrain[row].replace(/\./g, "~");
        const line = map.objects[row];
        map.objects[row] =
          `${line.slice(0, MID + x)}^^${line.slice(MID + x + 2)}`;
      }
      return map;
    };
    // Between the apron and the bridge's end, far enough from the water
    // to be all dry: the bridge's width of cobblestone, parapets and all.
    const inFront = bridged(0);
    expect(groundBlend(inFront, 1, -17.4).cobble).toBeCloseTo(1, 9);
    expect(groundBlend(inFront, 1 + 1.3, -17.4).cobble).toBeCloseTo(1, 9);
    expect(groundBlend(inFront, 1 + 2.2, -17.4).grass).toBeCloseTo(1, 9);
    // A bridge off past the end of the Hall is no business of its.
    expect(groundBlend(bridged(12), 13, -17.4).grass).toBeCloseTo(1, 9);
  });

  it("roofs the hall between two cross-wings, a stepped gable at each end of theirs", () => {
    const plan = hallPlan(homeHall());
    const [main, ...wings] = hallRoofs(plan);
    // The hall's own: along its length, between the wings' ridges, with no
    // gable of its own (it dies into theirs).
    expect(main.alongX).toBe(true);
    expect([main.rect.x0, main.rect.x1]).toEqual([-6, 6]);
    expect(main.gables).toEqual([false, false]);
    expect(main.rise).toBe(HALL_ROOF_RISE);
    // The wings': front to back, from their fronts through to the hall's
    // back wall, gabled at both ends, their ridges over the hall's.
    expect(wings).toHaveLength(2);
    for (const wing of wings) {
      expect(wing.alongX).toBe(false);
      expect([wing.rect.z0, wing.rect.z1]).toEqual([-7, 1]);
      expect(wing.gables).toEqual([true, true]);
      expect(wing.rise).toBeCloseTo(HALL_ROOF_RISE + HALL_WING_RIDGE_OVER, 9);
    }
    // With no wings, the hall's roof is gabled at its own ends.
    const [plain, ...none] = hallRoofs(
      hallPlan(painted(HALL_ROWS.slice(0, 7), MID - 7, MID - 30)),
    );
    expect(none).toEqual([]);
    expect([plain.rect.x0, plain.rect.x1]).toEqual([-7.5, 7.5]);
    expect(plain.gables).toEqual([true, true]);
  });

  it("puts a clock on each side of the tower, over the roofs", () => {
    const b = northHall();
    const plan = hallPlan(b);
    const clocks = hallClocks(b);
    expect(clocks).toHaveLength(4);
    // The highest ridge: a cross-wing's.
    const ridge =
      b.y +
      HALL_PODIUM +
      HALL_WALL +
      Math.max(...hallRoofs(plan).map((r) => r.rise));
    expect(hallRoofRise(plan.d)).toBe(HALL_ROOF_RISE);
    const [cx, cz] = [plan.x, plan.z - plan.d / 2];
    for (const c of clocks) {
      // On the tower's wall, looking away from its middle…
      const [dx, dz] = [c.x - cx, c.z - cz];
      expect(Math.hypot(dx, dz)).toBeCloseTo(plan.tower, 9);
      expect(dx * Math.sin(c.yaw) + dz * Math.cos(c.yaw)).toBeCloseTo(
        plan.tower,
        9,
      );
      // …the whole face clear of the ridge.
      expect(c.y - c.radius).toBeGreaterThan(ridge);
    }
    // One of them looks south, the way the hall faces.
    expect(clocks.some((c) => Math.cos(c.yaw) > 0.99)).toBe(true);
  });

  it("flies the flag from the top of the tower", () => {
    const b = northHall();
    const plan = hallPlan(b);
    const [x, y, z] = hallFlag(b);
    expect([x, z]).toEqual([plan.x, plan.z - plan.d / 2]);
    expect(y).toBe(b.y + HALL_PODIUM + HALL_FLAG_TOP);
    expect(HALL_FLAG_TOP).toBeGreaterThan(HALL_SPIRE_TOP);
  });

  it("faces the way its door does, wings and all", () => {
    // West of the middle: the door faces east, the wings a cell further
    // east at the north and south ends.
    const rows = Array.from({ length: 15 }, (_, i) =>
      i < 3 || i > 11 ? "FFFFFFFF" : "FFFFFFF",
    );
    const b = painted(rows, MID - 30, MID - 7);
    expect(b.door?.side).toBe("e");
    const plan = hallPlan(b);
    expect([plan.w, plan.d]).toEqual([15, 7]);
    expect(plan.yaw).toBeCloseTo(Math.PI / 2, 9);
    const wings = [...plan.wings].sort((a, b) => a.x0 - b.x0);
    const want = [
      [-7.5, -4.5, 0, 1],
      [4.5, 7.5, 0, 1],
    ];
    wings.forEach((w, i) => {
      [w.x0, w.x1, w.z0, w.z1].forEach((v, k) => {
        expect(v).toBeCloseTo(want[i][k], 9);
      });
    });
    // The arcade's box is turned with it: out to the east of the wall.
    const porch = hallPorch(b);
    expect(porch.yaw).toBeCloseTo(Math.PI / 2, 9);
    expect(porch.x - porch.halfDepth).toBeCloseTo(plan.x, 9);
    expect(porch.z).toBeCloseTo(plan.z, 9);
  });

  it("faces the way its wings stand out, whichever way town is", () => {
    // Far to the west and a little north, where town is more east of it
    // than south: its front is still its wings' side, not its east end.
    const b = painted(HALL_ROWS, MID - 35, MID - 27);
    expect(b.door?.side).toBe("s");
    expect(hallPlan(b).wings.map((w) => [w.z0, w.z1])).toEqual([
      [0, 1],
      [0, 1],
    ]);
    // Painted with no wings, a long side: never the end nearest town.
    const plain = painted(HALL_ROWS.slice(0, 7), MID - 35, MID - 27);
    expect(plain.door?.side).toBe("s");
  });

  it("looks where it's turned to in the editor", () => {
    // That hall on the west bank, turned 40° toward the east: its arcade
    // is out to the south-east of its tower, a clock looking the same way.
    const map = withTurn(
      paintedMap(HALL_ROWS, MID - 35, MID - 27),
      MID - 35,
      MID - 27,
      40,
    );
    const [b] = buildingsOf(map);
    const turn = (40 * Math.PI) / 180;
    const [fx, , fz] = hallFlag(b);
    const porch = hallPorch(b);
    const out = Math.hypot(porch.x - fx, porch.z - fz);
    expect((porch.x - fx) / out).toBeCloseTo(Math.sin(turn), 9);
    expect((porch.z - fz) / out).toBeCloseTo(Math.cos(turn), 9);
    expect(porch.yaw).toBeCloseTo(turn, 9);
    expect(hallClocks(b)[0].yaw).toBeCloseTo(turn, 9);
  });

  it("shrinks to fit a small patch", () => {
    // Seven cells of front: one arch round the door, and a smaller tower
    // on a hall only four deep.
    const small = hallPlan(
      painted(Array(4).fill("FFFFFFF"), MID - 3, MID - 20),
    );
    expect(small.piers).toHaveLength(2);
    expect(small.piers[1] + HALL_PIER / 2).toBeLessThan(small.w / 2);
    expect(small.scale).toBeLessThan(1);
    expect(small.tower).toBeLessThan(Math.min(small.w, small.d) / 2);
    // Even one cell is a (very small) Town Hall: no room for an arch.
    const tiny = hallPlan(painted(["F"], MID, MID - 20));
    expect(tiny.piers).toEqual([]);
    expect(tiny.tower).toBeGreaterThan(0);
    expect(tiny.wings).toEqual([]);
  });
});
