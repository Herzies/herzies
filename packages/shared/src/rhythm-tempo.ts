/**
 * Tempo and beat phase from an onset-strength curve (`onsetStrength` in
 * rhythm-onsets, one value per 10 ms frame). Used live, on the last few
 * seconds the desktop has heard (beat-tracking.ts), so herzies dance on the
 * music's beat.
 *
 * A comb over the curve: for a candidate beat period and phase, how much
 * onset energy lands on the beats. Autocorrelation finds the period roughly,
 * the comb pins it down (over a whole track a period off by a hair smears the
 * later beats, so it resolves the tempo finely) and picks the phase. A mild
 * preference for tempos near 120 BPM settles half/double-time ties, the way
 * people tap along.
 */

import { ONSET_FPS } from "./rhythm-onsets.js";

export interface TempoEstimate {
  bpm: number;
  /** Where a beat falls, ms from the curve's first frame, in [0, beat). */
  offsetMs: number;
  /** 0..1: how much more energy lands on the beats than between them. */
  confidence: number;
}

export interface TempoOptions {
  minBpm?: number;
  maxBpm?: number;
  /** The shortest curve it will look in, in frames: MIN_BEATS beats of the
   * slowest tempo unless given. A shorter one says less, and is less often
   * confident of what it says. */
  minFrames?: number;
}

const MIN_BPM = 70;
const MAX_BPM = 180;
/** Centre and width (octaves) of the tempo preference. */
const PRIOR_BPM = 120;
const PRIOR_OCTAVES = 0.9;
/** A curve shorter than this many beats at the slowest tempo can't say much. */
const MIN_BEATS = 6;

function prior(bpm: number): number {
  const o = Math.log2(bpm / PRIOR_BPM) / PRIOR_OCTAVES;
  return Math.exp(-0.5 * o * o);
}

/** The curve with its mean taken off and its local floor ignored (only rises above the mean count). */
function centred(osf: Float32Array): Float32Array {
  let mean = 0;
  for (let i = 0; i < osf.length; i++) mean += osf[i];
  mean /= Math.max(1, osf.length);
  const out = new Float32Array(osf.length);
  for (let i = 0; i < osf.length; i++) out[i] = osf[i] - mean;
  return out;
}

/** Linear interpolation into `x` at a fractional index (0 outside). */
function at(x: Float32Array, i: number): number {
  const i0 = Math.floor(i);
  if (i0 < 0 || i0 + 1 >= x.length) return i0 >= 0 && i0 < x.length ? x[i0] : 0;
  const f = i - i0;
  return x[i0] * (1 - f) + x[i0 + 1] * f;
}

interface Comb {
  /** Frame of the first beat. */
  phase: number;
  /** Mean of the (centred) curve on the beats. */
  score: number;
  beats: number;
}

/** The phase whose beats carry the most onset energy for a period (frames). */
function comb(x: Float32Array, period: number): Comb {
  const steps = Math.max(1, Math.round(period));
  const beats = Math.floor((x.length - 1) / period);
  let best: Comb = { phase: 0, score: -Infinity, beats };
  if (beats < 1) return best;
  for (let s = 0; s < steps; s++) {
    const phase = (s * period) / steps;
    let on = 0;
    for (let k = 0; k < beats; k++) on += at(x, phase + k * period);
    const score = on / beats;
    if (score > best.score) best = { phase, score, beats };
  }
  return best;
}

function stdDev(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, x.length));
}

/**
 * How far a comb's on-beat mean stands above chance, as a t-statistic (on
 * pure noise the best of a period's phases reaches about 3), mapped to 0..1.
 */
const T_NONE = 4;
const T_FULL = 12;
function confidenceOf(c: Comb, sd: number): number {
  const t = c.score / (sd / Math.sqrt(c.beats));
  return Math.max(0, Math.min(1, (t - T_NONE) / (T_FULL - T_NONE)));
}

/**
 * The tempo and beat phase of an onset-strength curve, or null when it's
 * too short or has no beat to speak of.
 */
