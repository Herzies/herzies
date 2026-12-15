import { LiveEnvelopes, LiveTempo } from "@herzies/shared/beat-tracking";
import type { HeardBeat } from "@herzies/shared/gl";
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
 * starts it over. Nothing is kept but the last half-minute's band levels,
 * and nothing leaves but the beat.
 */

/** What's kept of what's heard: the tempo looks at the last 20 s. */
const KEEP_FRAMES = 30 * ONSET_FPS;
/** The tempo is re-estimated every this many frames heard (250 ms). */
const ESTIMATE_EVERY = 25;
/** Silent this long, the beat's gone: paused, or not allowed to hear. */
const SILENT_FRAMES = 1.5 * ONSET_FPS;
/** A beat this close to the one last told (tempo ratio, and phase in ms)
 * isn't news to anyone else: their herzies' own pull covers it. */
const NEWS_TEMPO = 0.005;
const NEWS_PHASE_MS = 25;
/** After a failed start, the next try waits this long. */
const RETRY_MS = 30_000;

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

  async start(): Promise<void> {
    if (this.running || performance.now() - this.failedAt < RETRY_MS) return;
    this.running = true;
    const session = ++this.session;
    this.env = new LiveEnvelopes(KEEP_FRAMES);
    this.tempo = new LiveTempo();
    this.clock = new LiveClock();
    this.since = this.lastEstimate = 0;
    this.setStatus("starting");
    const failed = (why: string) => {
      if (session !== this.session) return;
      this.running = false;
      this.failedAt = performance.now();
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

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.session++;
    herzies.liveCaptureStop().catch(() => {});
    this.set(null);
    this.setStatus("off");
  }

  /** A new track: its beat is its own, and it's swayed to till it's heard. */
  newTrack(): void {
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
    this.clock.onFrames(f.frame, f.epochMs);
    this.env.push(f.frame, f.low, f.mid, f.high);
    const end = this.env.endFrame;
    if (end - this.lastEstimate < ESTIMATE_EVERY) return;
    this.lastEstimate = end;
    if (this.env.silent(end - SILENT_FRAMES, end)) {
      // Paused or unheard: when it's back, it may be anywhere in the song.
      this.tempo.reset();
      this.since = end;
      this.set(null);
      this.setStatus("silent");
      return;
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
    this.set({
      at: grid.offsetMs - this.clock.atPerf(0) + this.lagMs,
      ms: 60000 / grid.bpm,
    });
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
 * Listens for the beat while `on` (music playing, the window up); a new
 * `track` (artist and title) starts it over.
 */
export function useMusicBeat(on: boolean, track: string | null): void {
  useEffect(() => {
    if (!on) return;
    void musicBeat.start();
    return () => musicBeat.stop();
  }, [on]);
  useEffect(() => {
    if (track !== null) musicBeat.newTrack();
  }, [track]);
}
