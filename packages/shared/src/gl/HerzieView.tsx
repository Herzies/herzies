"use client";

import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import type { CloakConfig } from "../cloak-physics.js";
import type { CreatureParams } from "../creature-params.js";
import {
  DEFAULT_CAMERA_DISTANCE,
  DEFAULT_CAMERA_TILT_DEG,
  DEFAULT_Y_ANGLE,
  equippedCacheKey,
  SH,
  SW,
} from "../creature-renderer.js";
import { type DangleConfig, DEFAULT_DANGLE_CONFIG } from "../dangle-physics.js";
import type { Equipped } from "../items.js";
import { DEFAULT_THREAD_CONFIG, type ThreadConfig } from "../thread-physics.js";
import { type HeardBeat, HerzieModel, MODEL_SCALE } from "./HerzieModel.js";
import { studioLighting } from "./herzieMaterial.js";
import { type HerzieStage, herzieStage } from "./stage.js";

const DRAG_SENSITIVITY = Math.PI / 200; // ~180° per 200px
/** Momentum lost per 60fps frame after a flick. */
const FRICTION = 0.92;
const MIN_VELOCITY = 0.0005;
/** How quickly the camera eases toward a new `zoom`/`offsetY`: the fraction
 * of the way covered per 60fps frame. */
const ZOOM_EASE = 0.18;
/** The old renderer's frame, at the herzie's centre, in world units. */
const FRAME_HEIGHT = 4.5;
const CAMERA_DISTANCE = DEFAULT_CAMERA_DISTANCE * MODEL_SCALE;

/** How a HerzieView frames its herzie (zoom 1): its box is this tall, in
 * world units at the herzie's centre, seen from this far away. The Town
 * frames Home the same way, so the herzie stands just as big there. */
export const VIEW_FRAME_HEIGHT = FRAME_HEIGHT;
export const VIEW_CAMERA_DISTANCE = CAMERA_DISTANCE;
/** The studio sun's shadow map, a side. A herzie is drawn ~100 px tall (the
 * stage draws at a quarter of the screen's resolution), and a page can hold
 * many: small is plenty. */
const SHADOW_MAP = 512;

/**
 * The studio light's shadow: a herzie's own parts shade each other (an arm
 * darkens the body behind it), as the Town's sun does. The colour is the
 * bands' own (see herzieMaterial), so this light only casts.
 */
function studioSun(model: HerzieModel): THREE.DirectionalLight {
  const { center, radius } = model.bounds;
  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  light.position
    .copy(studioLighting.uSun.value)
    .multiplyScalar(radius * 2)
    .add(center);
  light.target.position.copy(center);
  const cam = light.shadow.camera;
  cam.left = cam.bottom = -radius;
  cam.right = cam.top = radius;
  cam.near = radius;
  cam.far = radius * 3;
  light.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
  light.shadow.bias = -0.0005;
  light.shadow.normalBias = 0.02;
  light.shadow.radius = 2;
  return light;
}

