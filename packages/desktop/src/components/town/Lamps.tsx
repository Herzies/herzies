import { LAMP_REACH, MAX_LAMPS } from "@herzies/shared/gl";
import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ambient, seasonNow } from "./ambient";
import {
  GLASS_OUT,
  lampFlicker,
  windowLightsOf,
  windowLit,
  windowPhase,
} from "./Buildings";
import { treesUp } from "./ChristmasTree";
import {
  christmasTreesOf,
  groundY,
  hash01,
  objectAt,
  objectJitter,
  type TownMap,
} from "./map";

// Old-school lamp posts — an iron pole, a lantern on top — and the light
// the town gives off at night: from the lamps, and from lit windows.

/** Where the lantern's light comes from, on a lamp post of scale 1. */
export const LANTERN_Y = 3.3;

/** An iron lamp post: a flared foot, a slim pole with a collar, and a
 * lantern frame — four corner posts under a pyramid cap. */
export function lampPostGeometry(): THREE.BufferGeometry {
  const parts = [
    new THREE.CylinderGeometry(0.12, 0.2, 0.32, 8).translate(0, 0.16, 0),
    new THREE.CylinderGeometry(0.055, 0.07, 2.7, 6).translate(0, 1.6, 0),
    new THREE.CylinderGeometry(0.1, 0.1, 0.1, 8).translate(0, 0.9, 0),
    new THREE.CylinderGeometry(0.09, 0.06, 0.1, 8).translate(0, 2.95, 0),
    // The lantern's floor, its corner posts and its cap.
    new THREE.BoxGeometry(0.4, 0.05, 0.4).translate(0, 3.03, 0),
    ...[
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ].map(([x, z]) =>
      new THREE.BoxGeometry(0.04, 0.5, 0.04).translate(x * 0.18, 3.3, z * 0.18),
    ),
    new THREE.ConeGeometry(0.34, 0.28, 4)
      .rotateY(Math.PI / 4)
      .translate(0, 3.69, 0),
    new THREE.SphereGeometry(0.05, 6, 4).translate(0, 3.86, 0),
  ].map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    out.deleteAttribute("uv");
    return out;
  });
  return mergeGeometries(parts) as THREE.BufferGeometry;
}

/** The lantern's glass, lit like the windows (see DayLight). */
export const lanternGlassGeometry = new THREE.BoxGeometry(0.32, 0.46, 0.32);

/** How lit the town's little lights are: 0 by day, 1 at night. Written by
 * DayLight, read by NightLights. */
export const nightLights = { level: 0 };

const LAMP_COLOR = new THREE.Color("#ffc47a");
/** How bright a lamp post, and a lit window, at full night. */
const LAMP_INTENSITY = 16;
/** How far a lamp post's light reaches (a window's: LAMP_REACH). */
const LAMP_POST_REACH = 10;
const WINDOW_INTENSITY = 7;
/** A window's light: a cone out of the glass, aimed down at the ground
 * this far out, this wide (half-angle) — so it lands as a pool in front
 * of the house, and the wall round the window stays dark. */
const WINDOW_AIM = 2.6;
const WINDOW_CONE = 0.8;
/** How strongly each lights the herzies (see herzieMaterial); a window
 * from just in front of it, so it's herzies out front it lights. */
const LAMP_ON_HERZIES = 0.6;
const WINDOW_ON_HERZIES = 0.3;
const WINDOW_ON_HERZIES_OUT = 1.2;
/** How many lamp posts (Christmas trees among them) are alight at once,
 * and how many windows: the ones nearest the player, the rest dark. Every
 * light is in every lit material's shader, and the first time a shader is
 * drawn the webview asks where each light's every setting is, a call at a
 * time: with a light at every lamp post and window, that was most of the
 * launch's first frame, seconds of it. */
const LIT_LAMPS = 8;
const LIT_WINDOWS = 4;
/** A plain light fades in over this last stretch before it's as near as
 * the nearest one left dark, and out again: they change places unlit. */
