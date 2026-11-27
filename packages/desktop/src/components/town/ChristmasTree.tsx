import { mulberry32 } from "@herzies/shared";
import { pineGeometry } from "@herzies/shared/gl";
import { useFrame } from "@react-three/fiber";
import { CylinderCollider, RigidBody } from "@react-three/rapier";
import { useLayoutEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ambient, banded, inSeason, seasonNow, seeThrough } from "./ambient";
import { lanternMaterial } from "./Buildings";
import { type Bulb, bulbGeometry, FairyLights, glowing } from "./fairyLights";
import { christmasTreesOf, type TownMap } from "./map";
import { type Copy, type Part, PartMesh, type Placed, painted } from "./parts";
import type { SeasonLook } from "./Seasons";
import { PINE_SEEDS } from "./trees";

// The town's Christmas tree, wherever one's painted on the map ("Y"): one
// of the Town's own pines, grown big and branched nearly to the ground,
// with chunky baubles in three colours, a gold star on top that glows at
// night, and a string of warm-white fairy lights wound round it (see
// fairyLights.tsx). Presents round its foot, and two little lanterns. Up
// only at Christmas: it rises out of the ground as December comes (see
// Props) and sinks back after Twelfth Night, and its warm light (see
// Lamps) comes and goes with it.

/** The map editor shows the trees whatever the date, so they can be
 * placed and seen. */
let alwaysUp = false;
export function showChristmasTreesAlways(): void {
  alwaysUp = true;
}
/** How far up the trees are at this time of year, 0–1. */
export function treesUp(look: SeasonLook): number {
  return alwaysUp ? 1 : look.christmas;
}

/** How tall, to the top of its crown (the star stands over that): over
 * twice a lamp post. */
export const TREE_HEIGHT = 7.5;
/** How far out it blocks the way: about its lowest branches' reach. */
const TREE_RADIUS = 2;
/** The crown: the pine the Town's forests are made of (the fullest of
 * its shapes), its lowest branches nearly on the ground (a forest
 * pine's are well up its trunk), grown to TREE_HEIGHT. Snowed on as
 * they are. */
const LOWEST_BRANCHES = 0.5;
const CROWN = (() => {
  const g = pineGeometry(PINE_SEEDS[1], LOWEST_BRANCHES);
  g.computeBoundingBox();
  const s = TREE_HEIGHT / (g.boundingBox?.max.y ?? TREE_HEIGHT);
  return g.scale(s, s, s);
})();

/** The baubles: few and chunky, three colours, the big ones low. */
const RED = "#b8262e";
const GOLD = "#e3a93b";
const CREAM = "#f4ebdd";
const PINE_GREEN = "#2f6b4f";
/** How many, and how big: the big ones low, the small ones high. */
const BAUBLES = 24;
const BAUBLE_LOW = 0.24;
const BAUBLE_HIGH = 0.13;
const BAUBLE_COLORS = [
  ...Array(10).fill(RED),
  ...Array(8).fill(GOLD),
  ...Array(6).fill(CREAM),
] as string[];

const IRON = "#2b2a2e";

/** The star: five points, gold by day, glowing at night. */
const STAR_OUTER = 0.45;
const STAR_INNER = 0.18;
const STAR_Y = TREE_HEIGHT + 0.3;

/** The fairy lights: wound round the crown from near its foot to near
 * its top, a bulb every so far along the string. */
const LIGHT_TURNS = 6;
const LIGHT_FROM = 0.06 * TREE_HEIGHT;
const LIGHT_TO = 0.93 * TREE_HEIGHT;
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
    d: 2.5,
    size: [0.62, 0.5, 0.62],
    paper: RED,
    ribbon: CREAM,
    turn: 0.3,
  },
  {
    a: 0.95,
    d: 2.85,
    size: [0.42, 0.34, 0.5],
    paper: CREAM,
    ribbon: RED,
    turn: -0.2,
  },
  {
    a: 2.2,
    d: 2.55,
    size: [0.75, 0.55, 0.55],
    paper: PINE_GREEN,
    ribbon: GOLD,
    turn: 0.15,
  },
  {
    a: 3.6,
    d: 2.6,
    size: [0.45, 0.62, 0.45],
    paper: GOLD,
    ribbon: RED,
    turn: -0.35,
  },
  {
    a: 4.9,
    d: 2.45,
    size: [0.55, 0.4, 0.7],
    paper: RED,
    ribbon: GOLD,
    turn: 0.25,
  },
  {
    a: 5.4,
    d: 2.95,
    size: [0.36, 0.3, 0.36],
    paper: CREAM,
    ribbon: PINE_GREEN,
    turn: 0.1,
  },
];
/** And two lanterns among them, lit at dusk like the lamp posts'. */
const LANTERNS: Copy[] = [1.55, 4.25].map((a) => ({
  x: Math.sin(a) * 3,
  z: Math.cos(a) * 3,
  s: 1,
}));
const LANTERN_GLASS_Y = 0.19;

