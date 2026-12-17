/**
 * Synthetic band envelopes for the beat analysis tests: a drum groove with
 * a known tempo and phase.
 */

import { ONSET_FPS } from "./rhythm-onsets.js";

/** Deterministic noise in 0..1. */
export function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Low / mid / high envelopes of a groove: kicks on beats 1 and 3, snares
 * on 2 and 4, hats on every eighth, each a decaying burst over a little
 * noise. `fill` adds a kick on every bar's last eighth, so bars differ from
 * beats.
 */
export function groove(
  bpm: number,
  offsetMs: number,
  seconds: number,
  seed = 1,
  fill = false,
): Float32Array[] {
  const n = Math.round(seconds * ONSET_FPS);
  const bands = [0, 1, 2].map(() => new Float32Array(n));
  const rnd = noise(seed);
  for (const b of bands) for (let i = 0; i < n; i++) b[i] = 0.02 * rnd();
  const beat = 60000 / bpm;
  const hit = (band: number, tMs: number, peak: number, decay: number) => {
    const f0 = Math.round(tMs / (1000 / ONSET_FPS));
    for (let k = 0; k < decay * 4 && f0 + k < n; k++)
      if (f0 + k >= 0) bands[band][f0 + k] += peak * Math.exp(-k / decay);
  };
  for (let k = 0; offsetMs + k * beat < seconds * 1000; k++) {
    const t = offsetMs + k * beat;
    hit(k % 2 === 0 ? 0 : 1, t, 1, k % 2 === 0 ? 6 : 4);
    hit(2, t, 0.4, 2);
    hit(2, t + beat / 2, 0.3, 2);
    if (fill && k % 4 === 3) hit(0, t + beat / 2, 0.9, 6);
  }
  return bands;
}
