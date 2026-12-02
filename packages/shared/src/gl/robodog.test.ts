import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { WALK_SPEED } from "./animation.js";
import type { CatHost } from "./cat.js";
import {
  DOG_TIMING,
  type DogState,
  EYE_HAPPY,
  EYE_LINE,
  LED_AMBER,
  LED_GREEN,
  newDogState,
  stepDog,
} from "./robodog.js";

function host(overrides: Partial<CatHost> = {}): CatHost {
  return {
    position: new Vector3(),
    heading: 0,
    scale: 1,
    clearance: 0.9,
    ...overrides,
  };
}

const DT = 1 / 60;

/** Steps `seconds`, the herzie walking along +z at `speed`; `each` sees
 * every step. */
function run(
  s: DogState,
  h: CatHost,
  seconds: number,
  speed = 0,
  each?: (s: DogState) => void,
) {
  if (!s.walk.started) stepDog(s, h, 0, DT);
  for (let t = 0; t < seconds - 1e-9; t += DT) {
    h.position.z += speed * DT;
    stepDog(s, h, speed, DT);
    each?.(s);
  }
}

/** Steps until `done`, at most `seconds`; whether it got there. */
function until(
  s: DogState,
  h: CatHost,
  seconds: number,
  done: (s: DogState) => boolean,
) {
  for (let t = 0; t < seconds; t += DT) {
    stepDog(s, h, 0, DT);
    if (done(s)) return true;
  }
  return false;
}

describe("stepDog", () => {
  it("does nothing showy while its herzie's only just stopped", () => {
    const s = newDogState(3);
    const h = host();
    run(s, h, 4, WALK_SPEED);
    run(s, h, DOG_TIMING.TRICK_AFTER - 1, 0, (d) => {
      expect(d.trick).toBe("none");
    });
  });

  it("backflips, left standing long enough: up, over, and down where it took off", () => {
    const s = newDogState(3);
    const h = host();
    run(s, h, 4, WALK_SPEED);
    expect(until(s, h, 90, (d) => d.trick === "flip")).toBe(true);
    const from = s.walk.position.clone();
    let top = 0;
    let turned = 0;
    until(s, h, DOG_TIMING.TRICK_SECONDS + 1, (d) => {
      top = Math.max(top, d.trickLift);
      turned = Math.max(turned, d.trickPitch);
      // It goes nowhere while it's at it.
      expect(d.walk.position.distanceTo(from)).toBeLessThan(1e-6);
      return d.trick === "none";
    });
    // Well off the ground, once right over.
    expect(top).toBeGreaterThan(0.5);
    expect(turned).toBeCloseTo(Math.PI * 2, 3);
    // Down, upright, and done.
    expect(s.trick).toBe("none");
    expect(s.trickLift).toBe(0);
    expect(s.trickPitch).toBe(0);
    expect(s.tricks).toBe(1);
    expect(s.walk.held).toBe(false);
  });

  it("looks pleased with itself on landing", () => {
    const s = newDogState(3);
    const h = host();
    run(s, h, 4, WALK_SPEED);
    until(s, h, 90, (d) => d.trick === "flip");
    expect(
      until(
        s,
        h,
        DOG_TIMING.TRICK_SECONDS,
        (d) => d.trickTime > DOG_TIMING.TADA_AT,
      ),
    ).toBe(true);
    expect(s.eyeGlyph).toBe(EYE_HAPPY);
    expect(s.eyeColor).toBe(LED_GREEN);
    expect(s.paw).toBeGreaterThan(0);
  });

  it("does it again only after a good while, and every third is a spin jump", () => {
    const s = newDogState(5);
    const h = host();
    run(s, h, 4, WALK_SPEED);
    const starts: number[] = [];
    const kinds: string[] = [];
    let t = 0;
    let was = s.trick;
    run(s, h, 400, 0, (d) => {
      t += DT;
      if ((d.trick === "flip" || d.trick === "spin") && was === "rise") {
        starts.push(t);
        kinds.push(d.trick);
      }
      was = d.trick;
    });
    expect(kinds.slice(0, 3)).toEqual(["flip", "flip", "spin"]);
    for (let i = 1; i < starts.length; i++)
      expect(starts[i] - starts[i - 1]).toBeGreaterThan(DOG_TIMING.TRICK_GAP);
  });

  it("never does one for a herzie that's walking about, or away", () => {
    const s = newDogState(3);
    const h = host();
    run(s, h, 60, WALK_SPEED * 0.8, (d) => expect(d.trick).toBe("none"));
    h.afk = true;
    run(s, h, 120, 0, (d) => expect(d.trick).toBe("none"));
    // Powered down: amber, flat, dim.
    expect(s.eyeGlyph).toBe(EYE_LINE);
    expect(s.eyeColor).toBe(LED_AMBER);
    expect(s.eyeLevel).toBeLessThan(0.35);
  });

  it("drops the idea if the herzie sets off while it's getting up for one", () => {
    const s = newDogState(3);
    const h = host();
    run(s, h, 4, WALK_SPEED);
    expect(until(s, h, 90, (d) => d.trick === "rise")).toBe(true);
    stepDog(s, h, WALK_SPEED, DT);
    expect(s.trick).toBe("none");
    expect(s.walk.held).toBe(false);
    run(s, h, 6, WALK_SPEED);
    expect(Math.abs(s.walk.position.z - h.position.z)).toBeLessThan(3.5);
  });

  it("lands a flip it's started even if the herzie leaves, then catches up", () => {
    const s = newDogState(3);
    const h = host();
    run(s, h, 4, WALK_SPEED);
    until(
      s,
      h,
      90,
      (d) => d.trickTime > DOG_TIMING.AIR_AT && d.trick === "flip",
    );
    let landed = false;
    run(s, h, 8, WALK_SPEED, (d) => {
      if (d.trick === "none") landed = true;
      // Still in the air: it carries on with the flip.
      if (!landed) expect(d.trick).toBe("flip");
    });
    expect(landed).toBe(true);
    expect(Math.abs(s.walk.position.z - h.position.z)).toBeLessThan(4);
  });

  it("is much the same at 30fps as at 120fps", () => {
    const at = (fps: number) => {
      const s = newDogState(9);
      const h = host();
      const dt = 1 / fps;
      stepDog(s, h, 0, dt);
      for (let t = 0; t < 5 - 1e-9; t += dt) {
        h.position.z += WALK_SPEED * dt;
        stepDog(s, h, WALK_SPEED, dt);
      }
      const walked = s.walk.position.clone();
      for (let t = 0; t < 6 - 1e-9; t += dt) stepDog(s, h, 0, dt);
      return { s, walked };
    };
    const a = at(30);
    const b = at(120);
    expect(a.walked.distanceTo(b.walked)).toBeLessThan(0.35);
    // Sat down, the same way.
    expect(a.s.posture.x).toBeCloseTo(1, 1);
    expect(b.s.posture.x).toBeCloseTo(1, 1);
  });
});
