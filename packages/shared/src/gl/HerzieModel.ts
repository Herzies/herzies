import * as THREE from "three";
import {
  buildCloakRig,
  CLOAK_SUBSTEP,
  type CloakColliders,
  type CloakConfig,
  type CloakGear,
  type CloakRig,
  type CloakSim,
  type V3 as CloakV3,
  carryCloak,
  cloakNormals,
  cloakSurface,
  createCloakSim,
  isCloakSettled,
  pushOutOfColliders,
  resetCloak,
  settleCloak,
  stepCloak,
  tuckUnderGear,
} from "../cloak-physics.js";
import {
  CLOTH_FINISH,
  type CloakStyle,
  cloakBodyOf,
  cloakColliderParts,
  cloakColliders,
  cloakStyleFor,
} from "../cloaks.js";
import type { CreatureParams } from "../creature-params.js";
import {
  beatPhase,
  buildCreatureModel,
  CAST,
  CAST_ARM,
  CATCH_SECONDS,
  type CastStyle,
  CREATURE_FRAME_HEIGHT,
  type CreatureModel,
  type CreatureMotion,
  castHand,
  castWeight,
  creaturePoseOffsets,
  creatureSeatDrop,
  DANCE_BEAT_FRAMES,
  DANCE_LOOP_FRAMES,
  danceHopLift,
  dangledAxis,
  type HaloProp,
  HELD_ARM,
  HUSH,
  hasDangleEquipped,
  hasTranslucentSkin,
  hasTweedSkin,
  hasWaterSkin,
  heldPoses,
  heldSwing,
  hushBody,
  LAY_ANGLE,
  MIC_DROP_RELEASE,
  type PoseEmote,
  primitiveShading,
  SLAM,
  type Sphere,
  schemeShades,
  schemeSpan,
  slamBody,
  WAVE_ARM,
  WAVE_HOLD,
  WAVE_SWING_PHASE,
} from "../creature-renderer.js";
import {
  createDangleSim,
  type DangleConfig,
  type DangleSim,
  type DangleState,
  DEFAULT_DANGLE_CONFIG,
  dangleState,
  isDangleSettled,
  stepDangle,
} from "../dangle-physics.js";
import { CHEER_SECONDS, EMOTE_SECONDS, MIC_DROP_SECONDS } from "../emotes.js";
import { type Equipped, ITEM_SETS, isSetFullyEquipped } from "../items.js";
import {
  createThreadSim,
  DEFAULT_THREAD_CONFIG,
  isThreadSettled,
  stepThreadSim,
  type ThreadConfig,
  type ThreadRig,
  type ThreadSim,
  threadSway,
} from "../thread-physics.js";
import {
  createTieSim,
  DEFAULT_TIE_CONFIG,
  isTieSettled,
  stepTieSim,
  type TieConfig,
  type TieRig,
  type TieSim,
} from "../tie-physics.js";
import {
  createWaterSim,
  DEFAULT_WATER_CONFIG,
  levelFor,
  reframeWater,
  stepWater,
  volumeBelow,
  type WaterConfig,
  type WaterInput,
  type WaterSim,
  type WaterSurface,
  waterSurface,
} from "../water-physics.js";
import {
  type AnimationState,
  IDLE_FPS,
  newAnimationState,
  stepAnimation,
} from "./animation.js";
import {
  type CatHost,
  type CatProp,
  catHasCaught,
  catOnProp,
  catToHome,
  REST_SIT,
} from "./cat.js";
import {
  type CompanionHost,
  type CompanionState,
  newCompanionState,
  seededRandom,
  stepCompanion,
} from "./companion.js";
import { Halo, haloReach } from "./halo.js";
import {
  GLASS_ORDER,
  GLASS_PREPASS_ORDER,
  GLASS_SOLID_ORDER,
  glassDepthMaterial,
  glassShadowMaterial,
  type HerzieLighting,
  herzieMaterial,
  ledMaterial,
  MAX_WATER_PARTS,
  type SchemeUniforms,
  setRestPlace,
  type WaterUniforms,
  waterClock,
  waterUniforms,
} from "./herzieMaterial.js";
import { PipeSmoke } from "./pipeSmoke.js";
import {
  buildPropModel,
  disposeProp,
  foldHandle,
  propBodyBox,
  type TieRibbon,
} from "./props.js";
import { settleDog } from "./robodog.js";
import { SetShimmer } from "./setShimmer.js";
import { ShoeSparkles } from "./shoeSparkles.js";
import {
  GHOST_SURGE,
  newSurgeState,
  SPIRIT_SURGE,
  type SurgeState,
  type SurgeTuning,
  stepSurge,
} from "./surge.js";
import {
  isWalkingSpirit,
  newWalker,
  poseWalker,
  stepWalker,
  type Walker,
  walking,
} from "./walker.js";
import { WINGS_ITEM_ID, Wings } from "./wings.js";

/** Which herzie, and dressed how. */
export type HerzieLook = {
  /** The render seed: a herzie's friend code, or an NPC's own seed. */
  seed: string;
  stage: number;
  equipped?: Equipped;
  /** Hand-set params instead of the seed's (the boss). */
  params?: CreatureParams;
  /** A herzie's own body, rolled from a seed it was sent without (what the
   * website gets, see TownLook): drawn like any herzie's, unlike `params`. */
  body?: CreatureParams;
};

export type HerzieModelOptions = {
  /** Staggers the idle loop, so a crowd doesn't breathe in unison. */
  seed?: number;
  /** Default: studioLighting. The Town passes its day cycle's. */
  lighting?: HerzieLighting;
  /** The grid props at the frame's edge (a floating pet, the boombox) are
   * placed against: the one the old renderer drew this herzie on, so they
   * keep their spot. Default 64 x 64 (the Town's). */
  layoutCols?: number;
  layoutRows?: number;
  /** Keep ground props (the boombox) and floating companions (a spirit, a
   * pet) where the old renderer put them, turned this far (0: as it drew
   * them, unturned — any other turn swings the corner props toward or away
   * from the camera, one side nearer than the other), instead of turning
   * with the herzie: a herzie spun on its own stage, not one walking about.
   * Default: they go with it (the Town). */
  anchorScenery?: number;
  /** Starts with its class gear already drawn (and `armed`), rather than
   * drawing it off its back on the first frames. */
  armed?: boolean;
  /** Its ground props (the boombox) stand still where they were put rather
   * than turning and breathing with the herzie: set down round it, facing
   * the way `setAccessoryHeading` says, while the herzie turns on its own
   * (the Town's Home, where a drag spins the herzie). Everything else goes
   * with the herzie as ever. */
  anchorGround?: boolean;
};

/** The old renderer's dance loop: 65ms a frame. */
const DANCE_FPS = 1000 / 65;
/** Seconds of the dance between beats at its own pace (390 ms). */
const DANCE_BEAT_S = DANCE_BEAT_FRAMES / DANCE_FPS;
/** A music beat is danced to within these lengths (ms): a slower song's
 * beat is danced in halves, a faster one's every other beat, so the dance
 * never drags or blurs (100–200 BPM). */
const MUSIC_BEAT_MIN_MS = 300;
const MUSIC_BEAT_MAX_MS = 600;
/** How far past either of those (a share of it) a beat being danced may go
 * before it's danced another way. A tempo right at one (100 BPM is) is
 * heard a hair to either side of it from one moment to the next, and would
 * be danced now whole, now in halves. */
const MUSIC_BEAT_SLACK = 0.06;
/** How quickly the dance's beat is pulled onto the music's, per second. */
const MUSIC_BEAT_PULL = 3;

/** The music's beat, to dance on (`HerzieModel.musicBeat`). */
export type MusicBeat = {
  /** A beat's time, `performance.now()` ms. */
  at: number;
  /** A beat's length, ms. */
  ms: number;
};
/** What's heard of the music's beat: the beat; "none", music with no beat
 * to be heard (ambient, or one still being listened for), swayed to calmly
 * rather than danced; or null, the music unheard, danced to at its own
 * pace. */
export type HeardBeat = MusicBeat | "none" | null;
/** How quickly it eases between the dance and the calm sway, per second. */
const CALM_BLEND_RATE = 2;
/** The calm sway's pace, against the dance's own. */
const SWAY_PACE = 0.5;
/** How quickly dancing fades in and out, per second. */
const DANCE_BLEND_RATE = 6;
/** How quickly it sits down and stands up (per second). */
const SIT_BLEND_RATE = 14;
/** A jump: how high it hops, in world units (a herzie is ~4.5 tall), and
 * how long it's off the ground — quick, so it reads as a hop. */
export const JUMP_HEIGHT = 0.85;
export const JUMP_AIR_SECONDS = 0.36;
const JUMP_GRAVITY = (8 * JUMP_HEIGHT) / JUMP_AIR_SECONDS ** 2;
const JUMP_SPEED = (4 * JUMP_HEIGHT) / JUMP_AIR_SECONDS;
/** A press this soon before landing jumps again on touchdown. */
const JUMP_BUFFER_SECONDS = 0.12;
/** The squash it lands with, and how long it takes to spring back. */
const LAND_SQUASH = 0.14;
const LAND_SECONDS = 0.16;
/** How far it stretches at full speed up or down, eased in at takeoff. */
const AIR_STRETCH = 0.1;
const TAKEOFF_SECONDS = 0.05;
/** The armless wave: a hop with a full turn in the air, higher and longer
 * than a jump so the spin reads. */
const SPIN_HOP_HEIGHT = 1.05;
const SPIN_HOP_SECONDS = 0.62;
/** The little hop a herzie with arms but no legs (stage 2) waves with, in
 * seconds into the wave: it crouches as the arm goes up, springs up as the
 * hand reaches the top, and lands with a soft squash. */
const WAVE_HOP = {
  crouchFrom: 0.05,
  takeoff: 0.2,
  air: 0.3,
  height: 0.4,
  crouch: 0.085,
  stretch: 0.075,
  land: 0.1,
  landSeconds: 0.22,
} as const;

/** How long the wave hop takes, crouch to settled. */
const WAVE_HOP_SECONDS = WAVE_HOP.takeoff + WAVE_HOP.air + WAVE_HOP.landSeconds;

/** A dropped mic: how long it lies there before it fades (seconds). */
const MIC_STAY_SECONDS = 10;
/** How long after a mic lands before another can be dropped (it replaces
 * it). */
const MIC_RECAST_SECONDS = 2;
/** Without arms: when (phase) the mic has grown in, and when it drops. */
const MIC_ARMLESS_GROW = 0.17;
const MIC_ARMLESS_RELEASE = 0.3;
/**
 * How far below the mic's origin its lowest part reaches, in mic units, when
 * turned by `q`: the ends of the handle and the ball, each a sphere of its
 * own, in the shape built by buildMic.
 */
const MIC_BALLS: readonly [y: number, radius: number][] = [
  [0.55, 0.25],
  [-1.35, 0.56],
];
/** The turn that tips a level mic (held as `base`) onto both of those: its
 * ball end up, by as much as the ball's radius exceeds the handle end's. */
function micLean(base: THREE.Quaternion): THREE.Quaternion {
  const [[endY, endR], [ballY, ballR]] = MIC_BALLS;
  const tip = Math.asin((ballR - endR) / (endY - ballY));
  const ball = new THREE.Vector3(0, -1, 0).applyQuaternion(base);
  const level = new THREE.Vector3(ball.x, 0, ball.z);
  if (level.lengthSq() < 1e-6) return new THREE.Quaternion();
  level.normalize();
  const rested = level
    .clone()
    .multiplyScalar(Math.cos(tip))
    .add(new THREE.Vector3(0, Math.sin(tip), 0));
  return new THREE.Quaternion().setFromUnitVectors(ball.normalize(), rested);
}
const micPoint = new THREE.Vector3();
function micLowest(q: THREE.Quaternion): number {
  let low = Number.POSITIVE_INFINITY;
  for (const [y, radius] of MIC_BALLS) {
    micPoint.set(0, y, 0).applyQuaternion(q);
    low = Math.min(low, micPoint.y - radius);
  }
  return low;
}

/** The ball's dotted grille: dark dots on a lighter ground, in staggered
 * rows, as a texture. None where there's no canvas (a test). */
function micGrilleTexture(): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#98a0b4";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#07070b";
  const cols = 28;
  const rows = 16;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = ((col + (row % 2 ? 0.5 : 0)) / cols) * canvas.width;
      const y = ((row + 0.5) / rows) * canvas.height;
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  // No mipmaps: the holes stay holes at a distance, not a blur.
  tex.generateMipmaps = false;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** The mic's size against the hand holding it. */
const MIC_SIZE = 1.7;
/** The way the mic's ball points in its own space (the handle is the other
 * way: creature space is upside down). */
const micDown = new THREE.Vector3(0, -1, 0);

/** How long a timed emote (besides the wave) plays, in seconds. */
function timedEmoteSeconds(kind: PoseEmote): number {
  return kind === "cheer" ? CHEER_SECONDS : MIC_DROP_SECONDS;
}

/** The cheer: three quick hops, each higher than the last and all above a
 * normal jump (JUMP_HEIGHT), the last with a full turn. Where in the emote
 * (phase 0..1) they happen, and how high each goes (creature units). */
const CHEER_HOPS = { from: 0.1, span: 0.8, heights: [0.95, 1.1, 1.3] } as const;

/** How far through the cheer's hops `phase` is: which hop (0..2) and how
 * far through it (0..1); null before and after them. */
function cheerHopAt(phase: number): { hop: number; f: number } | null {
  const u = (phase - CHEER_HOPS.from) / CHEER_HOPS.span;
  if (u <= 0 || u >= 1) return null;
  const n = CHEER_HOPS.heights.length;
  return { hop: Math.min(n - 1, Math.floor(u * n)), f: (u * n) % 1 };
}

/** The cheer's hops `phase` (0..1) through it: how high (creature units) and
 * how squashed (positive) or stretched (negative). */
function cheerHop(phase: number): { lift: number; squash: number } {
  const at = cheerHopAt(phase);
  if (!at) return { lift: 0, squash: 0 };
  const { hop, f } = at;
  // Crouched as it lands and as it sets off again, stretched in the air.
  const crouch = 0.08 * (smooth(0.86, 1, f) + (1 - smooth(0, 0.14, f)));
  return {
    lift: CHEER_HOPS.heights[hop] * 4 * f * (1 - f),
    squash:
      crouch -
      0.09 *
        Math.abs(1 - 2 * f) *
        smooth(0.1, 0.25, f) *
        (1 - smooth(0.8, 0.95, f)),
  };
}

/** The turn (radians) the cheer's last hop makes: once round, in the air. */
function cheerSpin(phase: number): number {
  const at = cheerHopAt(phase);
  if (!at || at.hop < CHEER_HOPS.heights.length - 1) return 0;
  return Math.PI * 2 * smooth(0.12, 0.88, at.f);
}

/** The roll back onto its back, as a spring: how stiff and how damped (a bit
 * under critical, so it overshoots and settles); the wind-up before it goes
 * (forward) or gets up (back), how long and how far; and the squash of
 * landing against how fast it lands. */
const LAY_STIFFNESS = 90;
const LAY_DAMPING = 8.5;
const LAY_WINDUP_SECONDS = 0.17;
const LAY_WINDUP_ANGLE = 0.2;
const LAY_WINDUP_UP_ANGLE = LAY_ANGLE - 0.3;
const LAY_IMPACT = 0.06;
const LAY_IMPACT_MAX = 0.16;

/** `axis` turned by `pitch` in the side plane (y-z), as the roll turns the
 * body: positive tips the top forward (-z), negative back. */
