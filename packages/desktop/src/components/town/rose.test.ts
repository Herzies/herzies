import { LIL_PRINCE_KEY } from "@herzies/shared";
import { describe, expect, it } from "vitest";
import { parseMap, worldRadius } from "./map";
import homeMap from "./maps/home.json";
import { standable } from "./roam";
import { roseSpot } from "./rose";

describe("the Lil Prince's rose", () => {
  const map = parseMap(homeMap);
  const beside = (at: { x: number; z: number }) => {
    const rose = roseSpot(at, map);
    return { rose, far: Math.hypot(rose.x - at.x, rose.z - at.z) };
  };

  it("grows on open ground beside him, clear of where he stands", () => {
    const [x, z] = map.spots[LIL_PRINCE_KEY];
    const { rose, far } = beside({ x, z });
    expect(standable(map, rose.x, rose.z)).toBe(true);
    expect(far).toBeGreaterThan(1);
    expect(far).toBeLessThan(2);
  });

  it("goes where he goes", () => {
    for (const [x, z] of Object.values(map.spots)) {
      expect(beside({ x, z }).far).toBeLessThan(2);
    }
  });

  it("takes another side of him rather than grow where nothing can", () => {
    // Somewhere he could stand with his right hand to something in the way
    // (water, a rock, a ledge) and open ground elsewhere round him.
    const reach = Math.floor(worldRadius(map));
    let moved = 0;
    for (let x = -reach; x <= reach; x += 0.5) {
      for (let z = -reach; z <= reach; z += 0.5) {
        if (!standable(map, x, z)) continue;
        const first = roseSpot({ x, z });
        if (standable(map, first.x, first.z)) continue;
        const { rose } = beside({ x, z });
        if (rose.x === first.x && rose.z === first.z) continue;
        expect(standable(map, rose.x, rose.z)).toBe(true);
        moved++;
      }
    }
    expect(moved).toBeGreaterThan(0);
  });
});
