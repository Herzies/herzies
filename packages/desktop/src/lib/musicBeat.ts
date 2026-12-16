import {
  ESTIMATE_FRAMES,
  LiveEnvelopes,
  LiveTempo,
} from "@herzies/shared/beat-tracking";
import type { HeardBeat, MusicBeat } from "@herzies/shared/gl";
import { ONSET_FPS } from "@herzies/shared/rhythm-onsets";
import { isTauri } from "@tauri-apps/api/core";
import { info } from "@tauri-apps/plugin-log";
import { useEffect } from "react";
import { herzies, type LiveFrames } from "../tauri-bridge";
import { LiveClock } from "./liveClock";

/**
 * The beat of the music playing, for your herzie to dance on: in the Town,
 * at Home, in the Herzie window, and (sent through the Town) in everyone
 * else's Town.
 *
 * While music plays and the window is up (useMusicBeat), the app captures
 * what the system plays as band envelopes (tauri-bridge liveCaptureStart),
 * and the beat tracker (@herzies/shared/beat-tracking) locks on to its
 * tempo and phase. Music it hears no beat in (ambient, or a track it's
 * still listening to) is "none": the herzie sways to it calmly instead. A
 * new track, or a stretch of silence (paused, or no permission to hear it),
 * starts it over; the window going down and coming back doesn't (the song's
 * beat went on without it, and is picked up where it is by then). Nothing is
 * kept but the last half-minute's band levels, and nothing leaves but the
 * beat (a dev build can record what's heard, for the tracker's tests:
 * lib/beatRecorder).
 */

/** What's kept of what's heard: the tempo looks at the last 20 s. */
const KEEP_FRAMES = 30 * ONSET_FPS;
/** Silent this long, the beat's gone: paused, or not allowed to hear. */
const SILENT_FRAMES = 1.5 * ONSET_FPS;
/** A beat this close to the one last told (tempo ratio, and phase in ms)
 * isn't news to anyone else: their herzies' own pull covers it. */
const NEWS_TEMPO = 0.005;
const NEWS_PHASE_MS = 25;
/** After a failed start, the next try waits this long. */
const RETRY_MS = 30_000;
/** How far back `wanderMs` looks, in estimates: 10 s. */
const WANDER_ESTIMATES = (10 * ONSET_FPS) / ESTIMATE_FRAMES;

type Listener = (beat: HeardBeat) => void;

/** Where the listening's at, for the BPM meter and the app's log:
 * - off: not listening (no music, the window down, or it couldn't start);
 * - starting: asked to, nothing heard yet;
 * - silent: hearing only silence (paused, or not allowed to hear the
 *   system's audio: macOS gives silence, not an error);
 * - listening: hearing music, no beat locked on yet (`current` "none");
 * - locked: on the beat (`current`). */
export type BeatStatus = "off" | "starting" | "silent" | "listening" | "locked";

class MusicBeatTracker {
  /** The beat now (`performance.now()` ms); "none" while the music heard
   * has none; null with nothing heard. */
  current: HeardBeat = null;
  status: BeatStatus = "off";
  /** How far the beat has been moved about over the last 10 s, ms either
   * way: half the span of where its beats fell. A tempo that wanders, or a
   * beat it can't settle on, shows here while the BPM reads right (the
   * dance slides with it). */
  wanderMs = 0;
  /** What's playing, as useMusicBeat is told it: the artist and the title,
   * a line each. */
  track: string | null = null;
  /** Handed every batch heard, as it comes (lib/beatRecorder). */
  heard: ((f: LiveFrames) => void) | null = null;
  /** The beat last told to listeners. */
  private told: HeardBeat = null;
  private readonly listeners = new Set<Listener>();
  /** Bumped on every start and stop: an older capture's frames, or a start
   * that's been stopped since, are let go. */
  private session = 0;
  private running = false;
  private failedAt = Number.NEGATIVE_INFINITY;
  private supported: Promise<boolean> | null = null;
  private env = new LiveEnvelopes(KEEP_FRAMES);
  private tempo = new LiveTempo();
  private clock = new LiveClock();
  /** The frame the track began at (the tempo looks no further back). */
  private since = 0;
  private lastEstimate = 0;
  /** How long after capture it's heard, when the capture doesn't stamp
   * that itself (Windows), ms. */
  private lagMs = 0;
  /** The beat it was on when it stopped listening, on the wall clock (the
   * page's can stand still while the machine sleeps): picked up when it
   * listens again (see start), unless the music has stopped or changed
   * since (forget, newTrack). */
  private held: MusicBeat | null = null;
  /** Where the beats fell at each of the last estimates, ms from where
   * they fell when it locked on (a ring), and at the latest; how many
   * estimates since. */
  private readonly phases = new Float32Array(WANDER_ESTIMATES);
  private phaseAt = 0;
  private phaseCount = 0;

