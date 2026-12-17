import * as THREE from "three";
import type { PrimitiveShading } from "../creature-renderer.js";

/** Where a herzie's light comes from and what colour it is: uniforms shared
 * by reference, so a host (the Town's day cycle) moves them for every herzie
 * at once. */
export type HerzieLighting = {
  /** Unit vector toward the light, in world space. */
  uSun: THREE.IUniform<THREE.Vector3>;
  /** Tint over the bands' own colours (white: as painted). */
  uLight: THREE.IUniform<THREE.Color>;
  /** Little lights nearby (a lamp post, a lit window), each a world
   * position and its strength (0: off); up to MAX_LAMPS. */
  uLamps?: THREE.IUniform<THREE.Vector4[]>;
  /** Their colour. */
  uLampColor?: THREE.IUniform<THREE.Color>;
};

/** The most little lights a herzie is lit by. */
export const MAX_LAMPS = 24;
/** How far a little light reaches. */
export const LAMP_REACH = 7;

/** A set of little lights, all off: strength (w) 0. A bare Vector4 is
 * (0, 0, 0, 1): a lamp at full strength in the middle of the world. */
export function noLamps(): THREE.Vector4[] {
  return Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4(0, 0, 0, 0));
}

/** A herzie on its own (Home, a profile): lit like the ray caster lit it,
 * from up, to the right and in front of the viewer (its LIGHT, turned out
 * of creature space), in plain white light. */
export const studioLighting: HerzieLighting = {
  uSun: { value: new THREE.Vector3(0.4, 0.6, 0.8).normalize() },
  uLight: { value: new THREE.Color(1, 1, 1) },
};

/** Uniforms every part of one herzie shares, so the herzie sets them all at
 * once: where its colour scheme's gradient starts and how tall the painted
 * span is (creature space, y down, at rest: see `uRestY`), and how greyed
 * out and see-through it is. */
export type SchemeUniforms = {
  uTop: THREE.IUniform<number>;
  uSpan: THREE.IUniform<number>;
  /** 0 in colour to 1 fully grey. */
  uGrey: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
  /** A wash of colour over the whole herzie (rgb, and how much in w): a
   * hit's flash, an enrage's red. */
  uFlash: THREE.IUniform<THREE.Vector4>;
};

/** Scheme uniforms at rest: nothing painted by a scheme, in full colour,
 * solid (a spirit drawn on its own). */
export function plainScheme(): SchemeUniforms {
  return {
    uTop: { value: 0 },
    uSpan: { value: 1 },
    uGrey: { value: 0 },
    uOpacity: { value: 1 },
    uFlash: { value: new THREE.Vector4(1, 1, 1, 0) },
  };
}

/** How much a lamp's light counts toward a part's bands, against the
 * sun's (whose full face-on light is 1). */
const LAMP_BANDS = 1.6;

/** How much of its own colour glass adds over what's behind it (see the
 * fragment shader's GLASS output). */
const GLASS_GLOW = 0.28;
/** The same for the clear glass round water, where there's none behind it:
 * a faint veil, so the empty part of it shows against the dark. */
const WATER_GLASS_GLOW = 0.06;

/** A statue's stone (see HerzieModel.petrify), linear: every colour turns
 * this, as light as it was. */
const STONE = new THREE.Color("#b6b1a7");

/** Most colours a scheme's gradient can have (each uploaded as its 3
 * shades). */
const MAX_STOPS = 8;

/** Most parts of a body its water is worked out through (see
 * WaterUniforms' uWaterParts): a herzie is built of a dozen. */
export const MAX_WATER_PARTS = 16;
/** How fast the water's ripples run (radians a second), how fast its
 * bubbles rise (cells of their grid a second), and how many cells that
 * grid repeats after. */
const RIPPLE_RATE = 4.5;
const BUBBLE_RISE = 0.9;
const BUBBLE_WRAP = 64;

/** Uniforms the glass of one water-filled herzie shares (a water skin, see
 * the renderer's WATER_SKINS), set by the herzie once a frame (see
 * HerzieModel's stepWater). */
export type WaterUniforms = {
  /** The world into the water's own space: y up from the middle of its
   * surface, x and z the world's, in creature units. */
  uWaterFrame: THREE.IUniform<THREE.Matrix4>;
  /** The body's parts there, each the sphere it's built as: its centre and
   * radius. The first uWaterPartCount of MAX_WATER_PARTS, the biggest
   * first: the water's ripples, froth and bubbles are sized by it. */
  uWaterParts: THREE.IUniform<Float32Array>;
  uWaterPartCount: THREE.IUniform<number>;
  /** The surface: its slope along x and z (rise over run), how far its rim
   * stands over its middle (in radii), and its radius. */
  uWaterSurface: THREE.IUniform<THREE.Vector4>;
  /** How churned up it is (0 to 1), how deep (surface to the body's lowest
   * point), and where its ripples and bubbles have got to (see
   * waterClock). */
  uWaterMotion: THREE.IUniform<THREE.Vector4>;
};

/** A water-filled herzie's uniforms, before its first step. */
export function waterUniforms(): WaterUniforms {
  return {
    uWaterFrame: { value: new THREE.Matrix4() },
    uWaterParts: { value: new Float32Array(MAX_WATER_PARTS * 4) },
    uWaterPartCount: { value: 0 },
    uWaterSurface: { value: new THREE.Vector4(0, 0, 0, 1) },
    uWaterMotion: { value: new THREE.Vector4(0, 1, 0, 0) },
  };
}

/** Where water's ripples and bubbles have got to after `seconds` of it,
 * into uWaterMotion's z and w. Each wraps where its pattern repeats, so
 * however long a herzie is left running the shader counts by small
 * numbers. */
export function waterClock(seconds: number, motion: THREE.Vector4): void {
  motion.z = (seconds * RIPPLE_RATE) % (Math.PI * 2);
  motion.w = (seconds * BUBBLE_RISE) % BUBBLE_WRAP;
}

