import { afterEach, describe, expect, it, vi } from "vitest";
import { herzies, type LiveFrames } from "../tauri-bridge";
import { beatRecorder } from "./beatRecorder";
import { musicBeat } from "./musicBeat";

describe("beatRecorder", () => {
  afterEach(() => {
    musicBeat.stop();
    musicBeat.forget();
    musicBeat.track = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("saves what the tracker heard, frame for frame, with the marks where they were made", async () => {
    let feed: ((f: LiveFrames) => void) | null = null;
    vi.spyOn(herzies, "liveCaptureSupported").mockResolvedValue(true);
    vi.spyOn(herzies, "liveCaptureStop").mockResolvedValue();
    vi.spyOn(herzies, "liveCaptureStart").mockImplementation(async (on) => {
      feed = on;
      return { sampleRate: 48000, backend: "coreaudio-tap", stampsHeard: true };
    });
    const saved = new Map<string, ArrayBuffer>();
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      saved.set(url, await new Response(init.body).arrayBuffer());
      return new Response(null, { status: 204 });
    });
    /** Two frames from capture frame `frame`: low `level`, mid twice it,
     * high three times. */
    const hear = (frame: number, level: number) =>
      feed?.({
        frame,
        epochMs: 1_700_000_000_000 + frame * 10,
        low: [level, level],
        mid: [2 * level, 2 * level],
        high: [3 * level, 3 * level],
      });

    await musicBeat.start();
    musicBeat.track = "Björk\nArmy of Me";
    // Heard before the recording: not in it.
    hear(700, 0.125);
    beatRecorder.start();
    hear(702, 0.25);
    hear(704, 0.5);
    beatRecorder.mark(false);
    // Two frames lost: silence, as the tracker has them.
    hear(708, 0.75);
    // The window down and up again: a new capture, counting from 0.
    musicBeat.stop();
    await musicBeat.start();
    hear(0, 1);
    beatRecorder.mark(true);
    const name = await beatRecorder.stop();

    expect(name).toMatch(/^bjork-army-of-me-\d{6}$/);
    expect([...saved.keys()]).toEqual([
      `/__beat-fixture/${name}.f32`,
      `/__beat-fixture/${name}.json`,
    ]);
    const low = [0.25, 0.25, 0.5, 0.5, 0, 0, 0.75, 0.75, 1, 1];
    expect(
      new Float32Array(saved.get(`/__beat-fixture/${name}.f32`) ?? []),
    ).toEqual(
      new Float32Array([
        ...low,
        ...low.map((v) => 2 * v),
        ...low.map((v) => 3 * v),
      ]),
    );
    const about = new TextDecoder().decode(
      saved.get(`/__beat-fixture/${name}.json`),
    );
    expect(JSON.parse(about)).toEqual({
      track: "Björk – Army of Me",
      marks: [
        { atMs: 0, beat: true },
        { atMs: 40, beat: false },
        { atMs: 100, beat: true },
      ],
    });
  });
});
