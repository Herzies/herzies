import { useFrame } from "@react-three/fiber";
import { useState } from "react";
import * as THREE from "three";
import { ambient, seasonNow } from "./ambient";
import { windowGlow } from "./Buildings";
import { uPixels } from "./Particles";

// Christmas lights: little warm-white bulbs, one colour and nothing else,
// strung along the roofs and wound round the Christmas tree.
// Each bulb is two point sprites: the bulb itself (a pale glass bead by
// day, near white at night) and a soft 2700K halo round it, added over
// whatever's behind — a glow without a bloom pass, so near bulbs run
// together into one soft strand. They come on with the windows at dusk
// and breathe, each at its own slow pace; none of them blinks.

/** A lit bulb: near white, warm. A 2700K bulb looks orange in its halo
 * but whiter at its heart, the way a camera sees it. */
const BULB_LIT = new THREE.Color("#ffe2b0");
/** By day: unlit glass. */
const BULB_DAY = new THREE.Color("#e9d9b4");
/** The glow round it: 2700K, a warm-white string's light. */
const HALO = new THREE.Color("#ffa957");
/** How strong the glow is at its middle. */
const HALO_STRENGTH = 0.55;
/** A bulb's width, and its glow's, in world units at size 1. */
const BULB_SIZE = 0.09;
const HALO_SIZE = 0.35;
/** Never smaller than this on screen, in the Town's own pixels: smaller,
 * a bulb pops in and out as the camera moves. A glow held at its least
 * dims instead, so a far string fades rather than growing. */
const MIN_BULB_PX = 2;
const MIN_HALO_PX = 4;

/** How a rope sways in the gusts, as GLSL: `ropeSwell` the gust's swell
 * at a point (0.1–1, as swayInWind's), `ropeSwing` how far a point on the
 * rope `hang` free (0 where it's tied, 1 mid-span) is blown downwind,
 * lifting a little as it goes. The bunting's ropes and pennants and the
 * roofs' fairy lights all swing in the same gusts. */
export const ROPE_SWAY_GLSL = /* glsl */ `
uniform float uTime;
uniform vec2 uWindDir;
float ropeSwell( vec3 world ) {
  float along = dot( world.xz, uWindDir );
  return 0.55 + 0.45 * sin( along * 0.07 - uTime * 0.45 );
}
vec3 ropeSwing( vec3 world, float hang ) {
  float along = dot( world.xz, uWindDir );
  float wave = sin( along * 0.35 - uTime * 1.7 ) + 0.35 * sin( along * 0.9 + world.x * 0.3 - uTime * 2.9 );
  float s = wave * ropeSwell( world ) * hang;
  return vec3( uWindDir.x * s * 0.22, abs( s ) * 0.04, uWindDir.y * s * 0.22 );
}`;

/** One bulb: where it hangs, how free it swings (see ROPE_SWAY_GLSL; 0
 * for one that's fixed), and how big it and its glow are (0: none). */
export type Bulb = {
  x: number;
  y: number;
  z: number;
  hang: number;
  size: number;
  halo: number;
};

