import type { HeardBeat, MusicBeat } from "@herzies/shared/gl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { groove } from "../../../shared/src/rhythm-testkit";
import { herzies, type LiveFrames } from "../tauri-bridge";
import { musicBeat } from "./musicBeat";

/** The page's clock and the wall clock, moved together by the test. */
const PERF_TO_EPOCH = 1_700_000_000_000;
let perf = 50_000;

/** Starts a capture whose frames the test feeds. */
async function capture(): Promise<(f: LiveFrames) => void> {
  let feed: ((f: LiveFrames) => void) | null = null;
  vi.spyOn(herzies, "liveCaptureSupported").mockResolvedValue(true);
  vi.spyOn(herzies, "liveCaptureStop").mockResolvedValue();
  vi.spyOn(herzies, "liveCaptureStart").mockImplementation(async (on) => {
    feed = on;
    return { sampleRate: 48000, backend: "coreaudio-tap", stampsHeard: true };
  });
  await musicBeat.start();
  if (!feed) throw new Error("capture never started");
  return feed;
}

/** Plays `bands` into the capture from frame `from` as it would arrive:
 * 50 ms batches, each stamped with when its first frame was heard, with
 * frame 0 heard at page time `frame0Perf`. */
function play(
  feed: (f: LiveFrames) => void,
  bands: Float32Array[],
  from: number,
  frame0Perf: number,
) {
  for (let i = 0; i < bands[0].length; i += 5) {
    const frame = from + i;
    perf = frame0Perf + (frame + 5) * 10;
    feed({
      frame,
      epochMs: frame0Perf + frame * 10 + PERF_TO_EPOCH,
      low: [...bands[0].subarray(i, i + 5)],
      mid: [...bands[1].subarray(i, i + 5)],
      high: [...bands[2].subarray(i, i + 5)],
    });
  }
}

/** How far `beat` is from beats at page time `beatAt`, ms. */
function phaseError(beat: MusicBeat, beatAt: number): number {
  const d = (((beat.at - beatAt) % beat.ms) + beat.ms) % beat.ms;
  return Math.min(d, beat.ms - d);
}

