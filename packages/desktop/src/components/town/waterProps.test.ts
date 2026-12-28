import { describe, expect, it } from "vitest";
import { groundBlend } from "./groundBlend";
import { emptyMap, groundHeight, MAP_SIZE, type TownMap } from "./map";
import { SURFACE } from "./Water";
import { BOAT_HALF, boatPlace } from "./waterProps";

const MID = MAP_SIZE / 2;

/** An island with these rows of water ("~") round its middle. */
function watered(rows: string[]): TownMap {
  const map = emptyMap();
  const top = MID - Math.floor(rows.length / 2);
  for (const [i, row] of rows.entries()) {
    const left = MID - Math.floor(row.length / 2);
    const line = map.terrain[top + i];
    map.terrain[top + i] =
      line.slice(0, left) + row + line.slice(left + row.length);
  }
  return map;
}

/** Whether the bed's under the surface at a point: it's wet there. */
const wet = (map: TownMap, x: number, z: number) =>
  groundHeight(groundBlend(map, x, z).wet) < SURFACE;

const STREAM = Array.from({ length: 11 }, () => "~~~");

describe("the rowing boat", () => {
  it("lies along a stream it wouldn't fit across, afloat from end to end", () => {
    const map = watered(STREAM);
    const at = boatPlace(map, MID, MID);
    for (const end of [-1, 1]) {
      const x = at.x + Math.sin(at.yaw) * BOAT_HALF.length * end * 0.9;
      const z = at.z + Math.cos(at.yaw) * BOAT_HALF.length * end * 0.9;
      expect(wet(map, x, z)).toBe(true);
    }
  });
});
