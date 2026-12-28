import { mulberry32 } from "@herzies/shared";
import { CuboidCollider } from "@react-three/rapier";
import { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { inSeason } from "./ambient";
import {
  BRICK,
  COBBLES,
  patterned,
  TOWN_HALL_BRICK,
  TOWN_HALL_SANDSTONE,
} from "./Buildings";
import {
  BRIDGE_CLEARANCE,
  BRIDGE_PARAPET,
  type Bridge,
  bridgeRise,
  bridgesOf,
  TERRAIN,
  type TownMap,
} from "./map";
import { block, masonryGeometry, noFaces, quad, type Vec } from "./masonry";
import { SURFACE } from "./Water";

// Footbridges: a plank deck on two stringers, a rail down each side, and
// piles into the water. Built along x about the middle of the deck, then
// turned to lie the way the bridge does (see Bridge).
//
// Brick bridges: one low arch from bank to bank in the Town Hall's brick,
// a cobbled roadway humped over it between two thick parapets coped in
// sandstone, a pier at each of its four corners. Built the same way.

/** The deck's top stands just above the ground, so you walk onto it. */
const DECK_TOP = 0.05;
const PLANKS_PER_UNIT = 4;
const PLANK_THICKNESS = 0.08;
const RAIL_HEIGHT = 0.7;
const POST_SPACING = 1.1;
const PILE_SPACING = 2.2;
const PLANK = new THREE.Color("#8a6a48");
const TIMBER = new THREE.Color("#5a4030");
const PILE = new THREE.Color("#3f2d20");

/** A box, painted one colour, in the shape mergeGeometries wants. */
function timber(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: THREE.Color,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
  g.deleteAttribute("uv");
  const n = g.attributes.position.count;
  g.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(
      Array.from(
        { length: n * 3 },
        (_, i) => [color.r, color.g, color.b][i % 3],
      ),
      3,
    ),
  );
  return g;
}

/** Set a bridge built along x about its middle where it lies: along z
 * it's a quarter turn, and then the bridge's own turn (as `turned`: a yaw
 * added to every direction). */
function placed(g: THREE.BufferGeometry, b: Bridge): THREE.BufferGeometry {
  g.rotateY(b.turn + (b.along === "z" ? -Math.PI / 2 : 0));
  return g.translate(b.pivot[0], 0, b.pivot[1]);
}

/** A brick bridge's sizes: how thick its parapets are (they stand outside
 * the roadway, which is the bridge's cells and the water's clearance past
 * them: what you can walk on) and how high over the roadway; their coping;
 * how far its walls go down into the bed; how thick the arch is at its
 * crown, under the roadway; how wide the ring of stone round it; and how
 * far under the water's surface it springs from. */
const PARAPET_HEIGHT = 0.72;
/** How far a pier at a parapet's end reaches along the bridge, either side
 * of the end. */
const PIER = 0.3;
const COPING = 0.1;
const FOOTING = 1.4;
const CROWN_THICKNESS = 0.42;
const ARCH_RING = 0.24;
const SPRING_DEPTH = 0.1;
/** How many straight pieces its arch is cut into, and about how long its
 * roadway's and parapets' pieces are. */
const ARCH_PIECES = 12;
const ROAD_PIECE = 0.5;
const BRICK_RED = new THREE.Color(TOWN_HALL_BRICK);
/** Brick never in the sun: under an arch. */
const BRICK_SHADE = new THREE.Color("#5f2c26");
const SANDSTONE = new THREE.Color(TOWN_HALL_SANDSTONE);
/** Its roadway: the ground's cobblestone. */
const COBBLE = new THREE.Color(TERRAIN.c.color);