export type HerzieViewProps = {
  /** The render seed: a herzie's friend code, or an NPC's own seed. */
  userId: string;
  stage?: number;
  /** Size of the box, as the old renderer's character cells: the box is
   * `cols` cells of `size * 0.6` px wide and SH rows of `size * 1.35` px
   * tall, with the herzie framed the same way. */
  size?: number;
  cols?: number;
  /** Music is playing: dance. */
  isPlaying?: boolean;
  /** `false` keeps it still (no dance). */
  animate?: boolean;
  equipped?: Equipped;
  /** Hand-set params instead of the seed's (the boss). */
  creatureParams?: CreatureParams;
  /** Its own body instead of the seed's, drawn like any herzie's, unlike
   * `creatureParams` (see HerzieLook's `body`). */
  body?: CreatureParams;
  /** Spin physics of dangling items (sandbox / tooling). */
  dangleConfig?: DangleConfig;
  /** How gear hung on threads (the discs) swings. */
  threadConfig?: ThreadConfig;
  /** How its cloak's cloth moves, instead of its cloak's own (sandbox). */
  cloakConfig?: CloakConfig;
  /** Drag to turn it, with momentum. Default: true. */
  draggable?: boolean;
  /** Turns on its own this fast (radians a second), while not paused or
   * dragged. Default: 0. */
  spin?: number;
  /** Freeze it (the host is hidden or unfocused). */
  paused?: boolean;
  wrapperStyle?: CSSProperties;
  wrapperClassName?: string;
  ariaLabel?: string;
  /** Turn, in radians, from the default three-quarter view. A new value
   * turns it there (unless it's being dragged). */
  defaultAngle?: number;
  /** Stand it on a floor: feet this many px above the box's bottom edge.
   * Omitted, it's centred. */
  groundInset?: number;
  /** Camera zoom about the herzie's centre (below 1: further back). Eases
   * to a new value. Default 1. */
  zoom?: number;
  /** Draws it this many px lower (negative: higher); eases with `zoom`. */
  offsetY?: number;
  /** How quickly the camera eases to a new `zoom`/`offsetY`: the fraction
   * of the way covered per 60fps frame. Default: ZOOM_EASE. */
  zoomEase?: number;
  /** Greyed out, 0 to 1 (a herzie waiting to hatch). */
  grey?: number;
  /** See-through, 1 (solid) to 0. */
  opacity?: number;
  /** Its class gear drawn into its hands, as when aiming in the Town;
   * otherwise it's slung on its back. Draws and puts away while it
   * animates (not paused). */
  armed?: boolean;
  /** The music's beat, read every frame: dancing, it lands on it. */
  musicBeat?: () => HeardBeat;
  /** The stage it's drawn on (default: the page's one). An overlay that
   * stacks above everything gives its herzies a stage of its own, inside
   * it, so its background can't cover them. */
  onStage?: HerzieStage;
  /** Things to stand it among (see islandScenery), added to its scene as
   * they are: one object per view, since an object has one parent. */
  scenery?: THREE.Object3D;
  /** The camera this many times further back than usual, the framing kept
   * (less perspective: things in front don't loom). Default 1. */
  distance?: number;
  /** How far the camera looks down, in degrees. Default: the usual slight
   * tilt (DEFAULT_CAMERA_TILT_DEG). */
  tilt?: number;
  /** Drawn past its box, out to its stage's bleed box (an NPC window's
   * edges; see HerzieStage.setBleed), framed just the same: its pipe's
   * smoke or a dance isn't cut off at the box. Default false. */
  bleed?: boolean;
  /** Drawn over herzies on lower layers of its stage where their boxes
   * overlap (see StageView.layer). Default 0. */
  layer?: number;
};

/**
 * A herzie on its own little stage: the real-3D model (as in the Town),
 * framed like the old character-cell renderer framed it, so it drops in
 * where that was. Drawn by the page's one shared WebGL canvas (see
 * herzieStage) into this element's box.
 */
