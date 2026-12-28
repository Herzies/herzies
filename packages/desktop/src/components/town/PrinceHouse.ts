import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ambient, seeThrough } from "./ambient";
import { bodyMaterial, painted, windowGlow, windowMaterial } from "./Buildings";
import { insideOf } from "./lamplight";
import type { Part } from "./parts";
import { COUGH } from "./princeHousePlan";
import type { Add, Geometry } from "./princeHouseShapes";
import {
  engineFire,
  engineInside,
  fallenFin,
  rocketGlass,
  rocketOutside,
} from "./princeRocket";
import { shineParts, starParts, tailStars } from "./princeStars";
import { volcanoTop, yardOutside } from "./princeYard";

// The Lil Prince's house: the rocket he crashed. Six draw calls: the outside,
// which takes the snow; what the volcano's and the engine's fires light; the
// windows; the stars, on its tail, off the end of a fin and in the lantern;
// their shine; and what's burning in the engine. The light it throws is with
// the Town's other lamps (see glowsOf), its smoke with the chimneys' (see
// Particles), and what's solid of it with the other things set out by hand
// (see SOLIDS).

/** Brings the stars out at dusk, one by one, each in its own turn like the
 * Town's windows (see windowLit), and has them twinkle. The ones too little
 * to see by day grow out of nothing as they come; what hangs swings to and
 * fro, and turns a little on its thread; and the aerial's light goes on and
 * off. (The `star` attribute: the point it's about, and its turn; `shine`:
 * how strongly it shines, how far it swings (under 0: it blinks), and whether
 * it's hidden by day.) */
function comingOut<M extends THREE.Material>(
  material: M,
  /** The shine round them, rather than the stars: only that much light. */
  shine: boolean,
): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: ambient.uTime,
      uWindows: windowGlow.uWindows,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec4 star;
attribute vec3 shine;
uniform float uTime;
uniform float uWindows;
varying float vShine;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
{
  float from = star.w * 0.75;
  float lit = smoothstep( from, from + 0.25, uWindows );
  float own = fract( star.w * 7.31 );
  float twinkle = 0.84 + 0.16 * sin( uTime * ( 0.9 + 1.7 * own ) + own * 40.0 );
  float blink = step( 0.62, fract( uTime * 0.55 ) );
  vShine = shine.x * lit * ( shine.y > 0.0 ? 1.0 : shine.y < 0.0 ? blink : twinkle );
  vec3 at = transformed - star.xyz;
  if ( shine.y > 0.0 ) {
    float turn = 0.5 * sin( uTime * 0.7 + star.x );
    at.xz = mat2( cos( turn ), sin( turn ), -sin( turn ), cos( turn ) ) * at.xz;
    float gust = 0.6 + 0.4 * sin( uTime * 0.45 );
    vec2 swing = shine.y * gust * vec2( sin( uTime * 1.6 + star.x ), 0.6 * sin( uTime * 1.1 ) );
    at.xy = mat2( cos( swing.x ), sin( swing.x ), -sin( swing.x ), cos( swing.x ) ) * at.xy;
    at.zy = mat2( cos( swing.y ), sin( swing.y ), -sin( swing.y ), cos( swing.y ) ) * at.zy;
  }
  transformed = star.xyz + at * mix( 1.0, lit, shine.z );
}`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      /* glsl */ `#include <common>
varying float vShine;`,
    );
    shader.fragmentShader = shine
      ? shader.fragmentShader.replace(
          "#include <color_fragment>",
          /* glsl */ `#include <color_fragment>
diffuseColor.rgb *= vShine;`,
        )
      : shader.fragmentShader.replace(
          "#include <emissivemap_fragment>",
          /* glsl */ `#include <emissivemap_fragment>
