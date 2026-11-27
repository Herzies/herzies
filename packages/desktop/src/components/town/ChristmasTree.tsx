import { mulberry32 } from "@herzies/shared";
import { useFrame } from "@react-three/fiber";
import { CylinderCollider, RigidBody } from "@react-three/rapier";
import { useLayoutEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ambient, banded, seasonNow, seeThrough } from "./ambient";
import { lanternMaterial } from "./Buildings";
import { type Bulb, bulbGeometry, FairyLights, glowing } from "./fairyLights";
import { christmasTreesOf, type TownMap } from "./map";
import { type Copy, type Part, PartMesh, type Placed, painted } from "./parts";

// The town's Christmas tree, wherever one's painted on the map ("Y"): a
// big fir in a wooden tub, five tiers dusted with snow, chunky baubles in
// three colours, a gold star on top that glows at night, and a string of
// warm-white fairy lights wound round it (see fairyLights.tsx). Presents
// round its foot, and two little lanterns. Up only at Christmas: it rises
// out of the ground as December comes (see Props) and sinks back after
// Twelfth Night, and its warm light (see Lamps) comes and goes with it.

/** How tall, to the top of its crown (the star stands over that): twice
 * a lamp post. */
export const TREE_HEIGHT = 6.4;
/** How far out it blocks the way: about its lowest branches' reach. */
const TREE_RADIUS = 1.9;
/** The crown: five stacked cones, each overlapping the one below by
 * nearly half, eight-sided, each turned half a side from the last. */
const TIER_RADII = [0.32, 0.27, 0.21, 0.15, 0.09].map((r) => r * TREE_HEIGHT);
const TIER_HEIGHT = 0.28 * TREE_HEIGHT;
const tierBase = (i: number) => (0.1 + i * 0.155) * TREE_HEIGHT;
const SIDES = 8;
/** Every other corner of a tier's rim hangs this much lower: the branch
 * tips, drooping. */
const DROOP = 0.03 * TREE_HEIGHT;
/** Darker low down, fresher up top. */
const GREENS = ["#1f5a3a", "#235f3d", "#276842", "#2b7046", "#2e7a4a"];
/** Snow lying on the branches, in patches, like the rest of the Town's:
 * on the wide lower tiers only (on the narrow top ones a patch is a whole
 * side, and reads as paper). */
const SNOW = "#dfe6ee";
const SNOWY = 0.3;
const SNOWY_TIERS = 3;

/** The baubles: few and chunky, three colours, the big ones low. */
const RED = "#b8262e";
const GOLD = "#e3a93b";
const CREAM = "#f4ebdd";
const PINE_GREEN = "#2f6b4f";
const BAUBLES_PER_TIER = [7, 6, 5, 4, 2];
const BAUBLE_SIZE = [0.2, 0.18, 0.16, 0.14, 0.12];
const BAUBLE_COLORS = [
  ...Array(10).fill(RED),
  ...Array(8).fill(GOLD),
  ...Array(6).fill(CREAM),
] as string[];

const WOOD = "#7a5232";
const BARK = "#5a3a24";
const IRON = "#2b2a2e";

/** The star: five points, gold by day, glowing at night. */
const STAR_OUTER = 0.45;
const STAR_INNER = 0.18;
const STAR_Y = TREE_HEIGHT + 0.3;

/** The fairy lights: wound round the crown from near its foot to near
 * its top, a bulb every so far along the string. */
const LIGHT_TURNS = 5.5;
const LIGHT_FROM = 0.12 * TREE_HEIGHT;
const LIGHT_TO = 0.92 * TREE_HEIGHT;
const LIGHT_EVERY = 0.32;
/** The star's glow, times a bulb's. */
const STAR_HALO = 5;

/** Presents round the foot of the tree, just out from under its lowest
 * branches: where (angle, distance), how big, in what paper and ribbon,
 * and turned a little each their own way. */