const vertexShader = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>
#include <skinning_pars_vertex>
#ifdef PATCH
attribute float coat;
varying float vPatch;
#endif
varying vec3 vWorldNormal;
varying vec3 vLocalNormal;
varying float vRestY;
varying vec3 vWorldPos;
// The part's row of its resting place in creature space (see
// setRestPlace): a point's height there, at rest.
uniform vec4 uRestY;
#ifdef WATER
uniform mat4 uWaterFrame;
varying vec3 vWaterPos;
#endif
#ifdef METAL
varying vec3 vAround;
varying vec3 vAxis;
varying float vRho;
#endif
#ifdef CLOTH
varying vec2 vUv;
#endif
void main() {
  #ifdef CLOTH
  vUv = uv;
  #endif
  #ifdef PATCH
  vPatch = coat;
  #endif
  // Bent by its bones on a skinned mesh (the cat); as is otherwise.
  vec3 objectNormal = normal;
  vec3 transformed = position;
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  #ifdef METAL
  // Round its axis (the geometry's y), the way a lathe turned it: its
  // grooves run this way.
  vAround = mat3(modelMatrix) * vec3(-position.z, 0.0, position.x);
  vAxis = mat3(modelMatrix) * vec3(0.0, 1.0, 0.0);
  vRho = length(position.xz);
  #endif
  // The geometry's own normal is in creature space (y down), the space the
  // ray caster's textures are laid out in.
  vLocalNormal = objectNormal;
  vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
  vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);
  // How far down its scheme's gradient it is: painted on, by where it sits
  // at rest, so the colour moves with the arm swinging or the body leaning.
  vRestY = dot(uRestY, vec4(position, 1.0));
  vWorldPos = worldPosition.xyz;
  #ifdef WATER
  vWaterPos = (uWaterFrame * worldPosition).xyz;
  #endif
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  // What three's shadow chunk reads, by these names.
  vec3 transformedNormal = normalMatrix * objectNormal;
  #include <shadowmap_vertex>
  #include <fog_vertex>
}
`;

// Ports renderCreatureFrame's shading (see primitiveShading) and its
// applyTexture, lit by the host's light (the Town's sun, or a studio light).
const fragmentShader = /* glsl */ `
#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
uniform vec3 uSun;
uniform vec3 uLight;
uniform float uGain;
uniform float uFloor;
uniform float uLo;
uniform float uHi;
uniform int uTexture;
uniform vec3 uShades[3];
uniform bool uScheme;
uniform int uStops;
uniform vec3 uRamp[${MAX_STOPS * 3}];
uniform float uTop;
uniform float uSpan;
uniform float uGrey;
uniform float uOpacity;
uniform vec4 uFlash;
uniform vec4 uLamps[${MAX_LAMPS}];
uniform vec3 uLampColor;
#ifdef PATCH
// A second coat (the cat's orange), where the geometry's patch says.
uniform vec3 uPatch[3];
varying float vPatch;
#endif
varying vec3 vWorldNormal;
varying vec3 vLocalNormal;
varying float vRestY;
varying vec3 vWorldPos;
#ifdef METAL
uniform float uRadius;
varying vec3 vAround;
varying vec3 vAxis;
varying float vRho;
#endif
#ifdef CLOTH
// A cloak: the outside's bands (uShades), the lining's on the inside, the
// trim's at the collar and hem; and what it's made of (CLOTH_FINISH).
uniform vec3 uLining[3];
uniform vec3 uTrim[3];
uniform int uFinish;
uniform float uHemTrim;
uniform float uCollarTrim;
varying vec2 vUv;

vec3 band3(vec3 shades[3], int shade) {
  return shade == 2 ? shades[2] : shade == 1 ? shades[1] : shades[0];
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Smooth value noise, for a hide's mottling.
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

// What its stuff does to the light, on top of its bands: \`n\` faces the
// viewer's side of the cloth, \`outside\` whether that's its outside.
vec3 clothFinish(vec3 color, vec3 n, float shadow, bool outside, bool trim) {
  vec3 v = normalize(cameraPosition - vWorldPos);
  vec3 h = normalize(uSun + v);
  float nv = max(dot(n, v), 0.0);
  float nh = max(dot(n, h), 0.0);
  float sunLit = max(dot(n, uSun), 0.0) * shadow;
  if (trim) {
    // Metal thread: a hard glint.
    float glint = pow(nh, 40.0) * sunLit;
    color = mix(color, vec3(1.0, 0.97, 0.88), smoothstep(0.35, 0.6, glint) * 0.7);
    if (uFinish == 3) {
      // Brass studs along the hem.
      float stud = length(vec2(fract(vUv.x * 18.0) - 0.5, (vUv.y - (1.0 - uHemTrim * 0.5)) / uHemTrim * 0.9));
      color = mix(color, uTrim[2] * 1.25 + 0.1, smoothstep(0.32, 0.22, stud));
    }
    return color;
  }
  if (uFinish == 1) {
    // Velvet: the pile catches light where it turns away (a soft glow at
    // the edges of every fold), and soaks it up face on.
    float rim = pow(1.0 - nv, 2.5);
    vec3 pile = outside ? uShades[2] : uLining[2];
    color = color * (0.88 + 0.12 * (1.0 - nv)) + pile * rim * 0.55;
  } else if (uFinish == 2) {
    // Vinyl: glossy, a bright cel highlight broken up by its grooves, which
    // run across it — gone where they'd be finer than a pixel.
    float spec = pow(nh, 60.0) * sunLit;
    float phase = vUv.y * 90.0;
    float grooves = 0.55 + 0.45 * sin(phase * 6.2832)
      * clamp(1.5 - fwidth(phase) * 2.0, 0.0, 1.0);
    float bar = spec * (outside ? grooves : 0.3);
    color = mix(color, vec3(0.92, 0.92, 1.0), smoothstep(0.2, 0.45, bar) * 0.8);
    // And the faint sheen of the grooves everywhere else.
    if (outside) color += vec3(0.05) * grooves * (1.0 - nv);
  } else if (uFinish == 3) {
    // Hide: mottled, matte, a little scuffed.
    float m = noise2(vUv * vec2(9.0, 14.0)) * 0.6 + noise2(vUv * vec2(31.0, 47.0)) * 0.4;
    color *= outside ? 0.84 + 0.3 * m : 0.94 + 0.1 * m;
  } else if (uFinish == 6) {
    // Camo: woodland blotches on the outside, in four tones over the
    // cloth's own olive, each kept to its band's light; the lining plain.
    if (outside) {
      vec2 q = vUv * vec2(4.0, 6.0);
      float a = noise2(q) * 0.65 + noise2(q * 2.3 + 7.1) * 0.35;
      float b = noise2(q * 1.4 + 3.7) * 0.65 + noise2(q * 3.1 + 1.3) * 0.35;
      float c = noise2(q * 1.8 + 11.9);
      float lum = min(1.12, max(color.r, max(color.g, color.b))
        / max(max(uShades[1].r, max(uShades[1].g, uShades[1].b)), 0.001));
      vec3 khaki = vec3(0.56, 0.53, 0.37);
      vec3 brown = vec3(0.42, 0.31, 0.2);
      vec3 forest = vec3(0.24, 0.29, 0.17);
      vec3 black = vec3(0.13, 0.14, 0.1);
      color = mix(color, khaki * lum, step(0.66, a));
      color = mix(color, brown * lum, step(0.6, b));
      color = mix(color, forest * lum, step(0.66, 1.0 - a) * step(0.45, c));
      color = mix(color, black * lum, step(0.74, c) * step(0.5, b));
    }
  } else if (uFinish == 4) {
    // Silk: sky at the collar to teal at the hem, and a broad, soft sheen.
    if (outside) color *= mix(vec3(1.06, 1.04, 1.0), vec3(0.62, 0.95, 0.92), vUv.y);
    float sheen = pow(nh, 9.0) * sunLit;
    color += vec3(0.85, 0.97, 1.0) * smoothstep(0.25, 0.75, sheen) * 0.28;
  } else if (uFinish == 5) {
    // Tweed: a 2/2 houndstooth twill (two dark threads, two light), rust
    // and cream flecks, a thin rust overcheck. Matte. The lining is plain.
    if (outside) {
      vec2 cell = floor(vUv * vec2(70.0, 100.0));
      float x = mod(cell.x, 4.0);
      float y = mod(cell.y, 4.0);
      float dark = mod(y - x, 4.0) < 2.0 ? step(x, 1.5) : step(y, 1.5);
      vec3 light = mix(color, vec3(0.93, 0.9, 0.74) * dot(color, vec3(0.33)) * 2.2, 0.38);
      vec3 woven = mix(light, color * 0.7, dark);
      float h = hash21(cell);
      float fleck = step(0.89, h);
      vec3 speck = h > 0.945 ? vec3(0.78, 0.42, 0.22) : vec3(0.95, 0.92, 0.8);
      woven = mix(woven, speck * dot(color, vec3(0.33)) * 2.4, fleck * 0.85);
      float lineX = step(mod(cell.x, 20.0), 1.5);
      float lineY = step(mod(cell.y, 20.0), 0.5);
      woven = mix(woven, vec3(0.7, 0.38, 0.2) * dot(color, vec3(0.33)) * 2.3, max(lineX, lineY) * 0.6);
      color = woven * (0.95 + 0.1 * hash21(cell + 7.0));
    }
  }
  return color;
}
#endif

// A scheme's colour \`at\` along its ramp (0 its first colour, uStops − 1 its
// last), in \`shade\`: one colour blended into the next.
vec3 rampAt(float at, int shade) {
  at = clamp(at, 0.0, float(uStops - 1));
  int stop = int(at);
  return mix(
    uRamp[stop * 3 + shade],
    uRamp[min(stop + 1, uStops - 1) * 3 + shade],
    at - float(stop)
  );
}

// The sun's (or moon's) shadow, and only its: three's own shadow mask
// multiplies in every shadow-casting light's, so a lamp's shadow would
// darken the moonlight too. As that mask's directional branch.
float sunShadow() {
  float shadow = 1.0;
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  DirectionalLightShadow directionalLight;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
    directionalLight = directionalLightShadows[ i ];
    shadow *= receiveShadow ? getShadow( directionalShadowMap[ i ], directionalLight.shadowMapSize, directionalLight.shadowIntensity, directionalLight.shadowBias, directionalLight.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
  }
  #pragma unroll_loop_end
  #endif
  return shadow;
}

// How much the little lights nearby light this point: each by how close,
// and how squarely it faces it. \`facing\` is the same without the wrap
// round the sides: how lit it is for its bands.
float lampLight(vec3 n, out float facing) {
  float sum = 0.0;
  facing = 0.0;
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    vec4 lamp = uLamps[i];
    if (lamp.w <= 0.0) continue;
    vec3 to = lamp.xyz - vWorldPos;
    float dist = length(to);
    float fall = clamp(1.0 - dist / ${LAMP_REACH.toFixed(1)}, 0.0, 1.0);
    float squarely = max(0.0, dot(n, to / max(dist, 0.001)));
    sum += lamp.w * fall * fall * (0.35 + 0.65 * squarely);
    facing += lamp.w * fall * fall * squarely;
  }
  return sum;
}

