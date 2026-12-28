import * as THREE from "three";
import { ambient, BAYER_GLSL, seeThrough } from "./ambient";
import { bodyMaterial, windowGlow } from "./Buildings";
import { swinging } from "./hangingSign";
import { insideOf } from "./lamplight";
import type { Part } from "./parts";
import {
  potionStallFumes,
  potionStallGlow,
  potionStallInside,
  potionStallOutside,
} from "./potionStallGeometry";
import { CAULDRON } from "./potionStallPlan";

// The potion stall: Medea's, on the square. Four draw calls, however many
// there are: the outside, which takes the snow; under the awning, lit by its
// lanterns; the potions and the brew, which glow by themselves; and the
// steam and bubbles. The light it throws is with the Town's other lamps (see
// glowsOf), and what's solid of it with the other things set out by hand
// (see SOLIDS).

/** Lights potions from inside, each in its own colour (the `glow` attribute:
 * how strongly, and where in its slow brightening it is): brightest where
 * you look straight into the glass, darker round its edge. A little by day,
 * more at night. */
function litFromInside<M extends THREE.Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: ambient.uTime,
      uWindows: windowGlow.uWindows,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec2 glow;
varying vec2 vGlow;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
vGlow = glow;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
uniform float uTime;
uniform float uWindows;
varying vec2 vGlow;`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `#include <emissivemap_fragment>
{
  float into = abs( dot( normal, normalize( vViewPosition ) ) );
  float breath = 1.0 + 0.14 * sin( uTime * 1.4 + vGlow.y );
  float night = smoothstep( 0.0, 0.25, uWindows );
  totalEmissiveRadiance += diffuseColor.rgb * vGlow.x * breath * mix( 0.35, 1.0, into * into ) * mix( 0.6, 1.0, night );
  // The lanterns right by it would only wash its colour out.
  diffuseColor.rgb *= mix( 0.8, 0.35, night );
}`,
      );
  };
  material.customProgramCacheKey = () => "lit-from-inside";
  return material;
}

/** Sends up the brew's steam in a curl, thinning as it goes (dithered away,
 * like the rest of the Town's see-through things), and raises its bubbles:
 * each swells and bursts, then comes up somewhere else. */
function simmering<M extends THREE.Material>(material: M): M {
  const { x, z, r, brew } = CAULDRON;
  const f = (n: number) => n.toFixed(3);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: ambient.uTime,
      uNight: ambient.uNight,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec2 puff;
uniform float uTime;
varying float vThere;
varying float vBubble;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
{
  vec3 at = vec3( ${f(x)}, ${f(brew)}, ${f(z)} );
  float size;
  vBubble = puff.y;
  if ( puff.y > 0.5 ) {
    float turn = uTime * ( 0.45 + 0.3 * fract( puff.x * 7.3 ) ) + puff.x;
    float life = fract( turn );
    vec2 spot = fract( sin( vec2( floor( turn ) + puff.x * 17.0 ) * vec2( 12.9898, 78.233 ) ) * 437.5453 );
    float a = spot.x * 6.2832;
    at.xz += vec2( cos( a ), sin( a ) ) * sqrt( spot.y ) * ${f(r * 0.62)};
    size = ( 0.04 + 0.055 * spot.x ) * smoothstep( 0.0, 0.75, life ) * step( life, 0.93 );
    at.y += size * 0.35;
    vThere = 1.0;
  } else {
    float rise = fract( uTime * 0.13 + puff.x );
    float a = rise * 6.5 + puff.x * 1.5;
    at += vec3( cos( a ) * 0.13, 0.08 + rise * 1.5, sin( a ) * 0.13 + rise * rise * 0.6 );
    size = 0.07 + 0.13 * rise;
    vThere = 0.6 * smoothstep( 0.0, 0.12, rise ) * smoothstep( 1.0, 0.35, rise );
  }
  transformed = transformed * size + at;
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
uniform float uNight;
varying float vThere;
varying float vBubble;
${BAYER_GLSL}`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
if ( bayer4( gl_FragCoord.xy ) > vThere ) discard;
diffuseColor.rgb *= mix( mix( 0.95, 0.6, uNight ), 1.0, vBubble );`,
      );
  };
  material.customProgramCacheKey = () => "simmering";
  return material;
}

/** What a potion stall is drawn with (its first part casts the shadow). */
export const potionStallParts = (): Part[] => [
  { geometry: potionStallOutside(), material: bodyMaterial, y: 0 },
  { geometry: potionStallInside(), material: swinging(insideOf()), y: 0 },
  {
    geometry: potionStallGlow(),
    material: seeThrough(
      litFromInside(
        new THREE.MeshLambertMaterial({
          vertexColors: true,
          flatShading: true,
        }),
      ),
    ),
    y: 0,
  },
  {
    geometry: potionStallFumes(),
    material: simmering(new THREE.MeshBasicMaterial({ vertexColors: true })),
    y: 0,
  },
];