const LIGHT_FADE = 6;
/** How many lamp posts cast shadows: the ones nearest the player. Each is
 * the scene drawn six more times a frame (a cube of shadow), so only a
 * few, and only at night. */
const SHADOW_LIGHTS = 3;
/** And how many windows: a spot light's shadow is one view, not six, so
 * cheaper — enough for the windows you're walking past. */
const WINDOW_SHADOWS = 2;
/** Each casting light's shadow map, a side (a lamp post's, per cube face). */
const LAMP_SHADOW_MAP = 512;
/** How soft their edges are, in shadow-map texels (see shadows.ts). */
const LAMP_SHADOW_SOFTNESS = 3;
/** Shadows start this far from a light: past the lantern's own frame and
 * glass, which would otherwise shade everything round it. */
const SHADOW_NEAR = 0.45;
/** A casting light's shadow fades out over this last stretch before the
 * next light along takes its place, so the hand-over doesn't pop. */
const SHADOW_FADE = 2;
/** Below this, the lights (and their shadows) are off. */
const DARK_ENOUGH = 0.05;
/** A Christmas tree's glow on what's round it (see ChristmasTree.tsx): a
 * warm light low in the tree, lighting the snow, the presents and whoever
 * stands there — never casting, from inside the tree its own branches
 * would shade everything. */
const TREE_LIGHT_Y = 2.2;
const TREE_INTENSITY = 14;
const TREE_REACH = 12;
const TREE_ON_HERZIES = 0.5;

type Glow = {
  /** Where the light is. */
  at: [number, number, number];
  /** A window's: which way it looks out (a lamp shines every way). */
  out?: [number, number];
  /** How high the ground is where a window's cone lands. */
  floor?: number;
  intensity: number;
  reach: number;
  onHerzies: number;
  /** A window's: when it lights up at dusk (see windowPhase). */
  phase?: number;
  /** A lamp post's: sets its flicker apart (see lampFlicker). */
  seed: number;
  /** A Christmas tree's: lit only at Christmas, and never casting. */
  festive?: true;
};

/** How lit a light is right now, 0–1 (and a touch over, flickering):
 * a window in its own turn through dusk, a lamp post flickering. */
function glowLevel(g: Glow, level: number, t: number): number {
  if (g.phase !== undefined) return windowLit(g.phase, level);
  if (g.festive) return level * treesUp(seasonNow.look);
  return level * lampFlicker(t, g.seed);
}

/**
 * How strongly each of the `count` nearest lights shows (a caster's
 * shadow, a plain light's light), given every light's distance, nearest
 * first: fully, fading to nothing as the next one along (which doesn't
 * show) comes as near — so when the two swap, neither is showing.
 */
export function nearestFades(
  distances: number[],
  count: number,
  fade = SHADOW_FADE,
): number[] {
  const next = distances[count];
  return distances
    .slice(0, count)
    .map((d) =>
      next === undefined ? 1 : Math.min(1, Math.max(0, (next - d) / fade)),
    );
}

/** Every little light on the map: the lamp posts first, then the
 * Christmas trees, then the windows nearest the middle of town, up to
 * MAX_LAMPS. */
