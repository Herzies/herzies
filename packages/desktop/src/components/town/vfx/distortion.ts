import { BlendFunction, Effect, EffectAttribute } from "postprocessing";
import * as THREE from "three";
import {
  VOID,
  VOID_LENS_GLSL,
  VOID_LIGHT_GLSL,
  voidEinstein,
  voidHaze,
  voidInScene,
} from "./theVoid";

/**
 * Bending light: how a sound wave shows in the air, the way heat haze and
 * shockwaves do in games — not drawn, but warping what's behind it.
 *
 * It's the usual distortion-buffer technique (Unreal's distortion pass,
 * Unity's): what distorts is drawn, each frame, into a buffer of its own
 * (`distortionScene`, into `DistortionBuffer`) as how far to shift the
 * picture at each pixel — a screen-space offset from the surface's normal,
 * strongest where it's seen edge-on, as a lens bends most at its rim — and
 * how far away it is. Then a pass over the finished frame
 * (`SonicDistortionEffect`) reads the picture shifted by those offsets,
 * splitting the colours a little along them (chromatic aberration), but
 * only where the wave is nearer than what's behind it, so a dummy or a
 * tree in front of a wave hides it.
 *
 * Overlapping waves add up their offsets and keep the nearest depth (the
 * buffer's alpha blends by min).
 *
 * The Void (vfx/theVoid.ts) bends the light in the same pass, but isn't
 * drawn into the buffer: it's one lens with a formula, so the pass works
 * its offset out at each pixel, and draws the hole's own light over what
 * it bent.
 */

/** What goes in the distortion buffer. Drawn with the scene's camera. */
export const distortionScene = new THREE.Scene();
distortionScene.matrixWorldAutoUpdate = true;

/** View distance is stored over this, in the buffer's alpha (half floats:
 * a few centimetres' precision across the island). */
export const DEPTH_RANGE = 400;

/** How strongly the waves bend light, in screen fractions at full strength.
 * Shared by every distortion material, so it can be tuned in one place. */
export const distortionUniforms = {
  uStrength: { value: 0.03 },
  uDepthRange: { value: DEPTH_RANGE },
};

/**
 * A material that draws a surface into the distortion buffer. Instanced:
 * each instance's `aFx.x` is how strong it is right now (0 gone, 1 full);
 * `aFx.y` its own edge falloff, 0 for a closed shape (a sphere: all
 * silhouette), up to 1 to fade a cap's open rim (see `capFade`).
 */
