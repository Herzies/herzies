/**
 * The beat of what the system is playing, as it plays.
 *
 * The desktop streams the system's audio as low / mid / high band envelopes
 * (one frame per 10 ms, frame 0 at capture start; see
 * desktop/src-tauri/src/live_audio). `LiveEnvelopes` keeps what was heard,
 * and `LiveTempo` turns its last stretch into a steady beat grid: the tempo
 * from `estimateTempo` over up to 20 s, and whether its beat is still
 * there, and where, from the last few beats heard. Herzies dance on it.
 *
 * Times here are capture ms (frame × 10). Pure: the desktop feeds frames in
 * and reads the grid out, so it's tested without audio.
 */

import { FRAME_MS, ONSET_FPS, onsetStrength } from "./rhythm-onsets.js";
import {
  beatAtTempo,
  beatOnGrid,
  estimateTempo,
  type TempoEstimate,
} from "./rhythm-tempo.js";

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
 * The tempo is estimated over what was last heard: as much of the song as
 * there is, up to this. A longer stretch settles ambiguous grooves (is it
 * 145, or a dotted 96.7?) that a few seconds can't.
 */
const TEMPO_MAX_FRAMES = 20 * ONSET_FPS;
/**
 * A few seconds are all a song's start has, though: a tempo is taken from
 * as little as this, with this many of its beats in it (two bars), where
 * it's confident of one there. A clear beat is, in that little; a faint
 * one waits for more.
 */
const TEMPO_MIN_FRAMES = 4 * ONSET_FPS;
const TEMPO_MIN_BEATS = 8;
/**
 * Once it has danced to the song, another tempo is taken from no less than
 * this: a few seconds out of a part without a beat hold one by chance too
 * often. It's also how much of the end of what it has heard a beat that
 * has only just come in is looked for in, where the whole has none.
 */
const TEMPO_FULL_FRAMES = 8 * ONSET_FPS;
/** Confident enough to lock on to; and, of the tempo it was last on (a
 * song's that is harder to hear takes seconds to be this sure of again),
 * to take it up again. */
const LOCK_CONFIDENCE = 0.35;
const AGAIN_CONFIDENCE = 0.25;
/** Estimates this far apart (ratio) are the same tempo. */
const SAME_TEMPO = 0.03;
/**
 * What one estimate counts for, in frames: a quarter second, which is how
 * often they're to be made. What estimates add up to below, and how far
 * each moves anything, is by the time since the last one, up to this: made
 * more often, nothing happens any sooner; made late, it is still the one
 * estimate, and swings nothing further.
 */
export const ESTIMATE_FRAMES = ONSET_FPS / 4;
/** A tempo is locked on to once confident estimates have held to it this
 * long (two of them); and one other than the lock's is moved to once they
 * have for this long (three). */
const FIND_FRAMES = ESTIMATE_FRAMES;
const RELOCK_FRAMES = ONSET_FPS / 2;
/**
 * What was just heard: this many of the lock's beats (two bars). The tempo
 * takes up to 20 s to be sure of, and a view that long is slow to see a
 * song change; whether the beat is there, and where, is looked for in
 * these.
 */
const RECENT_BEATS = 8;
/** Looking for where a beat falls in them (beatAtTempo), tempos this near
 * the one known (a ratio) are tried too: a song played by hand wanders. */
const RECENT_TEMPO_WITHIN = 0.009;
/** A beat found that way is clear of chance at this confidence (noise
 * reaches none at all): enough to say where it falls. */
const CLEAR_CONFIDENCE = 0.15;
/**
 * The lock's own beats are looked for only where it has them (beatOnGrid),
 * and this near (ms): as far as it's ever out by, and no further. Looked
 * for at every phase, a beat is found by chance in anything, about half as
 * clearly as a recorded song's own: which left a lock dancing on through a
 * part without one for as long as chance kept turning up, and pulled its
 * beats about in between. Where they are known to be, such a part reads as
 * nothing.
 */
const ON_GRID_WITHIN_MS = 20;
/** What chance does reach there now and then (see BeatOnGrid.strength):
 * nothing under it is heard, however little the usual. And what it
 * doesn't: a lock let go of isn't taken up again on less. */