const PRESENTS: {
  a: number;
  d: number;
  size: [number, number, number];
  paper: string;
  ribbon: string;
  turn: number;
}[] = [
  {
    a: 0.35,
    d: 2.15,
    size: [0.62, 0.5, 0.62],
    paper: RED,
    ribbon: CREAM,
    turn: 0.3,
  },
  {
    a: 0.95,
    d: 2.5,
    size: [0.42, 0.34, 0.5],
    paper: CREAM,
    ribbon: RED,
    turn: -0.2,
  },
  {
    a: 2.2,
    d: 2.2,
    size: [0.75, 0.55, 0.55],
    paper: PINE_GREEN,
    ribbon: GOLD,
    turn: 0.15,
  },
  {
    a: 3.6,
    d: 2.25,
    size: [0.45, 0.62, 0.45],
    paper: GOLD,
    ribbon: RED,
    turn: -0.35,
  },
  {
    a: 4.9,
    d: 2.1,
    size: [0.55, 0.4, 0.7],
    paper: RED,
    ribbon: GOLD,
    turn: 0.25,
  },
  {
    a: 5.4,
    d: 2.6,
    size: [0.36, 0.3, 0.36],
    paper: CREAM,
    ribbon: PINE_GREEN,
    turn: 0.1,
  },
];
/** And two lanterns among them, lit at dusk like the lamp posts'. */
const LANTERNS: Copy[] = [1.55, 4.25].map((a) => ({
  x: Math.sin(a) * 2.6,
  z: Math.cos(a) * 2.6,
  s: 1,
}));
const LANTERN_GLASS_Y = 0.19;

/** Where (x, z) a thing `d` out from the trunk at angle `a` stands. */
const around = (a: number, d: number): [number, number] => [
  Math.sin(a) * d,
  Math.cos(a) * d,
];

/** One tier of the crown: a cone with drooping tips, snow in patches on
 * its slopes, turned half a side (give or take) from the last. */
function tierGeometry(i: number): THREE.BufferGeometry {
  const r = TIER_RADII[i];
  const cone = new THREE.ConeGeometry(r, TIER_HEIGHT, SIDES, 3);
  const pos = cone.attributes.position;
  for (let v = 0; v < pos.count; v++) {
    const x = pos.getX(v);
    const z = pos.getZ(v);
    if (Math.abs(pos.getY(v) + TIER_HEIGHT / 2) > 1e-4) continue;
    if (Math.hypot(x, z) < 1e-3) continue;
    const corner = Math.round(Math.atan2(x, z) / ((Math.PI * 2) / SIDES));
    if (corner % 2 !== 0) pos.setY(v, -TIER_HEIGHT / 2 - DROOP);
  }
  const g = painted(cone, GREENS[i]);
  if (i >= SNOWY_TIERS) return placeTier(g, i);
  // Snow on the slopes, a quad (two triangles) at a time, never on the
  // underside or the very top (hidden under the tier above anyway).
  const p = g.attributes.position;
  const color = g.attributes.color;
  const snow = new THREE.Color(SNOW);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let f = 0; f < p.count / 3; f++) {
    a.fromBufferAttribute(p, f * 3);
    b.fromBufferAttribute(p, f * 3 + 1).sub(a);
    c.fromBufferAttribute(p, f * 3 + 2).sub(a);
    // How far up the tier the triangle's middle is, 0–1, and which way
    // it faces.
    const along = (a.y + (b.y + c.y) / 3 + TIER_HEIGHT / 2) / TIER_HEIGHT;
    const up = b.cross(c).normalize().y;
    const pick = mulberry32(i * 1009 + Math.floor(f / 2) * 31 + 7)();
    if (up < 0.2 || along > 0.7 || pick > SNOWY) continue;
    for (let k = 0; k < 3; k++) color.setXYZ(f * 3 + k, snow.r, snow.g, snow.b);
  }
  return placeTier(g, i);
}

/** A tier where it goes: turned half a side (give or take) from the one
 * below, and up the trunk. */
function placeTier(g: THREE.BufferGeometry, i: number): THREE.BufferGeometry {
  const jitter = (mulberry32(i + 5)() - 0.5) * 0.17;
  return g
    .rotateY((i * Math.PI) / SIDES + jitter)
    .translate(0, tierBase(i) + TIER_HEIGHT / 2, 0);
}

/** The crown's outer edge at height y: the widest tier there. */
function crownRadius(y: number): number {
  if (y < tierBase(0)) return TIER_RADII[0];
  let r = 0;
  TIER_RADII.forEach((tr, i) => {
    const up = (y - tierBase(i)) / TIER_HEIGHT;
    if (up >= 0 && up <= 1) r = Math.max(r, tr * (1 - up));
  });
  return r;
}