/** One brick bridge, placed in the world. */
function brickBridgeGeometry(b: Bridge): THREE.BufferGeometry {
  const { length: L, width: W } = b;
  const f = noFaces();
  const half = L / 2;
  const road = W / 2 + BRIDGE_CLEARANCE;
  const out = road + BRIDGE_PARAPET;
  const base = b.y + DECK_TOP;
  const deck = (x: number) => base + bridgeRise(b, x);
  const bottom = b.y - FOOTING;
  // The arch: half an ellipse, springing just under the water from an
  // abutment at either end, its crown under the roadway's.
  const span = half - Math.min(1, L * 0.14);
  const spring = b.y + SURFACE - SPRING_DEPTH;
  const crown = deck(0) - CROWN_THICKNESS;
  const under = (x: number) =>
    spring + (crown - spring) * Math.sqrt(Math.max(0, 1 - (x / span) ** 2));
  // Cut along its length where the arch's pieces meet, and often enough
  // between for the roadway's curve.
  const cuts = new Set<number>();
  const pieces = Math.max(2, Math.round(L / ROAD_PIECE));
  for (let i = 0; i <= pieces; i++) cuts.add(-half + (L * i) / pieces);
  for (let i = 0; i <= ARCH_PIECES; i++) {
    cuts.add(span * Math.cos((Math.PI * i) / ARCH_PIECES));
  }
  const xs = [...cuts].sort((p, q) => p - q);
  for (let i = 0; i + 1 < xs.length; i++) {
    const [x0, x1] = [xs[i], xs[i + 1]];
    if (x1 - x0 < 1e-6) continue;
    const [d0, d1] = [deck(x0), deck(x1)];
    const open = Math.abs((x0 + x1) / 2) < span;
    const [u0, u1] = open ? [under(x0), under(x1)] : [bottom, bottom];
    // The roadway, cobbled.
    quad(
      f,
      [
        [x0, d0, -road],
        [x0, d0, road],
        [x1, d1, road],
        [x1, d1, -road],
      ],
      COBBLE,
      COBBLES,
    );
    // The barrel of the arch, seen from the water.
    if (open) {
      quad(
        f,
        [
          [x0, u0, -out],
          [x0, u0, out],
          [x1, u1, out],
          [x1, u1, -out],
        ],
        BRICK_SHADE,
      );
    }
    for (const s of [-1, 1]) {
      const [zi, zo] = [s * road, s * out];
      const [p0, p1] = [d0 + PARAPET_HEIGHT, d1 + PARAPET_HEIGHT];
      // The parapet's face on the roadway, and the wall's on the water,
      // down to the arch (or the bed).
      quad(
        f,
        [
          [x0, d0 - 0.05, zi],
          [x1, d1 - 0.05, zi],
          [x1, p1, zi],
          [x0, p0, zi],
        ],
        BRICK_RED,
        BRICK,
      );
      quad(
        f,
        [
          [x0, u0, zo],
          [x1, u1, zo],
          [x1, p1, zo],
          [x0, p0, zo],
        ],
        BRICK_RED,
        BRICK,
      );
      // Its coping: a slab a little wider than it is.
      const [ci, co] = [zi - s * 0.06, zo + s * 0.06];
      quad(
        f,
        [
          [x0, p0 + COPING, ci],
          [x0, p0 + COPING, co],
          [x1, p1 + COPING, co],
          [x1, p1 + COPING, ci],
        ],
        SANDSTONE,
      );
      for (const z of [ci, co]) {
        quad(
          f,
          [
            [x0, p0, z],
            [x1, p1, z],
            [x1, p1 + COPING, z],
            [x0, p0 + COPING, z],
          ],
          SANDSTONE,
        );
      }
      // A course of stone along the wall, where the roadway runs.
      quad(
        f,
        [
          [x0, d0 - 0.06, zo + s * 0.03],
          [x1, d1 - 0.06, zo + s * 0.03],
          [x1, d1 + 0.08, zo + s * 0.03],
          [x0, d0 + 0.08, zo + s * 0.03],
        ],
        SANDSTONE,
      );
    }
  }
  for (const s of [-1, 1]) {
    // The ring of stone round the arch on either face, and its keystone.
    const z = s * (out + 0.03);
    const at = (t: number, grow: number): Vec => [
      (span + grow) * Math.cos(t),
      spring + (crown - spring + grow) * Math.sin(t),
      z,
    ];
    for (let i = 0; i < ARCH_PIECES; i++) {
      const [t0, t1] = [
        (Math.PI * i) / ARCH_PIECES,
        (Math.PI * (i + 1)) / ARCH_PIECES,
      ];
      quad(
        f,
        [at(t0, 0), at(t1, 0), at(t1, ARCH_RING), at(t0, ARCH_RING)],
        SANDSTONE,
      );
    }
    block(
      f,
      [-0.2, crown - 0.04, Math.min(s * out, s * (out + 0.09))],
      [0.2, crown + ARCH_RING + 0.1, Math.max(s * out, s * (out + 0.09))],
      SANDSTONE,
    );
    // The abutment's face under the arch, and the bridge's end, at either
    // end.
    for (const [x, top] of [
      [s * span, spring],
      [s * half, base],
    ]) {
      quad(
        f,
        [
          [x, bottom, -out],
          [x, bottom, out],
          [x, top, out],
          [x, top, -out],
        ],
        BRICK_SHADE,
      );
    }
    // A pier at either end of this parapet, capped in stone.
    for (const end of [-1, 1]) {
      const [x0, x1] = [end * half - PIER, end * half + PIER];
      const [z0, z1] = [
        Math.min(s * road, s * (out + 0.1)),
        Math.max(s * road, s * (out + 0.1)),
      ];
      const top = base + PARAPET_HEIGHT + 0.32;
      block(f, [x0, bottom, z0], [x1, top, z1], BRICK_RED, BRICK);
      block(
        f,
        [x0 - 0.07, top, z0 - 0.07],
        [x1 + 0.07, top + 0.14, z1 + 0.07],
        SANDSTONE,
      );
    }
  }
  return placed(masonryGeometry(f), b);
}

