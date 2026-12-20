import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { HerzieModel } from "./HerzieModel.js";
import { PipeSmoke } from "./pipeSmoke.js";

const LOOK = {
  seed: "smoke-test",
  stage: 3,
  equipped: { face: "sailors-starter-pack" },
};

/** The model's smoke (a private field), or null without a pipe. */
const smokeOf = (h: HerzieModel) => {
  const smoke: unknown = Reflect.get(h, "smoke");
  return smoke instanceof PipeSmoke ? smoke : null;
};

describe("pipe smoke", () => {
  it("puffs now and then, rising from the pipe, and only with one", () => {
    const h = new HerzieModel(LOOK);
    const smoke = smokeOf(h);
    expect(smoke).not.toBeNull();
    // A paused view keeps drawing it.
    expect(h.glittering).toBe(true);
    if (!smoke) return;
    const g = smoke.points.geometry;
    const alpha = g.getAttribute("aAlpha").array;
    const pos = g.getAttribute("position").array;
    let most = 0;
    let brightest = 0;
    let rose = false;
    for (let i = 0; i < 60 * 12; i++) {
      h.update(1 / 60, 0);
      // Slot 0 is the ember's glow; the rest are smoke.
      brightest = Math.max(brightest, alpha[0]);
      let alive = 0;
      for (let k = 1; k < alpha.length; k++) {
        if (alpha[k] <= 0) continue;
        alive++;
        if (pos[k * 3 + 1] > pos[1] + h.height * 0.1) rose = true;
      }
      most = Math.max(most, alive);
    }
    // A draw (the ember all aglow) and the puff after it, not just wisps.
    // The glow shows through a 0.7–1 flicker that's out of step with when
    // draws happen: smouldering never shows past 0.35, a draw's peak never
    // under ~0.69, whatever the flicker.
    expect(brightest).toBeGreaterThan(0.6);
    expect(most).toBeGreaterThanOrEqual(6);
    expect(rose).toBe(true);

    // Taken away whole (a hatching's hole), the smoke in the air is drawn
    // in to its middle after it: closer each frame, to nothing, then there.
    const middle = () =>
      h.root.localToWorld(new THREE.Vector3(0, h.centerHeight, 0));
    const farthest = () => {
      const to = middle();
      let far = 0;
      for (let k = 1; k < alpha.length; k++)
        if (alpha[k] > 0)
          far = Math.max(
            far,
            Math.hypot(
              pos[k * 3] - to.x,
              pos[k * 3 + 1] - to.y,
              pos[k * 3 + 2] - to.z,
            ),
          );
      return far;
    };
    const size = g.getAttribute("aSize").array;
    const biggest = () => {
      let big = 0;
      for (let k = 1; k < size.length; k++) big = Math.max(big, size[k]);
      return big;
    };
    h.root.position.y = 2;
    h.update(1 / 60, 0);
    h.gatherIn(0);
    const out = farthest();
    expect(out).toBeGreaterThan(1);
    let before = out;
    for (const amount of [0.25, 0.5, 0.75]) {
      h.update(1 / 60, 0);
      const full = biggest();
      h.gatherIn(amount);
      expect(farthest()).toBeLessThan(before);
      expect(biggest()).toBeCloseTo(full * (1 - amount), 5);
      before = farthest();
    }
    // Three quarters in, it has a quarter of the way left to go (give or
    // take its own drift).
    expect(before).toBeLessThan(out * 0.4);
    h.update(1 / 60, 0);
    h.gatherIn(1);
    expect(farthest()).toBeLessThan(1e-4);
    expect(biggest()).toBe(0);
    h.root.position.y = 0;
    h.gatherIn(0);

    // Shrunk to nothing, its smoke goes with it; back, it smokes again.
    h.root.scale.setScalar(0);
    h.update(1 / 60, 0);
    expect(smoke.points.visible).toBe(false);
    h.root.scale.setScalar(1);
    h.update(1 / 60, 0);
    expect(smoke.points.visible).toBe(true);

    const plain = new HerzieModel({ ...LOOK, equipped: {} });
    expect(smokeOf(plain)).toBeNull();
    expect(plain.glittering).toBe(false);
  });
});
