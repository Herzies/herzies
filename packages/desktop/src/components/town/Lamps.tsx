import { type FieldLamp, LAMP_REACH } from "@herzies/shared/gl";
import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ambient, seasonNow } from "./ambient";
import {
  GLASS_OUT,
  LANTERN_Y,
  lampFlicker,
  lanternMaterial,
  windowLightsOf,
  windowLit,
  windowPhase,
} from "./Buildings";
import { treesUp } from "./ChristmasTree";
import { crystalGlow, crystalsOf } from "./Crystal";
import { LIT } from "./crystalModel";
import { homeMode } from "./homeMode";
import {
  buildingsOf,
  christmasTreesOf,
  groundY,
  hash01,
  objectAt,
  objectJitter,
  type TownMap,
} from "./map";
import { type Part, PartMesh, type Placed } from "./parts";
import { POTION_STALL, potionStallLight } from "./potionStallPlan";
import { PRINCE_HOUSE, princeHouseLight } from "./princeHousePlan";
import {
  STATUE_LANTERN_INTENSITY,
  STATUE_LANTERN_REACH,
  statueLanterns,
  statueSpots,
} from "./statuePlan";
import {
  HALL_LANTERN_INTENSITY,
  hallLanterns,
  warehouseLantern,
} from "./townHallPlan";
import { townLamps } from "./townLamps";

// Old-school lamp posts — an iron pole, a lantern on top — and the light
// the town gives off at night: from the lamps, and from lit windows.

/** Iron parts, as one. */
function iron(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(
    parts.map((g) => {
      const out = g.index ? g.toNonIndexed() : g;
      out.deleteAttribute("uv");
      return out;
    }),
  ) as THREE.BufferGeometry;
}

/** A lantern's frame, standing on the ground: a floor, four corner posts
 * and a pyramid cap. Its glass's middle is LANTERN_GLASS up it. */
export function lanternFrame(): THREE.BufferGeometry {
  return iron([
    new THREE.BoxGeometry(0.4, 0.05, 0.4).translate(0, 0.025, 0),
    ...[
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ].map(([x, z]) =>
      new THREE.BoxGeometry(0.04, 0.5, 0.04).translate(
        x * 0.18,
        0.295,
        z * 0.18,
      ),
    ),
    new THREE.ConeGeometry(0.34, 0.28, 4)
      .rotateY(Math.PI / 4)
      .translate(0, 0.685, 0),
    new THREE.SphereGeometry(0.05, 6, 4).translate(0, 0.855, 0),
  ]);
}
export const LANTERN_GLASS = 0.295;

/** An iron lamp post: a flared foot, a slim pole with a collar, and a
 * lantern on top. */
export function lampPostGeometry(): THREE.BufferGeometry {
  return iron([
    new THREE.CylinderGeometry(0.12, 0.2, 0.32, 8).translate(0, 0.16, 0),
    new THREE.CylinderGeometry(0.055, 0.07, 2.7, 6).translate(0, 1.6, 0),
    new THREE.CylinderGeometry(0.1, 0.1, 0.1, 8).translate(0, 0.9, 0),
    new THREE.CylinderGeometry(0.09, 0.06, 0.1, 8).translate(0, 2.95, 0),
    lanternFrame().translate(0, LANTERN_Y - LANTERN_GLASS, 0),
  ]);
}

/** What lamp posts and lanterns' frames are made of: dark iron. Not
 * see-through like the trees: a post is too slight to hide the player, and
 * dithered it only speckles them. */
export const ironMaterial = new THREE.MeshLambertMaterial({
  color: "#2b2d33",
  flatShading: true,
});

/** The lantern's glass, lit like the windows (see DayLight). */
export const lanternGlassGeometry = new THREE.BoxGeometry(0.32, 0.46, 0.32);

const LANTERN_FRAME: Part = {
  geometry: lanternFrame(),
  material: ironMaterial,
  y: 0,
};
const LANTERN_LIT: Part = {
  geometry: lanternGlassGeometry,
  material: lanternMaterial,
  y: LANTERN_GLASS,
};

/** Lanterns on their own, stood on whatever's there: a gate pier, a fence
 * post. */
