import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { keepAtHome } from "./HomeLayer";
import { HATCH, hatchRift, stepHatch, useHatch } from "./hatch";
import { useTownRuntime } from "./runtime";
import { RiftView } from "./vfx/Rifts";

const feet = new THREE.Vector3();
const away = new THREE.Vector3();
// On Home's layer: it's at Home a herzie hatches.
const onHome = (group: THREE.Group | null) => {
  if (group) keepAtHome(group);
};

/**
 * The hole a herzie hatches out of (see town/hatch): over where the
 * player's herzie stands, a little behind it. `seed` is the herzie the
 * scene's drawing: the hole works until that's the one hatched.
 */
export function HatchHole({ seed }: { seed: string }) {
  const rt = useTownRuntime();
  // Drawn again as the hatching comes and goes.
  useHatch();
  const rift = hatchRift();

  useFrame(({ camera }) => {
    const r = hatchRift();
    const body = rt.playerBody;
    if (!r || !body) return;
    body.getWorldPosition(feet);
    away.subVectors(feet, camera.position).setY(0);
    if (away.lengthSq() < 1e-6) away.set(0, 0, -1);
    r.at
      .copy(feet)
      .addScaledVector(away.normalize(), HATCH.back)
      .setY(feet.y + HATCH.height);
    stepHatch(performance.now(), seed);
  });

  return rift ? <RiftView key={rift.key} rift={rift} onGroup={onHome} /> : null;
}
