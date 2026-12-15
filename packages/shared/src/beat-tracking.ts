/**
 * The beat of what the system is playing, as it plays.
 *
 * The desktop streams the system's audio as low / mid / high band envelopes
 * (one frame per 10 ms, frame 0 at capture start; see
 * desktop/src-tauri/src/live_audio). `LiveEnvelopes` keeps what was heard,
 * and `LiveTempo` turns its last stretch into a steady beat grid: tempo and
 * phase from `estimateTempo`, held through beatless stretches and nudged as
 * new estimates come in. Herzies dance on it.
 *
 * Times here are capture ms (frame × 10). Pure: the desktop feeds frames in
 * and reads the grid out, so it's tested without audio.
 */

import { FRAME_MS, ONSET_FPS, onsetStrength } from "./rhythm-onsets.js";
import { estimateTempo } from "./rhythm-tempo.js";

// --- envelopes --------------------------------------------------------------

/** The most kept by default: three hours of frames. */
const MAX_FRAMES = 3 * 60 * 60 * ONSET_FPS;

/**
 * Every band frame heard, by frame index. Frames the capture lost read as
 * silence. Past `maxFrames` the oldest are let go (`firstFrame` moves on).
 */
export class LiveEnvelopes {
  private bands: Float32Array[];
  /** Frame index of `bands[*][0]`. */
  firstFrame = 0;
  /** One past the last frame heard. */
  endFrame = 0;

  constructor(private readonly maxFrames = MAX_FRAMES) {
    const size = Math.min(6000, maxFrames);
    this.bands = [0, 1, 2].map(() => new Float32Array(size));
  }

  /** Frames `frame`, `frame + 1`, … of each band. */
  push(
    frame: number,
    low: ArrayLike<number>,
    mid: ArrayLike<number>,
    high: ArrayLike<number>,
  ): void {
    const end = frame + low.length;
    if (end <= this.endFrame) return;
    this.reserve(end);
    const src = [low, mid, high];
    for (let b = 0; b < 3; b++) {
      const dst = this.bands[b];
      // A gap since the last batch stays silent.
      dst.fill(0, this.endFrame - this.firstFrame, frame - this.firstFrame);
      for (let i = Math.max(frame, this.endFrame); i < end; i++)
        dst[i - this.firstFrame] = src[b][i - frame];
    }
    this.endFrame = end;
  }

  private reserve(end: number): void {
    if (end - this.firstFrame > this.maxFrames) {
      // Drop the older half rather than shifting every push. What's kept
      // may be nothing, after a long gap (loopback capture stops sending
      // during silence).
      const keepFrom = end - Math.floor(this.maxFrames / 2);
      const drop = keepFrom - this.firstFrame;
      const kept = Math.max(0, this.endFrame - keepFrom);
      for (let b = 0; b < 3; b++)
        this.bands[b].copyWithin(0, drop, drop + kept);
      this.firstFrame = keepFrom;
      this.endFrame = Math.max(this.endFrame, keepFrom);
    }
    const need = end - this.firstFrame;
    if (need <= this.bands[0].length) return;
    const size = Math.min(
      Math.max(need, this.bands[0].length * 2),
      this.maxFrames + ONSET_FPS * 60,
    );
    this.bands = this.bands.map((old) => {
      const grown = new Float32Array(size);
      grown.set(old.subarray(0, this.endFrame - this.firstFrame));
      return grown;
    });
  }

  /** Copies of frames [from, to) of each band (frames not kept read as 0). */
  slice(from: number, to: number): Float32Array[] {
    const n = Math.max(0, to - from);
    return this.bands.map((band) => {
      const out = new Float32Array(n);
      const a = Math.max(from, this.firstFrame);
      const b = Math.min(to, this.endFrame);
      if (b > a)
        out.set(
          band.subarray(a - this.firstFrame, b - this.firstFrame),
          a - from,
        );
      return out;
    });
  }

  /** Whether frames [from, to) are all (near) silent: paused music, or no permission to hear it. */
  silent(from: number, to: number): boolean {
    const a = Math.max(from, this.firstFrame);
    const b = Math.min(to, this.endFrame);
    if (b <= a) return false;
    for (const band of this.bands)
      for (let i = a; i < b; i++)
        if (band[i - this.firstFrame] > SILENCE_RMS) return false;
    return true;
  }
}

/** RMS below this is digital silence (about −100 dBFS). */
const SILENCE_RMS = 1e-5;