export function Lanterns({ things }: { things: Placed[] }) {
  return (
    <>
      <PartMesh part={LANTERN_FRAME} things={things} cast />
      <PartMesh part={LANTERN_LIT} things={things} cast={false} />
    </>
  );
}

/** How lit the town's little lights are: 0 by day, 1 at night. Written by
 * DayLight, read by NightLights. */
export const nightLights = { level: 0 };

const LAMP_COLOR = new THREE.Color("#ffc47a");
/** How bright a lamp post, and a lit window, at full night. */
const LAMP_INTENSITY = 16;
/** How far a lamp post's light reaches (a window's: LAMP_REACH). */
const LAMP_POST_REACH = 10;
const WINDOW_INTENSITY = 7;
/** The lantern by the bands' warehouse: it has a whole yard to light. */
const WAREHOUSE_LANTERN_INTENSITY = 15;
/** A potion stall's lanterns, the two as one: a touch pinker than a lamp
 * post's. */
const POTION_STALL_INTENSITY = 3.5;
const POTION_STALL_COLOR = new THREE.Color("#ffb08c");
/** The star-shaped lantern by the Lil Prince's door. */
const PRINCE_LANTERN_INTENSITY = 4;
/** A window's light: a cone out of the glass, aimed down at the ground
 * this far out, this wide (half-angle) and this much of it a soft edge — so
 * it lands as a pool in front of the house, and the wall round the window
 * stays dark. */
const WINDOW_AIM = 2.6;
const WINDOW_CONE = 0.8;
const WINDOW_SOFT = 0.75;
/** How strongly each lights the herzies (see herzieMaterial); a window
 * from just in front of it, so it's herzies out front it lights. */
const LAMP_ON_HERZIES = 0.6;
const WINDOW_ON_HERZIES = 0.3;
const WINDOW_ON_HERZIES_OUT = 1.2;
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
 * stands there. */
const TREE_LIGHT_Y = 2.2;
const TREE_INTENSITY = 14;
const TREE_REACH = 12;
const TREE_ON_HERZIES = 0.5;
/** The Crystal's light on the square, from up in the middle of it: as
 * strong as it's full (see crystalGlow). For one of size 1: a smaller one
 * shines from lower, less far, and as brightly on what's under it. */
const CRYSTAL_LIGHT_Y = 3.4;
const CRYSTAL_INTENSITY = 90;
const CRYSTAL_LIGHT_REACH = 15;
const CRYSTAL_ON_HERZIES = 0.35;

type Point = [x: number, y: number, z: number];

type Glow = {
  /** Where the light is. */
  at: Point;
  /** A window's: where on the ground it's aimed (a lamp shines every way). */
  aim?: Point;
  /** Where it lights herzies from, if not from there. */
  herziesFrom?: Point;
  intensity: number;
  reach: number;
  onHerzies: number;
  /** A window's: when it lights up at dusk (see windowPhase). */
  phase?: number;
  /** A lamp post's: sets its flicker apart (see lampFlicker). */
  seed: number;
  /** Never casts a shadow: it shines from inside a thing (a Christmas tree,
   * the Crystal) that would shade everything round it, or from so low (a
   * statue's lantern) that every shadow would cross the square. */
  soft?: true;
  /** A Christmas tree's: lit only at Christmas. */
  festive?: true;
  /** The Crystal's: how strong it is right now, 0–1. */
  level?: () => number;
  /** Its colour, if not a lamp's. */
  color?: THREE.Color;
};

/** How lit a light is right now, 0–1 (and a touch over, flickering):
 * a window in its own turn through dusk, a lamp post flickering. */
function glowLevel(g: Glow, level: number, t: number): number {
  if (g.phase !== undefined) return windowLit(g.phase, level);
  if (g.festive) return level * treesUp(seasonNow.look);
  if (g.level) return level * g.level();
  return level * lampFlicker(t, g.seed);
}

/** How strong the shadow is of a light `d` off that casts, with the next one
 * along (which doesn't) `next` off: full, fading to nothing as that one
 * comes as near — so when the two swap, neither shadow is showing. */
export function shadowFade(d: number, next = Number.POSITIVE_INFINITY): number {
  return Math.min(1, Math.max(0, (next - d) / SHADOW_FADE));
}

/** glowsOf's, per map: they're asked for again whichever island you're
 * on. */
const found = new WeakMap<TownMap, readonly Glow[]>();

