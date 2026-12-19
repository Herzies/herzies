import { VOID_NAME } from "@herzies/shared";
import { type RefObject, useLayoutEffect, useRef } from "react";
import * as THREE from "three";
import { useHerzieStage } from "../lib/overlayStage";
import {
  newVoidMood,
  newVoidUniforms,
  VOID,
  voidDiscGeometry,
  voidDiscMaterial,
  voidMood,
  voidMoteGeometry,
  voidMotesMaterial,
  voidSpinRate,
} from "./town/vfx/theVoid";

/** How much of the scene the box shows, top to bottom, in the hole's
 * radii: the dark, its disc, and room round it for what's drawn in. */
const FRAME_RADII = 6.6;

/** How far out, in radii, its motes are drawn in from: inside the box, so
 * none drift over the tabs and the list below it. */
const MOTE_REACH = 3;

/**
 * The Void as its window shows it: the same hole as in Town (its light is
 * the one function, vfx/theVoid.ts), wide awake, drawn on the herzie stage
 * so it has the chunky pixels every NPC's portrait has. It does whatever
 * the one in Town is doing (voidMood), so what's fed to it here shows out
 * there too. Its motes are drawn in from the edge of its box, not from as
 * far out as in Town. `box` is handed its element: where what's fed to it
 * flies to.
 */
export function VoidView({
  paused,
  box,
}: {
  paused: boolean;
  box?: RefObject<HTMLDivElement | null>;
}) {
  const own = useRef<HTMLDivElement | null>(null);
  const { stage: onStage } = useHerzieStage();
  const live = useRef(paused);
  live.current = paused;

  useLayoutEffect(() => {
    const element = own.current;
    if (!element) return;
    const uniforms = newVoidUniforms();
    uniforms.uWake.value = 1;
    const disc = voidDiscMaterial(uniforms);
    const motes = voidMotesMaterial(uniforms, MOTE_REACH);
    const hole = new THREE.Group();
    const discMesh = new THREE.Mesh(voidDiscGeometry, disc);
    discMesh.scale.setScalar(VOID.extent);
    const moteCloud = new THREE.Points(voidMoteGeometry, motes);
    moteCloud.frustumCulled = false;
    hole.add(discMesh, moteCloud);
    const scene = new THREE.Scene();
    scene.add(hole);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    cam.position.z = 5;

    const mood = newVoidMood();
    let t = 0;
    let spin = 0;
    const remove = onStage.add({
      element,
      scene,
      camera: cam,
      bleed: true,
      idle: () => live.current,
      update(dt, w, h) {
        if (live.current) return;
        t += dt;
        voidMood(performance.now(), mood);
        spin = (spin + dt * voidSpinRate(1, mood.work)) % (Math.PI * 2);
        hole.scale.setScalar(mood.size);
        uniforms.uTime.value = t;
        uniforms.uSpin.value = spin;
        uniforms.uWork.value = mood.work;
        uniforms.uFlash.value = mood.flash;
        uniforms.uTint.value.copy(mood.tint);
        cam.top = FRAME_RADII / 2;
        cam.bottom = -cam.top;
        cam.right = (cam.top * w) / h;
        cam.left = -cam.right;
        cam.updateProjectionMatrix();
      },
    });
    return () => {
      remove();
      disc.dispose();
      motes.dispose();
    };
  }, [onStage]);

  return (
    <div
      ref={(el) => {
        own.current = el;
        if (box) box.current = el;
      }}
      role="img"
      aria-label={VOID_NAME}
      className="relative z-[1] h-full w-full"
    />
  );
}
