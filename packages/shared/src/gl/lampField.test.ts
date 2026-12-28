import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { mulberry32 } from "../creature-params.js";
import { type FieldLamp, LAMP_REACH, LampField } from "./lampField.js";

/** The lamps a shader finds at a spot: what LAMP_FIELD_GLSL's lampsBy and
 * lampListed do, over the textures they read. */
function foundAt(field: LampField, x: number, z: number): number[] {
  const { data, width } = field.uniforms.lampSquares.value.image as {
    data: Float32Array;
    width: number;
  };
  const span = field.uniforms.lampSpan.value;
  const col = Math.floor((x - span.x) / 4);
  const row = Math.floor((z - span.y) / 4);
  if (col < 0 || row < 0 || col >= width || row >= span.z) return [];
  const [start, count] = data.slice((row * width + col) * 2);
  return Array.from({ length: count }, (_, i) => {
    const at = start + i;
    const listRow = span.z + Math.floor(at / width);
    return data[(listRow * width + (at % width)) * 2];
  });
}

describe("LampField", () => {
  const rand = mulberry32(7);
  const between = (a: number, b: number) => a + rand() * (b - a);
  // Two islands far apart, one crowded; some lamps light herzies from a
  // little way off, as a window does.
  const lamps: FieldLamp[] = Array.from({ length: 140 }, (_, i) => {
    const far = i % 3 === 0;
    const at: [number, number, number] = [
      between(-40, 40) + (far ? 210 : -30),
      between(0, 4),
      between(-40, 40) + (far ? 60 : -20),
    ];
    return {
      at,
      reach: between(5, 15),
      color: new THREE.Color("#ffc47a"),
      herziesFrom: i % 4 ? at : [at[0] + 1.2, at[1], at[2]],
    };
  });
  const field = new LampField();
  field.lay(lamps);
  const off = ([ax, , az]: readonly number[], x: number, z: number) =>
    Math.hypot(ax - x, az - z);

  it("finds every lamp that reaches a spot, once each", () => {
    for (let n = 0; n < 4000; n++) {
      const near = lamps[n % lamps.length].at;
      let x = near[0] + between(-16, 16);
      let z = near[2] + between(-16, 16);
      // On the very edge of a square, too.
      if (n % 5 === 0) x = field.uniforms.lampSpan.value.x + 4 * (n % 60);
      if (n % 7 === 0) z = field.uniforms.lampSpan.value.y + 4 * (n % 30);
      const found = foundAt(field, x, z);
      expect(new Set(found).size).toBe(found.length);
      lamps.forEach((l, i) => {
        const reaches =
          off(l.at, x, z) < l.reach || off(l.herziesFrom, x, z) < LAMP_REACH;
        if (reaches) expect(found).toContain(i);
      });
    }
  });

  it("leaves a spot the lamps that are nowhere near it", () => {
    for (let n = 0; n < 500; n++) {
      const [x, z] = [between(-80, 260), between(-70, 110)];
      for (const i of foundAt(field, x, z))
        expect(off(lamps[i].at, x, z)).toBeLessThan(lamps[i].reach + 8);
    }
  });

  it("finds none off its ground, or with none laid out", () => {
    expect(foundAt(field, 5000, 5000)).toEqual([]);
    expect(foundAt(field, -5000, 0)).toEqual([]);
    const none = new LampField();
    expect(foundAt(none, 0, 0)).toEqual([]);
  });
});
