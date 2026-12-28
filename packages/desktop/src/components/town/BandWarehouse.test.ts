import { describe, expect, it } from "vitest";
import { bandWarehouseOf, SOLIDS } from "./BandWarehouse";
import {
  type Building,
  buildingsOf,
  emptyMap,
  inFromRim,
  MAP_SIZE,
  type TownMap,
  withTurn,
} from "./map";
import { mapById } from "./maps";
import {
  hallPlan,
  hallPoint,
  hallPorch,
  hallYard,
  WAREHOUSE_COUNTER,
  warehouseRect,
} from "./townHallPlan";
import { warehouseNear } from "./warehouseSpot";

const MID = MAP_SIZE / 2;
/** How wide a herzie is, half of it. */
const HERZIE = 0.55;

/** A map with a 15×7 Town Hall north of the middle, a 3×1 wing in front of
 * either end: x -7 to 8, its front wall at z -23, facing south. */
function withHall(): TownMap {
  const map = emptyMap();
  const rows = [...Array<string>(7).fill("F".repeat(15)), "FFF.........FFF"];
  rows.forEach((cells, i) => {
    const r = MID - 30 + i;
    const line = map.objects[r];
    map.objects[r] =
      `${line.slice(0, MID - 7)}${cells}${line.slice(MID - 7 + 15)}`;
  });
  return map;
}

const hallOf = (map: TownMap) =>
  buildingsOf(map).find((b) => b.kind === "hall") as Building;

/** Whether a herzie standing at (x, z), in the warehouse's own frame, would
 * be in anything solid there. */
const blocked = (x: number, z: number) =>
  SOLIDS.some((k) => {
    const [c, s] = [Math.cos(k.yaw), Math.sin(k.yaw)];
    const [dx, dz] = [x - k.x, z - k.z];
    const along = Math.abs(dx * c - dz * s) - k.halfWidth;
    const out = Math.abs(dx * s + dz * c) - k.halfDepth;
    return Math.hypot(Math.max(along, 0), Math.max(out, 0)) < HERZIE;
  });

describe("the band warehouse", () => {
  it("is nowhere without a Town Hall", () => {
    expect(bandWarehouseOf(emptyMap())).toBeNull();
    expect(bandWarehouseOf(mapById("wilds"))).toBeNull();
  });

  it("stands against the hall's right-hand end, facing the way it does", () => {
    const at = bandWarehouseOf(withHall());
    // The hall's east wall is at x 8: the doorway's in the middle of the 6
    // past it, a little behind the hall's front.
    expect(at?.x).toBeCloseTo(11, 9);
    expect(at?.z).toBeCloseTo(-23.25, 9);
    expect(at?.yaw).toBeCloseTo(0, 9);
  });

  it("turns with a hall turned in the editor", () => {
    const map = withTurn(withHall(), MID - 7, MID - 30, 90);
    const at = bandWarehouseOf(map);
    // Facing east now; the hall's right-hand end is its north one.
    expect(at?.yaw).toBeCloseTo(Math.PI / 2, 9);
    expect(at?.z).toBeLessThan(hallOf(map).pivot[1] - 7.5);
  });

  it("has all its walls on the Town Hall's island", () => {
    const map = mapById("home");
    const hall = hallOf(map);
    const plan = hallPlan(hall);
    const r = warehouseRect(plan);
    for (const lx of [r.x0, r.x1]) {
      for (const lz of [r.z0, r.z1]) {
        const [x, z] = hallPoint(hall, plan, lx, lz);
        // Clear of the edge by its eaves and a bit of grass.
        expect(inFromRim(map, x, z)).toBeGreaterThan(0.8);
      }
    }
  });

  it("can be walked up to, along the yard and in as far as the counter", () => {
    const map = mapById("home");
    const hall = hallOf(map);
    const yard = hallYard(hall).rect;
    const front = warehouseRect(hallPlan(hall));
    const mid = (front.x0 + front.x1) / 2;
    // From the hall's apron, along the yard…
    const z = 3.1;
    expect(front.z1 + z).toBeLessThan(yard.z1);
    for (let x = yard.x0 - mid; x <= 0; x += 0.1) {
      expect(blocked(x, z)).toBe(false);
    }
    // …clear of the hall's own steps…
    expect(yard.x0).toBeGreaterThan(hallPorch(hall).halfWidth);
    // …then in through the doors, and no further than the counter.
    for (let d = z; d > HERZIE - WAREHOUSE_COUNTER + 0.05; d -= 0.1) {
      expect(blocked(0, d)).toBe(false);
    }
    expect(blocked(0, -WAREHOUSE_COUNTER)).toBe(true);
  });

  it("opens at its doors, not from behind it", () => {
    const map = mapById("home");
    const at = bandWarehouseOf(map);
    if (!at) throw new Error("no warehouse");
    const [s, c] = [Math.sin(at.yaw), Math.cos(at.yaw)];
    expect(warehouseNear(at, at.x + s * 1.2, at.z + c * 1.2)).toBe(true);
    expect(warehouseNear(at, at.x - s * 6.2, at.z - c * 6.2)).toBe(false);
  });
});