function pitchAxis(
  axis: readonly [number, number, number],
  pitch: number,
): [number, number, number] {
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  return [axis[0], axis[1] * c - axis[2] * s, axis[1] * s + axis[2] * c];
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The wave hop `t` seconds into a wave: how high it is (world units) and
 * how squashed (positive) or stretched (negative). */
export function waveHop(t: number): { lift: number; squash: number } {
  const { crouchFrom, takeoff, air } = WAVE_HOP;
  const land = takeoff + air;
  if (t < takeoff) {
    // The crouch, let go just before it leaves the ground.
    const c =
      smooth(crouchFrom, takeoff - 0.04, t) *
      (1 - smooth(takeoff - 0.05, takeoff, t));
    return { lift: 0, squash: WAVE_HOP.crouch * c };
  }
  if (t < land) {
    const u = (t - takeoff) / air;
    // Stretched with its speed, fastest at either end; eased in at takeoff
    // and out before landing, so the shape never snaps.
    const stretch =
      WAVE_HOP.stretch *
      Math.abs(1 - 2 * u) *
      smooth(0, 0.12, u) *
      (1 - smooth(0.82, 1, u));
    return { lift: WAVE_HOP.height * 4 * u * (1 - u), squash: -stretch };
  }
  const u = (t - land) / WAVE_HOP.landSeconds;
  if (u >= 1) return { lift: 0, squash: 0 };
  return {
    lift: 0,
    squash: WAVE_HOP.land * smooth(0, 0.18, u) * (1 - smooth(0.18, 1, u)),
  };
}
/** How long a sonic cast takes, draw to home again, in seconds. The wave
 * leaves the hand CAST.release of the way through. */
export const CAST_SECONDS = 0.4;
/** How soon after cast() the wave leaves the hand, in seconds. */
export const CAST_RELEASE_SECONDS = CAST_SECONDS * CAST.release;
/** A slam (Rimshot) takes longer: a wind-up the length of its cast, the
 * blow at SLAM.release, and the herzie back up after. */
export const SLAM_SECONDS = 1.15;
export const SLAM_RELEASE_SECONDS = SLAM_SECONDS * SLAM.release;
/** A hush (Silencio): its lute drawn in and swept out, bursting at
 * HUSH.release, the end of its wind-up. */
export const HUSH_SECONDS = 0.85;
export const HUSH_RELEASE_SECONDS = HUSH_SECONDS * HUSH.release;
/** How long a blow that lands holds still (see hitstop), in seconds: long
 * enough for the eye to catch the contact, short enough not to drag. */
export const HITSTOP_SECONDS = 0.07;
/** How long it takes to draw its class gear off its back, in seconds:
 * quick — it's what stands between Tab and the first cast. */
export const DRAW_SECONDS = 0.25;
/** How long putting it away takes. Nothing waits on it, so it can be easy. */
export const SHEATHE_SECONDS = 0.35;
/** How long after it stops aiming before it puts its gear away, in seconds:
 * aiming again inside this, it's still in hand. */
export const SHEATHE_DELAY = 0.25;
/** Faster than this (world units/s) between frames, it jumped rather than
 * moved: the threads don't feel it. */
const THREAD_JUMP_SPEED = 60;
/** Time constant (s) its velocity is smoothed over for the threads. */
const THREAD_SMOOTHING = 0.12;
/** Time constant (s) of the cloak's sense of its rise and fall: short, so
 * it floats through a hop and flops on landing (see stepCloak). */
const CLOAK_LIFT_SMOOTHING = 0.04;
/** How long (s) a cloaked herzie's arms take to tuck away from the cloth
 * as a hand reaches back for its gear, and to come back out (reachingOver). */
const ARM_TUCK_IN = 0.05;
const ARM_TUCK_OUT = 0.6;
/** How many drawn points a cloak's particle span is smoothed into
 * (cloakSurface). */
const CLOAK_SMOOTHING = 3;
/** How far the drawn cloth keeps off the body (creature units): under the
 * particles' own margin, so the push only catches what falls between. */
const CLOAK_DRAWN_MARGIN = 0.02;
const GEAR_AXIS = new THREE.Vector3();
/** A cloak's settled drape, by body and cloak: every herzie of a shape
 * shares one, so the Town can build a crowd without settling each. */
const settledCloaks = new Map<
  string,
  { rest: Float32Array; drape: Float32Array }
>();

/** How much a cloak is simulated (see HerzieModel.clothDetail). */
export type ClothDetail = "full" | "half" | "frozen";

/** A herzie with no arms (stage 1) grows a little hand to cast with: this
 * big, as a fraction of its head. */
const POP_HAND = 0.3;

/** World units per creature unit: the renderer's whole frame (at the
 * herzie's centre) is 4.5 world units tall, the size the sprites were. */
export const MODEL_SCALE = 4.5 / CREATURE_FRAME_HEIGHT;

/** Parts anchored beside the herzie rather than on it (see the renderer's
 * isSceneFixed): they don't count toward where it stands or how tall it is. */
const floats = (s: Sphere) => s.part === "spirit" || s.part === "pet";
/** What the old renderer kept still while the herzie turned. */
const sceneFixed = (s: Sphere) => floats(s) || s.part === "ground";

/** For a prop's spheres (see Sphere.prop): placed and posed like the rest,
 * but its model is drawn in their place. */
const UNDRAWN = new THREE.MeshBasicMaterial({ visible: false });
/** Scratch for posing a prop that turns with its part. */
const propAim = new THREE.Vector3();

/** Air between a floating companion and the herzie, in creature units. */
const COMPANION_GAP = 0.15;
/** A surging companion stretches up as it rises and squashes as it sinks
 * (keeping its volume): this much per creature unit a second, at most
 * SURGE_MAX_STRETCH. */
const SURGE_STRETCH = 0.05;
const SURGE_MAX_STRETCH = 0.07;
/** And tips back as it rises (radians per creature unit a second), at most
 * SURGE_MAX_TILT. */
const SURGE_TILT = 0.1;
const SURGE_MAX_TILT = 0.12;

/** How full a water-filled herzie is (a water skin, see hasWaterSkin): its
 * surface, at rest, this far up what its scheme paints. Just under a grown
 * one's eyes. */
const WATER_FILL = 0.6;
/** How its water moves: under the gravity it jumps in. */
const WATER_CONFIG: WaterConfig = {
  ...DEFAULT_WATER_CONFIG,
  gravity: JUMP_GRAVITY,
};

// Geometries are shared between herzies, cached by size, and kept for the
// app's lifetime: there are only a handful of distinct ones.
const UNIT_SPHERE = new THREE.SphereGeometry(1, 20, 14);
const geometries = new Map<string, THREE.BufferGeometry>();
const UP = new THREE.Vector3(0, 1, 0);
const scratch = new THREE.Vector3();
const scratchScale = new THREE.Vector3();
const scratchBox = new THREE.Box3();
/** Scratch for stepWater: the middle of the water; the world's up, x and z
 * as creature space has them; its surface's normal; its space; and what
 * its sim is handed and hands back. */
const waterAt = new THREE.Vector3();
const waterUp = new THREE.Vector3();
const waterX = new THREE.Vector3();
const waterZ = new THREE.Vector3();
const waterNormal = new THREE.Vector3();
const waterSpace = new THREE.Matrix4();
const waterInput: WaterInput = { position: [0, 0, 0], turnRate: 0, radius: 0 };
const waterShown: WaterSurface = {
  slopeX: 0,
  slopeZ: 0,
  dish: 0,
  agitation: 0,
};

/** A string's hash, to seed something by it. */
function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

/**
 * A floating companion that flies about after the herzie on its own (see
 * companion.ts), rather than riding along on it.
 */
type Follower = {
  /** In root space, moved to wherever the companion is in the world. */
  group: THREE.Group;
  /** Turns and leans it, by its own heading. */
  yaw: THREE.Group;
  /** Undoes the turn placeCompanion gave it, so it faces the yaw's way. */
  facing: THREE.Group;
  state: CompanionState;
  host: CompanionHost;
};

/**
 * Lays out a follower for the companion's parts, with its core (its biggest
 * part) at the group's origin, and where it rests beside the herzie.
 */
function makeFollower(
  spheres: Sphere[],
  feetY: number,
  seed: number,
): Follower | null {
  const parts = spheres.filter(floats);
  if (parts.length === 0) return null;
  let core = parts[0];
  for (const s of parts) if (s.radius > core.radius) core = s;
  const [cx, cy, cz] = core.center;
  // Its front: where its features (eyes, a mouth) sit off its core. In
  // creature space front is −z; turned upright, (x, −z) on the ground.
  let fx = 0;
  let fz = 0;
  let reachOut = 0;
  for (const s of parts) {
    const dx = s.center[0] - cx;
    const dz = s.center[2] - cz;
    fx += dx;
    fz += dz;
    reachOut = Math.max(reachOut, Math.hypot(dx, dz) + s.radius);
  }
  let bodyReach = 0;
  for (const s of spheres) {
    if (floats(s) || s.part === "ground") continue;
    bodyReach = Math.max(
      bodyReach,
      Math.hypot(s.center[0], s.center[2]) + s.radius,
    );
  }
  const rest = Math.hypot(cx, cz);
  const group = new THREE.Group();
  const yaw = new THREE.Group();
  const facing = new THREE.Group();
  const restHeading = Math.atan2(fx, -fz);
  facing.rotation.y = -restHeading;
  group.add(yaw);
  yaw.add(facing);
  return {
    group,
    yaw,
    facing,
    state: newCompanionState(seed),
    host: {
      position: new THREE.Vector3(),
      heading: 0,
      scale: 1,
      slot: new THREE.Vector3(
        cx * MODEL_SCALE,
        (feetY - cy) * MODEL_SCALE,
        -cz * MODEL_SCALE,
      ),
      clearance: Math.min(rest, bodyReach + reachOut * 0.8) * MODEL_SCALE,
    },
  };
}

function cached(key: string, make: () => THREE.BufferGeometry) {
  let g = geometries.get(key);
  if (!g) {
    g = make();
    geometries.set(key, g);
  }
  return g;
}

/** A cylinder along y, `h` either side of the middle, its flat ends bulged
 * out by `dome` (or dished in, negative) as a paraboloid, like the ray
 * caster's. The rim is doubled so the side and ends meet on a hard edge. */
function domedCylinder(r: number, h: number, dome: number) {
  const steps = 8;
  const end = (sign: number) => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= steps; i++) {
      const rho = (r * i) / steps;
      pts.push(
        new THREE.Vector2(rho, sign * (h + dome * (1 - (rho * rho) / (r * r)))),
      );
    }
    return pts;
  };
  // Bottom end from the axis out, up the side, then the top end back in.
  // Each rim point is doubled: the zero-length segment between the copies
  // gives one the end's normal and the other the side's.
  const bottom = end(-1);
  const top = end(1).reverse();
  const profile = [
    ...bottom,
    bottom[bottom.length - 1].clone(),
    top[0].clone(),
    ...top,
  ];
  return new THREE.LatheGeometry(profile, 24);
}

/** A worn cloak: its cloth and what draws it. */
type CloakRun = {
  style: CloakStyle;
  rig: CloakRig;
  sim: CloakSim;
  /** The parts its cloth touches, and its head and torso, by index. */
  parts: number[];
  headAt: number;
  bodyAt: number;
  colliders: CloakColliders;
  /** The same at the arms' full size, as they're drawn: what the drawn
   * cloth is kept out of. */
  drawnColliders: CloakColliders;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  /** The drawn surface (the geometry's positions), the smoothing's scratch,
   * and its normals; `width` × `height` points. */
  surface: Float32Array;
  scratch: Float32Array;
  normals: Float32Array;
  width: number;
  height: number;
  clasps: THREE.Mesh[];
  /** Which of the body's parts are its legs and arms (see
   * cloakCollidersNow, reachingOver). */
  legs: ReadonlySet<number>;
  arms: ReadonlySet<number>;
  /** How far the arms are tucked away from the cloth, 0 to 1 (see
   * reachingOver): in quickly as a hand reaches back, out slowly after —
   * the cloth has hung into where they were, and is eased back aside. */
  tuck: number;
  /** Gear slung on its back (class gear), by part index, with its solid as
   * posed this frame: the drawn cloth is tucked under it. */
  gear: { at: number; solid: CloakGear }[];
  /** Its body in the world last frame, and how fast it was going. */
  lastWorld: THREE.Vector3 | null;
  worldVelocity: THREE.Vector3;
};

/** Cuts `style`'s cloak for this body and hangs it where it settles (one
 * settling per body and cloak, shared). Null without a torso and head. */
function cutCloak(style: CloakStyle, spheres: Sphere[], feetY: number) {
  const found = cloakBodyOf(spheres, feetY);
  if (!found) return null;
  const { cloakBody, headAt, bodyAt } = found;
  const parts = cloakColliderParts(spheres);
  const rig = buildCloakRig(style.shape, cloakBody);
  // Keyed on the body's shape, measured from its torso: herzies differ by
  // where the frame centres them far more often than by shape.
  const origin = spheres[bodyAt].center;
  const k = (n: number) => n.toFixed(3);
  const key = [
    JSON.stringify(style.shape),
    JSON.stringify(style.config),
    k(feetY - origin[1]),
    ...parts.map((i) => {
      const s = spheres[i];
      const at = s.center.map((v, j) => k(v - origin[j])).join(",");
      return `${s.part}:${at}:${k(s.radius)}`;
    }),
  ].join("|");
  let settled = settledCloaks.get(key);
  if (!settled) {
    const atRest = cloakColliders(
      spheres,
      parts,
      headAt,
      bodyAt,
      (i) => spheres[i].center as CloakV3,
    );
    settleCloak(rig, atRest, feetY, style.config);
    const rest = rig.rest.slice();
    for (let i = 0; i < rest.length; i++) rest[i] -= origin[i % 3];
    settled = { rest, drape: rig.drape.slice() };
    settledCloaks.set(key, settled);
  }
  for (let i = 0; i < rig.rest.length; i++) {
    rig.rest[i] = settled.rest[i] + origin[i % 3];
  }
  rig.drape.set(settled.drape);
  return { rig, parts, headAt, bodyAt };
}

/**
 * Moves a floating companion (a spirit, a pet) to hover beside the herzie,
 * clear of its body. The renderer places one in front of the herzie at the
 * flat frame's edge, which in a 3D world puts it half inside the body.
 */
function besideHerzie(spheres: Sphere[]) {
  const companion = spheres.filter(floats);
  if (companion.length === 0) return;
  let bodyRight = Number.NEGATIVE_INFINITY;
  for (const s of spheres) {
    if (!floats(s)) bodyRight = Math.max(bodyRight, s.center[0] + s.radius);
  }
  let left = Number.POSITIVE_INFINITY;
  let cz = 0;
  for (const s of companion) {
    left = Math.min(left, s.center[0] - s.radius);
    cz += s.center[2] / companion.length;
  }
  const dx = bodyRight + COMPANION_GAP - left;
  for (const s of companion) {
    s.center = [s.center[0] + dx, s.center[1], s.center[2] - cz];
  }
}

/** How much wider and taller a surging companion is, rising at `v`
 * (creature units a second): taller rising, squatter sinking, its volume
 * kept. */
function surgeStretch(v: number): [number, number] {
  const tall =
    1 +
    THREE.MathUtils.clamp(
      v * SURGE_STRETCH,
      -SURGE_MAX_STRETCH,
      SURGE_MAX_STRETCH,
    );
  return [1 / Math.sqrt(tall), tall];
}

/** The arms that draw class gear. */
const ARM_OF_HELD = new Set(Object.values(HELD_ARM));
const add3 = (a: readonly number[], b: readonly number[]) =>
  [a[0] + b[0], a[1] + b[1], a[2] + b[2]] as [number, number, number];

/** How far a part reaches from its centre, whatever its shape. */
function reach(s: Sphere): number {
  if (!s.shape) return s.radius;
  return Math.hypot(...s.shape.axis) + s.radius + Math.abs(s.shape.dome ?? 0);
}

/** A sphere round every part at any turn (see HerzieModel.bounds), with
 * room for the poses to move them a little. */
function turnBounds(spheres: Sphere[], feetY: number): THREE.Sphere {
  // Root space: up is −y in creature space, measured from the feet.
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const s of spheres) {
    const y = feetY - s.center[1];
    lo = Math.min(lo, y - reach(s));
    hi = Math.max(hi, y + reach(s));
  }
  const cy = (lo + hi) / 2;
  let r = 0;
  for (const s of spheres) {
    const d = Math.hypot(s.center[0], feetY - s.center[1] - cy, s.center[2]);
    r = Math.max(r, d + reach(s));
  }
  return new THREE.Sphere(
    new THREE.Vector3(0, cy * MODEL_SCALE, 0),
    r * MODEL_SCALE * 1.15,
  );
}

function geometryFor(s: Sphere): THREE.BufferGeometry {
  const shape = s.shape;
  if (!shape) return UNIT_SPHERE;
  const h = Math.hypot(...shape.axis);
  const r = s.radius;
  const k = (n: number) => n.toFixed(4);
  if (shape.kind === "capsule") {
    return cached(
      `capsule:${k(r)}:${k(h)}`,
      () => new THREE.CapsuleGeometry(r, 2 * h, 6, 16),
    );
  }
  if (shape.kind === "cone") {
    const tip = shape.tipRadius ?? 0;
    // CylinderGeometry's top is +y, which the mesh turns onto +axis.
    return cached(
      `cone:${k(r)}:${k(tip)}:${k(h)}`,
      () => new THREE.CylinderGeometry(tip, r, 2 * h, 24),
    );
  }
  const dome = shape.dome ?? 0;
  return cached(`cylinder:${k(r)}:${k(h)}:${k(dome)}`, () =>
    domedCylinder(r, h, dome),
  );
}

/**
 * A herzie standing in the 3D Town, built from the same primitives the
 * ray caster draws (spheres, capsules, cylinders) as real geometry, so the
 * camera can see it from any side, smoothly. Its parts animate with the
 * same idle loop and walk cycle, continuously; on top sits a whole-body
 * layer — breathing squash, landing squash. The sun casts its shadow.
 */
export class HerzieModel {
  /** Add this to the scene; its position is the herzie's feet — or its
   * bottom, sitting. */
  readonly root = new THREE.Group();
  /** Height of the top of the head above the feet, in world units. */
  readonly height: number;
  /** Creature-space y of the frame's centre, as world height above the feet
   * at rest: where the old renderer's camera looked. */
  readonly centerHeight: number;
  /** Encloses every part, scenery too, at any turn: centred on the axis it
   * turns about, in root space (world units, feet at the origin). */
  readonly bounds: THREE.Sphere;
  /** Which way it faces: forward is (sin, cos) on the ground (x, z). */
  heading = 0;
  readonly anim: AnimationState;
  /** Music is playing: dance (fades in and out). */
  dancing = false;
  /** The music's beat, when it's known: the dance lands on it. "none"
   * sways calmly instead; null dances at its own pace. */
  musicBeat: HeardBeat = null;
  /** On a seat: legs out in front, resting on its bottom (eased). */
  sitting = false;
  /** Aiming: its class gear in its hands, drawn off its back (see DRAW).
   * Casting draws it too, whatever this says. */
  armed = false;
  /** How many jumps it has taken off on: a host sends its parity so other
   * clients can play the same hop (see jump). */
  jumps = 0;
  /** Seconds since takeoff while airborne; undefined on the ground. */
  private airTime: number | undefined;
  /** Seconds since it landed, while it springs back; else undefined. */
  private landTime: number | undefined;
  private jumpBuffer = 0;
  /** Whether anything worn that dangles (the chain, the pearls, the witch
   * hat's tip) swings as it turns — a host can hold it still. */
  dangles = true;
  dangleConfig: DangleConfig = DEFAULT_DANGLE_CONFIG;
  /** How gear hung on threads (the discs) swings. */
  threadConfig: ThreadConfig = DEFAULT_THREAD_CONFIG;
  /** How much its cloak is simulated: "full"; "half" the substeps (far
   * off); or "frozen", carried on its drape (out of sight, a statue). The
   * Town sets it by distance. */
  clothDetail: ClothDetail = "full";
  /** How its cloak's cloth moves, instead of the cloak's own (a tuning
   * sandbox); null for the cloak's. */
  cloakConfig: CloakConfig | null = null;
  /** How far it's swung (see dangle-physics); undefined at rest. */
  private dangle: DangleState | undefined;
  private dangleSim: DangleSim | null = null;
  private readonly canDangle: boolean;
  /** The turn, unwound (so crossing ±π doesn't fling the chain), in the
   * old renderer's yAngle sense: the other way round from the heading. */
  private bodyAngle = 0;
  private lastHeading = Number.NaN;
  /** 0 not dancing to 1 dancing, eased. */
  private danceWeight = 0;
  private danceTime = 0;
  /** 0 the dance to 1 the calm sway (music with no beat), eased. */
  private calmWeight = 0;
  /** 0 standing to 1 seated, eased. */
  private sitWeight = 0;
  /** How far it settles when seated, in creature units (see
   * creatureSeatDrop). */
  private readonly seatDrop: number;
  /** A floating companion's dance surges (see surge.ts); null with none. */
  private readonly surge: SurgeState | null;
  private readonly surgeTuning: SurgeTuning;
  /** Seconds since it started dancing (0 when it isn't): the surges' beat. */
  private danceClock = 0;
  /** How many of the music's beats one of the dance's is (0.5: danced in
   * halves, 2: every other beat): kept from frame to frame (see
   * dancedBeatMs). 0 with no beat to dance to. */
  private beatScale = 0;
  /** The companion's biggest part (its core), and which side of the herzie
   * it's on (+1: the herzie is toward +x), for surging it in place. */
  private readonly surgeCore: number;
  private readonly surgeToward: number;
  /** Seconds into a sonic cast; undefined when it isn't casting. */
  private castTime: number | undefined;
  /** How fast its casts play: 1, or quicker while hasted (so the motion
   * keeps up with the faster pace instead of being cut short). */
  castRate = 1;
  private castPitch = 0;
  /** The arm this cast is with, and how it moves (a disc is thrown). */
  private castArmPart: string = CAST_ARM;
  private castStyle: CastStyle = "cast";
  /** How long the cast under way takes, and when it lets go (seconds):
   * its style's (a slam's are its own). */
  private castLength = CAST_SECONDS;
  private castRelease = CAST_RELEASE_SECONDS;
  /** Seconds into an emote; undefined when none is playing. How it plays:
   * a wave of `waveArmPart`, or, with no arms, a spin hop. */
  private emoteTime: number | undefined;
  private emoteMove: "wave" | "spin" | PoseEmote = "wave";
  /** Sat on the floor by the Sit emote (not on a seat): up again when it
   * moves, jumps or sits again. */
  floorSit = false;
  /** A herzie without legs sits by rolling back onto its back: its pitch
   * (negative is back), its speed, and a spring drives it (see stepLay). */
  private layAngle = 0;
  private layVel = 0;
  private layWant = false;
  private layArrived = false;
  /** Seconds left of the wind-up before the roll (or getting up). */
  private layWindup = 0;
  /** Whether worn solids are turned off their rest axes by the roll. */
  private layShapesTurned = false;
  /** The squash of landing on its back, dying away. */
  private layImpact = 0;
  /** The mic a mic drop holds up and lets fall (see poseMic). */
  private mic: {
    group: THREE.Group;
    materials: THREE.Material[];
    geometries: THREE.BufferGeometry[];
    textures: THREE.Texture[];
    /** Once let go: the mic in the world (it stays where it lands, off the
     * herzie); null while held or stowed. */
    drop: {
      pos: THREE.Vector3;
      vel: THREE.Vector3;
      /** How it was held when let go (world); it settles tipped by `tilt`
       * (0..1 of `lean`) to rest on both ball and handle. */
      base: THREE.Quaternion;
      lean: THREE.Quaternion;
      tilt: number;
      /** Seconds it hangs where it is before it falls, and how long it takes
       * to grow in from a point: both 0 for one let go from a hand. */
      hold: number;
      growSeconds: number;
      /** Seconds into its fall when it first touched the floor; null before. */
      landedAt: number | null;
      /** Its size, the body's height and the floor under it, in world units. */
      r: number;
      h: number;
      /** The floor under where it was let go, for when the host can't say
       * (see groundAt). */
      floor: number;
      lying: boolean;
      age: number;
    } | null;
  } | null = null;
  /** The last frame's dt, for the mic's fall. */
  private lastDt = 0;
  private waveArmPart: string = WAVE_ARM;
  /** Waved again mid-wave: carry it on (see stepEmote). */
  private waveAgain = false;
  /** Seconds into the stage 2 wave's hop (see waveHop); undefined when it
   * isn't hopping. Its own clock, since carrying a wave on rewinds the
   * wave's. */
  private waveHopTime: number | undefined;
  /** Seconds into a catch's jolt, and the arm that caught. */
  private catchTime: number | undefined;
  private catchArm: string = CAST_ARM;
  /** Each arm's part index, by part (-1 without it). */
  private readonly armAt: Record<string, number>;
  /** The meshes of each held part (class gear), by part: hidden while
   * the gear's away from the hand (a disc in flight). */
  private readonly heldMeshes: Record<string, number[]> = {};
  /** It holds class gear (held-l/held-r parts), which pose() turns with the
   * arms. */
  private readonly holdsProps: boolean;
  /** Gear hanging on threads down its back (the discs), and their swing:
   * null with none. `parts` names the held part of each weight. */
  private readonly threads: {
    rig: ThreadRig;
    sim: ThreadSim;
    parts: string[];
  } | null = null;
  /** A worn necktie: its model, and its blade's swing (tie-physics.ts); null
   * without one. */
  private tie: {
    group: THREE.Group;
    rig: TieRig;
    sim: TieSim;
    ribbon: TieRibbon;
  } | null = null;
  /** How the tie's blade swings. */
  tieConfig: TieConfig = DEFAULT_TIE_CONFIG;
  /** How far each thread-hung part has swung (see heldPoses). */
  private heldSway: Record<string, [number, number, number]> | undefined;
  /** Where the torso was moved by the last pose: the threads' knot rides
   * it. */
  private torsoOffset: [number, number, number] = [0, 0, 0];
  private torsoAt = -1;
  /** Its feet in the world last frame, and how fast they were going
   * (smoothed): what accelerating it swings the threads by. */
  private lastWorld: THREE.Vector3 | null = null;
  private worldVelocity = new THREE.Vector3();
  /** Its cloak, simulated (see cloak-physics.ts); null without one. */
  private readonly cloak: CloakRun | null = null;
  /** Its wings (Eivind's), beaten by hand rather than simulated; null
   * without them. */
  private readonly wings: Wings | null = null;
  /** Its halo (Eivind's), which flies over the head rather than riding it
   * (halo.ts): the sphere whose pose says where the head has got to, and
   * where the halo rests from there. Null without one. */
  private halo: { model: Halo; at: number; offset: THREE.Vector3 } | null =
    null;
  /** For a herzie with no arms: the hand it grows to cast with, beside its
   * head, and where on the head it grows from. */
  private readonly popHand: {
    mesh: THREE.Mesh;
    head: Sphere;
    radius: number;
  } | null = null;
  /** How far its gear is drawn: 0 on its back to 1 in hand. */
  private drawPhase = 0;
  /** How quickly it's drawing, per second: faster when a cast won't wait. */
  private drawRate = 1 / DRAW_SECONDS;
  /** Seconds since it last wanted its gear in hand. */
  private unarmedFor = 0;
  /** The wave left the hand during the last update(). */
  released = false;
  /** Seconds the cast is still held still for (see hitstop). */
  private stopFor = 0;