  /** What's heard now falls on the beat's off-beats, and the beat is
   * holding out against it (see LiveTempo). */
  get offbeat(): boolean {
    return this.status === "locked" && this.tempo.offbeat;
  }

  async start(): Promise<void> {
    if (this.running || performance.now() - this.failedAt < RETRY_MS) return;
    this.running = true;
    const session = ++this.session;
    this.env = new LiveEnvelopes(KEEP_FRAMES);
    this.tempo = new LiveTempo();
    this.clock = new LiveClock();
    this.since = this.lastEstimate = 0;
    this.phaseAt = this.phaseCount = this.wanderMs = 0;
    if (this.held) {
      // The song it was on the beat of is still playing, and its beat went
      // on unheard: on it at once, rather than swaying through the seconds
      // a tempo takes to hear again.
      this.set({ at: this.held.at - epochLead(), ms: this.held.ms });
      this.setStatus(
        "locked",
        `${(60000 / this.held.ms).toFixed(1)} bpm, picked up`,
      );
    } else this.setStatus("starting");
    const failed = (why: string) => {
      if (session !== this.session) return;
      this.running = false;
      this.failedAt = performance.now();
      this.set(null);
      this.setStatus("off", why);
    };
    this.supported ??= herzies.liveCaptureSupported().catch(() => false);
    if (!(await this.supported))
      return failed("this system can't capture its audio");
    if (session !== this.session) return;
    try {
      const capture = await herzies.liveCaptureStart((f) => {
        if (session === this.session) this.onFrames(f);
      });
      // Stopped while it started: the stop came before there was anything
      // to stop.
      if (session !== this.session) {
        await herzies.liveCaptureStop();
        return;
      }
      this.lagMs = capture.stampsHeard ? 0 : outputDelayMs();
      // Listening now: a sway until a beat's heard (or silence is).
      if (this.status === "starting") this.set("none");
    } catch (e) {
      failed(`capture didn't start: ${e}`);
    }
  }

