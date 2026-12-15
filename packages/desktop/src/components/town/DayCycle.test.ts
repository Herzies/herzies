import { describe, expect, it } from "vitest";
import {
  dayLook,
  SUNRISE,
  SUNSET,
  skyLights,
  solarHours,
  sunTimes,
} from "./DayCycle";

describe("day cycle", () => {
  it("is night at midnight and day at noon", () => {
    expect(dayLook(0).night).toBe(1);
    expect(dayLook(12).night).toBe(0);
    expect(dayLook(12).windows).toBe(0);
    expect(dayLook(23).windows).toBe(1);
  });

  it("is brighter by day than by night", () => {
    expect(dayLook(12).hemiIntensity).toBeGreaterThan(dayLook(0).hemiIntensity);
    expect(
      dayLook(12).skyHorizon.getHSL({ h: 0, s: 0, l: 0 }).l,
    ).toBeGreaterThan(dayLook(0).skyHorizon.getHSL({ h: 0, s: 0, l: 0 }).l);
  });

  it("wraps round midnight smoothly", () => {
    const before = dayLook(23.99);
    const after = dayLook(0.01);
    const gap = (a: typeof before.skyTop, b: typeof after.skyTop) =>
      Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
    expect(gap(before.skyTop, after.skyTop)).toBeLessThan(0.01);
    expect(Math.abs(before.night - after.night)).toBeLessThan(0.01);
    expect(dayLook(24 + 12)).toEqual(dayLook(12));
    expect(dayLook(-12)).toEqual(dayLook(12));
  });

  it("hazes the day, and leaves the night clear for the lamps", () => {
    expect(dayLook(12).haze).toBe(1);
    expect(dayLook(0).haze).toBe(0);
    expect(dayLook(19).haze).toBeGreaterThan(0);
    expect(dayLook(19).haze).toBeLessThan(1);
  });

  it("keeps the sky's fill well under the sun by day", () => {
    const noon = dayLook(12);
    expect(noon.hemiIntensity / noon.sunIntensity).toBeLessThan(0.6);
  });

  it("changes gradually between keyframes", () => {
    const a = dayLook(18).night;
    const b = dayLook(18.1).night;
    expect(Math.abs(a - b)).toBeLessThan(0.05);
  });
});

describe("sun and moon", () => {
  it("has the sun up by day and the moon up by night", () => {
    expect(skyLights(12.5).sun.y).toBeGreaterThan(0.8);
    expect(skyLights(0.5).sun.y).toBeLessThan(-0.8);
    // The moon rides low, but up.
    expect(skyLights(0.5).moon.y).toBeGreaterThan(0.15);
    expect(skyLights(0.5).moon.y).toBeLessThan(0.25);
    expect(skyLights(12.5).moon.y).toBeLessThan(0);
    expect(Math.abs(skyLights(SUNRISE).sun.y)).toBeLessThan(1e-9);
    expect(Math.abs(skyLights(SUNSET).sun.y)).toBeLessThan(1e-9);
    // Rises in the east, sets in the west.
    expect(skyLights(SUNRISE + 0.5).sun.x).toBeGreaterThan(0);
    expect(skyLights(SUNSET - 0.5).sun.x).toBeLessThan(0);
  });

  it("keeps every direction unit length", () => {
    for (let h = 0; h < 24; h += 0.37) {
      const s = skyLights(h);
      for (const v of [s.sun, s.moon, s.light, s.herzie]) {
        expect(v.length()).toBeCloseTo(1, 9);
      }
    }
  });

  it("moves smoothly, and fades the light where it switches", () => {
    for (let h = 0; h < 24; h += 0.05) {
      const a = skyLights(h);
      const b = skyLights(h + 0.05);
      expect(a.sun.distanceTo(b.sun)).toBeLessThan(0.03);
      expect(Math.abs(a.strength - b.strength)).toBeLessThan(0.1);
      // The light jumps only while it is faded out.
      if (a.light.distanceTo(b.light) > 0.03) {
        expect(Math.max(a.strength, b.strength)).toBe(0);
      }
    }
    expect(skyLights(23.99).sun.distanceTo(skyLights(0.01).sun)).toBeLessThan(
      0.01,
    );
  });

  it("never lets the light graze, and keeps the herzies' light mid-high", () => {
    for (let h = 0; h < 24; h += 0.25) {
      const s = skyLights(h);
      expect(s.light.y).toBeGreaterThanOrEqual(
        Math.sin((12 * Math.PI) / 180) - 1e-9,
      );
      expect(s.herzie.y).toBeGreaterThanOrEqual(
        Math.sin((25 * Math.PI) / 180) - 1e-9,
      );
      expect(s.herzie.y).toBeLessThanOrEqual(
        Math.sin((60 * Math.PI) / 180) + 1e-9,
      );
    }
  });
});

describe("the seasons' days", () => {
  const MIDWINTER = 354.5;
  const MIDSUMMER = 171.5;
  const EQUINOX = 80.25;
  const sunUp = (h: number, day: number) =>
    skyLights(solarHours(h, day)).sun.y > 0;

  it("sets the sun early in winter and late in summer", () => {
    const winter = sunTimes(MIDWINTER);
    const summer = sunTimes(MIDSUMMER);
    expect(winter.set).toBeGreaterThan(16.5);
    expect(winter.set).toBeLessThan(17);
    expect(summer.set).toBeGreaterThan(20);
    // At five it's dark in midwinter, light in summer and at the equinox.
    expect(sunUp(17, MIDWINTER)).toBe(false);
    expect(sunUp(17, MIDSUMMER)).toBe(true);
    expect(sunUp(17, EQUINOX)).toBe(true);
    // And it's later light in the morning in winter.
    expect(sunUp(8, MIDWINTER)).toBe(false);
    expect(sunUp(8, MIDSUMMER)).toBe(true);
  });

  it("keeps the clock as it was at the equinox", () => {
    for (let h = 0; h < 24; h += 0.5)
      expect(solarHours(h, EQUINOX)).toBeCloseTo(h + (h < SUNRISE ? 24 : 0), 1);
  });

  it("runs on without a jump through the day and night", () => {
    for (const day of [MIDWINTER, MIDSUMMER, EQUINOX]) {
      for (let h = 0; h < 24; h += 0.05) {
        let step = solarHours(h + 0.05, day) - solarHours(h, day);
        step -= Math.round(step / 24) * 24;
        expect(step).toBeGreaterThan(0);
        expect(step).toBeLessThan(0.1);
      }
    }
  });
});

describe("herzies' light", () => {
  const lum = (c: { r: number; g: number; b: number }) =>
    0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  /** The world's own light, roughly: sky plus sun or moon. */
  const world = (h: number) => {
    const l = dayLook(h);
    return (
      l.hemiIntensity * lum(l.hemiSky) +
      l.sunIntensity * skyLights(h).strength * lum(l.sun)
    );
  };

  it("is full by day, and dims with the world at night", () => {
    expect(lum(dayLook(12).herzieLight)).toBeGreaterThan(0.9);
    for (const h of [20, 21.4, 23, 2, 5]) {
      const ratio = lum(dayLook(h).herzieLight) / world(h);
      const noon = lum(dayLook(12).herzieLight) / world(12);
      // (Below 1 where the tint is blue: blue light is dimmer to the eye.)
      expect(ratio / noon).toBeGreaterThan(0.35);
      expect(ratio / noon).toBeLessThan(1.6);
    }
  });
});
