import { describe, expect, it } from "vitest";
import { glowsOf, lightPools, nearestFades } from "./Lamps";
import { mapById, TOWN_MAPS_LOCAL } from "./maps";

describe("hand-over between the nearest lights", () => {
  it("shows fully when well nearer than the next light", () => {
    expect(nearestFades([1, 2, 3, 9], 3, 2)).toEqual([1, 1, 1]);
  });

  it("fades the farthest out as the next light comes as near", () => {
    const [, , last] = nearestFades([1, 2, 5, 6], 3, 2);
    expect(last).toBeCloseTo(0.5, 9);
    // Level with it: the swap shows neither.
    expect(nearestFades([1, 2, 5, 5], 3, 2)[2]).toBe(0);
  });

  it("shows fully when there's no light to hand over to", () => {
    expect(nearestFades([1, 4], 3, 2)).toEqual([1, 1]);
  });
});

describe("light pools", () => {
  it("lights as many lamps and windows on every island in the sky", () => {
    const sky = [...TOWN_MAPS_LOCAL.values()].filter((m) => !m.room && !m.ship);
    expect(sky.length).toBeGreaterThan(1);
    const pools = sky.map((m) => lightPools(m));
    for (const p of pools) expect(p).toEqual(pools[0]);
    // Only the nearest: fewer than the island with the most has.
    const most = Math.max(
      ...sky.map((m) => glowsOf(m).filter((g) => !g.out).length),
    );
    expect(pools[0].lamps).toBeLessThan(most);
  });

  it("leaves a room its own lights", () => {
    const cave = mapById("bossroom");
    const glows = glowsOf(cave);
    const lamps = glows.filter((g) => !g.out).length;
    expect(lightPools(cave, glows)).toEqual({
      lamps,
      windows: glows.length - lamps,
    });
  });

  it("keeps a light for every lamp and window when told to", () => {
    for (const m of TOWN_MAPS_LOCAL.values()) {
      const glows = glowsOf(m);
      const { lamps, windows } = lightPools(m, glows, true);
      expect(lamps + windows).toBe(glows.length);
    }
  });
});