  private readonly look: HerzieLook;
  private readonly model: CreatureModel;
  private readonly hasLegs: boolean;
  /** How far either side of its middle its feet come down, in world units
   * at its own scale (0: no legs, it hops). */
  readonly footSpread: number;
  /** Holds the parts in creature space (y down, front −z), turned upright
   * and scaled into the world: a half turn about x, so nothing mirrors. */
  private readonly creature = new THREE.Group();
  /** The parts that stay put while it turns (see anchorScenery), in a
   * second copy of creature space; null when nothing does. */
  private readonly anchored: THREE.Group | null;
  /** Turns with the heading. */
  private readonly turn = new THREE.Group();
  /** The Evasive Pair's sparkles (shoeSparkles.ts); null without them. */
  private sparkles: ShoeSparkles | null = null;
  /** A full set's shimmer (setShimmer.ts); null without one. */
  private shimmer: SetShimmer | null = null;
  /** Its pipe's smoke (pipeSmoke.ts); null without one. */
  private smoke: PipeSmoke | null = null;
  /** A set shimmer is on, or a pipe smoking: a paused view still needs
   * drawing. */
  get glittering(): boolean {
    return this.shimmer !== null || this.smoke !== null;
  }
  /** How far through its dance's beat it is, 0 to 1: each beat starts as
   * it lands (see beatPhase). 0 while it isn't dancing. */
  get danceBeat(): number {
    return beatPhase(this.danceTime * DANCE_FPS);
  }
  /** The floating companion, flying after the herzie; null when it has none,
   * or its scenery is anchored (then the companion stays put with it). */
  private readonly follower: Follower | null;
  /** A spirit walking after it (the cat, the robot dog); null without. */
  private readonly walker: Walker | null = null;
  /** Something nearby for its walker to look at (Nakata), or null. */
  catGlanceAt: THREE.Vector3 | null = null;
  /** At Home: the way to its camera (a heading), for its walker to come in
   * from behind and face (see catToHome); null away from Home. */
  homeFacing: number | null = null;
  /** Away from the keyboard: its walker curls up asleep (powers down). */
  afk = false;
  /** The land under its cat: its height, and whether it can walk there
   * (the Town sets these from its map; flat and everywhere without). */
  groundAt: ((x: number, z: number) => number) | null = null;
  walkable: ((x: number, z: number) => boolean) | null = null;
  /** Where its cat's feet slip (ice; see CatHost.icy): nowhere without. */
  icy: ((x: number, z: number) => boolean) | null = null;
  /** Whether its cat can walk straight from one point to another: nothing
   * in the way, no water (the Town asks its physics). Water only without. */
  pathClear:
    | ((ax: number, az: number, bx: number, bz: number) => boolean)
    | null = null;
  /** The space it lives in, when that isn't the world's: what its
   * companion, its cat and its cloth's sway move through. A sky ship's
   * deck carries its herzies through the sky; measured in the deck's
   * space, they keep up with it instead of trailing out behind. Changed
   * with setFrame, which carries them over. */
  private frameSpace: THREE.Object3D | null = null;
  private readonly meshes: THREE.Mesh[] = [];
  /** Props drawn as models (see Sphere.prop): each follows the sphere at
   * `at` (it hops with it), `offset` from it. */
  private readonly props: {
    at: number;
    group: THREE.Group;
    offset: THREE.Vector3;
    /** Its handle folded down (0..1), eased: its cat's sat on it. */
    fold: number;
    ground: boolean;
    /** A prop that turns with its part (a shoe, with its leg's swing): the
     * sphere it points at from `at`, and which way that was at rest. */
    aim?: number;
    rest?: THREE.Vector3;
  }[] = [];
  /** What its cat walks round and sits on (see CatHost.prop). */
  private readonly catProp: CatProp = { x: 0, z: 0, r: 0, top: 0 };
  private readonly materials: THREE.ShaderMaterial[] = [];
  /** A see-through skin's glass (see hasTranslucentSkin): always blended,
   * whatever setTint says. */
  private readonly glassMaterials: THREE.ShaderMaterial[] = [];
  /** Their depth prepass: one material, a mesh in each glass part. */
  private glassDepth: THREE.MeshBasicMaterial | null = null;
  /** And what they cast into the sun's shadow: a lighter shadow. */
  private glassShadow: THREE.MeshDepthMaterial | null = null;
  private readonly glassDepthMeshes: THREE.Mesh[] = [];
  /** A see-through herzie's solid parts, drawn over its glass's depth (see
   * GLASS_SOLID_ORDER), and their materials: kept in the transparent queue
   * for it, whatever setTint says. */
  private readonly overGlass: THREE.Mesh[] = [];
  private readonly overGlassMaterials = new Set<THREE.Material>();
  /** Its water (a water skin, see hasWaterSkin): how it's sloshing; the
   * parts of its body that hold it (each a sphere: its mesh, and its
   * radius in creature space); how much of it there is (see volumeBelow);
   * what its glass draws it by; and, from its last step, its surface's
   * radius in the world and which way the body faced. Null without any. */
  private water: {
    sim: WaterSim;
    parts: { mesh: THREE.Mesh; radius: number }[];
    volume: number;
    uniforms: WaterUniforms;
    radius: number;
    facing: number;
  } | null = null;
  /** Creature-space y of the feet, and of the scheme's painted span. */
  private readonly feetY: number;
  private readonly span: [number, number];
  private readonly scheme: SchemeUniforms = {
    uTop: { value: 0 },
    uSpan: { value: 1 },
    uGrey: { value: 0 },
    uOpacity: { value: 1 },
    uFlash: { value: new THREE.Vector4(1, 1, 1, 0) },
  };
  /** The ground props' (the boombox's) own opacity: the herzie's own
   * (setTint) times how far they're shown (setAccessories). */
  private readonly accessoryOpacity = { value: 1 };
  /** Their own materials, so they fade apart from the herzie. */
  private readonly accessoryMaterials: THREE.ShaderMaterial[] = [];
  /** Scales the ground props about where they stand (null: it has none). */
  private readonly accessoryPivot: THREE.Group | null = null;
  /** How far the ground props are shown, 0..1 (setAccessories). */
  private accessoryAmount = 1;
  /** With `anchorGround`: the ground props' own copy of creature space
   * (still, not breathing), and what turns it (setAccessoryHeading). */
  private readonly groundSpace: THREE.Group | null = null;
  private readonly groundFacing: THREE.Group | null = null;
  /** The herzie's own opacity, last set (setTint). */
  private tintOpacity = 1;