export function distortionMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: distortionUniforms,
    vertexShader: /* glsl */ `
      uniform float uDepthRange;
      attribute vec2 aFx;
      varying vec3 vNormalView;
      varying float vStrength;
      varying float vDepth;
      varying float vRim;
      void main() {
        vec4 world = instanceMatrix * vec4(position, 1.0);
        vec4 view = modelViewMatrix * world;
        vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal);
        vStrength = aFx.x;
        // A cap's open edge (its uv.y runs 1 at the apex to 0 at the rim,
        // see capGeometry): faded by aFx.y.
        vRim = mix(1.0, smoothstep(0.0, 0.45, uv.y), aFx.y);
        vDepth = -view.z / uDepthRange;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      varying vec3 vNormalView;
      varying float vStrength;
      varying float vDepth;
      varying float vRim;
      void main() {
        vec3 n = normalize(vNormalView) * (gl_FrontFacing ? 1.0 : -1.0);
        // Edge-on bends most: a lens's rim.
        float edge = 1.0 - abs(n.z);
        // A thin crest, like a ripple's, not a glass ball: strongest in a
        // band toward the rim.
        float k = vStrength * vRim * pow(edge, 1.6);
        vec2 offset = n.xy * k * uStrength;
        gl_FragColor = vec4(offset, k, vDepth);
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.MinEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneFactor,
  });
}

/** The buffer the distortion is drawn into: offsets, glow, depth. */
export class DistortionBuffer {
  readonly target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  private readonly clear = new THREE.Color(0, 0, 0);
  private readonly size = new THREE.Vector2();
  private readonly oldClear = new THREE.Color();

  /** Draws whatever's in distortionScene from `camera`, at the screen's
   * drawn size. Returns whether anything was drawn (nothing: the effect can
   * skip its work). */
  render(gl: THREE.WebGLRenderer, camera: THREE.Camera): boolean {
    gl.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.floor(this.size.x));
    const h = Math.max(1, Math.floor(this.size.y));
    if (this.target.width !== w || this.target.height !== h) {
      this.target.setSize(w, h);
    }
    let any = false;
    distortionScene.traverseVisible((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) {
        any ||= (o as THREE.InstancedMesh).count > 0;
      }
    });
    const before = gl.getRenderTarget();
    const alpha = gl.getClearAlpha();
    gl.getClearColor(this.oldClear);
    const autoClear = gl.autoClear;
    gl.setRenderTarget(this.target);
    gl.setClearColor(this.clear, 1);
    gl.autoClear = true;
    if (any) gl.render(distortionScene, camera);
    else gl.clear(true, false, false);
    gl.setRenderTarget(before);
    gl.setClearColor(this.oldClear, alpha);
    gl.autoClear = autoClear;
    return any;
  }

  dispose() {
    this.target.dispose();
  }
}

/** The pass that bends the frame by the distortion buffer. */
export class SonicDistortionEffect extends Effect {
  constructor(buffer: DistortionBuffer) {
    super(
      "SonicDistortion",
      /* glsl */ `
      uniform sampler2D tDistortion;
      uniform float uDepthRange;
      uniform float uChroma;
      uniform float uGlow;
      uniform float uActive;
      uniform float uWarp;
      uniform float uWarpDoor;
      // The Void: whether it's in view; its middle (uv) and view depth
      // (world units); what turns world units in its plane into uv; its
      // radius, Einstein radius and reach (world units) and how far the
      // haze has taken it (0-1); the time, how far it's spun, how awake
      // it is and how hard it's working; its flash; its colour.
      uniform float uVoid;
      uniform vec3 uVoidAt;
      uniform vec2 uVoidScale;
      uniform vec4 uVoidLens;
      uniform vec4 uVoidMood;
      uniform float uVoidFlash;
      uniform vec3 uVoidTint;
      ${VOID_LIGHT_GLSL}
      ${VOID_LENS_GLSL}
      // How much of the Void's bending something at view depth d takes:
      // all of it behind the hole, none in front (light from in front
      // never passes it), eased so the ground doesn't tear where it
      // crosses under.
      float voidBehind(float d) {
        return smoothstep(uVoidAt.z - ${VOID.soft.toFixed(2)}, uVoidAt.z, d);
      }
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        if (uWarp > 0.0 && uWarpDoor > 0.5) {
          // Stepping through a door: the dark closes in from the edges,
          // as into a doorway's shadow, until there's nothing but dark.
          float r = length((uv - 0.5) * vec2(1.25, 1.0));
          float shade = max(smoothstep(0.15, 0.95, uWarp), smoothstep(0.95 - uWarp, 1.15 - uWarp, r));
          outputColor = vec4(mix(inputColor.rgb, vec3(0.02, 0.015, 0.03), shade), inputColor.a);
          return;
        }
        if (uWarp > 0.0) {
          // Stepping through a portal: the whole view swirls in on itself
          // and whites out.
          vec2 c = uv - 0.5;
          float r = length(c);
          float turn = uWarp * 5.0 * (1.0 - smoothstep(0.0, 0.75, r));
          float cs = cos(turn), sn = sin(turn);
          c = mat2(cs, -sn, sn, cs) * c * (1.0 - uWarp * 0.35);
          vec2 w = c + 0.5;
          vec2 split = c * uWarp * 0.04;
          vec3 color = vec3(
            texture2D(inputBuffer, w + split).r,
            texture2D(inputBuffer, w).g,
            texture2D(inputBuffer, w - split).b
          );
          vec3 white = vec3(0.93, 0.88, 1.0);
          color = mix(color, white, smoothstep(0.55, 1.0, uWarp));
          outputColor = vec4(color, inputColor.a);
          return;
        }
        float sceneDepth = -getViewZ(depth);
        // How far to move where this pixel's light is read from, how far
        // its colours part along that, and what's added on top.
        vec2 offset = vec2(0.0);
        vec2 split = vec2(0.0);
        float glow = 0.0;
        vec4 hole = vec4(0.0);
        if (uVoid > 0.5) {
          vec2 p = (uv - uVoidAt.xy) / uVoidScale;
          float r = length(p);
          if (r < uVoidLens.z) {
            if (r > uVoidLens.x * 0.9) {
              vec2 bend = voidBend(p, r, uVoidLens.y, uVoidLens.z, uVoidScale);
              // Bent only if what's here is behind the hole, and what
              // would show instead is too: nothing in front is dragged
              // into the ring.
              float k = voidBehind(sceneDepth);
              k = min(k, voidBehind(-getViewZ(readDepth(uv + bend * k))));
              offset += bend * k;
              split += bend * k * ${VOID.chroma.toFixed(3)};
            }
            // Its own light, unless something stands in front of it;
            // paler the further off it is, as everything is in the haze.
            // Not the dark itself: that hides what's behind it from any
            // distance.
            float open = smoothstep(uVoidAt.z - 0.15, uVoidAt.z - 0.05, sceneDepth);
            vec2 q = p / uVoidLens.x;
            vec4 lit = voidLight(q, uVoidMood.x, uVoidMood.y, uVoidMood.z, uVoidMood.w, uVoidTint, uVoidFlash)
              * (1.0 - uVoidLens.w);
            hole = vec4(lit.rgb, max(lit.a, voidCore(length(q)))) * open;
          }
        }
        if (uActive > 0.5) {
          vec4 d = texture2D(tDistortion, uv);
          // Only where the wave is in front of what's there.
          float scene = sceneDepth / uDepthRange;
          float seen = 1.0 - smoothstep(scene - 0.0004, scene + 0.0004, d.a);
          offset += d.xy * seen;
          // The colours part along the bend.
          split += d.xy * seen * uChroma;
          // A faint brightening along the crest.
          glow = d.b * seen * uGlow;
        }
        vec3 color = inputColor.rgb;
        if (dot(offset, offset) > 1e-10) {
          color = vec3(
            texture2D(inputBuffer, uv + offset + split).r,
            texture2D(inputBuffer, uv + offset).g,
            texture2D(inputBuffer, uv + offset - split).b
          );
        }
        color += glow;
        color = color * (1.0 - hole.a) + hole.rgb;
        outputColor = vec4(color, max(inputColor.a, hole.a));
      }
    `,
      {
        attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map<string, THREE.Uniform>([
          ["tDistortion", new THREE.Uniform(buffer.target.texture)],
          ["uDepthRange", new THREE.Uniform(DEPTH_RANGE)],
          ["uChroma", new THREE.Uniform(0.55)],
          ["uGlow", new THREE.Uniform(0.035)],
          ["uActive", new THREE.Uniform(0)],
          ["uWarp", new THREE.Uniform(0)],
          ["uWarpDoor", new THREE.Uniform(0)],
          ["uVoid", new THREE.Uniform(0)],
          ["uVoidAt", new THREE.Uniform(new THREE.Vector3())],
          ["uVoidScale", new THREE.Uniform(new THREE.Vector2(1, 1))],
          ["uVoidLens", new THREE.Uniform(new THREE.Vector4(1, 1, 1, 0))],
          ["uVoidMood", new THREE.Uniform(new THREE.Vector4())],
          ["uVoidFlash", new THREE.Uniform(0)],
          ["uVoidTint", new THREE.Uniform(new THREE.Color())],
        ]),
      },
    );
  }

  private readonly inView = new THREE.Vector3();

  /**
   * The Void, for this frame (see voidInScene): where it is on screen from
   * `camera`, how far its bending reaches for how awake it is, and its
   * mood. Off (nothing drawn, nothing bent) when there's none, or it's
   * behind the camera or out of the frame.
   */
  setVoid(camera: THREE.Camera): void {
    const u = this.uniforms;
    const on = u.get("uVoid") as THREE.Uniform<number>;
    on.value = 0;
    if (!voidInScene.on) return;
    // As it'll be drawn from: the rig has moved the camera this frame.
    camera.updateMatrixWorld();
    const v = this.inView
      .copy(voidInScene.center)
      .applyMatrix4(camera.matrixWorldInverse);
    const depth = -v.z;
    const { mood } = voidInScene;
    const radius = VOID.radius * mood.size;
    const reach = radius * VOID.reach;
    // Too near to be a disc in front of the camera, or behind it.
    if (depth < radius * 2) return;
    const p = camera.projectionMatrix.elements;
    // World units in its plane to uv: half the projection's scale, over
    // how far off it is.
    const sx = p[0] / (2 * depth);
    const sy = p[5] / (2 * depth);
    v.applyMatrix4(camera.projectionMatrix);
    const x = v.x * 0.5 + 0.5;
    const y = v.y * 0.5 + 0.5;
    if (
      x < -reach * sx ||
      x > 1 + reach * sx ||
      y < -reach * sy ||
      y > 1 + reach * sy
    )
      return;
    on.value = 1;
    (u.get("uVoidAt") as THREE.Uniform<THREE.Vector3>).value.set(x, y, depth);
    (u.get("uVoidScale") as THREE.Uniform<THREE.Vector2>).value.set(sx, sy);
    (u.get("uVoidLens") as THREE.Uniform<THREE.Vector4>).value.set(
      radius,
      voidEinstein(voidInScene.wake, mood.work) * mood.size,
      reach,
      voidHaze(depth),
    );
    (u.get("uVoidMood") as THREE.Uniform<THREE.Vector4>).value.set(
      voidInScene.time,
      voidInScene.spin,
      voidInScene.wake,
      mood.work,
    );
    (u.get("uVoidFlash") as THREE.Uniform<number>).value = mood.flash;
    (u.get("uVoidTint") as THREE.Uniform<THREE.Color>).value.copy(mood.tint);
  }

  /** Whether the Void is in this frame (there's light to bend). */
  get voidInView(): boolean {
    return (this.uniforms.get("uVoid") as THREE.Uniform<number>).value > 0.5;
  }

  /** How far through stepping through a portal, 0–1 (see warp). */
  set warp(k: number) {
    (this.uniforms.get("uWarp") as THREE.Uniform).value = k;
  }

  /** Whether that's through a door: darkening, not swirling. */
  set warpDoor(on: boolean) {
    (this.uniforms.get("uWarpDoor") as THREE.Uniform).value = on ? 1 : 0;
  }

  /** Whether there's anything to bend this frame. */
  set active(on: boolean) {
    (this.uniforms.get("uActive") as THREE.Uniform).value = on ? 1 : 0;
  }
}
