import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { type Group, MathUtils, type Mesh } from "three";
import { ambient } from "./ambient";
import { sfxVoidHum, type VoidHum } from "./sfx";
import {
  newVoidUniforms,
  VOID,
  voidDiscGeometry,
  voidDiscMaterial,
  voidInScene,
  voidMood,
  voidMoteGeometry,
  voidMotesMaterial,
  voidSpinRate,
  voidWake,
} from "./vfx/theVoid";

/** How high the top of its light is over the ground: where its name goes. */
export const VOID_TOP = VOID.height + VOID.radius * 2.4;

/** How often (seconds) it tries for its hum again, sounds having been off. */
const HUM_RETRY = 2;

/**
 * The Void, where it hangs in Town (Visitor draws it in the herzie's
 * place): bobbing a little, waking as you come near, its motes drawn in
 * from round it. Each frame it says where it is and how awake (voidInScene)
 * for the distortion pass, which bends the scene round it and draws its
 * light; where there's no such pass (the website's Town) it draws itself,
 * as a disc that faces you with nothing bent.
 */
export function TheVoid({
  at,
  ground,
}: {
  at: { x: number; z: number };
  ground: number;
}) {
  const group = useRef<Group>(null);
  const disc = useRef<Mesh>(null);
  const uniforms = useMemo(newVoidUniforms, []);
  const material = useMemo(() => voidDiscMaterial(uniforms), [uniforms]);
  const motes = useMemo(() => voidMotesMaterial(uniforms), [uniforms]);
  const hum = useRef<{ sound: VoidHum | null; retryIn: number }>({
    sound: null,
    retryIn: 0,
  });

  useLayoutEffect(
    () => () => {
      material.dispose();
      motes.dispose();
    },
    [material, motes],
  );
  useEffect(() => {
    const h = hum.current;
    return () => {
      voidInScene.on = false;
      h.sound?.stop();
      h.sound = null;
    };
  }, []);

  useFrame(({ camera }, dt) => {
    const g = group.current;
    if (!g) return;
    const t = ambient.uTime.value;
    const v = voidInScene;
    // The player, as the world's shaders have them: far off while aboard a
    // ship, or on the website (nobody walks there).
    const you = ambient.uPlayer.value;
    v.wake = MathUtils.damp(
      v.wake,
      voidWake(Math.hypot(you.x - at.x, you.z - at.z)),
      VOID.wakeRate,
      dt,
    );
    const mood = voidMood(performance.now(), v.mood);
    v.spin = (v.spin + dt * voidSpinRate(v.wake, mood.work)) % (Math.PI * 2);
    v.time = t;
    v.center.set(
      at.x,
      ground + VOID.height + Math.sin(t * VOID.bobRate) * VOID.bob,
      at.z,
    );
    v.on = true;

    g.position.copy(v.center);
    // Always facing you.
    g.quaternion.copy(camera.quaternion);
    g.scale.setScalar(VOID.radius * mood.size);
    if (disc.current) disc.current.visible = !v.drawn;
    uniforms.uTime.value = t;
    uniforms.uSpin.value = v.spin;
    uniforms.uWake.value = v.wake;
    uniforms.uWork.value = mood.work;
    uniforms.uFlash.value = mood.flash;
    uniforms.uTint.value.copy(mood.tint);

    // Its hum, once you're near enough to hear it (and sounds are on).
    const h = hum.current;
    if (!h.sound && v.wake > 0.05) {
      h.retryIn -= dt;
      if (h.retryIn <= 0) {
        h.retryIn = HUM_RETRY;
        h.sound = sfxVoidHum();
      }
    }
    h.sound?.level(v.wake * (1 - 0.6 * mood.work));
  });

  return (
    <group ref={group}>
      <mesh
        ref={disc}
        geometry={voidDiscGeometry}
        material={material}
        scale={VOID.extent}
        renderOrder={2}
        visible={false}
      />
      <points
        geometry={voidMoteGeometry}
        material={motes}
        frustumCulled={false}
        renderOrder={3}
      />
    </group>
  );
}