// --- tempo tracking ---------------------------------------------------------

/**
 * The tempo is estimated over what was last heard: at least this much, and
 * as much of the song as there is up to the longer one. A longer stretch
 * settles ambiguous grooves (is it 145, or a dotted 96.7?) that a few
 * seconds can't.
 */
const TEMPO_MIN_FRAMES = 8 * ONSET_FPS;
const TEMPO_MAX_FRAMES = 20 * ONSET_FPS;
/** Confident enough to lock on to. */
const LOCK_CONFIDENCE = 0.35;
/** Estimates this far apart (ratio) are the same tempo. */
const SAME_TEMPO = 0.03;
/** How much a new estimate moves a locked tempo, and its phase. */
const BPM_FOLLOW = 0.15;
const PHASE_FOLLOW = 0.25;
/** Confident estimates in a row that disagree with the lock before it moves to theirs. */
const RELOCK_AFTER = 3;

/** A beat grid. */
export interface LiveGrid {
  bpm: number;
  /** A beat's time, in capture ms. */
  offsetMs: number;
}

/** The tempo of `b` folded into `a`'s octave (×2 / ÷2), so a half-time estimate doesn't jolt the lock. */
function foldOctave(a: number, b: number): number {
  let x = b;
  while (x / a > 1.5) x /= 2;
  while (a / x > 1.5) x *= 2;
  return x;
}

/**
 * Tracks the beat grid of what's playing, steadily: one estimate never
 * swings it. Once locked it holds through stretches with no clear beat (a
 * breakdown, a held chord): a song keeps its tempo. Only a confident,
 * lasting other tempo moves it; a new song starts it over (`reset`).
 */
export class LiveTempo {
  grid: LiveGrid | null = null;
  confidence = 0;
  private pending: { bpm: number; count: number } | null = null;

  /**
   * A new estimate from the frames ending at `endFrame`, none before
   * `sinceFrame` (where the song began). Returns whether the grid is locked
   * afterwards.
   */
  update(env: LiveEnvelopes, endFrame: number, sinceFrame = 0): boolean {
    const from = Math.max(
      endFrame - TEMPO_MAX_FRAMES,
      sinceFrame,
      env.firstFrame,
    );
    if (endFrame - from < TEMPO_MIN_FRAMES) return this.grid !== null;
    const est = estimateTempo(onsetStrength(env.slice(from, endFrame)));
    this.confidence = est?.confidence ?? 0;
    if (!est || est.confidence < LOCK_CONFIDENCE) return this.grid !== null;
    const nowMs = endFrame * FRAME_MS;
    const phaseMs = from * FRAME_MS + est.offsetMs;
    if (!this.grid) {
      // Two agreeing estimates in a row to lock.
      if (
        this.pending &&
        Math.abs(est.bpm / this.pending.bpm - 1) <= SAME_TEMPO
      ) {
        this.grid = { bpm: est.bpm, offsetMs: phaseMs };
        this.pending = null;
      } else this.pending = { bpm: est.bpm, count: 1 };
      return this.grid !== null;
    }
    const folded = foldOctave(this.grid.bpm, est.bpm);
    if (Math.abs(folded / this.grid.bpm - 1) > SAME_TEMPO) {
      // A different tempo: move only once it's held for a few estimates.
      if (
        this.pending &&
        Math.abs(est.bpm / this.pending.bpm - 1) <= SAME_TEMPO
      ) {
        this.pending.count++;
        if (this.pending.count >= RELOCK_AFTER) {
          this.grid = { bpm: est.bpm, offsetMs: phaseMs };
          this.pending = null;
        }
      } else this.pending = { bpm: est.bpm, count: 1 };
      return true;
    }
    this.pending = null;
    // Same tempo: follow it a little, and pull the phase toward the
    // estimate's beat nearest the lock's.
    const bpm = this.grid.bpm + (folded - this.grid.bpm) * BPM_FOLLOW;
    const beat = 60000 / bpm;
    const ref =
      this.grid.offsetMs +
      Math.round((nowMs - this.grid.offsetMs) / beat) * beat;
    const estBeat = 60000 / folded;
    const near = phaseMs + Math.round((ref - phaseMs) / estBeat) * estBeat;
    let err = near - ref;
    err -= Math.round(err / beat) * beat;
    this.grid = { bpm, offsetMs: ref + err * PHASE_FOLLOW };
    return true;
  }

  reset(): void {
    this.grid = null;
    this.pending = null;
    this.confidence = 0;
  }
}
