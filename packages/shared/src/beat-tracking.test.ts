import { describe, expect, it } from "vitest";
import { LiveEnvelopes, LiveTempo } from "./beat-tracking.js";
import { groove } from "./rhythm-testkit.js";

/** Feeds a groove from frame `start` in 50 ms batches like the capture
 * sends, re-estimating a few times a second as the desktop does. */
function feed(
  env: LiveEnvelopes,
  tempo: LiveTempo,
  bands: Float32Array[],
  start: number,
  sinceFrame = 0,
) {
  for (let f = 0; f < bands[0].length; f += 5) {
    env.push(
      start + f,
      bands[0].subarray(f, f + 5),
      bands[1].subarray(f, f + 5),
      bands[2].subarray(f, f + 5),
    );
    if (f % 25 === 0) tempo.update(env, env.endFrame, sinceFrame);
  }
}

/** A session that has heard `seconds` of a groove. */
function heard(bpm: number, offsetMs: number, seconds: number) {
  const env = new LiveEnvelopes();
  const tempo = new LiveTempo();
  feed(env, tempo, groove(bpm, offsetMs, seconds, 4, true), 0);
  return { env, tempo };
}

/** How far `offsetMs` is from a beat of a grid with beats at `beatAt`. */
function phaseError(offsetMs: number, beatAt: number, bpm: number): number {
  const beat = 60000 / bpm;
  const d = (((offsetMs - beatAt) % beat) + beat) % beat;
  return Math.min(d, beat - d);
}

describe("LiveTempo", () => {
  it("locks on to a groove and keeps its phase", () => {
    const { tempo } = heard(124, 180, 20);
    const grid = tempo.grid;
    if (!grid) throw new Error("never locked");
    expect(Math.abs(grid.bpm / 124 - 1)).toBeLessThan(0.005);
    expect(phaseError(grid.offsetMs, 180, 124)).toBeLessThan(15);
  });

  it("holds its lock through a stretch with no beat", () => {
    const { env, tempo } = heard(124, 180, 20);
    const silence = new Float32Array(3000);
    env.push(env.endFrame, silence, silence, silence);
    for (let f = 2000; f <= 5000; f += 25) tempo.update(env, f);
    // Still on the groove's tempo after 30 s with no beat.
    expect(Math.abs((tempo.grid?.bpm ?? 0) / 124 - 1)).toBeLessThan(0.01);
    tempo.reset();
    expect(tempo.grid).toBeNull();
  });
});

describe("LiveEnvelopes kept short", () => {
  it("picks the beat up again after a gap longer than it keeps", () => {
    // 30 s kept, as the desktop's dancing does; loopback capture skips
    // frames while the system is silent, so a minute can go missing.
    const env = new LiveEnvelopes(3000);
    const tempo = new LiveTempo();
    feed(env, tempo, groove(124, 180, 20, 4, true), 0);
    expect(tempo.grid).not.toBeNull();

    const resume = 2000 + 6000;
    tempo.reset();
    feed(env, tempo, groove(96, 50, 20, 5, true), resume, resume);
    const grid = tempo.grid;
    if (!grid) throw new Error("never locked after the gap");
    expect(Math.abs(grid.bpm / 96 - 1)).toBeLessThan(0.005);
    // The new song's beats, in capture ms from frame `resume`.
    expect(phaseError(grid.offsetMs, resume * 10 + 50, 96)).toBeLessThan(15);
    expect(env.endFrame - env.firstFrame).toBeLessThanOrEqual(3000);
  });

  it("reads lost frames as silence", () => {
    const env = new LiveEnvelopes(3000);
    const loud = new Float32Array(5).fill(0.5);
    env.push(0, loud, loud, loud);
    env.push(100, loud, loud, loud);
    expect(env.silent(5, 100)).toBe(true);
    expect(env.slice(98, 102)[0]).toEqual(new Float32Array([0, 0, 0.5, 0.5]));
  });
});