export function estimateTempo(
  osf: Float32Array,
  opts: TempoOptions = {},
): TempoEstimate | null {
  const minBpm = opts.minBpm ?? MIN_BPM;
  const maxBpm = opts.maxBpm ?? MAX_BPM;
  const fps = ONSET_FPS;
  const maxLag = (fps * 60) / minBpm;
  const minLag = (fps * 60) / maxBpm;
  if (osf.length < (opts.minFrames ?? maxLag * MIN_BEATS)) return null;
  const x = centred(osf);
  if (!(stdDev(x) > 0)) return null;

  // Rough period: autocorrelation. A beat sits in a duple metre: its double
  // (two beats) and the bar (four) repeat too, and so do its eighths and
  // sixteenths. Scoring a lag with those folded in keeps a dotted rhythm's
  // period (1.5 beats, common over a backbeat) from passing for the beat.
  const lagHi = Math.ceil(maxLag * 4) + 2;
  const ac = new Float64Array(lagHi + 1);
  for (let lag = Math.floor(minLag / 2); lag <= lagHi; lag++) {
    if (lag >= x.length) break;
    let s = 0;
    for (let i = lag; i < x.length; i++) s += x[i] * x[i - lag];
    ac[lag] = s / (x.length - lag);
  }
  const acAt = (lag: number) => {
    const l0 = Math.floor(lag);
    if (l0 < 0 || l0 + 1 > lagHi) return 0;
    const f = lag - l0;
    return ac[l0] * (1 - f) + ac[l0 + 1] * f;
  };
  const metre = (lag: number) =>
    acAt(lag) +
    0.5 * acAt(lag * 2) +
    0.5 * acAt(lag * 4) +
    0.5 * acAt(lag / 2) +
    0.25 * acAt(lag / 4);
  let period = 0;
  let bestWeighted = 0;
  for (let lag = Math.ceil(minLag); lag <= Math.floor(maxLag); lag++) {
    const s = metre(lag);
    if (!(s > 0) || s < metre(lag - 1) || s < metre(lag + 1)) continue;
    // The peak between frames, then it and its metrical relatives.
    const a = metre(lag - 1);
    const b = metre(lag + 1);
    const denom = a - 2 * s + b;
    const peak = denom < 0 ? lag + (0.5 * (a - b)) / denom : lag;
    for (const p of [
      peak,
      peak * 2,
      peak / 2,
      (peak * 2) / 3,
      (peak * 3) / 2,
    ]) {
      if (p < minLag || p > maxLag) continue;
      const weighted = metre(p) * prior((fps * 60) / p);
      if (weighted > bestWeighted) {
        bestWeighted = weighted;
        period = p;
      }
    }
  }
  if (!(period > 0)) return null;

  // Pin it down with the comb over ever longer stretches: a period off by a
  // hair puts the later beats out, so each doubling of the stretch narrows
  // where the period can be.
  let span = Math.min(x.length, Math.round(period * 16));
  let best = comb(x.subarray(0, span), period);
  let halfWidth = period * 0.02;
  for (;;) {
    const piece = x.subarray(0, span);
    const step = halfWidth / 12;
    const centre = period;
    for (let p = centre - halfWidth; p <= centre + halfWidth; p += step) {
      const c = comb(piece, p);
      if (c.score > best.score) {
        best = c;
        period = p;
      }
    }
    if (span >= x.length) break;
    // A period error of 1/4 frame per stretch would already show.
    halfWidth = Math.max(step * 2, (period * 0.5) / (span / period));
    span = Math.min(x.length, span * 2);
    best = comb(x.subarray(0, span), period);
  }
  if (!(best.score > 0)) return null;
  const bpm = (fps * 60) / period;

  const beatMsValue = 60000 / bpm;
  const offsetMs =
    ((((best.phase * 1000) / fps) % beatMsValue) + beatMsValue) % beatMsValue;
  return { bpm, offsetMs, confidence: confidenceOf(best, stdDev(x)) };
}

/** A known tempo's beat in a curve (see beatAtTempo). */
export interface BeatAtTempo {
  /** The tempo its beats fit best, of those looked at: the one given
   * (exactly), unless one beside it fits better. */
  bpm: number;
  /** Where a beat falls, ms from the curve's first frame, in [0, beat). */
  offsetMs: number;
  /** How far the on-beat energy stands above chance, as the comb's
   * t-statistic: about 3 on noise, well over 10 on a clear beat. */
  strength: number;
  /** The same as an estimate's confidence, 0..1. */
  confidence: number;
  /** The strength at the tempo given itself. Looking either side finds
   * more by chance (loose notes fit some tempo or other), so this is the
   * one to tell a beat that's there from one that isn't. */
  strengthAsGiven: number;
}

/** A known grid's beats in a curve (see beatOnGrid). */
export interface BeatOnGrid {
  /** How far the onsets on its beats stand above the rest, as a
   * t-statistic: about 0 on noise, there being no looking for them. */
  strength: number;
  /** Where a beat falls, ms from the curve's first frame, in [0, beat):
   * the grid's own, or as far off it as fits best. */
  offsetMs: number;
}

/**
 * How clearly a curve's onsets fall on beats already known: the comb at
 * `bpm` with a beat `beatMs` from the curve's first frame, or up to
 * `withinMs` either side of there. beatAtTempo looks for the beat at every
 * phase and so finds some by chance, in anything; this looks only where
 * the beat is known to be, and a part without it reads as nothing. Null
 * when the curve is shorter than two beats, or flat.
 */
