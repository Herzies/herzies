import { LiveEnvelopes } from "@herzies/shared/beat-tracking";
import { FRAME_MS } from "@herzies/shared/rhythm-onsets";
import type { LiveFrames } from "../tauri-bridge";
import { musicBeat } from "./musicBeat";

/**
 * Dev only: records what the beat tracker hears as a fixture for its tests
 * (@herzies/shared's beat-tracking.test, which says what's in one): the
 * band envelopes as they came, and marks made by ear while it plays, of
 * where the song's beat drops out and where it's back. Saved beside those
 * tests by the dev server (vite.config's beatFixtures), so only where that
 * runs; and kept out of git.
 *
 * One song, start to stop, with the window up: a capture that stops and
 * starts again is recorded as if nothing was missed in between.
 */

/** Whether a beat is there to an ear, from `atMs` into the recording. */
interface BeatMark {
  atMs: number;
  beat: boolean;
}

class BeatRecorder {
  private env: LiveEnvelopes | null = null;
  private marks: BeatMark[] = [];
  /** How far the recording's frames are ahead of the capture's, and the
   * capture frame the next batch starts at, none lost. */
  private lead = 0;
  private next = 0;

  /** Starts recording, in a part with a beat to it. */
  start(): void {
    this.env = new LiveEnvelopes();
    this.marks = [{ atMs: 0, beat: true }];
    this.next = Number.POSITIVE_INFINITY;
    musicBeat.heard = this.onFrames;
  }

  /** From here on the beat is there to an ear (`beat`), or isn't. */
  mark(beat: boolean): void {
    const env = this.env;
    if (env) this.marks.push({ atMs: env.endFrame * FRAME_MS, beat });
  }

  /** Stops, and saves what was recorded as a fixture named for the track
   * and the time of day. Resolves to the name. */
  async stop(): Promise<string> {
    const env = this.env;
    const marks = this.marks;
    this.env = null;
    musicBeat.heard = null;
    const frames = env?.endFrame ?? 0;
    if (!env || frames === 0) throw new Error("nothing was heard");
    const all = new Float32Array(3 * frames);
    env.slice(0, frames).forEach((band, b) => {
      all.set(band, b * frames);
    });
    const track = musicBeat.track;
    const name = fixtureName(track, new Date());
    // The marks last: a fixture is found by them, so one half saved isn't.
    await put(`${name}.f32`, all);
    const about = { track: track?.replace("\n", " – ") ?? null, marks };
    await put(`${name}.json`, `${JSON.stringify(about, null, 2)}\n`);
    return name;
  }

  private onFrames = (f: LiveFrames): void => {
    const env = this.env;
    if (!env) return;
    // The first batch; or a capture begun again, which counts its frames
    // from 0: on from where the recording has got to.
    if (f.frame < this.next) this.lead = env.endFrame - f.frame;
    env.push(this.lead + f.frame, f.low, f.mid, f.high);
    this.next = f.frame + f.low.length;
  };
}

/** A fixture's name: the track's (artist and title) in the letters any file
 * name keeps, and the time of day, so a song recorded twice is two. */
function fixtureName(track: string | null, at: Date): string {
  const song = (track ?? "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-|-$/g, "");
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join("");
  return `${song || "recording"}-${time}`;
}

async function put(file: string, body: BodyInit): Promise<void> {
  const res = await fetch(`/__beat-fixture/${file}`, { method: "PUT", body });
  if (!res.ok)
    throw new Error(`${file} wasn't saved: ${res.status} ${await res.text()}`);
}

export const beatRecorder = new BeatRecorder();
