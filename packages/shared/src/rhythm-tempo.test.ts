import { describe, expect, it } from "vitest";
import { onsetStrength } from "./rhythm-onsets.js";
import { estimateTempo, tempoIsStable, tidyBpm } from "./rhythm-tempo.js";
import { groove, noise } from "./rhythm-testkit.js";

describe("estimateTempo", () => {
  it("finds a groove's tempo and phase", () => {
    for (const [bpm, offset] of [
      [128, 210],
      [92, 40],
      [140, 333],
      [100.5, 120],
    ]) {
      const est = estimateTempo(onsetStrength(groove(bpm, offset, 12)));
      if (!est) throw new Error(`no tempo found at ${bpm} BPM`);
      expect(Math.abs(est.bpm / bpm - 1)).toBeLessThan(0.004);
      const beat = 60000 / bpm;
      const d = Math.abs(est.offsetMs - offset);
      expect(Math.min(d, beat - d)).toBeLessThan(15);
      expect(est.confidence).toBeGreaterThan(0.3);
    }
  });

  it("pins a whole track's tempo finely enough for a fixed grid", () => {
    const bpm = 123.4;
    const est = estimateTempo(onsetStrength(groove(bpm, 77, 180, 3)));
    if (!est) throw new Error("no tempo found");
    // Off by this much, the last beat of three minutes lands under 10 ms out.
    expect(Math.abs(est.bpm - bpm)).toBeLessThan(0.02);
  });

  it("finds nothing in noise", () => {
    const rnd = noise(9);
    const bands = [0, 1, 2].map(() => {
      const b = new Float32Array(1200);
      for (let i = 0; i < b.length; i++) b[i] = rnd();
      return b;
    });
    const est = estimateTempo(onsetStrength(bands));
    expect(est === null || est.confidence < 0.2).toBe(true);
  });
});

describe("tempoIsStable", () => {
  it("accepts a steady track and refuses one that speeds up", () => {
    const steady = onsetStrength(groove(120, 0, 120));
    expect(tempoIsStable(steady, 120)).toBe(true);
    const a = groove(110, 0, 60);
    const b = groove(130, 0, 60, 5);
    const joined = [0, 1, 2].map((i) => {
      const out = new Float32Array(a[i].length + b[i].length);
      out.set(a[i]);
      out.set(b[i], a[i].length);
      return out;
    });
    expect(tempoIsStable(onsetStrength(joined), 120)).toBe(false);
  });
});

describe("tidyBpm", () => {
  it("rounds near-whole tempos only", () => {
    expect(tidyBpm(127.97)).toBe(128);
    expect(tidyBpm(100.5)).toBe(100.5);
  });
});