export function HerzieView({
  userId,
  stage = 1,
  size = 5,
  cols = SW,
  isPlaying = false,
  animate,
  equipped,
  creatureParams,
  body,
  dangleConfig = DEFAULT_DANGLE_CONFIG,
  threadConfig = DEFAULT_THREAD_CONFIG,
  cloakConfig,
  draggable = true,
  spin: spinSpeed = 0,
  paused = false,
  wrapperStyle,
  wrapperClassName,
  ariaLabel,
  defaultAngle = 0,
  groundInset,
  zoom = 1,
  offsetY = 0,
  zoomEase = ZOOM_EASE,
  grey = 0,
  opacity = 1,
  armed = false,
  musicBeat,
  onStage = herzieStage,
  scenery,
  distance = 1,
  tilt = DEFAULT_CAMERA_TILT_DEG,
  bleed = false,
  layer = 0,
}: HerzieViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const width = Math.ceil(cols * size * 0.6);
  const height = Math.ceil(SH * size * 1.35);

  // A fresh but identical `equipped` (a state push) must not rebuild it.
  const equippedKey = equippedCacheKey(equipped);
  const paramsKey = creatureParams ? JSON.stringify(creatureParams) : "";
  const bodyKey = body ? JSON.stringify(body) : "";
  // Rebuilt when its gear changes; the same herzie carries on from the last
  // (see carryOver), so putting a hat on doesn't restart its animation.
  const last = useRef<{ model: HerzieModel; userId: string } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on content
  const model = useMemo(() => {
    const next = new HerzieModel(
      { seed: userId, stage, equipped, params: creatureParams, body },
      {
        layoutCols: cols,
        layoutRows: SH,
        anchorScenery: 0,
        // A rebuild (other gear on) keeps it in hand, not drawn again.
        armed,
      },
    );
    if (last.current?.userId === userId) next.carryOver(last.current.model);
    last.current = { model: next, userId };
    return next;
  }, [userId, stage, equippedKey, paramsKey, bodyKey, cols]);
  useEffect(() => () => model.dispose(), [model]);

  // Everything the frame loop reads, kept current without re-registering.
  const live = useRef({
    paused,
    dancing: false,
    zoom,
    offsetY,
    zoomEase,
    groundInset,
    dangles: false,
    dangleConfig,
    threadConfig,
    cloakConfig,
    grey,
    opacity,
    armed,
    musicBeat,
    spinSpeed,
    distance,
    tilt,
    bleed,
    layer,
  });
  live.current = {
    paused,
    dancing: animate !== false && isPlaying,
    zoom,
    offsetY,
    zoomEase,
    groundInset,
    dangles: draggable,
    dangleConfig,
    threadConfig,
    cloakConfig,
    grey,
    opacity,
    armed,
    musicBeat,
    spinSpeed,
    distance,
    tilt,
    bleed,
    layer,
  };

  /** The turn, in the old renderer's units (added to DEFAULT_Y_ANGLE). */
  const spin = useRef({
    angle: defaultAngle,
    velocity: 0,
    dragging: false,
    startX: 0,
    startAngle: 0,
    lastX: 0,
    lastT: 0,
  });
  const lastDefault = useRef(defaultAngle);
  useEffect(() => {
    if (defaultAngle === lastDefault.current) return;
    lastDefault.current = defaultAngle;
    if (!spin.current.dragging) spin.current.angle = defaultAngle;
  }, [defaultAngle]);

  // The camera as drawn, eased toward the props; starts there.
  const camera = useRef({ zoom, offsetY });

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const scene = new THREE.Scene();
    scene.add(model.root);
    const sun = studioSun(model);
    scene.add(sun, sun.target);
    if (scenery) scene.add(scenery);
    const cam = new THREE.PerspectiveCamera(50, 1, 0.05, 100);
    /** Scratch: the feet, projected to find where they land. */
    const feet = new THREE.Vector3();
    // What was last drawn, to tell when a paused herzie needs drawing again.
    const drawn = { angle: Number.NaN, grey: -1, opacity: -1 };

    const remove = onStage.add({
      element,
      scene,
      camera: cam,
      get bleed() {
        return live.current.bleed;
      },
      get layer() {
        return live.current.layer;
      },
      idle() {
        const l = live.current;
        const s = spin.current;
        const c = camera.current;
        return (
          l.paused &&
          !model.glittering &&
          !s.dragging &&
          s.velocity === 0 &&
          model.dangleSettled &&
          s.angle === drawn.angle &&
          l.grey === drawn.grey &&
          c.zoom === l.zoom &&
          c.offsetY === l.offsetY
        );
      },
      update(dt, w, h, alpha) {
        const l = live.current;
        const s = spin.current;
        // Faded with the page (a wrapper fading in), on top of its own.
        const opacity = l.opacity * alpha;
        if (l.grey !== drawn.grey || opacity !== drawn.opacity) {
          model.setTint(l.grey, opacity);
          drawn.grey = l.grey;
          drawn.opacity = opacity;
        }
        if (!s.dragging && s.velocity !== 0) {
          s.velocity *= FRICTION ** (dt * 60);
          if (Math.abs(s.velocity) < MIN_VELOCITY) s.velocity = 0;
          s.angle += s.velocity * dt * 60;
        }
        if (!l.paused && !s.dragging && s.velocity === 0)
          s.angle += l.spinSpeed * dt;

        // The old renderer turned the creature by +yAngle in its own space
        // (y down, front −z): seen in the world (y up), that's the other
        // way round.
        model.heading = -(DEFAULT_Y_ANGLE + s.angle);
        drawn.angle = s.angle;
        model.dancing = l.dancing;
        model.musicBeat = l.musicBeat?.() ?? null;
        model.armed = l.armed;
        // Anything dangling swings as it's spun, then settles — even with
        // the rest held still.
        model.dangles = l.dangles;
        model.dangleConfig = l.dangleConfig;
        model.threadConfig = l.threadConfig;
        model.cloakConfig = l.cloakConfig ?? null;
        if (!l.paused) model.update(dt, 0);
        else {
          model.swing(dt);
          model.update(0, 0);
        }

        const c = camera.current;
        const t = 1 - (1 - l.zoomEase) ** (dt * 60);
        c.zoom += (l.zoom - c.zoom) * t;
        c.offsetY += (l.offsetY - c.offsetY) * t;
        if (Math.abs(l.zoom - c.zoom) < 0.002) c.zoom = l.zoom;
        if (Math.abs(l.offsetY - c.offsetY) < 0.5) c.offsetY = l.offsetY;

        // Framed like the old renderer: a perspective camera a fixed
        // distance from the herzie's centre, tilted down a little, its view
        // FRAME_HEIGHT/zoom tall at the centre. Always the herzie's own
        // centre, whatever its height: aiming at a fixed point instead put
        // the camera above a small herzie's eyes, looking down on it.
        const frame = FRAME_HEIGHT / c.zoom;
        const dist = CAMERA_DISTANCE * l.distance;
        const tiltRad = THREE.MathUtils.degToRad(l.tilt);
        cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(frame / 2 / dist));
        cam.aspect = w / h;
        const targetY = model.centerHeight;
        cam.position.set(
          0,
          targetY + dist * Math.sin(tiltRad),
          dist * Math.cos(tiltRad),
        );
        cam.lookAt(0, targetY, 0);
        // Standing on a floor, the picture pans so the feet land
        // `groundInset` px above the bottom edge. `offsetY` pans it too:
        // panning, not moving the camera, keeps the angle the same.
        let pan = -c.offsetY;
        if (l.groundInset !== undefined) {
          cam.clearViewOffset();
          cam.updateProjectionMatrix();
          cam.updateMatrixWorld();
          const feetPx = ((1 - feet.set(0, 0, 0).project(cam).y) / 2) * h;
          pan += feetPx - (h - l.groundInset);
        }
        if (pan !== 0) cam.setViewOffset(w, h, 0, pan, w, h);
        else cam.clearViewOffset();
        cam.updateProjectionMatrix();
      },
    });
    return () => {
      remove();
      sun.dispose();
    };
  }, [model, onStage, scenery]);

  const [grabbing, setGrabbing] = useState(false);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!draggable || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const s = spin.current;
    s.dragging = true;
    s.velocity = 0;
    s.startX = s.lastX = e.clientX;
    s.startAngle = s.angle;
    s.lastT = performance.now();
    setGrabbing(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = spin.current;
    if (!s.dragging) return;
    const now = performance.now();
    const frames = Math.max(1, (now - s.lastT) / (1000 / 60));
    s.velocity = (-(e.clientX - s.lastX) * DRAG_SENSITIVITY) / frames;
    s.lastX = e.clientX;
    s.lastT = now;
    s.angle = s.startAngle - (e.clientX - s.startX) * DRAG_SENSITIVITY;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = spin.current;
    if (!s.dragging) return;
    s.dragging = false;
    setGrabbing(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    // Only a flick keeps it spinning; a drag that stopped, stops.
    if (performance.now() - s.lastT > 50) s.velocity = 0;
  };

  return (
    <div
      {...(draggable ? { "data-tauri-drag-region": "false" as const } : {})}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className={wrapperClassName}
      style={{
        display: "flex",
        justifyContent: "center",
        cursor: draggable ? (grabbing ? "grabbing" : "grab") : "default",
        userSelect: "none",
        touchAction: draggable ? "pan-y" : undefined,
        ...wrapperStyle,
      }}
    >
      <div
        ref={box}
        role="img"
        aria-label={ariaLabel ?? `A stage ${stage} herzie`}
        style={{
          position: "relative",
          zIndex: 1,
          width,
          height,
          flexShrink: 0,
        }}
      />
    </div>
  );
}
