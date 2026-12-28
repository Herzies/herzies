import * as THREE from "three";

// Brickwork and stone put together a face at a time, for the bridges: each
// face its colour and what it's made of (see Buildings' `patterned`), all of
// it one mesh.

/** Triangles for one mesh: where, what colour, and what they're made of. */
export type Faces = {
  position: number[];
  color: number[];
  surface: number[];
};
export type Vec = [x: number, y: number, z: number];

export const noFaces = (): Faces => ({ position: [], color: [], surface: [] });

/** A four-cornered face, its corners in order round it. */
export function quad(
  f: Faces,
  [a, b, c, d]: [Vec, Vec, Vec, Vec],
  color: THREE.Color,
  surface = 0,
) {
  for (const p of [a, b, c, a, c, d]) {
    f.position.push(...p);
    f.color.push(color.r, color.g, color.b);
    f.surface.push(surface);
  }
}

/** A box between two corners: its top and its four sides (nothing here
 * is ever seen from below). */
export function block(
  f: Faces,
  [x0, y0, z0]: Vec,
  [x1, y1, z1]: Vec,
  color: THREE.Color,
  surface = 0,
) {
  quad(
    f,
    [
      [x0, y1, z0],
      [x0, y1, z1],
      [x1, y1, z1],
      [x1, y1, z0],
    ],
    color,
    surface,
  );
  for (const z of [z0, z1]) {
    quad(
      f,
      [
        [x0, y0, z],
        [x1, y0, z],
        [x1, y1, z],
        [x0, y1, z],
      ],
      color,
      surface,
    );
  }
  for (const x of [x0, x1]) {
    quad(
      f,
      [
        [x, y0, z0],
        [x, y0, z1],
        [x, y1, z1],
        [x, y1, z0],
      ],
      color,
      surface,
    );
  }
}

/** A shape seen from above: its corners in order round it, [x, z]. */
export type Outline = [x: number, z: number][];

/** A course of masonry: the walls from `foot` (at `y0`) up to `head` (at
 * `y1`), corner to corner. The two have as many corners. */
export function course(
  f: Faces,
  foot: Outline,
  y0: number,
  head: Outline,
  y1: number,
  color: THREE.Color,
  surface = 0,
) {
  for (let i = 0; i < foot.length; i++) {
    const j = (i + 1) % foot.length;
    quad(
      f,
      [
        [foot[i][0], y0, foot[i][1]],
        [foot[j][0], y0, foot[j][1]],
        [head[j][0], y1, head[j][1]],
        [head[i][0], y1, head[i][1]],
      ],
      color,
      surface,
    );
  }
}

/** A flat top (or underside) over an outline with no hollows, at `y`. */
export function slab(
  f: Faces,
  outline: Outline,
  y: number,
  color: THREE.Color,
  surface = 0,
) {
  for (let i = 1; i + 1 < outline.length; i++) {
    for (const [x, z] of [outline[0], outline[i], outline[i + 1]]) {
      f.position.push(x, y, z);
      f.color.push(color.r, color.g, color.b);
      f.surface.push(surface);
    }
  }
}

/** The faces, as one geometry. */
export function masonryGeometry(f: Faces): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(f.position, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(f.color, 3));
  g.setAttribute("surface", new THREE.Float32BufferAttribute(f.surface, 1));
  g.computeVertexNormals();
  return g;
}