/** The baubles, hung on each tier's slope a little in from its rim. */
function baubleGeometries(): THREE.BufferGeometry[] {
  const rand = mulberry32(2512);
  const colors = BAUBLE_COLORS.slice().sort(() => rand() - 0.5);
  const out: THREE.BufferGeometry[] = [];
  let k = 0;
  BAUBLES_PER_TIER.forEach((count, i) => {
    const r = TIER_RADII[i];
    const size = BAUBLE_SIZE[i];
    // Outward along the slope's normal, so it sits on the branches.
    const slope = Math.hypot(TIER_HEIGHT, r);
    const [nOut, nUp] = [TIER_HEIGHT / slope, r / slope];
    for (let j = 0; j < count; j++) {
      const a = ((j + 0.5 + i * 0.37) / count) * Math.PI * 2;
      const d = r * 0.78 + nOut * size * 0.6;
      const y = tierBase(i) + TIER_HEIGHT * 0.22 + nUp * size * 0.6;
      const [x, z] = around(a, d);
      out.push(
        painted(
          new THREE.IcosahedronGeometry(size, 1).translate(x, y, z),
          colors[k++ % colors.length],
        ),
      );
    }
  });
  return out;
}

/** A present: a box in its paper, a ribbon round it both ways and a bow
 * on top, standing at (x, z) turned `turn`. */
function presentGeometry(p: (typeof PRESENTS)[number]): THREE.BufferGeometry {
  const [w, h, d] = p.size;
  const band = 0.09;
  const [x, z] = around(p.a, p.d);
  return (
    mergeGeometries([
      painted(new THREE.BoxGeometry(w, h, d), p.paper),
      painted(new THREE.BoxGeometry(w + 0.02, h + 0.02, band), p.ribbon),
      painted(new THREE.BoxGeometry(band, h + 0.02, d + 0.02), p.ribbon),
      ...[-1, 1].map((side) =>
        painted(
          new THREE.OctahedronGeometry(0.08, 0)
            .scale(1.3, 0.7, 0.7)
            .rotateZ(side * 0.5)
            .translate(side * 0.08, h / 2 + 0.05, 0),
          p.ribbon,
        ),
      ),
    ]) as THREE.BufferGeometry
  )
    .translate(0, h / 2, 0)
    .rotateY(p.a + p.turn)
    .translate(x, 0, z);
}

/** A lantern's iron: a foot, four corner posts, a pyramid cap and a ring
 * to carry it by (its glass is drawn lit, on its own: LANTERN_GLASS). */
function lanternFrameGeometry({ x, z }: Copy): THREE.BufferGeometry {
  const parts = [
    new THREE.BoxGeometry(0.28, 0.05, 0.28).translate(0, 0.025, 0),
    ...[
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ].map(([sx, sz]) =>
      new THREE.BoxGeometry(0.035, 0.3, 0.035).translate(
        sx * 0.11,
        0.2,
        sz * 0.11,
      ),
    ),
    new THREE.BoxGeometry(0.28, 0.04, 0.28).translate(0, 0.37, 0),
    new THREE.ConeGeometry(0.2, 0.16, 4)
      .rotateY(Math.PI / 4)
      .translate(0, 0.47, 0),
    new THREE.TorusGeometry(0.05, 0.012, 4, 8).translate(0, 0.58, 0),
  ];
  return (
    mergeGeometries(parts.map((g) => painted(g, IRON))) as THREE.BufferGeometry
  ).translate(x, 0, z);
}

/** Everything on the tree that isn't lit, as one geometry: the tub and
 * trunk, the crown, the baubles, the presents and the lanterns' iron. */
function treeGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    painted(
      new THREE.CylinderGeometry(0.62, 0.52, 0.42, 10).translate(0, 0.21, 0),
      WOOD,
    ),
    ...[0.1, 0.32].map((y) =>
      painted(
        new THREE.CylinderGeometry(0.635, 0.62, 0.05, 10).translate(0, y, 0),
        IRON,
      ),
    ),
    painted(
      new THREE.CylinderGeometry(0.26, 0.32, 0.9, 7).translate(0, 0.45, 0),
      BARK,
    ),
    ...TIER_RADII.map((_, i) => tierGeometry(i)),
    ...baubleGeometries(),
    ...PRESENTS.map(presentGeometry),
    ...LANTERNS.map(lanternFrameGeometry),
  ]) as THREE.BufferGeometry;
}

