import { FRAME_MS } from "@herzies/shared/rhythm-onsets";

/** How fast the frame-0 estimate follows each batch's (drift between the sound card's clock and the wall clock is tiny). */
const FRAME_FOLLOW = 0.05;
const PERF_FOLLOW = 0.1;
/** A batch this far off the estimate means the capture restarted on a new device clock: take it as is. */
const JUMP_MS = 50;

/**
 * Capture time against the page's clock. The capture stamps each batch of
 * envelope frames with the wall-clock time its first frame was captured
 * (`epochMs`); capture ms is frame × 10. The page's `performance.now()`
 * relates to the wall clock by an offset that drifts a little over hours,
 * so it is re-measured as it goes.
 */
export class LiveClock {
  /** Wall-clock ms of capture frame 0, or null before the first batch. */
  private frame0Epoch: number | null = null;
  private perfToEpoch = Date.now() - performance.now();

  /** A batch arrived: frame `frame` was captured at wall-clock `epochMs`. */
  onFrames(frame: number, epochMs: number): void {
    const e0 = epochMs - frame * FRAME_MS;
    if (this.frame0Epoch === null || Math.abs(e0 - this.frame0Epoch) > JUMP_MS)
      this.frame0Epoch = e0;
    else this.frame0Epoch += (e0 - this.frame0Epoch) * FRAME_FOLLOW;
    this.perfToEpoch +=
      (Date.now() - performance.now() - this.perfToEpoch) * PERF_FOLLOW;
  }

  get ready(): boolean {
    return this.frame0Epoch !== null;
  }

  /** Capture ms being captured at wall-clock `epochMs`. */
  atEpoch(epochMs: number): number {
    return epochMs - (this.frame0Epoch ?? epochMs);
  }

  /** Capture ms being captured at `performance.now()` time `perfMs`. */
  atPerf(perfMs: number): number {
    return this.atEpoch(perfMs + this.perfToEpoch);
  }
}
