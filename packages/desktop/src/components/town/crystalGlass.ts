import { GLASS_ORDER } from "@herzies/shared/gl";
import * as THREE from "three";
import { ambient } from "./ambient";
import { crystalNow, OVER_PLAYER_GLSL } from "./crystalLight";
import { CRYSTAL_H, CRYSTAL_R, DIM, HOT, LIT } from "./crystalModel";

// The big crystal's glass (see Crystal.tsx): clear, cut, and aqua. Nothing's
// drawn twice for it: only its near facets are drawn, and each pixel works
// out for itself where a look through the glass comes out at the back, which
// facet and how close to an edge, and lays the far side, the light inside
// and the near side over what's behind the crystal, in that order.

/** How much a look bends going into the glass: enough that the far edges
 * jump from one near facet to the next, as they do in cut glass. */
const BEND = 1.16;
/** How wide the edges' bright lines are, near and far, of the crystal's
 * half-width. Never thinner than a pixel. */
const NEAR_EDGE = 0.024;
const FAR_EDGE = 0.02;
/** How much the glass thins where the player's right behind it. */
const THINS = 0.68;

/** Drawn after everything else you can see through (water, smoke, clouds):
 * all of it lies behind the crystal, or as good as. */
const AFTER_WORLD = 1;
/** And after see-through herzies, when the player's behind the crystal:
 * they'd be drawn on top of it otherwise. */
const AFTER_HERZIES = GLASS_ORDER + 2;

/** When the crystal's drawn, with the player beyond it or not. */
export function crystalOrder(playerBehind: boolean): number {
  return playerBehind ? AFTER_HERZIES : AFTER_WORLD;
}

/** Half its width, height and depth, as GLSL. Divided by it, the crystal is
 * where |x| + |y| + |z| is 1 at most, and on a facet each of the three says
 * how far the edge opposite that corner is: 0 on the edge itself. */
const HALF_GLSL = `vec3(${CRYSTAL_R.toFixed(4)}, ${CRYSTAL_H.toFixed(4)}, ${CRYSTAL_R.toFixed(4)})`;

/** How far in from its edges the crystal casts a shadow. */
const SHADOW_EDGE = 0.11;

/** What glass casts: its edges, softly, with the light let through between
 * them. */
function edgesOnly<M extends THREE.Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", "varying vec3 vCorners;\nvoid main() {")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>\nvCorners = position / ${HALF_GLSL};`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      "void main() {",
      `varying vec3 vCorners;
void main() {
  vec3 off = abs( vCorners );
  if ( min( off.x, min( off.y, off.z ) ) > ${SHADOW_EDGE} ) discard;`,
    );
  };
  material.customProgramCacheKey = () => "crystal-edges";
  return material;
}
/** By the sun, and by a lamp. */
export const glassShadow = edgesOnly(
  new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }),
);
export const glassLampShadow = edgesOnly(new THREE.MeshDistanceMaterial());