// The ray caster's textures, as they shift where the bands fall. Neither
// spots (texture 1) nor stripes (2) are drawn: laid out on the body rather
// than the view, spots read as stains; and stripes can't lift a body into
// its bright band, so all they drew was the dim band's edge, stepped at
// every stripe — a jagged shadow line, broken into dots near the outline.
float pattern(vec3 n) {
  if (uTexture == 3) return (n.y * 0.5 + 0.5) * 0.12 - 0.06;
  return 0.0;
}

#ifdef METAL
// Polished metal, cel style: dark in itself, it shows what it mirrors —
// bright sky over a dark horizon line and the ground — in hard bands, a
// rim where it turns away, and, where its lathe grooves catch the sun, a
// bright bar across it through its middle (a cymbal's shine). \`paint\` is
// its banded colour, \`shadow\` the sun's.
vec3 polished(vec3 paint, vec3 n, float shadow) {
  vec3 v = normalize(cameraPosition - vWorldPos);
  float rho = vRho / uRadius;
  // Its colour, richer: a coloured metal tints all it mirrors.
  vec3 tint = pow(uShades[2], vec3(1.35)) * 1.15;
  // Mirrored as if it bulged far more than it does, so the world sweeps
  // across its face — sky, horizon, ground — rather than lying flat on it
  // as one tone.
  vec3 outward = cross(vAxis, vAround);
  float ol = length(outward);
  vec3 bent = ol > 1e-5 ? normalize(n + outward / ol * rho * 1.1) : n;
  // The sky above, warm white at its height; darkest just under the
  // horizon; the ground lighter again below. Narrow steps keep the bands
  // hard but unaliased.
  float up = reflect(-v, bent).y;
  vec3 sky = mix(tint * 1.05, tint * 0.75 + vec3(0.4, 0.36, 0.28), smoothstep(0.38, 0.44, up));
  vec3 horizon = tint * tint * 0.35;
  vec3 ground = tint * 0.52;
  vec3 env = up > 0.0
    ? mix(horizon, sky, smoothstep(0.03, 0.09, up))
    : mix(horizon, ground, 1.0 - smoothstep(-0.2, -0.14, up));
  vec3 color = mix(paint * 0.4, env, 0.8);

  // The grooves' glint: sharp across them, drawn out along the radius, so
  // it lies as a bar through the middle and slides round as the view does
  // (anisotropic, after Ward). Faded at the middle, where "round" has no
  // direction.
  vec3 h = normalize(uSun + v);
  vec3 t = vAround - n * dot(vAround, n);
  float tl = length(t);
  float glint = 0.0;
  float nh = max(dot(n, h), 0.0);
  if (tl > 1e-5 && nh > 0.0) {
    t /= tl;
    vec3 b = cross(n, t);
    float th = dot(t, h) / 0.09;
    float bh = dot(b, h) / 0.95;
    glint = exp(-(th * th + bh * bh) / (nh * nh));
  }
  // The grooves themselves, fine rings that break the bar up as it runs
  // out; gone where they'd be finer than a pixel.
  float ringPhase = rho * 70.0;
  float rings = 1.0 - 0.3 * (0.5 + 0.5 * sin(ringPhase * 6.2832))
    * clamp(1.5 - fwidth(ringPhase) * 2.0, 0.0, 1.0);
  float sunLit = max(dot(n, uSun), 0.0) * shadow;
  float bar = glint * rings * sunLit * smoothstep(0.06, 0.2, rho);
  color = mix(color, tint * 1.5 + 0.2, smoothstep(0.12, 0.24, bar));
  color += vec3(1.0, 0.97, 0.9) * smoothstep(0.55, 0.7, bar);

  // A rim where it turns away, mirroring the bright sky round it.
  float rim = 1.0 - max(dot(n, v), 0.0);
  color += tint * smoothstep(0.55, 0.75, rim * rim) * 0.35;
  return color;
}
#endif

