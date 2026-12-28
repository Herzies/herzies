import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { glowsOf } from "./Lamps";
import {
  besideBigThing,
  cellCenter,
  emptyMap,
  groundY,
  MAP_SIZE,
  type TownMap,
  withFacing,
} from "./map";
import { princeHouseParts } from "./PrinceHouse";
import {
  CRATER,
  DOOR,
  ENGINE,
  PRINCE_HOUSE,
  PRINCE_HOUSE_SOLIDS,
  princeSmoke,
  ROCKET,
} from "./princeHousePlan";

/** How wide a herzie is, half of it. */
const HERZIE = 0.55;
/** The cell it's on, and every way it can be turned there. */
const [COL, ROW] = [MAP_SIZE / 2, MAP_SIZE / 2];
const TURNS = [0, 1, 2, 3, 4, 5, 6, 7];

/** An empty island with the house on that cell, turned this many eighths. */
function withHouse(turn: number): TownMap {
  const map = emptyMap();
  const line = map.objects[ROW];
  map.objects[ROW] = line.slice(0, COL) + PRINCE_HOUSE + line.slice(COL + 1);
  return withFacing(map, COL, ROW, turn);
}

/** A spot on the map as the house has it: how far to the side of its middle,
 * and how far out in front. */
function fromHouse(map: TownMap, turn: number, x: number, z: number) {
  const [cx, cz] = cellCenter(map, COL, ROW);
  const yaw = (turn * Math.PI) / 4;
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const [dx, dz] = [x - cx, z - cz];
  return { side: dx * c - dz * s, out: dx * s + dz * c };
}

/** How far a spot (in the house's frame) is from the nearest solid thing. */
const clearOf = (x: number, z: number) =>
  Math.min(
    ...PRINCE_HOUSE_SOLIDS.map((k) => {
      const [ax, az] = [Math.abs(x - k.x), Math.abs(z - k.z)];
      return "r" in k
        ? Math.hypot(ax, az) - k.r
        : Math.hypot(Math.max(ax - k.w / 2, 0), Math.max(az - k.d / 2, 0));
    }),
  );

describe("the Lil Prince's house", () => {
  it("lets you walk straight up to the door", () => {
    // Down the middle of the way, and brushing along either side of it.
    for (const x of [-0.25, 0, 0.25]) {
      let z = 6;
      while (z > 0 && clearOf(x, z) > HERZIE) z -= 0.05;
      expect(z).toBeLessThan(DOOR.z + 0.8);
    }
  });

  it("lets you walk all the way round it", () => {
    for (let a = 0; a < Math.PI * 2; a += 0.05) {
      expect(clearOf(Math.cos(a) * 5, Math.sin(a) * 5)).toBeGreaterThan(HERZIE);
    }
  });

  it.each(TURNS)("is lit in front of its door, turned %i eighths", (turn) => {
    const map = withHouse(turn);
    const lit = glowsOf(map).some(({ at: [x, , z], aim }) => {
      const { side, out } = fromHouse(map, turn, x, z);
      return !aim && Math.abs(side) < 2 && out > DOOR.z && out < 4.5;
    });
    expect(lit).toBe(true);
  });

  it.each(TURNS)("smokes from its engine, turned %i eighths", (turn) => {
    const map = withHouse(turn);
    const [x, y, z] = princeSmoke(map, COL, ROW);
    const { side, out } = fromHouse(map, turn, x, z);
    const mouth = new THREE.Vector3(0, ENGINE.y, 0).applyMatrix4(ROCKET);
    expect(Math.hypot(side - mouth.x, out - mouth.z)).toBeLessThan(ENGINE.r);
    const over = y - groundY(map, x, z) - mouth.y;
    expect(over).toBeGreaterThan(0);
    expect(over).toBeLessThan(0.5);
  });

  it("keeps you out of the earth it threw up", () => {
    // Round the back and the sides (it's flat before the door).
    for (let a = Math.PI; a < Math.PI * 2; a += 0.05) {
      const [x, z] = [Math.cos(a) * CRATER.top, Math.sin(a) * CRATER.top];
      expect(clearOf(x, z)).toBeLessThan(HERZIE);
    }
  });

  it("has nobody put down inside anything of it", () => {
    const map = withHouse(0);
    const [cx, cz] = cellCenter(map, COL, ROW);
    for (const solid of PRINCE_HOUSE_SOLIDS) {
      const r = "r" in solid ? solid.r : Math.hypot(solid.w, solid.d) / 2;
      const out = Math.hypot(solid.x, solid.z);
      const far = out ? (out + r) / out : 0;
      const [x, z] = [cx + solid.x * far, cz + solid.z * far];
      expect(besideBigThing(map, x, z, 0)).toBe(true);
    }
  });

  it("is whole: every triangle has its three corners somewhere", () => {
    for (const { geometry } of princeHouseParts()) {
      const { position } = geometry.attributes;
      expect(position.count % 3).toBe(0);
      expect(position.array.every(Number.isFinite)).toBe(true);
    }
  });
});