  constructor(look: HerzieLook, options: HerzieModelOptions = {}) {
    this.look = look;
    // The boss is built from its own params and has no legs to walk on;
    // herzies only grow legs at stage 3.
    this.hasLegs = look.stage >= 3 && !look.params;
    this.anim = newAnimationState(options.seed ?? 0);
    this.canDangle = hasDangleEquipped(look.equipped);
    this.model = buildCreatureModel(
      look.seed,
      look.stage,
      look.equipped,
      look.params ?? look.body,
      options.layoutCols ?? 64,
      options.layoutRows ?? 64,
    );
    const { spheres, colors, scheme, textureType } = this.model;
    const anchoring = options.anchorScenery !== undefined;
    if (!anchoring) besideHerzie(spheres);
    this.anchored = anchoring ? new THREE.Group() : null;

    let top = Number.POSITIVE_INFINITY;
    let feet = Number.NEGATIVE_INFINITY;
    for (const s of spheres) {
      // Ground props (the boombox) sit in front and reach a little below the
      // feet: they don't set where the herzie stands either. Nor does gear
      // it carries (see the renderer's buildRig).
      if (floats(s) || s.part === "ground" || s.part in HELD_ARM) continue;
      top = Math.min(top, s.center[1] - s.radius);
      feet = Math.max(feet, s.center[1] + s.radius);
    }
    this.feetY = feet;
    // Each leg's lowest part: where its foot is.
    const foot: Record<string, Sphere> = {};
    for (const s of spheres) {
      if (s.part !== "leg-l" && s.part !== "leg-r") continue;
      // The leg itself, not a shoe's pieces on it.
      if (s.zone === "wearable") continue;
      const was = foot[s.part];
      if (!was || s.center[1] + s.radius > was.center[1] + was.radius)
        foot[s.part] = s;
    }
    const soles = Object.values(foot);
    this.footSpread =
      this.hasLegs && soles.length > 0
        ? (soles.reduce((sum, s) => sum + Math.abs(s.center[0]), 0) /
            soles.length) *
          MODEL_SCALE
        : 0;
    this.height = (feet - top) * MODEL_SCALE;
    this.centerHeight = feet * MODEL_SCALE;
    this.span = schemeSpan(spheres);
    // The scheme's gradient, painted on at rest (see setRestPlace).
    this.scheme.uTop.value = this.span[0];
    this.scheme.uSpan.value = Math.max(1e-6, this.span[1] - this.span[0]);
    // A cloak, on a herzie with a back to hang it from.
    const cloakStyle = look.stage >= 3 ? cloakStyleFor(look.equipped) : null;
    const cloakRig = cloakStyle ? cutCloak(cloakStyle, spheres, feet) : null;
    if (look.stage >= 3 && look.equipped?.back === WINGS_ITEM_ID) {
      this.wings = this.dressWings(spheres, options.lighting);
    }
    // Class gear rests on its back, but swings out and reaches further
    // drawn: bound it all the way through the draw.
    const drawing: Sphere[] = [];
    if (spheres.some((s) => s.held)) {
      for (let p = 0.1; p <= 1.0001; p += 0.1) {
        const d = creaturePoseOffsets(spheres, look.stage, {
          idleFrame: 0,
          walkPhase: 0,
          walkWeight: 0,
          drawPhase: p,
        });
        spheres.forEach((s, i) => {
          if (s.held || ARM_OF_HELD.has(s.part))
            drawing.push({ ...s, center: add3(s.center, d[i]) });
        });
      }
    }
    // Gear on threads can swing anywhere its threads let it: round the knot,
    // as far as they run.
    for (const s of spheres) {
      const thread = s.held?.thread;
      if (!thread) continue;
      const run = thread.rig.lengths
        .slice(0, thread.index + 1)
        .reduce((a, b) => a + b, 0);
      const across = s.shape ? Math.hypot(...s.shape.axis) : 0;
      drawing.push({
        ...s,
        shape: undefined,
        center: thread.rig.knot,
        radius: run + s.radius + across,
      });
    }
    // A cloak can swing anywhere its length lets it, round its collar.
    if (cloakRig) {
      const { rig } = cloakRig;
      const mid = (rig.cols >> 1) * 3;
      let reachOut = 0;
      for (let i = 0; i < rig.n; i++) {
        reachOut = Math.max(
          reachOut,
          Math.hypot(
            rig.rest[i * 3] - rig.rest[mid],
            rig.rest[i * 3 + 1] - rig.rest[mid + 1],
            rig.rest[i * 3 + 2] - rig.rest[mid + 2],
          ),
        );
      }
      drawing.push({
        center: [rig.rest[mid], rig.rest[mid + 1], rig.rest[mid + 2]],
        radius: reachOut,
        zone: "wearable",
        part: "cloak",
      });
    }
    if (this.wings) {
      drawing.push({
        center: this.wings.reach.center,
        radius: this.wings.reach.radius,
        zone: "wearable",
        part: "wings",
      });
    }
    // A halo gets left behind in the air: as far as a hop can leave it.
    const haloProp = spheres.find((s) => s.prop?.kind === "halo")?.prop;
    if (haloProp?.kind === "halo") {
      drawing.push({
        center: haloProp.center,
        radius: haloReach(haloProp),
        zone: "wearable",
        part: "halo",
      });
    }
    this.bounds = turnBounds([...spheres, ...drawing], feet);
    this.seatDrop = this.hasLegs ? creatureSeatDrop(spheres, look.stage) : 0;
    const companionSeed = hashSeed(look.seed) ^ (options.seed ?? 0);
    this.follower = anchoring
      ? null
      : makeFollower(spheres, feet, companionSeed);
    const spirit = look.equipped?.spirit;
    if (spirit && isWalkingSpirit(spirit)) {
      let reachOut = 0;
      for (const s of spheres) {
        if (floats(s) || s.part === "ground") continue;
        reachOut = Math.max(
          reachOut,
          Math.hypot(s.center[0], s.center[2]) + s.radius,
        );
      }
      const clearance = reachOut * MODEL_SCALE;
      // Pinned, it sits beside it toward the viewer (the stage's camera is
      // at +z): its spot is laid out from a herzie facing away, so it lands
      // there, then turned to face out and a little in.
      const host: CatHost = anchoring
        ? {
            position: new THREE.Vector3(),
            heading: Math.PI,
            scale: 1,
            clearance: Math.max(0.6, clearance - 0.25),
          }
        : {
            position: new THREE.Vector3(),
            heading: 0,
            scale: 1,
            clearance: clearance + 0.1,
          };
      const pinned = !!anchoring;
      const walker = newWalker(
        spirit,
        companionSeed,
        host,
        pinned,
        this.scheme,
        options.lighting,
      );
      for (const m of walker.model.materials)
        if (m instanceof THREE.ShaderMaterial) this.materials.push(m);
      if (pinned) {
        stepWalker(walker, 0, 0);
        const state = walking(walker);
        state.heading = -0.5;
        state.rest = REST_SIT;
        state.still = 5;
        if (walker.kind === "dog") settleDog(walker.dog);
      }
      this.walker = walker;
    }
    this.surgeCore = -1;
    for (let i = 0; i < spheres.length; i++) {
      const s = spheres[i];
      if (
        floats(s) &&
        (this.surgeCore < 0 || s.radius > spheres[this.surgeCore].radius)
      )
        this.surgeCore = i;
    }
    this.surgeToward =
      this.surgeCore >= 0 && spheres[this.surgeCore].center[0] < 0 ? 1 : -1;
    this.surge =
      this.surgeCore >= 0
        ? newSurgeState(seededRandom(companionSeed ^ 0x5eed))
        : null;
    this.surgeTuning =
      look.equipped?.spirit === "ghost" ? GHOST_SURGE : SPIRIT_SURGE;
    // The companion's parts, in their own copy of creature space: upright,
    // at the herzie's scale but none of its breathing, its core at the
    // follower's origin.
    let companionParts: THREE.Group | null = null;
    if (this.follower) {
      companionParts = new THREE.Group();
      companionParts.rotation.x = Math.PI;
      companionParts.scale.setScalar(MODEL_SCALE);
      const { slot } = this.follower.host;
      companionParts.position.set(
        -slot.x,
        feet * MODEL_SCALE - slot.y,
        -slot.z,
      );
      this.follower.facing.add(companionParts);
      this.root.add(this.follower.group);
    }

    const ramp = scheme ? schemeShades(scheme) : null;
    const glass = hasTranslucentSkin(look.equipped, look.params);
    const tweed = hasTweedSkin(look.equipped, look.params);
    // A water skin: what its glass draws its water by, and the parts that
    // hold it, found as they're built.
    const water = hasWaterSkin(look.equipped, look.params)
      ? waterUniforms()
      : null;
    const waterParts: { mesh: THREE.Mesh; radius: number }[] = [];
    // The ground props (the boombox) go in a group of their own that can be
    // scaled about where they stand: shown or hidden apart from the herzie
    // (see setAccessories). Two groups, so the parts keep their places in
    // creature space as they're posed every frame.
    let groundParent: THREE.Group | null = null;
    const ground = spheres.filter((s) => s.part === "ground");
    if (ground.length > 0) {
      let x = 0;
      let z = 0;
      let y = Number.NEGATIVE_INFINITY;
      for (const s of ground) {
        x += s.center[0] / ground.length;
        z += s.center[2] / ground.length;
        // Creature space is y down: the lowest point is the largest y.
        y = Math.max(y, s.center[1] + s.radius);
      }
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      groundParent = new THREE.Group();
      groundParent.position.set(-x, -y, -z);
      pivot.add(groundParent);
      if (!this.anchored && options.anchorGround) {
        // Upright and to scale, standing on the herzie's ground, and never
        // breathing (see animateBody's `anchored`).
        const space = new THREE.Group();
        space.rotation.x = Math.PI;
        space.scale.setScalar(MODEL_SCALE);
        space.position.set(0, feet * MODEL_SCALE, 0);
        const facing = new THREE.Group();
        facing.add(space);
        this.root.add(facing);
        this.groundSpace = space;
        this.groundFacing = facing;
      }
      (this.groundSpace ?? this.anchored ?? this.creature).add(pivot);
      this.accessoryPivot = pivot;
    }
    const accessoryScheme: SchemeUniforms = {
      ...this.scheme,
      uOpacity: this.accessoryOpacity,
    };
    const byShading = new Map<string, THREE.ShaderMaterial>();
    const propGroups = new Map<object, THREE.Group>();
    for (const [i, s] of spheres.entries()) {
      if (s.prop) {
        // Its model, drawn instead of its spheres (which stay, unseen, to be
        // posed and measured as ever).
        const parent =
          groundParent && s.part === "ground"
            ? groundParent
            : this.anchored && sceneFixed(s)
              ? this.anchored
              : this.creature;
        const mesh = new THREE.Mesh(geometryFor(s), UNDRAWN);
        if (!s.shape) mesh.scale.setScalar(s.radius);
        mesh.position.set(...s.center);
        this.meshes.push(mesh);
        parent.add(mesh);
        if (!propGroups.has(s.prop)) {
          if (s.prop.kind === "halo") {
            // It flies itself (see stepHalo), from where the pose has this
            // sphere of it.
            const model = this.dressHalo(
              s.prop,
              options.lighting,
              hashSeed(look.seed) ^ (options.seed ?? 0),
            );
            parent.add(model.group);
            propGroups.set(s.prop, model.group);
            this.halo = {
              model,
              at: i,
              offset: new THREE.Vector3(...s.prop.center).sub(
                new THREE.Vector3(...s.center),
              ),
            };
            continue;
          }
          const isGround = s.part === "ground";
          const group = buildPropModel(s.prop, (color, matte, gloss) => {
            const shading = primitiveShading(
              { zone: "wearable", color, ...(gloss && { finish: "gloss" }) },
              colors,
            );
            if (matte) {
              // Lit, only a touch lighter than it is.
              const [dim, base, bright] = shading.shades;
              const c = new THREE.Color(base).lerp(
                new THREE.Color(bright),
                0.2,
              );
              shading.shades = [dim, base, `#${c.getHexString()}`];
            }
            const key = `${isGround ? "ground|" : ""}${JSON.stringify(shading)}`;
            let material = byShading.get(key);
            if (!material) {
              material = herzieMaterial(
                shading,
                textureType,
                ramp,
                isGround ? accessoryScheme : this.scheme,
                options.lighting,
              );
              byShading.set(key, material);
              this.materials.push(material);
              if (isGround) this.accessoryMaterials.push(material);
            }
            return material;
          });
          if (s.prop.kind === "necktie") {
            // Built in creature space and moved with the torso's pose (see
            // stepTie), not posed by a sphere: its blade is simulated.
            parent.add(group);
            propGroups.set(s.prop, group);
            this.tie = {
              group,
              rig: s.prop.rig,
              sim: createTieSim(s.prop.rig),
              ribbon: group.userData.ribbon as TieRibbon,
            };
            if (this.torsoAt < 0) {
              const [cx, cy, cz] = s.prop.rig.center;
              this.torsoAt = spheres.findIndex(
                (sp) =>
                  sp.center[0] === cx &&
                  sp.center[1] === cy &&
                  sp.center[2] === cz,
              );
            }
            continue;
          }
          group.rotation.y = s.prop.yaw;
          group.position.set(...s.prop.center);
          parent.add(group);
          propGroups.set(s.prop, group);
          // A shoe is posed by its foot: placed by the sphere at its middle
          // and turned by the one out at its toe, so it swings with the
          // leg (the walk turns a leg about its hip, up to ~40°: placed by
          // one point and never turned, it would slide off the foot).
          let at = i;
          let aim: number | undefined;
          let rest: THREE.Vector3 | undefined;
          if (s.prop.kind === "shoe") {
            const prop = s.prop;
            const mine = spheres
              .map((sp, j) => [sp, j] as const)
              .filter(([sp]) => sp.prop === prop);
            const dist = (sp: Sphere) =>
              Math.hypot(
                sp.center[0] - prop.center[0],
                sp.center[1] - prop.center[1],
                sp.center[2] - prop.center[2],
              );
            at = mine.reduce((b, c) => (dist(c[0]) < dist(b[0]) ? c : b))[1];
            const level = mine.filter(
              ([sp]) => Math.abs(sp.center[1] - prop.center[1]) < prop.r * 0.2,
            );
            const toe = level.reduce((b, c) =>
              c[0].center[2] < b[0].center[2] ? c : b,
            );
            aim = toe[1];
            rest = new THREE.Vector3(...toe[0].center)
              .sub(new THREE.Vector3(...spheres[at].center))
              .normalize();
          }
          // A feather is placed by its root and turned by its tip, so it
          // stays pinned to the hat as the head moves.
          if (s.prop.kind === "feather") {
            const prop = s.prop;
            let tip = i;
            spheres.forEach((sp, j) => {
              if (sp.prop === prop) tip = j;
            });
            aim = tip;
            rest = new THREE.Vector3(...spheres[tip].center)
              .sub(new THREE.Vector3(...spheres[at].center))
              .normalize();
          }
          this.props.push({
            at,
            group,
            offset: new THREE.Vector3(...s.prop.center).sub(
              new THREE.Vector3(...spheres[at].center),
            ),
            fold: 0,
            ground: isGround,
            aim,
            rest,
          });
        }
        continue;
      }
      const shading = primitiveShading(s, colors, scheme);
      const isGround = s.part === "ground";
      // A see-through skin turns what it paints to glass; the eyes and
      // anything worn stay solid.
      const isGlass = (glass && shading.schemePainted) || !!shading.lens;
      // Metal's grooves are laid out by its radius: one material each. The
      // ground props never share one with the herzie (they fade apart).
      const isTweed = tweed && shading.schemePainted;
      const key =
        (isGround ? "ground|" : "") +
        (isGlass ? "glass|" : "") +
        (isTweed ? "tweed|" : "") +
        JSON.stringify(shading) +
        (shading.metal ? s.radius : "");
      let material = byShading.get(key);
      if (!material) {
        material = herzieMaterial(
          shading,
          textureType,
          ramp,
          isGround ? accessoryScheme : this.scheme,
          options.lighting,
          s.radius,
          undefined,
          undefined,
          isGlass,
          isTweed,
          water ?? undefined,
        );
        byShading.set(key, material);
        this.materials.push(material);
        if (isGround) this.accessoryMaterials.push(material);
        if (isGlass) this.glassMaterials.push(material);
      }
      const mesh = new THREE.Mesh(geometryFor(s), material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (isGlass) {
        // Its depth prepass rides inside it, so it's posed with it.
        this.glassDepth ??= glassDepthMaterial();
        this.glassShadow ??= glassShadowMaterial();
        mesh.customDepthMaterial = this.glassShadow;
        mesh.renderOrder = GLASS_ORDER;
        const depth = new THREE.Mesh(mesh.geometry, this.glassDepth);
        depth.renderOrder = GLASS_PREPASS_ORDER;
        mesh.add(depth);
        this.glassDepthMeshes.push(depth);
      }
      if (!s.shape) mesh.scale.setScalar(s.radius);
      else {
        const axis = new THREE.Vector3(...s.shape.axis).normalize();
        mesh.quaternion.setFromUnitVectors(UP, axis);
      }
      mesh.position.set(...s.center);
      if (material.uniforms.uScheme.value) setRestPlace(mesh);
      this.meshes.push(mesh);
      const parent =
        companionParts && floats(s)
          ? companionParts
          : groundParent && s.part === "ground"
            ? groundParent
            : this.anchored && sceneFixed(s)
              ? this.anchored
              : this.creature;
      parent.add(mesh);
      // The body's glass holds its water: each sphere of it.
      if (
        water &&
        isGlass &&
        shading.schemePainted &&
        !s.shape &&
        parent === this.creature
      ) {
        waterParts.push({ mesh, radius: s.radius });
      }
    }
    if (water && waterParts.length > 0) {
      // The biggest first (its glass draws the water to its scale), and
      // only the biggest, should there be more than the glass works through.
      waterParts.sort((a, b) => b.radius - a.radius);
      waterParts.length = Math.min(waterParts.length, MAX_WATER_PARTS);
      // How much water: what's under its level as it stands at rest.
      // Creature space is y down: flipped, for a surface that faces up.
      const held = water.uWaterParts.value;
      waterParts.forEach(({ mesh, radius }, i) => {
        const { x, y, z } = mesh.position;
        held.set([x, -y, z, radius], i * 4);
      });
      const level =
        this.span[0] + (1 - WATER_FILL) * (this.span[1] - this.span[0]);
      water.uWaterPartCount.value = waterParts.length;
      this.water = {
        sim: createWaterSim(),
        parts: waterParts,
        volume: volumeBelow(held, waterParts.length, 0, 1, 0, -level),
        uniforms: water,
        radius: 0,
        facing: Number.NaN,
      };
    }
    this.armAt = {
      "arm-l": spheres.findIndex((sp) => sp.part === "arm-l"),
      "arm-r": spheres.findIndex((sp) => sp.part === "arm-r"),
    };
    spheres.forEach((sp, i) => {
      if (!(sp.part in HELD_ARM)) return;
      this.heldMeshes[sp.part] ??= [];
      this.heldMeshes[sp.part].push(i);
    });
    this.holdsProps = spheres.some((sp) => sp.part in HELD_ARM);
    const hung = spheres.filter((sp) => sp.held?.thread);
    const thread = hung[0]?.held?.thread;
    if (thread) {
      const parts: string[] = [];
      for (const sp of hung) {
        const t = sp.held?.thread;
        if (t) parts[t.index] = sp.part;
      }
      this.threads = {
        rig: thread.rig,
        sim: createThreadSim(thread.rig),
        parts,
      };
      const [cx, cy, cz] = thread.rig.center;
      this.torsoAt = spheres.findIndex(
        (sp) =>
          sp.center[0] === cx && sp.center[1] === cy && sp.center[2] === cz,
      );
    }
    if (options.armed) {
      this.armed = true;
      if (this.holdsProps) this.drawPhase = 1;
    }
    const headAt = spheres.findIndex((sp) => sp.part === "head");
    if (this.armAt[CAST_ARM] < 0 && headAt >= 0 && !look.params) {
      const head = spheres[headAt];
      const mesh = new THREE.Mesh(
        geometryFor({ ...head, shape: undefined }),
        this.meshes[headAt].material,
      );
      mesh.castShadow = true;
      mesh.visible = false;
      this.creature.add(mesh);
      this.popHand = { mesh, head, radius: head.radius * POP_HAND };
    }
    if (cloakStyle && cloakRig) {
      this.cloak = this.dressCloak(cloakStyle, cloakRig, options.lighting);
      this.creature.add(this.cloak.mesh);
      for (const clasp of this.cloak.clasps) this.creature.add(clasp);
    }
    if (this.wings) {
      this.creature.add(this.wings.group);
      // The wings ride the torso's pose: find which sphere it is.
      if (this.torsoAt < 0) {
        let best = -1;
        spheres.forEach((sp, i) => {
          if (sp.zone === "wearable" || sp.part !== "body") return;
          if (best < 0 || sp.radius > spheres[best].radius) best = i;
        });
        this.torsoAt = best;
      }
    }
    this.creature.rotation.x = Math.PI;
    this.turn.add(this.creature);
    this.root.add(this.turn);
    const wings = this.meshes.filter((_, i) => spheres[i].sparkle === "wing");
    if (wings.length > 0) {
      this.sparkles = new ShoeSparkles(
        this.root,
        {
          wings,
          feet: this.meshes.filter((_, i) => spheres[i].sparkle === "foot"),
        },
        this.height,
      );
      this.root.add(this.sparkles.points);
    }
    // A pipe (the Sailor's Starter Pack): smoke from its bowl, and what's
    // blown out by its stem.
    const bowl = this.meshes.find((_, i) => spheres[i].smoke === "bowl");
    const mouth = this.meshes.find((_, i) => spheres[i].smoke === "mouth");
    if (bowl && mouth) {
      this.smoke = new PipeSmoke(
        { bowl, mouth, facing: this.turn },
        this.height,
        this.root,
      );
      this.root.add(this.smoke.points);
    }
    if (glass) this.layerOverGlass(spheres);
    // A full set's shimmer (ItemSet.shimmer), round the herzie itself; a
    // bubbling one from its emitter (the Streetsmart vape's tip), and none
    // without it.
    const shimmering = ITEM_SETS.find(
      (set) => set.shimmer && isSetFullyEquipped(look.equipped, set),
    );
    const emitter = this.meshes.find((_, i) => spheres[i].bubbles) ?? null;
    if (
      shimmering?.shimmer &&
      !look.params &&
      (shimmering.shimmer.style !== "bubble" || emitter)
    ) {
      let left = Number.POSITIVE_INFINITY;
      let right = Number.NEGATIVE_INFINITY;
      for (const sp of spheres) {
        if (floats(sp) || sp.part === "ground") continue;
        left = Math.min(left, sp.center[0] - sp.radius);
        right = Math.max(right, sp.center[0] + sp.radius);
      }
      this.shimmer = new SetShimmer(
        shimmering.shimmer,
        this.height,
        (right - left) * MODEL_SCALE,
        emitter,
      );
      this.root.add(this.shimmer.group);
    }
    if (this.anchored) {
      this.anchored.rotation.x = Math.PI;
      const facing = new THREE.Group();
      facing.rotation.y = options.anchorScenery ?? 0;
      facing.add(this.anchored);
      this.root.add(facing);
    }
    if (this.walker) {
      this.root.add(this.walker.model.group);
      // Walking: unseen until the first step puts it by the herzie, where
      // the host has put it by then.
      if (this.walker.pinned) poseWalker(this.walker);
      else this.walker.model.group.visible = false;
    }
    this.pose();
    this.animateBody();
    this.drawCloak();
    this.stepWater(0);
  }

  /** Cast a sonic wave from its hand, aimed `pitch` radians above level:
   * draw, thrust, follow through. `released` turns true on the update the
   * wave leaves the hand. Casting again mid-cast starts afresh.
   *
   * `arm` casts with another arm than CAST_ARM; `style` "throw" throws
   * what's in its hand (a disc) rather than thrusting a palm, "strike"
   * strikes with it (a stick), and "bump" lunges the whole herzie into
   * what's ahead — `released` is then the moment it hits. "slam" (a
   * Rimshot) and "hush" (a Silencio) take longer, on timelines of their
   * own: `released` is their landing, at the end of their wind-ups. */
  cast(
    pitch = 0,
    opts: { arm?: "arm-l" | "arm-r"; style?: CastStyle } = {},
  ): void {
    this.castTime = 0;
    this.castPitch = Math.max(-0.7, Math.min(0.7, pitch));
    this.castArmPart =
      opts.arm && this.armAt[opts.arm] >= 0 ? opts.arm : CAST_ARM;
    this.castStyle = opts.style ?? "cast";
    this.castLength =
      this.castStyle === "slam"
        ? SLAM_SECONDS
        : this.castStyle === "hush"
          ? HUSH_SECONDS
          : CAST_SECONDS;
    this.castRelease =
      this.castStyle === "slam"
        ? SLAM_RELEASE_SECONDS
        : this.castStyle === "hush"
          ? HUSH_RELEASE_SECONDS
          : CAST_RELEASE_SECONDS;
    this.released = false;
    this.stopFor = 0;
    // Casting with its gear still on its back: it's drawn on the way, in
    // hand by the time the wave leaves.
    if (this.holdsProps && this.drawPhase < 1) {
      this.drawRate = Math.max(
        1 / DRAW_SECONDS,
        (1 - this.drawPhase) / this.castRelease,
      );
    }
  }

  /** The blow landed: the cast holds still a moment where it hit (hit
   * stop, as fighting games do), so the eye catches the contact. */
  hitstop(seconds = HITSTOP_SECONDS): void {
    if (this.castTime !== undefined)
      this.stopFor = Math.max(this.stopFor, seconds);
  }

  /** Stops the cast under way where it is (a slam cut short): back to
   * rest, nothing let go. */
  cancelCast(): void {
    this.castTime = undefined;
    this.released = false;
    this.stopFor = 0;
  }

  /** Held still on a blow that landed (see hitstop). */
  get stopped(): boolean {
    return this.stopFor > 0;
  }

  /** How far through the cast under way it is, 0..1; undefined when it
   * isn't casting. */
  get castPhase(): number | undefined {
    return this.castTime === undefined
      ? undefined
      : this.castTime / this.castLength;
  }

  /** How the cast under way (or the last one) moves. */
  get castMotion(): CastStyle {
    return this.castStyle;
  }

  /** It has class gear to hold (so a melee blow is a strike with it,
   * not a bump). */
  get holdsGear(): boolean {
    return this.holdsProps;
  }

  /** How far its class gear is drawn: 0 on its back to 1 in hand. */
  get drawn(): number {
    return this.drawPhase;
  }

  /** It's mid-cast. */
  get casting(): boolean {
    return this.castTime !== undefined;
  }

  /** The arm the cast under way (or the last one) is with. */
  get castingArm(): string {
    return this.castArmPart;
  }

  /** It caught something (a disc) in `arm`'s hand: the arm jolts back. */
  catchPulse(arm: "arm-l" | "arm-r"): void {
    this.catchTime = 0;
    this.catchArm = arm;
  }

  /** Hides (or shows again) the class gear held in `part` ("held-l",
   * "held-r"): a disc that's been thrown isn't in the hand. */
  setHeldHidden(part: string, hidden: boolean): void {
    const at = this.heldMeshes[part];
    if (!at) return;
    for (const i of at) this.meshes[i].visible = !hidden;
  }

  /** Whether it has gear in `part` to hold. */
  holds(part: string): boolean {
    return !!this.heldMeshes[part];
  }

  /** How big the gear in `part` is: its biggest part's radius, in world
   * units (0 with none) — a disc thrown from it is drawn this size. */
  heldRadius(part: string): number {
    let r = 0;
    for (const i of this.heldMeshes[part] ?? [])
      r = Math.max(r, this.model.spheres[i].radius);
    return r * MODEL_SCALE * this.root.scale.x;
  }

  /**
   * Where the gear in `part` is, in the world: the middle of its parts
   * (posed even while hidden), or — with nothing there — the palm of its
   * arm. Call after update().
   */
  heldWorldPosition(part: string, out: THREE.Vector3): THREE.Vector3 {
    const at = this.heldMeshes[part];
    if (!at?.length) {
      const arm = HELD_ARM[part] as "arm-l" | "arm-r" | undefined;
      return this.handWorldPosition(out, arm);
    }
    out.set(0, 0, 0);
    for (const i of at) out.add(this.meshes[i].position);
    out.multiplyScalar(1 / at.length);
    this.root.updateWorldMatrix(true, true);
    const parent = this.meshes[at[0]].parent;
    return parent ? parent.localToWorld(out) : out;
  }

  /**
   * Puts its class gear on display: nothing else of it is drawn, and `root`
   * is turned and moved so the gear stands about its parent's origin, its
   * length up (+y) and its face to the front (+z). `box` is set to what the
   * gear takes up there. False (and nothing done) with no gear. For a model
   * made only for that: called before `root` is put anywhere, and it isn't
   * update()d again.
   */
  displayGear(box: THREE.Box3): boolean {
    const at = Object.values(this.heldMeshes).flat();
    const socket = at.length > 0 ? this.model.spheres[at[0]].held : undefined;
    if (!socket) return false;
    // Posed as it rests: slung on the back.
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    this.update(0, 0);
    this.root.updateMatrixWorld(true);
    const gear = new Set(at.map((i) => this.meshes[i]));
    this.root.traverse((o) => {
      const drawn = o as THREE.Mesh & THREE.Points & THREE.Line;
      if (drawn.isMesh || drawn.isPoints || drawn.isLine)
        o.visible = gear.has(drawn);
    });
    const inRoot = new THREE.Matrix4()
      .copy(this.root.matrixWorld)
      .invert()
      .multiply(this.creature.matrixWorld);
    const up = new THREE.Vector3(...socket.long).transformDirection(inRoot);
    const front = new THREE.Vector3(...socket.face).transformDirection(inRoot);
    front.addScaledVector(up, -front.dot(up)).normalize();
    const turn = new THREE.Matrix4()
      .makeBasis(new THREE.Vector3().crossVectors(up, front), up, front)
      .transpose();
    this.root.quaternion.setFromRotationMatrix(turn);
    this.root.updateMatrixWorld(true);
    box.makeEmpty();
    for (const mesh of gear) box.expandByObject(mesh);
    // About the middle of what it takes up.
    const middle = box.getCenter(new THREE.Vector3());
    this.root.position.sub(middle);
    box.translate(middle.negate());
    return true;
  }

  /** Advances the animation and poses the parts. Call every frame. */
  update(dt: number, speed: number): void {
    // A frame after a long stall (hidden page, wake) must not simulate the
    // whole gap: stepLay alone runs dt*240 iterations.
    dt = Math.min(dt, 0.1);
    this.lastDt = dt;
    // Walking off stands it up from the floor.
    if (this.floorSit && speed > 0.3) this.floorSit = false;
    stepAnimation(this.anim, dt, speed);
    this.stepDance(dt);
    if (this.surge) {
      // No surges on a sway: there's no beat to land them on.
      stepSurge(
        this.surge,
        dt,
        this.danceClock,
        this.dancing && this.calmWeight < 0.5,
        this.surgeTuning,
      );
    }
    this.stepSit(dt);
    this.stepLay(dt);
    this.stepJump(dt);
    this.stepDraw(dt);
    this.stepCast(dt);
    this.stepCatch(dt);
    this.stepEmote(dt);
    this.swing(dt);
    // A spin hop turns it once round, eased in and out.
    const u = this.spinPhase;
    const cheer =
      this.timedEmote === "cheer" && this.emoteTime !== undefined
        ? cheerSpin(this.emoteTime / CHEER_SECONDS)
        : 0;
    this.turn.rotation.y =
      this.heading +
      (u === undefined ? 0 : u * u * (3 - 2 * u) * Math.PI * 2) +
      cheer;
    this.pose();
    this.animateBody();
    this.stepWater(dt);
    this.drawCloak();
    this.follow(dt, speed);
    this.stepWalkerAlong(dt, speed);
    this.sparkles?.update(dt);
    this.shimmer?.update(dt);
    this.smoke?.update(dt);
  }

  /** Walks its walker on after it (or keeps it sat, pinned), and poses it. */
  private stepWalkerAlong(dt: number, speed: number) {
    const walker = this.walker;
    if (!walker) return;
    const { host, model } = walker;
    const state = walking(walker);
    if (walker.pinned) {
      host.dancing = this.danceWeight > 0.5;
      stepWalker(walker, 0, dt);
      // Pinned in its own stage's space: no root to move it through.
      poseWalker(walker);
      return;
    }
    this.inFrame(this.root, host.position);
    host.scale = this.root.getWorldScale(scratchScale).y;
    host.heading = this.heading;
    host.dancing = this.danceWeight > 0.5;
    host.sitting = this.sitting || this.floorSit;
    host.afk = this.afk;
    host.groundAt = this.groundAt ?? undefined;
    host.walkable = this.walkable ?? undefined;
    host.icy = this.icy ?? undefined;
    host.clear = this.pathClear ?? undefined;
    host.prop = this.propForCat();
    host.facing = this.homeFacing;
    state.glanceAt = this.catGlanceAt;
    if (dt <= 0 && !state.started) return;
    stepWalker(walker, speed, dt);
    // Its handle folds down flat while the walker's up there.
    const on = catOnProp(state);
    for (const p of this.props) {
      if (!p.ground) continue;
      p.fold = THREE.MathUtils.damp(p.fold, on ? 1 : 0, 10, dt);
      foldHandle(p.group, p.fold);
    }
    model.group.visible = true;
    // Posed in world terms, then brought into the root's space (which
    // carries the herzie's scale already).
    poseWalker(walker);
    this.frameToRoot(model.group.position);
  }

  /** Its boombox, as its cat sees it (round its middle, and its top), in
   * the world; null when it has none or it isn't fully shown. */
  private propForCat(): CatProp | null {
    if (this.accessoryAmount < 0.99) return null;
    const p = this.props.find((q) => q.ground);
    if (!p?.group.parent) return null;
    const box = propBodyBox(p.group, scratchBox);
    if (!box) return null;
    const out = this.catProp;
    out.x = (box.min.x + box.max.x) / 2;
    out.z = (box.min.z + box.max.z) / 2;
    out.r = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
    out.top = box.max.y;
    // Set down facing Home's camera (see setAccessoryHeading): its frame's
    // front (−z in creature space, before the prop's own turn) points there.
    const parent = p.group.parent;
    if (parent) {
      scratch.set(0, 0, -1).transformDirection(parent.matrixWorld);
      out.facing = Math.atan2(scratch.x, scratch.z);
    } else out.facing = undefined;
    return out;
  }

  /**
   * Hop: a quick ballistic arc of the body alone — the root (and whatever
   * moves it) stays on the ground, so it never stops it walking or turning.
   * Pressed in the air, it jumps again on landing if that's soon. Seated, it
   * doesn't. Returns whether it took off.
   */
  jump(): boolean {
    if (this.floorSit) {
      this.floorSit = false;
      return false;
    }
    if (this.sitting || this.sitWeight > 0.01) return false;
    if (this.airTime !== undefined) {
      this.jumpBuffer = JUMP_BUFFER_SECONDS;
      return false;
    }
    this.airTime = 0;
    this.landTime = undefined;
    this.jumps += 1;
    return true;
  }

  /**
   * Plays an emote (emotes.ts). A wave raises an arm and waves it; a herzie
   * without arms (stage 1) does a little spin hop instead — the body only,
   * like a jump, so it never stops it walking, and it doesn't count as a
   * jump (other clients get the emote, not a jump flag). Waving again while
   * a wave plays carries it on, with another hop at stage 2. Returns
   * whether it played: not for an unknown emote, nor a spin while seated or
   * already spinning.
   */
  emote(id: string): boolean {
    if (id === "sit") {
      // Sit down where it stands, or get up again. Not on a seat.
      if (this.sitting) return false;
      this.floorSit = !this.floorSit;
      return true;
    }
    if (id === "cheer" || id === "micdrop") {
      if (this.sitting) return false;
      if (this.emoteTime !== undefined && this.emoteMove === "spin")
        return false;
      // Up off the floor first; one emote replaces another.
      this.floorSit = false;
      const arm =
        this.armAt[WAVE_ARM] >= 0
          ? WAVE_ARM
          : this.armAt[CAST_ARM] >= 0
            ? CAST_ARM
            : null;
      this.emoteMove = id;
      this.waveArmPart = arm ?? WAVE_ARM;
      this.emoteTime = 0;
      this.waveAgain = false;
      this.waveHopTime = undefined;
      // The last mic is still falling, or only just landed: a moment after it
      // has (MIC_RECAST_SECONDS), the next replaces it.
      const last = this.mic?.drop;
      if (
        id === "micdrop" &&
        last &&
        (last.landedAt === null ||
          last.age - last.landedAt < MIC_RECAST_SECONDS)
      )
        return false;
      if (id === "micdrop") {
        // Built on first use, so no one else carries a mic around.
        this.mic ??= this.buildMic();
        this.stowMic(this.mic);
      }
      return true;
    }
    if (id !== "wave") return false;
    if (this.emoteTime !== undefined && this.emoteMove === "wave") {
      this.waveAgain = true;
      return true;
    }
    if (this.emoteTime !== undefined && this.emoteMove === "spin") return false;
    const arm =
      this.armAt[WAVE_ARM] >= 0
        ? WAVE_ARM
        : this.armAt[CAST_ARM] >= 0
          ? CAST_ARM
          : null;
    if (arm) {
      this.emoteMove = "wave";
      this.waveArmPart = arm;
    } else {
      if (this.sitting || this.sitWeight > 0.01) return false;
      this.emoteMove = "spin";
    }
    this.emoteTime = 0;
    this.waveAgain = false;
    this.waveHopTime = arm && !this.hasLegs ? 0 : undefined;
    return true;
  }

  /** Whether an emote is playing. */
  get emoting(): boolean {
    return this.emoteTime !== undefined;
  }

  private stepEmote(dt: number) {
    if (this.waveHopTime !== undefined) {
      this.waveHopTime += dt;
      if (this.waveHopTime >= WAVE_HOP_SECONDS) this.waveHopTime = undefined;
    }
    if (this.emoteTime === undefined) return;
    this.emoteTime += dt;
    const move = this.emoteMove;
    if (move === "cheer" || move === "micdrop") {
      if (this.emoteTime >= timedEmoteSeconds(move)) {
        this.emoteTime = undefined;
      }
      return;
    }
    const spin = move === "spin";
    if (!spin && this.waveAgain) {
      // Waved again. With the arm up, go back whole swings, which looks
      // the same: the hand just keeps waving. Too early for that, it
      // waits; once the arm's on its way down, a new wave follows this one.
      const phase = this.emoteTime / EMOTE_SECONDS;
      const back = Math.floor((phase - WAVE_HOLD.from) / WAVE_SWING_PHASE);
      if (back >= 1 && phase <= WAVE_HOLD.to) {
        this.emoteTime -= back * WAVE_SWING_PHASE * EMOTE_SECONDS;
        this.waveAgain = false;
        if (!this.hasLegs && this.waveHopTime === undefined)
          this.waveHopTime = 0;
      }
    }
    if (this.emoteTime < (spin ? SPIN_HOP_SECONDS : EMOTE_SECONDS)) return;
    if (!spin && this.waveAgain) {
      this.waveAgain = false;
      this.emoteTime = 0;
      if (!this.hasLegs && this.waveHopTime === undefined) this.waveHopTime = 0;
      return;
    }
    this.emoteTime = undefined;
    // Down from the spin hop: the jump's landing squash.
    if (spin && this.airTime === undefined) this.landTime = 0;
  }

  /** The timed emote playing (bow, cheer, mic drop), if one is. */
  private get timedEmote(): PoseEmote | undefined {
    const m = this.emoteMove;
    return this.emoteTime !== undefined && (m === "cheer" || m === "micdrop")
      ? m
      : undefined;
  }

  /** The mic a mic drop holds: a dark handle and a silver head, hidden
   * until then. Sized to the hand (1 = the hand's radius). */
  private buildMic() {
    // Flat materials, shaded by hand: the Town's lights leave a lit one near
    // black. Each vertex runs from `low` (down) to `high` (up); creature
    // space is upside down, so up is -y here.
    const shaded = (
      geo: THREE.BufferGeometry,
      low: string,
      high: string,
    ): THREE.BufferGeometry => {
      geo.computeBoundingBox();
      const { min, max } = geo.boundingBox as THREE.Box3;
      const pos = geo.getAttribute("position");
      const lo = new THREE.Color(low);
      const hi = new THREE.Color(high);
      const c = new THREE.Color();
      const colors = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const t = (max.y - pos.getY(i)) / Math.max(1e-6, max.y - min.y);
        c.copy(lo).lerp(hi, t);
        colors.set([c.r, c.g, c.b], i * 3);
      }
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      return geo;
    };
    const paint = new THREE.MeshBasicMaterial({ vertexColors: true });
    // The ball is a grille: a dark dotted pattern, in rows that stagger.
    const textures: THREE.Texture[] = [];
    const grille = new THREE.MeshBasicMaterial({ vertexColors: true });
    const dots = micGrilleTexture();
    if (dots) {
      grille.map = dots;
      textures.push(dots);
    }
    const handle = shaded(
      new THREE.CylinderGeometry(0.2, 0.25, 1.9, 10),
      "#101015",
      "#3a3a46",
    );
    const head = shaded(
      new THREE.SphereGeometry(0.56, 16, 12),
      "#6a6f80",
      "#c9cfdf",
    );
    const ring = shaded(
      new THREE.CylinderGeometry(0.4, 0.34, 0.16, 12),
      "#15151b",
      "#30303c",
    );
    const group = new THREE.Group();
    const h = new THREE.Mesh(handle, paint);
    h.position.y = -0.15;
    const t = new THREE.Mesh(head, grille);
    t.position.y = -1.35;
    const r = new THREE.Mesh(ring, paint);
    r.position.y = -0.92;
    for (const m of [h, t, r]) {
      m.castShadow = true;
      group.add(m);
    }
    group.visible = false;
    this.creature.add(group);
    return {
      group,
      materials: [paint, grille],
      geometries: [handle, head, ring],
      textures,
      drop: null,
    };
  }