#ifdef GLASS
// See-through (a translucent skin, see TRANSLUCENT_SKINS): tinted glass,
// cel style. Clear face on and nearly solid at the edges, in two steps,
// the edge a lighter band of its own colour; light coming through from
// behind glows in it; and one hard highlight where it faces the sun, which
// is solid too. Returns how opaque it is; \`color\` is lit in place. \`fill\`
// is how solid what's inside the glass is (water; 0 with nothing in it).
float glassy(inout vec3 color, vec3 n, float shadow, float fill) {
  vec3 v = normalize(cameraPosition - vWorldPos);
  vec3 h = normalize(uSun + v);
  float nv = max(dot(n, v), 0.0);
  float edge = smoothstep(0.42, 0.5, 1.0 - nv);
  float rim = smoothstep(0.68, 0.76, 1.0 - nv);
  #ifdef LENS
  #ifdef CLEAR
  // Clear glass: you look straight through it, only its edge and a sheen
  // showing.
  float alpha = mix(0.035, 0.25, edge);
  alpha = mix(alpha, 0.55, rim);
  #else
  // A lens: tinted glass, mostly dark, the eye behind just showing.
  float alpha = mix(0.97, 0.98, edge);
  alpha = mix(alpha, 0.99, rim);
  #endif
  #elif defined(WATER)
  // Clear glass, thin as a bottle's, over whatever's in it.
  float alpha = mix(0.1, 0.3, edge);
  alpha = max(mix(alpha, 0.62, rim), fill);
  #else
  float alpha = mix(0.44, 0.68, edge);
  alpha = mix(alpha, 0.9, rim);
  #endif
  // A touch brighter than paint: over something dark, glass this clear
  // would otherwise sink to the dark rather than read as its colour.
  color = min(color * 1.12, vec3(1.0));
  color = mix(color, min(color * 1.3 + 0.06, vec3(1.0)), rim);
  // The sun through it, from behind: a glow in the glass.
  float through = pow(max(dot(-v, uSun), 0.0), 3.0) * shadow;
  color += color * through * 0.45;
  float spec = pow(max(dot(n, h), 0.0), 70.0)
    * max(dot(n, uSun), 0.0) * shadow;
  float shine = smoothstep(0.3, 0.42, spec);
  #ifdef LENS
  // A lens is flat: facing the sun, all of it would catch the highlight
  // at once and go white. Just a faint sheen instead.
  color += vec3(0.12) * shine;
  #ifdef CLEAR
  alpha = max(alpha, shine * 0.55);
  #endif
  return alpha;
  #else
  color = mix(color, vec3(1.0), shine);
  return max(alpha, shine);
  #endif
}
#endif

#ifdef MARBLE
float mhash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float mnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(mhash(i), mhash(i + vec3(1, 0, 0)), f.x),
        mix(mhash(i + vec3(0, 1, 0)), mhash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(mhash(i + vec3(0, 0, 1)), mhash(i + vec3(1, 0, 1)), f.x),
        mix(mhash(i + vec3(0, 1, 1)), mhash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z
  );
}
float mfbm(vec3 p) {
  return 0.5 * mnoise(p) + 0.25 * mnoise(p * 2.03) + 0.125 * mnoise(p * 4.01);
}
// Marble, on the pearl itself (its own normal, so the veins stay put as it
// swings): white, with thin black veins and broader, softer pink ones, each
// a sine bent by noise (the classic turbulence marble). Each pearl's veins
// are its own, seeded by its colour (the whites differ a hair).
vec3 marbled(vec3 color) {
  float seed = fract(dot(uShades[1], vec3(12.9898, 78.233, 37.719)) * 43.7585);
  // Broad: a pearl's only a few pixels across, so a vein has to be wide
  // to be seen at all.
  vec3 q = normalize(vLocalNormal) * 1.1 + seed * 9.0;
  float black = abs(sin((q.x * 1.4 + q.y * 0.6) * 1.6 + 2.4 * mfbm(q * 1.5)));
  float pink = abs(sin((q.z * 1.2 - q.x * 0.5) * 1.3 + 2.0 * mfbm(q * 1.2 + 4.7)));
  // Stepped edges, as everything on a herzie is.
  float b = 1.0 - smoothstep(0.2, 0.26, black);
  float p = 1.0 - smoothstep(0.42, 0.5, pink);
  vec3 lum = color / max(max(uShades[1].r, max(uShades[1].g, uShades[1].b)), 0.001);
  color = mix(color, vec3(1.0, 0.42, 0.68) * lum, p * 0.8);
  color = mix(color, vec3(0.1, 0.08, 0.12) * lum, b * 0.9);
  return color;
}
#endif

#ifdef GLOSS
// Polished (patent leather, glossy gold), cel style: its own bands, then
// one hard, bright highlight where it faces the sun, a softer glow round
// it, and a thin bright rim where it turns away, the sky caught in it.
// Stepped, as everything on a herzie is.
vec3 glossy(vec3 color, vec3 n, float shadow) {
  vec3 v = normalize(cameraPosition - vWorldPos);
  vec3 h = normalize(uSun + v);
  float nv = max(dot(n, v), 0.0);
  float nh = max(dot(n, h), 0.0);
  float sunLit = max(dot(n, uSun), 0.0) * shadow;
  float glow = pow(nh, 16.0) * sunLit;
  color = mix(color, min(color * 1.45 + 0.08, vec3(1.0)), smoothstep(0.3, 0.45, glow) * 0.6);
  float spec = pow(nh, 80.0) * sunLit;
  color = mix(color, vec3(1.0, 0.98, 0.95), smoothstep(0.3, 0.42, spec));
  float up = reflect(-v, n).y;
  float rim = smoothstep(0.62, 0.72, 1.0 - nv) * smoothstep(0.0, 0.25, up);
  color = mix(color, min(color * 1.6 + 0.15, vec3(1.0)), rim * 0.7);
  return color;
}
#endif

