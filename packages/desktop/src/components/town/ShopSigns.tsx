import { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { bobokuFrontsOf, bodyMaterial } from "./Buildings";
import { useCastsShadows } from "./castsShadows";
import { swinging } from "./hangingSign";
import { insideOf } from "./lamplight";
import type { TownMap } from "./map";
import { shopSignBeam, shopSignBoards } from "./shopSignsGeometry";

// The signs along the front of Boboku's shop: a lute, a compact disc and a
// cymbal, for the three classes he sells instruments to (shopSignsPlan.ts
// says where they hang, shopSignsGeometry.ts is what they're built of). They
// go with him: on whichever shop he keeps, on whichever side its door is.
// Two draw calls: the beam, which takes the snow, and the boards.

const boardMaterial = swinging(insideOf());
/** What their shadows are drawn with, from the sun and from a lamp, so they
 * swing on the wall too. */
const sunShadow = swinging(new THREE.MeshDepthMaterial());
const lampShadow = swinging(new THREE.MeshDistanceMaterial());

export function ShopSigns({ map }: { map: TownMap }) {
  const casts = useCastsShadows();
  const signs = useMemo(
    () =>
      bobokuFrontsOf(map).flatMap((front) => {
        const beam = shopSignBeam(front);
        const boards = shopSignBoards(front);
        return beam && boards ? [{ front, beam, boards }] : [];
      }),
    [map],
  );
  useLayoutEffect(
    () => () => {
      for (const { beam, boards } of signs) {
        beam.dispose();
        boards.dispose();
      }
    },
    [signs],
  );
  return signs.map(({ front, beam, boards }) => (
    <group
      key={beam.uuid}
      position={[front.x, front.y, front.z]}
      rotation-y={front.yaw}
    >
      <mesh
        geometry={beam}
        material={bodyMaterial}
        castShadow={casts}
        receiveShadow
      />
      <mesh
        geometry={boards}
        material={boardMaterial}
        customDepthMaterial={sunShadow}
        customDistanceMaterial={lampShadow}
        castShadow={casts}
        receiveShadow
      />
    </group>
  ));
}
