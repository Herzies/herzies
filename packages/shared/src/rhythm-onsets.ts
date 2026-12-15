/**
 * Onsets from band envelopes: the low / mid / high energy of a track, one
 * RMS value per 10 ms frame. The desktop gets its envelopes from the
 * system-audio capture (desktop/src-tauri/src/live_audio), which splits the
 * bands the same way as `envelopeOf`.
 *
 * Pure and dependency-free.
 */

/** Low, mid, high. */
export type OnsetBand = 0 | 1 | 2;

export interface Onset {
  /** ms from the start of the audio. */
  t: number;
  /** 0..1, normalised per band. */
  strength: number;
  band: OnsetBand;
  /** How long the band's energy stays up after the onset, in ms. */
  sustainMs: number;
}

/** Envelope frames per second: 10 ms resolution. */
export const ONSET_FPS = 100;
export const FRAME_MS = 1000 / ONSET_FPS;
/** Band edges in Hz: low < 200, mid 200–2000, high > 2000. */
export const LOW_MID_HZ = 200;
export const MID_HIGH_HZ = 2000;

/** Log compression gain: flux then tracks relative jumps, so quiet passages still register. */
const LOG_GAIN = 100;
/** The adaptive threshold is this much above the flux's local mean over ±THRESHOLD_FRAMES... */
const THRESHOLD_MULT = 1.5;
/** ...which is also how far ahead the detector has to see: 200 ms. */
export const THRESHOLD_FRAMES = 20;
/** ...plus this share of the band's overall mean flux, so near-silence doesn't trigger. */
const THRESHOLD_FLOOR = 0.5;
/** A peak must be the highest flux within this many frames either side (40 ms). */
const PEAK_RADIUS = 4;
/** Strength 1 is this percentile of a band's onset heights, so one freak spike doesn't flatten the rest. */
const STRENGTH_PERCENTILE = 0.95;
/** Sustain lasts while the band's envelope stays above this share of the onset's peak... */
const SUSTAIN_LEVEL = 0.5;
/** ...measured up to this long. */
const MAX_SUSTAIN_FRAMES = 8 * ONSET_FPS;

/** RMS per frame, each frame two hops wide and centred on its hop. */
export function envelopeOf(samples: Float32Array, rate: number): Float32Array {
  const hop = rate / ONSET_FPS;
  const frames = Math.ceil(samples.length / hop);
  const env = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const start = Math.max(0, Math.round((i - 1) * hop));
    const end = Math.min(samples.length, Math.round((i + 1) * hop));
    let sum = 0;
    for (let s = start; s < end; s++) sum += samples[s] * samples[s];
    env[i] = end > start ? Math.sqrt(sum / (end - start)) : 0;
  }
  return env;
}

function maxOf(env: Float32Array): number {
  let m = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > m) m = env[i];
  return m;
}

/** Positive log-energy rise per frame (frame 0 is 0), against the envelope's own peak. */
function fluxOf(env: Float32Array): Float32Array {
  const n = env.length;
  const flux = new Float32Array(n);
  const envMax = maxOf(env);
  if (envMax === 0 || n === 0) return flux;
  let prevLog = Math.log1p(LOG_GAIN * (env[0] / envMax));
  for (let i = 1; i < n; i++) {
    const log = Math.log1p(LOG_GAIN * (env[i] / envMax));
    flux[i] = Math.max(0, log - prevLog);
    prevLog = log;
  }
  return flux;
}

/**
 * Spectral-flux onsets in one band's envelope: adaptive threshold, then
 * local-max peak picking. `t` is ms from the envelope's first frame.
 */
