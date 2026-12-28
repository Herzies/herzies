import * as THREE from "three";
import { ambient, inSeason, seeThrough } from "./ambient";
import { crystalMaterial, HOT, LIT } from "./crystalModel";
import { CRYSTAL_Y, FOOT_R, GROWN, RING_REACH } from "./crystalMonument";

// What the Crystal in Town is lit with (its shapes: crystalMonument.ts): its
// diamonds' glass, the same as its portrait's (the big crystal's own is
// crystalGlass.ts), the glow behind it, the motes, and what an attune sets
// off. All of it reads the uniforms below, written once a frame by
// Crystal.tsx, so every Crystal shows the same, each at its own size.

/** How the Crystal is right now (see crystalMotion.ts). */
export const crystalNow = {
  /** How full it is, above 1 when overcharged; nothing while dormant. */
  uCharge: { value: 0 },
  /** How full its glass looks: an attune lights it up whatever it held, and
   * that takes a moment to run out. */
  uGlass: { value: 0 },
  /** 0 dormant (no light of its own at all) to 1 awake. */
  uAwake: { value: 0 },
  uPulse: { value: 0 },
  uRise: { value: 0 },
  /** How far the diamonds are drawn in (below 0) or thrown out (above). */
  uReach: { value: 0 },
  /** The attune, each 1 dying away to 0: how white the glass goes, and the
   * light round it. And seconds since. */
  uFlash: { value: 0 },
  uBurst: { value: 0 },
  uSince: { value: 1e3 },
};

/** Its diamonds' glass. */
export const diamondMaterial = seeThrough(
  crystalMaterial({
    uTime: ambient.uTime,
    uPulse: crystalNow.uPulse,
    uCharge: crystalNow.uGlass,
    uBurst: crystalNow.uFlash,
  }),
);

/** The plinth's stone and the rocks'. */
export const stoneMaterial = seeThrough(
  inSeason(
    new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  ),
);

/** `overPlayer( seen, inner, outer )`: how far something at `seen` (from the
 * camera) is in the player's way, 0 to 1: in front of them, and within
 * `inner` of the line of sight, gone by `outer`. What's see-through thins
 * there, as what's solid goes to dots (see `seeThrough`). */
export const OVER_PLAYER_GLSL = /* glsl */ `
uniform vec3 uPlayerView;
float overPlayer( vec3 seen, float inner, float outer ) {
  float toPlayer = length( uPlayerView );
  vec3 sight = uPlayerView / toPlayer;
  float ahead = dot( seen, sight );
  return smoothstep( toPlayer - 0.6, toPlayer - 1.6, ahead )
    * ( 1.0 - smoothstep( inner, outer, length( seen - sight * ahead ) ) );
}
`;

const UNIFORMS_GLSL = /* glsl */ `
uniform float uTime;
uniform float uCharge;
uniform float uAwake;
uniform float uPulse;
uniform float uRise;
uniform float uReach;
uniform float uBurst;
uniform float uSince;
uniform float uNight;
uniform vec3 uLit;
uniform vec3 uHot;
`;

/** How big this Crystal stands (see crystalMonument.ts): what's turned to the
 * camera has only its place in the world, not its size. For vertex shaders. */
const SIZE_GLSL = /* glsl */ `
float sizeHere() { return length(modelMatrix[1].xyz); }
`;

/** Light with no surface of its own, added onto what's behind it. */
function lightMaterial(
  vertexShader: string,
  fragmentShader: string,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...crystalNow,
      uTime: ambient.uTime,
      uNight: ambient.uNight,
      uPlayerView: ambient.uPlayerView,
      uLit: { value: LIT },
      uHot: { value: HOT },
    },
    vertexShader: UNIFORMS_GLSL + SIZE_GLSL + vertexShader,
    fragmentShader: UNIFORMS_GLSL + OVER_PLAYER_GLSL + fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** How much further than the glow the rays of an overcharged one go. */
const RAYS_REACH = 1.7;

/** The soft round glow behind it, always facing the camera, swelling with
 * its slow pulse. Overcharged, broad soft rays turn in it. */
export const haloMaterial = lightMaterial(
  /* glsl */ `
    varying vec2 vAt;
    varying vec3 vSeen;
    varying float vClose;
    varying float vUp;
    void main() {
      vAt = (uv * 2.0 - 1.0) * ${RAYS_REACH.toFixed(1)};
      vec4 middle = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      vec4 mv = middle;
      float size = sizeHere();
      float swell = 1.0 + 0.03 * sin(uPulse) + 0.2 * min(uReach, 0.0) + 0.3 * uBurst;
      mv.xy += position.xy * ${(GROWN * RAYS_REACH).toFixed(3)} * swell * size;
      vSeen = mv.xyz;
      // Gone by when the camera's in it: it would wash everything out.
      vClose = smoothstep(3.0, 6.0, -mv.z);
      // How high over the ground, in the monument's own units: the
      // crystal's middle, and up from there.
      vUp = ${CRYSTAL_Y.toFixed(2)} + dot(vec3(mv.xy - middle.xy, 0.0), viewMatrix[1].xyz) / size;
      gl_Position = projectionMatrix * mv;
    }
  `,
  /* glsl */ `
    varying vec2 vAt;
    varying vec3 vSeen;
    varying float vClose;
    varying float vUp;
    void main() {
      float r = length(vAt);
      float over = smoothstep(1.0, 1.4, uCharge);
      float soft = max(0.0, 1.0 - r);
      float pulse = 0.8 + 0.2 * sin(uPulse);
      float a = soft * soft * (0.08 * uAwake + 0.5 * min(uCharge, 1.0) * pulse);
      float turn = atan(vAt.y, vAt.x);
      float rays = smoothstep(0.1, 1.0, sin(turn * 5.0 + uTime * 0.18))
        + 0.6 * smoothstep(0.2, 1.0, sin(turn * 3.0 - uTime * 0.13));
      float far = max(0.0, 1.0 - r / ${RAYS_REACH.toFixed(1)});
      a += rays * far * far * over * mix(0.3, 0.38, uNight);
      a += soft * soft * uBurst * 1.2;
      // Thinning out to nothing at the ground, which would cut it off.
      a *= smoothstep(0.0, 2.4, vUp);
      // Nor over the player.
      a *= 1.0 - 0.8 * overPlayer(vSeen, 1.2, 4.5);
      gl_FragColor = vec4(uLit * a * vClose, 1.0);
      #include <colorspace_fragment>
    }
  `,
);

