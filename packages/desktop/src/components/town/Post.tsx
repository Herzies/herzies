import { useFrame, useThree } from "@react-three/fiber";
import { EffectComposer, N8AO } from "@react-three/postprocessing";
import {
  type ComponentProps,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { ambient } from "./ambient";
import { townLook } from "./depth";
import { homeMode, markWorldSettled } from "./homeMode";
import { skyUniforms } from "./Islands";
import { SUPERSAMPLE, townSupersample, useTownSupersample } from "./pixelSize";
import { warp, warpAmount } from "./portal";
import { DistortionBuffer, SonicDistortionEffect } from "./vfx/distortion";
import { HomeFadeEffect } from "./vfx/homeFade";
import { LookEffect } from "./vfx/look";
import { RainOverlayEffect } from "./vfx/rainOverlay";
import { voidInScene } from "./vfx/theVoid";
import { WEATHER_ON } from "./weather";

/** How many frames the world's drawn, unseen, to warm it (see Post). */
const WARM_FRAMES = 3;
/** How often (seconds) the world's looked at to see whether it's grown. */
const WARM_CHECK_SECONDS = 1.5;
/** Out in the world at launch (rather than at Home), the loading screen
 * lifts once this many frames in a row have been drawn without a stall:
 * past the first ones, which upload (and compile what couldn't be ahead). */
const SETTLE_STEADY_FRAMES = 5;
/** A frame that takes longer than this (seconds) is a stall. */
const STALL_SECONDS = 0.04;
/** ...or once this many have been drawn, however they went: a machine
 * that never draws the world that steadily still gets in. */
const WORLD_SETTLE_FRAMES = 30;

/** How dark the occlusion gets by day. */
const DAY_AO = 1.5;
/** How much of it is left at night: the lamps light the corners, and dark
 * on dark only muddies them. */
const NIGHT_AO = 0.35;
/** How dark the frame's corners go (see vfx/look.ts). */
const VIGNETTE = 0.22;

type AOPass = NonNullable<
  Extract<ComponentProps<typeof N8AO>["ref"], { current: unknown }>["current"]
>;

/**
 * What's done to the finished frame:
 *
 * - Ambient occlusion (`ao`): contact shade where walls meet the ground and
 *   things sit on it, so they read as standing on the island rather than
 *   hovering over it — screen-space (N8AO), one pass at the Town's own low
 *   resolution. Kept to a small, world-sized radius, and fading with
 *   distance so the haze stays the sky's colour.
 * - Distortion (`distort`): sound waves and portals bending the light
 *   behind them (see vfx/distortion.ts), and the Void bending the light
 *   of everything round it, its own light drawn over that (vfx/theVoid.ts).
 * - Home's fade: the world going see-through on the way Home (see
 *   homeMode, vfx/homeFade.ts). Settled at Home there's no world to draw
 *   at all: the composer stands down, and HomeLayer draws what's left.
 *
 * The composer draws the scene off-screen, where three leaves tone mapping
 * out; the materials do it themselves meanwhile (see depth.ts), so the
 * fog and sky come out exactly as they do without it.
 */
export function Post({
  ao,
  distort,
  hold = false,
}: {
  ao: boolean;
  distort: boolean;
  /** Nothing's drawn yet: the world's shaders are still compiling (see
   * TownCanvas). Drawn before they're ready, each stops the frame to
   * finish, one after another. */
  hold?: boolean;
}) {
  const aoPass = useRef<AOPass>(null);
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  // Supersampled, the composer's buffers are twice the Town's resolution:
  // the occlusion's drawn at half that, the Town's own, as it is without.
  const supersample = useTownSupersample();
  const buffer = useMemo(() => new DistortionBuffer(), []);
  const effect = useMemo(() => new SonicDistortionEffect(buffer), [buffer]);
  const fade = useMemo(() => new HomeFadeEffect(), []);
  const look = useMemo(() => new LookEffect(), []);
  const rainFx = useMemo(() => new RainOverlayEffect(), []);
  useEffect(
    () => () => {
      effect.dispose();
      buffer.dispose();
      fade.dispose();
      look.dispose();
      rainFx.dispose();
    },
    [effect, buffer, fade, look, rainFx],
  );
  const scene = useThree((s) => s.scene);
  // Settled at Home: nothing of the world left to draw.
  const [atHome, setAtHome] = useState(homeMode.full);
  /**
   * The app opens on Home, where the world isn't drawn: so the first walk
   * out would compile every shader the world and this composer use, all in
   * the first frame of the swing, and stutter through it. Instead they're
   * compiled in the background while Home sits there (compileAsync, which
   * doesn't stall a frame), then the world's drawn for a couple of frames
   * under Home (faded to nothing, and cleared by HomeLayer: unseen) to
   * upload its textures and shadows and size the composer's buffers.
   */
  const warm = useRef({
    state: "cold" as "cold" | "compiling" | "drawing" | "warm",
    frames: 0,
    /** How many things were in the world when it was last warmed: the
     * world loads in pieces (the island, its physics, who's about), and
     * each new piece is warmed in turn. */
    things: -1,
    /** Seconds until it's next counted. */
    countIn: 0,
    /** Frames drawn out in the world (not at Home). */
    worldFrames: 0,
    /** How many of them in a row, up to now, went without a stall. */
    steady: 0,
  });
  useEffect(() => {
    townLook.z = 1;
    return () => {
      townLook.z = 0;
    };
  }, []);
  // The Void is this pass's to draw while it's here (see TheVoid).
  useEffect(() => {
    voidInScene.drawn = distort;
    return () => {
      voidInScene.drawn = false;
    };
  }, [distort]);
  // Before the composer draws (it draws at priority 1).
  useFrame((_, delta) => {
    const w = warm.current;
    const settled = homeMode.full;
    // Out in the world (where the app opens), there's no Home to warm it
    // under: it's drawn for real, so the app's loading screen goes once
    // it's drawing steadily. `delta` is what the frame before this took.
    if (!settled && !hold) {
      w.worldFrames++;
      w.steady = w.worldFrames > 1 && delta < STALL_SECONDS ? w.steady + 1 : 0;
      if (
        w.steady === SETTLE_STEADY_FRAMES ||
        w.worldFrames === WORLD_SETTLE_FRAMES
      )
        markWorldSettled();
    }
    // Now and then, settled at Home: has the world grown since?
    if (settled && w.state !== "compiling" && w.state !== "drawing") {
      w.countIn -= delta;
      if (w.countIn <= 0) {
        w.countIn = WARM_CHECK_SECONDS;
        let things = 0;
        scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints)
            things++;
        });
        if (things !== w.things) {
          w.things = things;
          w.state = "cold";
        } else if (w.state === "warm") {
          // Warm, and nothing new since the last count: the app's loading
          // screen can go.
          markWorldSettled();
        }
      }
    }
    // (Held: the world's own compiling comes first.)
    if (settled && w.state === "cold" && !hold) {
      w.state = "compiling";
      // As the composer draws it: off-screen, in half floats (three builds
      // a shader per kind of target), not to the screen.
      const target = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
      });
      const before = gl.getRenderTarget();
      gl.setRenderTarget(target);
      const compiled = gl.compileAsync(scene, camera);
      gl.setRenderTarget(before);
      compiled
        .catch(() => {})
        .finally(() => {
          target.dispose();
          w.state = "drawing";
          w.frames = WARM_FRAMES;
        });
    }
    // Drawing the world under Home a moment, to warm it (see above).
    const warming = w.state === "drawing";
    if (warming && --w.frames <= 0) w.state = "warm";
    const full = settled && !warming;
    if (full !== atHome) setAtHome(full);
    if (full || hold) return;
    if (aoPass.current) {
      const night = ambient.uNight.value;
      // Gone first on the way Home: the herzie drawn again over the fading
      // world has none, and must match the one under it.
      aoPass.current.configuration.intensity =
        DAY_AO * (1 - night * (1 - NIGHT_AO)) * (1 - homeMode.aoFade);
    }
    if (distort) {
      effect.active = buffer.render(gl, camera);
      effect.setVoid(camera);
      effect.warp = warpAmount();
      effect.warpDoor = warp.door;
    }
    fade.fade = homeMode.worldFade;
    // The golden hour: the sun up but low, and no rain to grey it.
    const sunY = skyUniforms.uSunDir.value.y;
    const low =
      THREE.MathUtils.smoothstep(sunY, -0.02, 0.08) *
      (1 - THREE.MathUtils.smoothstep(sunY, 0.12, 0.4));
    look.warm = low * (1 - ambient.uRain.value) * 0.8;
    // The falling rain, in the Town's own pixels (supersampling taken out)
    // and leaning with the wind across the view.
    const right = camera.matrixWorld.elements;
    const wind = ambient.uWindDir.value;
    rainFx.set(
      ambient.uTime.value,
      ambient.uRain.value,
      0.08 + (wind.x * right[0] + wind.y * right[2]) * 0.18,
      townSupersample() ? SUPERSAMPLE : 1,
      ambient.uLight.value,
    );
    // Lighter on the way Home, where the herzie fills the frame.
    look.vignette = VIGNETTE * (1 - homeMode.aoFade);
  });
  return (
    <EffectComposer multisampling={0} enabled={!atHome && !hold}>
      {ao && (
        <N8AO
          ref={aoPass}
          quality="performance"
          halfRes={supersample}
          aoRadius={1.2}
          distanceFalloff={0.4}
          intensity={DAY_AO}
          color="black"
        />
      )}
      {distort && <primitive object={effect} dispose={null} />}
      {WEATHER_ON && <primitive object={rainFx} dispose={null} />}
      <primitive object={look} dispose={null} />
      <primitive object={fade} dispose={null} />
    </EffectComposer>
  );
}
