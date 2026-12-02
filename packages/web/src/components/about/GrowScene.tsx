"use client";

import { DEFAULT_Y_ANGLE, SH } from "@herzies/shared";
import { HerzieModel } from "@herzies/shared/gl";
import { useLayoutEffect, useRef } from "react";
import * as THREE from "three";
import {
  aboutIsland,
  frameIslandCamera,
  herzieBody,
  ISLAND_COLS,
  ISLAND_GROUND,
  ISLANDS,
  islandBox,
  islandSun,
} from "./island";
import { useSceneStage } from "./sceneStage";

/** The stages it grows through, before starting over. */
const STAGES = [1, 2, 3];
/** How long each stage is shown, at least (ms): it grows on the landing
 * after. */
const STAGE_MS = 1800;
/** Turned a little toward the viewer, as HerzieView turns its herzies. */
const HEADING = -DEFAULT_Y_ANGLE;

/**
 * A herzie dancing on its island, growing a stage at a time from 1 to 3,
 * then starting over. Each stage is built up front and the next takes over
 * where the last left off, mid-dance, as it lands from a hop: the island
 * and the camera stay put (framed like the other islands, see island.ts),
 * only the herzie grows. Holds still off screen.
 */
export function GrowScene({
  seed,
  size,
  active,
}: {
  seed: string;
  size: number;
  active: boolean;
}) {
  const [stage, box] = useSceneStage();
  const { width, height } = islandBox(size);
  const live = useRef({ active, groundInset: height * ISLAND_GROUND });
  live.current.active = active;
  live.current.groundInset = height * ISLAND_GROUND;

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const scene = new THREE.Scene();
    scene.add(aboutIsland(ISLANDS.grow), islandSun());
    const body = herzieBody(seed);
    const models = STAGES.map((s) => {
      const model = new HerzieModel(
        { seed, stage: s, body },
        { layoutCols: ISLAND_COLS, layoutRows: SH, anchorScenery: 0 },
      );
      model.heading = HEADING;
      model.dancing = true;
      model.root.visible = false;
      scene.add(model.root);
      return model;
    });
    let index = 0;
    models[index].root.visible = true;
    /** How long the current stage has been shown (ms). */
    let shown = 0;
    let lastBeat = 0;

    const cam = new THREE.PerspectiveCamera(50, 1, 0.05, 100);
    const remove = stage.add({
      element,
      scene,
      camera: cam,
      idle: () => !live.current.active,
      update(dt, w, h) {
        // Framed even while it holds still: the stage can draw it just off
        // screen (scrolling with the page, it draws a margin).
        frameIslandCamera(cam, w, h, live.current.groundInset);
        if (!live.current.active) return;
        let herzie = models[index];
        herzie.update(dt, 0);
        shown += dt * 1000;
        // A new beat: it has just landed. Time to grow, it grows now.
        if (shown >= STAGE_MS && herzie.danceBeat < lastBeat) {
          index = (index + 1) % models.length;
          const next = models[index];
          next.carryOver(herzie);
          herzie.root.visible = false;
          next.root.visible = true;
          next.update(0, 0);
          herzie = next;
          shown = 0;
        }
        lastBeat = herzie.danceBeat;
      },
    });
    return () => {
      remove();
      for (const model of models) model.dispose();
    };
  }, [seed, stage, box]);

  return (
    <div
      ref={box}
      role="img"
      aria-label="A herzie dancing, growing from stage 1 to stage 3"
      style={{ width, height, flexShrink: 0, position: "relative", zIndex: 1 }}
    />
  );
}