  /** The mic put away: off the floor and back in the herzie, unseen. */
  private stowMic(mic: NonNullable<HerzieModel["mic"]>) {
    mic.drop = null;
    mic.group.visible = false;
    if (mic.group.parent !== this.creature) this.creature.add(mic.group);
  }

  /** The mic of a mic drop: held up straight in the hand until it opens,
   * then let go into the world, where it falls, bounces, rolls onto its
   * side and stays put — not following the herzie — until it fades. Call
   * after the parts are posed. */
  private poseMic() {
    const mic = this.mic;
    if (!mic) return;
    if (mic.drop) {
      this.stepMicDrop(mic, mic.drop);
      return;
    }
    const { group } = mic;
    const kind = this.timedEmote;
    if (kind !== "micdrop" || this.emoteTime === undefined) {
      group.visible = false;
      return;
    }
    const phase = this.emoteTime / MIC_DROP_SECONDS;
    const armAt = this.armAt[this.waveArmPart];
    let r: number;
    if (armAt >= 0) {
      group.position.copy(this.meshes[armAt].position);
      r = this.model.spheres[armAt].radius;
    } else {
      // No arms: held up beside the head, as the cast hand is.
      const head = this.popHand?.head;
      if (!head) {
        group.visible = false;
        return;
      }
      // No hand to hold it: it appears beside the head, growing from a
      // point, and drops (the way it goes at the end, backwards).
      group.position.set(
        head.center[0] - head.radius * 2.1,
        head.center[1] + head.radius * 0.35,
        head.center[2] - head.radius * 0.3,
      );
      r = head.radius * POP_HAND * 1.4;
    }
    r *= MIC_SIZE;
    group.scale.setScalar(r);
    // Held out level, lengthways in the fist: the ball (its -y) pointing
    // forward, a touch out to the arm's own side.
    const outward =
      armAt >= 0 ? Math.sign(this.model.spheres[armAt].center[0]) || 1 : -1;
    group.quaternion.setFromUnitVectors(
      micDown,
      micPoint.set(outward * 0.12, 0, -1).normalize(),
    );
    group.visible = true;
    if (armAt < 0) {
      // Nothing to hold it: it's in the world from the start (so it doesn't
      // follow the herzie about), growing in where it appears.
      this.releaseMic(
        mic,
        MIC_ARMLESS_RELEASE * MIC_DROP_SECONDS,
        MIC_ARMLESS_GROW * MIC_DROP_SECONDS,
      );
    } else if (phase >= MIC_DROP_RELEASE) this.releaseMic(mic);
  }

  /** Lets the mic go: out of the herzie and into the world where it is. */
  private releaseMic(
    mic: NonNullable<HerzieModel["mic"]>,
    hold = 0,
    growSeconds = 0,
  ) {
    const { group } = mic;
    // Into the scene itself: whatever the herzie is parented to (the Town's
    // player group) moves with it, and the mic stays where it lands.
    let world: THREE.Object3D | null = this.root.parent;
    while (world?.parent) world = world.parent;
    if (!world) {
      // Nowhere to leave it.
      group.visible = false;
      return;
    }
    group.updateWorldMatrix(true, false);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const size = new THREE.Vector3();
    group.matrixWorld.decompose(pos, quat, size);
    const scale = this.root.getWorldScale(new THREE.Vector3()).y;
    const h = Math.max(0.1, this.height * scale);
    const r = size.y;
    const floor =
      this.groundAt?.(pos.x, pos.z) ??
      this.root.getWorldPosition(new THREE.Vector3()).y;
    world.attach(group);
    // One that grows in starts from nothing: not a frame at full size first.
    group.scale.setScalar(growSeconds > 0 ? 1e-4 : r);
    mic.drop = {
      pos,
      // Let go, not thrown: it drops from the open hand.
      vel: new THREE.Vector3(0, 0, 0),
      base: quat,
      lean: micLean(quat),
      tilt: 0,
      hold,
      growSeconds,
      landedAt: null,
      r,
      h,
      floor,
      lying: false,
      age: 0,
    };
  }

  /** One step of the let-go mic, in world space. */
  private stepMicDrop(
    mic: NonNullable<HerzieModel["mic"]>,
    d: NonNullable<NonNullable<HerzieModel["mic"]>["drop"]>,
  ) {
    const { group } = mic;
    const dt = this.lastDt;
    d.age += dt;
    if (d.age > d.hold) {
      d.vel.y -= 9 * d.h * dt;
      d.pos.addScaledVector(d.vel, dt);
    }
    // Once down it tips to rest on both the ball and the end of the handle:
    // the ball is wider, so lying dead level would leave the handle in the air.
    if (d.landedAt !== null) d.tilt += (1 - d.tilt) * Math.min(1, 12 * dt);
    group.quaternion.identity().slerp(d.lean, d.tilt).multiply(d.base);
    // Down onto the floor under it, on whichever part of it is lowest.
    const ground = this.groundAt?.(d.pos.x, d.pos.z) ?? d.floor;
    const low = micLowest(group.quaternion) * d.r;
    if (d.pos.y + low <= ground) {
      d.pos.y = ground - low;
      if (d.landedAt === null) d.landedAt = d.age;
      if (d.vel.y < 0) {
        const settled = Math.abs(d.vel.y) < 0.4 * d.h;
        d.vel.y = settled ? 0 : -d.vel.y * 0.38;
        if (settled) d.lying = true;
      }
      const drag = Math.exp(-8 * dt);
      d.vel.x *= drag;
      d.vel.z *= drag;
    }
    group.position.copy(d.pos);
    const grow = d.growSeconds > 0 ? smooth(0, d.growSeconds, d.age) : 1;
    const fade = smooth(
      MIC_STAY_SECONDS,
      MIC_STAY_SECONDS + 0.8,
      d.age - d.hold,
    );
    group.scale.setScalar(Math.max(1e-4, d.r * grow * (1 - fade)));
    if (fade >= 1) this.stowMic(mic);
  }

  /** 0..1 through the spin hop; undefined when not spinning. */
  private get spinPhase(): number | undefined {
    return this.emoteMove === "spin" && this.emoteTime !== undefined
      ? Math.min(1, this.emoteTime / SPIN_HOP_SECONDS)
      : undefined;
  }

  /** Whether it's off the ground, mid-jump. */
  get airborne(): boolean {
    return this.airTime !== undefined;
  }

  /** How high the body is off the ground mid-jump, in world units. */
  get jumpHeight(): number {
    const t = this.airTime;
    return t === undefined
      ? 0
      : Math.max(0, JUMP_SPEED * t - 0.5 * JUMP_GRAVITY * t * t);
  }

  private stepJump(dt: number) {
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (this.airTime !== undefined) {
      this.airTime += dt;
      if (this.airTime < JUMP_AIR_SECONDS) return;
      this.airTime = undefined;
      this.landTime = 0;
      if (this.jumpBuffer > 0) {
        this.jumpBuffer = 0;
        this.jump();
      }
    } else if (this.landTime !== undefined) {
      this.landTime += dt;
      if (this.landTime >= LAND_SECONDS) this.landTime = undefined;
    }
  }

  /**
   * Picks up where `from` left off: the same herzie rebuilt (other gear put
   * on) carries on as it was — where it stands and faces, mid-step, mid-
   * dance, mid-jump — and its spirit or cat stays where it was, doing what
   * it was doing, rather than starting over somewhere new. Call it on the
   * new one before `from` is disposed.
   */
  carryOver(from: HerzieModel): void {
    this.root.position.copy(from.root.position);
    this.root.quaternion.copy(from.root.quaternion);
    this.heading = from.heading;
    this.bodyAngle = from.bodyAngle;
    this.lastHeading = from.lastHeading;
    Object.assign(this.anim, from.anim);
    this.dancing = from.dancing;
    this.musicBeat = from.musicBeat;
    this.danceWeight = from.danceWeight;
    this.danceTime = from.danceTime;
    this.calmWeight = from.calmWeight;
    this.danceClock = from.danceClock;
    this.beatScale = from.beatScale;
    this.sitting = from.sitting;
    this.floorSit = from.floorSit;
    this.layAngle = from.layAngle;
    this.layVel = from.layVel;
    this.layWant = from.layWant;
    this.layWindup = from.layWindup;
    this.layArrived = from.layArrived;
    this.sitWeight = from.sitWeight;
    this.jumps = from.jumps;
    this.airTime = from.airTime;
    this.landTime = from.landTime;
    this.jumpBuffer = from.jumpBuffer;
    this.afk = from.afk;
    this.homeFacing = from.homeFacing;
    if (from.lastWorld) this.lastWorld = from.lastWorld.clone();
    this.worldVelocity.copy(from.worldVelocity);
    // Its water, sloshing as it was.
    if (this.water && from.water) {
      this.water.sim = from.water.sim;
      this.water.facing = from.water.facing;
      this.water.radius = from.water.radius;
    }
    // Its set shimmer's sparkles, so equipping something doesn't blink them.
    if (this.shimmer && from.shimmer) this.shimmer.carryOver(from.shimmer);
    // Its pipe's smoke, likewise.
    if (this.smoke && from.smoke) this.smoke.carryOver(from.smoke);
    // Its companion, if it's the same kind: the new one takes over the old
    // one's state (where it is, its errand, its pose), keeping its own
    // build (its slot and clearance follow the new gear).
    if (this.follower && from.follower) {
      this.follower.state = from.follower.state;
    }
    // Its walker likewise, if it's the same kind.
    const to = this.walker;
    const was = from.walker;
    if (to && was && !to.pinned && !was.pinned) {
      if (to.kind === "cat" && was.kind === "cat") to.state = was.state;
      else if (to.kind === "dog" && was.kind === "dog") to.dog = was.dog;
    }
  }

