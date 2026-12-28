import { describe, expect, it } from "vitest";
import { emptyMap, MAP_SIZE, type TownMap } from "./map";
import { HEDGE_HALF, hedgeCovers, hedgeWalls } from "./townProps";

const MID = MAP_SIZE / 2;

/** An island with these cells round its middle one ("h": hedge). */
function planted(rows: [string, string, string]): TownMap {
  const map = emptyMap();
  for (const [i, row] of rows.entries()) {
    const line = map.objects[MID - 1 + i];
    map.objects[MID - 1 + i] =
      line.slice(0, MID - 1) + row + line.slice(MID + 2);
  }
  return map;
}

/** The middle cell's hedge, seen from above. */
const drawn = (map: TownMap) =>
  Array.from({ length: 6 }, (_, j) =>
    Array.from({ length: 6 }, (_, i) =>
      hedgeCovers(map, MID, MID, i, j) ? "#" : ".",
    ).join(""),
  );

const BARE = "......";
const BLOCK = ".####.";
const block = [BLOCK, BLOCK, BLOCK, BLOCK];
const through = ["######", "######", "######", "######"];

describe("hedges", () => {
  it("joins the hedges beside it, whichever sides they're on", () => {
    // Alone.
    expect(drawn(planted(["...", ".h.", "..."]))).toEqual([
      BARE,
      ...block,
      BARE,
    ]);
    // The end of a line: joined on one side only.
    expect(drawn(planted(["...", "hh.", "..."]))).toEqual([
      BARE,
      "#####.",
      "#####.",
      "#####.",
      "#####.",
      BARE,
    ]);
    // Straight through, both ways.
    expect(drawn(planted(["...", "hhh", "..."]))).toEqual([
      BARE,
      ...through,
      BARE,
    ]);
    expect(drawn(planted([".h.", ".h.", ".h."]))).toEqual([
      BLOCK,
      ...block,
      BLOCK,
    ]);
    // Round a corner.
    expect(drawn(planted(["...", ".hh", ".h."]))).toEqual([
      BARE,
      ".#####",
      ".#####",
      ".#####",
      ".#####",
      BLOCK,
    ]);
    // A T, and a cross.
    expect(drawn(planted(["...", "hhh", ".h."]))).toEqual([
      BARE,
      ...through,
      BLOCK,
    ]);
    expect(drawn(planted([".h.", "hhh", ".h."]))).toEqual([
      BLOCK,
      ...through,
      BLOCK,
    ]);
  });

  it("isn't joined to one diagonally across, nor to a tree", () => {
    expect(drawn(planted(["h.h", "Thv", "h.h"]))).toEqual([
      BARE,
      ...block,
      BARE,
    ]);
  });

  it("is solid right through where it's planted thick", () => {
    const map = planted(["hhh", "hhh", "hhh"]);
    expect(drawn(map).join("")).toBe("#".repeat(36));
  });

  it("walls off a line end to end, and leaves a gap a gap", () => {
    const map = planted(["hhh", "...", "h.h"]);
    const solid = (x: number, z: number) =>
      hedgeWalls(map).some(
        (w) => Math.abs(x - w.x) <= w.w / 2 && Math.abs(z - w.z) <= w.d / 2,
      );
    for (let x = -1 + 0.5 - HEDGE_HALF; x <= 1.5 + HEDGE_HALF; x += 0.1)
      expect(solid(x + 0.001, -0.5)).toBe(true);
    // Between the two that stand alone.
    expect(solid(-0.5, 1.5)).toBe(true);
    expect(solid(0.5, 1.5)).toBe(false);
    expect(solid(1.5, 1.5)).toBe(true);
    expect(solid(0.5, 0.5)).toBe(false);
  });

  it("walls every side of a corner", () => {
    const map = planted(["...", ".hh", ".h."]);
    const walls = hedgeWalls(map);
    expect(walls).toHaveLength(2);
    for (const [x, z] of [
      [0.5, 0.5],
      [1.5, 0.5],
      [0.5, 1.5],
    ]) {
      expect(
        walls.some(
          (w) => Math.abs(x - w.x) <= w.w / 2 && Math.abs(z - w.z) <= w.d / 2,
        ),
      ).toBe(true);
    }
  });
});
