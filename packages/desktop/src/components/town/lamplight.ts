import * as THREE from "three";
import { ambient, seeThrough } from "./ambient";
import { patterned, windowGlow } from "./Buildings";
import type { V3 } from "./joinery";

// Lamplight that costs no light: how strongly a lamp shines on each corner
// of what's inside a thing (the bands' warehouse, the potion stall), worked
// out as it's built, and the material that glows by it.

/** A lamp inside something: where, and how bright on what's a unit away. */
export type InsideLamp = { at: V3; bright: number };
/** How soon their light falls off, how much of it comes round from the
 * walls rather than straight, and the share of it that shows by day. */
const LAMP_FALL = 0.32;
const LAMP_ROUND = 0.4;
const LAMP_BY_DAY = 0.65;

/** The lamplight on a part, worked out once per corner as it's built: a
 * `lamp` attribute, how strongly it glows at night and by day. (No light of
 * its own: every real light is paid for by everything in Town.) */
export function lampLit(
  g: THREE.BufferGeometry,
  lamps: InsideLamp[],
): THREE.BufferGeometry {
  const { position, normal } = g.attributes;
  const lamp = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    let sum = 0;
    for (const { at, bright } of lamps) {
      const dx = at[0] - position.getX(i);
      const dy = at[1] - position.getY(i);
      const dz = at[2] - position.getZ(i);
      const d2 = dx * dx + dy * dy + dz * dz;
      const facing =
        (dx * normal.getX(i) + dy * normal.getY(i) + dz * normal.getZ(i)) /
        Math.max(Math.sqrt(d2), 1e-6);
      sum +=
        (bright * (LAMP_ROUND + (1 - LAMP_ROUND) * Math.max(0, facing))) /
        (1 + LAMP_FALL * d2);
    }
    lamp[i * 2] = sum;
    lamp[i * 2 + 1] = sum * LAMP_BY_DAY;
  }
  g.setAttribute("lamp", new THREE.BufferAttribute(lamp, 2));
  return g;
}

/** A part that shines the same all over: `night` and `day`. Glass goes dull
 * by day, like the Town's windows: its `day` is GLASS. */
export const GLASS = -1;
export function shining(g: THREE.BufferGeometry, night: number, day: number) {
  const n = g.attributes.position.count;
  const lamp = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    lamp[i * 2] = night;
    lamp[i * 2 + 1] = day;
  }
  g.setAttribute("lamp", new THREE.BufferAttribute(lamp, 2));
  return g;
}

/** Lights the inside by its lamps, as worked out when it was built (the
 * `lamp` attribute: how strongly each corner glows by night, and by day),
 * coming up at dusk with the Town's lanterns and wavering like them.
 * Glass, marked by a `lamp.y` under 0, is dull by day like a window's. */
function lamplit<M extends THREE.Material>(material: M): M {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, windowGlow, { uTime: ambient.uTime });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec2 lamp;
varying vec2 vLamp;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
vLamp = lamp;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
uniform float uWindows;
uniform vec3 uDayWindow;
uniform float uTime;
varying vec2 vLamp;`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `#include <emissivemap_fragment>
{
  float night = smoothstep( 0.0, 0.25, uWindows );
  if ( vLamp.y < 0.0 ) diffuseColor.rgb = mix( uDayWindow, diffuseColor.rgb, night );
  float waver = 1.0 + 0.05 * sin( uTime * 6.1 ) * sin( uTime * 2.3 );
  totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.8, 0.52 ) * mix( max( vLamp.y, 0.0 ), vLamp.x, night ) * waver;
}`,
      );
  };
  material.customProgramCacheKey = () => `${key()}:lamplit`;
  return material;
}

/** What the insides of things are made of: lit by their own lamps, and never
 * snowed on. */
export const insideOf = () =>
  seeThrough(
    lamplit(
      patterned(
        new THREE.MeshLambertMaterial({
          vertexColors: true,
          flatShading: true,
          side: THREE.DoubleSide,
        }),
      ),
    ),
  );
