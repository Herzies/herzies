import { beforeEach, describe, expect, it, vi } from "vitest";

const tutorial = vi.hoisted(() => ({ awaitGuide: vi.fn() }));
vi.mock("../../lib/tutorial", () => tutorial);
vi.mock("./sfx", () => ({
  sfxRiftClose: () => {},
  sfxRiftEject: () => {},
  sfxRiftOpen: () => {},
  sfxRiftWork: () => ({ stop: () => {} }),
}));

import {
  cancelHatch,
  closeHatchPreview,
  failHatch,
  feedHatch,
  getHatch,
  HATCH,
  hatchAnother,
  hatchLandedAt,
  hatchPose,
  hatchRift,
  pressHatch,
  previewHatch,
  resetHatch,
  stepHatch,
} from "./hatch";
import { RIFT } from "./vfx/Rifts";

const WORK = RIFT.smallOpenMs;
/** The scene, drawing `seed`, for `ms`. */
function frames(ms: number, seed: string) {
  for (let t = 0; t < ms; t += 16) {
    vi.advanceTimersByTime(16);
    stepHatch(performance.now(), seed);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  tutorial.awaitGuide.mockReset();
  resetHatch();
});

describe("a hatching", () => {
  it("keeps its hole working until the scene draws the herzie hatched, then drops it out", () => {
    feedHatch(null);
    expect(getHatch()).toMatchObject({ phase: "naming", preview: false });
    expect(hatchPose(performance.now())?.scale).toBe(0);
    pressHatch();
    expect(getHatch().phase).toBe("hole");
    expect(tutorial.awaitGuide).toHaveBeenLastCalledWith();
    // Server slow: well past the planned work, still working.
    frames(WORK + 2_000, "npc:townsfolk");
    expect(getHatch().phase).toBe("hole");
    feedHatch("HERZ-1");
    // Registered, but the scene still draws the stand-in: not let go.
    frames(300, "npc:townsfolk");
    expect(getHatch().phase).toBe("hole");
    // Drawn: out as soon as the hole's rim has settled.
    frames(RIFT.settleMs + 100, "HERZ-1");
    expect(getHatch().phase).toBe("out");
    const eject = hatchRift()?.ejectAt ?? 0;
    expect(hatchLandedAt()).toBe(eject + HATCH.dropMs);
    frames(HATCH.dropMs + HATCH.landMs + 50, "HERZ-1");
    const p = hatchPose(performance.now());
    expect(p?.scale).toBe(1);
    expect(p?.fall).toBe(0);
    expect(p?.tall).toBeCloseTo(1, 2);
    frames(HATCH.standMs, "HERZ-1");
    expect(getHatch().phase).toBe("none");
    expect(hatchPose(performance.now())).toBeNull();
    expect(hatchRift()).toBeNull();
    // The give-up armed on arrival never fired a second end / unawait.
    vi.advanceTimersByTime(10_000);
    expect(tutorial.awaitGuide).toHaveBeenCalledTimes(1);
  });

  it("asks for the name again when the server won't have it", () => {
    feedHatch(null);
    pressHatch();
    frames(200, "npc:townsfolk");
    failHatch();
    expect(getHatch().phase).toBe("naming");
    expect(tutorial.awaitGuide).toHaveBeenLastCalledWith(false);
    pressHatch();
    expect(getHatch().phase).toBe("hole");
    feedHatch("HERZ-2");
    frames(WORK + 100, "HERZ-2");
    expect(getHatch().phase).toBe("out");
  });

  it("is over after a while with no world up to draw it", () => {
    feedHatch(null);
    pressHatch();
    vi.advanceTimersByTime(500);
    feedHatch("HERZ-3");
    vi.advanceTimersByTime(HATCH.giveUpMs - 1);
    expect(getHatch().phase).toBe("hole");
    vi.advanceTimersByTime(1);
    expect(getHatch().phase).toBe("none");
    expect(hatchLandedAt()).not.toBeNull();
    expect(tutorial.awaitGuide).toHaveBeenLastCalledWith(false);
  });

  it("is off when the herzie turns up unhatched, or nobody's logged in", () => {
    feedHatch(null);
    feedHatch("HERZ-4");
    expect(getHatch().phase).toBe("none");
    feedHatch(undefined);
    feedHatch(null);
    pressHatch();
    feedHatch(undefined);
    expect(getHatch().phase).toBe("none");
    expect(tutorial.awaitGuide).toHaveBeenLastCalledWith(false);
  });

  it("previews with the herzie that's there: no guide to wait for", () => {
    feedHatch("HERZ-5");
    previewHatch();
    expect(getHatch()).toMatchObject({ phase: "naming", preview: true });
    closeHatchPreview();
    expect(getHatch().phase).toBe("none");
    previewHatch();
    pressHatch();
    frames(WORK + 50, "HERZ-5");
    expect(getHatch().phase).toBe("out");
    expect(tutorial.awaitGuide).not.toHaveBeenCalled();
    frames(HATCH.dropMs + HATCH.landMs + HATCH.standMs + 50, "HERZ-5");
    expect(getHatch()).toMatchObject({ phase: "none", preview: false });
  });

  it("hatches another herzie beside the one there, letting go only of the new one", () => {
    feedHatch("HERZ-1");
    hatchAnother();
    expect(getHatch()).toEqual({
      phase: "naming",
      preview: false,
      another: true,
    });
    // The one that's there steps out of sight while the name's given.
    expect(hatchPose(performance.now())?.scale).toBe(0);
    pressHatch();
    // No guide: its player has had the tutorial.
    expect(tutorial.awaitGuide).not.toHaveBeenCalled();
    // The scene still draws the herzie that was there. It isn't the one
    // hatching: not let go, however long the server takes.
    frames(WORK + HATCH.giveUpMs + 2_000, "HERZ-1");
    expect(getHatch().phase).toBe("hole");
    feedHatch("HERZ-2");
    frames(RIFT.settleMs + 100, "HERZ-2");
    expect(getHatch().phase).toBe("out");
    frames(HATCH.dropMs + HATCH.landMs + HATCH.standMs + 50, "HERZ-2");
    expect(getHatch()).toEqual({
      phase: "none",
      preview: false,
      another: false,
    });
    expect(tutorial.awaitGuide).not.toHaveBeenCalled();
  });

  it("asks another herzie's name again when the server won't have it, and can be called off", () => {
    feedHatch("HERZ-1");
    hatchAnother();
    pressHatch();
    failHatch();
    expect(getHatch()).toMatchObject({ phase: "naming", another: true });
    cancelHatch();
    // The herzie that was there is back as it was.
    expect(getHatch()).toMatchObject({ phase: "none", another: false });
    expect(hatchPose(performance.now())).toBeNull();
  });

  it("can't call off a first herzie's hatching: there's nobody to go back to", () => {
    feedHatch(null);
    cancelHatch();
    expect(getHatch().phase).toBe("naming");
    // Nor start another's with nobody there.
    resetHatch();
    hatchAnother();
    expect(getHatch().phase).toBe("none");
  });
});
