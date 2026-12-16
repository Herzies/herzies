import { describe, expect, it } from "vitest";
import {
  createWaterSim,
  DEFAULT_WATER_CONFIG,
  levelFor,
  reframeWater,
  stepWater,
  volumeBelow,
  type WaterSim,
  waterSurface,
} from "./water-physics.js";

type V3 = [number, number, number];

const G = DEFAULT_WATER_CONFIG.gravity;
const RADIUS = 0.45;

/** Steps `sim` from `from` to `to` seconds, its container where `at` has
 * it, and returns what `watch` saw at each step. */
function run<T>(
  sim: WaterSim,
  from: number,
  to: number,
  at: (t: number) => V3,
  watch: (sim: WaterSim, t: number) => T,
  options: { dt?: number; turnRate?: (t: number) => number } = {},
): T[] {
  const { dt = 1 / 60, turnRate = () => 0 } = options;
  const seen: T[] = [];
  const steps = Math.round((to - from) / dt);
  for (let i = 1; i <= steps; i++) {
    const t = from + i * dt;
    stepWater(sim, dt, {
      position: at(t),
      turnRate: turnRate(t),
      radius: RADIUS,
    });
    seen.push(watch(sim, t));
  }
  return seen;
}

const still = (): V3 => [0, 0, 0];
/** Standing till 0.5 s, then walking along x till 3 s, then standing. */
const walk = (t: number): V3 => [
  4.5 * (Math.min(t, 3) - Math.min(t, 0.5)),
  0,
  0,
];
/** A herzie's jump at 1 s: up at 9.44 units a second, under gravity. */
const AIR = (2 * 9.44) / G;
const jump = (t: number): V3 => {
  const u = t - 1;
  return [0, u > 0 && u < AIR ? 9.44 * u - 0.5 * G * u * u : 0, 0];
};

describe("water physics", () => {
  it("lies level and glassy in a herzie standing still", () => {
    const sim = createWaterSim();
    run(sim, 0, 3, still, () => 0);
    expect(sim.slope).toEqual([0, 0]);
    expect(sim.dish).toBe(0);
    expect(sim.agitation).toBe(0);
  });

  it("piles up behind as it sets off, runs on forward as it stops, and settles", () => {
    const sim = createWaterSim();
    const slopes = run(sim, 0, 8, walk, (s, t) => [t, s.slope[0]]);
    const between = (a: number, b: number) =>
      slopes.filter(([t]) => t > a && t <= b).map(([, s]) => s);
    // Setting off along +x: higher behind, so it falls away along x.
    expect(Math.min(...between(0.5, 0.9))).toBeLessThan(-0.1);
    // Then it rocks back the other way, less each time, as it settles to
    // the walk.
    expect(Math.max(...between(0.5, 1.4))).toBeGreaterThan(0.03);
    for (const s of between(2.7, 3)) expect(Math.abs(s)).toBeLessThan(0.05);
    // Stopping: it runs on, higher in front.
    expect(Math.max(...between(3, 3.4))).toBeGreaterThan(0.1);
    for (const s of between(7, 8)) expect(Math.abs(s)).toBeLessThan(0.01);
    expect(sim.slope[1]).toBe(0);
  });

  it("isn't thrown by being put somewhere else", () => {
    const sim = createWaterSim();
    run(
      sim,
      0,
      2,
      (t) => (t > 1 ? [500, 20, -300] : [0, 0, 0]),
      () => 0,
    );
    expect(sim.slope).toEqual([0, 0]);
    expect(sim.dish).toBe(0);
    expect(sim.agitation).toBe(0);
  });

  it("isn't thrown by a herzie that's already walking when it's first seen", () => {
    const sim = createWaterSim();
    const steep = run(
      sim,
      0,
      2,
      (t) => [4.5 * t, 0, 2 * t],
      (s) => Math.hypot(...s.slope),
    );
    expect(Math.max(...steep)).toBeLessThan(1e-6);
    expect(sim.agitation).toBe(0);
  });

  it("humps in a fall, is thrown up the walls by the landing, and calms", () => {
    const sim = createWaterSim();
    const dish = run(sim, 0, 9, jump, (s, t) => [t, s.dish]);
    const between = (a: number, b: number) =>
      dish.filter(([t]) => t > a && t <= b).map(([, d]) => d);
    const landed = 1 + AIR;
    // Falling, nothing holds it level: the middle floats up.
    expect(Math.min(...between(landed - 0.1, landed))).toBeLessThan(-0.05);
    // Landed, the rim is thrown up, then the middle after it.
    expect(Math.max(...between(landed, landed + 0.3))).toBeGreaterThan(0.2);
    expect(Math.min(...between(landed + 0.2, landed + 0.6))).toBeLessThan(
      -0.05,
    );
    for (const d of between(8, 9)) expect(Math.abs(d)).toBeLessThan(0.01);
    expect(sim.agitation).toBeLessThan(0.05);
  });

  it("is churned up by a jump far more than by a walk", () => {
    const walked = createWaterSim();
    const walking = run(walked, 0, 3, walk, (s) => s.agitation);
    const jumped = createWaterSim();
    const jumping = run(jumped, 0, 2, jump, (s) => s.agitation);
    expect(Math.max(...jumping)).toBeGreaterThan(0.5);
    expect(Math.max(...jumping)).toBeGreaterThan(2 * Math.max(...walking));
  });

  it("is hollowed by a spin, as a turning bucket's water is, and fills in after", () => {
    const sim = createWaterSim();
    const turnRate = (t: number) => (t <= 3 ? 8 : 0);
    run(sim, 0, 3, still, () => 0, { turnRate });
    // Rim over middle by ω²r²/2g, in radii.
    const hollow = (8 * 8 * RADIUS) / (2 * G);
    expect(sim.dish).toBeGreaterThan(hollow * 0.9);
    expect(sim.dish).toBeLessThan(hollow * 1.1);
    run(sim, 3, 8, still, () => 0, { turnRate });
    expect(Math.abs(sim.dish)).toBeLessThan(0.01);
  });

  it("sloshes the same whatever the frame rate", () => {
    // Moments both rates have a frame on, in 720ths of a second.
    const at = [1, 1.5, 2].map((t) => t * 720);
    const slow = createWaterSim();
    const fast = createWaterSim();
    const a = run(slow, 0, 2, walk, (s) => s.slope[0], { dt: 1 / 30 });
    const b = run(fast, 0, 2, walk, (s) => s.slope[0], { dt: 1 / 144 });
    for (const tick of at) {
      expect(a[tick / 24 - 1]).toBeCloseTo(b[tick / 5 - 1], 1);
    }
  });

  it("never shows more than its limits, and can still settle, however it's thrown about", () => {
    const sim = createWaterSim();
    const { maxSlope, maxDish } = DEFAULT_WATER_CONFIG;
    run(
      sim,
      0,
      10,
      (t) => [
        Math.sin(t * 37) * 9,
        Math.abs(Math.sin(t * 23)) * 6,
        Math.cos(t * 51) * 9,
      ],
      (s) => {
        const shown = waterSurface(s);
        expect(Math.hypot(shown.slopeX, shown.slopeZ)).toBeLessThanOrEqual(
          maxSlope,
        );
        expect(Math.abs(shown.dish)).toBeLessThanOrEqual(maxDish);
        expect(shown.agitation).toBeGreaterThanOrEqual(0);
        expect(shown.agitation).toBeLessThanOrEqual(1);
        return 0;
      },
      { dt: 1 / 20, turnRate: (t) => Math.sin(t * 13) * 60 },
    );
    run(sim, 10, 22, still, () => 0);
    const shown = waterSurface(sim);
    expect(Math.hypot(shown.slopeX, shown.slopeZ)).toBeLessThan(0.01);
    expect(Math.abs(shown.dish)).toBeLessThan(0.01);
    expect(shown.agitation).toBeLessThan(0.01);
  });

  it("turns its tilt with its frame, and isn't thrown by the change", () => {
    const sim = createWaterSim();
    run(sim, 0, 0.7, walk, () => 0);
    const [x, z] = sim.slope;
    const before = sim.agitation;
    expect(z).toBe(0);
    // Axes a quarter turn on: what fell away along x falls away along −z.
    reframeWater(sim, Math.PI / 2);
    expect(sim.slope[0]).toBeCloseTo(0, 10);
    expect(sim.slope[1]).toBeCloseTo(-x, 10);
    stepWater(sim, 1 / 60, {
      position: [40, 3, -70],
      turnRate: 0,
      radius: RADIUS,
    });
    expect(sim.agitation).toBeLessThanOrEqual(before);
  });
});