/** Every bulb in `bulbs` as one set of points, for FairyLights. */
export function bulbGeometry(bulbs: Bulb[]): THREE.BufferGeometry {
  const position = new Float32Array(bulbs.length * 3);
  const hang = new Float32Array(bulbs.length);
  const size = new Float32Array(bulbs.length);
  const halo = new Float32Array(bulbs.length);
  bulbs.forEach((b, i) => {
    position.set([b.x, b.y, b.z], i * 3);
    hang[i] = b.hang;
    size[i] = b.size;
    halo[i] = b.halo;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(position, 3));
  g.setAttribute("hang", new THREE.BufferAttribute(hang, 1));
  g.setAttribute("size", new THREE.BufferAttribute(size, 1));
  g.setAttribute("halo", new THREE.BufferAttribute(halo, 1));
  return g;
}

/** The bulb and its glow share where they are, how lit, and the
 * breathing: each bulb its own slow 3–5 s swell (a steady hash of where
 * it hangs), and one in twenty now and then a soft sparkle besides. */
const BULB_VERTEX = /* glsl */ `
uniform float uPixels;
uniform float uLit;
${ROPE_SWAY_GLSL}
attribute float hang;
attribute float size;
attribute float halo;
varying float vOn;
varying float vBright;
void main() {
  vec4 world = modelMatrix * vec4( position, 1.0 );
  world.xyz += ropeSwing( world.xyz, hang );
  vec4 mv = viewMatrix * world;
  float h = fract( sin( dot( position, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
  float breathe = 0.78 + 0.22 * sin( uTime * ( 1.2 + 0.8 * h ) + 6.2832 * h );
  float sparkle = h > 0.95 ? 0.3 * pow( max( 0.0, sin( uTime * 0.7 + h * 40.0 ) ), 24.0 ) : 0.0;
  vOn = smoothstep( 0.0, 0.25, uLit );
#ifdef HALO
  float wide = ${HALO_SIZE.toFixed(3)} * halo;
  float least = ${MIN_HALO_PX.toFixed(1)};
#else
  float wide = ${BULB_SIZE.toFixed(3)} * size;
  float least = ${MIN_BULB_PX.toFixed(1)};
#endif
  float px = wide * uPixels / -mv.z;
  float shown = max( px, least );
  float dim = px / shown;
  vBright = ( breathe + sparkle ) * dim * dim;
  gl_PointSize = wide > 0.0 ? shown : 0.0;
  gl_Position = projectionMatrix * mv;
}`;

const bulbUniforms = () => ({
  uPixels,
  uLit: windowGlow.uWindows,
  uTime: ambient.uTime,
  uWindDir: ambient.uWindDir,
});

/** The bulbs: a round dot, solid, from glass by day to lit at night. */
const bulbMaterial = new THREE.ShaderMaterial({
  uniforms: {
    ...bulbUniforms(),
    uDay: { value: BULB_DAY },
    uGlow: { value: BULB_LIT },
  },
  vertexShader: BULB_VERTEX,
  fragmentShader: /* glsl */ `
uniform vec3 uDay;
uniform vec3 uGlow;
varying float vOn;
varying float vBright;
void main() {
  if ( length( gl_PointCoord - 0.5 ) > 0.5 ) discard;
  gl_FragColor = vec4( mix( uDay, uGlow * ( 0.9 + 0.1 * vBright ), vOn ), 1.0 );
  #include <colorspace_fragment>
}`,
});

/** Their glow: added over what's behind, fading out from the middle, and
 * only after dark. */
const haloMaterial = new THREE.ShaderMaterial({
  uniforms: { ...bulbUniforms(), uHalo: { value: HALO } },
  defines: { HALO: "" },
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  vertexShader: BULB_VERTEX,
  fragmentShader: /* glsl */ `
uniform vec3 uHalo;
varying float vOn;
varying float vBright;
void main() {
  float r = length( gl_PointCoord - 0.5 ) * 2.0;
  if ( r >= 1.0 || vOn <= 0.0 ) discard;
  gl_FragColor = vec4( uHalo, pow( 1.0 - r, 2.5 ) * vOn * vBright * ${HALO_STRENGTH.toFixed(2)} );
  #include <colorspace_fragment>
}`,
});

/** A string of fairy lights (see bulbGeometry): the bulbs and their glow,
 * two draw calls. */
export function FairyLights({ geometry }: { geometry: THREE.BufferGeometry }) {
  return (
    <>
      <points
        geometry={geometry}
        material={bulbMaterial}
        frustumCulled={false}
      />
      <points
        geometry={geometry}
        material={haloMaterial}
        frustumCulled={false}
      />
    </>
  );
}

/** A solid colour by day that lights up warm at night with the windows:
 * the star on the Christmas tree. */
export function glowing(day: string, lit: string): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ color: day });
  const uLitColor = { value: new THREE.Color(lit) };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uLit: windowGlow.uWindows, uLitColor });
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
uniform float uLit;
uniform vec3 uLitColor;`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
diffuseColor.rgb = mix( diffuseColor.rgb, uLitColor, smoothstep( 0.0, 0.25, uLit ) );`,
      );
  };
  material.customProgramCacheKey = () => "glowing";
  return material;
}

/** Whether it's Christmas in the Town (see Seasons.ts): re-rendering only
 * when that changes. */
export function useChristmas(): boolean {
  const [on, setOn] = useState(() => seasonNow.look.christmas > 0.5);
  useFrame(() => {
    const now = seasonNow.look.christmas > 0.5;
    if (now !== on) setOn(now);
  });
  return on;
}