/** Every little light on the map: the lamp posts first (the lanterns on a
 * potion stall, by the Lil Prince's door, by a Town Hall's steps and round
 * the statues among them), then the Christmas trees, then the windows. */
export function glowsOf(map: TownMap): readonly Glow[] {
  let glows = found.get(map);
  if (!glows) {
    glows = findGlows(map);
    found.set(map, glows);
  }
  return glows;
}

function findGlows(map: TownMap): Glow[] {
  const lamps: Glow[] = [];
  for (let row = 0; row < map.size; row++) {
    for (let col = 0; col < map.size; col++) {
      const o = objectAt(map, col, row);
      if (o === POTION_STALL) {
        lamps.push({
          at: potionStallLight(map, col, row),
          intensity: POTION_STALL_INTENSITY,
          reach: LAMP_POST_REACH,
          onHerzies: LAMP_ON_HERZIES,
          seed: 0,
          color: POTION_STALL_COLOR,
        });
      }
      if (o === PRINCE_HOUSE) {
        lamps.push({
          at: princeHouseLight(map, col, row),
          intensity: PRINCE_LANTERN_INTENSITY,
          reach: LAMP_POST_REACH,
          onHerzies: LAMP_ON_HERZIES,
          seed: 0,
        });
      }
      if (o !== "L") continue;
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
  for (const b of buildingsOf(map)) {
    if (b.kind !== "hall") continue;
    for (const at of hallLanterns(b)) {
      lamps.push({
        at,
        intensity: HALL_LANTERN_INTENSITY,
        reach: LAMP_POST_REACH,
        onHerzies: LAMP_ON_HERZIES,
        // Its glass is one of the Hall's windows: lit when that is.
        phase: windowPhase(...at),
        seed: 0,
      });
    }
    // The one by its warehouse's doors, over the yard.
    lamps.push({
      at: warehouseLantern(b),
      intensity: WAREHOUSE_LANTERN_INTENSITY,
      reach: LAMP_POST_REACH,
      onHerzies: LAMP_ON_HERZIES,
      seed: 0,
    });
  }
  for (const tree of christmasTreesOf(map)) {
    lamps.push({
      at: [tree.x, tree.y + TREE_LIGHT_Y, tree.z],
      intensity: TREE_INTENSITY,
      reach: TREE_REACH,
      onHerzies: TREE_ON_HERZIES,
      seed: 0,
      soft: true,
      festive: true,
    });
  }
  for (const c of crystalsOf(map)) {
    lamps.push({
      at: [c.x, c.y + CRYSTAL_LIGHT_Y * c.size, c.z],
      intensity: CRYSTAL_INTENSITY * c.size ** 2,
      reach: CRYSTAL_LIGHT_REACH * c.size,
      onHerzies: CRYSTAL_ON_HERZIES,
      seed: 0,
      soft: true,
      level: crystalGlow,
      color: LIT,
    });
  }
  for (const spot of statueSpots(map)) {
    for (const { x, y, z, scale } of statueLanterns(spot)) {
      lamps.push({
        at: [x, y + LANTERN_GLASS * scale, z],
        intensity: STATUE_LANTERN_INTENSITY,
        reach: STATUE_LANTERN_REACH,
        onHerzies: LAMP_ON_HERZIES,
        // As the lantern glass works it out from where it stands.
        seed: hash01(x, z) * 100,
        soft: true,
      });
    }
  }
  const windows = windowLightsOf(map).map((w): Glow => {
    const [ox, oz] = w.out;
    // Just off the glass, so the wall behind it is out of the cone.
    const [x, y, z] = [w.at[0] + ox * 0.15, w.at[1], w.at[2] + oz * 0.15];
    const [ax, az] = [x + ox * WINDOW_AIM, z + oz * WINDOW_AIM];
    return {
      at: [x, y, z],
      aim: [ax, groundY(map, ax, az), az],
      herziesFrom: [
        x + ox * WINDOW_ON_HERZIES_OUT,
        y,
        z + oz * WINDOW_ON_HERZIES_OUT,
      ],
      intensity: WINDOW_INTENSITY,
      reach: LAMP_REACH,
      onHerzies: WINDOW_ON_HERZIES,
      phase: windowPhase(w.at[0] + ox * GLASS_OUT, y, w.at[2] + oz * GLASS_OUT),
      seed: 0,
    };
  });
  return [...lamps, ...windows];
}

/** Every little light in the sky: `map`'s own first, then the other
 * islands', where they are with `map` at the scene's origin. */
function glowsOver(map: TownMap, islands: readonly TownMap[]): Glow[] {
  const across = islands.flatMap((m) => {
    if (m === map) return [];
    const [dx, dy, dz] = m.origin.map((o, i) => o - map.origin[i]);
    const moved = ([x, y, z]: Point): Point => [x + dx, y + dy, z + dz];
    return glowsOf(m).map((g) => ({
      ...g,
      at: moved(g.at),
      aim: g.aim && moved(g.aim),
      herziesFrom: g.herziesFrom && moved(g.herziesFrom),
    }));
  });
  return [...glowsOf(map), ...across];
}

/** A light, as the field has it. */
const laidOut = (g: Glow): FieldLamp => ({
  at: g.at,
  reach: g.reach,
  color: g.color ?? LAMP_COLOR,
  cone: g.aim && { target: g.aim, angle: WINDOW_CONE, penumbra: WINDOW_SOFT },
  herziesFrom: g.herziesFrom ?? g.at,
});

/** How many lights cast shadows on `map`, at lamp posts (point lights) and
 * at windows (spot lights). As many on every island in the sky, if some of
 * them have nothing to stand at: how many there are is part of every lit
 * material's shader, so a different count recompiles them all — on a sky
 * ship, half way over, that was the scene stopping for a second or two. A
 * room (the cave, the Tower's hall) has only what it has use for: going in
 * is a fade. */
export function castersOn(map: TownMap): { lamps: number; windows: number } {
  if (!map.room) return { lamps: SHADOW_LIGHTS, windows: WINDOW_SHADOWS };
  const glows = glowsOf(map).filter((g) => !g.soft);
  const windows = glows.filter((g) => g.aim).length;
  return {
    lamps: Math.min(glows.length - windows, SHADOW_LIGHTS),
    windows: Math.min(windows, WINDOW_SHADOWS),
  };
}

/** A shadow-casting light with nothing to stand at (an island with fewer
 * lamp posts or windows than there are lights: see castersOn), or with
 * somewhere again. Idle, its shadow is drawn once, empty, and then left: a
 * caster with no shadow map at all breaks every lit material's draw in WebKit
 * (the island went black at night), and one drawn every frame would be
 * the scene again for nothing. */
function idleShadow(
  light: THREE.PointLight | THREE.SpotLight,
  idle: boolean,
): void {
  light.shadow.autoUpdate = !idle;
  if (idle && !light.shadow.map) light.shadow.needsUpdate = true;
}

/** A light that may cast: which of the glows it is, and how far off. */
type Near = { i: number; g: Glow; d: number };
const byDistance = (a: Near, b: Near) => a.d - b.d;

/** Stands the lights that cast at the nearest of these to (x, z), and notes
 * in `standing` which is at which glow. They only cast at night: turning
 * that on and off recompiles the materials, once at dusk and once at dawn. */
function standAtNearest(
  lights: readonly (THREE.PointLight | THREE.SpotLight | null)[],
  near: Near[],
  x: number,
  z: number,
  night: boolean,
  standing: Map<number, THREE.Light>,
): void {
  for (const n of near) n.d = Math.hypot(n.g.at[0] - x, n.g.at[2] - z);
  near.sort(byDistance);
  lights.forEach((light, k) => {
    if (!light) return;
    const n = near[k] as Near | undefined;
    light.castShadow = night;
    light.intensity = 0;
    idleShadow(light, !n);
    if (!n || !night) return;
    light.position.set(...n.g.at);
    light.color.copy(n.g.color ?? LAMP_COLOR);
    if (n.g.aim && "target" in light) {
      light.target.position.set(...n.g.aim);
      light.target.updateMatrixWorld();
    }
    light.shadow.intensity = shadowFade(n.d, near[lights.length]?.d);
    standing.set(n.i, light);
  });
}

/**
 * The town's little lights at night: warm light round every lamp post, and
 * out of every lit window onto the ground in front, so the glow spills onto
 * the ground, the walls, the trees and whoever's there. All of them are
 * alight, however far off you see them from, on every island in the sky:
 * they're in the Town's lamp field (townLamps), which lights each spot by
 * the ones that reach it.
 *
 * The very nearest cast shadows, and for that they have to be lights of
 * three's own: a few that move to the nearest as the player walks, each
 * lighting just as the field did there, which leaves that one to it.
 */
export function NightLights({
  map,
  islands,
  shadows = true,
}: {
  /** The island (or room) you're on: at the scene's origin. */
  map: TownMap;
  /** All there are to see, `map` among them. */
  islands: readonly TownMap[];
  /** The nearest to the player cast shadows. */
  shadows?: boolean;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const glows = useMemo(() => glowsOver(map, islands), [map, islands]);
  const casters = useMemo(
    () => (shadows ? castersOn(map) : { lamps: 0, windows: 0 }),
    [map, shadows],
  );
  const lights = useRef({
    lamps: [] as (THREE.PointLight | null)[],
    windows: [] as (THREE.SpotLight | null)[],
  });
  /** The island's own that may cast, re-sorted as the player walks. */
  const near = useMemo(() => {
    const may = glowsOf(map)
      .map((g, i): Near => ({ i, g, d: 0 }))
      .filter(({ g }) => !g.soft);
    return {
      lamps: may.filter(({ g }) => !g.aim),
      windows: may.filter(({ g }) => g.aim),
    };
  }, [map]);
  /** Which light of three's own is at which glow. */
  const standing = useRef(new Map<number, THREE.Light>());
  const shown = useRef({ level: -1, x: 0, z: 0 });

  useLayoutEffect(() => {
    townLamps.lay(glows.map(laidOut));
    // Lit on the next frame, whatever the hour.
    shown.current.level = -1;
  }, [glows]);
  useLayoutEffect(() => {
    const stop = townLamps.shineIn(scene);
    return () => {
      stop();
      townLamps.strength = 0;
    };
  }, [scene]);

  useFrame(() => {
    const level = nightLights.level < DARK_ENOUGH ? 0 : nightLights.level;
    const s = shown.current;
    // Dark, and dark already: nothing to do till dusk.
    if (level === 0 && s.level === 0) return;
    // The ones that cast go with the player: a little at a time, so their
    // shadows fade smoothly.
    const { x, z } = ambient.uPlayer.value;
    if (level !== s.level || Math.hypot(x - s.x, z - s.z) >= 0.05) {
      s.level = level;
      s.x = x;
      s.z = z;
      const { lamps, windows } = lights.current;
      const at = standing.current;
      at.clear();
      standAtNearest(lamps, near.lamps, x, z, level > 0, at);
      standAtNearest(windows, near.windows, x, z, level > 0, at);
    }
    // Settled at Home, none of it's seen.
    if (homeMode.full) return;
    // Every frame: the lamps flicker, and the windows come on in turn.
    const t = ambient.uTime.value;
    for (let i = 0; i < glows.length; i++) {
      const g = glows[i];
      const lit = glowLevel(g, level, t);
      const own = standing.current.get(i);
      if (own) own.intensity = g.intensity * lit;
      townLamps.light(i, own ? 0 : g.intensity * lit, g.onHerzies * lit);
    }
    townLamps.strength = level > 0 ? 1 : 0;
    townLamps.send(gl);
  });

  return (
    <>
      {Array.from({ length: casters.lamps }, (_, k) => (
        <pointLight
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed few
          key={`lamp${k}`}
          ref={(light) => {
            lights.current.lamps[k] = light;
          }}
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
      {Array.from({ length: casters.windows }, (_, k) => (
        <spotLight
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed few
          key={`window${k}`}
          ref={(light) => {
            lights.current.windows[k] = light;
          }}
          intensity={0}
          distance={LAMP_REACH}
          decay={2}
          angle={WINDOW_CONE}
          penumbra={WINDOW_SOFT}
          shadow-mapSize={[LAMP_SHADOW_MAP, LAMP_SHADOW_MAP]}
          shadow-bias={-0.002}
          shadow-normalBias={0.03}
          shadow-radius={LAMP_SHADOW_SOFTNESS}
          shadow-camera-near={0.1}
          shadow-camera-far={LAMP_REACH}
        />
      ))}
    </>
  );
}