describe("water level", () => {
  // A herzie's worth of parts: a head on a body, arms, legs.
  const body = [
    [0, 1.1, 0, 0.56],
    [0, 0.55, 0, 0.5],
    [-0.58, 0.5, 0, 0.17],
    [0.58, 0.5, 0, 0.17],
    [-0.3, 0.1, 0, 0.2],
    [0.3, 0.1, 0, 0.2],
  ];
  const parts = (moved: number[][] = body) => new Float32Array(moved.flat());

  it("has half a ball under a surface through its middle", () => {
    const ball = new Float32Array([1, 2, 3, 2]);
    const half = (2 / 3) * Math.PI * 2 ** 3;
    expect(volumeBelow(ball, 1, 0, 1, 0, 2)).toBeCloseTo(half, 6);
    expect(levelFor(ball, 1, 0, 1, 0, half)).toBeCloseTo(2, 4);
    // Any way up: a ball is a ball.
    const n = Math.hypot(1, 2, -2);
    expect(
      levelFor(ball, 1, 1 / n, 2 / n, -2 / n, half) -
        (1 * 1 + 2 * 2 - 2 * 3) / n,
    ).toBeCloseTo(0, 4);
  });

  it("keeps the same water under the surface however it tilts and however the parts lie", () => {
    const volume = volumeBelow(parts(), body.length, 0, 1, 0, 0.9);
    const tilts: V3[] = [
      [0, 1, 0],
      [0.4, 1, 0],
      [-0.3, 1, 0.5],
      [1, 0.2, 0],
    ];
    // Standing, and with the head thrown back and an arm up.
    const posed = body.map((p, i) =>
      i === 0 ? [0.1, 1.2, -0.3, p[3]] : i === 2 ? [-0.6, 1.3, 0, p[3]] : p,
    );
    for (const lying of [parts(), parts(posed)]) {
      for (const tilt of tilts) {
        const n = Math.hypot(...tilt);
        const [x, y, z] = tilt.map((v) => v / n);
        const level = levelFor(lying, body.length, x, y, z, volume);
        expect(volumeBelow(lying, body.length, x, y, z, level)).toBeCloseTo(
          volume,
          4,
        );
      }
    }
  });
});