/** Where (x, z) a thing `d` out from the trunk at angle `a` stands. */
const around = (a: number, d: number): [number, number] => [
  Math.sin(a) * d,
  Math.cos(a) * d,
];

/** Where the crown's outside is at angle `a` (as `around`), height `y`:
 * the first of it a level line in from outside meets, and which way is
 * out there. Null where the crown isn't (above it, or below it, where
 * the line meets only the trunk). */
const probe = new THREE.Mesh(
  CROWN,
  new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
);
const raycaster = new THREE.Raycaster();
function crownAt(
  a: number,
  y: number,
): { x: number; y: number; z: number; out: THREE.Vector3 } | null {
  const out = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
  raycaster.set(out.clone().multiplyScalar(10).setY(y), out.clone().negate());
  const hit = raycaster.intersectObject(probe)[0];
  // Inside the trunk's reach, it's the trunk.
  if (!hit || Math.hypot(hit.point.x, hit.point.z) < 0.5) return null;
  return { x: hit.point.x, y: hit.point.y, z: hit.point.z, out };
}

/** The baubles, all over the crown: a spiral of them a golden angle
 * apart, each sitting on the branches where it lands. */
function baubleGeometries(): THREE.BufferGeometry[] {
  const rand = mulberry32(2512);
  const colors = BAUBLE_COLORS.slice().sort(() => rand() - 0.5);
  const out: THREE.BufferGeometry[] = [];
  for (let k = 0; k < BAUBLES; k++) {
    const up = (k + 0.5) / BAUBLES;
    const y = (0.1 + up * 0.75) * TREE_HEIGHT;
    const at = crownAt(k * 2.39996, y);
    if (!at) continue;
    const size = BAUBLE_LOW + (BAUBLE_HIGH - BAUBLE_LOW) * up;
    out.push(
      painted(
        new THREE.IcosahedronGeometry(size, 1).translate(
          at.x + at.out.x * size * 0.5,
          at.y - size * 0.3,
          at.z + at.out.z * size * 0.5,
        ),
        colors[k % colors.length],
      ),
    );
  }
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

/** Everything at the tree's foot and on it that isn't lit, as one
 * geometry: the baubles, the presents and the lanterns' iron. */
function dressingGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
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
 * just out from its branches, evenly along the string; and the star's
 * glow. */
function treeBulbs(): Bulb[] {
  const rand = mulberry32(1225);
  const out: Bulb[] = [];
  const turn = Math.PI * 2 * LIGHT_TURNS;
  const step = 0.02;
  let last: { x: number; y: number; z: number } | null = null;
  let since = LIGHT_EVERY;
  for (let a = 0; a <= turn; a += step) {
    const at = crownAt(a, LIGHT_FROM + ((LIGHT_TO - LIGHT_FROM) * a) / turn);
    if (!at) continue;
    const lift = 0.06 + rand() * 0.03;
    const p = {
      x: at.x + at.out.x * lift,
      y: at.y,
      z: at.z + at.out.z * lift,
    };
    if (last) since += Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z);
    last = p;
    if (since < LIGHT_EVERY) continue;
    since = 0;
    out.push({ ...p, hang: 0, size: 1, halo: 1 });
  }
  out.push({ x: 0, y: STAR_Y, z: 0, hang: 0, size: 0, halo: STAR_HALO });
  return out;
}

/** The crown as the Town's pines are drawn, but standing still: its
 * baubles and lights don't sway, so neither does it. */
const crownMaterial = seeThrough(
  inSeason(
    banded(new THREE.MeshLambertMaterial({ vertexColors: true })),
    "needles",
  ),
);
const dressingMaterial = seeThrough(
  banded(
    new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  ),
);
const CROWN_PART: Part = { geometry: CROWN, material: crownMaterial, y: 0 };
const DRESSING: Part = {
  geometry: dressingGeometry(),
  material: dressingMaterial,
  y: 0,
};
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
      <PartMesh part={CROWN_PART} things={trees} cast />
      <PartMesh part={DRESSING} things={trees} cast />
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
  const [up, setUp] = useState(() => treesUp(seasonNow.look) > 0.5);
  useFrame(() => {
    const now = treesUp(seasonNow.look) > 0.5;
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