/** A five-pointed star, standing up, as thick as a star should be. */
function starGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let k = 0; k < 10; k++) {
    const r = k % 2 === 0 ? STAR_OUTER : STAR_INNER;
    const a = Math.PI / 2 + (k * Math.PI) / 5;
    if (k === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth: 0.11,
    bevelEnabled: false,
  }).translate(0, 0, -0.055);
}

/** The fairy lights, in the tree's own space: a spiral round the crown,
 * just out from its edge, evenly along the string; and the star's glow. */
function treeBulbs(): Bulb[] {
  const rand = mulberry32(1225);
  const out: Bulb[] = [];
  const turn = Math.PI * 2 * LIGHT_TURNS;
  const step = 0.01;
  let last: [number, number, number] | null = null;
  let since = LIGHT_EVERY;
  for (let a = 0; a <= turn; a += step) {
    const y = LIGHT_FROM + ((LIGHT_TO - LIGHT_FROM) * a) / turn;
    const d = crownRadius(y) * 0.93 + 0.06;
    const [x, z] = around(a, d);
    if (last) since += Math.hypot(x - last[0], y - last[1], z - last[2]);
    last = [x, y, z];
    if (since < LIGHT_EVERY) continue;
    since = 0;
    const nudge = 1 + (rand() - 0.5) * 0.04;
    out.push({ x: x * nudge, y, z: z * nudge, hang: 0, size: 1, halo: 1 });
  }
  out.push({ x: 0, y: STAR_Y, z: 0, hang: 0, size: 0, halo: STAR_HALO });
  return out;
}

const treeMaterial = seeThrough(
  banded(
    new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  ),
);
const TREE: Part = { geometry: treeGeometry(), material: treeMaterial, y: 0 };
const STAR: Part = {
  geometry: starGeometry(),
  material: glowing("#f2c14e", "#ffe6a0"),
  y: STAR_Y,
};
const LANTERN_GLASS: Part = {
  geometry: new THREE.BoxGeometry(0.2, 0.28, 0.2),
  material: lanternMaterial,
  y: LANTERN_GLASS_Y,
  copies: LANTERNS,
};
const TREE_BULBS = treeBulbs();

/** Every Christmas tree on the map. `lights`: its fairy lights too (not on
 * an island seen across the sky). Shown only at Christmas: see Props. */
export function ChristmasTrees({
  map,
  lights,
}: {
  map: TownMap;
  lights: boolean;
}) {
  const trees: Placed[] = useMemo(() => christmasTreesOf(map), [map]);
  const bulbs = useMemo(() => {
    if (!lights || trees.length === 0) return null;
    return bulbGeometry(
      trees.flatMap((t) => {
        const cos = Math.cos(t.yaw);
        const sin = Math.sin(t.yaw);
        return TREE_BULBS.map((b) => ({
          ...b,
          x: t.x + b.x * cos + b.z * sin,
          y: t.y + b.y,
          z: t.z + b.z * cos - b.x * sin,
        }));
      }),
    );
  }, [trees, lights]);
  useLayoutEffect(() => () => bulbs?.dispose(), [bulbs]);
  if (trees.length === 0) return null;
  return (
    <>
      <PartMesh part={TREE} things={trees} cast />
      <PartMesh part={STAR} things={trees} cast={false} />
      <PartMesh part={LANTERN_GLASS} things={trees} cast={false} />
      {bulbs && <FairyLights geometry={bulbs} />}
    </>
  );
}

/** The trees block the way while they're up. They come up only once
 * no one's standing where one does, so nobody's caught inside. */
export function ChristmasTreeColliders({ map }: { map: TownMap }) {
  const trees = useMemo(() => christmasTreesOf(map), [map]);
  const [up, setUp] = useState(() => seasonNow.look.christmas > 0.5);
  useFrame(() => {
    const now = seasonNow.look.christmas > 0.5;
    if (now === up || trees.length === 0) return;
    const { x, z } = ambient.uPlayer.value;
    const inside = trees.some(
      (t) => Math.hypot(t.x - x, t.z - z) < TREE_RADIUS + 0.7,
    );
    if (now && inside) return;
    setUp(now);
  });
  if (!up || trees.length === 0) return null;
  return (
    <RigidBody type="fixed" colliders={false}>
      {trees.map((t) => (
        <CylinderCollider
          key={`${t.x},${t.z}`}
          args={[1.5, TREE_RADIUS]}
          position={[t.x, t.y + 1.5, t.z]}
        />
      ))}
    </RigidBody>
  );
}
