import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ambient, seeThrough } from "./ambient";
import { windowGlow } from "./Buildings";
import { type Hour, localHours } from "./DayCycle";
import { ROPE_SWAY_GLSL } from "./fairyLights";
import { buildingsOf, type TownMap } from "./map";
import {
  HALL_FLAG_HEIGHT,
  HALL_FLAG_LENGTH,
  type HallClock,
  hallClocks,
  hallFlag,
} from "./townHallPlan";

// The Town Hall's two moving parts (the rest of it is stone, merged into
// Buildings' one mesh): the clocks' hands, which tell the Town's time of
// day, and the flag on its tower, stirring in the same gusts as the
// bunting. Two draw calls for both, however many faces: the faces and
// hands as one mesh, turned on the GPU by two angles; the flag as another.

const DIAL = "#f6efd9";
const HAND = "#2a2630";
const BOSS = "#d9b04a";
const FLAG = "#b3261e";

/** Where the hands point, in radians past twelve: shared by every clock
 * face's material, set once a frame by TownHall. */
const clockHands = { uHour: { value: 0 }, uMinute: { value: 0 } };

/** Which hand a part of a clock is (as its `hand` attribute): neither, so
 * it stays put; the hour hand; the minute hand. */
const STILL = 0;
const HOUR_HAND = 1;
const MINUTE_HAND = 2;

/** One part of a clock face, built in the face's own frame (x to the
 * right, y up from its middle, z out of the wall), set on its wall and
 * tagged with what turns it and whether it glows at night. */
function clockPart(
  g: THREE.BufferGeometry,
  clock: HallClock,
  color: string,
  hand: number,
  lit: boolean,
): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute("uv");
  out.rotateY(clock.yaw).translate(clock.x, clock.y, clock.z);
  const n = out.attributes.position.count;
  const c = new THREE.Color(color);
  const axis = [Math.sin(clock.yaw), 0, Math.cos(clock.yaw)];
  const fill = (values: number[]) =>
    new THREE.Float32BufferAttribute(
      Array.from({ length: n }, () => values).flat(),
      values.length,
    );
  out.setAttribute("color", fill([c.r, c.g, c.b]));
  out.setAttribute("pivot", fill([clock.x, clock.y, clock.z]));
  out.setAttribute("axis", fill(axis));
  out.setAttribute("hand", fill([hand]));
  out.setAttribute("lit", fill([lit ? 1 : 0]));
  return out;
}

/** Every clock face as one geometry: the lit dial, a mark at each hour
 * (the quarters' bolder), the two hands at twelve, and a brass boss. All
 * flat, one in front of the other: nobody sees a clock face edge on. */
function clockGeometry(clocks: HallClock[]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const clock of clocks) {
    const r = clock.radius;
    const add = (
      g: THREE.BufferGeometry,
      color: string,
      hand = STILL,
      lit = false,
    ) => parts.push(clockPart(g, clock, color, hand, lit));
    add(
      new THREE.CircleGeometry(0.86 * r, 20).translate(0, 0, 0.115),
      DIAL,
      STILL,
      true,
    );
    for (let h = 0; h < 12; h++) {
      const quarter = h % 3 === 0;
      add(
        new THREE.PlaneGeometry(
          quarter ? 0.1 * r : 0.06 * r,
          (quarter ? 0.2 : 0.1) * r,
        )
          .translate(0, (quarter ? 0.67 : 0.72) * r, 0.135)
          .rotateZ((-h * Math.PI) / 6),
        HAND,
      );
    }
    add(
      new THREE.PlaneGeometry(0.15 * r, 0.52 * r).translate(0, 0.2 * r, 0.155),
      HAND,
      HOUR_HAND,
    );
    add(
      new THREE.PlaneGeometry(0.1 * r, 0.8 * r).translate(0, 0.32 * r, 0.175),
      HAND,
      MINUTE_HAND,
    );
    add(new THREE.CircleGeometry(0.09 * r, 8).translate(0, 0, 0.195), BOSS);
  }
  return mergeGeometries(parts) as THREE.BufferGeometry;
}

/** Turns a clock's hands on the GPU (each vertex round its face's middle,
 * by its hand's angle), and lights the dial from behind at night like the
 * Town's windows, the hands dark against it. */
function turning<M extends THREE.Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, clockHands, {
      uWindows: windowGlow.uWindows,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec3 pivot;
attribute vec3 axis;
attribute float hand;
attribute float lit;
uniform float uHour;
uniform float uMinute;
varying float vLit;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
vLit = lit;
if ( hand > 0.5 ) {
  // Clockwise, seen from in front of the face.
  float turn = -( hand > 1.5 ? uMinute : uHour );
  vec3 arm = transformed - pivot;
  transformed = pivot + arm * cos( turn ) + cross( axis, arm ) * sin( turn ) + axis * dot( axis, arm ) * ( 1.0 - cos( turn ) );
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
uniform float uWindows;
varying float vLit;`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.9, 0.7 ) * vLit * smoothstep( 0.1, 0.6, uWindows ) * 0.8;`,
      );
  };
  material.customProgramCacheKey = () => "hallClock";
  return material;
}

