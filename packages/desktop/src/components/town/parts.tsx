import { mulberry32 } from "@herzies/shared";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useCastsShadows } from "./castsShadows";

// What the Town's instanced scenery is made of: a thing placed on the
// ground, the parts it's drawn with, and a draw call or a few per part.

export type Placed = {
  x: number;
  /** The ground it stands on. */
  y: number;
  z: number;
  scale: number;
  yaw: number;
  /** Stretched taller (or shorter) than its scale. */
  tall?: number;
  /** Leaning over, about x and z, in radians. */
  tilt?: [number, number];
  /** Tinted (times its own colours). */
  tint?: THREE.Color;
};
/** One of several drawn per thing (a flower in a patch): its offset in
 * the thing's own frame, and its size. */
export type Copy = { x: number; z: number; s: number };
export type Part = {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** Where the part sits on a thing of scale 1 (and its own scale). */
  y: number;
  shape?: [number, number, number];
  /** Draw it several times per thing (default: once, in the middle). */
  copies?: Copy[];
  /** Tint each copy with one of these, picked steadily per copy. */
  palette?: string[];
  /** What its shadow is drawn with, if not the usual. */
  shadow?: THREE.Material;
};

/** A shape coloured all over one colour, ready to merge. */
export function painted(
  g: THREE.BufferGeometry,
  hex: string,
): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute("uv");
  const c = new THREE.Color(hex);
  const colors = new Float32Array(out.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
  out.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return out;
}

export const ONCE: Copy[] = [{ x: 0, z: 0, s: 1 }];

/** How far across the ground is that things are drawn together over, at
 * the least, and how many of those across there are, at the most... */
const STRETCH = 28;
const STRETCHES = 3;
/** ...if they're this many triangles or more: any fewer are soon drawn. */
const WORTH_SPLITTING = 5_000;

/** The things drawn in one call: all of them, or, of what casts shadows and
 * is a lot to draw, those near one another. A lamp's shadow is the scene
 * drawn six ways from it, only as far as it shines: that's the trees by it,
 * not every tree there is. */
export function batchesOf(
  part: Part,
  things: Placed[],
  casts: boolean,
): Placed[][] {
  const { index, attributes } = part.geometry;
  const each =
    ((index ?? attributes.position).count / 3) * (part.copies?.length ?? 1);
  if (!casts || each * things.length < WORTH_SPLITTING) return [things];
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { x, z } of things) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  const across = Math.max(x1 - x0, z1 - z0);
  const n = Math.min(STRETCHES, Math.round(across / STRETCH));
  if (n < 2) return [things];
  const at = (v: number, from: number) =>
    Math.min(n - 1, Math.floor(((v - from) / across) * n));
  const out: Placed[][] = Array.from({ length: n * n }, () => []);
  for (const t of things) out[at(t.x, x0) * n + at(t.z, z0)].push(t);
  return out.filter((batch) => batch.length > 0);
}

type PartProps = { part: Part; things: Placed[]; cast: boolean };

/** One part (say, every tree's leaves), instanced: one draw call, or a few
 * (see batchesOf). */
export function PartMesh({ part, things, cast }: PartProps) {
  const casts = useCastsShadows() && cast;
  const batches = useMemo(
    () => batchesOf(part, things, casts),
    [part, things, casts],
  );
  return batches.map((batch, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: batches of the same things
    <Batch key={i} part={part} things={batch} cast={casts} />
  ));
}

function Batch({ part, things, cast }: PartProps) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const lean = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const up = new THREE.Vector3(0, 1, 0);
    const [sx, sy, sz] = part.shape ?? [1, 1, 1];
    const copies = part.copies ?? ONCE;
    const color = new THREE.Color();
    let i = 0;
    for (const t of things) {
      q.setFromAxisAngle(up, t.yaw);
      if (t.tilt) {
        q.premultiply(lean.setFromEuler(euler.set(t.tilt[0], 0, t.tilt[1])));
      }
      const tall = t.tall ?? 1;
      const cos = Math.cos(t.yaw);
      const sin = Math.sin(t.yaw);
      for (const [j, cp] of copies.entries()) {
        const s = t.scale * cp.s;
        m.compose(
          new THREE.Vector3(
            t.x + (cp.x * cos + cp.z * sin) * t.scale,
            t.y + part.y * s,
            t.z + (cp.z * cos - cp.x * sin) * t.scale,
          ),
          q,
          new THREE.Vector3(sx * s, sy * s * tall, sz * s),
        );
        mesh.setMatrixAt(i, m);
        if (part.palette) {
          const pick = mulberry32(Math.round(t.x * 131 + t.z * 7919) + j)();
          color.set(part.palette[Math.floor(pick * part.palette.length)]);
          mesh.setColorAt(i, color);
        } else if (t.tint) mesh.setColorAt(i, t.tint);
        i++;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [part, things]);
  const count = things.length * (part.copies?.length ?? 1);
  if (count === 0) return null;
  return (
    <instancedMesh
      // A new count needs a new mesh.
      key={count}
      ref={ref}
      args={[part.geometry, part.material, count]}
      customDepthMaterial={part.shadow}
      castShadow={cast}
      receiveShadow
    />
  );
}