#ifdef PEARL
// A pearl, cel style: its own dark bands, then what makes it a pearl —
// layered nacre, which throws back a soft sheen whose colour shifts with
// the angle (orient: purple face on, teal and rose toward the rim), a
// faint sky over its top, and one hard, bright highlight where it faces
// the sun. Each band is stepped, as everything else on a herzie is.
vec3 pearly(vec3 color, vec3 n, float shadow) {
  #ifdef MARBLE
  color = marbled(color);
  #endif
  vec3 v = normalize(cameraPosition - vWorldPos);
  vec3 h = normalize(uSun + v);
  float nv = max(dot(n, v), 0.0);
  float nh = max(dot(n, h), 0.0);
  float sunLit = max(dot(n, uSun), 0.0) * shadow;
  // Orient: a cosine palette walked by the view angle, kept muted.
  float t = (1.0 - nv) * 0.9 + 0.62;
  vec3 orient = 0.5 + 0.5 * cos(6.2832 * (t + vec3(0.0, 0.33, 0.67)));
  orient = mix(vec3(0.55, 0.45, 0.85), orient, 0.55);
  float rim = smoothstep(0.35, 0.8, 1.0 - nv);
  color = mix(color, orient * 0.6, rim * 0.45);
  // The sky over its top half.
  float up = reflect(-v, n).y;
  color += vec3(0.07, 0.06, 0.1) * smoothstep(0.1, 0.35, up);
  // A soft glow round the highlight, and the highlight itself.
  float glow = pow(nh, 14.0) * sunLit;
  color += vec3(0.24, 0.18, 0.34) * smoothstep(0.25, 0.6, glow);
  float spec = pow(nh, 90.0) * sunLit;
  color = mix(color, vec3(1.0, 0.98, 1.0), smoothstep(0.35, 0.5, spec));
  return color;
}
#endif

#ifdef TWEED
// Tweed, on the skin: a fine houndstooth woven as a real one is, a 2/2 twill
// of two dark threads then two light, warp and weft alike. Each thread is a
// cell; at each crossing the warp shows where (row - column) mod 4 is under
// two, else the weft. Over it, as on a good jacket: a thin overcheck every
// few repeats (a windowpane in rust and cream) and Donegal flecks, a few
// threads in colours of their own. Laid out round the part (its normal's
// turn) and down the herzie (its rest height), in threads this big, in
// creature units.
const float THREAD = 0.042;
float tweedHash(vec2 c) {
  return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453);
}
vec3 tweedWeave(vec3 color, vec3 n) {
  vec2 at = vec2(atan(n.x, n.z) * 0.72, vRestY) / THREAD;
  vec2 cell = floor(at);
  float x = mod(cell.x, 4.0);
  float y = mod(cell.y, 4.0);
  float warpDark = step(x, 1.5);
  float weftDark = step(y, 1.5);
  float dark = mod(y - x, 4.0) < 2.0 ? warpDark : weftDark;
  // Light threads: the colour toward cream. Dark: the colour, deepened.
  vec3 light = mix(color, vec3(0.93, 0.9, 0.74) * dot(color, vec3(0.33)) * 2.2, 0.38);
  vec3 deep = color * 0.7;
  vec3 woven = mix(light, deep, dark);
  // Donegal flecks: about one thread in nine, rust or cream.
  float h = tweedHash(cell);
  float fleck = step(0.89, h);
  vec3 speck = h > 0.945 ? vec3(0.78, 0.42, 0.22) : vec3(0.95, 0.92, 0.8);
  woven = mix(woven, speck * dot(color, vec3(0.33)) * 2.4, fleck * 0.85);
  // The overcheck: a thread-wide line every 20 threads each way, two
  // threads on the vertical, in rust.
  float lineX = step(mod(cell.x, 20.0), 1.5);
  float lineY = step(mod(cell.y, 20.0), 0.5);
  vec3 rust = vec3(0.7, 0.38, 0.2) * dot(color, vec3(0.33)) * 2.3;
  woven = mix(woven, rust, max(lineX, lineY) * 0.6);
  return woven * (0.95 + 0.1 * tweedHash(cell + 7.0));
}
#endif

#ifdef WATER
// Filled with water (a water skin, see WATER_SKINS): glass, and in it water
// up to a surface that sloshes as the herzie moves (water-physics.ts; the
// herzie's stepWater sets these). Nothing of the water is geometry: every
// point of the glass works out what's seen through it there — the water's
// body, its surface from above, or air — in the water's own space
// (uWaterFrame: y up from the middle of the surface, x and z the world's,
// in creature units), where the body's parts are the spheres they're built
// as.
uniform mat4 uWaterFrame;
uniform vec4 uWaterParts[${MAX_WATER_PARTS}];
uniform int uWaterPartCount;
// The surface: its slope along x and z, how dished it is, its radius.
uniform vec4 uWaterSurface;
// How churned up it is, how deep, and where its ripples and its bubbles
// have got to.
uniform vec4 uWaterMotion;
varying vec3 vWaterPos;

// The body's size: its biggest part's radius. What the water's detail is
// drawn to the scale of — unlike the surface's own radius, it doesn't come
// and go as the water sloshes.
#define WATER_SIZE uWaterParts[0].w

// The surface's height over (x, z): its tilt, its dish (the rim over the
// middle), and its ripples — two swells crossing, low on still water and
// high on churned.
float waterHeight(vec2 q) {
  float r = uWaterSurface.w;
  float h = dot(uWaterSurface.xy, q)
    + uWaterSurface.z * (min(dot(q, q), r * r * 1.5) / r - 0.5 * r);
  float k = 6.2832 / WATER_SIZE;
  return h + WATER_SIZE * (0.011 + 0.068 * uWaterMotion.x) * (
    0.55 * sin(dot(q, vec2(0.9, 0.44)) * k * 1.2 + uWaterMotion.z)
    + 0.45 * sin(dot(q, vec2(-0.5, 0.87)) * k * 1.9 - uWaterMotion.z * 2.0)
  );
}

// How far inside the body's hollow a point is (how far from its nearest
// wall), negative outside it. The glass has a little thickness.
float waterInside(vec3 p) {
  float inside = -1.0;
  for (int i = 0; i < ${MAX_WATER_PARTS}; i++) {
    if (i >= uWaterPartCount) break;
    vec4 s = uWaterParts[i];
    inside = max(inside, s.w * 0.97 - length(p - s.xyz));
  }
  return inside;
}

