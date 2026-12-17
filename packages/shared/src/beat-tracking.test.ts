import { existsSync, readdirSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  ESTIMATE_FRAMES,
  LiveEnvelopes,
  type LiveGrid,
  LiveTempo,
} from "./beat-tracking.js";
import { FRAME_MS, ONSET_FPS, onsetStrength } from "./rhythm-onsets.js";
import { groove } from "./rhythm-testkit.js";

/** Feeds a groove from frame `start` in 50 ms batches like the capture
 * sends, re-estimating every `every` frames: a quarter second, as the
 * desktop does, unless told. */
function feed(
  env: LiveEnvelopes,
  tempo: LiveTempo,
  bands: Float32Array[],
  start: number,
  sinceFrame = 0,
  every = ESTIMATE_FRAMES,
) {
  for (let f = 0; f < bands[0].length; f += 5) {
    env.push(
      start + f,
      bands[0].subarray(f, f + 5),
      bands[1].subarray(f, f + 5),
      bands[2].subarray(f, f + 5),
    );
    if (f % every === 0) tempo.update(env, env.endFrame, sinceFrame);
  }
}

/** Feeds `bands` from frame `start` as `feed` does, a quarter second at a
 * time, and says how many seconds in `when` first held (Infinity: never). */
function firstAt(
  env: LiveEnvelopes,
  tempo: LiveTempo,
  bands: Float32Array[],
  start: number,
  when: () => boolean,
): number {
  let at = Number.POSITIVE_INFINITY;
  for (let f = 0; f < bands[0].length; f += 25) {
    feed(
      env,
      tempo,
      bands.map((b) => b.subarray(f, f + 25)),
      start + f,
    );
    if (at === Number.POSITIVE_INFINITY && when()) at = (f + 25) / 100;
  }
  return at;
}

