import { describe, expect, it } from "vitest";
import { buntingOf } from "./Bunting";
import { crystalNear, crystalsOf } from "./Crystal";
import {
  type CrystalCue,
  type CrystalMotion,
  crystalLightLevel,
  restingCrystal,
  stepCrystal,
} from "./crystalMotion";
import { HOME_MAP, TOWN_MAPS_LOCAL } from "./maps";
import { standable } from "./roam";

/** A herzie's own radius (its collider, see Player). */
const HERZIE_R = 0.55;

describe.each([
  ["in the square", "home"],
  ["by the Wilds' camp", "wilds"],
] as const)("the Crystal %s", (_, id) => {
  const map = TOWN_MAPS_LOCAL.get(id);
  if (!map) throw new Error(`no map ${id}`);
  const spots = crystalsOf(map);
  const [spot] = spots;

  it("can be reached from every side, before its plinth stops you", () => {
    // Standing right against it, and with room to spare before that.
    for (const out of [spot.foot + HERZIE_R, spot.foot + HERZIE_R + 1])
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const x = spot.x + Math.sin(a) * out;
        const z = spot.z + Math.cos(a) * out;
        expect(crystalNear(spots, x, z)).toBe(spot);
        expect(standable(map, x, z), `${x}, ${z}`).toBe(true);
      }
  });

  it("isn't in the way of what's just past its reach", () => {
    expect(crystalNear(spots, spot.x + spot.reach + 0.01, spot.z)).toBe(null);
  });
});

it("has no bunting strung through Town's, diamonds thrown out and all", () => {
  const [spot] = crystalsOf(HOME_MAP);
  for (const { from, to } of buntingOf(HOME_MAP))
    for (let t = 0; t <= 1; t += 0.02) {
      const x = from[0] + (to[0] - from[0]) * t;
      const z = from[2] + (to[2] - from[2]) * t;
      expect(Math.hypot(x - spot.x, z - spot.z)).toBeGreaterThan(4);
    }
});

describe("how the Crystal moves", () => {
  const cue = (over: Partial<CrystalCue> = {}): CrystalCue => ({
    charge: 1,
    awake: true,
    burstAt: -100,
    now: 0,
    cast: null,
    ...over,
  });
  /** Runs it from `now` for `seconds`, `each` seeing every frame. */
  const run = (
    m: CrystalMotion,
    c: CrystalCue,
    seconds: number,
    fps = 60,
    each?: () => void,
  ) => {
    for (let i = 0; i < seconds * fps; i++) {
      c.now += 1 / fps;
      stepCrystal(m, c, 1 / fps);
      each?.();
    }
  };
  const full = () => {
    const m = restingCrystal();
    const c = cue();
    run(m, c, 5);
    return { m, c };
  };

  it("draws in for the cast, flies out as it goes off, and settles", () => {
    const { m, c } = full();
    c.cast = 1;
    run(m, c, 1.5);
    expect(m.reach).toBeLessThan(-0.8);
    c.cast = null;
    c.charge = 0;
    c.burstAt = c.now;
    let most = 0;
    run(m, c, 0.5, 60, () => {
      most = Math.max(most, m.reach);
    });
    expect(most).toBeGreaterThan(0.8);
    run(m, c, 4);
    expect(Math.abs(m.reach)).toBeLessThan(0.02);
    expect(m.charge).toBeLessThan(0.01);
  });

  it("goes off full, though the attune emptied it", () => {
    const { m, c } = full();
    c.charge = 0;
    c.burstAt = c.now;
    run(m, c, 0.1);
    expect(m.charge).toBeGreaterThan(0.95);
  });

  it("goes back to rest when the cast is broken off", () => {
    const { m, c } = full();
    c.cast = 0.7;
    run(m, c, 0.5);
    c.cast = null;
    run(m, c, 4);
    expect(Math.abs(m.reach)).toBeLessThan(0.02);
  });

  it("doesn't fly apart on slow frames", () => {
    const { m, c } = full();
    c.burstAt = c.now;
    let most = 0;
    run(m, c, 6, 4, () => {
      most = Math.max(most, Math.abs(m.reach));
    });
    expect(most).toBeLessThan(2.5);
    expect(Math.abs(m.reach)).toBeLessThan(0.1);
  });

  it("isn't thrown for an attune that went off while nobody looked", () => {
    const m = restingCrystal();
    const c = cue({ now: 100, burstAt: 90 });
    run(m, c, 1);
    expect(m.reach).toBe(0);
  });

  it("gives no light while it's switched off", () => {
    const m = restingCrystal();
    run(m, cue({ awake: false, charge: 0 }), 2);
    expect(crystalLightLevel(m)).toBe(0);
  });
});