  /** The space it lives in (null: the world's; see frameSpace). */
  get frame(): THREE.Object3D | null {
    return this.frameSpace;
  }

  /** Moves it into another space (a ship's deck, or back to the world's),
   * carrying everything it remembers there across, so its cat, its
   * companion and its cloth carry on as they were, not jumping. */
  setFrame(next: THREE.Object3D | null): void {
    if (next === this.frameSpace) return;
    // Old space → world → new space.
    const m = new THREE.Matrix4();
    if (this.frameSpace) {
      this.frameSpace.updateWorldMatrix(true, false);
      m.copy(this.frameSpace.matrixWorld);
    }
    if (next) {
      next.updateWorldMatrix(true, false);
      m.premultiply(next.matrixWorld.clone().invert());
    }
    const turn = new THREE.Quaternion();
    m.decompose(new THREE.Vector3(), turn, new THREE.Vector3());
    const yaw = new THREE.Euler().setFromQuaternion(turn, "YXZ").y;
    const at = (v: THREE.Vector3 | null) => v?.applyMatrix4(m);
    const along = (v: THREE.Vector3 | null) => v?.applyQuaternion(turn);
    at(this.lastWorld);
    along(this.worldVelocity);
    if (this.cloak) {
      at(this.cloak.lastWorld);
      along(this.cloak.worldVelocity);
    }
    if (this.water) reframeWater(this.water.sim, yaw);
    const f = this.follower?.state;
    if (f) {
      at(f.position);
      at(f.anchor);
      at(f.target);
      along(f.velocity);
      f.heading += yaw;
      f.slotHeading += yaw;
    }
    const c = this.walker && !this.walker.pinned ? walking(this.walker) : null;
    if (c) {
      at(c.position);
      at(c.hostLast);
      at(c.target);
      at(c.pounceFrom);
      at(c.pounceTo);
      along(c.hostVelocity);
      along(c.slide);
      c.heading += yaw;
      c.slotHeading += yaw;
    }
    this.frameSpace = next;
  }

  /** Where `obj` is in its frame's space. */
  private inFrame(obj: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
    obj.updateWorldMatrix(true, false);
    obj.getWorldPosition(out);
    return this.frameSpace ? this.frameSpace.worldToLocal(out) : out;
  }

  /** A point in its frame's space, into its root's. */
  private frameToRoot(v: THREE.Vector3): THREE.Vector3 {
    if (this.frameSpace) this.frameSpace.localToWorld(v);
    return this.root.worldToLocal(v);
  }

  /**
   * Draws what it has out in the world in to its own middle: its companion
   * (a spirit, or one on foot) and its pipe's smoke. 0 leaves them where
   * they are, 1 has them right there. They're placed in the world, so a
   * host that scales the herzie away whole (a hatching's hole) would leave
   * them shrinking, or hanging, where they were: with this they go the
   * same way. For after update(), on each frame it applies.
   */
  gatherIn(amount: number): void {
    if (this.smoke) {
      this.root.updateWorldMatrix(true, false);
      this.smoke.gather(
        this.root.localToWorld(scratch.set(0, this.centerHeight, 0)),
        amount,
      );
    }
    if (amount <= 0) return;
    const node =
      this.follower?.group ??
      (this.walker && !this.walker.pinned ? this.walker.model.group : null);
    if (!node) return;
    const at = node.position;
    // Nowhere (the root was scaled to nothing when it was placed): there.
    if (amount >= 1 || !Number.isFinite(at.x + at.y + at.z))
      at.set(0, this.centerHeight, 0);
    else at.lerp(scratch.set(0, this.centerHeight, 0), amount);
  }

  /** Whether it has a floating companion of its own (a spirit) to send. */
  get hasCompanion(): boolean {
    return (
      this.follower !== null || (this.walker !== null && !this.walker.pinned)
    );
  }

  /** How its companion gets about: flying (a spirit) or on foot (the cat,
   * the robot dog); null with none. */
  get companionKind(): "flyer" | "walker" | null {
    if (this.walker && !this.walker.pinned) return "walker";
    return this.follower ? "flyer" : null;
  }

  /** Its floating companion's own node (the companion's core at its
   * origin), to hang something over it; null with none, or one on foot. */
  get companionNode(): THREE.Object3D | null {
    return this.follower?.group ?? null;
  }

  /** On foot, sent to fetch: whether it has pounced on it yet. */
  get companionCaught(): boolean {
    return this.walker !== null && catHasCaught(walking(this.walker));
  }

  /** Sends the companion to `point` (world space) and keeps it there until
   * called again with null, when it flies back to its herzie. */
  fetch(point: THREE.Vector3 | null): void {
    const walker = this.walker;
    if (walker && !walker.pinned) {
      const state = walking(walker);
      if (!point) state.target = null;
      else {
        state.target ??= new THREE.Vector3();
        state.target.copy(point);
      }
      return;
    }
    const f = this.follower;
    if (!f) return;
    if (!point) {
      f.state.target = null;
      return;
    }
    f.state.target ??= new THREE.Vector3();
    f.state.target.copy(point);
  }

  /** Where the companion is (world space, its core); null with none. */
  companionPosition(out: THREE.Vector3): THREE.Vector3 | null {
    // On foot: the middle of it, halfway down from its mouth to the ground
    // under it (what it fetches goes into it, as into a floating spirit).
    const walker = this.walker;
    if (walker && !walker.pinned) {
      walker.model.mouthPosition(out);
      const feet = walking(walker).position;
      out.set((out.x + feet.x) / 2, (out.y + feet.y) / 2, (out.z + feet.z) / 2);
      return out;
    }
    return this.follower ? out.copy(this.follower.state.position) : null;
  }

  /** Flies the companion on after the herzie, in the world. */
  private follow(dt: number, speed: number) {
    const f = this.follower;
    if (!f) return;
    const { host, state } = f;
    // Fresh: a host may have moved it (or what it's on) this frame.
    this.inFrame(this.root, host.position);
    host.scale = this.root.getWorldScale(scratchScale).y;
    host.heading = this.heading;
    host.dancing = this.danceWeight > 0.5;
    stepCompanion(state, host, speed, dt);
    f.group.position.copy(state.position);
    let heading = state.heading;
    let pitch = state.pitch;
    const surge = this.surge;
    if (surge) {
      // Lifted on the music, and over toward the herzie (world units).
      const unit = MODEL_SCALE * host.scale;
      const dx = host.position.x - state.position.x;
      const dz = host.position.z - state.position.z;
      const d = Math.hypot(dx, dz);
      f.group.position.y += surge.y * unit;
      if (d > 1e-6) {
        f.group.position.x += (dx / d) * surge.x * unit;
        f.group.position.z += (dz / d) * surge.x * unit;
        // Glancing at the herzie: turned toward it, never past it.
        let toward = Math.atan2(dx, dz) - heading;
        toward -= Math.round(toward / (Math.PI * 2)) * Math.PI * 2;
        heading += Math.sign(toward) * Math.min(Math.abs(toward), surge.glance);
      }
      heading += surge.spin;
      pitch -= THREE.MathUtils.clamp(
        surge.v * SURGE_TILT,
        -SURGE_MAX_TILT,
        SURGE_MAX_TILT,
      );
      const [wide, tall] = surgeStretch(surge.v);
      f.yaw.scale.set(wide, tall, wide);
    }
    this.frameToRoot(f.group.position);
    f.yaw.rotation.set(pitch, heading, state.roll, "YXZ");
  }

  /** Swings anything dangling with the turn since last time, and settles
   * it. update() does this; a host holding the rest of the animation still
   * (update(0, 0)) can call it on its own, so a spin still swings. */
  swing(dt: number): void {
    if (Number.isNaN(this.lastHeading)) this.lastHeading = this.heading;
    let turned = this.heading - this.lastHeading;
    turned -= Math.round(turned / (Math.PI * 2)) * Math.PI * 2;
    this.lastHeading = this.heading;
    this.bodyAngle -= turned;
    const motion = this.motionThisFrame(dt);
    this.stepThreads(dt, turned, motion);
    this.stepTie(dt, turned, motion);
    this.stepWings(dt, motion);
    this.stepHalo(dt, motion);
    this.stepCloak(dt, turned);
    if (!this.dangles || !this.canDangle) {
      this.dangleSim = null;
      this.dangle = undefined;
      return;
    }
    // Nothing to do until it turns.
    if (!this.dangleSim && turned === 0) return;
    this.dangleSim ??= createDangleSim(this.bodyAngle - turned);
    stepDangle(this.dangleSim, this.bodyAngle, dt, this.dangleConfig);
    if (isDangleSettled(this.dangleSim, this.bodyAngle)) {
      this.dangleSim = null;
      this.dangle = undefined;
    } else {
      this.dangle = dangleState(
        this.dangleSim,
        this.bodyAngle,
        this.dangleConfig,
      );
    }
  }

  /** How it moved this frame, in creature space: its speeding up and its
   * velocity (smoothed over a few frames, as moves don't land evenly on
   * them), nothing on the first, or across a jump (a portal, a respawn).
   * Called once a frame: it remembers where it was. */
  private motionThisFrame(dt: number): {
    accel: [number, number, number];
    velocity: [number, number, number];
  } {
    const now = this.inFrame(this.root, new THREE.Vector3());
    let accel = new THREE.Vector3();
    if (this.lastWorld && dt > 0) {
      const velocity = now.clone().sub(this.lastWorld).divideScalar(dt);
      if (velocity.length() > THREAD_JUMP_SPEED) {
        this.worldVelocity.set(0, 0, 0);
      } else {
        const before = this.worldVelocity.clone();
        this.worldVelocity.lerp(velocity, 1 - Math.exp(-dt / THREAD_SMOOTHING));
        accel = this.worldVelocity.clone().sub(before).divideScalar(dt);
      }
    }
    this.lastWorld = now;
    // Into creature space: unturned, upright flipped (y down, front −z),
    // and in creature units.
    const c = Math.cos(this.heading);
    const sn = Math.sin(this.heading);
    const toCreature = (v: THREE.Vector3): [number, number, number] => [
      (c * v.x - sn * v.z) / MODEL_SCALE,
      -v.y / MODEL_SCALE,
      -(sn * v.x + c * v.z) / MODEL_SCALE,
    ];
    return {
      accel: toCreature(accel),
      velocity: toCreature(this.worldVelocity),
    };
  }

  /** Swings gear hung on threads (the discs) with how it moved this frame:
   * across the world (from where its root is) and round (`turned`). */
  private stepThreads(
    dt: number,
    turned: number,
    motion: ReturnType<HerzieModel["motionThisFrame"]>,
  ) {
    const threads = this.threads;
    if (!threads) return;
    if (dt > 0) {
      stepThreadSim(
        threads.sim,
        threads.rig,
        dt,
        {
          offset: this.torsoOffset,
          accel: motion.accel,
          velocity: motion.velocity,
          // Turned upright, its heading's turn is the other way round its y.
          turnRate: -turned / dt,
        },
        this.threadConfig,
      );
    }
    const sway = threadSway(threads.sim, threads.rig, this.torsoOffset);
    this.heldSway = {};
    threads.parts.forEach((part, i) => {
      if (this.heldSway) this.heldSway[part] = sway[i];
    });
  }

  /** Sways a necktie's blade with how it moved this frame, and carries the
   * tie with the torso's pose (its walk bob). */
  private stepTie(
    dt: number,
    turned: number,
    motion: ReturnType<HerzieModel["motionThisFrame"]>,
  ) {
    const tie = this.tie;
    if (!tie) return;
    tie.group.position.set(...this.torsoOffset);
    if (dt <= 0) return;
    stepTieSim(
      tie.sim,
      tie.rig,
      dt,
      {
        offset: this.torsoOffset,
        accel: motion.accel,
        velocity: motion.velocity,
        turnRate: -turned / dt,
      },
      this.tieConfig,
    );
    tie.ribbon.update(tie.sim.pos);
  }

  /** Beats its wings with how it moved this frame. */
  private stepWings(
    dt: number,
    motion: ReturnType<HerzieModel["motionThisFrame"]>,
  ) {
    this.wings?.update(dt, {
      offset: this.torsoOffset,
      velocity: motion.velocity,
      jump: this.jumpHeight / (this.creature.scale.y || MODEL_SCALE),
      sit: this.sitWeight,
    });
  }

  /** Flies its halo on, after where the pose has the head and with how it
   * moved this frame. */
  private stepHalo(
    dt: number,
    motion: ReturnType<HerzieModel["motionThisFrame"]>,
  ) {
    const halo = this.halo;
    if (!halo) return;
    const at = this.meshes[halo.at].position;
    halo.model.update(dt, {
      anchor: [
        at.x + halo.offset.x,
        at.y + halo.offset.y,
        at.z + halo.offset.z,
      ],
      velocity: motion.velocity,
      jump: this.jumpHeight / (this.creature.scale.y || MODEL_SCALE),
      sit: this.sitWeight,
    });
  }

