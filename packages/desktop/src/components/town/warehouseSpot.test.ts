import { describe, expect, it } from "vitest";
import { WAREHOUSE_COUNTER, WAREHOUSE_DEPTH } from "./townHallPlan";
import { WAREHOUSE_REACH, warehouseNear } from "./warehouseSpot";

describe("warehouseNear", () => {
  // Its doorway's middle at (10, 20), facing south (+z).
  const south = { x: 10, z: 20, yaw: 0 };

  it("reaches from in front of its doors, and in as far as the counter", () => {
    expect(warehouseNear(south, 10, 21.5)).toBe(true);
    expect(warehouseNear(south, 11.2, 21)).toBe(true);
    expect(warehouseNear(south, 10, 20 - WAREHOUSE_COUNTER + 0.6)).toBe(true);
    expect(warehouseNear(south, 10, 20 + WAREHOUSE_REACH + 0.1)).toBe(false);
  });

  it("doesn't reach from behind it or round its sides", () => {
    expect(warehouseNear(south, 10, 20 - WAREHOUSE_DEPTH - 0.6)).toBe(false);
    expect(warehouseNear(south, 14, 19)).toBe(false);
    expect(warehouseNear(south, 6, 20.5)).toBe(false);
  });

  it("turns with it", () => {
    // Facing east (+x).
    const east = { x: 10, z: 20, yaw: Math.PI / 2 };
    expect(warehouseNear(east, 11.5, 20)).toBe(true);
    expect(warehouseNear(east, 8.5, 20.5)).toBe(true);
    expect(warehouseNear(east, 10, 22.5)).toBe(false);
    expect(warehouseNear(east, 4, 20)).toBe(false);
  });
});
