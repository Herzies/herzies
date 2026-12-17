import type { Ground } from "@herzies/shared";
import { useLayoutEffect, useRef } from "react";
import * as THREE from "three";
import { useHerzieStage } from "../lib/overlayStage";
import { TOUCH_GRASS_FIGURES } from "./town/touchGrassModel";

/** How much of the scene the box shows, top to bottom, in world units, and
 * the height it's centred on: low, so it stands clear of its line. */
const FRAME_HEIGHT = 2.8;
const FRAME_CENTER = 0.3;
const CAMERA_DISTANCE = 14;
const TILT = THREE.MathUtils.degToRad(20);
/** Turns a second, idly, so it reads as a thing and not a picture. */
const SPIN = 0.25;

/**
 * Grass (or Snow) as its window shows it: the same clump of grass (heap of
 * snow) as in Town, drawn on the herzie stage so it has the chunky pixels
 * every NPC's portrait has. `talking` rustles it as its line types out.
 */
export function TouchGrassView({
  ground,
  paused,
  talking,
}: {
  ground: Ground;
  paused: boolean;
  talking: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { stage: onStage } = useHerzieStage();
  const live = useRef({ paused, talking });
  live.current = { paused, talking };

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const material = new THREE.MeshLambertMaterial({
      vertexColors: true,
      flatShading: true,
    });
    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(3, 6, 5);
    scene.add(sun);
    const body = new THREE.Mesh(TOUCH_GRASS_FIGURES[ground].geometry, material);
    scene.add(body);

    const cam = new THREE.PerspectiveCamera(10, 1, 0.1, 100);
    cam.fov = THREE.MathUtils.radToDeg(
      2 * Math.atan(FRAME_HEIGHT / 2 / CAMERA_DISTANCE),
    );
    cam.position.set(
      0,
      FRAME_CENTER + CAMERA_DISTANCE * Math.sin(TILT),
      CAMERA_DISTANCE * Math.cos(TILT),
    );
    cam.lookAt(0, FRAME_CENTER, 0);

    let t = 0;
    const remove = onStage.add({
      element,
      scene,
      camera: cam,
      idle: () => live.current.paused,
      update(dt, w, h) {
        if (live.current.paused) return;
        t += dt;
        body.rotation.y = t * SPIN;
        // Speaking, it rustles (grass) or quivers (snow).
        const rustle = live.current.talking ? Math.sin(t * 20) * 0.04 : 0;
        body.rotation.z = rustle;
        body.scale.set(1 - rustle * 0.5, 1 + rustle, 1 - rustle * 0.5);
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
      },
    });
    return () => {
      remove();
      material.dispose();
    };
  }, [onStage, ground]);

  return (
    <div
      ref={box}
      role="img"
      aria-label={ground === "snow" ? "A heap of snow" : "A clump of grass"}
      className="relative z-[1] h-full w-full"
    />
  );
}