// How far the view runs on through the body from \`p\`, a point on its
// skin: through every part it's in there, and (the second pass) on through
// any it gets into before it's out of the last.
float waterChord(vec3 p, vec3 dir) {
  float far = 0.02;
  for (int pass = 0; pass < 2; pass++) {
    for (int i = 0; i < ${MAX_WATER_PARTS}; i++) {
      if (i >= uWaterPartCount) break;
      vec4 s = uWaterParts[i];
      vec3 from = p - s.xyz;
      float b = dot(from, dir);
      float cut = b * b - dot(from, from) + s.w * s.w;
      if (cut <= 0.0) continue;
      float through = sqrt(cut);
      if (-b - through < far && through - b > far) far = through - b;
    }
  }
  return far;
}

vec4 waterHash(vec3 p) {
  return fract(sin(vec4(
    dot(p, vec3(127.1, 311.7, 74.7)),
    dot(p, vec3(269.5, 183.3, 246.1)),
    dot(p, vec3(113.5, 271.9, 124.6)),
    dot(p, vec3(419.2, 371.9, 53.3))
  )) * 43758.5453);
}

// Bubbles rising through it: a few always, a rush of them when it's churned
// up. Three sheets of them, at different depths along the view; on each a
// grid of cells drifting up, a bubble in some, drawn as the ring the sheet
// cuts it in. Each sways as it rises, and is gone at the surface.
float waterBubbles(vec3 p, vec3 dir, float chord) {
  float chance = 0.07 + 0.55 * uWaterMotion.x;
  float seen = 0.0;
  for (int k = 0; k < 3; k++) {
    float sheet = float(k);
    vec3 at = p + dir * chord * (0.2 + 0.27 * sheet);
    float under = waterHeight(at.xz) - at.y;
    if (under <= 0.0) continue;
    float cell = WATER_SIZE * (0.21 + 0.06 * sheet);
    vec3 g = at / cell;
    // Whole multiples of the scroll: the grid repeats where the clock
    // wraps, so it wraps without a jump.
    g.y -= uWaterMotion.w * (1.0 + sheet);
    vec3 id = floor(g);
    vec4 h = waterHash(mod(id, ${BUBBLE_WRAP.toFixed(1)}) + sheet * 19.0);
    if (h.x > chance) continue;
    // Swaying by how high it's got.
    vec3 middle = vec3(0.5) + (h.yzw - 0.5) * 0.4;
    middle.x += 0.12 * sin(6.2832 * (at.y / cell * 0.35 + h.z));
    float radius = 0.14 + 0.18 * h.y;
    float d = length(g - id - middle);
    float ring = smoothstep(radius, radius * 0.8, d)
      * (0.45 + 0.55 * smoothstep(radius * 0.45, radius * 0.75, d));
    seen = max(seen, ring * smoothstep(0.0, cell * 0.5, under));
  }
  return seen;
}

// Water's colour \`at\` along the scheme's ramp, lit as \`shade\`, but never as
// dark in the shade as paint is, nor as chalky in the sun: light gets about
// in water.
vec3 waterTone(float at, int shade) {
  vec3 base = rampAt(at, 1);
  return shade == 0 ? mix(rampAt(at, 0), base, 0.5)
    : shade == 2 ? mix(base, rampAt(at, 2), 0.35)
    : base;
}

// What's seen through the glass at this point, and how solid it is (0: air,
// only the glass). The scheme's ramp runs down from the surface: its first
// colours the froth and the shallows, its last the deep.
vec4 waterSeen(int shade, float shadow) {
  vec3 p = vWaterPos;
  vec3 eye = isOrthographic
    ? -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])
    : normalize(vWorldPos - cameraPosition);
  vec3 dir = normalize(mat3(uWaterFrame) * eye);
  float size = WATER_SIZE;
  float last = float(uStops - 1);
  float under = waterHeight(p.xz) - p.y;
  // Froth where the surface meets the glass: a thin bright line on still
  // water, a band of foam on churned, heaped in a few slow lumps.
  float froth = size * (0.045 + 0.125 * uWaterMotion.x * (
    0.75
    + 0.14 * sin(dot(p.xz, vec2(5.3, 3.1)) / size + uWaterMotion.z * 3.0)
    + 0.11 * sin(dot(p.xz, vec2(-2.7, 6.1)) / size - uWaterMotion.z * 2.0)
  ));
  vec3 foam = mix(rampAt(0.0, 2), vec3(1.0), 0.6);
  if (under > 0.0) {
    // In the water: deeper down the ramp the further under the surface, and
    // the more of it the view runs through. Looking up, the surface cuts
    // that short.
    float chord = waterChord(p, dir);
    float rising = dir.y - dot(uWaterSurface.xy, dir.xz);
    if (rising > 1e-4) chord = min(chord, under / rising);
    float deep = clamp(under / uWaterMotion.y, 0.0, 1.0);
    float thick = 1.0 - exp(-chord / size);
    vec3 color = waterTone((0.1 + 0.72 * deep + 0.18 * thick) * last, shade);
    float alpha = mix(0.6, 0.94, thick);
    float bubble = waterBubbles(p, dir, chord);
    color = mix(color, foam, bubble * 0.8);
    alpha = max(alpha, bubble * 0.95);
    float line = 1.0 - smoothstep(froth * 0.7, froth, under);
    return vec4(mix(color, foam, line), mix(alpha, 0.96, line));
  }
  // Over it: the surface from above, where the view goes down through it
  // inside the body. Found on its tilt, then nudged onto its dish and
  // ripples.
  float falling = dot(uWaterSurface.xy, dir.xz) - dir.y;
  if (falling > 1e-4) {
    float t = -under / falling;
    for (int i = 0; i < 2; i++) {
      vec3 at = p + dir * t;
      t += (at.y - waterHeight(at.xz)) / falling;
    }
    vec3 hit = p + dir * t;
    float inside = waterInside(hit);
    if (t > 0.0 && inside > 0.0) {
      float e = size * 0.05;
      vec3 up = normalize(vec3(
        waterHeight(hit.xz - vec2(e, 0.0)) - waterHeight(hit.xz + vec2(e, 0.0)),
        2.0 * e,
        waterHeight(hit.xz - vec2(0.0, e)) - waterHeight(hit.xz + vec2(0.0, e))
      ));
      // Pale in the shallows by the glass, deeper toward the middle; the
      // sky in it, the more the flatter it's seen; and the sun's glint,
      // hard, where a ripple throws it.
      vec3 color = waterTone(
        (0.1 + 0.34 * smoothstep(0.0, size * 0.6, inside)) * last, 1
      );
      color = mix(
        color, vec3(0.9, 0.97, 1.0),
        pow(1.0 - max(dot(-dir, up), 0.0), 3.0) * 0.55
      );
      vec3 sun = normalize(mat3(uWaterFrame) * uSun);
      float glint = pow(max(dot(reflect(dir, up), sun), 0.0), 60.0) * shadow;
      color = mix(color, vec3(1.0), smoothstep(0.25, 0.4, glint));
      float ring = 1.0 - smoothstep(froth * 0.7, froth, inside);
      // Seen all but edge on, where it is is anyone's guess (a ripple's
      // height moves it right across the body): it thins away to the glass
      // instead of flickering.
      return vec4(
        mix(color, foam, ring), 0.92 * smoothstep(0.015, 0.07, falling)
      );
    }
  }
  // Air: only the glass, clear, so not in the bands paint is lit in.
  return vec4(rampAt(0.0, 1), 0.0);
}
#endif

