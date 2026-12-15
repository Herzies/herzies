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

  it("forgets the beat when it stops listening", async () => {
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
});