export function glowsOf(map: TownMap): Glow[] {
  const lamps: Glow[] = [];
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      if (objectAt(map, col, row) !== "L") continue;
      const { x, z, scale } = objectJitter(map, col, row);
      lamps.push({
        at: [x, groundY(map, x, z) + LANTERN_Y * scale, z],
        intensity: LAMP_INTENSITY,
        reach: LAMP_POST_REACH,
        onHerzies: LAMP_ON_HERZIES,
        // As the lantern glass works it out from where it stands.
        seed: hash01(x, z) * 100,
      });
    }
  }
  for (const tree of christmasTreesOf(map)) {
    lamps.push({
      at: [tree.x, tree.y + TREE_LIGHT_Y, tree.z],
      intensity: TREE_INTENSITY,
      reach: TREE_REACH,
      onHerzies: TREE_ON_HERZIES,
      seed: 0,
      festive: true,
    });
  }
  const windows = windowLightsOf(map)
    .sort((a, b) => Math.hypot(a.at[0], a.at[2]) - Math.hypot(b.at[0], b.at[2]))
    .map(
      (w): Glow => ({
        // Just off the glass, so the wall behind it is out of the cone.
        at: [w.at[0] + w.out[0] * 0.15, w.at[1], w.at[2] + w.out[1] * 0.15],
        out: w.out,
        floor: groundY(
          map,
          w.at[0] + w.out[0] * WINDOW_AIM,
          w.at[2] + w.out[1] * WINDOW_AIM,
        ),
        intensity: WINDOW_INTENSITY,
        reach: LAMP_REACH,
        onHerzies: WINDOW_ON_HERZIES,
        phase: windowPhase(
          w.at[0] + w.out[0] * GLASS_OUT,
          w.at[1],
          w.at[2] + w.out[1] * GLASS_OUT,
        ),
        seed: 0,
      }),
    );
  return [...lamps, ...windows].slice(0, MAX_LAMPS);
}

type GlowCounts = { lamps: number; windows: number };

function countGlows(glows: Glow[]): GlowCounts {
  const lamps = glows.filter((g) => !g.out).length;
  return { lamps, windows: glows.length - lamps };
}

/** How many lights of each kind NightLights keeps on `map` (with these
 * `glows`): lamp posts' (point lights) and windows' (spot lights), the
 * casting ones among them. An island in the sky keeps LIT_LAMPS and
 * LIT_WINDOWS whatever it has, the spares dark: how many lights there are
 * is part of every lit material's shader, so a different count recompiles
 * them all — on a sky ship, half way over, where the island drawn in full
 * changes, that was the scene stopping for a second or two. A room (the
 * cave, the Tower's hall) keeps its own, where they're fewer: going in is
 * a fade, and its few lights are cheaper. `every`: one for each lamp post
 * and window it has, however many (see NightLights' `everyLight`). */
export function lightPools(
  map: TownMap,
  glows: Glow[] = glowsOf(map),
  every = false,
): GlowCounts {
  const own = countGlows(glows);
  if (every) return own;
  if (!map.room && !map.ship) return { lamps: LIT_LAMPS, windows: LIT_WINDOWS };
  return {
    lamps: Math.min(own.lamps, LIT_LAMPS),
    windows: Math.min(own.windows, LIT_WINDOWS),
  };
}

/** Where a light lights herzies from: a lamp from its lantern, a window
 * from a little out in front of it. */
const herzieLightAt = (g: Glow): [number, number, number] =>
  g.out
    ? [
        g.at[0] + g.out[0] * WINDOW_ON_HERZIES_OUT,
        g.at[1],
        g.at[2] + g.out[1] * WINDOW_ON_HERZIES_OUT,
      ]
    : g.at;

/** Where a window's cone points: down at the ground in front. */
function aimOf(g: Glow): THREE.Object3D {
  const target = new THREE.Object3D();
  const [ox, oz] = g.out ?? [0, 0];
  target.position.set(
    g.at[0] + ox * WINDOW_AIM,
    g.floor ?? 0,
    g.at[2] + oz * WINDOW_AIM,
  );
  target.updateMatrixWorld();
  return target;
}

/** A shadow-casting light with nothing to stand at (an island with fewer
 * lamp posts or windows than the pool; see lightPools), or with somewhere
 * again. Idle, its shadow is drawn once, empty, and then left: a caster
 * with no shadow map at all breaks every lit material's draw in WebKit
 * (the island went black at night), and one drawn every frame would be
 * the scene again for nothing. */
function idleShadow(
  light: THREE.PointLight | THREE.SpotLight,
  idle: boolean,
): void {
  light.shadow.autoUpdate = !idle;
  if (idle && !light.shadow.map) light.shadow.needsUpdate = true;
}