const CHANCE_STRENGTH = 1.5;
const BACK_STRENGTH = 3;
/** `usual` is how clearly the lock's beats have stood over this long of
 * being clear (or all of it, when that's less). */
const USUAL_FRAMES = 10 * ONSET_FPS;
/**
 * How clearly the lock's beats stand in what was just heard, against how
 * they usually do:
 * - clear, at this much: where they fall is followed;
 * - faint, under it: heard, and nothing is moved by them (a break of a bar
 *   leaves half of them);
 * - unheard, under this much; and gone when that's lasted this many beats
 *   (an estimate that hears them takes its time back off, rather than
 *   starting the count over).
 * A recorded song's beat (132 BPM) was let go of 2.5 to 3 s after its
 * drums stopped, and breaks of up to two bars cut into it were sat out.
 */
const CLEAR_RATIO = 0.5;
const LOST_RATIO = 0.375;
const LOST_BEATS = 3;
/** Half-way between the lock's beats (a stretch the off-beat carries) a
 * beat is heard only this clear: a part without it often has something
 * there. */
const BETWEEN_RATIO = 0.75;
/** A clear beat this near the lock's (ms), when those aren't heard, is the
 * lock's still: another drum's attack, a build-up's. Its beats go there. */
const NEAR_WITHIN_MS = 60;
/** Nor is it another beat further off, or a little faster or slower (a
 * band comes back in from a break where it will): the lock's beats go to
 * one at about its tempo that is clear, wherever in the last bars it
 * falls. This clear, where the tempo is another (within SAME_TEMPO):
 * chance is, one estimate in twenty-five where there's no beat, and a beat
 * most of the time. */
const MOVED_CONFIDENCE = 0.25;
/** How much of the way to where its beats are heard an estimate moves a
 * lock's; and how much of that, as a share of a beat, it changes its tempo
 * by. Slowly, that: the last bars say where the beats were a moment ago. */
const PHASE_FOLLOW = 0.25;
const TEMPO_FOLLOW = 0.01;
/** A band's tempo drifts faster than that follows. The last bars are tried
 * at tempos this much (a ratio) either side of the lock's, its latest beat
 * kept where it is: one that has its beats this much clearer is the tempo
 * now, and the lock's goes this much of the way to it an estimate. */
const TEMPO_STEPS = [-0.015, -0.01, -0.005, 0.005, 0.01, 0.015];
const TEMPO_MARGIN = 1.1;
const TEMPO_PULL = 0.3;
/** The longest a lock counts the drums as having been on its beats (40 s).
 * It holds out against them on its off-beats for as long before it goes
 * over to them. */
const TRUST_MAX_FRAMES = 40 * ONSET_FPS;
/** How far into what was just heard the beat had stopped, by the time it
 * isn't heard there (a share of it). */
const UNHEARD_FROM = 0.375;
/** A beat that has only just come back in (after a break) shows in the last
 * bar before it does in the last two, most of those still the break: clear
 * there, it isn't one to let go of. */
const LAST_BAR_BEATS = 4;
/** A lock let go of is taken up again when its beats are clear where they
 * would be by now, for this long after: its tempo is known only so finely.
 * Later, or its beats having moved, when a beat at about its tempo is clear
 * anywhere (see MOVED_CONFIDENCE), and stands this much of how its own did.
 * Either way, estimate after estimate for this long (two of them). */
const HOME_GRID_FRAMES = 16 * ONSET_FPS;
const BACK_RATIO = 0.6;
const BACK_FRAMES = ESTIMATE_FRAMES;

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

/** `bpm` in `known`'s octave, where it's that tempo's double or half: the
 * one a short stretch takes for the beat isn't always the one a long one
 * does. Any other tempo as it is. */
function inOctaveOf(known: number, bpm: number): number {
  const folded = foldOctave(known, bpm);
  return Math.abs(folded / known - 1) <= SAME_TEMPO ? folded : bpm;
}

/** `perEstimate` of the way there, for an estimate that counts for `worth`
 * frames (see ESTIMATE_FRAMES). */
function share(perEstimate: number, worth: number): number {
  return 1 - (1 - perEstimate) ** (worth / ESTIMATE_FRAMES);
}

/** The tempo of a curve, where it's long enough to look for one in. */
function tempoIn(osf: Float32Array): TempoEstimate | null {
  return osf.length >= TEMPO_MIN_FRAMES
    ? estimateTempo(osf, { minFrames: TEMPO_MIN_FRAMES })
    : null;
}

