import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { batchesOf, type Part, type Placed } from "./parts";

const part = (triangles: number): Part => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(triangles * 9), 3),
  );
  return { geometry, material: new THREE.Material(), y: 0 };
};
const thing = (x: number, z: number): Placed => ({
  ...{ x, y: 0, z },
  scale: 1,
  yaw: 0,
});
/** One every `step` over a square `size` across. */
const wood = (size: number, step: number): Placed[] => {
  const out: Placed[] = [];
  for (let x = 0; x <= size; x += step)
    for (let z = 0; z <= size; z += step) out.push(thing(x - 90, z + 20));
  return out;
};

describe("what's drawn in one call", () => {
  const trees = wood(80, 8);

  it("has everything in it once, near what it's with", () => {
    const batches = batchesOf(part(2_000), trees, true);
    expect(batches.length).toBeGreaterThan(4);
    expect(new Set(batches.flat())).toEqual(new Set(trees));
    expect(batches.flat()).toHaveLength(trees.length);
    for (const b of batches) {
      const xs = b.map((t) => t.x);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(30);
    }
  });

  it("is all of it where it casts no shadow, or is little to draw", () => {
    expect(batchesOf(part(2_000), trees, false)).toEqual([trees]);
    expect(batchesOf(part(10), trees, true)).toEqual([trees]);
    expect(batchesOf(part(2_000), [], true)).toEqual([[]]);
  });

  it("is never cut up small, however wide the island", () => {
    expect(batchesOf(part(2_000), wood(400, 20), true)).toHaveLength(9);
    // All in one spot: nothing to cut.
    const heap = Array.from({ length: 9 }, () => thing(4, 4));
    expect(batchesOf(part(2_000), heap, true)).toEqual([heap]);
  });
});