/** Nearest first (made once: NightLights sorts with it most frames while
 * walking). */
const byDistance = (a: { d: number }, b: { d: number }) => a.d - b.d;

/**
 * The town's little lights at night: a warm point light at the lamp posts
 * nearest the player, and a cone of light out of the nearest lit windows
 * onto the ground in front — so the glow spills onto the ground, the walls
 * and trees nearby. (Herzies are lit by every lamp and window, near or
 * far, through `ambient.uLamps`, which their own shader reads.) Off by
 * day; as many lights at noon as at midnight, so nothing recompiles as
 * the day turns — and as many on every island in the sky (see
 * lightPools), so nothing recompiles when another is drawn in full.
 *
 * Only the nearest are alight: small pools of lights that move to them as
 * the player walks, each fading in as it comes among the nearest and out
 * as it leaves (LIGHT_FADE), so none pops. The very nearest cast shadows:
 * pools of shadow-casting lights, moved the same way. They only cast at
 * night — turning that on and off recompiles the materials, once at dusk
 * and once at dawn. A caster with nothing to stand at (an island with
 * fewer) still casts, for the count, an empty shadow (see idleShadow).
 *
 * `everyLight`: every lamp post and window alight instead, for a town
 * looked at whole with nobody walking it (the website's, where the camera
 * circles the statue and the player is nowhere): the nearest few there
 * would be one corner of the island, the rest of it dark.
 */