/** Whether an estimate over `frames` frames is one to lock on to: at a
 * song's start (`fresh`), or once it has danced to it, at `known` last. */
function isSure(
  est: TempoEstimate,
  frames: number,
  fresh: boolean,
  known?: number,
): boolean {
  const again =
    known !== undefined &&
    Math.abs(foldOctave(known, est.bpm) / known - 1) <= SAME_TEMPO;
  return (
    est.confidence >= (again ? AGAIN_CONFIDENCE : LOCK_CONFIDENCE) &&
    frames >= (TEMPO_MIN_BEATS * 60 * ONSET_FPS) / est.bpm &&
    (fresh || frames >= TEMPO_FULL_FRAMES)
  );
}

/** How clearly a lock's beats must stand to be heard, for how clearly they
 * usually do. */
function heardFrom(usual: number, ratio: number): number {
  return Math.max(CHANCE_STRENGTH, usual * ratio);
}

/** A lock that was let go of: its grid as it was at `lostFrame`, how
 * clearly its beats stood, and how far it was trusted. */
interface Home extends LiveGrid {
  usual: number;
  lostFrame: number;
  trust: number;
}

/** A tempo to lock on, and how clearly its beats stand (0: not known yet). */
interface KnownTempo {
  bpm: number;
  usual: number;
}

/**
 * Tracks the beat grid of what's playing, steadily: one estimate never
 * swings it. It works on two views of what's heard.
 *
 * The long one (up to 20 s) is for the tempo: finding it, and moving to a
 * confident, lasting other one. It is slow to see a song change part, the
 * last one still filling most of it. A song's start has no last part: a
 * clear beat is locked on to there in four seconds or so.
 *
 * The short one (the lock's last few beats) is for the beat itself, and is
 * read where the lock has its beats: whether they're there, and how far
 * off them. The lock follows them, its tempo with it, and nothing heard
 * anywhere else moves it while they're there: a groove has as much between
 * its beats as on them. Once they aren't, a clear beat at about its tempo
 * somewhere else is where they have moved to (a band back in from a break)
 * and the lock goes with them. Beats that drop out (a part with nothing
 * keeping time, another tempo's) are
 * let go of within seconds, not danced on until the long view agrees; a
 * break of a bar or two is too short for that. From there only what comes
 * after counts, so the part just left can't outvote what's playing; and
 * the lock let go of is kept (`home`), since a song comes back to it:
 * taken up again where its beats would be by now, if they're soon back,
 * or wherever its tempo's beat is clear, later.
 *
 * Its beats hold through a stretch where the drums are on the off-beats,
 * for as long as they'd been on the beats (`trust`): a lock just made
 * gives way at once, one a minute old not for most of another. A new song
 * starts it all over (`reset`).
 */
export class LiveTempo {
  grid: LiveGrid | null = null;
  confidence = 0;
  /** The last estimate had the drums on the lock's off-beats, and the lock
   * held. */
  offbeat = false;
  /** A tempo confident estimates are holding to (not the lock's, where
   * there is one), and for how long, in frames. */
  private pending: { bpm: number; held: number } | null = null;
  /** How long estimates have had the drums on the lock's beats, less how
   * long they have since had them on its off-beats, in frames
   * (0..TRUST_MAX_FRAMES). */
  private trust = 0;
  /** How clearly the lock's beats usually stand where it has them (see
   * BeatOnGrid.strength, USUAL_FRAMES); 0 until they've been looked for. */
  private usual = 0;
  /** How long of the beat being clear `usual` is over, in frames (up to
   * USUAL_FRAMES). */
  private usualOver = 0;
  /** How long the lock's beat has gone unheard, in frames (see LOST_BEATS),
   * and about where it stopped: where the part without it began. */
  private unheard = 0;
  private unheardFrom = 0;
  /** The frame the last estimate ended at. */
  private lastFrame = 0;
  /** The lock it was on before this one (or before it lost the beat). */
  private home: Home | null = null;
  /** How long estimates have heard `home`'s beat, one after the other, in
   * frames; null while they don't. And the lock's own, somewhere other
   * than where it has it. */
  private heardHome: number | null = null;
  private heardMoved: number | null = null;
  /** No view reaches back past this frame: where the part it's in began,
   * as far as it knows. */
  private floor = 0;

