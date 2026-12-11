import type * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TownMap } from "./map";
import { type Build, mapGeometry } from "./mapGeometry";

const PIECES = 4;
const island = (id: string) => ({ id }) as TownMap;

/** Geometry "built" in PIECES pieces, each noted as it's made. */
function counted() {
  const made: string[] = [];
  const geometry = mapGeometry("test", function* (map, coarse): Build {
    for (let i = 0; i < PIECES; i++) {
      made.push(map.id);
      yield;
    }
    return { of: map.id, coarse } as unknown as THREE.BufferGeometry;
  });
  return { made, geometry };
}

describe("mapGeometry", () => {
  /** The frames asked for, run one at a time. */
  let frames: FrameRequestCallback[];
  const frame = () => {
    const due = frames;
    frames = [];
    for (const cb of due) cb(0);
  };

  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) =>
      frames.push(cb),
    );
    // Every look at the clock is 2ms on: a slice has room for one piece.
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => {
      now += 2;
      return now;
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("builds one once and keeps it, fine and coarse apart", () => {
    const { made, geometry } = counted();
    const a = island("a");
    expect(geometry.of(a, false)).toBe(geometry.of(a, false));
    expect(geometry.of(a, true)).not.toBe(geometry.of(a, false));
    expect(made).toHaveLength(PIECES * 2);
  });

  it("builds ahead a piece a frame, and keeps what it built", () => {
    const { made, geometry } = counted();
    const a = island("a");
    geometry.ahead(a);
    frame();
    expect(made).toHaveLength(1);
    expect(geometry.hasFine(a)).toBe(false);
    while (frames.length > 0) frame();
    expect(geometry.hasFine(a)).toBe(true);
    geometry.of(a, false);
    expect(made).toHaveLength(PIECES);
  });

  it("finishes one under way when it's asked for, without starting over", () => {
    const { made, geometry } = counted();
    const a = island("a");
    const b = island("b");
    geometry.ahead(a);
    geometry.ahead(b);
    frame();
    geometry.of(a, false);
    expect(made).toEqual(["a", "a", "a", "a"]);
    // What was queued behind it is still built.
    while (frames.length > 0) frame();
    expect(geometry.hasFine(b)).toBe(true);
    expect(made.filter((id) => id === "b")).toHaveLength(PIECES);
  });
});