void main() {
  vec3 n = normalize(vWorldNormal);
  #ifdef CLOTH
  // One sheet, both sides drawn: seen from inside, it's the lining.
  bool outside = gl_FrontFacing;
  if (!outside) n = -n;
  bool trim = vUv.y > 1.0 - uHemTrim || vUv.y < uCollarTrim;
  #endif
  float lampFacing;
  float lamps = lampLight(n, lampFacing);
  // In the shade of something, a part drops to its darker bands — unless
  // a lamp nearby lights it.
  float shadow = sunShadow();
  float d = max(
    max(0.0, dot(n, uSun)) * shadow,
    min(1.0, lampFacing * ${LAMP_BANDS.toFixed(2)})
  );
  float lit = (uGain + pattern(normalize(vLocalNormal))) * (uFloor + (1.0 - uFloor) * d);
  int shade = lit > uHi ? 2 : lit > uLo ? 1 : 0;
  vec3 color;
  // How solid what's in its glass is (water): nothing, without any.
  float fill = 0.0;
  if (uScheme) {
    #ifdef WATER
    vec4 seen = waterSeen(shade, shadow);
    color = seen.rgb;
    fill = seen.a;
    #else
    // A gradient down the herzie: each of the scheme's colours in the
    // middle of its share of the span, blended into the next (see
    // schemeShades).
    color = rampAt((vRestY - uTop) / uSpan * float(uStops) - 0.5, shade);
    #endif
    #ifdef TWEED
    color = tweedWeave(color, normalize(vLocalNormal));
    #endif
  } else {
    color = uShades[shade];
  }
  #ifdef LED
  // A light of its own (a robot's LEDs): its colour as set, the same by day
  // and by night. Carved, it's stone like the rest.
  color = uShades[2];
  #endif
  #ifdef PATCH
  vec3 coatShade = shade == 2 ? uPatch[2] : shade == 1 ? uPatch[1] : uPatch[0];
  color = mix(color, coatShade, smoothstep(0.4, 0.6, vPatch));
  #endif
  #ifdef CLOTH
  color = trim ? band3(uTrim, shade) : outside ? color : band3(uLining, shade);
  color = clothFinish(color, n, shadow, outside, trim);
  #endif
  #ifdef METAL
  color = polished(color, n, shadow);
  #endif
  #ifdef PEARL
  color = pearly(color, n, shadow);
  #endif
  #ifdef GLOSS
  color = glossy(color, n, shadow);
  #endif
  #ifdef STONE
  // Carved: whatever it's painted and however it's finished (a pearl's
  // sheen, marble's veins, a metal's sky), stone as light as it was.
  color = vec3(${STONE.r.toFixed(4)}, ${STONE.g.toFixed(4)}, ${STONE.b.toFixed(4)})
    * (0.4 + 0.75 * sqrt(dot(color, vec3(0.2126, 0.7152, 0.0722))));
  #endif
  #if !defined(LED) || defined(STONE)
  color *= uLight + uLampColor * lamps;
  #endif
  color = mix(color, vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), uGrey);
  color = mix(color, uFlash.rgb, uFlash.w);
  #ifdef GLASS
  // Premultiplied, plus a little of its own colour added on top: a glow,
  // so over something dark it still reads as its colour rather than
  // sinking to the dark behind it. Faded with the herzie, glow and all.
  float glassAlpha = glassy(color, n, shadow, fill) * uOpacity;
  #ifdef WATER
  gl_FragColor = vec4(color, 1.0);
  #else
  gl_FragColor = vec4(color * (glassAlpha + ${GLASS_GLOW.toFixed(2)} * uOpacity), glassAlpha);
  #endif
  #else
  gl_FragColor = vec4(color, uOpacity);
  #endif
  #include <colorspace_fragment>
  #include <fog_fragment>
  #ifdef WATER
  // Clear glass is weighed by how solid it is only here, in the colours the
  // target blends in: weighed before, a veil this thin comes out several
  // times too bright wherever those are sRGB (a view drawn straight to the
  // screen), a white lid on the air. The glow is for the empty glass alone.
  gl_FragColor = vec4(
    gl_FragColor.rgb
      * (glassAlpha + ${WATER_GLASS_GLOW.toFixed(2)} * uOpacity * (1.0 - fill)),
    glassAlpha
  );
  #endif
}
`;

/**
 * A herzie part's material: the ray caster's three-tone bands, so a herzie
 * in the Town is coloured like it is everywhere else, but lit by the sun.
 * `ramp` (the scheme's colours as their shades, top first: see
 * schemeShades) and `scheme` are only used when the shading is
 * scheme-painted.
 */
export function herzieMaterial(
  shading: PrimitiveShading,
  textureType: number,
  ramp: [string, string, string][] | null,
  scheme: SchemeUniforms,
  lighting: HerzieLighting = studioLighting,
  /** Metal only: how far its grooves run from its axis (its radius). */
  metalRadius = 1,
  /** A cloak's cloth (see ClothShading): drawn both sides, its lining
   * inside. */
  cloth?: ClothShading,
  /** A second coat's bands (dim, base, bright), painted where the
   * geometry's `coat` attribute is over a half (the cat's markings). */
  patch?: [string, string, string],
  /** See-through (a translucent skin): drawn blended over its own depth
   * (see glassDepthMaterial), so only its front surface shows. */
  glass = false,
  /** A tweed skin (see hasTweedSkin): what the scheme paints is woven in a
   * houndstooth of its own light and dark. */
  tweed = false,
  /** A water skin (see hasWaterSkin), on glass the scheme paints: its
   * herzie's water, drawn in the glass. */
  water?: WaterUniforms,
): THREE.ShaderMaterial {
  const painted = shading.schemePainted && !!ramp;
  const filled = glass && painted ? water : undefined;
  const rampColors = Array.from(
    { length: MAX_STOPS * 3 },
    () => new THREE.Color(),
  );
  if (painted) {
    ramp.slice(0, MAX_STOPS).forEach((shades, i) => {
      for (let j = 0; j < 3; j++) rampColors[i * 3 + j].set(shades[j]);
    });
  }
  const defines: Record<string, string> = {};
  if (shading.metal) defines.METAL = "";
  if (shading.pearl) defines.PEARL = "";
  if (shading.marble) defines.MARBLE = "";
  if (shading.gloss) defines.GLOSS = "";
  if (glass) defines.GLASS = "";
  if (filled) defines.WATER = "";
  if (tweed && painted) defines.TWEED = "";
  if (glass && shading.lens) defines.LENS = "";
  if (glass && shading.clear) defines.CLEAR = "";
  if (cloth) defines.CLOTH = "";
  if (patch) defines.PATCH = "";
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    defines,
    side: cloth ? THREE.DoubleSide : THREE.FrontSide,
    // Glass is blended, over the depth its prepass wrote: it draws only
    // where it's the front surface (LessEqual), and writes no depth itself.
    transparent: glass,
    premultipliedAlpha: glass,
    depthWrite: !glass,
    depthFunc: THREE.LessEqualDepth,
    // Drawn from the side facing the light too: the cloth's thin.
    shadowSide: cloth ? THREE.DoubleSide : null,
    fog: true,
    // Only for the sun's shadow map: the colour is the bands' own.
    lights: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
      // Shared: the day cycle moves the sun for every herzie at once.
      uSun: lighting.uSun,
      // Shared: the day cycle dims every herzie at once.
      uLight: lighting.uLight,
      // Shared too: the Town lights its lamps for every herzie at once.
      uLamps: lighting.uLamps ?? { value: noLamps() },
      uLampColor: lighting.uLampColor ?? { value: new THREE.Color(0, 0, 0) },
      uGain: { value: shading.gain },
      uFloor: { value: shading.floor },
      uLo: { value: shading.lo },
      uHi: { value: Math.min(shading.hi, 1e6) },
      // Glass is clear: no shading pattern on it.
      uTexture: { value: shading.textured && !glass ? textureType : 0 },
      uShades: { value: shading.shades.map((hex) => new THREE.Color(hex)) },
      uScheme: { value: painted },
      uStops: { value: painted ? Math.min(ramp.length, MAX_STOPS) : 1 },
      uRamp: { value: rampColors },
      // Shared by reference: the herzie updates them once for all its parts.
      uTop: scheme.uTop,
      uSpan: scheme.uSpan,
      uRestY: { value: new THREE.Vector4(0, 1, 0, 0) },
      uGrey: scheme.uGrey,
      uOpacity: scheme.uOpacity,
      uFlash: scheme.uFlash,
      uRadius: { value: metalRadius },
      // Shared by reference: the herzie steps its water once for them all.
      ...filled,
      ...(patch && {
        uPatch: { value: patch.map((hex) => new THREE.Color(hex)) },
      }),
      ...(cloth && {
        uLining: { value: cloth.lining.map((hex) => new THREE.Color(hex)) },
        uTrim: { value: cloth.trim.map((hex) => new THREE.Color(hex)) },
        uFinish: { value: cloth.finish },
        uHemTrim: { value: cloth.hemTrim },
        uCollarTrim: { value: cloth.collarTrim },
      }),
    },
  });
  return material;
}

/** Unlit, one colour: see ledMaterial. */
const LED_SHADING: PrimitiveShading = {
  gain: 0,
  floor: 1,
  textured: false,
  lo: 0,
  hi: 1,
  shades: ["#000000", "#000000", "#000000"],
  schemePainted: false,
};

/**
 * A light of its own (a robot's LEDs): one colour, unlit, so it glows the
 * same by day and by night. Its colour is its bright shade (uShades[2]),
 * set as it changes. It fades, greys and flashes with its herzie, and is
 * carved to stone with it, as any of its parts.
 */
export function ledMaterial(
  scheme: SchemeUniforms,
  lighting?: HerzieLighting,
): THREE.ShaderMaterial {
  const material = herzieMaterial(LED_SHADING, 0, null, scheme, lighting);
  material.defines.LED = "";
  return material;
}

/** Glass draws last: its depth prepass, then its colour, both after the
 * rest of the transparent queue (renderOrder 0: water, clouds, particles),
 * so everything behind a see-through herzie is there to show through it —
 * drawn before the prepass, a puddle behind it would be cut out in its
 * shape. */
export const GLASS_PREPASS_ORDER = 10;
/** A see-through herzie's solid parts (eyes, anything worn): after the
 * prepass, so whatever of them is inside or behind the glass body (the
 * half of a cap's crown inside the head, most of an eye) is cut off at its
 * surface, as on a solid herzie. */
export const GLASS_SOLID_ORDER = 11;
export const GLASS_ORDER = 12;

/**
 * Glass's depth prepass: its shape, depth only, no colour. A see-through
 * herzie is many overlapping parts; blended as they are, each would show
 * through the others (an arm through the body, the far side of the head).
 * Drawn first into the depth buffer, the parts leave only the nearest
 * surface for the glass to draw on: one clean shell. Pushed a hair back
 * (polygon offset), so the glass on that same surface still passes.
 */
export function glassDepthMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    colorWrite: false,
    // In the transparent queue, so it can come after its other members.
    transparent: true,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

/**
 * What glass casts into the sun's shadow map: its shape, with every other
 * texel of the map left out (a checkerboard), so the shadow it throws comes
 * out about half as dark once the map's filtering softens it: light gets
 * through glass. The screen-door trick, in the shadow only.
 */
export function glassShadowMaterial(): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "void main() {",
      `void main() {
  if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) < 0.5) discard;`,
    );
  };
  return material;
}

/** A cloak's cloth, besides its outside's bands: its lining's and trim's
 * bands (dim, base, bright), its finish (CLOTH_FINISH), and how deep its
 * trim runs at the hem and the collar (fractions of its length). */
export type ClothShading = {
  lining: [string, string, string];
  trim: [string, string, string];
  finish: number;
  hemTrim: number;
  collarTrim: number;
};

/**
 * Where a part sits at rest in creature space, for its scheme's gradient (see
 * `uRestY`): taken from its matrix now, as built, and set on its material
 * just before it's drawn (the parts share materials).
 */
export function setRestPlace(mesh: THREE.Mesh): void {
  mesh.updateMatrix();
  const e = mesh.matrix.elements;
  const row = new THREE.Vector4(e[1], e[5], e[9], e[13]);
  mesh.onBeforeRender = (_r, _s, _c, _g, material) => {
    const m = material as THREE.ShaderMaterial;
    const u = m.uniforms?.uRestY;
    if (!u) return;
    (u.value as THREE.Vector4).copy(row);
    m.uniformsNeedUpdate = true;
  };
}