/** `seconds` with nothing to hear a beat in: the groove's noise alone. */
const noBeat = (seconds: number) => groove(124, 1e9, seconds, 9);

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

  /** Where a groove's first beat falls in a stretch starting at `startMs`,
   * for its beats to carry on from 180 ms (`over` ms later). */
  const carriedOn = (startMs: number, over = 0) => {
    const beat = 60000 / 124;
    return (((180 + over - startMs) % beat) + beat) % beat;
  };

  it("sits out a break of a bar and a half, still on the beat when it comes back in", () => {
    const { env, tempo } = heard(124, 180, 30);
    const lost = () => tempo.grid === null;
    const bars = Math.round((1.5 * 4 * 6000) / 124);
    expect(firstAt(env, tempo, noBeat(bars / 100), 3000, lost)).toBe(
      Number.POSITIVE_INFINITY,
    );
    const back = groove(124, carriedOn((3000 + bars) * 10), 6, 4, true);
    expect(firstAt(env, tempo, back, 3000 + bars, lost)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(phaseError(tempo.grid?.offsetMs ?? 0, 180, 124)).toBeLessThan(20);
  });

  it("lets go of a beat gone for bars, and is back on it within seconds of its return", () => {
    const { env, tempo } = heard(124, 180, 30);
    const lost = firstAt(env, tempo, noBeat(16), 3000, () => !tempo.grid);
    // Past the bar and a half it sits out (2.9 s), and not long past.
    expect(lost).toBeGreaterThan(3);
    expect(lost).toBeLessThan(6);
    const back = groove(124, carriedOn(46_000), 8, 4, true);
    expect(firstAt(env, tempo, back, 4600, () => !!tempo.grid)).toBeLessThan(4);
    expect(Math.abs((tempo.grid?.bpm ?? 0) / 124 - 1)).toBeLessThan(0.01);
    expect(phaseError(tempo.grid?.offsetMs ?? 0, 180, 124)).toBeLessThan(20);
    tempo.reset();
    expect(tempo.grid).toBeNull();
  });

  it("moves to a part at another tempo, and back, within seconds", () => {
    const { env, tempo } = heard(124, 180, 30);
    const on = (bpm: number) => () =>
      Math.abs((tempo.grid?.bpm ?? 0) / bpm - 1) < 0.01;
    const slower = groove(87, 50, 20, 5, true);
    expect(firstAt(env, tempo, slower, 3000, on(87))).toBeLessThan(10);
    const back = groove(124, carriedOn(50_000), 10, 4, true);
    expect(firstAt(env, tempo, back, 5000, on(124))).toBeLessThan(5);
    expect(phaseError(tempo.grid?.offsetMs ?? 0, 180, 124)).toBeLessThan(20);
  });

  it("stays on a beat whose tempo wanders", () => {
    // A tempo as played: 118 BPM, half a percent either way over 30 s,
    // five seconds at a time.
    const env = new LiveEnvelopes();
    const tempo = new LiveTempo();
    let next = 180;
    for (let part = 0; part < 16; part++) {
      const bpm = 118 * (1 + 0.005 * Math.sin((2 * Math.PI * part) / 6));
      const beat = 60000 / bpm;
      const start = part * 500;
      const first = next - start * 10;
      feed(env, tempo, groove(bpm, first, 5, 4, true), start);
      const beats = Math.ceil((5000 - first) / beat);
      next += beats * beat;
      if (part < 4) continue;
      // Against the part's last beat.
      expect(
        phaseError(tempo.grid?.offsetMs ?? 0, next - beat, bpm),
      ).toBeLessThan(25);
    }
  });

  it("holds its beats through a stretch heard on the off-beats", () => {
    const { env, tempo } = heard(124, 180, 40);
    const half = 60000 / 124 / 2;
    // 20 s with everything half a beat over (a breakdown the off-beat
    // carries), then back.
    feed(env, tempo, groove(124, carriedOn(40_000, half), 20, 4, true), 4000);
    expect(tempo.offbeat).toBe(true);
    expect(phaseError(tempo.grid?.offsetMs ?? 0, 180, 124)).toBeLessThan(20);
    feed(env, tempo, groove(124, carriedOn(60_000), 20, 4, true), 6000);
    expect(tempo.offbeat).toBe(false);
    expect(phaseError(tempo.grid?.offsetMs ?? 0, 180, 124)).toBeLessThan(20);
  });

  it("holds them as long when estimates are made more often", () => {
    // Ten a second, not four. 20 s on the off-beats is within the 40 s the
    // lock had been agreed with; the 200 estimates made in them are more
    // than four a second make in that 40 s.
    const env = new LiveEnvelopes();
    const tempo = new LiveTempo();
    feed(env, tempo, groove(124, 180, 40, 4, true), 0, 0, 10);
    const half = 60000 / 124 / 2;
    const off = groove(124, carriedOn(40_000, half), 20, 4, true);
    feed(env, tempo, off, 4000, 0, 10);
    expect(tempo.offbeat).toBe(true);
    expect(phaseError(tempo.grid?.offsetMs ?? 0, 180, 124)).toBeLessThan(20);
  });

  it("goes over to beats that have moved for good", () => {
    // Locked only seconds before: on the intro's off-beats, say.
    const { env, tempo } = heard(124, 180, 12);
    const half = 60000 / 124 / 2;
    feed(env, tempo, groove(124, carriedOn(12_000, half), 60, 4, true), 1200);
    expect(tempo.offbeat).toBe(false);
    expect(phaseError(tempo.grid?.offsetMs ?? 0, 180 + half, 124)).toBeLessThan(
      20,
    );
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

// --- recorded songs ---------------------------------------------------------

/**
 * Songs as the desktop heard them (fixtures/beats), recorded from a dev
 * build with the ● on its BPM meter (desktop's lib/beatRecorder). They are
 * kept out of git: these tests are of the songs this machine has recorded,
 * and there are none where it has recorded none. A
 * recording is two files: `<name>.f32`, the low envelope, then the mid,
 * then the high, each a frame per 10 ms as little-endian float32s; and
 * `<name>.json`, with its `marks`: whether the drums are playing (`beat`)
 * from `atMs` in, the first at 0. The marks are made by hand as it plays,
 * a moment late, and can be moved by hand. Two things are added by hand:
 * `pulse` on a mark without drums, where something still keeps time there
 * (a bass line, a synth); and the song's `bpm`, where it is the same
 * throughout, known exactly, and has its kick on the beat.
 *
 * Each is played to the tracker, which is to follow each change as soon as
 * the times below, and to keep to a beat once it's on it. Where the drums
 * stop it is to let go; unless something keeps time, where it is to dance
 * on. A part too short to tell by isn't judged. With the tempo given, its
 * beats are to be the kick's too.
 */
const RECORDED = new URL("../fixtures/beats/", import.meta.url);
/** Seconds to be on a beat from nothing, as at a song's start. */
const ON_WITHIN = 7;
/** Seconds to be on one that comes in at a tempo it hasn't danced to: after
 * a part without, most of what it has heard has no beat. */
const NEW_WITHIN = 12;
/** Beats, at the tempo it was last on, to be back on that one, and to let
 * go of one that's gone; in a part of at least this many seconds (a break
 * shorter than that may be sat out, and is). */
const BACK_WITHIN_BEATS = 10;
const GONE_WITHIN_BEATS = 10;
const PART_MIN = 5;
/** Once on a part's beat, the most of the rest of the part it may be off
 * it (a band that comes back in elsewhere takes a few seconds to find);
 * and the least of a part where something else keeps time it is to dance
 * through. */
const OFF_AT_MOST = 0.1;
const PULSE_AT_LEAST = 0.5;
/** With the song's tempo given: how far the tracker's beats may be from the
 * kick's (the low band's onsets, over the part), ms, once it's been on them
 * this many seconds. They sit a little ahead: a kick's click comes first. */
const KICK_WITHIN_MS = 60;
const SETTLED_AFTER = 2;

interface Mark {
  atMs: number;
  beat: boolean;
  pulse?: boolean;
}

/** The tracker's grid after each estimate of `bands` (null: not locked),
 * played to it as the capture sends them. */
function gridsThrough(bands: Float32Array[]): (LiveGrid | null)[] {
  const env = new LiveEnvelopes();
  const tempo = new LiveTempo();
  const grids: (LiveGrid | null)[] = [];
  for (let f = 0; f < bands[0].length; f += 5) {
    env.push(
      f,
      bands[0].subarray(f, f + 5),
      bands[1].subarray(f, f + 5),
      bands[2].subarray(f, f + 5),
    );
    if (env.endFrame % ESTIMATE_FRAMES !== 0) continue;
    tempo.update(env, env.endFrame);
    grids.push(tempo.grid && { ...tempo.grid });
  }
  return grids;
}

/** Seconds into a recording that its `k`th estimate is made at. */
const STEP = ESTIMATE_FRAMES / ONSET_FPS;
const madeAt = (k: number) => (k + 1) * STEP;

/** When the tracker is first locked (or, `locked` false, first not) at or
 * after `from`: seconds in (Infinity: it never is). */
function firstAs(
  grids: (LiveGrid | null)[],
  from: number,
  locked: boolean,
): number {
  for (let k = Math.max(0, Math.ceil(from / STEP) - 1); k < grids.length; k++)
    if (!!grids[k] === locked) return madeAt(k);
  return Number.POSITIVE_INFINITY;
}

/** The share of the estimates made in (from, to] that had it locked. */
function lockedShare(
  grids: (LiveGrid | null)[],
  from: number,
  to: number,
): number {
  let made = 0;
  let locked = 0;
  for (let k = 0; k < grids.length; k++) {
    if (madeAt(k) <= from || madeAt(k) > to) continue;
    made++;
    if (grids[k]) locked++;
  }
  return made === 0 ? 1 : locked / made;
}

/** `beats` of the tempo the tracker was last on before `at`, in seconds
 * (Infinity: it hadn't been on one). */
function beatsBefore(
  grids: (LiveGrid | null)[],
  at: number,
  beats: number,
): number {
  for (let k = Math.min(grids.length, Math.ceil(at / STEP)) - 1; k >= 0; k--) {
    const grid = grids[k];
    if (grid) return (beats * 60) / grid.bpm;
  }
  return Number.POSITIVE_INFINITY;
}

/** Where the kick falls in frames [from, to) of the low band, for a song at
 * `bpm`: a beat's time in ms from the recording's start. */
function kickAt(low: Float32Array, from: number, to: number, bpm: number) {
  const osf = onsetStrength([low.subarray(from, to)]);
  const period = (60 * ONSET_FPS) / bpm;
  let best = Number.NEGATIVE_INFINITY;
  let at = 0;
  for (let phase = 0; phase < period; phase += 0.25) {
    let on = 0;
    for (let i = phase; i < osf.length - 1; i += period)
      on += osf[Math.round(i)];
    if (on > best) {
      best = on;
      at = phase;
    }
  }
  return (from + at) * FRAME_MS;
}

/** Seconds as m:ss. */
const clock = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

for (const file of existsSync(RECORDED) ? readdirSync(RECORDED) : []) {
  if (!file.endsWith(".json")) continue;
  const name = file.slice(0, -".json".length);
  const { marks, bpm } = JSON.parse(
    readFileSync(new URL(file, RECORDED), "utf8"),
  ) as { marks: Mark[]; bpm?: number };
  const bytes = readFileSync(new URL(`${name}.f32`, RECORDED));
  const all = new Float32Array(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  const frames = all.length / 3;
  const seconds = frames / ONSET_FPS;
  /** The parts long enough to judge. */
  const parts = marks
    .map((mark, i) => ({
      beat: mark.beat,
      pulse: mark.pulse === true,
      first: i === 0,
      from: mark.atMs / 1000,
      to: (marks[i + 1]?.atMs ?? seconds * 1000) / 1000,
    }))
    .filter(
      (part) => part.to - part.from > (part.first ? ON_WITHIN : PART_MIN),
    );
  // Too short a recording to say anything by: none of it is judged.
  if (parts.length === 0) continue;

  describe(`recorded: ${name}`, () => {
    let grids: (LiveGrid | null)[] = [];
    beforeAll(() => {
      grids = gridsThrough(
        [0, 1, 2].map((b) => all.subarray(b * frames, (b + 1) * frames)),
      );
    });

    for (const { beat, pulse, first, from, to } of parts) {
      if (pulse) {
        it(`dances on from ${clock(from)} until ${clock(to)}, where something still keeps time`, () => {
          expect(lockedShare(grids, from, to)).toBeGreaterThanOrEqual(
            PULSE_AT_LEAST,
          );
        });
        continue;
      }
      if (!beat) {
        it(`lets go of the beat gone at ${clock(from)} within ${GONE_WITHIN_BEATS} beats`, () => {
          const within = Math.min(
            to - from,
            beatsBefore(grids, from, GONE_WITHIN_BEATS),
          );
          expect(firstAs(grids, from, false) - from).toBeLessThan(within);
        });
        continue;
      }
      it(`is soon on the beat at ${clock(from)}, and keeps to it until ${clock(to)}`, () => {
        const back = beatsBefore(grids, from, BACK_WITHIN_BEATS);
        const within = first
          ? ON_WITHIN
          : Math.min(to - from, Number.isFinite(back) ? back : NEW_WITHIN);
        const on = firstAs(grids, from, true);
        expect(on - from).toBeLessThan(within);
        expect(1 - lockedShare(grids, on, to)).toBeLessThanOrEqual(OFF_AT_MOST);
      });
      if (bpm === undefined) continue;
      it(`has its beats on the kick from ${clock(from)} until ${clock(to)}`, () => {
        const kick = kickAt(
          all.subarray(0, frames),
          Math.round(from * ONSET_FPS),
          Math.round(to * ONSET_FPS),
          bpm,
        );
        const beatMs = 60000 / bpm;
        const settled = firstAs(grids, from, true) + SETTLED_AFTER;
        let worst = 0;
        for (let k = 0; k < grids.length; k++) {
          const grid = grids[k];
          if (!grid || madeAt(k) < settled || madeAt(k) >= to) continue;
          const off = (grid.offsetMs - kick) / beatMs;
          worst = Math.max(worst, Math.abs(off - Math.round(off)) * beatMs);
        }
        expect(worst).toBeLessThan(KICK_WITHIN_MS);
      });
    }
  });
}