  /** Stops listening: no beat till it listens again, when the one it was on
   * is picked up (see `held`). */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.session++;
    herzies.liveCaptureStop().catch(() => {});
    const beat = this.current;
    this.held =
      beat && beat !== "none"
        ? { at: beat.at + epochLead(), ms: beat.ms }
        : null;
    this.set(null);
    this.setStatus("off");
  }

  /** The music's stopped: what plays next may start anywhere in a song, so
   * the beat kept by `stop` isn't picked up. */
  forget(): void {
    this.held = null;
  }

  /** A new track: its beat is its own, and it's swayed to till it's heard. */
  newTrack(): void {
    this.held = null;
    this.tempo.reset();
    this.since = this.env.endFrame;
    if (this.status === "locked") this.setStatus("listening", "a new track");
    if (this.status === "listening") this.set("none");
  }

  /** Told when the beat changes enough to matter to others (see NEWS_*). */
  onNews(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private onFrames(f: LiveFrames): void {
    this.heard?.(f);
    this.clock.onFrames(f.frame, f.epochMs);
    this.env.push(f.frame, f.low, f.mid, f.high);
    const end = this.env.endFrame;
    // A new estimate as often as one counts for: each quarter second heard.
    if (end - this.lastEstimate < ESTIMATE_FRAMES) return;
    this.lastEstimate = end;
    if (this.env.silent(end - SILENT_FRAMES, end)) {
      // Paused or unheard: when it's back, it may be anywhere in the song.
      this.tempo.reset();
      this.since = end;
      this.held = null;
      this.set(null);
      this.setStatus("silent");
      return;
    }
    if (this.held) {
      // Picked up from before (see start). The tempo takes it as its lock,
      // which it holds as it does through a breakdown: what's heard from
      // here pulls it in or, another song after all, moves it.
      this.tempo.grid = {
        bpm: 60000 / this.held.ms,
        offsetMs: this.clock.atEpoch(this.held.at) - this.lagMs,
      };
      this.held = null;
    }
    this.tempo.update(this.env, end, this.since);
    const grid = this.tempo.grid;
    if (!grid) {
      this.set("none");
      this.setStatus("listening");
      return;
    }
    if (this.status !== "locked")
      this.setStatus("locked", `${grid.bpm.toFixed(1)} bpm`);
    // Capture ms to the page's clock: atPerf(0) is the capture ms heard at
    // performance.now() 0.
    const beat = {
      at: grid.offsetMs - this.clock.atPerf(0) + this.lagMs,
      ms: 60000 / grid.bpm,
    };
    this.noteWander(beat);
    this.set(beat);
  }

  /** Where `next`'s beats fall against the ones before it, for wanderMs. */
  private noteWander(next: MusicBeat): void {
    const prev = this.current;
    if (!prev || prev === "none") {
      // Just locked on: nothing to have moved from.
      this.phaseAt = this.phaseCount = 0;
    } else {
      let moved = (next.at - prev.at) % next.ms;
      if (moved > next.ms / 2) moved -= next.ms;
      else if (moved < -next.ms / 2) moved += next.ms;
      this.phaseAt += moved;
    }
    this.phases[this.phaseCount++ % WANDER_ESTIMATES] = this.phaseAt;
    let lo = this.phaseAt;
    let hi = this.phaseAt;
    for (let i = Math.min(this.phaseCount, WANDER_ESTIMATES) - 1; i >= 0; i--) {
      lo = Math.min(lo, this.phases[i]);
      hi = Math.max(hi, this.phases[i]);
    }
    this.wanderMs = (hi - lo) / 2;
  }

  /** Moves to `status`, noted in the app's log (`detail`: why, or what). */
  private setStatus(status: BeatStatus, detail?: string): void {
    if (this.status === status) return;
    this.status = status;
    if (isTauri())
      info(`Music beat: ${status}${detail ? ` (${detail})` : ""}`).catch(
        () => {},
      );
  }

  private set(beat: HeardBeat): void {
    this.current = beat;
    if (!isNews(this.told, beat)) return;
    this.told = beat;
    for (const l of this.listeners) l(beat);
  }
}

function isNews(told: HeardBeat, beat: HeardBeat): boolean {
  if (told === null || beat === null || told === "none" || beat === "none")
    return told !== beat;
  if (Math.abs(beat.ms / told.ms - 1) > NEWS_TEMPO) return true;
  let off = (beat.at - told.at) % beat.ms;
  if (off > beat.ms / 2) off -= beat.ms;
  if (off < -beat.ms / 2) off += beat.ms;
  return Math.abs(off) > NEWS_PHASE_MS;
}

/** The wall clock's lead on the page's (`performance.now()`), ms. */
function epochLead(): number {
  return Date.now() - performance.now();
}

/** The output's delay, ms, as the page's audio sees it (0 if it can't say). */
function outputDelayMs(): number {
  try {
    const ctx = new AudioContext();
    const s = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    void ctx.close();
    return Number.isFinite(s) ? Math.min(500, Math.max(0, s * 1000)) : 0;
  } catch {
    return 0;
  }
}

export const musicBeat = new MusicBeatTracker();

/** The beat now, for a herzie view to read every frame. */
export const currentMusicBeat = (): HeardBeat => musicBeat.current;

/**
 * Listens for the beat while music is `playing` and the window is `visible`;
 * a new `track` (artist and title) starts it over. The window going down
 * and coming back doesn't: the song's beat is picked up again.
 */
export function useMusicBeat(
  playing: boolean,
  visible: boolean,
  track: string | null,
): void {
  useEffect(() => {
    if (!playing) {
      // Stopped (by the cleanup below, if it was listening), and not for
      // the window: the beat it kept is no good for what plays next.
      musicBeat.forget();
      return;
    }
    if (!visible) return;
    void musicBeat.start();
    return () => musicBeat.stop();
  }, [playing, visible]);
  useEffect(() => {
    musicBeat.track = track;
    if (track !== null) musicBeat.newTrack();
  }, [track]);
}