  /** Moves its water on with how its body moved this frame, finds where
   * its surface sits now, and tells its glass (herzieMaterial's WATER).
   * With no time passed (a held view), only the last two: the body may
   * have been turned. */
  private stepWater(dt: number) {
    const water = this.water;
    if (!water) return;
    const { sim, parts, uniforms } = water;
    this.creature.updateWorldMatrix(true, false);
    const world = this.creature.matrixWorld;
    const e = world.elements;
    // Scaled to nothing (out of sight, in a hatching's hole): it has no
    // axes to lay its water along, and they'd come out NaN. Three takes a
    // Float32Array that starts with one for an array of vectors and throws,
    // on every frame it's asked to draw. Its water's left as it was (and
    // which way it faced is forgotten: back, it hasn't turned).
    if (world.determinant() === 0) {
      water.facing = Number.NaN;
      return;
    }

    // The middle of its water: its parts', by their size. Followed in its
    // frame's space, so a ship's deck carries it along without throwing it.
    let size = 0;
    waterAt.set(0, 0, 0);
    for (const { mesh, radius } of parts) {
      const k = radius ** 3;
      waterAt.addScaledVector(mesh.position, k);
      size += k;
    }
    waterAt.divideScalar(size).applyMatrix4(world);
    this.frameSpace?.worldToLocal(waterAt);
    const facing = this.turn.rotation.y;
    if (dt > 0) {
      let turned = Number.isNaN(water.facing) ? 0 : facing - water.facing;
      turned -= Math.round(turned / (Math.PI * 2)) * Math.PI * 2;
      waterInput.position[0] = waterAt.x;
      waterInput.position[1] = waterAt.y;
      waterInput.position[2] = waterAt.z;
      waterInput.turnRate = turned / dt;
      waterInput.radius = water.radius;
      stepWater(sim, dt, waterInput, WATER_CONFIG);
    }
    water.facing = facing;

    // Its surface's normal in the world: straight up, tipped by its slope
    // (which is along its frame's axes).
    const surface = waterSurface(sim, WATER_CONFIG, waterShown);
    waterNormal.set(-surface.slopeX, 0, -surface.slopeZ);
    const steep = waterNormal.length();
    if (this.frameSpace && steep > 0) {
      waterNormal
        .transformDirection(this.frameSpace.matrixWorld)
        .multiplyScalar(steep);
    }
    waterNormal.y += 1;
    // The world's up and x (z follows) as creature space has them, by how
    // its planes lie: a squashed body's axes aren't quite the world's.
    waterUp.set(e[1], e[5], e[9]).normalize();
    waterX.set(e[0], e[4], e[8]);
    waterX.addScaledVector(waterUp, -waterX.dot(waterUp)).normalize();
    waterZ.crossVectors(waterX, waterUp);
    // And the surface's normal, along those.
    scratch.set(
      e[0] * waterNormal.x + e[1] * waterNormal.y + e[2] * waterNormal.z,
      e[4] * waterNormal.x + e[5] * waterNormal.y + e[6] * waterNormal.z,
      e[8] * waterNormal.x + e[9] * waterNormal.y + e[10] * waterNormal.z,
    );
    let nx = scratch.dot(waterX);
    let ny = scratch.dot(waterUp);
    let nz = scratch.dot(waterZ);
    const long = Math.hypot(nx, ny, nz);
    nx /= long;
    ny /= long;
    nz /= long;

    // The parts that hold it, as posed, along those axes too; and the
    // level that has all its water under it, however they lie.
    const held = uniforms.uWaterParts.value;
    for (let i = 0; i < parts.length; i++) {
      const at = parts[i].mesh.position;
      held[i * 4] = at.dot(waterX);
      held[i * 4 + 1] = at.dot(waterUp);
      held[i * 4 + 2] = at.dot(waterZ);
      held[i * 4 + 3] = parts[i].radius;
    }
    const level = levelFor(held, parts.length, nx, ny, nz, water.volume);
    // The middle of the surface: of the discs it cuts the parts in, by
    // their area. The widest of them is its radius.
    let ox = 0;
    let oy = 0;
    let oz = 0;
    let area = 0;
    let widest = 0;
    let lowest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < parts.length; i++) {
      const x = held[i * 4];
      const y = held[i * 4 + 1];
      const z = held[i * 4 + 2];
      const r = held[i * 4 + 3];
      const along = nx * x + ny * y + nz * z;
      lowest = Math.min(lowest, along - r);
      const over = level - along;
      const disc = r * r - over * over;
      if (disc <= 0) continue;
      ox += disc * (x + nx * over);
      oy += disc * (y + ny * over);
      oz += disc * (z + nz * over);
      area += disc;
      widest = Math.max(widest, disc);
    }
    if (area > 0) {
      ox /= area;
      oy /= area;
      oz /= area;
    } else {
      // Between parts, cutting none: the nearest point of it will do.
      ox = nx * level;
      oy = ny * level;
      oz = nz * level;
      widest = held[3] * held[3];
    }
    const radius = Math.sqrt(widest);
    // Its own space: those axes, about the middle of its surface.
    for (let i = 0; i < parts.length; i++) {
      held[i * 4] -= ox;
      held[i * 4 + 1] -= oy;
      held[i * 4 + 2] -= oz;
    }
    waterSpace.set(
      waterX.x,
      waterX.y,
      waterX.z,
      -ox,
      waterUp.x,
      waterUp.y,
      waterUp.z,
      -oy,
      waterZ.x,
      waterZ.y,
      waterZ.z,
      -oz,
      0,
      0,
      0,
      1,
    );
    uniforms.uWaterFrame.value.copy(world).invert().premultiply(waterSpace);
    uniforms.uWaterSurface.value.set(-nx / ny, -nz / ny, surface.dish, radius);
    const motion = uniforms.uWaterMotion.value;
    motion.x = surface.agitation;
    motion.y = Math.max(level - lowest, 1e-3);
    waterClock(sim.time, motion);
    // In the world's units, for its next step's vortex.
    water.radius = radius * Math.hypot(e[0], e[1], e[2]);
  }

  /** Nothing dangling is still moving. */
  get dangleSettled(): boolean {
    return (
      this.dangleSim === null &&
      (!this.tie || isTieSettled(this.tie.sim)) &&
      (!this.wings || this.wings.settled) &&
      (!this.halo || this.halo.model.settled) &&
      (!this.threads || isThreadSettled(this.threads.sim)) &&
      (!this.cloak ||
        this.clothDetail === "frozen" ||
        isCloakSettled(this.cloak.sim))
    );
  }

  /** Whether it wears a cloak. */
  get hasCloak(): boolean {
    return this.cloak !== null;
  }

  /** Builds its wings: on the torso's back, in pale silk with a blue
   * tip to every feather. Null without a torso. */
  private dressWings(
    spheres: Sphere[],
    lighting: HerzieLighting | undefined,
  ): Wings | null {
    let body: Sphere | undefined;
    for (const s of spheres) {
      if (s.zone === "wearable" || s.part !== "body") continue;
      if (!body || s.radius > body.radius) body = s;
    }
    if (!body) return null;
    return new Wings(
      { center: body.center, radius: body.radius },
      this.featherCloth(lighting),
      0,
    );
  }

  /** Eivind's feathers (his wings', his halo's): pale silk, each one
   * tipped blue. */
  private featherCloth(
    lighting: HerzieLighting | undefined,
  ): THREE.ShaderMaterial {
    const { colors } = this.model;
    const shadesOf = (hex: string) =>
      primitiveShading({ zone: "wearable", color: hex }, colors).shades;
    const material = herzieMaterial(
      primitiveShading({ zone: "wearable", color: "#f4f8fc" }, colors),
      0,
      null,
      this.scheme,
      lighting,
      1,
      {
        lining: shadesOf("#d6e6f7"),
        trim: shadesOf("#3f82d0"),
        finish: CLOTH_FINISH.silk,
        // Each feather's tip, blue.
        hemTrim: 0.16,
        collarTrim: 0,
      },
    );
    this.materials.push(material);
    return material;
  }

  /** Builds its halo: a ring that's a light of its own (as bright by night
   * as by day), a deeper gold round its edge, and, for when they come out,
   * feathered wings and a herzie's eyes. */
  private dressHalo(
    prop: HaloProp,
    lighting: HerzieLighting | undefined,
    seed: number,
  ): Halo {
    const glow = (hex: string) => {
      const material = ledMaterial(this.scheme, lighting);
      (material.uniforms.uShades.value as THREE.Color[])[2].set(hex);
      this.materials.push(material);
      return material;
    };
    const light = glow(prop.colors.light);
    const rim = glow(prop.colors.rim);
    // The wider shell, seen only where it stands out round the light.
    rim.side = THREE.BackSide;
    const { colors } = this.model;
    const paint = (zone: "eye" | "pupil") => {
      const material = herzieMaterial(
        primitiveShading({ zone }, colors),
        0,
        null,
        this.scheme,
        lighting,
      );
      this.materials.push(material);
      return material;
    };
    return new Halo(
      prop,
      {
        light,
        rim,
        feather: this.featherCloth(lighting),
        eye: paint("eye"),
        pupil: paint("pupil"),
        lid: glow(prop.colors.lid),
      },
      seed,
    );
  }

  /** Builds its cloak's cloth, mesh and brooches. */
  private dressCloak(
    style: CloakStyle,
    cut: { rig: CloakRig; parts: number[]; headAt: number; bodyAt: number },
    lighting: HerzieLighting | undefined,
  ): CloakRun {
    const { rig } = cut;
    const { spheres, colors } = this.model;
    const sim = createCloakSim(rig);
    // Where gear is slung on its back, the cloak is strapped down under it.
    for (const s of spheres) {
      if (!s.held) continue;
      const reachOf = s.radius + (s.shape ? Math.hypot(...s.shape.axis) : 0);
      for (let i = rig.cols; i < rig.n; i++) {
        const d =
          Math.hypot(
            rig.rest[i * 3] - s.center[0],
            rig.rest[i * 3 + 1] - s.center[1],
            rig.rest[i * 3 + 2] - s.center[2],
          ) - reachOf;
        const w = Math.max(0, Math.min(1, 1 - (d - 0.05) / 0.3));
        sim.strap[i] = Math.max(sim.strap[i], w);
      }
    }
    const sub = CLOAK_SMOOTHING;
    const w = (rig.cols - 1) * sub + 1;
    const h = (rig.rows - 1) * sub + 1;
    const surface = new Float32Array(w * h * 3);
    const normals = new Float32Array(w * h * 3);
    const uvs = new Float32Array(w * h * 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        uvs[(y * w + x) * 2] = x / (w - 1);
        uvs[(y * w + x) * 2 + 1] = y / (h - 1);
      }
    }
    // Two triangles a cell, wound so their front is the cloak's outside.
    const index: number[] = [];
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const a = y * w + x;
        const b = a + 1;
        const c = a + w;
        const d = c + 1;
        if (rig.outward > 0) index.push(a, b, c, b, d, c);
        else index.push(a, c, b, b, c, d);
      }
    }
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(surface, 3);
    position.setUsage(THREE.DynamicDrawUsage);
    const normal = new THREE.BufferAttribute(normals, 3);
    normal.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", position);
    geometry.setAttribute("normal", normal);
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    const shadesOf = (hex: string) =>
      primitiveShading({ zone: "wearable", color: hex }, colors).shades;
    const material = herzieMaterial(
      primitiveShading({ zone: "wearable", color: style.outer }, colors),
      0,
      null,
      this.scheme,
      lighting,
      1,
      {
        lining: shadesOf(style.lining),
        trim: shadesOf(style.trim),
        finish: CLOTH_FINISH[style.finish],
        hemTrim: style.hemTrim,
        collarTrim: style.collarTrim,
      },
    );
    this.materials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // It swings out of any box worked out once: drawn whatever.
    mesh.frustumCulled = false;
    const claspMaterial = herzieMaterial(
      primitiveShading(
        { zone: "wearable", color: style.clasp, finish: "metal" },
        colors,
      ),
      0,
      null,
      this.scheme,
      lighting,
      0.07,
    );
    this.materials.push(claspMaterial);
    const clasps = [0, rig.cols - 1].map(() => {
      const m = new THREE.Mesh(UNIT_SPHERE, claspMaterial);
      m.scale.setScalar(0.075);
      m.castShadow = true;
      return m;
    });
    return {
      style,
      rig,
      sim,
      parts: cut.parts,
      headAt: cut.headAt,
      bodyAt: cut.bodyAt,
      colliders: new Float32Array(0),
      drawnColliders: new Float32Array(0),
      mesh,
      geometry,
      surface,
      scratch: new Float32Array(rig.rows * w * 3),
      normals,
      width: w,
      height: h,
      clasps,
      legs: new Set(cut.parts.filter((i) => spheres[i].part.startsWith("leg"))),
      arms: new Set(cut.parts.filter((i) => spheres[i].part.startsWith("arm"))),
      tuck: 0,
      gear: spheres.flatMap((s, at) =>
        s.held
          ? [
              {
                at,
                solid: {
                  center: [0, 0, 0] as CloakV3,
                  radius: s.radius,
                  kind:
                    s.shape?.kind === "capsule"
                      ? "capsule"
                      : s.shape
                        ? "cylinder"
                        : "sphere",
                  axis: [0, 0, 0] as CloakV3,
                  dome: s.shape?.dome ?? 0,
                } satisfies CloakGear,
              },
            ]
          : [],
      ),
      lastWorld: null,
      worldVelocity: new THREE.Vector3(),
    };
  }

  /** Tucks the drawn cloth under the gear slung over it, where it's posed
   * now: the gear rides on the cloak, never in it. */
  private tuckCloak(run: CloakRun) {
    if (run.gear.length === 0) return;
    const { spheres } = this.model;
    for (const { at, solid } of run.gear) {
      const mesh = this.meshes[at];
      const shape = spheres[at].shape;
      const p = mesh.position;
      solid.center[0] = p.x;
      solid.center[1] = p.y;
      solid.center[2] = p.z;
      if (shape) {
        // A held solid's mesh is turned so its up is the axis (see pose).
        const half = Math.hypot(...shape.axis);
        GEAR_AXIS.set(0, 1, 0).applyQuaternion(mesh.quaternion);
        solid.axis[0] = GEAR_AXIS.x * half;
        solid.axis[1] = GEAR_AXIS.y * half;
        solid.axis[2] = GEAR_AXIS.z * half;
      }
    }
    const torso = this.meshes[run.bodyAt].position;
    tuckUnderGear(
      run.surface,
      run.gear.map((g) => g.solid),
      [torso.x, torso.y, torso.z],
      CLOAK_DRAWN_MARGIN,
    );
  }

  /** The body's colliders as it's posed now (its meshes' places). */
  private cloakCollidersNow(run: CloakRun): CloakColliders {
    run.colliders = cloakColliders(
      this.model.spheres,
      run.parts,
      run.headAt,
      run.bodyAt,
      (i) => {
        const p = this.meshes[i].position;
        // The legs, to the cloth, keep under the torso as it leans and
        // lunges (a bump throws it most of a leg's length ahead of them):
        // left behind, they'd shove the hem it carries up its back. Drawn,
        // the cloth still keeps out of them where they are (drawCloak).
        if (run.legs.has(i)) {
          const o = this.torsoOffsetOf(run);
          return [p.x + o[0], p.y, p.z + o[2]];
        }
        return this.reachingOver(run, i, p);
      },
      run.colliders,
    );
    return run.colliders;
  }

  /** Where arm `i` is to the cloth: where it is, but tucked into the torso
   * while it reaches over its shoulder for the gear on its back (drawing
   * or putting it away). The gear's slung over the cloak, so the hand goes
   * over the cloth, not under it to lift it. */
  private reachingOver(run: CloakRun, i: number, p: THREE.Vector3): CloakV3 {
    const k = run.tuck;
    if (!run.arms.has(i) || k <= 0) return [p.x, p.y, p.z];
    const b = this.meshes[run.bodyAt].position;
    return [
      p.x + (b.x - p.x) * k,
      p.y + (b.y - p.y) * k,
      p.z + (b.z - p.z) * k,
    ];
  }

  /** Swings its cloak with how it moved this frame: across the world (from
   * where its body is — so a jump counts) and round (`turned`). */
  private stepCloak(dt: number, turned: number) {
    const run = this.cloak;
    if (!run || !(dt > 0)) return;
    const now = this.inFrame(this.creature, new THREE.Vector3());
    const scale = this.root.getWorldScale(scratchScale).y * MODEL_SCALE;
    let accel = new THREE.Vector3();
    let jumped = false;
    if (run.lastWorld) {
      const velocity = now.clone().sub(run.lastWorld).divideScalar(dt);
      if (velocity.length() > THREAD_JUMP_SPEED) {
        run.worldVelocity.set(0, 0, 0);
        jumped = true;
      } else {
        const before = run.worldVelocity.clone();
        const v = run.worldVelocity;
        // Across the ground, smoothed as the threads are. Up and down,
        // barely: a hop is over in a third of a second, and smoothed like
        // that the cloth would feel its fall only once it had landed.
        const across = 1 - Math.exp(-dt / THREAD_SMOOTHING);
        const up = 1 - Math.exp(-dt / CLOAK_LIFT_SMOOTHING);
        v.x += (velocity.x - v.x) * across;
        v.y += (velocity.y - v.y) * up;
        v.z += (velocity.z - v.z) * across;
        accel = v.clone().sub(before).divideScalar(dt);
      }
    }
    run.lastWorld = now;
    const reaching = this.drawPhase > 0 && this.drawPhase < 1;
    run.tuck = reaching
      ? Math.min(1, run.tuck + dt / ARM_TUCK_IN)
      : Math.max(0, run.tuck - dt / ARM_TUCK_OUT);
    const offset = this.torsoOffsetOf(run);
    if (jumped) {
      // A portal, a respawn: it arrives hanging still.
      resetCloak(run.sim, run.rig, offset);
      return;
    }
    if (this.clothDetail === "frozen") {
      carryCloak(run.sim, run.rig, offset);
      return;
    }
    const c = Math.cos(this.heading);
    const sn = Math.sin(this.heading);
    const toCreature = (v: THREE.Vector3): CloakV3 => [
      (c * v.x - sn * v.z) / scale,
      -v.y / scale,
      -(sn * v.x + c * v.z) / scale,
    ];
    stepCloak(
      run.sim,
      run.rig,
      dt,
      {
        offset,
        accel: toCreature(accel),
        velocity: toCreature(run.worldVelocity),
        turnRate: -turned / dt,
        colliders: this.cloakCollidersNow(run),
        ground: this.cloakGround(),
        // Gear on its back holds the cloak down, till it's drawn.
        strap: 1 - this.drawPhase,
      },
      this.cloakConfig ?? run.style.config,
      this.clothDetail === "half" ? CLOAK_SUBSTEP * 2 : CLOAK_SUBSTEP,
    );
  }

  /** How far the pose has moved its torso from rest. */
  private torsoOffsetOf(run: CloakRun): CloakV3 {
    const p = this.meshes[run.bodyAt].position;
    const c = this.model.spheres[run.bodyAt].center;
    return [p.x - c[0], p.y - c[1], p.z - c[2]];
  }

  /** The ground under it, in creature space: nearer seated, further off
   * mid-jump. */
  private cloakGround(): number {
    const tall = this.creature.scale.y || MODEL_SCALE;
    return this.feetY - this.seatDrop * this.sitWeight + this.jumpHeight / tall;
  }

  /** Draws its cloak where its cloth is: smoothed, then pushed out of the
   * body as it's posed now, so nothing between the particles shows
   * through. */
  private drawCloak() {
    const run = this.cloak;
    if (!run) return;
    const { rig, sim } = run;
    cloakSurface(
      sim.pos,
      rig.cols,
      rig.rows,
      CLOAK_SMOOTHING,
      run.surface,
      run.scratch,
    );
    run.drawnColliders = cloakColliders(
      this.model.spheres,
      run.parts,
      run.headAt,
      run.bodyAt,
      (i) => this.reachingOver(run, i, this.meshes[i].position),
      run.drawnColliders,
      1,
    );
    // Frozen (far off, or stone), it hangs where it settled, clear of the
    // body already: not worth the push.
    if (this.clothDetail !== "frozen") {
      pushOutOfColliders(run.surface, run.drawnColliders, CLOAK_DRAWN_MARGIN);
      this.tuckCloak(run);
    }
    cloakNormals(run.surface, run.width, run.height, rig.outward, run.normals);
    const { position, normal } = run.geometry.attributes;
    position.needsUpdate = true;
    normal.needsUpdate = true;
    // The brooches, at the collar's ends.
    [0, rig.cols - 1].forEach((c, k) => {
      run.clasps[k].position.set(
        sim.pos[c * 3],
        sim.pos[c * 3 + 1],
        sim.pos[c * 3 + 2],
      );
    });
  }

  /** The length the dance makes of a music beat of `beatMs` (see
   * MUSIC_BEAT_MIN_MS): as it has been dancing it, while that's still near
   * enough those lengths, else worked out anew. */
  private dancedBeatMs(beatMs: number): number {
    const kept = beatMs * this.beatScale;
    if (
      kept >= MUSIC_BEAT_MIN_MS * (1 - MUSIC_BEAT_SLACK) &&
      kept < MUSIC_BEAT_MAX_MS * (1 + MUSIC_BEAT_SLACK)
    )
      return kept;
    let scale = 1;
    while (beatMs * scale < MUSIC_BEAT_MIN_MS) scale *= 2;
    while (beatMs * scale >= MUSIC_BEAT_MAX_MS) scale /= 2;
    this.beatScale = scale;
    return beatMs * scale;
  }

  private stepDance(dt: number) {
    // No beat: the next (another song's) is danced as it comes, not as the
    // last one was.
    if (!this.musicBeat || this.musicBeat === "none") this.beatScale = 0;
    const target = this.dancing ? 1 : 0;
    const starting = this.danceWeight === 0;
    this.danceWeight +=
      (target - this.danceWeight) * (1 - Math.exp(-DANCE_BLEND_RATE * dt));
    if (Math.abs(this.danceWeight - target) < 1e-3) this.danceWeight = target;
    if (this.danceWeight === 0) {
      this.danceTime = 0;
      this.danceClock = 0;
      this.calmWeight = 0;
      return;
    }
    const beat = this.musicBeat;
    // Starting, it sways or dances as the music is; after, it eases from
    // one into the other (a beat found, or lost).
    const calm = beat === "none" ? 1 : 0;
    this.calmWeight = starting
      ? calm
      : this.calmWeight +
        (calm - this.calmWeight) * (1 - Math.exp(-CALM_BLEND_RATE * dt));
    if (Math.abs(this.calmWeight - calm) < 1e-3) this.calmWeight = calm;
    // Dance seconds to move on: real ones at its own pace (slower, as far
    // as it sways), or as many as keep its beats on the music's, pulled
    // onto them a little each frame (starting, it begins on them).
    let step = dt * (1 - this.calmWeight * (1 - SWAY_PACE));
    if (beat && beat !== "none" && beat.ms > 0) {
      const ms = this.dancedBeatMs(beat.ms);
      const into = (performance.now() - beat.at) / ms;
      const want = into - Math.floor(into);
      if (starting) step = want * DANCE_BEAT_S;
      else {
        // On at the music's tempo, then how far that is off its beat.
        const beats = (dt * 1000) / ms;
        let err = want - beatPhase(this.danceTime * DANCE_FPS) - beats;
        err -= Math.round(err);
        step =
          (beats + err * (1 - Math.exp(-MUSIC_BEAT_PULL * dt))) * DANCE_BEAT_S;
      }
    }
    const loop = DANCE_LOOP_FRAMES / DANCE_FPS;
    this.danceTime = (((this.danceTime + step) % loop) + loop) % loop;
    this.danceClock = Math.max(0, this.danceClock + step);
  }

  private stepDraw(dt: number) {
    if (!this.holdsProps) return;
    if (this.armed || this.castTime !== undefined) {
      this.unarmedFor = 0;
      this.drawPhase = Math.min(1, this.drawPhase + dt * this.drawRate);
      if (this.drawPhase === 1) this.drawRate = 1 / DRAW_SECONDS;
      return;
    }
    this.drawRate = 1 / DRAW_SECONDS;
    this.unarmedFor += dt;
    if (this.unarmedFor < SHEATHE_DELAY) return;
    this.drawPhase = Math.max(0, this.drawPhase - dt / SHEATHE_SECONDS);
  }

  private stepCatch(dt: number) {
    if (this.catchTime === undefined) return;
    this.catchTime += dt;
    if (this.catchTime >= CATCH_SECONDS) this.catchTime = undefined;
  }

  private stepCast(dt: number) {
    this.released = false;
    if (this.castTime === undefined) return;
    if (this.stopFor > 0) {
      // Held on the blow: what time is left over after the stop runs on.
      const held = Math.min(dt, this.stopFor);
      this.stopFor -= held;
      dt -= held;
      if (dt <= 0) return;
    }
    const before = this.castTime;
    this.castTime += dt * this.castRate;
    if (before < this.castRelease && this.castTime >= this.castRelease) {
      this.released = true;
    }
    if (this.castTime >= this.castLength) this.castTime = undefined;
  }

  /**
   * Where the casting hand's palm is, in the world: the front of the right
   * arm (or of the hand an armless herzie grows). Call after update() — and
   * after anything moves it — so it's this frame's.
   */
  handWorldPosition(
    out: THREE.Vector3,
    which: "arm-l" | "arm-r" = this.castArmPart as "arm-l" | "arm-r",
  ): THREE.Vector3 {
    const casting = this.castTime !== undefined && which === this.castArmPart;
    const phase = casting ? (this.castTime as number) / this.castLength : 1;
    const { dir } = castHand(
      phase,
      this.castPitch,
      which,
      casting ? this.castStyle : "cast",
    );
    const armAt =
      this.armAt[which] >= 0 ? this.armAt[which] : this.armAt[CAST_ARM];
    if (armAt >= 0) {
      const arm = this.model.spheres[armAt];
      const p = this.meshes[armAt].position;
      out.set(
        p.x + dir[0] * arm.radius,
        p.y + dir[1] * arm.radius,
        p.z + dir[2] * arm.radius,
      );
    } else if (this.popHand) {
      const { mesh, radius } = this.popHand;
      out.set(
        mesh.position.x + dir[0] * radius,
        mesh.position.y + dir[1] * radius,
        mesh.position.z + dir[2] * radius,
      );
    } else {
      // The boss: the front of its middle.
      out.set(0, this.feetY * 0.5, -1);
    }
    this.root.updateWorldMatrix(true, true);
    return this.creature.localToWorld(out);
  }

  /** The armless herzie's hand: out from the side of its head for the
   * cast, back in after. */
  private posePopHand(phase: number | undefined) {
    const pop = this.popHand;
    if (!pop) return;
    const w = phase === undefined ? 0 : castWeight(phase, this.castStyle);
    pop.mesh.visible = w > 0.01;
    if (!pop.mesh.visible || phase === undefined) return;
    const { head, radius } = pop;
    const { dir, reach } = castHand(phase, this.castPitch);
    // The "shoulder": just inside the head's right side.
    const sx = head.center[0] - head.radius * 0.75;
    const sy = head.center[1] + head.radius * 0.15;
    const sz = head.center[2];
    const length = head.radius * 0.55 * reach;
    pop.mesh.position.set(
      sx + dir[0] * length,
      sy + dir[1] * length,
      sz + dir[2] * length,
    );
    pop.mesh.scale.setScalar(radius * w);
  }

  /**
   * Rolls a herzie without legs onto its back (or up again) on a spring: a
   * little rock forward first (anticipation), then back, past where it
   * comes to rest and settling into it (overshoot), with a squash as it
   * lands (impact). Getting up rocks back first, then springs upright and
   * a touch forward.
   */
  private stepLay(dt: number) {
    const want = this.floorSit && !this.hasLegs;
    if (want !== this.layWant) {
      this.layWant = want;
      this.layWindup = LAY_WINDUP_SECONDS;
      this.layArrived = false;
    }
    // First the wind-up: forward before it goes back, back before it gets up.
    const winding = this.layWindup > 0;
    this.layWindup = Math.max(0, this.layWindup - dt);
    const target = winding
      ? want
        ? LAY_WINDUP_ANGLE
        : LAY_WINDUP_UP_ANGLE
      : want
        ? LAY_ANGLE
        : 0;
    // Small steps: a spring is stable at 1/240s, not at a slow frame's.
    const steps = Math.max(1, Math.ceil(dt * 240));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.layVel +=
        (LAY_STIFFNESS * (target - this.layAngle) - LAY_DAMPING * this.layVel) *
        h;
      this.layAngle += this.layVel * h;
      if (want && !this.layArrived && this.layAngle <= LAY_ANGLE) {
        this.layArrived = true;
        this.layImpact = Math.min(
          LAY_IMPACT_MAX,
          Math.abs(this.layVel) * LAY_IMPACT,
        );
      }
    }
    if (
      !want &&
      Math.abs(this.layAngle) < 1e-3 &&
      Math.abs(this.layVel) < 1e-3
    ) {
      this.layAngle = 0;
      this.layVel = 0;
    }
    this.layImpact *= Math.exp(-9 * dt);
  }

  private stepSit(dt: number) {
    const target = this.sitting || this.floorSit ? 1 : 0;
    this.sitWeight +=
      (target - this.sitWeight) * (1 - Math.exp(-SIT_BLEND_RATE * dt));
    if (Math.abs(this.sitWeight - target) < 1e-3) this.sitWeight = target;
  }

  /** Each part at its rest position plus the pose's offset. */
  private pose() {
    const { idleTime, walkPhase, walkWeight } = this.anim;
    const { spheres } = this.model;
    const motion: CreatureMotion = {
      idleFrame: idleTime * IDLE_FPS,
      walkPhase,
      walkWeight,
      danceFrame: this.danceTime * DANCE_FPS,
      danceWeight: this.danceWeight,
      danceCalm: this.calmWeight,
      dangle: this.dangle,
      sitWeight: this.sitWeight,
      layAngle: Math.abs(this.layAngle) > 1e-4 ? this.layAngle : undefined,
      layVel: this.layVel,
      castPhase:
        this.castTime === undefined
          ? undefined
          : this.castTime / this.castLength,
      castPitch: this.castPitch,
      castArm: this.castArmPart,
      castStyle: this.castStyle,
      catchPhase:
        this.catchTime === undefined
          ? undefined
          : this.catchTime / CATCH_SECONDS,
      catchArm: this.catchArm,
      emoteKind: this.timedEmote,
      emotePhase:
        this.timedEmote !== undefined && this.emoteTime !== undefined
          ? this.emoteTime / timedEmoteSeconds(this.timedEmote)
          : undefined,
      emoteArm: this.waveArmPart,
      wavePhase:
        this.emoteMove === "wave" && this.emoteTime !== undefined
          ? this.emoteTime / EMOTE_SECONDS
          : undefined,
      waveArm: this.waveArmPart,
      drawPhase: this.drawPhase,
      heldSway: this.heldSway,
    };
    const offsets = creaturePoseOffsets(spheres, this.look.stage, motion);
    // A bump needs no hand.
    this.posePopHand(
      this.castTime === undefined || this.castStyle === "bump"
        ? undefined
        : this.castTime / this.castLength,
    );
    // Held props (class gear) turn as they're drawn and with their arm; a
    // solid's axis with them.
    const held = this.holdsProps
      ? heldPoses(
          spheres,
          offsets,
          this.drawPhase,
          this.heldSway,
          heldSwing(motion),
        )
      : null;
    // Rolled over on its back: what it wears turns with it (a solid's axis
    // doesn't follow its centre, so it has to be turned too).
    const layPitch =
      !this.hasLegs && Math.abs(this.layAngle) > 1e-4 ? this.layAngle : 0;
    const restoreShapes = layPitch === 0 && this.layShapesTurned;
    this.layShapesTurned = layPitch !== 0;
    for (let i = 0; i < spheres.length; i++) {
      const s = spheres[i];
      const [x, y, z] = s.center;
      const d = offsets[i];
      const mesh = this.meshes[i];
      mesh.position.set(x + d[0], y + d[1], z + d[2]);
      // A dangling solid (the witch hat's tip) turns with its swing, too.
      if (s.shape && s.dangle) {
        scratch.set(...dangledAxis(s, this.dangle)).normalize();
        mesh.quaternion.setFromUnitVectors(UP, scratch);
      }
      const prop = s.shape && held?.[s.part];
      if (prop && s.shape) {
        scratch.set(...prop.turn(s.shape.axis)).normalize();
        mesh.quaternion.setFromUnitVectors(UP, scratch);
      } else if (s.shape && (layPitch !== 0 || restoreShapes)) {
        const base = s.dangle ? dangledAxis(s, this.dangle) : s.shape.axis;
        scratch.set(...pitchAxis(base, layPitch)).normalize();
        mesh.quaternion.setFromUnitVectors(UP, scratch);
      }
    }
    for (const p of this.props) {
      const at = this.meshes[p.at].position;
      if (p.aim !== undefined && p.rest) {
        propAim.copy(this.meshes[p.aim].position).sub(at).normalize();
        p.group.quaternion.setFromUnitVectors(p.rest, propAim);
        propAim.copy(p.offset).applyQuaternion(p.group.quaternion);
        p.group.position.copy(at).add(propAim);
      } else p.group.position.copy(at).add(p.offset);
    }
    this.poseMic();
    if (this.torsoAt >= 0) {
      const [x, y, z] = offsets[this.torsoAt];
      this.torsoOffset = [x, y, z];
    }
    if (!this.follower) this.surgeInPlace(offsets);
  }

  /**
   * A companion that doesn't fly after the herzie (its scenery anchored)
   * surges where it is: its parts lifted, drifted toward the herzie,
   * glanced and twirled about its core, and stretched with the rise — what
   * follow() does to a flying one's group, done to its parts.
   */
  private surgeInPlace(offsets: [number, number, number][]) {
    const surge = this.surge;
    if (!surge) return;
    const { spheres } = this.model;
    const core = spheres[this.surgeCore];
    const co = offsets[this.surgeCore];
    // Creature space: y is down.
    const cx = core.center[0] + co[0];
    const cy = core.center[1] + co[1];
    const cz = core.center[2] + co[2];
    const yaw = -this.surgeToward * surge.glance + surge.spin;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const [wide, tall] = surgeStretch(surge.v);
    for (let i = 0; i < spheres.length; i++) {
      const s = spheres[i];
      if (!floats(s)) continue;
      const mesh = this.meshes[i];
      const rx = mesh.position.x - cx;
      const ry = mesh.position.y - cy;
      const rz = mesh.position.z - cz;
      mesh.position.set(
        cx + (rx * cos + rz * sin) * wide + this.surgeToward * surge.x,
        cy + ry * tall - surge.y,
        cz + (-rx * sin + rz * cos) * wide,
      );
      if (!s.shape)
        mesh.scale.set(s.radius * wide, s.radius * tall, s.radius * wide);
    }
  }

  /** The whole-body layer: squash and stretch. */
  private animateBody() {
    const { idleTime, walkPhase, walkWeight: w } = this.anim;
    // A slow breath, fading out as it starts to walk or dance.
    const breath =
      Math.sin((idleTime / 3) * Math.PI * 2) *
      0.018 *
      (1 - w) *
      (1 - this.danceWeight);
    let squash = 0;
    let lift = 0;
    if (!this.hasLegs) {
      // Each hop lands with a squash, walking or dancing.
      lift = Math.abs(Math.sin(walkPhase * Math.PI * 2)) * w;
      squash = (1 - lift) ** 4 * 0.08 * w;
      // Swaying, it doesn't hop.
      const dw = this.danceWeight * (1 - w) * (1 - this.calmWeight);
      if (dw > 0) {
        const hop = danceHopLift(this.danceTime * DANCE_FPS);
        squash = Math.max(squash, (1 - hop) ** 4 * 0.08 * dw);
      }
    }
    // A jump stretches it with its speed, up and down, and lands it with a
    // squash that springs back.
    if (this.airTime !== undefined) {
      const v = (JUMP_SPEED - JUMP_GRAVITY * this.airTime) / JUMP_SPEED;
      const takeoff = Math.min(1, this.airTime / TAKEOFF_SECONDS);
      squash = -AIR_STRETCH * Math.abs(v) * takeoff;
    } else if (this.spinPhase !== undefined) {
      // The spin hop stretches like a jump, fastest at either end.
      const u = this.spinPhase;
      const takeoff = Math.min(1, (u * SPIN_HOP_SECONDS) / TAKEOFF_SECONDS);
      squash = -AIR_STRETCH * Math.abs(1 - 2 * u) * takeoff;
    } else if (this.landTime !== undefined) {
      const u = this.landTime / LAND_SECONDS;
      squash = Math.max(squash, LAND_SQUASH * (1 - u) ** 2);
    }
    const su = this.spinPhase;
    let hop = Math.max(
      this.jumpHeight,
      su === undefined ? 0 : SPIN_HOP_HEIGHT * 4 * su * (1 - su),
    );
    // A slam: down into a crouch, up on its toes, and the blow's squash. A
    // hush: hunched in, then stretched open on its burst.
    if (
      this.castTime !== undefined &&
      (this.castStyle === "slam" || this.castStyle === "hush")
    ) {
      const phase = this.castTime / this.castLength;
      const h = this.castStyle === "slam" ? slamBody(phase) : hushBody(phase);
      hop = Math.max(hop, h.lift * (1 - this.sitWeight));
      squash += h.squash;
    }
    // Waving without legs (stage 2): a little hop. Not mid-jump, walking
    // (it hops already) or seated.
    if (
      this.waveHopTime !== undefined &&
      this.airTime === undefined &&
      this.landTime === undefined
    ) {
      const k = (1 - w) * (1 - this.sitWeight);
      const h = waveHop(this.waveHopTime);
      hop = Math.max(hop, h.lift * k);
      squash += h.squash * k;
    }
    // Cheering: two hops with the arms up, wherever it has legs or not.
    if (
      this.timedEmote === "cheer" &&
      this.emoteTime !== undefined &&
      this.airTime === undefined &&
      this.landTime === undefined
    ) {
      const k = (1 - w) * (1 - this.sitWeight);
      const h = cheerHop(this.emoteTime / CHEER_SECONDS);
      hop = Math.max(hop, h.lift * k);
      squash += h.squash * k;
    }
    // Landing on its back: squashed flat, then springing back.
    squash += this.layImpact;
    const wide = MODEL_SCALE * (1 - breath * 0.6 + squash * 0.7);
    const tall = MODEL_SCALE * (1 + breath - squash);
    this.creature.scale.set(wide, tall, wide);
    // Squash toward the feet: they stay on the ground. Seated, it settles
    // onto its bottom instead.
    this.creature.position.y =
      (this.feetY - this.seatDrop * this.sitWeight) * tall + hop;
    // What stays put doesn't breathe with the body.
    this.anchored?.scale.setScalar(MODEL_SCALE);
    this.anchored?.position.set(0, this.feetY * MODEL_SCALE, 0);
  }

  /** Grey it out (0 to 1) and make it see-through (opacity 1 to 0): a herzie
   * that isn't there yet, waiting to hatch. */
  /** Wash the whole herzie in a colour, `amount` 0 (none) to 1: a hit's
   * flash, an enrage's red. */
  setFlash(r: number, g: number, b: number, amount: number): void {
    this.scheme.uFlash.value.set(r, g, b, Math.max(0, Math.min(1, amount)));
  }

  /** A see-through herzie: its solid parts (eyes, anything worn, its
   * shoes and cloak) go over its glass's depth (GLASS_SOLID_ORDER). Not
   * what floats beside it or stands on the ground. */
  private layerOverGlass(spheres: Sphere[]): void {
    const lift = (mesh: THREE.Mesh) => {
      const m = mesh.material as THREE.Material;
      if (m === UNDRAWN || m === this.glassDepth) return;
      if (this.glassMaterials.includes(m as THREE.ShaderMaterial)) return;
      mesh.renderOrder = GLASS_SOLID_ORDER;
      this.overGlass.push(mesh);
      if (!this.overGlassMaterials.has(m)) {
        this.overGlassMaterials.add(m);
        if (!m.transparent) {
          m.transparent = true;
          m.needsUpdate = true;
        }
      }
    };
    spheres.forEach((s, i) => {
      if (floats(s) || s.part === "ground") return;
      lift(this.meshes[i]);
    });
    for (const p of this.props) {
      if (p.ground) continue;
      p.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) lift(o as THREE.Mesh);
      });
    }
    if (this.cloak) lift(this.cloak.mesh);
  }

  setTint(grey: number, opacity: number): void {
    this.shimmer?.setOpacity(opacity * (1 - grey));
    this.smoke?.setOpacity(opacity * (1 - grey));
    this.scheme.uGrey.value = grey;
    this.scheme.uOpacity.value = opacity;
    this.tintOpacity = opacity;
    const transparent = opacity < 1;
    for (const m of this.materials) {
      if (this.accessoryMaterials.includes(m)) continue;
      // Glass, and what's drawn over it, stay in the transparent queue.
      if (this.glassMaterials.includes(m)) continue;
      if (this.overGlassMaterials.has(m)) continue;
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.needsUpdate = true;
      }
    }
    this.applyAccessories();
  }

  /**
   * How far its ground props (the boombox) are shown, 0 (gone) to 1: they
   * belong at its Home, not out walking with it. They fade, and grow from a
   * little smaller with a slight overshoot as they come, settling where
   * they stand. Nothing to do for a herzie without any.
   */
  setAccessories(amount: number): void {
    const a = Math.max(0, Math.min(1, amount));
    if (a === this.accessoryAmount) return;
    this.accessoryAmount = a;
    this.applyAccessories();
  }

  /** Where its ground props stand in the world (their middle, on the
   * ground), or null when it has none or they're not shown. */
  accessoryWorldPosition(out: THREE.Vector3): THREE.Vector3 | null {
    const pivot = this.accessoryPivot;
    if (!pivot || !pivot.visible) return null;
    pivot.updateWorldMatrix(true, false);
    return pivot.getWorldPosition(out);
  }

  /** The box its ground props fill in the world, or null when it has none
   * or they're not shown. */
  accessoryWorldBox(out: THREE.Box3): THREE.Box3 | null {
    const pivot = this.accessoryPivot;
    if (!pivot || !pivot.visible) return null;
    pivot.updateWorldMatrix(true, true);
    return out.setFromObject(pivot);
  }

  /** Which way its anchored ground props face (see `anchorGround`): the
   * heading the herzie had when they were set down. */
  setAccessoryHeading(heading: number): void {
    if (this.groundFacing) this.groundFacing.rotation.y = heading;
  }

  /**
   * It's gone Home: its walker (the cat, the robot dog) runs round to its
   * back, then gets up on its boombox, or lies down beside it without one.
   * Set `homeFacing` first.
   */
  catToHome(): void {
    const walker = this.walker;
    if (!walker || walker.pinned) return;
    catToHome(
      walking(walker),
      this.props.some((p) => p.ground),
    );
  }

  private applyAccessories(): void {
    const pivot = this.accessoryPivot;
    if (!pivot) return;
    const a = this.accessoryAmount;
    pivot.visible = a > 0.001;
    // easeOutBack: up past full size a touch, and back.
    const c = 1.70158;
    const t = a - 1;
    const back = 1 + (c + 1) * t * t * t + c * t * t;
    pivot.scale.setScalar(0.85 + 0.15 * back);
    const opacity = this.tintOpacity * Math.min(1, a * 1.6);
    this.accessoryOpacity.value = opacity;
    const transparent = opacity < 1;
    for (const m of this.accessoryMaterials) {
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.needsUpdate = true;
      }
    }
  }

  /**
   * Turn it to stone: every colour greyed by how bright it was, after its
   * finish (see herzieMaterial's STONE), so a statue keeps the herzie's
   * bands and markings, just carved, and nothing worn keeps its colour.
   * For good — call it once, before it's drawn.
   */
  petrify(): void {
    // A statue doesn't shimmer, nor smoke, nor sparkle.
    this.shimmer?.dispose();
    this.shimmer = null;
    this.smoke?.points.removeFromParent();
    this.smoke?.dispose();
    this.smoke = null;
    this.sparkles?.points.removeFromParent();
    this.sparkles?.dispose();
    this.sparkles = null;
    // Stone isn't see-through: glass goes solid.
    this.water = null;
    for (const m of this.glassMaterials) {
      delete m.defines.GLASS;
      delete m.defines.WATER;
      m.transparent = this.tintOpacity < 1;
      m.depthWrite = true;
      m.needsUpdate = true;
    }
    this.glassMaterials.length = 0;
    for (const mesh of this.overGlass) mesh.renderOrder = 0;
    for (const m of this.overGlassMaterials) {
      m.transparent = this.tintOpacity < 1;
      m.needsUpdate = true;
    }
    this.overGlass.length = 0;
    this.overGlassMaterials.clear();
    for (const d of this.glassDepthMeshes) {
      const part = d.parent as THREE.Mesh | null;
      if (part) {
        part.customDepthMaterial = undefined;
        part.renderOrder = 0;
      }
      d.removeFromParent();
    }
    this.glassDepthMeshes.length = 0;
    for (const m of this.materials) {
      if (!m.uniforms.uShades) continue;
      m.defines.STONE = "";
      m.needsUpdate = true;
    }
  }

  dispose() {
    this.sparkles?.dispose();
    this.shimmer?.dispose();
    this.smoke?.dispose();
    // Its walker's own (not its shaded ones, already in materials).
    this.walker?.model.dispose();
    for (const m of this.materials) m.dispose();
    this.glassDepth?.dispose();
    this.glassShadow?.dispose();
    for (const m of this.mic?.materials ?? []) m.dispose();
    for (const g of this.mic?.geometries ?? []) g.dispose();
    for (const t of this.mic?.textures ?? []) t.dispose();
    this.mic?.group.removeFromParent();
    // Its own, unlike the shared part geometries.
    this.cloak?.geometry.dispose();
    this.wings?.dispose();
    this.halo?.model.dispose();
    this.tie?.ribbon.dispose();
    for (const p of this.props) disposeProp(p.group);
  }
}