export function beatOnGrid(
  osf: Float32Array,
  bpm: number,
  beatMs: number,
  withinMs: number,
): BeatOnGrid | null {
  const period = (ONSET_FPS * 60) / bpm;
  if (osf.length < 2 * period + 1) return null;
  const x = centred(osf);
  const sd = stdDev(x);
  if (!(sd > 0)) return null;
  const known = (beatMs * ONSET_FPS) / 1000;
  // Half a frame at a time: the curve is read between its frames.
  const within = Math.round((2 * withinMs * ONSET_FPS) / 1000);
  let strength = Number.NEGATIVE_INFINITY;
  let phase = 0;
  for (let d = -within; d <= within; d++) {
    const p = (((known + d / 2) % period) + period) % period;
    let on = 0;
    let beats = 0;
    for (let i = p; i <= x.length - 1; i += period) {
      on += at(x, i);
      beats++;
    }
    const t = on / beats / (sd / Math.sqrt(beats));
    if (t > strength) {
      strength = t;
      phase = p;
    }
  }
  return { strength, offsetMs: (phase * 1000) / ONSET_FPS };
}

/** How far apart (a ratio) the tempos beatAtTempo looks at either side of
 * the known one are: across a few bars, one this much out still has most
 * of its beats on the onsets. */
const NEARBY_STEP = 0.003;

/**
 * Where a tempo already known puts its beats in a curve, and how clearly
 * they're there: the comb at that period, and at ones up to `within` (a
 * ratio) either side of it, for a song that has drifted off it a little. A
 * few beats' worth of curve is enough, where finding a tempo takes many.
 * Null when the curve is shorter than two beats, or flat.
 */
export function beatAtTempo(
  osf: Float32Array,
  bpm: number,
  within = 0,
): BeatAtTempo | null {
  const known = (ONSET_FPS * 60) / bpm;
  if (osf.length < 2 * known * (1 + within) + 1) return null;
  const x = centred(osf);
  const sd = stdDev(x);
  if (!(sd > 0)) return null;
  let period = known;
  let best = comb(x, known);
  const strengthAsGiven = best.score / (sd / Math.sqrt(best.beats));
  // Nearest first, so a tie stays with the tempo known.
  const nearby = Math.round(within / NEARBY_STEP);
  for (let j = 1; j <= nearby; j++) {
    for (const sign of [1, -1]) {
      const p = known * (1 + (sign * j * within) / nearby);
      const c = comb(x, p);
      if (c.score > best.score) {
        best = c;
        period = p;
      }
    }
  }
  return {
    bpm: period === known ? bpm : (ONSET_FPS * 60) / period,
    offsetMs: (best.phase * 1000) / ONSET_FPS,
    strength: best.score / (sd / Math.sqrt(best.beats)),
    confidence: confidenceOf(best, sd),
    strengthAsGiven,
  };
}

/** A whole-number tempo when the estimate is within this of one: most tracks are made to a round BPM. */
const ROUND_BPM_WITHIN = 0.05;

/** The estimate's tempo, snapped to a whole number when it's that close, else to 0.01. */
export function tidyBpm(bpm: number): number {
  const rounded = Math.round(bpm);
  return Math.abs(bpm - rounded) <= ROUND_BPM_WITHIN
    ? rounded
    : Math.round(bpm * 100) / 100;
}

/** Window tempos within this ratio of the whole track's agree. */
const STABLE_TOLERANCE = 0.01;
const STABLE_WINDOW_S = 30;
const STABLE_WINDOWS = 4;

/**
 * Whether a track keeps one tempo throughout: windows across it, estimated
 * on their own, agree with the whole (or are exactly double or half it).
 * Beatless windows (an intro, a breakdown) don't count against it.
 */
export function tempoIsStable(osf: Float32Array, bpm: number): boolean {
  const windowFrames = Math.min(
    STABLE_WINDOW_S * ONSET_FPS,
    Math.floor(osf.length / 2),
  );
  const windows = Math.max(
    2,
    Math.min(STABLE_WINDOWS, Math.floor(osf.length / windowFrames)),
  );
  let agree = 0;
  let disagree = 0;
  for (let w = 0; w < windows; w++) {
    const start = Math.round(
      ((osf.length - windowFrames) * (w + 0.5)) / windows,
    );
    const est = estimateTempo(osf.subarray(start, start + windowFrames));
    if (!est || est.confidence < 0.15) continue;
    const ratio = est.bpm / bpm;
    if (
      Math.abs(ratio - 1) <= STABLE_TOLERANCE ||
      Math.abs(ratio / 2 - 1) <= STABLE_TOLERANCE ||
      Math.abs(ratio * 2 - 1) <= STABLE_TOLERANCE
    )
      agree++;
    else disagree++;
  }
  return disagree === 0 && agree * 2 >= windows;
}
