import { type Ground, mulberry32 } from "@herzies/shared";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { painted } from "./parts";

// Grass, and Snow in winter, aren't herzies: they're a clump of grass and a
// heap of snow, standing on the lawn where a resident would. Their shapes,
// shared by the Town (Visitor) and their window (TouchGrassView); each
// draws them with a material of its own.

/** A clump of grass, a good deal taller and thicker than the lawn's tufts:
 * blades splaying out from the middle, the outer ones shorter and leaning
 * further, dark at the roots and bright at the tips. */
function grassGeometry(): THREE.BufferGeometry {
  const rand = mulberry32(2207);
  const root = new THREE.Color("#2a5a28");
  const tip = new THREE.Color("#a8d46e");
  const c = new THREE.Color();
  const blades = Array.from({ length: 70 }, () => {
    const r = Math.sqrt(rand()) * 0.6;
    const h = (0.6 + rand() * 0.35) * (1.2 - r * 0.7);
    const g = new THREE.ConeGeometry(0.07, h, 3).toNonIndexed();
    g.translate(0, h / 2, 0);
    // Leaning out, away from the middle (toward +x, then turned that way).
    g.rotateZ(-(0.1 + r * 0.7 + (rand() - 0.5) * 0.3));
    const a = rand() * Math.PI * 2;
    g.rotateY(-a);
    g.translate(Math.cos(a) * r, 0, Math.sin(a) * r);
    const pos = g.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      c.lerpColors(root, tip, Math.min(1, pos.getY(i) / h));
      c.toArray(colors, i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.deleteAttribute("uv");
    return g;
  });
  const clump = mergeGeometries(blades) as THREE.BufferGeometry;
  clump.computeVertexNormals();
  return clump;
}

/** A heap of snow: a wide, low mound with a few lumps piled on it, the
 * lowest a little bluer, as snow in its own shadow is. */
function snowGeometry(): THREE.BufferGeometry {
  const lumps = [
    [0, 0.08, 0, 0.72, "#dbe6f0"],
    [0.34, 0.16, 0.22, 0.42, "#eaf1f8"],
    [-0.32, 0.14, -0.16, 0.46, "#eaf1f8"],
    [-0.12, 0.12, 0.38, 0.36, "#e3ecf5"],
    [0.06, 0.42, 0.04, 0.4, "#f6f9fc"],
  ] as const;
  return mergeGeometries(
    lumps.map(([x, y, z, r, hex]) =>
      painted(
        new THREE.IcosahedronGeometry(r, 1)
          .scale(1, 0.62, 1)
          .translate(x, y, z),
        hex,
      ),
    ),
  ) as THREE.BufferGeometry;
}

/** Built about the size of the lawn's things, drawn this much bigger: it's
 * someone, and should stand out a little. */
const SIZE = 1.35;

/** Each one's shape, and how tall it stands (its name goes over that). */
export const TOUCH_GRASS_FIGURES: Record<
  Ground,
  { geometry: THREE.BufferGeometry; height: number }
> = {
  grass: {
    geometry: grassGeometry().scale(SIZE, SIZE, SIZE),
    height: 1.05 * SIZE,
  },
  snow: {
    geometry: snowGeometry().scale(SIZE, SIZE, SIZE),
    height: 0.75 * SIZE,
  },
};