const clockMaterial = seeThrough(
  turning(
    new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  ),
);

/** How finely the flag is cut along its length and down its height: enough
 * that a wave running along it reads as a curve. */
const FLAG_STEPS = 8;
const FLAG_ROWS = 2;

/** Every flag as one geometry: a rectangle of cloth streaming downwind
 * from the top of its pole, each vertex tagged with how far along it is
 * (`fly`: 0 at the pole, 1 at the free end). */
function flagGeometry(poles: [number, number, number][]): THREE.BufferGeometry {
  const wind = ambient.uWindDir.value;
  const position: number[] = [];
  const fly: number[] = [];
  for (const [px, py, pz] of poles) {
    const at = (i: number, j: number) => {
      const u = i / FLAG_STEPS;
      position.push(
        px + wind.x * HALL_FLAG_LENGTH * u,
        py - (HALL_FLAG_HEIGHT * j) / FLAG_ROWS,
        pz + wind.y * HALL_FLAG_LENGTH * u,
      );
      fly.push(u);
    };
    for (let i = 0; i < FLAG_STEPS; i++) {
      for (let j = 0; j < FLAG_ROWS; j++) {
        at(i, j);
        at(i, j + 1);
        at(i + 1, j + 1);
        at(i, j);
        at(i + 1, j + 1);
        at(i + 1, j);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("fly", new THREE.Float32BufferAttribute(fly, 1));
  g.computeVertexNormals();
  return g;
}

/** Lets a flag fly: waves run out along the cloth from the pole, bigger
 * toward its free end and in a gust (the same gusts as the bunting's and
 * the trees', see ROPE_SWAY_GLSL), and in a lull it hangs lower. */
function flying<M extends THREE.Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: ambient.uTime,
      uWindDir: ambient.uWindDir,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
${ROPE_SWAY_GLSL}
attribute float fly;`,
      )
      .replace(
        "#include <project_vertex>",
        /* glsl */ `vec4 mvPosition = vec4( transformed, 1.0 );
vec4 worldPos = modelMatrix * mvPosition;
float swell = ropeSwell( worldPos.xyz );
float wave = sin( fly * 6.0 - uTime * 5.5 ) + 0.45 * sin( fly * 10.0 - uTime * 8.3 + 1.7 );
vec2 across = vec2( -uWindDir.y, uWindDir.x );
worldPos.xz += across * wave * fly * ( 0.07 + 0.11 * swell );
worldPos.y -= fly * fly * 0.5 * ( 1.0 - swell ) + 0.03 * fly * wave;
mvPosition = viewMatrix * worldPos;
gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  material.customProgramCacheKey = () => "hallFlag";
  return material;
}

const flagMaterial = flying(
  new THREE.MeshLambertMaterial({
    color: FLAG,
    flatShading: true,
    side: THREE.DoubleSide,
  }),
);

/** How often the local clock is read for the hands, in seconds: a minute
 * hand doesn't move faster than that. */
const READ_EVERY = 1;

/**
 * The clocks' hands and the flags of every Town Hall on the map. `hour`
 * is the World's (a fixed hour, one read every frame, or the local
 * clock), so the hands tell the time the sky shows.
 */
export function TownHall({ map, hour }: { map: TownMap; hour?: Hour }) {
  const built = useMemo(() => {
    const halls = buildingsOf(map).filter((b) => b.kind === "hall");
    if (halls.length === 0) return null;
    return {
      clock: clockGeometry(halls.flatMap(hallClocks)),
      flag: flagGeometry(halls.map(hallFlag)),
    };
  }, [map]);
  useLayoutEffect(
    () => () => {
      built?.clock.dispose();
      built?.flag.dispose();
    },
    [built],
  );
  const read = useRef(Number.NEGATIVE_INFINITY);
  useFrame(({ clock }) => {
    if (!built) return;
    let h: number;
    if (typeof hour === "function") h = hour();
    else if (typeof hour === "number") h = hour;
    else {
      // (The Town's clock stops while it's paused, and may start again
      // from nought.)
      const since = clock.elapsedTime - read.current;
      if (since >= 0 && since < READ_EVERY) return;
      read.current = clock.elapsedTime;
      h = localHours();
    }
    h = ((h % 24) + 24) % 24;
    clockHands.uHour.value = ((h % 12) / 12) * Math.PI * 2;
    clockHands.uMinute.value = (h % 1) * Math.PI * 2;
  });
  if (!built) return null;
  return (
    <>
      <mesh geometry={built.clock} material={clockMaterial} />
      <mesh
        geometry={built.flag}
        material={flagMaterial}
        frustumCulled={false}
      />
    </>
  );
}
