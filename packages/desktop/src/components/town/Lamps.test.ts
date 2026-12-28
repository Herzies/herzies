import { describe, expect, it } from "vitest";
import { castersOn, glowsOf, shadowFade } from "./Lamps";
import { mapById, TOWN_MAPS_LOCAL } from "./maps";

describe("a lamp's shadow, handed over to the next one along", () => {
  it("is full while the next one is well further off", () => {
    expect(shadowFade(3, 9)).toBe(1);
  });

  it("fades as the next one comes as near", () => {
    expect(shadowFade(5, 6)).toBeCloseTo(0.5, 9);
    // Level with it: the swap shows neither.
    expect(shadowFade(5, 5)).toBe(0);
  });

  it("is full with none to hand over to", () => {
    expect(shadowFade(4)).toBe(1);
  });
});

describe("lights that cast shadows", () => {
  it("are as many on every island in the sky, so none recompiles the rest", () => {
    const sky = [...TOWN_MAPS_LOCAL.values()].filter((m) => !m.room && !m.ship);
    expect(sky.length).toBeGreaterThan(1);
    for (const m of sky) expect(castersOn(m)).toEqual(castersOn(sky[0]));
  });

  it("are no more in a room than it has use for", () => {
    const cave = mapById("bossroom");
    const windows = glowsOf(cave).filter((g) => g.aim).length;
    const casters = castersOn(cave);
    expect(casters.windows).toBeLessThanOrEqual(windows);
    expect(casters.lamps).toBeLessThanOrEqual(glowsOf(cave).length - windows);
    expect(casters.lamps).toBeGreaterThan(0);
  });
});