/** The motes going up round it: more of them, and quicker, the fuller it is,
 * and drawn in with the diamonds. And as it goes off, the sparks fly. Crisp
 * squares, a pixel or two across. */
export const motesMaterial = lightMaterial(
  /* glsl */ `
    attribute vec3 seed;
    varying float vBright;
    void main() {
      vec3 p;
      float size;
      if (seed.z < 0.5) {
        float t = fract(uRise + seed.y * 7.0);
        float a = seed.x * 60.0 + t * 3.0;
        float r = mix(2.5, 1.1, t) + 0.4 * sin(seed.x * 91.0);
        r *= 1.0 + 0.4 * clamp(uReach, -1.0, 1.0);
        p = vec3(sin(a) * r, 0.5 + t * 6.4, cos(a) * r);
        // One shows once the charge has got to it.
        float shown = step(seed.x, 0.08 + 0.92 * uCharge) * uAwake;
        vBright = 0.8 * shown * smoothstep(0.0, 0.15, t) * (1.0 - smoothstep(0.7, 1.0, t));
        size = 14.0;
      } else {
        // Thrown out all round, slowing, and falling a little.
        float a = seed.x * 6.2832 * 7.0;
        float up = seed.y * 1.6 - 0.45;
        float out1 = 1.0 + (3.4 + 2.8 * fract(seed.y * 13.0)) * (1.0 - exp(-uSince * 3.2));
        p = vec3(sin(a) * out1, ${CRYSTAL_Y.toFixed(2)} + up * out1 - 1.1 * uSince * uSince, cos(a) * out1);
        vBright = 1.0 - smoothstep(0.4, 1.4, uSince);
        size = 34.0 * vBright;
      }
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = max(1.0, size * sizeHere() / -mv.z);
      gl_Position = projectionMatrix * mv;
      // Off the picture altogether while it isn't shown.
      if (vBright < 0.01) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    }
  `,
  /* glsl */ `
    varying float vBright;
    void main() {
      gl_FragColor = vec4(mix(uLit, uHot, 0.5) * vBright, 1.0);
      #include <colorspace_fragment>
    }
  `,
);

/** The shaft of light going up as it goes off: soft at the sides, fading as
 * it climbs, narrowing as it dies. */
export const shaftMaterial = lightMaterial(
  /* glsl */ `
    varying vec2 vAt;
    varying float vClose;
    void main() {
      vAt = vec2(uv.x * 2.0 - 1.0, uv.y);
      vec4 foot = modelMatrix * vec4(0.0, position.y, 0.0, 1.0);
      vec2 toEye = normalize(cameraPosition.xz - foot.xz);
      foot.xz += vec2(toEye.y, -toEye.x) * position.x * sizeHere() * (0.35 + 0.65 * uBurst);
      vec4 mv = viewMatrix * foot;
      vClose = smoothstep(3.0, 9.0, -mv.z);
      gl_Position = projectionMatrix * mv;
    }
  `,
  /* glsl */ `
    varying vec2 vAt;
    varying float vClose;
    void main() {
      float side = 1.0 - vAt.x * vAt.x;
      float up = pow(1.0 - vAt.y, 1.6) * smoothstep(0.0, 0.08, vAt.y);
      float a = side * side * up * uBurst * mix(0.75, 0.9, uNight);
      gl_FragColor = vec4(mix(uLit, uHot, 0.4 * side) * a * vClose, 1.0);
      #include <colorspace_fragment>
    }
  `,
);
shaftMaterial.side = THREE.DoubleSide;

/** How long the ring takes to roll out, in seconds. */
const RING_SECONDS = 0.95;

export function ringShows(since: number): boolean {
  return since < RING_SECONDS;
}

/** The ring an attune sends out along the ground: a bright front with its
 * wake behind it, slowing and thinning as it goes. */
export const ringMaterial = lightMaterial(
  /* glsl */ `
    varying vec2 vAt;
    void main() {
      vAt = position.xz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  /* glsl */ `
    varying vec2 vAt;
    void main() {
      float left = max(0.0, 1.0 - uSince / ${RING_SECONDS.toFixed(2)});
      float front = mix(${RING_REACH.toFixed(1)}, ${(FOOT_R * 0.8).toFixed(2)}, left * left * left);
      float behind = front - length(vAt);
      float edge = smoothstep(0.0, 0.12, behind) * (1.0 - smoothstep(0.25, 0.6, behind));
      float wake = step(0.0, behind) * max(0.0, 1.0 - behind / 2.6);
      float a = (edge * 0.7 + wake * wake * 0.4) * left;
      gl_FragColor = vec4(mix(uLit, uHot, 0.3) * a, 1.0);
      #include <colorspace_fragment>
    }
  `,
);
