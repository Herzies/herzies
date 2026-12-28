import { useFrame } from "@react-three/fiber";
import { CuboidCollider } from "@react-three/rapier";
import { useMemo, useRef } from "react";
import type * as THREE from "three";
import { ambient, gustAt } from "./ambient";
import { bodyMaterial } from "./Buildings";
import { useCastsShadows } from "./castsShadows";
import { homeMode } from "./homeMode";
import { insideOf } from "./lamplight";
import { buildingsOf, type TownMap } from "./map";
import {
  hallWarehouse,
  WAREHOUSE_COUNTER,
  WAREHOUSE_DEPTH,
  WAREHOUSE_DOOR,
  WAREHOUSE_WIDTH,
} from "./townHallPlan";
import {
  HOIST,
  WAREHOUSE_CRATE,
  WAREHOUSE_INSIDE,
  WAREHOUSE_OUTSIDE,
  YARD_THINGS,
} from "./warehouseGeometry";

// The bands' warehouse, where a band keeps its things: a timber wing on the
// Town Hall's right-hand end, wherever there's a Town Hall (townHallPlan.ts
// says where; warehouseGeometry.ts is what it's built of). You walk in
// through its open doors as far as the counter, and open it from there or
// from the yard. A place, not a herzie: no visitor is ever drawn at it.
//
// Three draw calls: the outside, which takes the snow; the inside, which
// takes the lamplight instead; and the crate on its hoist, swinging a
// little in the wind.

/** The warehouse: the middle of its doorway, the ground there, and which way
 * it faces (forward is (sin, cos)). */
export type Warehouse = { x: number; y: number; z: number; yaw: number };

/** The map's band warehouse: its Town Hall's, if it has one. */
export function bandWarehouseOf(map: TownMap): Warehouse | null {
  const hall = buildingsOf(map).find((b) => b.kind === "hall");
  return hall ? hallWarehouse(hall) : null;
}

const insideMaterial = insideOf();

/** How far the crate swings on its rope, in radians, in a full gust, and how
 * quickly (its two ways out of step, so it goes round a little). */
const SWING = 0.055;
const SWING_SPEED = 1.7;
/** Further from it than this, it hangs still. */
const SWING_NEAR = 40;

/** The map's band warehouse, if it has one. */
export function BandWarehouse({ map }: { map: TownMap }) {
  const here = useCastsShadows();
  const at = useMemo(() => bandWarehouseOf(map), [map]);
  const crate = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const mesh = crate.current;
    if (!mesh || !at || !here || homeMode.full) return;
    const { x, z } = ambient.uPlayer.value;
    if (Math.hypot(x - at.x, z - at.z) > SWING_NEAR) return;
    const t = ambient.uTime.value;
    const swing = SWING * (0.35 + 0.65 * gustAt(at.x, at.z, t));
    mesh.rotation.x = swing * Math.sin(t * SWING_SPEED);
    mesh.rotation.z = swing * 0.6 * Math.sin(t * SWING_SPEED * 0.83 + 1);
  });
  if (!at) return null;
  return (
    <group position={[at.x, at.y, at.z]} rotation={[0, at.yaw, 0]}>
      <mesh
        geometry={WAREHOUSE_OUTSIDE}
        material={bodyMaterial}
        castShadow={here}
        receiveShadow
      />
      <mesh
        geometry={WAREHOUSE_INSIDE}
        material={insideMaterial}
        receiveShadow
      />
      <mesh
        ref={crate}
        position={[0, HOIST.y, HOIST.z]}
        geometry={WAREHOUSE_CRATE}
        material={bodyMaterial}
        castShadow={here}
        receiveShadow
      />
    </group>
  );
}

/** How high its walls are solid: higher than anyone jumps. */
const SOLID = 4.6;
/** The firewood along its outer wall. */
const WOODPILE = 0.55;

/** What's solid of it, in its own frame: everything behind the counter;
 * either side of the way in, from the doorway to the counter; the firewood;
 * and what stands in the yard. */
export const SOLIDS = [
  {
    x: 0,
    z: -(WAREHOUSE_COUNTER + WAREHOUSE_DEPTH) / 2,
    halfWidth: WAREHOUSE_WIDTH / 2,
    halfDepth: (WAREHOUSE_DEPTH - WAREHOUSE_COUNTER) / 2,
    yaw: 0,
  },
  ...[-1, 1].map((side) => ({
    x: (side * (WAREHOUSE_WIDTH / 2 + WAREHOUSE_DOOR)) / 2,
    z: -WAREHOUSE_COUNTER / 2,
    halfWidth: (WAREHOUSE_WIDTH / 2 - WAREHOUSE_DOOR) / 2,
    halfDepth: WAREHOUSE_COUNTER / 2 + 0.05,
    yaw: 0,
  })),
  {
    x: (WAREHOUSE_WIDTH + WOODPILE) / 2,
    z: -WAREHOUSE_DEPTH * 0.75,
    halfWidth: WOODPILE / 2,
    halfDepth: WAREHOUSE_DEPTH / 4,
    yaw: 0,
  },
  ...YARD_THINGS,
];

/** The walls, the counter and what's in the yard, solid. The doorway isn't:
 * you walk in as far as the counter. */
export function BandWarehouseColliders({ map }: { map: TownMap }) {
  const at = useMemo(() => bandWarehouseOf(map), [map]);
  if (!at) return null;
  const [c, s] = [Math.cos(at.yaw), Math.sin(at.yaw)];
  return SOLIDS.map((k) => (
    <CuboidCollider
      key={`${k.x},${k.z}`}
      args={[k.halfWidth, SOLID / 2, k.halfDepth]}
      position={[
        at.x + k.x * c + k.z * s,
        at.y + SOLID / 2,
        at.z - k.x * s + k.z * c,
      ]}
      rotation={[0, at.yaw + k.yaw, 0]}
    />
  ));
}