  /**
   * A new estimate from the frames ending at `endFrame`, none before
   * `sinceFrame` (where the song began). Returns whether the grid is locked
   * afterwards.
   */
  update(env: LiveEnvelopes, endFrame: number, sinceFrame = 0): boolean {
    this.offbeat = false;
    const from = Math.max(
      endFrame - TEMPO_MAX_FRAMES,
      sinceFrame,
      this.floor,
      env.firstFrame,
    );
    const bands = env.slice(from, endFrame);
    const osf = onsetStrength(bands);
    const est = tempoIn(osf);
    this.confidence = est?.confidence ?? 0;
    const sure = est && isSure(est, osf.length, false) ? est : null;
    const since = this.lastFrame > 0 ? endFrame - this.lastFrame : 0;
    this.lastFrame = endFrame;
    const worth = Math.min(since, ESTIMATE_FRAMES);
    if (!this.grid) {
      return (
        this.backHome(osf, endFrame, worth) || this.find(est, osf, from, worth)
      );
    }
    if (sure) this.followTempo(sure, from, worth);
    return this.followBeat(bands, osf, endFrame, since, worth);
  }

  /** The last `RECENT_BEATS` beats of `osf` at `bpm`: its beat there,
   * wherever it falls (at that tempo, or one within `within` of it, a
   * ratio), and the frame they start at. Null with less than that heard. */
  private recent(
    osf: Float32Array,
    endFrame: number,
    bpm: number,
    within = RECENT_TEMPO_WITHIN,
  ) {
    const frames = Math.round((RECENT_BEATS * 60 * ONSET_FPS) / bpm);
    if (osf.length < frames) return null;
    return {
      from: endFrame - frames,
      beat: beatAtTempo(osf.subarray(osf.length - frames), bpm, within),
    };
  }

  /** A grid whose beats were lost (`known`: its tempo, and how clearly they
   * stood), found again in the last bars somewhere else, or a little
   * faster or slower (see MOVED_CONFIDENCE): the grid, and the frame it's
   * heard from. Null where there's none that clear. */
  private elsewhere(osf: Float32Array, endFrame: number, known: KnownTempo) {
    const now = this.recent(osf, endFrame, known.bpm, SAME_TEMPO);
    if (!now?.beat || now.beat.strength < known.usual * BACK_RATIO) return null;
    const sameTempo =
      Math.abs(now.beat.bpm / known.bpm - 1) <= RECENT_TEMPO_WITHIN;
    if (now.beat.confidence < (sameTempo ? CLEAR_CONFIDENCE : MOVED_CONFIDENCE))
      return null;
    return {
      bpm: now.beat.bpm,
      offsetMs: now.from * FRAME_MS + now.beat.offsetMs,
      from: now.from,
    };
  }

  /** How clearly a grid's beats stand in the last `beats` of them in `osf`
   * (see beatOnGrid), `overMs` on from where it has them; and a beat of
   * theirs there, in capture ms. Null with less than that heard. */
  private onGrid(
    osf: Float32Array,
    endFrame: number,
    grid: LiveGrid,
    beats: number,
    overMs = 0,
    withinMs = ON_GRID_WITHIN_MS,
  ) {
    const frames = Math.round((beats * 60 * ONSET_FPS) / grid.bpm);
    if (osf.length < frames) return null;
    const fromMs = (endFrame - frames) * FRAME_MS;
    const on = beatOnGrid(
      osf.subarray(osf.length - frames),
      grid.bpm,
      grid.offsetMs + overMs - fromMs,
      withinMs,
    );
    return on && { strength: on.strength, beatMs: fromMs + on.offsetMs };
  }

  /** Whether the lock's beat is in the last bar heard, on its beats. */
  private inLastBar(osf: Float32Array, endFrame: number): boolean {
    const bar = this.onGrid(
      osf,
      endFrame,
      this.grid as LiveGrid,
      LAST_BAR_BEATS,
    );
    return !!bar && bar.strength >= heardFrom(this.usual, CLEAR_RATIO);
  }