export function bandOnsets(env: Float32Array, band: OnsetBand): Onset[] {
  const n = env.length;
  if (maxOf(env) === 0) return [];
  const flux = fluxOf(env);
  let fluxSum = 0;
  for (let i = 0; i < n; i++) fluxSum += flux[i];
  const floor = (THRESHOLD_FLOOR * fluxSum) / n;
  // Prefix sums make the sliding local mean O(1) per frame.
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + flux[i];

  const found: { frame: number; height: number }[] = [];
  for (let i = 1; i < n; i++) {
    const f = flux[i];
    if (f <= floor) continue;
    const lo = Math.max(0, i - THRESHOLD_FRAMES);
    const hi = Math.min(n, i + THRESHOLD_FRAMES + 1);
    if (f <= floor + (THRESHOLD_MULT * (prefix[hi] - prefix[lo])) / (hi - lo))
      continue;
    let isPeak = true;
    // Strictly above earlier frames, at least equal to later ones: one peak per plateau.
    for (let j = Math.max(0, i - PEAK_RADIUS); j < i && isPeak; j++)
      if (flux[j] >= f) isPeak = false;
    for (let j = i + 1; j <= Math.min(n - 1, i + PEAK_RADIUS) && isPeak; j++)
      if (flux[j] > f) isPeak = false;
    if (isPeak) found.push({ frame: i, height: f });
  }
  if (found.length === 0) return [];

  const heights = found.map((p) => p.height).sort((a, b) => a - b);
  const ref =
    heights[
      Math.min(
        heights.length - 1,
        Math.floor(heights.length * STRENGTH_PERCENTILE),
      )
    ];
  return found.map(({ frame, height }) => {
    // The envelope peaks a few frames after the flux does.
    let peakFrame = frame;
    for (let j = frame + 1; j <= Math.min(n - 1, frame + 3); j++)
      if (env[j] > env[peakFrame]) peakFrame = j;
    const level = SUSTAIN_LEVEL * env[peakFrame];
    let end = peakFrame;
    const last = Math.min(n - 1, frame + MAX_SUSTAIN_FRAMES);
    while (end < last && env[end + 1] >= level) end++;
    return {
      // Flux at frame i is the rise from i-1 to i: the onset lies between them.
      t: Math.max(0, Math.round((frame - 0.5) * FRAME_MS)),
      strength: Math.min(1, height / ref),
      band,
      sustainMs: Math.round((end - frame) * FRAME_MS),
    };
  });
}

/** Onsets of all three bands (low, mid, high envelopes), sorted by time then band. */
export function detectOnsets(bands: readonly Float32Array[]): Onset[] {
  const onsets = bands.flatMap((env, band) =>
    bandOnsets(env, band as OnsetBand),
  );
  return onsets.sort((a, b) => a.t - b.t || a.band - b.band);
}

/**
 * Where beats fall within a beat period, in ms: the strength-weighted
 * circular mean of low and mid onsets (kicks and snares sit on the beat,
 * hats often don't). Null when there's nothing to go on.
 */
export function beatPhase(onsets: Onset[], beat: number): number | null {
  let x = 0;
  let y = 0;
  for (const o of onsets) {
    if (o.band === 2) continue;
    const w = o.band === 0 ? o.strength : o.strength / 2;
    const a = (2 * Math.PI * o.t) / beat;
    x += w * Math.cos(a);
    y += w * Math.sin(a);
  }
  if (x === 0 && y === 0) return null;
  return (Math.atan2(y, x) / (2 * Math.PI)) * beat;
}

/**
 * Onset strength per frame: each band's log-energy rise, scaled by that
 * band's mean rise so no band drowns the others, summed. What tempo
 * estimation and lining a recording up against another run on.
 */
export function onsetStrength(bands: readonly Float32Array[]): Float32Array {
  const n = bands.reduce((m, b) => Math.max(m, b.length), 0);
  const out = new Float32Array(n);
  for (const env of bands) {
    const flux = fluxOf(env);
    let sum = 0;
    for (let i = 0; i < flux.length; i++) sum += flux[i];
    if (sum === 0) continue;
    const scale = flux.length / sum;
    for (let i = 0; i < flux.length; i++) out[i] += flux[i] * scale;
  }
  return out;
}
