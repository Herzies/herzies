import { WAREHOUSE_COUNTER, WAREHOUSE_DOOR } from "./townHallPlan";

// The band warehouse (BandWarehouse.tsx) as the app around the Town needs
// it, without three.js: whether a herzie stands close enough to open it.
// Its window is WarehousePanel.

/** How far out in front of its doorway its prompt is there, and how far to
 * either side of the doorway. */
export const WAREHOUSE_REACH = 2.2;
const WAREHOUSE_BESIDE = 0.5;

/** Whether (x, z) is at the warehouse's doorway (`warehouse`: the middle of
 * it, and which way it faces): in front of its open doors, or in through
 * them as far as the counter. Not from behind it or round its sides. */
export function warehouseNear(
  warehouse: { x: number; z: number; yaw: number },
  x: number,
  z: number,
): boolean {
  const [dx, dz] = [x - warehouse.x, z - warehouse.z];
  const [sin, cos] = [Math.sin(warehouse.yaw), Math.cos(warehouse.yaw)];
  // Along its front, and out from it (it looks along (sin, cos)).
  const along = Math.abs(dx * cos - dz * sin);
  const out = dx * sin + dz * cos;
  return (
    along < WAREHOUSE_DOOR + WAREHOUSE_BESIDE &&
    out > -WAREHOUSE_COUNTER &&
    out < WAREHOUSE_REACH
  );
}