  /** The lock as it is, to keep once it's let go of. */
  private leaving(): Home {
    return {
      ...(this.grid as LiveGrid),
      usual: this.usual,
      lostFrame: this.lastFrame,
      trust: this.trust,
    };
  }

  /** Not locked, and `whole` the estimate over all it has heard: on to a
   * tempo that estimates it's sure of (this one counting for `worth`
   * frames) have held to for FIND_FRAMES, once its beat is in the last
   * bars too. */
  private find(
    whole: TempoEstimate | null,
    osf: Float32Array,
    from: number,
    worth: number,
  ): boolean {
    const home = this.home;
    let est =
      whole && isSure(whole, osf.length, !home, home?.bpm) ? whole : null;
    let at = from;
    if (!est && osf.length > TEMPO_FULL_FRAMES) {
      // No beat in all it's heard: one that's only just come in, then, in
      // the last of it.
      const tail = tempoIn(osf.subarray(osf.length - TEMPO_FULL_FRAMES));
      if (tail && isSure(tail, TEMPO_FULL_FRAMES, false, home?.bpm)) {
        est = tail;
        at = from + osf.length - TEMPO_FULL_FRAMES;
        this.confidence = tail.confidence;
      }
    }
    if (!est) return false;
    // In the octave it was last dancing in, where it's that tempo again.
    const bpm = home ? inOctaveOf(home.bpm, est.bpm) : est.bpm;
    if (!this.pending || Math.abs(bpm / this.pending.bpm - 1) > SAME_TEMPO) {
      this.pending = { bpm, held: 0 };
      return false;
    }
    this.pending.held += worth;
    if (this.pending.held < FIND_FRAMES) return false;
    // Its beat is to be in the last bars too, and is put where they have
    // it: a tempo alone is found in anything, now and then.
    const now = this.recent(osf, from + osf.length, bpm);
    if (!now?.beat || now.beat.confidence < CLEAR_CONFIDENCE) return false;
    this.lock({ bpm, usual: 0 }, now.from * FRAME_MS + now.beat.offsetMs, at);
    return true;
  }

  /** On to `tempo`, a beat of it at `offsetMs`, the part it's in heard
   * from `floor`. The lock left (if at another tempo) is the one to come
   * back to. */
  private lock(tempo: KnownTempo, offsetMs: number, floor: number): void {
    const left = this.grid ? this.leaving() : this.home;
    this.home =
      left &&
      Math.abs(foldOctave(tempo.bpm, left.bpm) / tempo.bpm - 1) > SAME_TEMPO
        ? left
        : null;
    this.grid = { bpm: tempo.bpm, offsetMs };
    this.usual = tempo.usual;
    this.usualOver = tempo.usual > 0 ? USUAL_FRAMES : 0;
    this.floor = floor;
    this.pending = null;
    this.trust = 0;
    this.unheard = 0;
    this.heardHome = null;
    this.heardMoved = null;
  }

  /** Whether the lock it was on before is back (see HOME_GRID_FRAMES),
   * estimate after estimate (this one counting for `worth` frames) for
   * BACK_FRAMES. Taken up at once then. */
  private backHome(
    osf: Float32Array,
    endFrame: number,
    worth: number,
  ): boolean {
    const home = this.home;
    if (!home) return false;
    // Not long gone, its beats are where they would be by now, if they are
    // back.
    const there =
      endFrame - home.lostFrame <= HOME_GRID_FRAMES
        ? this.onGrid(osf, endFrame, home, RECENT_BEATS)
        : null;
    const onGrid =
      there &&
      there.strength >=
        Math.max(BACK_STRENGTH, heardFrom(home.usual, CLEAR_RATIO))
        ? there
        : null;
    const moved = onGrid ? null : this.elsewhere(osf, endFrame, home);
    if (!onGrid && !moved) {
      this.heardHome = null;
      return false;
    }
    this.heardHome = this.heardHome === null ? 0 : this.heardHome + worth;
    if (this.heardHome < BACK_FRAMES) return false;
    if (onGrid) {
      // The lock it was, taken up again.
      const frames = Math.round((RECENT_BEATS * 60 * ONSET_FPS) / home.bpm);
      this.lock(home, onGrid.beatMs, endFrame - frames);
      this.trust = home.trust;
    } else if (moved) {
      this.lock(
        { bpm: moved.bpm, usual: home.usual },
        moved.offsetMs,
        moved.from,
      );
    }
    return true;
  }

