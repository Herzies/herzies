import { mulberry32 } from "@herzies/shared";
import { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { hash01, islandRadius, type TownMap } from "./map";

/**
 * A dark room (the boss's cave) instead of an island: the floor is the top
 * of a great pillar of rock standing up out of a chasm, in a cavern far
 * bigger than it. Spires rise out of the dark below, stalactites hang from
 * a ceiling high overhead, crystals glow on the rock, and something red
 * glows far down at the bottom, lighting the rock from below. Only the
 * pillar's top is walkable (the fight's floor, the same as ever); the rest
 * is to look at. What's on the floor (the gravel, lamps, rocks) is the
 * map's own; the dark is DayLight's, and the depth below fades into it (see
 * depth.ts's mist). The rock carries its light in its colours (see bake).
 * (The Tower's hall is TowerHall.)
 */
export function Room({ map }: { map: TownMap }) {
  const radius = islandRadius(map);
  const parts = useMemo(() => {
    const cave = layout(radius, SEED);
    return {
      pillar: pillarGeometry(cave),
      dome: domeGeometry(cave),
      rocks: rocksGeometry(cave),
      crystals: crystalsGeometry(cave),
    };
  }, [radius]);
  useLayoutEffect(
    () => () => {
      for (const g of Object.values(parts)) g.dispose();
    },
    [parts],
  );
  return (
    <>
      <mesh geometry={parts.pillar} material={rock} />
      <mesh geometry={parts.dome} material={wall} />
      <mesh geometry={parts.rocks} material={rock} />
      <mesh geometry={parts.crystals} material={crystal} />
      <mesh
        geometry={glowDisc}
        material={glow}
        position-y={ABYSS_Y}
        rotation-x={-Math.PI / 2}
        scale={radius * DOME}
      />
    </>
  );
}

/** Seeded, so it's the same cave every time. */
const SEED = 20261127;
/** The cavern's radius, in floor radii, and how much lower than wide its
 * dome is. */
const DOME = 3.2;
const DOME_SQUASH = 0.7;
/** Where the dome's middle is, below the floor. */
const DOME_Y = -6;
/** How far down the chasm's glow is (the mist has it long before). */
const ABYSS_Y = -40;
/** How far down the rock goes: well into the mist, out of sight. */
const BOTTOM = -60;
/** Nothing hangs lower than this over the floor (the boss, what it says,
 * and a raised camera all fit under). */
const HEADROOM = 18;

const TAU = Math.PI * 2;
const ROCK_TOP = new THREE.Color("#8a7a98");
const ROCK_DEEP = new THREE.Color("#2a2030");
const WALL_LOW = new THREE.Color("#4a3e58");
const WALL_HIGH = new THREE.Color("#241c2e");
const RED_GLOW = new THREE.Color("#ff4a36");
const VIOLET_GLOW = new THREE.Color("#b08cff");
/** The rock's light (see bake), linear: from all round, the chasm's glow
 * (how strong, and how far before it's fallen to half), from high overhead,
 * and off each crystal (how strong, and how far it reaches, in its sizes). */
const AROUND = new THREE.Color().setRGB(0.12, 0.1, 0.18);
const ABYSS_LIGHT = new THREE.Color("#ff5a3c");
const GLOW_AT = new THREE.Vector3(0, ABYSS_Y + 10, 0);
const GLOW_POWER = 3;
const GLOW_REACH = 22;
const SKY_LIGHT = new THREE.Color("#8c7cff");
const SKY_POWER = 0.35;
const CRYSTAL_POWER = 2;
const CRYSTAL_REACH = 1.5;

/** Lit already (see bake), and fogged like everything else. */
const rock = new THREE.MeshBasicMaterial({ vertexColors: true });
/** The cavern's wall and ceiling, seen from inside. */
const wall = new THREE.MeshBasicMaterial({
  vertexColors: true,
  side: THREE.BackSide,
});
/** They light themselves; the haze still takes the far ones. */
const crystal = new THREE.MeshBasicMaterial({ vertexColors: true });

/** The glow at the bottom of the chasm: a dim red pool, brightest in the
 * middle, added onto whatever's behind it. Unfogged, so the mist that
 * swallows the rock leaves the glow; the rock stands dark against it. */
const glowDisc = new THREE.CircleGeometry(1, 64);
const glow = new THREE.ShaderMaterial({
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      float r = length(vUv * 2.0 - 1.0);
      float a = pow(1.0 - smoothstep(0.0, 1.0, r), 2.0);
      gl_FragColor = vec4(vec3(0.42, 0.07, 0.04) * a, 1.0);
      #include <colorspace_fragment>
    }
  `,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});

type Spire = { x: number; z: number; top: number; tip: number; foot: number };

/** A cluster of crystals: where it grows (its foot, in the rock), which
 * way it leans out of the rock (x, z), how big it is, its colour, and where
 * its light comes from (amid its shards, out of the rock). */
type Crystal = {
  at: THREE.Vector3;
  out: [number, number];
  size: number;
  color: THREE.Color;
  light: THREE.Vector3;
};

/** Where everything in the cavern is, worked out once: the crystals grow
 * on the rock that's there, and light it. */
type Cave = {
  radius: number;
  dome: number;
  /** How far the dome's rock is pushed in or out (see domeGeometry). */
  lump: (angle: number, y: number) => number;
  spires: Spire[];
  crystals: Crystal[];
  rand: () => number;
};

function layout(radius: number, seed: number): Cave {
  const rand = mulberry32(seed);
  const lump = lumps(seed + 1);
  const dome = radius * DOME;
  // A ring of spires out in the chasm, a few standing taller than the
  // floor, so the dark has edges to it.
  const spires: Spire[] = [];
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * TAU + rand() * 0.35;
    const r = radius * (1.45 + rand() * 0.9);
    spires.push({
      x: Math.cos(a) * r,
      z: Math.sin(a) * r,
      top: -12 + rand() * 24,
      tip: 0.9 + rand() * 1.3,
      foot: 4.5 + rand() * 2.5,
    });
  }
  const crystals: Crystal[] = [];
  const grow = (
    x: number,
    y: number,
    z: number,
    out: [number, number],
    size: number,
  ) =>
    crystals.push({
      at: new THREE.Vector3(x, y, z),
      out,
      size,
      color: rand() < 0.6 ? RED_GLOW : VIOLET_GLOW,
      light: new THREE.Vector3(
        x + out[0] * size * 0.8,
        y + size * 0.5,
        z + out[1] * size * 0.8,
      ),
    });
  for (const s of spires) {
    if (rand() < 0.3) continue;
    // Up its side, a little into the rock, on the face toward the floor.
    const y = s.top - s.tip * 1.5 - rand() * 5;
    const r = spireRadius(s, y);
    const d = Math.hypot(s.x, s.z);
    const out: [number, number] = [-s.x / d, -s.z / d];
    const [x, z] = [s.x + out[0] * r * 0.8, s.z + out[1] * r * 0.8];
    grow(x, y, z, out, 0.8 + rand() * 1.2);
  }
  for (let i = 0; i < 12; i++) {
    const a = rand() * TAU;
    // Up the wall's lower half, where it faces the floor, a little into the
    // rock: its height as built, then how far out it was pushed there.
    // Big, so far off they still light a patch of the wall round them.
    const y = -4 + rand() * 18;
    let built = (y - DOME_Y) / DOME_SQUASH;
    built /= domePush(lump, a, built);
    const r =
      Math.sqrt(dome * dome - built * built) * domePush(lump, a, built) + 0.4;
    const out: [number, number] = [-Math.cos(a), -Math.sin(a)];
    grow(Math.cos(a) * r, y, Math.sin(a) * r, out, 2.2 + rand() * 1.6);
  }
  return { radius, dome, lump, spires, crystals, rand };
}

/** A spire's outline, foot to point, as (radius, height) pairs. */
function spireProfile(s: Spire): [number, number][] {
  const up = (f: number) => BOTTOM + (s.top - BOTTOM) * f;
  return [
    [s.foot, BOTTOM],
    [s.foot * 0.8, up(0.45)],
    [s.tip * 1.6, up(0.8)],
    [s.tip * 1.25, s.top - s.tip * 2.2],
    [s.tip * 0.8, s.top - s.tip * 0.9],
    [s.tip * 0.25, s.top - s.tip * 0.15],
    [0, s.top],
  ];
}

/** How thick a spire is at height `y` (before it's roughened). */
function spireRadius(s: Spire, y: number): number {
  const profile = spireProfile(s);
  for (let i = 1; i < profile.length; i++) {
    const [r0, y0] = profile[i - 1];
    const [r1, y1] = profile[i];
    if (y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return 0;
}

/** A lumpiness round a vertical axis, -1 to 1, that wraps (whole-number
 * frequencies of the angle, so a lathe's or a sphere's seam lines up) and
 * drifts with height. */
function lumps(seed: number): (angle: number, y: number) => number {
  const rand = mulberry32(seed);
  const waves = Array.from({ length: 5 }, (_, i) => ({
    k: 3 + i * 3 + Math.floor(rand() * 3),
    phase: rand() * TAU,
    amp: 0.5 + rand() * 0.5,
    ky: 0.1 + rand() * 0.25,
  }));
  const total = waves.reduce((sum, w) => sum + w.amp, 0);
  return (angle, y) =>
    waves.reduce(
      (sum, w) => sum + w.amp * Math.sin(w.k * angle + w.phase + y * w.ky),
      0,
    ) / total;
}

/** The angle of (x, z) about the vertical, 0 on the axis itself (where a
 * sphere's pole vertices would otherwise each get their own). */
const angleOf = (x: number, z: number) =>
  Math.hypot(x, z) < 1e-6 ? 0 : Math.atan2(z, x);

/**
 * Colours a geometry as lit, once: painted from `top` to `deep` by height
 * (between `hi` and `lo`), then lit face by face by the chasm's red glow
 * from below (fading with distance, so the spires out in the chasm catch
 * more of it than the far wall, and near and far part in the dark), a
 * cold light from high overhead, the crystals near it, and a little from
 * all round. The cave is too big for the lamps to light and the dark room
 * has no sun, so its rock carries its own light. `inward`: seen from
 * inside (the dome). Returns the geometry unindexed, so each face shades
 * flat.
 */
function bake(
  geometry: THREE.BufferGeometry,
  cave: Cave,
  top: THREE.Color,
  deep: THREE.Color,
  hi: number,
  lo: number,
  inward = false,
): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const to = new THREE.Vector3();
  const base = new THREE.Color();
  const light = new THREE.Color();
  const add = new THREE.Color();
  /** How much of a light at `at` falls on this face, `reach` its half. */
  const from = (at: THREE.Vector3, reach: number) => {
    to.subVectors(at, p);
    const d = to.length();
    return Math.max(0, n.dot(to.divideScalar(d))) / (1 + (d / reach) ** 2);
  };
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i).multiplyScalar(inward ? -1 : 1);
    const t = THREE.MathUtils.clamp((hi - p.y) / (hi - lo), 0, 1);
    base.lerpColors(top, deep, t);
    light
      .copy(AROUND)
      .add(
        add
          .copy(ABYSS_LIGHT)
          .multiplyScalar(GLOW_POWER * from(GLOW_AT, GLOW_REACH)),
      )
      .add(add.copy(SKY_LIGHT).multiplyScalar(Math.max(0, n.y) * SKY_POWER));
    for (const c of cave.crystals) {
      if (p.distanceToSquared(c.light) > (c.size * CRYSTAL_REACH * 4) ** 2)
        continue;
      const k = CRYSTAL_POWER * from(c.light, c.size * CRYSTAL_REACH);
      light.add(add.copy(c.color).multiplyScalar(k));
    }
    base.multiply(light).toArray(colors, i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

/** The pillar the floor is the top of: a column of rock bulging and
 * narrowing on its way down into the dark, its rim on the floor's edge. */
function pillarGeometry(cave: Cave): THREE.BufferGeometry {
  // From the bottom up to the rim: a lathe so built faces outward.
  const profile = [
    [0.82, BOTTOM],
    [0.9, -30],
    [0.96, -19],
    [0.88, -12],
    [0.97, -6.5],
    [0.93, -3.2],
    [1, -1.1],
    [1, 0],
  ].map(([x, y]) => new THREE.Vector2(x * cave.radius, y));
  const g = new THREE.LatheGeometry(profile, 96);
  const lump = lumps(SEED + 2);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    // The rim stays on the ground's round edge.
    if (i % profile.length === profile.length - 1) continue;
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const k = 1 + lump(angleOf(x, z), y) * 0.08 * Math.min(1, -y / 4);
    pos.setXYZ(i, x * k, y, z * k);
  }
  return bake(g, cave, ROCK_TOP, ROCK_DEEP, 0, -30);
}

/** How far a dome vertex `y` up from its middle (as built, before the
 * squash) is pushed out (more than 1) or in, at `angle`. */
function domePush(
  lump: (angle: number, y: number) => number,
  angle: number,
  y: number,
): number {
  return 1 + lump(angle, y) * 0.09 + Math.sin(y * 0.45) * 0.025;
}

/** The cavern: a squashed sphere seen from inside, its rock pushed in and
 * out, and banded into ledges by height. */
function domeGeometry(cave: Cave): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(cave.dome, 80, 40);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const k = domePush(cave.lump, angleOf(x, z), y);
    pos.setXYZ(i, x * k, y * k * DOME_SQUASH + DOME_Y, z * k);
  }
  const ceiling = ceilingAt(cave.dome, 0);
  return bake(g, cave, WALL_LOW, WALL_HIGH, 0, ceiling, true);
}

/** How high the dome's ceiling is `r` out from the middle (as built, before
 * its lumps). */
function ceilingAt(dome: number, r: number): number {
  return DOME_Y + DOME_SQUASH * Math.sqrt(Math.max(0, dome * dome - r * r));
}

/** Pushes each vertex of a part (built about its own vertical axis) in or
 * out a little, by where it is: vertices on a seam share a place, so the
 * part stays closed. */
function roughen(g: THREE.BufferGeometry, by: number) {
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const k =
      1 + (hash01(x * 7.13 + y * 3.31, z * 5.71 - y * 1.7) - 0.5) * 2 * by;
    pos.setXYZ(i, x * k, y, z * k);
  }
}

/** The spires, stalactites down from the ceiling, and two columns where
 * they've met: all one geometry. */
function rocksGeometry(cave: Cave): THREE.BufferGeometry {
  const { radius, dome, rand } = cave;
  const parts: THREE.BufferGeometry[] = [];
  const place = (g: THREE.BufferGeometry, x: number, y: number, z: number) => {
    g.translate(x, y, z);
    const flat = g.index ? g.toNonIndexed() : g;
    if (flat !== g) g.dispose();
    parts.push(flat);
  };
  for (const s of cave.spires) {
    // Thick most of the way up, then broken off to a crag of a point.
    const g = new THREE.LatheGeometry(
      spireProfile(s).map(([r, y]) => new THREE.Vector2(r, y)),
      8,
    );
    g.rotateY(rand() * TAU);
    roughen(g, 0.2);
    place(g, s.x, 0, s.z);
  }
  // Columns: the chasm's floor to the ceiling, pinched at the waist.
  for (const a of [0.9, 4.1]) {
    const r = radius * 1.9;
    const top = ceilingAt(dome, r) + 4;
    const height = top - BOTTOM;
    const g = new THREE.CylinderGeometry(3, 3, height, 10, 16, true);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getY(i) / height + 0.5;
      const k = 0.45 + 0.55 * Math.abs(2 * t - 1) ** 1.6;
      pos.setXYZ(i, pos.getX(i) * k, pos.getY(i), pos.getZ(i) * k);
    }
    roughen(g, 0.14);
    place(g, Math.cos(a) * r, (top + BOTTOM) / 2, Math.sin(a) * r);
  }
  // Stalactites, everywhere overhead; shorter over the floor.
  for (let i = 0; i < 46; i++) {
    const a = rand() * TAU;
    const r = Math.sqrt(rand()) * dome * 0.82;
    const from = ceilingAt(dome, r) + 2;
    let length = 4 + rand() * 9;
    if (r < radius * 1.2) length = Math.min(length, from - HEADROOM);
    const thick = 0.7 + rand() * 1.5;
    if (length < 2) continue;
    const g = new THREE.ConeGeometry(thick, length, 7, 4, true);
    g.rotateX(Math.PI);
    roughen(g, 0.18);
    place(g, Math.cos(a) * r, from - length / 2, Math.sin(a) * r);
  }
  const merged = mergeGeometries(parts) as THREE.BufferGeometry;
  for (const g of parts) g.dispose();
  return bake(merged, cave, ROCK_TOP, ROCK_DEEP, 12, -40);
}

/** The crystals themselves: four shards a cluster, tipped out of the rock
 * and fanned a little. */
function crystalsGeometry(cave: Cave): THREE.BufferGeometry {
  const { rand } = cave;
  const parts: THREE.BufferGeometry[] = [];
  for (const { at, out, size, color } of cave.crystals) {
    const facing = Math.atan2(out[1], out[0]);
    for (let i = 0; i < 4; i++) {
      const g = new THREE.OctahedronGeometry(0.5);
      g.scale(0.32 * size, (1 + rand()) * size, 0.32 * size);
      g.translate(0, 0.35 * size, 0);
      // Tipped toward +x, then turned to lean out of the rock.
      g.rotateZ(-(0.35 + rand() * 0.6));
      g.rotateY(-facing + (rand() - 0.5) * 1.2);
      g.translate(at.x, at.y + (rand() - 0.5) * size, at.z);
      const colors = new Float32Array(g.attributes.position.count * 3);
      for (let j = 0; j < colors.length; j += 3) color.toArray(colors, j);
      g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      parts.push(g);
    }
  }
  const merged = mergeGeometries(parts) as THREE.BufferGeometry;
  for (const g of parts) g.dispose();
  return merged;
}