describe("musicBeat", () => {
  vi.spyOn(performance, "now").mockImplementation(() => perf);
  vi.spyOn(Date, "now").mockImplementation(() => perf + PERF_TO_EPOCH);

  afterEach(() => {
    musicBeat.stop();
    musicBeat.forget();
    vi.restoreAllMocks();
    vi.spyOn(performance, "now").mockImplementation(() => perf);
    vi.spyOn(Date, "now").mockImplementation(() => perf + PERF_TO_EPOCH);
  });

  it("finds the beat on the page's clock, and lets it go on a new track and in silence", async () => {
    const feed = await capture();
    const news: HeardBeat[] = [];
    const off = musicBeat.onNews((b) => news.push(b));
    const frame0 = perf;
    play(feed, groove(124, 180, 20, 4, true), 0, frame0);

    const beat = musicBeat.current;
    if (!beat || beat === "none") throw new Error("no beat heard");
    expect(beat.ms).toBeCloseTo(60000 / 124, 0);
    // The groove's beats, heard from 180 ms after frame 0.
    expect(phaseError(beat, frame0 + 180)).toBeLessThan(15);
    // Others hear of it once it locks, not on every small nudge after.
    expect(news.length).toBeGreaterThanOrEqual(1);
    expect(news.length).toBeLessThan(10);
    expect(news.at(-1)).not.toBeNull();

    // A new track is swayed to till its beat's heard.
    musicBeat.newTrack();
    expect(musicBeat.current).toBe("none");
    expect(news.at(-1)).toBe("none");

    // A new song, then the music stopping.
    play(feed, groove(96, 50, 20, 5, true), 2000, frame0);
    const next = musicBeat.current;
    if (!next || next === "none") throw new Error("no beat heard");
    expect(next.ms).toBeCloseTo(60000 / 96, 0);
    const quiet = [0, 1, 2].map(() => new Float32Array(200));
    play(feed, quiet, 4000, frame0);
    expect(musicBeat.current).toBeNull();
    off();
  });

  it("hears music with no beat as none, from the start, and silence as nothing", async () => {
    const feed = await capture();
    // Listening, nothing heard yet: a sway, not the dance at its own pace.
    expect(musicBeat.current).toBe("none");
    // A held pad: music, but no beat in it.
    const pad = [0, 1, 2].map(() => new Float32Array(2000).fill(0.1));
    play(feed, pad, 0, perf);
    expect(musicBeat.current).toBe("none");
    expect(musicBeat.status).toBe("listening");
    const quiet = [0, 1, 2].map(() => new Float32Array(200));
    play(feed, quiet, 2000, perf);
    expect(musicBeat.current).toBeNull();
  });

  it("has no beat while it isn't listening", async () => {
    const feed = await capture();
    play(feed, groove(124, 180, 20, 4, true), 0, perf);
    expect(musicBeat.current).not.toBeNull();
    musicBeat.stop();
    expect(musicBeat.current).toBeNull();
    expect(herzies.liveCaptureStop).toHaveBeenCalled();
    // Frames still on their way from the stopped capture change nothing.
    play(feed, groove(124, 180, 20, 4, true), 2000, perf);
    expect(musicBeat.current).toBeNull();
  });

  it("says how far the beat has been moved about lately", async () => {
    const feed = await capture();
    const frame0 = perf;
    play(feed, groove(124, 180, 30, 4, true), 0, frame0);
    // A steady groove: its beats stay where they are.
    expect(musicBeat.wanderMs).toBeLessThan(10);

    // The same tempo, its beats 50 ms later from here (as near as another
    // drum's attack is): moved onto.
    const beatMs = 60000 / 124;
    const offset = (((180 + 50 - 30_000) % beatMs) + beatMs) % beatMs;
    const later = groove(124, offset, 30, 4, true);
    let most = 0;
    for (let s = 0; s < 30; s++) {
      play(
        feed,
        later.map((b) => b.subarray(s * 100, (s + 1) * 100)),
        3000 + s * 100,
        frame0,
      );
      most = Math.max(most, musicBeat.wanderMs);
    }
    expect(most).toBeGreaterThan(15);
    expect(most).toBeLessThan(40);
  });

  it("picks the beat back up when it listens again to the same song", async () => {
    let feed = await capture();
    const frame0 = perf;
    play(feed, groove(124, 180, 20, 4, true), 0, frame0);
    const beat = musicBeat.current;
    if (!beat || beat === "none") throw new Error("no beat heard");

    // The window's down for a few seconds, the song playing on.
    musicBeat.stop();
    perf += 5000;
    feed = await capture();
    // On the beat at once, with nothing heard yet.
    const back = musicBeat.current;
    if (!back || back === "none") throw new Error("the beat wasn't kept");
    expect(back.ms).toBeCloseTo(beat.ms, 6);
    expect(phaseError(back, frame0 + 180)).toBeLessThan(15);

    // The same groove from here, its beats where they'd be by now. Kept
    // through the 8 s a tempo takes to hear...
    const news: HeardBeat[] = [];
    const off = musicBeat.onNews((b) => news.push(b));
    const again = perf;
    const beatMs = 60000 / 124;
    const offset = (((frame0 + 180 - again) % beatMs) + beatMs) % beatMs;
    const bands = groove(124, offset, 14, 4, true);
    play(
      feed,
      bands.map((b) => b.subarray(0, 300)),
      0,
      again,
    );
    const kept = musicBeat.current;
    if (!kept || kept === "none") throw new Error("the beat was dropped");
    expect(musicBeat.status).toBe("locked");
    expect(kept.ms).toBeCloseTo(beat.ms, 6);
    expect(phaseError(kept, frame0 + 180)).toBeLessThan(15);

    // ...and on, as what's heard now agrees with it.
    play(
      feed,
      bands.map((b) => b.subarray(300)),
      300,
      again,
    );
    const now = musicBeat.current;
    if (!now || now === "none") throw new Error("the beat was dropped");
    expect(now.ms).toBeCloseTo(beatMs, 0);
    expect(phaseError(now, again + offset)).toBeLessThan(25);
    // Never back to a sway on the way.
    expect(news).not.toContain("none");
    expect(news).not.toContain(null);
    off();
  });

  it("starts over when the music stopped or changed while it wasn't listening", async () => {
    let feed = await capture();
    play(feed, groove(124, 180, 20, 4, true), 0, perf);
    expect(musicBeat.status).toBe("locked");
    // The music stopped.
    musicBeat.stop();
    musicBeat.forget();
    feed = await capture();
    expect(musicBeat.current).toBe("none");

    play(feed, groove(124, 180, 20, 4, true), 0, perf);
    expect(musicBeat.status).toBe("locked");
    // Another track by the time it listens again.
    musicBeat.stop();
    musicBeat.newTrack();
    await capture();
    expect(musicBeat.current).toBe("none");
  });
});