export function NightLights({
  map,
  everyLight = false,
}: {
  map: TownMap;
  everyLight?: boolean;
}) {
  const glows = useMemo(() => glowsOf(map), [map]);
  const aims = useMemo(
    () => glows.map((g) => (g.out ? aimOf(g) : null)),
    [glows],
  );
  const pool = useMemo(
    () => lightPools(map, glows, everyLight),
    [map, glows, everyLight],
  );
  // Of the pool: the lights that cast, and the plain ones.
  const lampCasters = Math.min(SHADOW_LIGHTS, pool.lamps);
  const windowCasters = Math.min(WINDOW_SHADOWS, pool.windows);
  const plainLamps = pool.lamps - lampCasters;
  const plainWindows = pool.windows - windowCasters;
  const lights = useRef({
    lamps: [] as (THREE.PointLight | null)[],
    windows: [] as (THREE.SpotLight | null)[],
    casters: [] as (THREE.PointLight | null)[],
    windowCasters: [] as (THREE.SpotLight | null)[],
  });
  // Where each window's light aims (moved with it).
  const windowAims = useMemo(
    () => ({
      plain: Array.from({ length: plainWindows }, () => new THREE.Object3D()),
      casting: Array.from(
        { length: windowCasters },
        () => new THREE.Object3D(),
      ),
    }),
    [plainWindows, windowCasters],
  );
  const shown = useRef({ level: -1, x: Number.NaN, z: Number.NaN });

  useLayoutEffect(() => {
    const lamps = ambient.uLamps.value;
    for (let i = 0; i < lamps.length; i++) {
      const g = glows[i];
      if (g) lamps[i].set(...herzieLightAt(g), 0);
      else lamps[i].set(0, 0, 0, 0);
    }
    shown.current.level = -1;
    return () => {
      for (const l of lamps) l.w = 0;
    };
  }, [glows]);

  /** Which glow each light stands at right now (a plain one with how far
   * it's faded in): kept between frames, so the flicker can be written
   * every frame without sorting. */
  const placed = useRef({
    lamps: [] as number[],
    windows: [] as number[],
    lampFades: [] as number[],
    windowFades: [] as number[],
    casters: [] as number[],
    windowCasters: [] as number[],
  });
  /** Scratch for the re-placing, kept so walking about allocates nothing:
   * every glow with its distance (`order` re-sorted from `byIndex` each
   * time, so ties go as ever), and the distances, nearest first, of the
   * lamps and windows that may cast and of those left to the plain
   * lights. */
  const near = useMemo(() => {
    const byIndex = glows.map((g, i) => ({ i, g, d: 0 }));
    return {
      byIndex,
      order: byIndex.slice(),
      lamps: [] as number[],
      windows: [] as number[],
      plainLamps: [] as number[],
      plainWindows: [] as number[],
    };
  }, [glows]);

  useFrame(() => {
    const level = nightLights.level < DARK_ENOUGH ? 0 : nightLights.level;
    const t = ambient.uTime.value;
    const { x, z } = ambient.uPlayer.value;
    const s = shown.current;
    const p = placed.current;
    const l = lights.current;
    const moved = level !== s.level || Math.hypot(x - s.x, z - s.z) >= 0.05;
    /** How bright the light at glow `i` is: dark with none to stand at. */
    const bright = (i: number) => {
      const g = glows[i];
      return g ? g.intensity * glowLevel(g, level, t) : 0;
    };
    // Every frame: the lamps flicker, and the windows come on in turn.
    if (level > 0 || s.level !== 0) {
      glows.forEach((g, i) => {
        ambient.uLamps.value[i].w = g.onHerzies * glowLevel(g, level, t);
      });
      l.lamps.forEach((light, k) => {
        if (light) light.intensity = bright(p.lamps[k]) * (p.lampFades[k] ?? 0);
      });
      l.windows.forEach((light, k) => {
        if (light)
          light.intensity = bright(p.windows[k]) * (p.windowFades[k] ?? 0);
      });
      l.casters.forEach((light, k) => {
        if (light) light.intensity = bright(p.casters[k]);
      });
      l.windowCasters.forEach((light, k) => {
        if (light) light.intensity = bright(p.windowCasters[k]);
      });
    }
    // Re-placed when the light changes or the player has moved a little
    // (little enough that the fades move smoothly).
    if (!moved) return;
    // Dark, and dark already: nothing to move till dusk (which re-places
    // everything).
    if (level === 0 && s.level === 0) {
      s.x = x;
      s.z = z;
      return;
    }
    s.level = level;
    s.x = x;
    s.z = z;

    // The lamp posts and windows nearest the player are the ones alight:
    // the very nearest casting shadows, the next few plain.
    const { byIndex, order } = near;
    for (let i = 0; i < byIndex.length; i++) {
      const n = byIndex[i];
      n.d = Math.hypot(n.g.at[0] - x, n.g.at[2] - z);
      order[i] = n;
    }
    order.sort(byDistance);
    p.lamps.length = p.windows.length = 0;
    p.casters.length = p.windowCasters.length = 0;
    near.lamps.length = near.windows.length = 0;
    near.plainLamps.length = near.plainWindows.length = 0;
    for (const n of order) {
      const isWindow = n.g.out !== undefined;
      // A Christmas tree never casts.
      if (!n.g.festive) {
        (isWindow ? near.windows : near.lamps).push(n.d);
        const cast = isWindow ? p.windowCasters : p.casters;
        if (cast.length < (isWindow ? windowCasters : lampCasters)) {
          cast.push(n.i);
          continue;
        }
      }
      // Nor does a plain light stand where it's dark anyway: at a tree
      // out of season, at a window before its turn at dusk.
      if (glowLevel(n.g, level, t) <= 0) continue;
      (isWindow ? near.plainWindows : near.plainLamps).push(n.d);
      const plain = isWindow ? p.windows : p.lamps;
      if (plain.length < (isWindow ? plainWindows : plainLamps)) {
        plain.push(n.i);
      }
    }
    const shadowFades = nearestFades(near.lamps, lampCasters);
    const windowShadowFades = nearestFades(near.windows, windowCasters);
    p.lampFades = nearestFades(near.plainLamps, plainLamps, LIGHT_FADE);
    p.windowFades = nearestFades(near.plainWindows, plainWindows, LIGHT_FADE);
    l.lamps.forEach((light, k) => {
      if (!light) return;
      const i = p.lamps[k];
      const g = glows[i];
      if (!g) {
        light.intensity = 0;
        return;
      }
      light.position.set(...g.at);
      light.distance = g.reach;
      light.intensity = bright(i) * p.lampFades[k];
    });
    l.windows.forEach((light, k) => {
      if (!light) return;
      const i = p.windows[k];
      const g = glows[i];
      if (!g) {
        light.intensity = 0;
        return;
      }
      light.position.set(...g.at);
      // Its own aim, made once (this runs most frames while walking).
      const aim = aims[i];
      if (aim) windowAims.plain[k].position.copy(aim.position);
      windowAims.plain[k].updateMatrixWorld();
      light.intensity = bright(i) * p.windowFades[k];
    });
    l.casters.forEach((light, k) => {
      if (!light) return;
      const i = p.casters[k];
      const g = glows[i];
      light.castShadow = level > 0;
      idleShadow(light, !g);
      if (!g || level === 0) {
        light.intensity = 0;
        return;
      }
      light.position.set(...g.at);
      light.intensity = bright(i);
      light.shadow.intensity = shadowFades[k];
    });
    l.windowCasters.forEach((light, k) => {
      if (!light) return;
      const i = p.windowCasters[k];
      const g = glows[i];
      light.castShadow = level > 0;
      idleShadow(light, !g);
      if (!g || level === 0) {
        light.intensity = 0;
        return;
      }
      light.position.set(...g.at);
      const aim = aims[i];
      if (aim) windowAims.casting[k].position.copy(aim.position);
      windowAims.casting[k].updateMatrixWorld();
      light.intensity = bright(i);
      light.shadow.intensity = windowShadowFades[k];
    });
  });

  return (
    <>
      {Array.from({ length: plainLamps }, (_, k) => (
        <pointLight
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed pool
          key={`lamp${k}`}
          ref={(light) => {
            lights.current.lamps[k] = light;
          }}
          color={LAMP_COLOR}
          intensity={0}
          decay={2}
        />
      ))}
      {windowAims.plain.map((aim, k) => (
        <group
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed pool
          key={`window${k}`}
        >
          <primitive object={aim} />
          <spotLight
            ref={(light) => {
              lights.current.windows[k] = light;
            }}
            target={aim}
            color={LAMP_COLOR}
            intensity={0}
            distance={LAMP_REACH}
            decay={2}
            angle={WINDOW_CONE}
            penumbra={0.75}
          />
        </group>
      ))}
      {Array.from({ length: lampCasters }, (_, k) => (
        <pointLight
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed pool
          key={`cast${k}`}
          ref={(light) => {
            lights.current.casters[k] = light;
          }}
          color={LAMP_COLOR}
          intensity={0}
          distance={LAMP_POST_REACH}
          decay={2}
          shadow-mapSize={[LAMP_SHADOW_MAP, LAMP_SHADOW_MAP]}
          shadow-bias={-0.002}
          shadow-normalBias={0.03}
          shadow-radius={LAMP_SHADOW_SOFTNESS}
          shadow-camera-near={SHADOW_NEAR}
          shadow-camera-far={LAMP_POST_REACH}
        />
      ))}
      {windowAims.casting.map((aim, k) => (
        <group
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed pool
          key={`wcast${k}`}
        >
          <primitive object={aim} />
          <spotLight
            ref={(light) => {
              lights.current.windowCasters[k] = light;
            }}
            target={aim}
            color={LAMP_COLOR}
            intensity={0}
            distance={LAMP_REACH}
            decay={2}
            angle={WINDOW_CONE}
            penumbra={0.75}
            shadow-mapSize={[LAMP_SHADOW_MAP, LAMP_SHADOW_MAP]}
            shadow-bias={-0.002}
            shadow-normalBias={0.03}
            shadow-radius={LAMP_SHADOW_SOFTNESS}
            shadow-camera-near={0.1}
            shadow-camera-far={LAMP_REACH}
          />
        </group>
      ))}
    </>
  );
}