  /**
   * Locked, and the long view sure of a tempo. The lock's (or its double or
   * half): as it should be. Another: the lock moves to it once estimates
   * (this one counting for `worth` frames) have held to it for
   * RELOCK_FRAMES.
   */
  private followTempo(est: TempoEstimate, from: number, worth: number): void {
    const grid = this.grid as LiveGrid;
    const folded = foldOctave(grid.bpm, est.bpm);
    if (Math.abs(folded / grid.bpm - 1) <= SAME_TEMPO) {
      this.pending = null;
      return;
    }
    if (
      !this.pending ||
      Math.abs(est.bpm / this.pending.bpm - 1) > SAME_TEMPO
    ) {
      this.pending = { bpm: est.bpm, held: 0 };
      return;
    }
    this.pending.held += worth;
    if (this.pending.held >= RELOCK_FRAMES) {
      this.lock(
        { bpm: est.bpm, usual: 0 },
        from * FRAME_MS + est.offsetMs,
        this.floor,
      );
    }
  }

  /**
   * Locked: its beats in what was just heard, `since` frames after the last
   * look (and counting for `worth` of them, where it moves anything).
   * Unheard, they are held where they were, till it's been too long (see
   * LOST_BEATS) and the lock is let go; or the lock before is taken up, if
   * it's that one's beat now. Clear, they and the tempo are pulled toward
   * where they're heard: unless the drums (`bands`' low and mid) are on the
   * off-beats, which the lock holds out against while it's trusted.
   */
  private followBeat(
    bands: Float32Array[],
    osf: Float32Array,
    endFrame: number,
    since: number,
    worth: number,
  ): boolean {
    const grid = this.grid as LiveGrid;
    const half = 30000 / grid.bpm;
    const now = this.recent(osf, endFrame, grid.bpm);
    const on = this.onGrid(osf, endFrame, grid, RECENT_BEATS);
    const between = this.onGrid(osf, endFrame, grid, RECENT_BEATS, half);
    if (!now || !on || !between) return true;
    const clearFrom = heardFrom(this.usual, CLEAR_RATIO);
    const clear =
      this.usual === 0 ||
      on.strength >= clearFrom ||
      between.strength >= heardFrom(this.usual, BETWEEN_RATIO);
    if (now.beat && now.beat.confidence >= CLEAR_CONFIDENCE) {
      // Where the last bars have the beat clearest, against where the lock
      // has it: in half beats, and from its nearest beat, in ms.
      const clearest = now.from * FRAME_MS + now.beat.offsetMs;
      const halves = (clearest - grid.offsetMs) / half;
      const over = (halves - 2 * Math.round(halves / 2)) * half;
      if (
        // Not agreed with yet (just locked, or picked up from before): its
        // beats go there, unless that's where they are, or half-way between.
        (this.trust === 0 &&
          Math.abs(halves - Math.round(halves)) * half > ON_GRID_WITHIN_MS) ||
        // Not heard on its beats, and clear a little over from them.
        (!clear &&
          on.strength < heardFrom(this.usual, LOST_RATIO) &&
          Math.abs(over) <= NEAR_WITHIN_MS)
      ) {
        this.grid = { bpm: grid.bpm, offsetMs: clearest };
        return true;
      }
    }
    if (!clear && on.strength < heardFrom(this.usual, LOST_RATIO)) {
      if (this.backHome(osf, endFrame, worth)) return true;
      // Its own beat, somewhere else by now (as with a lock let go of: see
      // backHome): taken up there, without letting go.
      const moved = this.elsewhere(osf, endFrame, {
        bpm: grid.bpm,
        usual: this.usual,
      });
      if (!moved) this.heardMoved = null;
      else if (this.heardMoved === null) this.heardMoved = 0;
      else {
        this.heardMoved += worth;
        if (this.heardMoved >= BACK_FRAMES) {
          this.grid = { bpm: moved.bpm, offsetMs: moved.offsetMs };
          this.trust = 0;
          this.unheard = 0;
          this.heardMoved = null;
          return true;
        }
      }
      if (this.inLastBar(osf, endFrame)) {
        this.unheard = Math.max(0, this.unheard - since);
        return true;
      }
      // Not heard once most of the last beats are without it: the last
      // of them with it are the first few.
      if (this.unheard === 0) {
        this.unheardFrom =
          now.from + Math.round((endFrame - now.from) * UNHEARD_FROM);
      }
      this.unheard += since;
      if (this.unheard * FRAME_MS < (LOST_BEATS * 60000) / grid.bpm)
        return true;
      // Gone. What's found next is in what's come since it went.
      this.home = this.leaving();
      this.heardHome = null;
      this.floor = this.unheardFrom;
      this.grid = null;
      this.pending = null;
      this.trust = 0;
      this.usual = 0;
      this.unheard = 0;
      return false;
    }
    this.unheard = Math.max(0, this.unheard - since);
    this.heardHome = null;
    this.heardMoved = null;
    if (!clear) return true;
    this.usualOver = Math.min(
      USUAL_FRAMES,
      this.usualOver + Math.max(1, worth),
    );
    this.usual +=
      ((Math.max(on.strength, between.strength) - this.usual) *
        Math.max(1, worth)) /
      this.usualOver;
    const beat = 60000 / grid.bpm;
    const ref =
      grid.offsetMs +
      Math.round((endFrame * FRAME_MS - grid.offsetMs) / beat) * beat;
    /** How far a beat at `ms` is from the lock's nearest. */
    const from = (ms: number) => {
      const err = ms - ref;
      return err - Math.round(err / beat) * beat;
    };
    let bpm = grid.bpm;
    let offsetMs = ref;
    // Which of the two the drums are on, the low and the mid band: hats
    // are as often between the beats as on them.
    const frames = Math.round((RECENT_BEATS * 60 * ONSET_FPS) / grid.bpm);
    const drums = onsetStrength(
      bands.slice(0, 2).map((band) => band.subarray(band.length - frames)),
    );
    const onDrums = this.onGrid(drums, endFrame, grid, RECENT_BEATS);
    const offDrums = this.onGrid(drums, endFrame, grid, RECENT_BEATS, half);
    if (!offDrums || (onDrums && onDrums.strength >= offDrums.strength)) {
      this.trust = Math.min(TRUST_MAX_FRAMES, this.trust + worth);
      if (on.strength >= clearFrom) {
        // The tempo that has the last bars' beats clearest: the lock's, or
        // one a little off it (see TEMPO_STEPS).
        let best = on;
        let toward = grid.bpm;
        for (const step of TEMPO_STEPS) {
          const tried = grid.bpm * (1 + step);
          const at = this.onGrid(
            osf,
            endFrame,
            { bpm: tried, offsetMs: ref },
            RECENT_BEATS,
          );
          if (!at || at.strength <= best.strength) continue;
          best = at;
          toward = tried;
        }
        if (best.strength < on.strength * TEMPO_MARGIN) {
          best = on;
          toward = grid.bpm;
        }
        // Its beats toward where they're heard, and its tempo toward that
        // one; or, that being its own, with its beats: late ones are a
        // slower tempo's.
        const period = 60000 / toward;
        let err = best.beatMs - ref;
        err -= Math.round(err / period) * period;
        offsetMs += err * share(PHASE_FOLLOW, worth);
        if (toward !== grid.bpm)
          bpm += (toward - bpm) * share(TEMPO_PULL, worth);
        else if (Math.abs(err) < ON_GRID_WITHIN_MS - 1)
          bpm *= 1 - (TEMPO_FOLLOW * (err / beat) * worth) / ESTIMATE_FRAMES;
      }
    } else if (this.trust > 0) {
      // On the lock's off-beats: held out against while it has trust left.
      this.trust = Math.max(0, this.trust - worth);
      this.offbeat = true;
    } else {
      // Past that they are the beats, and the lock goes over to them.
      offsetMs += from(offDrums.beatMs);
    }
    this.grid = { bpm, offsetMs };
    return true;
  }

  reset(): void {
    this.grid = null;
    this.pending = null;
    this.confidence = 0;
    this.offbeat = false;
    this.trust = 0;
    this.usual = 0;
    this.usualOver = 0;
    this.unheard = 0;
    this.home = null;
    this.heardHome = null;
    this.heardMoved = null;
    this.floor = 0;
    this.lastFrame = 0;
  }
}