/** One footbridge's parts, merged and placed in the world. */
export function bridgeGeometry(b: Bridge): THREE.BufferGeometry {
  const rand = mulberry32(b.seed ^ 0x51ed);
  const { length: L, width: W } = b;
  const parts: THREE.BufferGeometry[] = [];
  const top = b.y + DECK_TOP;
  const planks = Math.max(1, Math.round(L * PLANKS_PER_UNIT));
  const pitch = L / planks;
  const tint = new THREE.Color();
  for (let i = 0; i < planks; i++) {
    tint.copy(PLANK).offsetHSL(0, 0, (rand() - 0.5) * 0.06);
    parts.push(
      timber(
        pitch - 0.03,
        PLANK_THICKNESS,
        W,
        -L / 2 + (i + 0.5) * pitch,
        top - PLANK_THICKNESS / 2,
        0,
        tint,
      ),
    );
  }
  const edge = Math.max(0.1, W / 2 - 0.06);
  for (const side of [-1, 1]) {
    // A stringer under the deck, a rail along the side, posts holding it.
    parts.push(
      timber(
        L,
        0.12,
        0.14,
        0,
        top - PLANK_THICKNESS - 0.06,
        side * edge,
        TIMBER,
      ),
      timber(L + 0.1, 0.09, 0.09, 0, top + RAIL_HEIGHT, side * edge, TIMBER),
    );
    const posts = Math.max(2, Math.round(L / POST_SPACING) + 1);
    for (let i = 0; i < posts; i++) {
      const x = -L / 2 + 0.08 + (i / (posts - 1)) * (L - 0.16);
      parts.push(
        timber(
          0.1,
          RAIL_HEIGHT,
          0.1,
          x,
          top + RAIL_HEIGHT / 2,
          side * edge,
          TIMBER,
        ),
      );
    }
    // Piles down into the water.
    const piles = Math.max(2, Math.round(L / PILE_SPACING) + 1);
    for (let i = 0; i < piles; i++) {
      const x = -L / 2 + 0.2 + (i / (piles - 1)) * (L - 0.4);
      parts.push(
        timber(0.2, 1.4, 0.2, x, top - 0.75, side * (edge - 0.02), PILE),
      );
    }
  }
  const g = mergeGeometries(parts) as THREE.BufferGeometry;
  for (const p of parts) p.dispose();
  return placed(g, b);
}

const material = inSeason(
  new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
);
/** The brick bridges': their walls drawn as brick and their roadway as
 * cobbles, and seen from either side (under the arch, its barrel from
 * below). */
const brickMaterial = inSeason(
  patterned(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      flatShading: true,
      side: THREE.DoubleSide,
    }),
  ),
);

/** What the brick bridges cast the sun's shadow with. What's drawn from
 * one side casts by the faces turned away from the sun; they, drawn from
 * both, cast by the lit ones too, and under a low sun a deck comes out
 * striped with its own shadow. So those are pushed back from it, the more
 * the more they slant away. */
const brickShadow = new THREE.MeshDepthMaterial({
  polygonOffset: true,
  polygonOffsetFactor: 4,
  polygonOffsetUnits: 4,
});

/** The brick bridges' parapets as walls: a box along each side of the
 * roadway, piers and all, from under the bed to over the crown — so
 * nobody steps off the bridge onto the ice, or onto it from there. (The
 * water's own colliders stop at the roadway's edge, and go when it
 * freezes; a footbridge's rails are open.) Set as `placed` sets the
 * bridge. */
export function BridgeColliders({ map }: { map: TownMap }) {
  const walls = useMemo(
    () =>
      bridgesOf(map)
        .filter((b) => b.kind === "brick")
        .flatMap((b) => {
          const yaw = b.turn + (b.along === "z" ? -Math.PI / 2 : 0);
          const out = b.width / 2 + BRIDGE_CLEARANCE + BRIDGE_PARAPET / 2;
          return [-1, 1].map((s) => ({
            x: b.pivot[0] + s * out * Math.sin(yaw),
            z: b.pivot[1] + s * out * Math.cos(yaw),
            y: b.y + 1,
            half: b.length / 2 + PIER,
            yaw,
          }));
        }),
    [map],
  );
  return (
    <>
      {walls.map((w) => (
        <CuboidCollider
          key={`parapet${w.x},${w.z}`}
          args={[w.half, 2, BRIDGE_PARAPET / 2]}
          position={[w.x, w.y, w.z]}
          rotation={[0, w.yaw, 0]}
        />
      ))}
    </>
  );
}

/** Every bridge on the map: the footbridges as one merged mesh, the brick
 * ones as another. */
export function Bridges({ map }: { map: TownMap }) {
  const built = useMemo(() => {
    const merged = (kind: Bridge["kind"]) => {
      const bridges = bridgesOf(map).filter((b) => b.kind === kind);
      if (bridges.length === 0) return null;
      return mergeGeometries(
        bridges.map(kind === "brick" ? brickBridgeGeometry : bridgeGeometry),
      ) as THREE.BufferGeometry;
    };
    return { wood: merged("wood"), brick: merged("brick") };
  }, [map]);
  useLayoutEffect(
    () => () => {
      built.wood?.dispose();
      built.brick?.dispose();
    },
    [built],
  );
  return (
    <>
      {built.wood && (
        <mesh
          geometry={built.wood}
          material={material}
          castShadow
          receiveShadow
        />
      )}
      {built.brick && (
        <mesh
          geometry={built.brick}
          material={brickMaterial}
          customDepthMaterial={brickShadow}
          castShadow
          receiveShadow
        />
      )}
    </>
  );
}