/** The big crystal's glass, on CRYSTAL_GEOMETRY. */
export const clearGlassMaterial = new THREE.ShaderMaterial({
  uniforms: {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    uPulse: crystalNow.uPulse,
    uCharge: crystalNow.uGlass,
    uBurst: crystalNow.uFlash,
    uNight: ambient.uNight,
    uSun: ambient.uSun,
    uPlayerView: ambient.uPlayerView,
    uDim: { value: DIM },
    uLit: { value: LIT },
    uHot: { value: HOT },
  },
  vertexShader: /* glsl */ `
    #include <common>
    #include <fog_pars_vertex>
    // In the shape's own space: where on it, from where it's seen, and
    // which way the facet faces.
    varying vec3 vAt;
    varying vec3 vEye;
    varying vec3 vFacing;
    varying vec3 vNormal;
    varying vec3 vSeen;
    void main() {
      vAt = position;
      vEye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vFacing = normal;
      vNormal = normalize(normalMatrix * normal);
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      vSeen = mvPosition.xyz;
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }
  `,
  fragmentShader: /* glsl */ `
    #include <common>
    #include <fog_pars_fragment>
    uniform float uPulse;
    uniform float uCharge;
    uniform float uBurst;
    uniform float uNight;
    uniform vec3 uSun;
    ${OVER_PLAYER_GLSL}
    uniform vec3 uDim;
    uniform vec3 uLit;
    uniform vec3 uHot;
    uniform mat3 normalMatrix;
    varying vec3 vAt;
    varying vec3 vEye;
    varying vec3 vFacing;
    varying vec3 vNormal;
    varying vec3 vSeen;

    const vec3 HALF = ${HALF_GLSL};
    const vec3 KEY = vec3(0.39, 0.78, 0.49);

    // How bright a line along the nearest edge is here, 0 to 1: fainter
    // where it'd be thinner than a pixel, or far off it would be all lines.
    float edgeLine(vec3 at, vec3 perPixel, float width) {
      vec3 wide = max(width * vec3(1.0, 0.6, 1.0), perPixel);
      vec3 line = 1.0 - smoothstep(wide * 0.6, wide * 1.4, abs(at));
      line *= sqrt(min(vec3(1.0), width / max(perPixel, 1e-5)));
      return max(line.x, max(line.y, line.z));
    }

    // Lays a see-through colour over what's there already.
    void over(inout vec4 glass, vec3 color, float a) {
      glass.rgb = mix(glass.rgb, color, a);
      glass.a = mix(glass.a, 1.0, a);
    }

    void main() {
      float fill = clamp(uCharge, 0.0, 1.0);
      float full = clamp(uCharge - 1.0, 0.0, 1.0);
      float pulse = 0.5 + 0.5 * sin(uPulse);
      vec3 base = mix(uDim, uLit, fill);
      vec3 edge = mix(mix(uDim, uLit, 0.6 + 0.4 * fill), uHot, 0.15 + 0.4 * fill);

      // Through the glass to where the look comes out: past the nearest of
      // the facets it's heading for.
      vec3 facing = normalize(vFacing);
      vec3 into = refract(normalize(vAt - vEye), facing, 1.0 / ${BEND.toFixed(2)});
      vec3 from = vAt / HALF;
      vec3 along = into / HALF;
      float through = 1e3;
      vec3 farSide = vec3(1.0);
      for (int i = 0; i < 8; i++) {
        vec3 side = vec3((i & 1) * 2 - 1, (i & 2) - 1, (i & 4) / 2 - 1);
        float toward = dot(side, along);
        if (toward < 1e-4) continue;
        float t = max(0.0, 1.0 - dot(side, from)) / toward;
        if (t < through) {
          through = t;
          farSide = side;
        }
      }
      vec3 leaving = from + along * through;
      float thick = through / HALF.x;

      vec4 glass = vec4(0.0);

      // The far side: each facet its own shade, and the edges between them.
      vec3 farFacing = normalize(normalMatrix * (farSide / HALF));
      float farShade = 0.5 + 0.5 * dot(farFacing, KEY);
      over(glass, base * mix(0.15, 1.35, farShade), 0.18 + 0.24 * farShade);
      over(glass, edge, edgeLine(leaving, fwidth(leaving), ${FAR_EDGE.toFixed(3)}) * (0.26 + 0.2 * fill));

      // The glass itself, more of it the thicker it is; and the light
      // gathered in the middle of it.
      over(glass, base * 0.8, 1.0 - exp(-thick * (0.28 + 0.06 * fill)));
      float past = length(cross(from, along)) / length(along);
      float core = exp(-past * past * 9.0);
      over(glass, mix(uLit, uHot, 0.25 * core), core * fill * (0.26 + 0.12 * pulse));

      // The near side: its facets lit as a solid crystal's would be, the lit
      // ones the more solid, and brighter the more edge-on they are.
      float facet = max(0.0, dot(vNormal, KEY));
      vec3 view = normalize(-vSeen);
      float rim = pow(1.0 - max(0.0, dot(vNormal, view)), 2.0);
      float band = smoothstep(-0.8, 0.8, vAt.y);
      vec3 near = base * (0.3 + 0.9 * facet) + uLit * fill * band * (0.1 + 0.2 * pulse);
      over(glass, near, 0.28 + 0.28 * facet);
      // Overcharged, white light climbs through it in slow waves.
      float wave = 0.5 + 0.5 * sin(uPulse * 1.4 - vAt.y * 7.0 + farShade * 3.0);
      over(glass, mix(uLit, uHot, 0.15 + 0.65 * wave), full * (0.25 + 0.55 * wave * wave));
      over(glass, edge, rim * (0.4 + 0.25 * fill));
      // A facet turned to throw the sun (or the moon) at you flashes.
      vec3 sun = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
      float glint = pow(max(0.0, dot(reflect(-sun, vNormal), view)), 40.0);
      over(glass, mix(edge, uHot, 0.4), glint * mix(0.6, 0.2, uNight));
      over(glass, edge, edgeLine(from, fwidth(from), ${NEAR_EDGE.toFixed(3)}) * (0.5 + 0.25 * fill));

      // The attune flash.
      over(glass, uHot, smoothstep(0.0, 1.0, uBurst) * 0.97);

      // Thinner over the player, standing behind it.
      glass *= 1.0 - ${THINS.toFixed(2)} * overPlayer(vSeen, 1.0, 3.2);

      // Three blends by the alpha itself: the colour as it is, undimmed.
      gl_FragColor = vec4(glass.rgb / max(glass.a, 1e-3), glass.a);
      #include <colorspace_fragment>
      #include <fog_fragment>
    }
  `,
  fog: true,
  transparent: true,
  depthWrite: false,
});