// Brighter on the faces turned up and to one side, so it's still solid.
float facet = 0.86 + 0.34 * dot( normal, vec3( -0.48, 0.64, 0.6 ) );
totalEmissiveRadiance += diffuseColor.rgb * vShine * facet;
// Its own light, not the lantern's: that would wash it out.
diffuseColor.rgb *= 1.0 - 0.6 * min( vShine, 1.0 );`,
        );
  };
  material.customProgramCacheKey = () => `coming-out:${shine}`;
  return material;
}

/** How long a spark flies (seconds), and how soon it falls. */
const SPARK = { flies: 1.25, falls: 2.4 };

/** Burns the engine's fire: its flames flicker about where they come out,
 * like the Tower's torches, yellow at the root and orange at the tip. They
 * hardly show over the bell till it coughs (see `coughing`), when they leap
 * up and the sparks fly. (The `from` attribute: where it comes out; `ember`:
 * which way a spark flies and when in the cough it goes, or, for a flame, its
 * own turn, how tall it is, and -1 last.) */
function burning<M extends THREE.Material>(material: M): M {
  const f = (n: number) => n.toFixed(3);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ambient.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec3 from;
attribute vec4 ember;
uniform float uTime;
varying float vUp;
float cough( float since, float at, float hard ) {
  return step( at, since ) * hard * exp( ${f(-COUGH.fades)} * ( since - at ) );
}`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
{
  float since = mod( uTime, ${f(COUGH.every)} );
  vec3 at = transformed - from;
  if ( ember.w < 0.0 ) {
    float hard = 0.0;
${COUGH.beats.map(([at, hard]) => `    hard = max( hard, cough( since, ${f(at)}, ${f(hard)} ) );`).join("\n")}
    float wide = 1.0 + 0.12 * sin( uTime * 11.0 + ember.x * 5.0 ) + 0.2 * hard;
    float tall = 0.6 + 0.12 * sin( uTime * 7.3 + ember.x * 3.0 ) + 0.06 * sin( uTime * 17.0 + ember.x ) + 1.15 * hard;
    vUp = at.y / ember.y;
    transformed = from + at * vec3( wide, tall, wide );
  } else {
    float t = since - ember.w;
    float left = 1.0 - t / ${f(SPARK.flies)};
    float flying = step( 0.0, t ) * step( 0.0, left );
    vUp = 1.0 - left;
    transformed = from + flying * ( at * left + ember.xyz * t - vec3( 0.0, ${f(SPARK.falls)} * t * t, 0.0 ) );
  }
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
varying float vUp;`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
diffuseColor.rgb = mix( vec3( 1.0, 0.72, 0.18 ), vec3( 1.0, 0.2, 0.02 ), smoothstep( 0.1, 0.8, vUp ) );`,
      );
  };
  material.customProgramCacheKey = () => "burning";
  return material;
}

const merged = (parts: Geometry[]) => mergeGeometries(parts) as Geometry;

function outside(): Geometry {
  const parts: Geometry[] = [];
  const add: Add = (g, color) => parts.push(painted(g, color));
  rocketOutside(add);
  fallenFin(add);
  yardOutside(add);
  return merged(parts);
}

/** What the Lil Prince's house is drawn with (its first part casts the
 * shadow). */
export function princeHouseParts(): Part[] {
  const tail = tailStars();
  return [
    { geometry: outside(), material: bodyMaterial, y: 0 },
    {
      geometry: merged([...volcanoTop(), ...engineInside()]),
      material: insideOf(),
      y: 0,
    },
    { geometry: merged(rocketGlass()), material: windowMaterial, y: 0 },
    {
      geometry: merged(starParts(tail)),
      material: seeThrough(
        comingOut(
          new THREE.MeshLambertMaterial({
            vertexColors: true,
            flatShading: true,
            side: THREE.DoubleSide,
          }),
          false,
        ),
      ),
      y: 0,
    },
    {
      geometry: merged(shineParts(tail)),
      material: seeThrough(
        comingOut(
          new THREE.MeshBasicMaterial({
            vertexColors: true,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
            fog: false,
          }),
          true,
        ),
      ),
      y: 0,
    },
    {
      geometry: merged(engineFire()),
      material: seeThrough(
        burning(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })),
      ),
      y: 0,
    },
  ];
}
