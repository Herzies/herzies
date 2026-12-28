import { describe, expect, it } from "vitest";
import { glowsOf } from "./Lamps";
import { cellCenter, facingAt, objectAt, type TownMap } from "./map";
import { mapById } from "./maps";
import { POTION_STALL, POTION_STALL_SOLIDS } from "./potionStallPlan";

/** How wide a herzie is, half of it. */
const HERZIE = 0.55;

/** Medea's stall: the middle of it, and which way it faces. */
function stallOf(map: TownMap) {
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      if (objectAt(map, col, row) !== POTION_STALL) continue;
      const [x, z] = cellCenter(map, col, row);
      return { x, z, yaw: facingAt(map, col, row) ?? 0 };
    }
  }
  throw new Error("no potion stall in Town");
}

/** How far a spot on the map is from the nearest solid thing of the stall. */
function clearOf(stall: ReturnType<typeof stallOf>, x: number, z: number) {
  const [c, s] = [Math.cos(stall.yaw), Math.sin(stall.yaw)];
  const [dx, dz] = [x - stall.x, z - stall.z];
  const [across, out] = [dx * c - dz * s, dx * s + dz * c];
  return Math.min(
    ...POTION_STALL_SOLIDS.map((k) => {
      const [ax, az] = [Math.abs(across - k.x), Math.abs(out - k.z)];
      return "r" in k
        ? Math.hypot(ax, az) - k.r
        : Math.hypot(Math.max(ax - k.w / 2, 0), Math.max(az - k.d / 2, 0));
    }),
  );
}

describe("Medea's stall", () => {
  const map = mapById("home");
  const stall = stallOf(map);
  const [mx, mz] = map.spots.medea;
  const [fx, fz] = [Math.sin(stall.yaw), Math.cos(stall.yaw)];

  it("has Medea standing clear in front of it", () => {
    expect(clearOf(stall, mx, mz)).toBeGreaterThan(HERZIE);
    expect((mx - stall.x) * fx + (mz - stall.z) * fz).toBeGreaterThan(0);
  });

  it("lets a customer up to the counter beside her", () => {
    // Straight in at its middle, until the counter stops them.
    let out = 5;
    while (clearOf(stall, stall.x + fx * out, stall.z + fz * out) > HERZIE) {
      const [x, z] = [stall.x + fx * out, stall.z + fz * out];
      expect(Math.hypot(x - mx, z - mz)).toBeGreaterThan(HERZIE * 2);
      out -= 0.05;
    }
    expect(out).toBeLessThan(1.4);
  });

  it("lights her up at night", () => {
    const near = glowsOf(map).some(
      ({ at, aim }) => !aim && Math.hypot(at[0] - mx, at[2] - mz) < 2,
    );
    expect(near).toBe(true);
  });
});
