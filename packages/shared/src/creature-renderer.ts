/**
 * Procedural 3D ASCII creature renderer.
 *
 * Each creature is a composition of sphere primitives, rendered via
 * ray-sphere intersection with the same ASCII shading as items.ts.
 * Creatures are deterministically generated from a user ID string.
 *
 * Coordinate system: camera at (0, 0, -CAM) looking toward +Z.
 * Negative Z = toward camera. Y-up is negative (screen convention).
 */

import {
  BOBOKU_RAMP,
  CHAR_ASPECT,
  dot3,
  FF_PINK_RAMP,
  FYLLINGS_BLACK_RAMP,
  GOLD_RAMP,
  LATTE_RAMP,
  LIGHT,
  LIL_PRINCE_RAMP,
  MADAS_RAMP,
  MEDEA_RAMP,
  NAKATA_RAMP,
  NANDOR_RAMP,
  OCEAN_RAMP,
  PEPPER_RAMP,
  PIP_RAMP,
  PUMPKIN_RAMP,
  RAINBOW_RAMP,
  RAMP_HERZIE,
  rotY,
  TEAL_RAMP,
  TOWER_GUARD_RAMP,
  type V3,
  VIOLET_RAMP,
  VOID_RAMP,
} from "./ascii3d.js";
import { CLOAK_CLEARANCE, cloakStyleFor } from "./cloaks.js";
import {
  CREATURE_PALETTE,
  type CreatureParams,
  generateCreatureParams,
} from "./creature-params.js";
import {
  type DangleState,
  DEFAULT_DANGLE_CONFIG,
  steadyDangle,
} from "./dangle-physics.js";
import {
  EQUIPPED_SLOTS,
  type Equipped,
  type GroundSide,
  getItemSet,
  groundSlot,
  isSetFullyEquipped,
} from "./items.js";
import { settleThread, type ThreadRig } from "./thread-physics.js";
import type { TieRig } from "./tie-physics.js";

// --- Creature viewport ---
const SW = 80;
const SH = 48;
/**
 * Camera distance from the herzie's centre. Closer means stronger perspective:
 * whatever swings toward the camera (a limb, the eyes) is drawn bigger. The
 * field of view follows it so the frame at the centre stays the same size —
 * moving the camera changes depth exaggeration, not framing.
 */
// Tuned by eye in the sandbox: 2.0 (the original) swelled limbs badly as they
// swung toward the camera.
export const DEFAULT_CAMERA_DISTANCE = 2.7;
/** View-plane half-height at the herzie's centre (z = 0), in world units.
 * Fixed: it is the framing — the original camera's (distance 2.0, vertical
 * field of view 1.8 rad), whatever the distance now. */
const FRAME_HALF_H = 2.0 * Math.tan(1.8 / 2);
/** The frame's full height at the herzie's centre, in creature units: what
 * a host drawing herzies in its own 3D space scales against. */
export const CREATURE_FRAME_HEIGHT = 2 * FRAME_HALF_H;

let CAM = DEFAULT_CAMERA_DISTANCE;
let HALF_H = FRAME_HALF_H / CAM;

/** Tooling (the sandbox): move the camera, keeping the framing. Callers must
 * clearCreatureCache() afterwards — cached frames were rendered at the old
 * distance. */
export function setCameraDistance(distance: number): void {
  CAM = distance;
  HALF_H = FRAME_HALF_H / CAM;
}

/** Horizontal half-extent of the view plane for a given column count. */
function halfWidthFor(cols: number, rows: number = SH): number {
  return HALF_H * ((cols / rows) * (1 / CHAR_ASPECT));
}
/** How far the herzie leans back toward the camera, in degrees: positive
 * shows more of the top of its head. Tuned in the sandbox (was 8). */
export const DEFAULT_CAMERA_TILT_DEG = 3;
let TILT_COS = Math.cos((DEFAULT_CAMERA_TILT_DEG * Math.PI) / 180);
let TILT_SIN = Math.sin((DEFAULT_CAMERA_TILT_DEG * Math.PI) / 180);

/** Tooling (the sandbox): change the tilt. Like setCameraDistance, callers
 * must clearCreatureCache() afterwards. */
export function setCameraTilt(degrees: number): void {
  TILT_COS = Math.cos((degrees * Math.PI) / 180);
  TILT_SIN = Math.sin((degrees * Math.PI) / 180);
}

// Default viewing angle — slightly off front-facing
export const DEFAULT_Y_ANGLE = 17 * (Math.PI / 180);

// Creature scale
const CS = 1.5;

const EYE_COLOR = "#FFF8DC";

/**
 * Boss eyes. A separate zone rather than a different EYE_COLOR: that constant
 * is shared by every creature in the game and is asserted directly in
 * creature-renderer.test.ts, so recolouring it would repaint every herzie.
 */
const EVIL_EYE_BRIGHT = "#FF6A45";
const EVIL_EYE_BASE = "#E5200B";
const EVIL_EYE_DIM = "#7A0C04";

// --- HSL color utilities ---

export interface ColorTriplet {
  dim: string;
  base: string;
  bright: string;
}

function hexToHsl(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  if (s === 0) {
    const v = Math.round(l * 255);
    return `#${v.toString(16).padStart(2, "0").repeat(3)}`.toUpperCase();
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const r = Math.round(hue2rgb(p, q, h + 1 / 3) * 255);
  const g = Math.round(hue2rgb(p, q, h) * 255);
  const b = Math.round(hue2rgb(p, q, h - 1 / 3) * 255);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`.toUpperCase();
}

const RAINBOW_HEADBAND = RAINBOW_RAMP;

function shadeWearableColor(hex: string, brightness: number): string {
  const [h, s, l] = hexToHsl(hex);
  // Never darken highlights — a 0.88 cap turned pure white into gray.
  if (brightness > 0.6) return hslToHex(h, s, Math.min(1, l + (1 - l) * 0.4));
  if (brightness > 0.3) return hex.toUpperCase();
  // Keep near-white ceramics readable (avoid muddy mid-gray shadows).
  const shadowL = l > 0.85 ? l * 0.78 : l * 0.55;
  return hslToHex(h, s, shadowL);
}

function buildColorTriplet(hex: string): ColorTriplet {
  const [h, s, l] = hexToHsl(hex);
  // Dim: darken while keeping saturation punchy
  const dimL = l * 0.45;
  const dimS = s;
  // Bright: lighten moderately, preserve saturation
  const brightL = Math.min(0.82, l + (1 - l) * 0.45);
  const brightS = s;
  return {
    dim: hslToHex(h, dimS, dimL),
    base: hex.toUpperCase(),
    bright: hslToHex(h, brightS, brightL),
  };
}

// --- Idle animation constants ---
// Amplitudes in world units, applied to already-scaled sphere positions.
// Tuned so motion is ~0.3-0.5 pixels — visible but slow and organic.
// `cycles` is full sine cycles per loop, so every part tiles seamlessly.
const IDLE_FRAMES = 120; // at 50ms per frame — a 6000ms loop

const IDLE = {
  body: { amp: 0.04, cycles: 4 }, // 1500ms
  head: { amp: 0.025, cycles: 2 }, // 3000ms
  eye: { amp: 0.025, cycles: 2 }, // follows head
  arm: { amp: 0.1, cycles: 4 }, // radians about the shoulder; 1500ms
  limb: { amp: 0.03, cycles: 4 }, // the boss's chained arms; 1500ms
  ear: { amp: 0.02, cycles: 2 }, // 3000ms
  spike: { amp: 0.015, cycles: 2 }, // follows ears
  // Spirit Orb — one slow breath across the whole loop, deliberately calmer
  // than any herzie part. It is the reason the loop is 6s rather than 3s.
  spirit: { amp: 0.04, cycles: 1 }, // 6000ms
} as const;

// --- Dance animation constants ---
const DANCE_FRAMES = 24;
// 65ms per frame → 1560ms loop (~77 BPM); interval applied by the animator.

const DANCE = {
  ground: { amp: 0.06, cycles: 2 }, // boombox hop — upward bounce on the beat
  spirit: { amp: 0.08, cycles: 1 }, // Spirit Orb — slow smooth float, not a hop
} as const;

/**
 * The herzie's own groove, in fractions of its body scale (lengths) and
 * radians (turns). Lags are fractions of a beat: each part follows the one
 * it hangs off a little late, as a loose thing would.
 */
const GROOVE = {
  /** With legs: the body sinks onto them on each beat, knees bending… */
  dip: 0.07,
  /** …and rocks over onto each foot in turn, once a loop, about the feet. */
  rock: 0.07,
  /** The foot it rocks off taps between beats; the other stays planted. */
  tap: 0.06,
  /** Without legs: a little hop between beats, landing on each one. */
  hop: 0.06,
  /** The head nods after the body. */
  nod: 0.035,
  nodLag: 0.12,
  /** Ears and spikes flop after the head. */
  flop: 0.05,
  flopLag: 0.25,
  /** The arms fly up after the dip and fall back… */
  armLift: 0.55,
  armLag: 0.2,
  /** …and swing forward and back, one each way, every two beats. */
  armSwing: 0.4,
} as const;

/**
 * The calm sway, for music with no beat to be heard (see
 * CreatureMotion.danceCalm): none of the groove's dips, hops, nods, taps or
 * arm swings, only its rock from side to side, a little wider, with the
 * arms hanging and swinging after it (radians; the lag a fraction of the
 * dance loop).
 */
const SWAY = {
  rock: 0.09,
  arms: 0.12,
  armLag: 0.1,
} as const;

// --- Sphere primitives ---

type ColorZone =
  | "primary"
  | "accent"
  | "eye"
  | "pupil"
  | "dark"
  | "wearable"
  | "eye-evil";

export interface Sphere {
  center: V3;
  radius: number;
  zone: ColorZone;
  part: string;
  /** Fixed color for wearables (shaded by lighting at render time). */
  color?: string;
  /** Set on spheres that hang loose (necklace links) and so react to a spin —
   * see applyDangle and dangle-physics.ts. */
  dangle?: Dangle;
  /** Absent, this is a sphere. Otherwise a solid around the segment from
   * center − axis to center + axis, `radius` thick: a capsule (rounded ends)
   * or a cylinder (flat ends). The axis is relative to the center, so the
   * animations, which only move centers, carry it along untouched; only
   * renderCreatureFrame's camera turn and applyDangle's swing rotate it. */
  shape?: Shape;
  /** Held class gear: the way from where it's slung (its center and axis)
   * to the hand. See heldPoses. */
  held?: HeldSocket;
  /** Polished metal (the cymbal): it mirrors the sky, and its lathe grooves
   * catch the sun in a bright bar across it. Pearl (the FF Pearls): a hard
   * highlight and a sheen that shifts colour as it turns. Gloss (the Shiny
   * Loafers' leather, the Dollar Chain's gold): one hard, bright highlight
   * and a bright rim, as a polished shoe. See herzieMaterial. */
  finish?: "metal" | "pearl" | "marble" | "lens" | "clear-lens" | "gloss";
  /** Where the Evasive Pair's sparkles come from: a wing tip (the trail)
   * or a foot (footfalls). See gl/shoeSparkles.ts. */
  sparkle?: "wing" | "foot";
  /** Where the Sailor's Starter Pack's smoke comes from: the ember in the
   * pipe's bowl (its wisps and puffs) or the stem at the mouth (what's
   * blown out). See gl/pipeSmoke.ts. */
  smoke?: "bowl" | "mouth";
  /** Where the Streetsmart set's bubbles come from: the tip of its vape.
   * See gl/setShimmer.ts. */
  bubbles?: true;
  /** Part of a prop the 3D renderer draws as a model of its own (see
   * gl/props.ts) rather than as these spheres, which only the ray caster
   * draws. Every sphere of the prop shares the one object. */
  prop?: PropModel;
}

/** A prop drawn as a model in 3D (see Sphere.prop). */
export type PropModel =
  | BoomboxProp
  | ShoeProp
  | TieProp
  | FeatherProp
  | MoustacheProp
  | BeanieProp
  | HaloProp;

/** Eivind's Halo, drawn as a model in 3D (gl/halo.ts): a ring of light
 * hovering over the head, alive, with eyes and wings it mostly keeps in. */
export interface HaloProp {
  kind: "halo";
  /** The ring's middle where it hovers, in creature space (y down). */
  center: V3;
  /** The head's radius: the halo and how it moves are sized from it. */
  size: number;
  /** The ring's radius, and its tube's. */
  radius: number;
  tube: number;
  /** How far below `center` it comes to rest on the head, let down. */
  drop: number;
  /** How long a wing is, root to tip, when it has them out. */
  wing: number;
  /** The ring's light, the deeper gold round its edge, and the darker one
   * of its eyelids. */
  colors: { light: string; rim: string; lid: string };
}

/** A moustache (the Sailor's Starter Pack's walrus, the Hipster
 * Moustache's handlebar), drawn as a model in 3D (gl/props.ts): one
 * tapering tube along `spine`, laid on the face. */
export interface MoustacheProp {
  kind: "moustache";
  /** Its parting, in creature space (y down). */
  center: V3;
  yaw: number;
  /** Down its middle from tip to tip, from `center`; how thick it is at
   * each point; and the way out of the face there (unit). */
  spine: V3[];
  radii: number[];
  normals: V3[];
  /** Its hair, and its tips. */
  colors: { hair: string; tips: string };
  /** Waxed (a handlebar): smooth, no tufts hanging off its lower edge. */
  waxed?: true;
}

/** A knitted watch cap, drawn as a model in 3D (gl/props.ts): a ribbed
 * cuff turned up, and a crown rounded over the head above it. */
export interface BeanieProp {
  kind: "beanie";
  /** The middle of the cuff's lower edge, in creature space (y down). */
  center: V3;
  yaw: number;
  /** The cuff's radius and height, and the crown's height above it. */
  radius: number;
  cuff: number;
  crown: number;
  colors: { crown: string; cuff: string };
}

/** A feather (the Troubadour's Plume's), drawn as a model in 3D
 * (gl/props.ts): a quill along `spine` and a flat vane either side of it. */
export interface FeatherProp {
  kind: "feather";
  /** Its root, where it's pinned to the hat, in creature space (y down). */
  center: V3;
  yaw: number;
  /** Points along the quill from the root to the tip, from `center`. */
  spine: V3[];
  /** The vane's half-width at its widest. */
  width: number;
  /** Which way its broad face looks. */
  facing: V3;
  /** The vane, its last fifth (`tip`), and the quill. */
  colors: { vane: string; tip: string; quill: string };
}

/** A feather vane's width at `t` along it (0 at the root, 1 the tip), as a
 * share of its widest: a bare quill at the root, round shouldered, coming
 * to a point. */
export function featherVane(t: number): number {
  if (t <= 0.1 || t >= 1) return 0;
  return Math.sin(Math.PI * ((t - 0.1) / 0.9) ** 0.7);
}

/** Fylling's Necktie, drawn as a model in 3D (gl/props.ts): a collar band, a
 * knot and a ribbon blade that the renderer simulates (tie-physics.ts). */
export interface TieProp {
  kind: "necktie";
  /** The neck's middle, in creature space (y down). */
  center: V3;
  yaw: number;
  /** The ring the collar band makes round the neck: its radius and height. */
  ringRadius: number;
  ringY: number;
  /** The knot's middle and size (its half-width, half-height, half-depth). */
  knot: V3;
  knotSize: V3;
  /** The unit the tie is sized in (a tenth of the head). */
  k: number;
  /** How the blade hangs, and its half-width at the root and each point. */
  rig: TieRig;
  halfWidths: number[];
  colors: { base: string; check: string; knot: string; band: string };
}

/** One shoe, drawn as a model in 3D (gl/props.ts) round its foot. */
export interface ShoeProp {
  kind: "shoe";
  /** The middle of the shoe, in creature space (y down). */
  center: V3;
  yaw: number;
  /** The leg's radius: the shoe is sized from it. */
  r: number;
  /** The leg's middle, from the shoe's (a cuff hugs it). */
  leg: V3;
  /** Its colours (see ShoeStyle). */
  style: ShoeColors;
}

/** The boombox. */
export interface BoomboxProp {
  kind: "boombox";
  /** The middle of its body, in creature space (y down). */
  center: V3;
  /** Its turn about the vertical, as rotY's. */
  yaw: number;
  /** Its body's width, height and depth (the handle and antenna stand
   * above). */
  size: V3;
  /** Drawn mirrored left to right (on the herzie's other side). */
  mirrored: boolean;
}

export interface Shape {
  kind: "capsule" | "cylinder" | "cone";
  axis: V3;
  /** Cones only: the radius at the +axis end (`radius` is the −axis end's);
   * 0 comes to a point. The ends are flat. */
  tipRadius?: number;
  /** Cylinders only: how far the middle of each end bulges out past the rim,
   * as a paraboloid cap (an ear cup's domed face). Negative dishes it in. */
  dome?: number;
}

/** What the ray caster needs of a primitive. */
type Primitive = Pick<Sphere, "center" | "radius" | "shape">;

interface Dangle {
  /** How much of the chain's swing this sphere takes: ~0 at the back of the
   * neck where it's held, 1 at the pendant. */
  weight: number;
  /** How far it hangs below where it's held — what a flare lifts back up. */
  hang: number;
  /** The vertical axis it swings around (the neck's), as [x, z]. */
  pivot: [number, number];
}

// --- Dance animation offsets ---

/** 1 on the beat, easing to 0 halfway between beats. */
function onBeat(phase: number): number {
  return ((1 + Math.cos(2 * Math.PI * phase)) / 2) ** 2;
}

/** How far through the current beat `frameIdx` is (0..1), `lag` beats
 * late. Each beat starts on a landing: a hop touching down, or (with legs)
 * the dip onto them. */
export function beatPhase(frameIdx: number, lag = 0): number {
  const p = (frameIdx / DANCE_BEAT - lag) % 1;
  return p < 0 ? p + 1 : p;
}

/**
 * How high a herzie without legs is off the ground mid-dance, 0 (landing, on
 * the beat) to 1 (between beats): what a host squashes its landings by.
 */
export function danceHopLift(frameIdx: number): number {
  const p = beatPhase(frameIdx);
  return 4 * p * (1 - p);
}

/**
 * Each of the herzie's own spheres' dance offsets at `frameIdx`, as deltas.
 * The body leads; the head, ears and arms ride it and follow a little late.
 * With legs it stays on its feet: the body dips onto them on the beat and
 * rocks from foot to foot, one foot always planted. Without legs it hops,
 * landing on the beat. `calm` (0..1) eases all that into the calm sway
 * (SWAY). Scene-fixed parts (the boombox, a companion) aren't moved here.
 */
function danceDeltas(spheres: Sphere[], frameIdx: number, calm = 0): V3[] {
  const s = HERZIE_BODY.scale * CS;
  const rig = buildRig(spheres);
  const t = frameIdx / DANCE_FRAMES;
  // How much of the beat's moves it makes: none in the calm sway.
  const b = 1 - calm;
  // +1 rocked over onto its right foot (+x), −1 its left.
  const sway = Math.sin(2 * Math.PI * t);
  const rock = (GROOVE.rock * b + SWAY.rock * calm) * sway;
  // The beat's drop: down (+y) onto the legs, or the landing of a hop.
  const drop = (lag: number) =>
    b *
    (rig.legs
      ? GROOVE.dip * s * onBeat(beatPhase(frameIdx, lag))
      : -GROOVE.hop * s * danceHopLift(frameIdx - lag * DANCE_BEAT));
  const bodyDrop = drop(0);
  // With legs the head nods on the body after the dip, and the ears flop
  // after that. Without, the head is what lands, so it can't nod into the
  // ground: the ears just trail the hop.
  const nod = rig.legs
    ? bodyDrop + b * GROOVE.nod * s * onBeat(beatPhase(frameIdx, GROOVE.nodLag))
    : bodyDrop;
  const flop = rig.legs
    ? nod + b * GROOVE.flop * s * onBeat(beatPhase(frameIdx, GROOVE.flopLag))
    : drop(GROOVE.flopLag);
  // Everything above the feet rocks about the point between them (the
  // bottom, without legs), then drops by `dy`.
  const pivot: V3 = [0, rig.floor, 0];
  const ride = (p: V3, dy: number): V3 =>
    add(turnAbout(p, pivot, rock), [0, dy, 0]);
  const armLift =
    b * GROOVE.armLift * onBeat(beatPhase(frameIdx, GROOVE.armLag));
  const armSwing =
    b * GROOVE.armSwing * Math.sin((Math.PI * frameIdx) / DANCE_BEAT);
  // Swaying, both arms hang and swing after the rock, the same way.
  const armHang = -calm * SWAY.arms * Math.sin(2 * Math.PI * (t - SWAY.armLag));

  const deltas = spheres.map((sp): V3 => {
    const c = sp.center;
    if (isSceneFixed(sp.part)) return [0, 0, 0];
    if (isLeg(sp.part)) {
      // The foot it has rocked off taps up between beats; the other is
      // planted.
      const off = Math.max(0, -LIMB_SIDE[sp.part] * sway);
      const tap =
        b * GROOVE.tap * s * off * off * (1 - onBeat(beatPhase(frameIdx)));
      return [0, -tap, 0];
    }
    const shoulder = rig.shoulders[sp.part];
    if (shoulder) {
      // Turned about the shoulder, then carried along with its parent.
      const side = LIMB_SIDE[sp.part];
      const arm = turnAbout(
        c,
        shoulder,
        -side * armLift + armHang,
        0,
        armSwing,
      );
      return sub(ride(arm, rig.body ? bodyDrop : nod), c);
    }
    let dy = bodyDrop;
    if (sp.part === "head" || sp.part === "eye" || sp.part === "pupil") {
      dy = nod;
    } else if (sp.part === "ear") dy = flop;
    else if (sp.part === "spike") dy = spikeOnBody(sp, rig) ? bodyDrop : flop;
    return sub(ride(c, dy), c);
  });
  if (rig.legs) return deltas;
  // Rocked about the point it stands on, a round bottom would dip through
  // the ground (it rocks, rather than rolls): lift it back out.
  let lowest = Number.NEGATIVE_INFINITY;
  spheres.forEach((sp, i) => {
    if (isSceneFixed(sp.part)) return;
    lowest = Math.max(lowest, sp.center[1] + deltas[i][1] + sp.radius);
  });
  const lift = Math.min(0, rig.floor - lowest);
  return deltas.map((d, i) =>
    isSceneFixed(spheres[i].part) ? d : [d[0], d[1] + lift, d[2]],
  );
}

/** Returns a copy of the sphere list in its dance pose at `frameIdx`: the
 * herzie's groove, the boombox's bounce, and the spirit's float and hops.
 * `calm` (0..1) eases the groove into the calm sway, and the boombox still. */
function applyDanceOffsets(
  spheres: Sphere[],
  frameIdx: number,
  hops: readonly SpiritHop[] = [],
  calm = 0,
): Sphere[] {
  const t = frameIdx / DANCE_FRAMES;
  const yOff = (amp: number, cycles: number, phase: number) =>
    Math.sin(2 * Math.PI * t * cycles + phase) * amp;
  // Boombox hops upward on the beat (negative Y is up).
  const groundOff =
    -Math.abs(Math.sin(2 * Math.PI * t * DANCE.ground.cycles)) *
    DANCE.ground.amp *
    (1 - calm);
  // Greedy Spirit floats with a slow smooth bob — half the body's cycle count,
  // so it visibly lags the beat — plus any on-beat hops of this loop variant.
  const moveSpirit = spiritMover(
    spheres,
    frameIdx,
    hops,
    yOff(DANCE.spirit.amp, DANCE.spirit.cycles, Math.PI / 5),
  );
  // Other floating pets keep the spirit's slow bob but never hop: the hop
  // poses are the Greedy Spirit's, keyed on its single core sphere.
  const petOff = yOff(DANCE.spirit.amp, DANCE.spirit.cycles, Math.PI / 5);
  const groove = danceDeltas(spheres, frameIdx, calm);

  return spheres.map((s, i) => {
    if (s.part === "spirit") return moveSpirit(s);
    if (s.part === "pet")
      return { ...s, center: add(s.center, [0, petOff, 0]) };
    if (s.part === "ground") {
      return { ...s, center: add(s.center, [0, groundOff, 0]) };
    }
    return { ...s, center: add(s.center, groove[i]) };
  });
}

// --- Anchor points ---

export interface AnchorPoint {
  name: string;
  localOffset: V3;
  parentPart: string;
  normalDir: V3;
}

export interface FrameAnchor {
  screenX: number;
  screenY: number;
  visible: boolean;
  depth: number;
  /** Projected radius of the parent sphere in screen (cell) units. */
  screenRadius: number;
}

export interface Cell {
  ch: string;
  color: string;
}

export interface FrameData {
  cells: Cell[][];
  anchors: Record<string, FrameAnchor>;
}

export { SH, SW };

// --- Creature parameters (the seeded roll: creature-params.ts) ---

/** Only "spiky" and "boss" look different from the others: blob, tall and wide
 * all build the same herzie body now (see HERZIE_BODY), and the names are kept
 * because the seeded roll that picks between them is not allowed to move. */
export const CREATURE_BODY_TYPES = [
  "blob",
  "tall",
  "wide",
  "spiky",
  "boss",
] as const;

export function earAngleToDeg(rad: number): number {
  return Math.round((rad * 180) / Math.PI);
}

export function earAngleFromDeg(deg: number): number {
  return deg * (Math.PI / 180);
}

function resolveCreatureParams(
  userId: string,
  params?: CreatureParams,
): CreatureParams {
  return params ?? generateCreatureParams(userId);
}

function paramsCacheKey(userId: string, params?: CreatureParams): string {
  return params ? `${userId}:${JSON.stringify(params)}` : userId;
}

function boomboxKey(config?: BoomboxConfig): string {
  return config ? JSON.stringify(config) : "";
}

// --- Helper: compute eye Z so eyes protrude from head surface ---

function eyeZ(headR: number, eyeX: number, eyeY: number, eyeR: number): number {
  const headSurfaceZ = Math.sqrt(
    Math.max(0, headR * headR - eyeX * eyeX - eyeY * eyeY),
  );
  return -(headSurfaceZ - eyeR * 0.3);
}

// --- Pupil geometry helper ---
// Places a small dark sphere on the front face of an eye sphere.

function addPupils(
  spheres: Sphere[],
  eyeRadius: number,
  leftCenter: V3,
  rightCenter: V3,
): void {
  const pr = eyeRadius * 0.32;
  const zOff = -eyeRadius * 0.85; // protrude toward camera
  spheres.push({
    center: [leftCenter[0], leftCenter[1], leftCenter[2] + zOff],
    radius: pr,
    zone: "pupil",
    part: "pupil",
  });
  spheres.push({
    center: [rightCenter[0], rightCenter[1], rightCenter[2] + zOff],
    radius: pr,
    zone: "pupil",
    part: "pupil",
  });
}

// --- Vertical centering ---
// Compute bounding box and shift all sphere centers so the creature
// is vertically centered at y=0 in world space.

function centerVertically(spheres: Sphere[]): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of spheres) {
    minY = Math.min(minY, s.center[1] - s.radius);
    maxY = Math.max(maxY, s.center[1] + s.radius);
  }
  const midY = (minY + maxY) / 2;
  for (const s of spheres) {
    s.center = [s.center[0], s.center[1] - midY, s.center[2]];
  }
}

// --- The herzie body ---

/**
 * Every herzie has these proportions. They are Mathias's stage-3 herzie
 * (seed HERZ-MSL5, the wide body type), which is the shape everyone settled
 * on; before this, four builders each sized head, body and limbs differently
 * from the seeded params, and one of them (tall) read as three blobs — head,
 * neck, body.
 *
 * What still varies from herzie to herzie is the eyes (spacing, size,
 * height), the ears, and the spikes on a spiky one. Colour and texture vary
 * too, but they are not dimensions.
 *
 * These are constants here, NOT changes to generateCreatureParams. That
 * function rolls all thirteen params in a fixed order, so dropping or
 * reordering any of the size ones would hand every later param — the eyes and
 * ears we are keeping — a different value for every existing seed. The seeded
 * size params are still rolled and simply not read by the herzie builder. The
 * boss still reads them, which is the other reason to leave the generator
 * alone.
 */
const HERZIE_BODY = {
  // Verbatim from generateCreatureParams("HERZ-MSL5"), not rounded: rounding
  // to three places moved 20 cells across a 12-angle turn.
  scale: 0.9873104626312852,
  headRatio: 0.7309588266070932,
  legLength: 0.3828585948329419,
} as const;

/** How far out an arm's centre sits past the surface it hangs off, in arm
 * radii: the rest of the arm is sunk into it. */
const ARM_SINK = 0.4;
/** How far below horizontal the arms hang off the shoulder (radians): off
 * the head at stage 2, and higher on the body from stage 3. */
const ARM_DROOP = (15 * Math.PI) / 180;
const BODY_ARM_DROOP = (5 * Math.PI) / 180;

/** The body type whose herzies carry spikes instead of ears. 0-2 all build
 * the same body now; the roll is unchanged (see generateCreatureParams). */
const SPIKY_BODY_TYPE = 3;

function buildHerzie(p: CreatureParams, stage: number): Sphere[] {
  const s = HERZIE_BODY.scale * CS;
  const spheres: Sphere[] = [];

  // The head grows: smallest at stage 1, a little bigger at stage 2, and the
  // template's own size from stage 3 on. Ears, spikes and arms are placed from
  // headR, so they follow it; the eyes keep their absolute size, which makes
  // the young ones look big-eyed.
  const headGrowth = stage === 1 ? 0.7 : stage === 2 ? 0.85 : 1;
  const headR = 0.78 * HERZIE_BODY.headRatio * s * headGrowth;
  const headY = stage === 1 ? 0 : stage === 2 ? -0.4 * s : -0.35 * s;
  spheres.push({
    center: [0, headY, 0],
    radius: headR,
    zone: "primary",
    part: "head",
  });

  const ex = p.eyeSpacing * s * 1.15;
  const ey = headY + p.eyeHeight * headR * 1.35;
  const er = p.eyeSize * s;
  const ez = eyeZ(headR, ex, ey - headY, er);
  spheres.push({ center: [-ex, ey, ez], radius: er, zone: "eye", part: "eye" });
  spheres.push({ center: [ex, ey, ez], radius: er, zone: "eye", part: "eye" });
  addPupils(spheres, er, [-ex, ey, ez], [ex, ey, ez]);

  const spiky = p.bodyType === SPIKY_BODY_TYPE;

  if (spiky) {
    // A crest over the top of the head, standing in for ears. The count and
    // size come from the ear params, as they always have for spiky.
    const spikeCount = 2 + p.earCount;
    const spikeR = p.earLength * 0.4 * s;
    for (let i = 0; i < spikeCount; i++) {
      const angle = (i / spikeCount) * Math.PI - Math.PI / 2 + p.earAngle * 0.3;
      const sx = Math.sin(angle) * (headR + spikeR * 1.2);
      const sy = headY - Math.cos(angle) * (headR + spikeR * 1.2);
      spheres.push({
        center: [sx, sy, 0],
        radius: spikeR,
        zone: "accent",
        part: "spike",
      });
    }
  } else {
    for (let i = 0; i < p.earCount; i++) {
      const side = p.earCount === 1 ? 0 : i === 0 ? -1 : 1;
      const earX = side * (headR + p.earLength * 0.15 * s);
      spheres.push({
        center: [earX, headY - headR * 0.75, 0],
        radius: p.earLength * 0.4 * s,
        zone: "accent",
        part: "ear",
      });
    }
  }

  // The body comes before the arms: they hang off it at stage 3 (off the
  // head at stage 2, before there is one).
  const bodyR = 0.5 * s;
  const bodyY = 0.18 * s;
  if (stage >= 3) {
    spheres.push({
      center: [0, bodyY, 0],
      radius: bodyR,
      zone: "primary",
      part: "body",
    });
    if (spiky) {
      for (const side of [-1, 1]) {
        spheres.push({
          center: [side * (bodyR + 0.05 * s), bodyY, 0],
          radius: 0.09 * s,
          zone: "accent",
          part: "spike",
        });
      }
    }
  }

  if (stage >= 2) {
    // One sphere an arm, sunk a little into whatever it hangs off and angled
    // down from it, so it reads as joined at the shoulder.
    const armR = 0.17 * s;
    const [parentY, parentR] = stage >= 3 ? [bodyY, bodyR] : [headY, headR];
    const reach = parentR + ARM_SINK * armR;
    const droop = stage >= 3 ? BODY_ARM_DROOP : ARM_DROOP;
    for (const [side, part] of [
      [-1, "arm-l"],
      [1, "arm-r"],
    ] as const) {
      spheres.push({
        center: [
          side * reach * Math.cos(droop),
          parentY + reach * Math.sin(droop),
          0,
        ],
        radius: armR,
        zone: "primary",
        part,
      });
    }
  }

  if (stage >= 3) {
    // One sphere a leg, tucked under the body. Its bottom is where the old
    // hip-and-foot pair's was, so the herzie stands exactly as tall.
    const legR = 0.2 * s;
    const sole =
      bodyY + bodyR * 0.75 + HERZIE_BODY.legLength * 0.4 * s + 0.15 * s;
    for (const [side, part] of [
      [-1, "leg-l"],
      [1, "leg-r"],
    ] as const) {
      spheres.push({
        center: [side * 0.3 * s, sole - legR, 0],
        radius: legR,
        zone: "accent",
        part,
      });
    }
  }

  return spheres;
}

/**
 * Boss — a corrupted herzie, for the Boss Fight event.
 *
 * Deliberately breaks the rules the herzie builder follows, because those
 * rules are what make a herzie read as friendly:
 *
 *  - The head is SMALLER than the body and sunk into it, so the thing hunches
 *    instead of standing up. The herzie builder gives the head top billing.
 *  - The spike crown is a full ring, not a spiky herzie's front-facing half-arc,
 *    so the silhouette stays hostile from behind while it rotates.
 *  - It is asymmetric. Herzies are mirror-symmetric; a lopsided shoulder and
 *    an off-centre crown are most of what makes this look wrong.
 *  - No legs. The body bottoms out and VOID_RAMP takes it to near-black, so
 *    it looks like it continues past where you can see.
 *
 * `stage` is ignored — a boss is never half-grown.
 */
function buildBoss(p: CreatureParams, _stage: number): Sphere[] {
  const s = p.bodyScale * CS * 0.86;
  const spheres: Sphere[] = [];

  // --- Bulk ---
  // Two stacked spheres rather than one big one: a single sphere wide enough
  // to look heavy also looks like a mound, and the creature stops reading as
  // something that stands up.
  const bodyY = 0.3 * s;
  const bodyR = 0.42 * s;
  spheres.push({
    center: [0, bodyY, 0],
    radius: bodyR,
    zone: "primary",
    part: "body",
  });
  spheres.push({
    center: [0.02 * s, bodyY + 0.34 * s, 0],
    radius: 0.36 * s,
    zone: "primary",
    part: "body",
  });

  // Lopsided shoulders: the right one rides higher and larger. This single
  // asymmetry does more for "wrong" than any amount of extra geometry.
  spheres.push({
    center: [-0.38 * s, bodyY - 0.16 * s, 0.04 * s],
    radius: 0.21 * s,
    zone: "primary",
    part: "body",
  });
  spheres.push({
    center: [0.43 * s, bodyY - 0.26 * s, -0.02 * s],
    radius: 0.26 * s,
    zone: "primary",
    part: "body",
  });

  // --- Head, sunk low and forward ---
  // Unlike every other builder, this head is NOT at the origin — it is nudged
  // right and toward the camera. Anything seated against its surface has to
  // add headX/headZ back in; eyeZ() assumes an origin-centred head.
  const headR = 0.44 * p.headRatio * s * 1.25;
  const headY = bodyY - bodyR * 1.35;
  const headX = 0.03 * s;
  const headZ = -0.08 * s;
  spheres.push({
    center: [headX, headY, headZ],
    radius: headR,
    zone: "primary",
    part: "head",
  });

  // Brow ridge — a dark bar across the top of the eyes. The scowl comes from
  // this, not from the eyes themselves.
  spheres.push({
    center: [headX - 0.1 * s, headY - headR * 0.44, headZ - headR * 0.72],
    radius: headR * 0.34,
    zone: "dark",
    part: "head",
  });
  spheres.push({
    center: [headX + 0.1 * s, headY - headR * 0.5, headZ - headR * 0.68],
    radius: headR * 0.3,
    zone: "dark",
    part: "head",
  });

  // --- Eyes: small, close-set, under the brow ---
  const ex = Math.max(0.055, p.eyeSpacing * 0.62) * s;
  const er = Math.max(0.04, p.eyeSize * 0.52) * s;
  const ey = headY - headR * 0.06;
  const ez = headZ + eyeZ(headR, ex, ey - headY, er);
  for (const dir of [-1, 1]) {
    spheres.push({
      center: [headX + dir * ex, ey, ez],
      radius: er,
      zone: "eye-evil",
      part: "eye",
    });
  }

  // --- Crown: a full ring of spikes, longest at the back ---
  const crownCount = 7 + p.earCount * 2;
  for (let i = 0; i < crownCount; i++) {
    const a = (i / crownCount) * Math.PI * 2 + 0.4;
    // Longest toward the back of the ring, so the profile reads as a mane
    // rather than a uniform sea urchin.
    const lean = 0.55 + 0.45 * Math.cos(a);
    const len = headR * (0.42 + p.earLength * 1.6) * lean;
    const ringR = headR * 0.86;
    spheres.push({
      center: [
        headX + Math.cos(a) * ringR,
        headY - headR * 0.5 - len * 0.5,
        // Z kept deliberately shallow. CAM is only 2.0 units out by default, so anything
        // with real depth swells hugely as it rotates toward the camera and
        // pushes the creature past SH=48. The ring reads as a ring from the
        // silhouette alone; it does not need the depth to sell it.
        headZ + Math.sin(a) * ringR * 0.42,
      ],
      radius: Math.max(0.03 * s, len * 0.34),
      zone: "accent",
      part: "spike",
    });
  }

  // Two horns sweeping up and out off the skull. Same shallow-Z rule as the
  // crown — these were the worst offender for clipping at side-on angles.
  for (const side of [-1, 1]) {
    for (let seg = 0; seg < 3; seg++) {
      const t = seg / 2;
      spheres.push({
        center: [
          headX + side * (0.2 + t * 0.3) * s,
          headY - headR * (0.85 + t * 0.6),
          headZ + (0.04 + t * 0.1) * s,
        ],
        radius: (0.085 - t * 0.024) * s,
        zone: "accent",
        part: "spike",
      });
    }
  }

  // --- Arms: long, hanging well past the body ---
  for (const [side, part] of [
    [-1, "arm-l"],
    [1, "arm-r"],
  ] as const) {
    // Set well outboard of the shoulders so the arms stay a separate shape in
    // silhouette instead of dissolving into the torso mass.
    const ax = side * 0.5 * s;
    const reach = p.armLength * 1.3;
    const shoulderY = bodyY - 0.14 * s;
    const wristY = bodyY + reach * s;

    // The arms curve INWARD as they fall, so the claws gather near the
    // centreline. Two reasons, and the first is the load-bearing one:
    // splayed-out long arms swing close to the camera on rotation and the
    // perspective blow-up pushed the creature off the bottom of the grid at
    // side-on angles. It also reads better — gathered claws look poised.
    const SEGMENTS = 5;
    for (let seg = 0; seg <= SEGMENTS; seg++) {
      const t = seg / SEGMENTS;
      const taper = 1 - 0.42 * t * t;
      spheres.push({
        center: [ax * taper, shoulderY + (wristY - shoulderY) * t, 0],
        radius: (0.155 - 0.05 * t) * s,
        zone: "primary",
        part,
      });
    }

    // Claw: three talons splaying off the wrist.
    const cx = ax * 0.58;
    for (let c = -1; c <= 1; c++) {
      spheres.push({
        center: [cx + c * 0.07 * s, wristY + 0.13 * s, 0.02 * s],
        radius: 0.048 * s,
        zone: "accent",
        part,
      });
      spheres.push({
        center: [cx + c * 0.095 * s, wristY + 0.23 * s, 0.03 * s],
        radius: 0.031 * s,
        zone: "accent",
        part,
      });
    }
  }

  return spheres;
}

const BODY_BUILDERS = [
  buildHerzie,
  buildHerzie,
  buildHerzie,
  buildHerzie,
  buildBoss,
];

/** Index of buildBoss in BODY_BUILDERS. Not reachable from the seeded roll. */
export const BOSS_BODY_TYPE = 4;

// --- Wearable sphere builders ---

/** Bounding sphere for all head parts (supports multi-sphere heads). Worn
 * items tagged part "head" so they move with it (fangs, a hat) are not the
 * head: counting them let fangs on the face pull a hat forward toward the
 * camera, where perspective blew it up. */
function getHeadBounds(
  spheres: Sphere[],
): { center: V3; radius: number } | null {
  const heads = spheres.filter(
    (s) => s.part === "head" && s.zone !== "wearable",
  );
  if (heads.length === 0) return null;
  if (heads.length === 1) {
    return { center: heads[0].center, radius: heads[0].radius };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let hz = 0;
  for (const h of heads) {
    minX = Math.min(minX, h.center[0] - h.radius);
    maxX = Math.max(maxX, h.center[0] + h.radius);
    minY = Math.min(minY, h.center[1] - h.radius);
    maxY = Math.max(maxY, h.center[1] + h.radius);
    hz = h.center[2];
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const radius = Math.max((maxX - minX) / 2, (maxY - minY) / 2);
  return { center: [cx, cy, hz], radius };
}

const HEADPHONE_SHELL = "#666666";
const HEADPHONE_CUSHION = "#2A2A2A";

function buildHeadphoneSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];

  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const result: Sphere[] = [];
  const part = (
    center: V3,
    radius: number,
    color: string,
    shape?: Shape,
  ): Sphere => ({
    center,
    radius,
    zone: "wearable",
    part: "head",
    color,
    shape,
  });

  for (const side of [-1, 1]) {
    // Ear cup: a flat-faced disc on its side, its face out from the head.
    result.push(
      part([hx + side * hr * 1.02, hy, hz], hr * 0.3, HEADPHONE_SHELL, {
        kind: "cylinder",
        axis: [hr * 0.12, 0, 0],
        dome: hr * 0.09,
      }),
    );
    // Cushion: a darker, slimmer pad between the cup and the head.
    result.push(
      part([hx + side * hr * 0.86, hy, hz], hr * 0.27, HEADPHONE_CUSHION, {
        kind: "cylinder",
        axis: [hr * 0.06, 0, 0],
      }),
    );
  }

  // Band: one smooth tube arcing over the head from cup to cup, as capsules
  // chained end to end (each shares its ends with its neighbours). It must
  // stay at least ~1.5 cells thick on the default grid, or it breaks into
  // dots as the herzie turns.
  const bandR = hr * 0.11;
  const bandSteps = 12;
  const arcPoint = (i: number): V3 => {
    const angle = Math.PI * (i / bandSteps); // 0 = right cup, π = left
    return [
      hx + Math.cos(angle) * hr * 1.04,
      hy - Math.sin(angle) * hr * 1.12,
      hz,
    ];
  };
  for (let i = 0; i < bandSteps; i++) {
    const a = arcPoint(i);
    const b = arcPoint(i + 1);
    result.push(
      part(
        [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
        bandR,
        HEADPHONE_SHELL,
        {
          kind: "capsule",
          axis: [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2, (b[2] - a[2]) / 2],
        },
      ),
    );
  }

  return result;
}

function buildRainbowHeadbandSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];

  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const result: Sphere[] = [];
  const bandR = hr * 0.19;
  const bandSteps = 20;
  // Sweatband: full ring; front (-Z) lifted above eyes, sides/back stay lower.
  const baseBandY = hy - hr * 0.38;
  const bandRadius = hr * 0.92;

  const eyes = spheres.filter((s) => s.part === "eye");
  let frontLift = hr * 0.22;
  if (eyes.length > 0) {
    const eyeTopY = Math.min(...eyes.map((e) => e.center[1] - e.radius));
    const targetFrontY = eyeTopY - bandR * 1.15;
    frontLift = Math.max(hr * 0.1, baseBandY - targetFrontY);
  }

  for (let i = 0; i <= bandSteps; i++) {
    const angle = (i / bandSteps) * Math.PI * 2;
    // sin(angle) = -1 at front face (toward camera)
    const frontWeight = Math.max(0, -Math.sin(angle)) ** 0.85;
    const by = baseBandY - frontWeight * frontLift;
    result.push({
      center: [
        hx + Math.cos(angle) * bandRadius,
        by,
        hz + Math.sin(angle) * bandRadius,
      ],
      radius: bandR,
      zone: "wearable",
      part: "head",
      color: RAINBOW_HEADBAND[i % RAINBOW_HEADBAND.length],
    });
  }

  return result;
}

/** Where neckwear sits: the circle where the head sphere meets the body
 * sphere. Body items need stage 3 (see ItemDef.minStage), so there is always
 * a body to sit on; without one this is null and nothing is drawn. `size` is
 * the head radius, the scale every neck item is sized from. */
interface Neck {
  center: V3;
  radius: number;
  size: number;
  body: Sphere;
}

/** The creature's own biggest sphere of a part. Worn items are skipped: the
 * witch hat's brim is tagged "head" and is wider than the head itself. */
function largestPart(spheres: Sphere[], part: string): Sphere | undefined {
  let best: Sphere | undefined;
  for (const s of spheres) {
    if (s.zone === "wearable") continue;
    if (s.part === part && (!best || s.radius > best.radius)) best = s;
  }
  return best;
}

function getNeck(spheres: Sphere[]): Neck | null {
  const head = largestPart(spheres, "head");
  const body = largestPart(spheres, "body");
  if (!head || !body) return null;
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  // Circle where the two spheres intersect, measured down from the head.
  const d = body.center[1] - hy;
  const a = (d * d + hr * hr - body.radius ** 2) / (2 * d);
  return {
    center: [hx, hy + a, hz],
    radius: Math.sqrt(Math.max(0, hr * hr - a * a)),
    size: hr,
    body,
  };
}

/** Distance from the neck's vertical axis to the visible surface at height
 * `y`: the body below the seam, the seam ring itself at or above it. */
function neckSurfaceRadius(neck: Neck, y: number): number {
  if (y <= neck.center[1]) return neck.radius;
  const dy = y - neck.body.center[1];
  return Math.sqrt(Math.max(0, neck.body.radius ** 2 - dy * dy));
}

/** A loop of beads around the neck that sags toward the front (-Z), riding
 * the body's surface as it drops. Returns the front-most point so a pendant
 * can hang from it. */
function buildNecklaceBeads(
  neck: Neck,
  opts: {
    count: number;
    beadRadius: (i: number) => number;
    color: (i: number) => string;
    sag: number;
    /** Scales how far these beads swing on a spin: heavier swings further. */
    heft: number;
  },
): { beads: Sphere[]; front: V3 } {
  const [nx, ny, nz] = neck.center;
  const beads: Sphere[] = [];
  let front: V3 = [nx, ny, nz];
  for (let i = 0; i < opts.count; i++) {
    const angle = (i / opts.count) * Math.PI * 2 + Math.PI / 2;
    // sin(angle) = -1 at the front face (toward camera)
    const frontWeight = Math.max(0, -Math.sin(angle)) ** 1.6;
    const r = opts.beadRadius(i);
    const y = ny + frontWeight * opts.sag;
    const ringR = neckSurfaceRadius(neck, y) + r * 0.55;
    const center: V3 = [
      nx + Math.cos(angle) * ringR,
      y,
      nz + Math.sin(angle) * ringR,
    ];
    if (center[2] < front[2]) front = center;
    beads.push({
      center,
      radius: r,
      zone: "wearable",
      part: "body",
      color: opts.color(i),
      // The front sags and swings most; the back, held at the neck, barely.
      dangle: {
        weight: (0.2 + 0.8 * frontWeight) * opts.heft,
        hang: y - ny,
        pivot: [nx, nz],
      },
    });
  }
  return { beads, front };
}

function buildGoldChainSpheres(spheres: Sphere[]): Sphere[] {
  const neck = getNeck(spheres);
  if (!neck) return [];
  const big = neck.size * 0.11;
  const small = neck.size * 0.08;
  const { beads, front } = buildNecklaceBeads(neck, {
    count: 24,
    // Alternating link sizes and tones, so it reads as links rather than a tube.
    beadRadius: (i) => (i % 2 === 0 ? big : small),
    color: (i) => (i % 2 === 0 ? GOLD_RAMP[2] : GOLD_RAMP[3]),
    sag: neck.size * 0.3,
    heft: 1,
  });
  // Medallion hanging off the lowest link, standing proud of the chest.
  const pendR = neck.size * 0.17;
  const py = front[1] + big + pendR * 0.6;
  const pz = neck.center[2] - (neckSurfaceRadius(neck, py) + pendR * 0.55);
  beads.push({
    center: [front[0], py, pz],
    radius: pendR,
    zone: "wearable",
    part: "body",
    color: GOLD_RAMP[1],
    dangle: {
      weight: 1,
      hang: py - neck.center[1],
      pivot: [neck.center[0], neck.center[2]],
    },
  });
  return beads;
}

function buildPearlNecklaceSpheres(spheres: Sphere[]): Sphere[] {
  const neck = getNeck(spheres);
  if (!neck) return [];
  return buildNecklaceBeads(neck, {
    count: 20,
    beadRadius: () => neck.size * 0.1,
    color: (i) => (i % 2 === 0 ? "#FBF7EE" : "#EDE4D3"),
    sag: neck.size * 0.18,
    // Lighter than the chain and with no pendant: a smaller, quicker swing.
    heft: 0.7,
  }).beads;
}

/** FF Pearls, from Fabulous Fabian: the pearl necklace's string,
 * in white pearls veined with black and pink like marble, with a pearl's
 * shine (finish "marble"; see herzieMaterial). Each pearl is a slightly
 * different white, which is also what gives each its own veins. */
const MARBLE_PEARL_WHITES = [
  "#FBF7F4",
  "#F8F3F2",
  "#FAF5F6",
  "#F7F4F0",
  "#FCF6F8",
] as const;

function buildMarblePearlsSpheres(spheres: Sphere[]): Sphere[] {
  const neck = getNeck(spheres);
  if (!neck) return [];
  return buildNecklaceBeads(neck, {
    count: 20,
    beadRadius: () => neck.size * 0.1,
    color: (i) => MARBLE_PEARL_WHITES[i % MARBLE_PEARL_WHITES.length],
    sag: neck.size * 0.18,
    heft: 0.7,
  }).beads.map((bead) => ({ ...bead, finish: "marble" as const }));
}

/** Dollar Chain (the Streetsmart set): a fine gold rope chain, slung low, and a
 * big glossy gold dollar sign hanging off it, flat to the chest. The sign is
 * an S of small spheres with a bar straight down through it; every piece
 * swings with the chain on a spin, the sign furthest. */
function buildDollarChainSpheres(spheres: Sphere[]): Sphere[] {
  const neck = getNeck(spheres);
  if (!neck) return [];
  const size = neck.size;
  const link = size * 0.075;
  const { beads, front } = buildNecklaceBeads(neck, {
    count: 28,
    beadRadius: (i) => (i % 2 === 0 ? link : link * 0.78),
    color: (i) => (i % 2 === 0 ? GOLD_RAMP[2] : GOLD_RAMP[3]),
    sag: size * 0.36,
    heft: 1,
  });
  // The sign: drawn on a flat 2D grid (u right, v up), `a` the radius of
  // each of the S's two loops, then stood on the chest below the lowest link.
  const a = size * 0.11;
  const stroke = size * 0.042;
  const glyph: [number, number][] = [];
  const arc = (cv: number, from: number, to: number, steps: number) => {
    for (let k = 0; k <= steps; k++) {
      const ang = from + ((to - from) * k) / steps;
      glyph.push([Math.cos(ang) * a, cv + Math.sin(ang) * a]);
    }
  };
  // The top loop, from its upper right over the top and round to the
  // middle; the bottom loop from the middle round the right and under to
  // its lower left.
  arc(a, (25 * Math.PI) / 180, (270 * Math.PI) / 180, 14);
  arc(-a, (90 * Math.PI) / 180, (-155 * Math.PI) / 180, 14);
  // The bar, straight down through it and out past each end.
  const bar: [number, number][] = [];
  for (let k = 0; k <= 9; k++) bar.push([0, a * 2.45 - (a * 4.9 * k) / 9]);
  const top = front[1] + link + stroke;
  const cy = top + a * 2.45;
  const py = cy;
  const pz = neck.center[2] - (neckSurfaceRadius(neck, py) + stroke * 1.2);
  const place = ([u, v]: [number, number], r: number): Sphere => {
    const y = cy - v;
    return {
      center: [front[0] + u, y, pz],
      radius: r,
      zone: "wearable",
      part: "body",
      color: GOLD_RAMP[1],
      finish: "gloss",
      dangle: {
        weight: 1,
        hang: y - neck.center[1],
        pivot: [neck.center[0], neck.center[2]],
      },
    };
  };
  for (const p of glyph) beads.push(place(p, stroke));
  // The bar a shade deeper, and standing a hair proud of the S.
  for (const p of bar) {
    const s = place(p, stroke * 0.8);
    s.center = [s.center[0], s.center[1], s.center[2] - stroke * 0.5];
    s.color = GOLD_RAMP[2];
    beads.push(s);
  }
  return beads;
}

function buildBowtieSpheres(spheres: Sphere[]): Sphere[] {
  const neck = getNeck(spheres);
  if (!neck) return [];
  const k = neck.size * 0.13;
  const y = neck.center[1] + k * 0.4;
  const z = neck.center[2] - (neckSurfaceRadius(neck, y) + k * 0.7);
  const wing = "#E03131";
  const knot = "#A61E1E";
  const local: [number, number, number, string][] = [[0, 0, k * 0.9, knot]];
  // Each wing is narrow at the knot and flares out to the tips.
  for (const side of [-1, 1]) {
    local.push([side * k * 1.2, 0, k * 0.8, wing]);
    local.push([side * k * 2.1, -k * 0.6, k * 0.75, wing]);
    local.push([side * k * 2.1, k * 0.6, k * 0.75, wing]);
    local.push([side * k * 2.4, 0, k * 0.7, wing]);
  }
  return local.map(([dx, dy, r, color]) => ({
    center: [neck.center[0] + dx, y + dy, z] as V3,
    radius: r,
    zone: "wearable" as const,
    part: "body",
    color,
  }));
}

/** Fylling's Necktie: a band round the neck (the collar the tie runs under),
 * a small knot at the throat, and a blade lying down the front of the body
 * that widens toward the bottom before a short point. Light brown, with a soft
 * tonal check. The blade follows the body's surface (it is round), so it
 * stays put as the herzie turns.
 *
 * These spheres are what the ray caster draws, still. The 3D view draws the
 * tie's model instead (gl/props.ts): a smooth band and knot, and a ribbon
 * blade that sways a little with the herzie (tie-physics.ts). */
function buildNecktieSpheres(spheres: Sphere[]): Sphere[] {
  const neck = getNeck(spheres);
  if (!neck) return [];
  const body = neck.body;
  const k = neck.size * 0.1;
  const colors = {
    base: "#9A7650",
    check: "#8A6742",
    knot: "#7A5A3A",
    band: "#6E5136",
  };
  const result: Sphere[] = [];
  // The tie hangs: it lies on the chest down to the belly's widest point,
  // then falls straight down from there (the body curves away beneath it).
  const surfaceZ = (y: number, r: number): number => {
    const dy = Math.min(y, body.center[1]) - body.center[1];
    const surface = Math.sqrt(Math.max(0, body.radius ** 2 - dy * dy));
    // Just proud of the body, on its front (-Z).
    return body.center[2] - Math.max(surface, neck.radius) - r * 0.2;
  };
  const onBody = (y: number, dx: number, r: number, color: string) =>
    result.push({
      center: [neck.center[0] + dx, y, surfaceZ(y, r)],
      radius: r,
      zone: "wearable",
      part: "body",
      color,
    });
  // The band: a ring round the neck, just outside it.
  const ringY = neck.center[1] + k * 0.1;
  const ringR = neck.radius * 1.04 + k * 0.3;
  const COUNT = 22;
  for (let i = 0; i < COUNT; i++) {
    const a = (i / COUNT) * Math.PI * 2;
    result.push({
      center: [
        neck.center[0] + Math.sin(a) * ringR,
        ringY,
        neck.center[2] + Math.cos(a) * ringR,
      ],
      radius: k * 0.7,
      zone: "wearable",
      part: "body",
      color: colors.band,
    });
  }
  const top = ringY + k * 0.5;
  // The knot: a little wider than tall, the middle one in front.
  onBody(top, -k * 0.55, k * 0.8, colors.knot);
  onBody(top, k * 0.55, k * 0.8, colors.knot);
  onBody(top + k * 0.2, 0, k * 0.95, colors.knot);
  // The blade: narrow under the knot, widening steadily to the bottom, then
  // a short point over the last stretch.
  const bladeTop = top + k * 1.3;
  const length = body.radius * 0.85;
  const rows = 9;
  const rowAt: { y: number; half: number }[] = [];
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    const y = bladeTop + t * length;
    const widen = 0.55 + 1.5 * Math.min(1, t / 0.82);
    const point = t > 0.82 ? 1 - ((t - 0.82) / 0.18) * 0.85 : 1;
    const half = k * widen * point;
    rowAt.push({ y, half });
    // Spheres across the blade's width, wide enough to meet.
    const across = Math.max(1, Math.round(half / (k * 0.55)));
    const r = Math.max(k * 0.45, half / (across + 0.4));
    for (let j = 0; j < across; j++) {
      const dx = across === 1 ? 0 : -half + (2 * half * (j + 0.5)) / across;
      // A check: alternate spheres, alternate rows.
      onBody(y, dx, r * 1.15, (i + j) % 2 === 0 ? colors.base : colors.check);
    }
  }
  // The blade as a chain for the simulation: tied at the first row, each
  // point after it a row further down.
  const at = (y: number): V3 => [neck.center[0], y, surfaceZ(y, k * 0.3)];
  const root = at(rowAt[0].y);
  const rest = rowAt.slice(1).map((row) => at(row.y));
  const lengths = rest.map((p, i) => {
    const from = i === 0 ? root : rest[i - 1];
    return Math.hypot(p[0] - from[0], p[1] - from[1], p[2] - from[2]);
  });
  const dist = (p: V3) =>
    Math.hypot(
      p[0] - body.center[0],
      p[1] - body.center[1],
      p[2] - body.center[2],
    );
  const prop: TieProp = {
    kind: "necktie",
    center: [...neck.center] as V3,
    yaw: 0,
    ringRadius: ringR,
    ringY,
    knot: [neck.center[0], top + k * 0.1, surfaceZ(top, k * 0.9) - k * 0.1],
    knotSize: [k * 1.5, k * 0.95, k * 0.9],
    k,
    rig: {
      root,
      rest,
      lengths,
      center: [...body.center] as V3,
      // Riding on the body, its own half-thickness proud of it.
      clear: rest.map((p) =>
        Math.min(dist(p) - k * 0.05, body.radius + k * 0.05),
      ),
    },
    halfWidths: rowAt.map((row) => row.half),
    colors,
  };
  for (const sp of result) sp.prop = prop;
  return result;
}

/** Troubadour's Ruff: a starched collar of cream pleats standing out round
 * the neck, each pleat a short capsule pointing outward, fastened at the
 * throat with a gold brooch. */
function buildRuffSpheres(spheres: Sphere[]): Sphere[] {
  const neck = getNeck(spheres);
  if (!neck) return [];
  const pleat = neck.size * 0.085;
  const reach = neck.size * 0.11;
  const { beads, front } = buildNecklaceBeads(neck, {
    count: 28,
    beadRadius: () => pleat,
    color: (i) => (i % 2 === 0 ? "#FBF3DF" : "#E9DCBC"),
    sag: neck.size * 0.05,
    // Starched: it hardly swings.
    heft: 0.35,
  });
  // Turn each bead into a pleat standing out from the neck.
  for (const bead of beads) {
    const dx = bead.center[0] - neck.center[0];
    const dz = bead.center[2] - neck.center[2];
    const d = Math.hypot(dx, dz) || 1;
    const out: V3 = [dx / d, 0, dz / d];
    bead.center = [
      bead.center[0] + out[0] * reach * 0.6,
      bead.center[1],
      bead.center[2] + out[2] * reach * 0.6,
    ];
    bead.shape = {
      kind: "capsule",
      axis: [out[0] * reach, pleat * 0.25, out[2] * reach],
    };
  }
  const frontBead = beads.reduce((a, b) => (b.center[2] < a.center[2] ? b : a));
  const z = frontBead.center[2] - reach * 0.9;
  beads.push({
    center: [front[0], front[1], z],
    radius: neck.size * 0.1,
    zone: "wearable",
    part: "body",
    color: "#F2CF5B",
    finish: "metal",
    dangle: frontBead.dangle,
  });
  return beads;
}

/** Spindle Chain: a silver chain with a little black seven-inch single
 * hanging off it, red label and all (the Groove Cape's colours). */
function buildSpindleChainSpheres(spheres: Sphere[]): Sphere[] {
  const neck = getNeck(spheres);
  if (!neck) return [];
  const big = neck.size * 0.09;
  const small = neck.size * 0.065;
  const { beads, front } = buildNecklaceBeads(neck, {
    count: 24,
    beadRadius: (i) => (i % 2 === 0 ? big : small),
    color: (i) => (i % 2 === 0 ? "#D8D8E8" : "#9A9AAE"),
    sag: neck.size * 0.2,
    heft: 1,
  });
  for (const bead of beads) bead.finish = "metal";
  // The record hangs face out from the lowest link, standing proud of the
  // chest: a thin black disc, its red label, the spindle hole in silver.
  // All of it clears the body, which bulges out below the neck: it stands
  // off the body's widest point within the disc's height.
  const discR = neck.size * 0.22;
  const py = front[1] + big + discR * 0.85;
  const widest = Math.min(
    Math.max(neck.body.center[1], py - discR),
    py + discR,
  );
  const pz =
    neck.center[2] - (neckSurfaceRadius(neck, widest) + neck.size * 0.03);
  const dangle: Dangle = {
    weight: 1,
    hang: py - neck.center[1],
    pivot: [neck.center[0], neck.center[2]],
  };
  const disc = (dz: number, radius: number, color: string, half: number) =>
    beads.push({
      center: [front[0], py, pz - dz],
      radius,
      zone: "wearable",
      part: "body",
      color,
      shape: { kind: "cylinder", axis: [0, 0, -half] },
      dangle,
    });
  disc(0, discR, "#1B1B23", neck.size * 0.02);
  disc(neck.size * 0.02, discR * 0.4, "#D8373F", neck.size * 0.008);
  disc(neck.size * 0.03, discR * 0.1, "#D8D8E8", neck.size * 0.006);
  return beads;
}

/** Drumhide Gorget: a thick collar of oxblood hide, close round the neck,
 * studded with brass (the Drumhide Cloak's colours). */
function buildGorgetSpheres(spheres: Sphere[]): Sphere[] {
  const neck = getNeck(spheres);
  if (!neck) return [];
  const r = neck.size * 0.12;
  const { beads } = buildNecklaceBeads(neck, {
    count: 30,
    beadRadius: () => r,
    color: (i) => (i % 2 === 0 ? "#7A2E24" : "#6A271E"),
    sag: neck.size * 0.05,
    // Stiff leather: barely moves.
    heft: 0.2,
  });
  // Upright, overlapping: one deep band rather than a string of beads.
  for (const bead of beads) {
    bead.shape = { kind: "capsule", axis: [0, r * 0.6, 0] };
  }
  // A brass stud on every third segment, set into its outside.
  const studs: Sphere[] = [];
  beads.forEach((bead, i) => {
    if (i % 3 !== 0) return;
    const dx = bead.center[0] - neck.center[0];
    const dz = bead.center[2] - neck.center[2];
    const d = Math.hypot(dx, dz) || 1;
    studs.push({
      ...bead,
      center: [
        bead.center[0] + (dx / d) * r * 0.8,
        bead.center[1],
        bead.center[2] + (dz / d) * r * 0.8,
      ],
      radius: r * 0.38,
      shape: undefined,
      color: "#D6AE48",
      finish: "metal",
    });
  });
  return [...beads, ...studs];
}

/** Poses the dangling spheres for a spin's swing and flare. Flare first —
 * lifting each sphere back up by part of its hang and out from the neck —
 * then the swing, a rotation about the neck's axis. Rotating about that axis
 * keeps a link on the body's surface, since the body is round about it. */
function applyDangle(spheres: Sphere[], state: DangleState): Sphere[] {
  if (state.swing === 0 && state.flare === 0) return spheres;
  return spheres.map((s) => {
    if (!s.dangle) return s;
    const { weight, hang, pivot } = s.dangle;
    let x = s.center[0] - pivot[0];
    let z = s.center[2] - pivot[1];
    const y = s.center[1] - state.flare * hang * 0.8;
    const r = Math.hypot(x, z);
    if (r > 0) {
      const out = 1 + (state.flare * hang * 0.6) / r;
      x *= out;
      z *= out;
    }
    const [rx, , rz] = rotY([x, 0, z], state.swing * weight);
    return {
      ...s,
      center: [rx + pivot[0], y, rz + pivot[1]] as V3,
      shape: s.shape && { ...s.shape, axis: dangledAxis(s, state) },
    };
  });
}

/** A shaped part's axis, turned with its swing (as applyDangle turns it):
 * for a renderer that moves only centres, to turn the part itself. */
export function dangledAxis(s: Sphere, state: DangleState | undefined): V3 {
  const axis = s.shape?.axis ?? [0, 1, 0];
  if (!s.dangle || !state || state.swing === 0) return axis;
  return rotY(axis, state.swing * s.dangle.weight);
}

/** Whether anything worn swings when the herzie is spun. */
export function hasDangleEquipped(equipped?: Equipped): boolean {
  return (
    equipped?.body === "gold-chain" ||
    equipped?.body === "pearl-necklace" ||
    equipped?.body === "ff-pearls-marble" ||
    equipped?.body === "troubadour-ruff" ||
    equipped?.body === "spindle-chain" ||
    equipped?.body === "drumhide-gorget" ||
    equipped?.body === "dollar-chain" ||
    equipped?.head === "witch-hat"
  );
}

const BODY_ITEM_BUILDERS: Record<string, (spheres: Sphere[]) => Sphere[]> = {
  "gold-chain": buildGoldChainSpheres,
  "pearl-necklace": buildPearlNecklaceSpheres,
  "ff-pearls-marble": buildMarblePearlsSpheres,
  "dollar-chain": buildDollarChainSpheres,
  bowtie: buildBowtieSpheres,
  "fyllings-necktie": buildNecktieSpheres,
  "troubadour-ruff": buildRuffSpheres,
  "spindle-chain": buildSpindleChainSpheres,
  "drumhide-gorget": buildGorgetSpheres,
};

/** Placement/orientation overrides for the boombox ground prop. */
export interface BoomboxConfig {
  /** Yaw rotation around the vertical axis, in degrees. */
  yawDeg: number;
  /** Horizontal nudge from the auto corner placement, in world units. */
  offsetX: number;
  /** Vertical nudge (positive = down), in world units. */
  offsetY: number;
  /** Size multiplier. */
  scale: number;
}

export const DEFAULT_BOOMBOX_CONFIG: BoomboxConfig = {
  yawDeg: -33,
  offsetX: 0.48,
  // Lifted: it sits in front of the herzie, so resting on the floor itself
  // drew it a couple of rows below the feet. Tuned by eye in the app.
  offsetY: -0.42,
  scale: 1.15,
};

// Fixed world-space size basis so ground props stay the same size regardless of
// the herzie's body/stage. `scale` multiplies this. (Roughly a stage-2 herzie's
// height, which is what the placement was tuned against.)
const BOOMBOX_REF_HEIGHT = 1.26;

function groundCornerX(
  cols: number,
  side: GroundSide,
  propHalfW: number,
  bodyR: number,
  zFace: number,
  bz: number,
  offsetX: number,
): number {
  const halfW = halfWidthFor(cols);
  const relZClose = zFace + bz + CAM;
  const marginCols = 2;
  if (side === "left") {
    const leftNdc = -1 + (2 * marginCols) / cols;
    const leftWorldX = leftNdc * relZClose * halfW;
    return leftWorldX + propHalfW + bodyR + offsetX;
  }
  const rightNdc = 1 - (2 * marginCols) / cols;
  const rightWorldX = rightNdc * relZClose * halfW;
  return rightWorldX - propHalfW - bodyR - offsetX;
}

function buildBoomboxSpheres(
  spheres: Sphere[],
  cols: number,
  side: GroundSide,
  config: BoomboxConfig = DEFAULT_BOOMBOX_CONFIG,
): Sphere[] {
  if (spheres.length === 0) return [];

  // Only the creature's lowest point is needed — to rest the box at its feet.
  // Its *size* is independent of the herzie (uses BOOMBOX_REF_HEIGHT).
  let maxY = -Infinity;
  for (const s of spheres) {
    maxY = Math.max(maxY, s.center[1] + s.radius);
  }

  const bodyColor = "#aeb4ba";
  const speakerColor = "#141414";
  const coneColor = "#5a5a5a";
  const handleColor = "#2b2b2b";
  const redColor = "#e0564f";
  const playColor = "#ffd43b";

  const boomW = BOOMBOX_REF_HEIGHT * 0.32 * config.scale;
  const boomH = BOOMBOX_REF_HEIGHT * 0.16 * config.scale;
  const boomD = BOOMBOX_REF_HEIGHT * 0.11 * config.scale;
  const bodyR = boomH * 0.55;

  // --- Geometry around the box centre, facing the camera (-Z front) ---
  const zFront = -boomD * 0.5;
  const zBack = boomD * 0.5;
  const zFace = zFront - bodyR * 0.95;

  interface LocalSphere {
    c: V3;
    r: number;
    color: string;
  }
  const local: LocalSphere[] = [];
  const add = (c: V3, r: number, color: string) => local.push({ c, r, color });

  // Body: overlapping grid of spheres forming a rounded box (front + back).
  const nx = 6;
  const ny = 3;
  for (const z of [zFront, zBack]) {
    for (let ix = 0; ix < nx; ix++) {
      const fx = (ix / (nx - 1) - 0.5) * boomW;
      for (let iy = 0; iy < ny; iy++) {
        const fy = (iy / (ny - 1) - 0.5) * boomH;
        add([fx, fy, z], bodyR, bodyColor);
      }
    }
  }

  // Twin speakers protruding clearly in front of the body, each with a cone.
  for (const sideSign of [-1, 1]) {
    const scx = sideSign * boomW * 0.3;
    add([scx, 0, zFace], boomH * 0.44, speakerColor);
    add([scx, 0, zFace - boomH * 0.16], boomH * 0.2, coneColor);
  }

  // Control panel between the speakers.
  add([0, -boomH * 0.18, zFace], boomH * 0.15, playColor);
  add([0, boomH * 0.2, zFace], boomH * 0.13, redColor);

  // Carry handle arcing over the top.
  const handleSteps = 7;
  const topY = -boomH * 0.5;
  for (let i = 0; i <= handleSteps; i++) {
    const t = i / handleSteps;
    const ang = Math.PI * t;
    add(
      [Math.cos(ang) * boomW * 0.36, topY - Math.sin(ang) * boomH * 0.55, 0],
      boomH * 0.11,
      handleColor,
    );
  }

  // --- Box centre: auto corner placement + user offsets ---
  // Sits on the ground in the bottom-left or bottom-right corner. Its part is
  // "ground", so the renderer keeps it fixed while the creature spins.
  const bz = -boomD * 0.8;
  const by = maxY - boomH * 0.5 + config.offsetY;
  const bx = groundCornerX(
    cols,
    side,
    boomW * 0.5,
    bodyR,
    zFace,
    bz,
    config.offsetX,
  );

  const yawDeg = side === "left" ? config.yawDeg : -config.yawDeg;
  const yaw = (yawDeg * Math.PI) / 180;

  // In 3D it's a model (gl/props.ts), about the size these spheres fill,
  // standing where they stand.
  const size: V3 = [
    boomW + bodyR * 1.8,
    boomH + bodyR * 1.5,
    boomD + bodyR * 1.1,
  ];
  const bottom = by + boomH * 0.5 + bodyR;
  const prop: PropModel = {
    kind: "boombox",
    center: [bx, bottom - size[1] * 0.5, bz],
    yaw,
    size,
    mirrored: side === "right",
  };

  return local.map((ls) => {
    const r = rotY(ls.c, yaw);
    return {
      center: [bx + r[0], by + r[1], bz + r[2]] as V3,
      radius: ls.r,
      zone: "wearable" as const,
      part: "ground",
      color: ls.color,
      prop,
    };
  });
}

const SPIRIT_ORB_YAW_DEG = 45;

/** A floating spirit, built round its own middle (creature space: y down,
 * its face toward −z): its parts, how big it is (placeCompanion's `size`),
 * and how it moves beside the herzie (placeCompanion's `part`). */
type FloatingSpiritParts = {
  local: { c: V3; r: number; color: string }[];
  size: number;
  part: "spirit" | "pet";
};

/** A small round spirit with two eyes — the Greedy Spirit. Reuses the same
 * eyeZ() surface-protrusion math and pupil offset as the herzie builder
 * (buildHerzie), inlined here since it's built as a flat list of parts. */
function spiritOrb(): FloatingSpiritParts {
  const bodyColor = "#c9b8ff";
  const eyeColor = "#1a1a2e";
  const pupilColor = "#000000";

  // Fixed world-space size, same basis as the boombox, but clearly smaller —
  // reads as a small round "spirit", not a companion-sized creature. Just big
  // enough that its eyes resolve as distinct pixels.
  const orbR = BOOMBOX_REF_HEIGHT * 0.18;
  const eyeR = orbR * 0.28;
  const eyeX = orbR * 0.38;
  const eyeY = -orbR * 0.1;
  const ez = eyeZ(orbR, eyeX, eyeY, eyeR);
  const pupilR = eyeR * 0.32;
  const pupilZOff = -eyeR * 0.85;

  const local = [
    { c: [0, 0, 0] as V3, r: orbR, color: bodyColor },
    { c: [-eyeX, eyeY, ez] as V3, r: eyeR, color: eyeColor },
    { c: [eyeX, eyeY, ez] as V3, r: eyeR, color: eyeColor },
    { c: [-eyeX, eyeY, ez + pupilZOff] as V3, r: pupilR, color: pupilColor },
    { c: [eyeX, eyeY, ez + pupilZOff] as V3, r: pupilR, color: pupilColor },
  ];
  return { local, size: orbR, part: "spirit" };
}

/**
 * Places a companion (a pet, or a small ground prop), built around
 * its own origin, beside the herzie at height `y`.
 *
 * Horizontal placement reuses the same bottom-corner scheme as the boombox
 * (still respects left/right slot + camera-FOV margin math). The part decides
 * how it moves: all three keep it fixed while the herzie is manually
 * rotated; "spirit" (the Greedy Spirit, which also hops when dancing) and
 * "pet" get a slow breathing bob (see applyIdleOffsets), while "ground"
 * stays on the floor and bounces with the boombox on the beat.
 */
function placeCompanion(
  local: readonly { c: V3; r: number; color: string }[],
  y: number,
  size: number,
  cols: number,
  side: GroundSide,
  part: "spirit" | "pet" | "ground",
  /** Turn it slightly toward the herzie, so it reads as watching over it
   * rather than staring at the camera. Off for things that should face front. */
  faceHerzie = true,
): Sphere[] {
  const bz = -size * 1.6;
  const bx = groundCornerX(cols, side, size, size, -size, bz, 0.1);

  // Same sign convention as the boombox's yaw.
  const yawDeg = !faceHerzie
    ? 0
    : side === "left"
      ? -SPIRIT_ORB_YAW_DEG
      : SPIRIT_ORB_YAW_DEG;
  const yaw = (yawDeg * Math.PI) / 180;

  return local.map((ls) => {
    const r = rotY(ls.c, yaw);
    return {
      center: [bx + r[0], y + r[1], bz + r[2]] as V3,
      radius: ls.r,
      zone: "wearable" as const,
      part,
      color: ls.color,
    };
  });
}

/** How high above the floor (the herzie's feet) floating pets hover, in the
 * same fixed world units as the boombox — so a pet sits at the same height on
 * a stage-1 herzie as a stage-3 one, rather than tracking its midpoint. */
const PET_HOVER_HEIGHT = BOOMBOX_REF_HEIGHT * 1.2;

/** The floor: the lowest point of everything so far (the herzie's feet). */
function floorY(spheres: Sphere[]): number {
  let floor = -Infinity;
  for (const s of spheres) floor = Math.max(floor, s.center[1] + s.radius);
  return floor;
}

/** Where a floating pet's centre goes: PET_HOVER_HEIGHT above the feet.
 * World +y points down the screen. */
function petHoverY(spheres: Sphere[]): number {
  return floorY(spheres) - PET_HOVER_HEIGHT;
}

/** A sheet ghost (Herman): a round head over a body that flares out to a
 * wavy hem. */
function sheetGhost(): FloatingSpiritParts {
  const R = BOOMBOX_REF_HEIGHT * 0.2;
  const sheet = "#F2F2FA";
  const shade = "#D8D8E6";
  const headR = R * 0.75;
  const headY = -R * 0.45;
  const local: { c: V3; r: number; color: string }[] = [
    { c: [0, headY, 0], r: headR, color: sheet },
    { c: [0, R * 0.15, 0], r: R * 0.72, color: sheet },
    { c: [0, R * 0.55, 0], r: R * 0.74, color: sheet },
  ];
  // Wavy hem: lobes alternating up and down around the bottom edge.
  const lobes = 10;
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2;
    local.push({
      c: [
        Math.cos(a) * R * 0.62,
        R * 0.95 + (i % 2 === 0 ? R * 0.1 : -R * 0.02),
        Math.sin(a) * R * 0.62,
      ],
      r: R * 0.24,
      color: i % 2 === 0 ? sheet : shade,
    });
  }
  const eyeR = R * 0.16;
  const ex = R * 0.27;
  const ey = -R * 0.12; // relative to the head
  const ez = eyeZ(headR, ex, ey, eyeR);
  local.push({ c: [-ex, headY + ey, ez], r: eyeR, color: "#1A1A2E" });
  local.push({ c: [ex, headY + ey, ez], r: eyeR, color: "#1A1A2E" });
  const mouthY = R * 0.22;
  local.push({
    c: [0, headY + mouthY, eyeZ(headR, 0, mouthY, R * 0.1)],
    r: R * 0.1,
    color: "#1A1A2E",
  });
  return { local, size: R, part: "pet" };
}

/** The spirits that float beside their herzie, by item id. (The walking
 * ones, the cat and the robot dog, are the 3D herzie's own: see
 * gl/walker.ts.) */
const FLOATING_SPIRITS: Record<string, () => FloatingSpiritParts> = {
  "spirit-orb": spiritOrb,
  ghost: sheetGhost,
};

/** `itemId`'s parts, if it's a floating spirit. */
function floatingSpirit(itemId: string): FloatingSpiritParts | null {
  return Object.hasOwn(FLOATING_SPIRITS, itemId)
    ? FLOATING_SPIRITS[itemId]()
    : null;
}

/** A floating spirit on its own (see floatingSpiritSpheres): its spheres
 * round its own middle (creature space: y down, its face toward −z), and
 * how high its middle hovers over its herzie's feet (creature units). */
export type FloatingSpiritSpheres = { spheres: Sphere[]; hover: number };

/** `itemId` on its own, as it floats beside a herzie; null for an item
 * that isn't a floating spirit. */
export function floatingSpiritSpheres(
  itemId: string,
): FloatingSpiritSpheres | null {
  const spirit = floatingSpirit(itemId);
  if (!spirit) return null;
  return {
    spheres: spirit.local.map((ls) => ({
      center: ls.c,
      radius: ls.r,
      zone: "wearable" as const,
      part: spirit.part,
      color: ls.color,
    })),
    hover: PET_HOVER_HEIGHT,
  };
}

/** Flat cap (a sixpence): a puffy, domed tweed crown pulled down snug and
 * tipped forward, a short stiff peak poking out over the eyes, and a button
 * on top. Low on purpose, like the witch hat's squat crown: a grown
 * herzie's head sits near the top of the frame. Boboku wears it
 * (npc-looks.ts) and sells a spare: the Vagrant Cap. */
function buildSixpenceSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const tweed = "#6F5D4B";
  const peakTweed = "#5B4B3C";
  const result: Sphere[] = [];
  const push = (center: V3, radius: number, color: string, shape?: Shape) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      shape,
    });
  // Creature space is y down: up is −y; the face is toward −z.
  const tilt = 0.22;
  const crownHalf = hr * 0.1;
  const crownY = hy - hr * 0.8;
  // A thin, wide disc pulled down over the top of the head, puffed up by
  // its dome and tipped forward: the axis leans toward the face, so the
  // crown slopes down to the peak.
  push([hx, crownY, hz - hr * 0.08], hr * 0.95, tweed, {
    kind: "cylinder",
    axis: [0, -crownHalf, -crownHalf * tilt],
    dome: hr * 0.26,
  });
  // The peak: a thin disc tucked under the crown's front edge, so a
  // half-moon of it pokes out over the eyes, angled down a touch more.
  const peakHalf = hr * 0.025;
  push([hx, crownY + hr * 0.2, hz - hr * 0.82], hr * 0.5, peakTweed, {
    kind: "cylinder",
    axis: [0, -peakHalf, -peakHalf * 0.6],
  });
  // The button on top of the dome.
  push(
    [hx, crownY - crownHalf - hr * 0.29, hz - hr * 0.02],
    hr * 0.07,
    peakTweed,
  );
  return result;
}

/** A capsule between two points, as a Sphere (center + half-axis). */
function capsuleBetween(a: V3, b: V3, radius: number, color: string): Sphere {
  return {
    center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    radius,
    zone: "wearable",
    part: "head",
    color,
    shape: {
      kind: "capsule",
      axis: [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2, (b[2] - a[2]) / 2],
    },
  };
}

/** Where a cap's bill sits (creature space, y down): above the eyes, so
 * on a head whose eyes are high (stage 1) the whole cap rides up rather
 * than cutting them. Shades keep below it (buildShadesSpheres). */
function capBillY(
  spheres: Sphere[],
  head: { center: V3; radius: number },
): number {
  const eyes = spheres.filter((s) => s.part === "eye");
  const eyeTop = Math.min(...eyes.map((e) => e.center[1] - e.radius));
  return Math.min(
    head.center[1] - head.radius * 0.54,
    eyeTop - head.radius * 0.05,
  );
}

/** FF Hat, from Fabulous Fabian: a black baseball cap, a pink FF
 * on its front panel: a round crown, a wide short bill, and a button on top. */
function buildFabianCapSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const black = "#2A2A32";
  const pink = "#FF5FA8";
  const result: Sphere[] = [];
  const push = (center: V3, radius: number, color: string, shape?: Shape) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      shape,
    });
  // Creature space is y down: up is −y; the face is toward −z.
  // The cap sits with its bottom edge above the eyes: on a head whose eyes
  // are high (stage 1), the whole cap rides up rather than cutting them.
  const billY = capBillY(spheres, head);
  // The crown: a ball, its middle just below the bill, so what shows over
  // the bill is round all the way up, and not too tall. Below the bill the rest of the ball
  // is narrower than the head there, so it stays inside it.
  const crownR = hr * 0.86;
  const crownY = billY + hr * 0.08;
  push([hx, crownY, hz], crownR, black);
  // The bill: wide but short, so it reads from above without covering the
  // face — one thin disc, held level, its back half hidden in the crown
  // and its front edge one smooth curve.
  push([hx, billY, hz - hr * 0.72], hr * 0.78, "#1E1E24", {
    kind: "cylinder",
    axis: [0, -hr * 0.025, 0],
  });
  // The button on top.
  push([hx, crownY - crownR - hr * 0.01, hz], hr * 0.07, black);
  // The FF, in thin pink capsules just proud of the front of the crown,
  // following its curve.
  const r = hr * 0.035;
  const surfaceZ = (x: number, y: number) =>
    hz -
    Math.sqrt(Math.max(0, crownR ** 2 - x ** 2 - (y - crownY) ** 2)) -
    r * 0.4;
  const bottom = billY - hr * 0.07;
  const top = bottom - hr * 0.34;
  const mid = (top + bottom) / 2;
  const at = (x: number, y: number): V3 => [x, y, surfaceZ(x - hx, y)];
  // In short steps, so the stroke follows the curve.
  const stroke = (a: [number, number], b: [number, number]) => {
    const steps = 3;
    for (let k = 0; k < steps; k++) {
      const p = (t: number): V3 =>
        at(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
      result.push(capsuleBetween(p(k / steps), p((k + 1) / steps), r, pink));
    }
  };
  // Two Fs side by side, a small gap between them.
  for (const left of [hx - hr * 0.19, hx + hr * 0.04]) {
    stroke([left, top], [left, bottom]);
    stroke([left, top], [left + hr * 0.14, top]);
    stroke([left, mid], [left + hr * 0.1, mid]);
  }
  return result;
}

/** Fylling's Fedora: a felt crown, tapered and creased along the top, a dark
 * band and a wide brim. */
function buildFedoraSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const felt = "#8C7558";
  const result: Sphere[] = [];
  const push = (center: V3, radius: number, color: string, shape?: Shape) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      shape,
    });
  // Creature space is y down: up is −y; the face is toward −z.
  const brimY = hy - hr * 0.62;
  push([hx, brimY, hz], hr * 1.12, "#7A6650", {
    kind: "cylinder",
    axis: [0, -hr * 0.025, 0],
  });
  // How far the head reaches out from the hat's axis at height `y`: the
  // crown must be wider than that or the head pokes through above the brim.
  const heads = spheres.filter(
    (s) => s.part === "head" && s.zone !== "wearable",
  );
  const headWidthAt = (y: number) =>
    Math.max(
      0,
      ...heads.map((s) => {
        const dy = y - s.center[1];
        if (Math.abs(dy) >= s.radius) return 0;
        return (
          Math.sqrt(s.radius ** 2 - dy ** 2) +
          Math.hypot(s.center[0] - hx, s.center[2] - hz)
        );
      }),
    );
  // The crown narrows as it rises (a cone's −axis end is its base).
  const crownHalf = hr * 0.34;
  const crownTop = brimY - crownHalf * 2;
  const baseR = Math.max(hr * 0.66, headWidthAt(brimY) + hr * 0.04);
  const tipR = Math.max(baseR * 0.8, headWidthAt(crownTop) + hr * 0.04);
  push([hx, brimY - crownHalf, hz], baseR, felt, {
    kind: "cone",
    axis: [0, -crownHalf, 0],
    tipRadius: tipR,
  });
  push([hx, crownTop, hz], tipR, felt, {
    kind: "cylinder",
    axis: [0, -hr * 0.01, 0],
    dome: hr * 0.05,
  });
  // The crease down the middle of the top, front to back.
  result.push(
    capsuleBetween(
      [hx, crownTop - hr * 0.04, hz - tipR * 0.65],
      [hx, crownTop - hr * 0.04, hz + tipR * 0.65],
      hr * 0.05,
      "#6E5A44",
    ),
  );
  // The band round the base of the crown, standing clear of it (the crown's
  // radius where the band is, plus a little).
  const bandY = brimY - hr * 0.2;
  const crownAtBand = baseR + (tipR - baseR) * (0.2 / ((crownHalf * 2) / hr));
  push([hx, bandY, hz], crownAtBand + hr * 0.035, "#2B2420", {
    kind: "cylinder",
    axis: [0, -hr * 0.09, 0],
  });
  return result;
}

/** Hipster Moustache (the Streetsmart set): a waxed brown handlebar on the
 * upper lip, under the eyes: fullest either side of a clear parting, each
 * half running out a little down and thinning, then curling up at its tip
 * in a neat hook. Laid on the head's front, measured off its eyes as the
 * Sailor's walrus is. The 3D view draws it as one model (gl/props.ts:
 * waxed, so smooth along its lower edge); the ray caster gets capsules
 * along it. With the whole set on, a vape is clenched at one corner of the
 * mouth under it (buildStreetsmartVapeSpheres). */
function buildHipsterMoustacheSpheres(
  spheres: Sphere[],
  vape: boolean,
): Sphere[] {
  const head = largestPart(spheres, "head");
  const eyes = spheres.filter((s) => s.part === "eye");
  if (!head || eyes.length < 2) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const er = Math.max(...eyes.map((e) => e.radius));
  const eyeBottom = Math.max(...eyes.map((e) => e.center[1] + e.radius));
  const xs = eyes.map((e) => e.center[0]);
  const spread = (Math.max(...xs) - Math.min(...xs)) / 2;
  /** The point on the head's front over (x, y), moved `out` along its
   * normal (as the Sailor's walrus is laid on). */
  const onFace = (x: number, y: number, out: number): V3 => {
    const dx = x - hx;
    const dy = y - hy;
    const dz = -Math.sqrt(Math.max(0, hr * hr - dx * dx - dy * dy));
    const k = (hr + out) / hr;
    return [hx + dx * k, hy + dy * k, hz + dz * k];
  };
  // Each half: a bar out from the parting to under the eye, then a curl of
  // `curlR` round and up, ending pointing back in. Kept on the face.
  const curlR = er * 0.38;
  const bar = Math.min(spread * 0.95 + er * 0.1, hr * 0.62 - curlR);
  const CURL = Math.PI * 0.95;
  const curlLength = curlR * CURL;
  const whole = bar + curlLength;
  // On the upper lip: a little under the eyes, the bar sloping down as it
  // goes out.
  const y0 = eyeBottom + er * 0.7;
  const drop = er * 0.3;
  /** Along one half, `s` 0 (the parting) to 1 (the tip): where, as an
   * offset from the parting (x out to the side). */
  const halfAt = (s: number): [number, number] => {
    const d = s * whole;
    if (d <= bar) {
      const a = d / bar;
      return [a * bar, drop * a * a];
    }
    const th = ((d - bar) / curlLength) * CURL;
    return [bar + curlR * Math.sin(th), drop - curlR + curlR * Math.cos(th)];
  };
  // Fullest just out from the parting, thinning steadily to a fine tip.
  const thick = (s: number) =>
    er *
    (0.08 + 0.58 * (1 - s) ** 1.5) *
    (1 - 0.25 * Math.exp(-((s / 0.07) ** 2)));
  const HALF = 14;
  const along: { at: V3; r: number }[] = [];
  for (let i = -HALF; i <= HALF; i++) {
    const s = Math.abs(i) / HALF;
    const [x, dy] = halfAt(s);
    const r = thick(s);
    along.push({ at: onFace(hx + Math.sign(i) * x, y0 + dy, r * 0.55), r });
  }
  const BROWN = "#3A2416";
  const TIPS = "#4A3020";
  const middle = along[HALF].at;
  const prop: MoustacheProp = {
    kind: "moustache",
    center: middle,
    yaw: 0,
    spine: along.map((p) => sub(p.at, middle)),
    radii: along.map((p) => p.r),
    normals: along.map((p) => norm(sub(p.at, head.center))),
    colors: { hair: BROWN, tips: TIPS },
    waxed: true,
  };
  const result: Sphere[] = [];
  for (let i = 0; i < along.length - 1; i++) {
    const a = along[i];
    const b = along[i + 1];
    const tip = i < 3 || i >= along.length - 4;
    const s = capsuleBetween(a.at, b.at, (a.r + b.r) / 2, tip ? TIPS : BROWN);
    s.prop = prop;
    result.push(s);
  }
  if (vape) {
    // At the corner of the mouth on the herzie's right (the viewer's left),
    // tucked under the moustache part way out.
    const [cx, cdy] = halfAt(0.4);
    const corner = onFace(hx - cx, y0 + cdy + thick(0.4) * 0.8, -er * 0.05);
    result.push(...buildStreetsmartVapeSpheres(corner, er));
  }
  return result;
}

/** The Streetsmart set's vape: a slim matte-brown pen clenched at `corner`
 * (the corner of the mouth, under the moustache), poking out of the face,
 * a little down and out to the side, with a cream mouthpiece and a brushed
 * metal cap at its end, where the set's bubbles come from (Sphere.bubbles). */
function buildStreetsmartVapeSpheres(corner: V3, er: number): Sphere[] {
  const side = -1;
  const way: V3 = [side * er * 1.15, er * 0.6, -er * 1.7];
  const at = (k: number): V3 => [
    corner[0] + way[0] * k,
    corner[1] + way[1] * k,
    corner[2] + way[2] * k,
  ];
  const length = Math.hypot(...way);
  const capHalf = er * 0.1;
  const mouthpiece = capsuleBetween(at(0), at(0.2), er * 0.14, "#E8D9C2");
  const body = capsuleBetween(at(0.18), at(0.92), er * 0.2, "#3B2A22");
  const end = at(1);
  const cap: Sphere = {
    center: end,
    radius: er * 0.21,
    zone: "wearable",
    part: "head",
    color: "#D9C7A8",
    finish: "metal",
    shape: {
      kind: "cylinder",
      axis: [
        (way[0] / length) * capHalf,
        (way[1] / length) * capHalf,
        (way[2] / length) * capHalf,
      ],
    },
    bubbles: true,
  };
  return [mouthpiece, body, cap];
}

/** Plutus' Crown: a gold band sat on top of the head round a domed red
 * velvet cap, a ring of points with a pearl on each, and gems set round the
 * band, a big "diamond" at the front. A full ring like the guard's helm, so it
 * reads from every side as the herzie turns. */
function buildPlutusCrownSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const gold = "#E8B83A";
  const result: Sphere[] = [];
  const push = (center: V3, radius: number, color: string, shape?: Shape) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      shape,
    });
  // Creature space is y down: up is −y; the face is toward −z.
  const bandY = hy - hr * 0.82;
  const bandHalf = hr * 0.13;
  const bandR = hr * 0.72;
  push([hx, bandY, hz], bandR, gold, {
    kind: "cylinder",
    axis: [0, -bandHalf, 0],
  });
  // The velvet showing inside the ring, domed up past the band.
  push([hx, bandY - bandHalf, hz], bandR * 0.86, "#8E1F2F", {
    kind: "cylinder",
    axis: [0, -hr * 0.02, 0],
    dome: hr * 0.22,
  });
  // The points, tapering up from the band's top edge, each tipped with a
  // pearl; the one at the front stands tallest.
  const top = bandY - bandHalf;
  const points = 8;
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2;
    const x = hx + Math.sin(a) * bandR * 0.9;
    const z = hz - Math.cos(a) * bandR * 0.9;
    const half = hr * (i === 0 ? 0.2 : 0.15);
    push([x, top - half, z], hr * 0.13, gold, {
      kind: "cone",
      axis: [0, -half, 0],
      tipRadius: 0,
    });
    push([x, top - half * 2 - hr * 0.03, z], hr * 0.06, "#FFF3D6");
  }
  // The gems round the band: the "diamond" at the front, rubies and emeralds
  // round the sides and back.
  const gems = ["#DDF4FF", "#D0283C", "#2FA36B", "#D0283C"];
  for (let i = 0; i < gems.length * 2; i++) {
    const a = (i / (gems.length * 2)) * Math.PI * 2;
    push(
      [hx + Math.sin(a) * bandR * 0.98, bandY, hz - Math.cos(a) * bandR * 0.98],
      hr * (i === 0 ? 0.11 : 0.07),
      gems[i % gems.length],
    );
  }
  return result;
}

/** A guard's helm: a steel cap pulled down over the head, a rim round its
 * base, a nose guard down the front and a stiff red crest running front to
 * back over the top. Low, like the sixpence. No catalog item has it — the
 * Tower Guard wears it (npc-looks.ts). */
function buildGuardHelmSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const steel = "#B8C0CA";
  const rimSteel = "#8A94A0";
  const crest = "#C0392B";
  const result: Sphere[] = [];
  const push = (center: V3, radius: number, color: string, shape?: Shape) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      shape,
    });
  // Creature space is y down: up is −y; the face is toward −z.
  const capY = hy - hr * 0.62;
  const capHalf = hr * 0.16;
  // The cap: a squat cylinder domed on top, snug over the crown.
  push([hx, capY, hz], hr * 0.98, steel, {
    kind: "cylinder",
    axis: [0, -capHalf, 0],
    dome: hr * 0.34,
  });
  // The rim: a thin, slightly wider disc at the cap's base.
  const rimHalf = hr * 0.03;
  push([hx, capY + capHalf, hz], hr * 1.04, rimSteel, {
    kind: "cylinder",
    axis: [0, -rimHalf, 0],
  });
  // The nose guard: a short bar down the front, between the eyes.
  for (let i = 0; i < 3; i++) {
    push(
      [hx, capY + capHalf + hr * (0.08 + i * 0.1), hz - hr * 0.98],
      hr * 0.07,
      rimSteel,
    );
  }
  // The crest: a row of red tufts from front to back over the dome, tallest
  // in the middle.
  const top = capY - capHalf - hr * 0.3;
  for (let i = -3; i <= 3; i++) {
    const t = i / 3;
    push(
      [hx, top - hr * 0.16 * (1 - t * t), hz + t * hr * 0.62],
      hr * (0.15 - 0.03 * Math.abs(t)),
      crest,
    );
  }
  return result;
}

/** Pepper's hair, put up: white and sleek over the head, lower at the nape
 * than at the brow, a fringe swept across the forehead away from her
 * monocle, a braid over the crown from ear to ear (the little spikes a
 * herzie's head may have are plaited into it) and a knot low at the back.
 * No catalog item has it: it's hers (npc-looks.ts). */
function buildPepperHairSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const hair = "#F4F1EA";
  const shade = "#C6C0B6";
  const result: Sphere[] = [];
  const push = (center: V3, radius: number, color: string) =>
    result.push({ center, radius, zone: "wearable", part: "head", color });
  const DEG = Math.PI / 180;
  /** A point by the head: `az` degrees round from the face (toward +x),
   * `up` degrees above its middle, `out` head radii from its centre.
   * (Creature space is y down: up is −y; the face is toward −z.) */
  const at = (az: number, up: number, out: number): V3 => [
    hx + Math.sin(az * DEG) * Math.cos(up * DEG) * out * hr,
    hy - Math.sin(up * DEG) * out * hr,
    hz - Math.cos(az * DEG) * Math.cos(up * DEG) * out * hr,
  ];
  // The hair itself: one shell a little bigger than the head, set up and
  // back of it, so where the head comes through is her face: the hairline
  // is high over the brow, covers the ears and sits low on the nape.
  push([hx, hy - hr * 0.1, hz + hr * 0.14], hr * 1.035, hair);
  // The fringe, from her parting down across the forehead to the temple on
  // the side without the monocle, clear of the eye under it.
  for (const [az, up, r] of [
    [12, 51, 0.19],
    [-7, 46, 0.21],
    [-26, 40, 0.2],
    [-45, 33, 0.18],
    [-63, 24, 0.15],
  ]) {
    push(at(az, up, 0.93), hr * r, shade);
  }
  // The braid: a plait over the top of the head from ear to ear, as far
  // out as the head's spikes stand (they're in it), its strands a shade
  // apart and weaving a little fore and aft.
  const spikes = spheres.filter(
    (s) =>
      s.part === "spike" &&
      s.zone !== "wearable" &&
      s.center[1] < hy + hr * 0.3,
  );
  const reach = Math.max(
    hr * 1.14,
    ...spikes.map((s) => Math.hypot(s.center[0] - hx, s.center[1] - hy)),
  );
  const thick = Math.max(hr * 0.2, ...spikes.map((s) => s.radius + hr * 0.05));
  const STRANDS = 23;
  for (let i = 0; i < STRANDS; i++) {
    const a = (-84 + (168 * i) / (STRANDS - 1)) * DEG;
    push(
      [
        hx + Math.sin(a) * reach,
        hy - Math.cos(a) * reach,
        hz + (i % 2 ? 1 : -1) * hr * 0.04,
      ],
      thick,
      i % 2 ? shade : hair,
    );
  }
  // The knot at the back, low, with a turn of hair round its foot.
  push(at(180, -6, 1.2), hr * 0.3, hair);
  push(at(180, -6, 1.02), hr * 0.24, shade);
  return result;
}

/** How far the creature's own head reaches out from a vertical axis through
 * (x, z) at height `y`: what a hat's crown must clear there, or the head
 * pokes through it. */
function headReachAt(spheres: Sphere[], x: number, z: number, y: number) {
  let reach = 0;
  for (const s of spheres) {
    if (s.part !== "head" || s.zone === "wearable") continue;
    const dy = y - s.center[1];
    if (Math.abs(dy) >= s.radius) continue;
    const off = Math.hypot(s.center[0] - x, s.center[2] - z);
    reach = Math.max(reach, off + Math.sqrt(s.radius ** 2 - dy * dy));
  }
  return reach;
}

/** The Fisherman Beanie (the Streetsmart set; the skipper wears one too):
 * a red knitted watch cap worn high, docker style, its ribbed cuff turned
 * up above the eyes and its crown rounded snug over the top of the head.
 * The 3D view knits it (gl/props.ts: ribs down the cuff and crown, a fold
 * at the cuff's top); the ray caster gets a band and a domed crown. */
function buildFishermanBeanieSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  // Creature space is y down: up is −y. The cuff's lower edge sits where a
  // cap's bill would, above the eyes, and hugs the head there.
  const bottom = capBillY(spheres, head);
  const cuff = hr * 0.3;
  const radius = Math.max(
    hr * 0.7,
    headReachAt(spheres, hx, hz, bottom) + hr * 0.04,
  );
  const top = bottom - cuff;
  // The crown rises clear over the top of the head.
  const crown = Math.max(hr * 0.28, top - (hy - hr * 1.2));
  const prop: BeanieProp = {
    kind: "beanie",
    center: [hx, bottom, hz],
    yaw: 0,
    radius,
    cuff,
    crown,
    colors: { crown: "#C9302A", cuff: "#B42924" },
  };
  const crownLow = crown * 0.3;
  return [
    {
      center: [hx, bottom - cuff / 2, hz],
      radius: radius * 1.03,
      zone: "wearable",
      part: "head",
      color: prop.colors.cuff,
      shape: { kind: "cylinder", axis: [0, -cuff / 2, 0] },
      prop,
    },
    {
      center: [hx, top - crownLow / 2, hz],
      radius: radius * 0.97,
      zone: "wearable",
      part: "head",
      color: prop.colors.crown,
      shape: {
        kind: "cylinder",
        axis: [0, -crownLow / 2, 0],
        dome: crown - crownLow,
      },
      prop,
    },
  ];
}

/** Troubadour's Plume: a purple velvet beret, tipped down over one side,
 * on a gold band, with a long cream feather sweeping up and back from a
 * gold clasp on the other. The 3D view draws the feather as a model of its
 * own (gl/props.ts: a quill and a flat, curved vane); the ray caster gets
 * tapering cones along its spine. */
function buildPlumedBeretSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const velvet = "#7B3FB8";
  const gold = "#F2CF5B";
  const result: Sphere[] = [];
  const push = (
    center: V3,
    radius: number,
    color: string,
    extra: Partial<Sphere> = {},
  ) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      ...extra,
    });
  // Creature space is y down: up is −y; the face is toward −z. The beret
  // dips toward +x; the feather rises on −x.
  const bandY = hy - hr * 0.7;
  const bandHalf = hr * 0.06;
  const bandR = Math.max(
    hr * 0.78,
    headReachAt(spheres, hx, hz, bandY) + hr * 0.03,
  );
  push([hx, bandY, hz], bandR, gold, {
    shape: { kind: "cylinder", axis: [0, -bandHalf, 0] },
  });
  // The beret: a wide, soft disc puffed up on top, leaning so its +x edge
  // hangs lower, and pushed a little that way so it overhangs.
  const capHalf = hr * 0.05;
  const capAt: V3 = [
    hx + hr * 0.14,
    bandY - bandHalf - hr * 0.08,
    hz + hr * 0.04,
  ];
  const capAxis: V3 = [capHalf * 0.35, -capHalf, 0];
  push(capAt, hr * 1.02, velvet, {
    shape: { kind: "cylinder", axis: capAxis, dome: hr * 0.32 },
  });
  // Its body, the velvet between the band and the disc: without it the
  // head shows under the side the beret tips up. A cylinder leaning as the
  // disc does, up from the band's middle to the disc's: its foot's raised
  // edge sits at the band's middle (so it starts inside the band, and its
  // lowered one inside the head), its top inside the disc. Narrow enough
  // that, leaning, it stays inside the band, which shows as a ledge.
  const lean = norm(capAxis);
  const bodyR = bandR * 0.9;
  const foot = (-bodyR * lean[0]) / -lean[1];
  const top = dot(sub(capAt, [hx, bandY, hz]), lean);
  push(add([hx, bandY, hz], scale(lean, (foot + top) / 2)), bodyR, velvet, {
    shape: { kind: "cylinder", axis: scale(lean, (top - foot) / 2) },
  });
  // The little stalk on top.
  push(
    [hx + hr * 0.08, bandY - bandHalf - hr * 0.44, hz + hr * 0.04],
    hr * 0.06,
    velvet,
  );
  // The clasp, a purple stone in gold, on the beret's raised edge, where
  // the feather starts. The feather stays low, like the witch hat: a grown
  // herzie's head sits near the top of the frame, and a tall plume would
  // be cut off.
  const root: V3 = [hx - hr * 0.88, bandY - hr * 0.42, hz + hr * 0.05];
  push(root, hr * 0.1, gold, { finish: "metal" });
  push([root[0] - hr * 0.06, root[1], root[2] - hr * 0.05], hr * 0.05, velvet);
  // The feather: up and out past the beret's edge, then curling back,
  // drooping at its tip.
  const count = 12;
  const spine: V3[] = [];
  for (let k = 0; k <= count; k++) {
    const t = k / count;
    spine.push([
      root[0] - hr * 0.42 * Math.sin(t * Math.PI * 0.5),
      root[1] - hr * 0.6 * Math.sin(t * Math.PI * 0.8),
      root[2] + hr * 0.45 * t * t,
    ]);
  }
  const prop: FeatherProp = {
    kind: "feather",
    center: root,
    yaw: 0,
    spine: spine.map((p) => sub(p, root)),
    width: hr * 0.24,
    // Its broad face turned to the front and a little out.
    facing: [-0.4, 0, -1],
    colors: { vane: "#FFF6DC", tip: gold, quill: "#E2CF9E" },
  };
  // What the ray caster draws: a tapering cone a segment, its width the
  // vane's.
  const widthAt = (t: number) => hr * (0.03 + 0.09 * featherVane(t));
  for (let k = 0; k < count; k++) {
    const half = scale(sub(spine[k + 1], spine[k]), 0.5);
    push(
      add(spine[k], half),
      widthAt(k / count),
      k >= count - 2 ? gold : "#FFF6DC",
      {
        shape: {
          kind: "cone",
          axis: half,
          tipRadius: widthAt((k + 1) / count),
        },
        prop,
      },
    );
  }
  return result;
}

const HALO_LIGHT = "#FFE9A6";
const HALO_RIM = "#F0B445";
const HALO_LID = "#DB9C2E";

/** Eivind's Halo: a ring of pale gold light over the head, level (it's
 * well over the middle of the frame, so it shows as a ring from below). It
 * isn't worn: it hovers there. Here, a plain ring where it rests; in 3D
 * it's a model of its own, alive, that keeps up with the head as best it
 * can and now and then puts out eyes and wings and tries to leave
 * (gl/halo.ts). */
function buildHaloSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const radius = hr * 0.6;
  const tube = hr * 0.055;
  const wing = hr * 0.42;
  // What it flies over: the head, its ears, a spiky herzie's crest.
  const crown = spheres.filter(
    (s) =>
      s.zone !== "wearable" &&
      (s.part === "head" || s.part === "ear" || s.part === "spike"),
  );
  // Creature space is y down: up is −y; the face is toward −z.
  let top = hy - hr;
  for (const s of crown) top = Math.min(top, s.center[1] - s.radius);
  const center: V3 = [hx, top - hr * 0.3, hz];
  // Where it would land, let down: the first height at which what's under
  // it is as wide as the ring's inside.
  const reachAt = (y: number) => {
    let reach = 0;
    for (const s of crown) {
      const dy = y - s.center[1];
      if (Math.abs(dy) >= s.radius) continue;
      const off = Math.hypot(s.center[0] - hx, s.center[2] - hz);
      reach = Math.max(reach, off + Math.sqrt(s.radius ** 2 - dy * dy));
    }
    return reach;
  };
  let land = top;
  while (land < hy && reachAt(land) < radius - tube) land += hr * 0.02;
  const prop: HaloProp = {
    kind: "halo",
    center,
    size: hr,
    radius,
    tube,
    drop: land - center[1],
    wing,
    colors: { light: HALO_LIGHT, rim: HALO_RIM, lid: HALO_LID },
  };
  const result: Sphere[] = [];
  // The ring: a chain of short capsules round a circle.
  const ringAt = (a: number): V3 => [
    center[0] + Math.cos(a) * radius,
    center[1],
    center[2] + Math.sin(a) * radius,
  ];
  const links = 16;
  for (let k = 0; k < links; k++) {
    result.push(
      capsuleBetween(
        ringAt((k / links) * Math.PI * 2),
        ringAt(((k + 1) / links) * Math.PI * 2),
        tube,
        HALO_LIGHT,
      ),
    );
  }
  for (const s of result) s.prop = prop;
  return result;
}

/** Groove Cap: a black cap worn backwards, its bill the red of the Groove
 * Cape's lining, and a little seven-inch single on the front of the crown
 * where the bill used to be: red label, silver spindle hole. */
function buildGrooveCapSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, , hz] = head.center;
  const hr = head.radius;
  const black = "#2A2A33";
  const result: Sphere[] = [];
  const push = (center: V3, radius: number, color: string, shape?: Shape) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      shape,
    });
  // Creature space is y down: up is −y; the face is toward −z. Shaped like
  // the FF Hat (buildFabianCapSpheres): a ball for the crown riding above
  // the eyes, a thin disc for the bill — here at the back.
  const billY = capBillY(spheres, head);
  const crownR = hr * 0.86;
  const crownY = billY + hr * 0.08;
  push([hx, crownY, hz], crownR, black);
  push([hx, billY + hr * 0.04, hz + hr * 0.72], hr * 0.74, "#D8373F", {
    kind: "cylinder",
    // Tipped down a touch toward the back of the neck.
    axis: [0, -hr * 0.025, -hr * 0.004],
  });
  push([hx, crownY - crownR - hr * 0.01, hz], hr * 0.07, "#D8D8E8");
  // The record, on the crown's front where it curves up, facing out along
  // the crown's surface.
  const up = 0.5;
  const n: V3 = [0, -Math.sin(up), -Math.cos(up)];
  const at = (out: number): V3 => [
    hx + n[0] * out,
    crownY + n[1] * out,
    hz + n[2] * out,
  ];
  const disc = (out: number, radius: number, color: string, half: number) =>
    push(at(out), radius, color, {
      kind: "cylinder",
      axis: [n[0] * half, n[1] * half, n[2] * half],
    });
  disc(crownR - hr * 0.02, hr * 0.3, "#16161C", hr * 0.03);
  disc(crownR + hr * 0.01, hr * 0.12, "#D8373F", hr * 0.01);
  disc(crownR + hr * 0.025, hr * 0.035, "#D8D8E8", hr * 0.008);
  return result;
}

/** Drumhide Helm: a snare drum worn as a helmet. An oxblood shell pulled
 * down over the head, a pale drumhead on top, brass hoops round both edges
 * and brass tension lugs between them, all the way round. */
function buildDrumhideHelmSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const brass = "#D6AE48";
  const result: Sphere[] = [];
  const push = (
    center: V3,
    radius: number,
    color: string,
    extra: Partial<Sphere> = {},
  ) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      ...extra,
    });
  // Creature space is y down: up is −y. Its lower hoop sits where it
  // always did, above the eyes; the drumhead stands a little above the
  // top of the head (hy − hr), so no head shows through it.
  const bottomY = hy - hr * 0.44;
  const topY = hy - hr * 1.1;
  const shellY = (bottomY + topY) / 2;
  const shellHalf = (bottomY - topY) / 2;
  const shellR = Math.max(
    hr * 0.96,
    headReachAt(spheres, hx, hz, shellY + shellHalf) + hr * 0.04,
  );
  push([hx, shellY, hz], shellR, "#7A2E24", {
    shape: { kind: "cylinder", axis: [0, -shellHalf, 0] },
  });
  // The drumhead, a little proud of the top and very slightly domed.
  push([hx, shellY - shellHalf, hz], shellR * 0.97, "#E9DCC0", {
    shape: { kind: "cylinder", axis: [0, -hr * 0.015, 0], dome: hr * 0.04 },
  });
  // The hoops.
  for (const y of [shellY - shellHalf, shellY + shellHalf]) {
    push([hx, y, hz], shellR + hr * 0.04, brass, {
      shape: { kind: "cylinder", axis: [0, -hr * 0.035, 0] },
      finish: "metal",
    });
  }
  // The lugs: short brass bars standing between the hoops.
  const lugs = 8;
  for (let i = 0; i < lugs; i++) {
    const a = ((i + 0.5) / lugs) * Math.PI * 2;
    const x = hx + Math.sin(a) * (shellR + hr * 0.03);
    const z = hz - Math.cos(a) * (shellR + hr * 0.03);
    const lug = capsuleBetween(
      [x, shellY - shellHalf * 0.5, z],
      [x, shellY + shellHalf * 0.5, z],
      hr * 0.05,
      brass,
    );
    result.push({ ...lug, finish: "metal" });
  }
  return result;
}

/** Pointed witch hat: a flat brim, an orange band, and a cone whose top
 * bends over in a few tapering segments to a point. The bent tip carries
 * dangle weights, so it swings round the hat's axis when the herzie is spun
 * (see applyDangle). */
function buildWitchHatSpheres(spheres: Sphere[]): Sphere[] {
  const head = getHeadBounds(spheres);
  if (!head) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const felt = "#6B4A94";
  const result: Sphere[] = [];
  const push = (
    center: V3,
    radius: number,
    color: string,
    shape?: Shape,
    dangle?: Dangle,
  ) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      shape,
      dangle,
    });
  // Creature space is y down: up is −y.
  const brimY = hy - hr * 0.62;
  const brimHalf = hr * 0.04;
  const crownBase = brimY - brimHalf;
  // Squat on purpose: a grown herzie's head sits close to the top of the
  // frame, and a classic tall hat would be cut off.
  const crownHalf = hr * 0.28;
  const crownTop = hr * 0.32;

  // The crown is solid now, not a pile of balls, so the head mustn't poke
  // out through its sides (seen from above): wide enough at its base that,
  // tapering, it still clears the head all the way up.
  const heads = spheres.filter(
    (s) => s.part === "head" && s.zone !== "wearable",
  );
  const headWidth = (y: number) => {
    let w = 0;
    for (const s of heads) {
      const dy = y - s.center[1];
      if (Math.abs(dy) >= s.radius) continue;
      const off = Math.hypot(s.center[0] - hx, s.center[2] - hz);
      w = Math.max(w, off + Math.sqrt(s.radius ** 2 - dy * dy));
    }
    return w;
  };
  let crownR = hr * 0.56;
  for (let i = 0; i < 8; i++) {
    const t = i / 8; // up the crown, 0 at its base
    const clear = headWidth(crownBase - t * 2 * crownHalf) + hr * 0.04;
    crownR = Math.max(crownR, (clear - crownTop * t) / (1 - t));
  }

  // Brim: a wide disc resting on the head, the band just above it.
  push([hx, brimY, hz], Math.max(hr, crownR + hr * 0.4), felt, {
    kind: "cylinder",
    axis: [0, brimHalf, 0],
  });
  const bandHalf = hr * 0.09;
  push([hx, crownBase - bandHalf, hz], crownR + hr * 0.04, "#F27B13", {
    kind: "cylinder",
    axis: [0, bandHalf, 0],
  });
  push([hx, crownBase - crownHalf, hz], crownR, felt, {
    kind: "cone",
    axis: [0, -crownHalf, 0],
    tipRadius: crownTop,
  });

  // Tip: segments bending further over to one side each, down to a point.
  // A ball at each bend fills the wedge the turn opens between them.
  const segments = [
    { tilt: 30, length: 0.22, radius: 0.22 },
    { tilt: 62, length: 0.2, radius: 0.13 },
    { tilt: 100, length: 0.2, radius: 0 },
  ];
  let at: V3 = [hx, crownBase - 2 * crownHalf, hz];
  let r = crownTop;
  const along = segments.reduce((sum, seg) => sum + seg.length, 0);
  let done = 0;
  const swing = (d: number): Dangle | undefined =>
    d > 0 ? { weight: d / along, hang: 0, pivot: [hx, hz] } : undefined;
  for (const seg of segments) {
    push(at, r, felt, undefined, swing(done));
    const a = (seg.tilt * Math.PI) / 180;
    const half: V3 = [
      (Math.sin(a) * seg.length * hr) / 2,
      (-Math.cos(a) * seg.length * hr) / 2,
      0,
    ];
    const center: V3 = [at[0] + half[0], at[1] + half[1], at[2]];
    push(
      center,
      r,
      felt,
      { kind: "cone", axis: half, tipRadius: seg.radius * hr },
      swing(done + seg.length / 2),
    );
    at = [center[0] + half[0], center[1] + half[1], at[2]];
    r = seg.radius * hr;
    done += seg.length;
  }
  return result;
}

/** Two small fangs on the front of the head, just below the eyes. */
function buildFangSpheres(spheres: Sphere[]): Sphere[] {
  const head = largestPart(spheres, "head");
  const eyes = spheres.filter((s) => s.part === "eye");
  if (!head || eyes.length < 2) return [];
  const [hx, hy, hz] = head.center;
  const er = Math.min(...eyes.map((e) => e.radius));
  const eyeBottom = Math.max(...eyes.map((e) => e.center[1] + e.radius));
  const spread = Math.abs(eyes[0].center[0] - eyes[1].center[0]) * 0.22;
  const result: Sphere[] = [];
  for (const side of [-1, 1]) {
    const fx = side * spread;
    // A larger root with a smaller tip below it, so each reads as a point.
    for (const [dy, r] of [
      [er * 0.9, er * 0.32],
      [er * 1.3, er * 0.2],
    ] as const) {
      const y = eyeBottom + dy - hy;
      result.push({
        center: [hx + fx, hy + y, hz + eyeZ(head.radius, fx, y, r)],
        radius: r,
        zone: "wearable",
        part: "head",
        color: "#FFFFFF",
      });
    }
  }
  return result;
}

/** FF Shades, from Fabulous Fabian: a dark round lens over each eye in a
 * black rim, a bridge between them, arms back to the sides of the head, and
 * a pink dot at each hinge. Each lens faces out along the head's surface at
 * its eye, so it sits flat on the curve. */
function buildShadesSpheres(spheres: Sphere[]): Sphere[] {
  const head = largestPart(spheres, "head");
  const eyes = spheres
    .filter((s) => s.part === "eye")
    .sort((a, b) => a.center[0] - b.center[0]);
  if (!head || eyes.length < 2) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const er = Math.max(...eyes.map((e) => e.radius));
  const black = "#2A2A32";
  const lensColor = "#0E0D12";
  const pink = "#FF5FA8";
  const result: Sphere[] = [];
  const push = (center: V3, radius: number, color: string, shape?: Shape) =>
    result.push({
      center,
      radius,
      zone: "wearable",
      part: "head",
      color,
      shape,
    });
  // The outermost eye on each side.
  const pair = [eyes[0], eyes[eyes.length - 1]];
  // Everything stays under where a cap's bill would be (its underside and a
  // little air), so they can be worn together: the lenses shrink to fit,
  // down to a floor, and sit lower than that only if they must.
  // Measured off the same head the cap is (getHeadBounds).
  const ceiling = capBillY(spheres, getHeadBounds(spheres) ?? head) + hr * 0.06;
  const rims: { inner: V3; outer: V3 }[] = [];
  for (const [i, eye] of pair.entries()) {
    const side = i === 0 ? -1 : 1;
    // Out from the head through the eye, but nearly level: tipped up with
    // the head's curve, a high lens would ride up into the bill.
    const out = sub(eye.center, head.center);
    out[1] *= 0.25;
    const n = Math.hypot(...out) || 1;
    const normal: V3 = [out[0] / n, out[1] / n, out[2] / n];
    const rimR = Math.max(
      er * 1.05,
      Math.min(er * 1.5, eye.center[1] + er * 0.1 - ceiling),
    );
    const lensR = rimR / 1.12;
    const cy = Math.max(eye.center[1] + er * 0.1, ceiling + rimR);
    const along = (d: number): V3 => [
      eye.center[0] + normal[0] * d,
      cy + normal[1] * d,
      eye.center[2] + normal[2] * d,
    ];
    // The rim: a ring round the lens (open in the middle, so the eye shows
    // through the glass), in short capsules round its edge.
    const up: V3 = [0, -1, 0];
    const cross = (a: V3, b: V3): V3 => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
    const unit = (a: V3): V3 => {
      const l = Math.hypot(...a) || 1;
      return [a[0] / l, a[1] / l, a[2] / l];
    };
    const across = unit(cross(normal, up));
    const upward = unit(cross(across, normal));
    const ringAt = along(er * 1.28);
    const ringR = lensR * 1.04;
    const point = (a: number): V3 => [
      ringAt[0] + (across[0] * Math.cos(a) + upward[0] * Math.sin(a)) * ringR,
      ringAt[1] + (across[1] * Math.cos(a) + upward[1] * Math.sin(a)) * ringR,
      ringAt[2] + (across[2] * Math.cos(a) + upward[2] * Math.sin(a)) * ringR,
    ];
    const SEGMENTS = 14;
    for (let k = 0; k < SEGMENTS; k++) {
      const a0 = (k / SEGMENTS) * Math.PI * 2;
      const a1 = ((k + 1) / SEGMENTS) * Math.PI * 2;
      result.push(capsuleBetween(point(a0), point(a1), er * 0.13, black));
    }
    result.push({
      center: along(er * 1.3),
      radius: lensR,
      zone: "wearable",
      part: "head",
      color: lensColor,
      // Tinted glass: the eye shows through, a little.
      finish: "lens",
      shape: {
        kind: "cylinder",
        axis: [
          normal[0] * er * 0.06,
          normal[1] * er * 0.06,
          normal[2] * er * 0.06,
        ],
      },
    });
    const c = along(er * 1.2);
    rims.push({
      inner: [c[0] - side * lensR, c[1], c[2]],
      outer: [c[0] + side * lensR * 1.05, c[1], c[2]],
    });
  }
  const r = er * 0.14;
  // The temples: thick, flat-sided bars, as on a chunky pair of shades.
  const temple = er * 0.24;
  // The bridge, bowing up a little between the lenses.
  const [left, right] = rims;
  const top: V3 = [
    (left.inner[0] + right.inner[0]) / 2,
    Math.min(left.inner[1], right.inner[1]) - er * 0.15,
    Math.min(left.inner[2], right.inner[2]),
  ];
  result.push(capsuleBetween(left.inner, top, r, black));
  result.push(capsuleBetween(top, right.inner, r, black));
  // The arms: from each hinge back to the side of the head, at eye height.
  for (const [i, rim] of rims.entries()) {
    const side = i === 0 ? -1 : 1;
    const y = rim.outer[1];
    const dy = y - hy;
    const reach = Math.sqrt(Math.max(0, hr * hr - dy * dy));
    const back: V3 = [hx + side * reach * 1.02, y, hz + reach * 0.15];
    result.push(capsuleBetween(rim.outer, back, temple, black));
    push(rim.outer, temple * 1.25, pink);
  }
  return result;
}

/** Fylling's Monocle: a single round gold-rimmed lens over the right eye (the
 * outermost on the viewer's right), with a thin gold chain hanging from its
 * lower edge down the side of the face. Sits flat on the head's curve, like
 * the shades' lenses. */
function buildMonocleSpheres(spheres: Sphere[]): Sphere[] {
  const head = largestPart(spheres, "head");
  const eyes = spheres
    .filter((s) => s.part === "eye")
    .sort((a, b) => a.center[0] - b.center[0]);
  if (!head || eyes.length < 1) return [];
  const eye = eyes[eyes.length - 1];
  const er = Math.max(...eyes.map((e) => e.radius));
  const gold = "#C9A24A";
  const goldLight = "#E8CB7A";
  const out = sub(eye.center, head.center);
  out[1] *= 0.25;
  const n = Math.hypot(...out) || 1;
  const normal: V3 = [out[0] / n, out[1] / n, out[2] / n];
  const up: V3 = [0, -1, 0];
  const cross = (a: V3, b: V3): V3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const unit = (a: V3): V3 => {
    const l = Math.hypot(...a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  const across = unit(cross(normal, up));
  const upward = unit(cross(across, normal));
  const rimR = er * 1.45;
  const centre: V3 = [
    eye.center[0] + normal[0] * er * 1.3,
    eye.center[1] + er * 0.05 + normal[1] * er * 1.3,
    eye.center[2] + normal[2] * er * 1.3,
  ];
  const point = (a: number, radius: number): V3 => [
    centre[0] + (across[0] * Math.cos(a) + upward[0] * Math.sin(a)) * radius,
    centre[1] + (across[1] * Math.cos(a) + upward[1] * Math.sin(a)) * radius,
    centre[2] + (across[2] * Math.cos(a) + upward[2] * Math.sin(a)) * radius,
  ];
  const result: Sphere[] = [];
  const SEGMENTS = 16;
  for (let k = 0; k < SEGMENTS; k++) {
    const a0 = (k / SEGMENTS) * Math.PI * 2;
    const a1 = ((k + 1) / SEGMENTS) * Math.PI * 2;
    result.push(
      capsuleBetween(point(a0, rimR), point(a1, rimR), er * 0.14, gold),
    );
  }
  // The glass: clear, so the eye shows through.
  result.push({
    center: centre,
    radius: rimR * 0.92,
    zone: "wearable",
    part: "head",
    color: "#8FB7C4",
    finish: "clear-lens",
    shape: {
      kind: "cylinder",
      axis: [
        normal[0] * er * 0.05,
        normal[1] * er * 0.05,
        normal[2] * er * 0.05,
      ],
    },
  });
  // The chain: beads from the rim's lowest point, down and out along the
  // head's side (where the head curves away, so it hangs against the face).
  const start = point(-Math.PI / 2 + Math.PI, rimR);
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  for (let k = 1; k <= 7; k++) {
    const y = start[1] + k * er * 0.55;
    const dy = y - hy;
    const reach = Math.sqrt(Math.max(0, hr * hr - dy * dy));
    // Slide toward the side of the face as it drops, staying on the surface.
    const sx = start[0] + (hx + reach * 0.95 - start[0]) * (k / 7) * 0.8;
    const dx = sx - hx;
    const zSurface = Math.sqrt(Math.max(0, hr * hr - dx * dx - dy * dy));
    result.push({
      center: [sx, y, hz - zSurface - er * 0.05],
      radius: er * 0.12,
      zone: "wearable",
      part: "head",
      color: k % 2 === 0 ? goldLight : gold,
    });
  }
  return result;
}

/** The Sailor's Starter Pack: a thick white walrus moustache over where
 * the mouth would be, fullest either side of its parting and drooping at
 * the tips, with a shaggy fringe; and a briar pipe clenched at one corner,
 * its black stem running out and down to a gold band and a bowl that rises
 * in front of the chin, an ember glowing in it (where its smoke comes from:
 * Sphere.smoke). Laid on the head's front, measured off its eyes as the
 * fangs are, so it fits any head. The 3D view draws the moustache as one
 * model (gl/props.ts: a tapering tube, combed into strands, its lower edge
 * in tufts); the ray caster gets capsules along it and tufts under it. */
function buildSailorsPackSpheres(spheres: Sphere[]): Sphere[] {
  const head = largestPart(spheres, "head");
  const eyes = spheres.filter((s) => s.part === "eye");
  if (!head || eyes.length < 2) return [];
  const [hx, hy, hz] = head.center;
  const hr = head.radius;
  const er = Math.max(...eyes.map((e) => e.radius));
  const eyeBottom = Math.max(...eyes.map((e) => e.center[1] + e.radius));
  const xs = eyes.map((e) => e.center[0]);
  const spread = (Math.max(...xs) - Math.min(...xs)) / 2;
  const result: Sphere[] = [];
  const push = (sphere: Omit<Sphere, "zone" | "part">) =>
    result.push({ ...sphere, zone: "wearable", part: "head" });
  /** The point on the head's front over (x, y), moved `out` along its
   * surface's normal: so what's laid on the face hugs its curve, out to
   * the cheeks, rather than standing off them. */
  const onFace = (x: number, y: number, out: number): V3 => {
    const dx = x - hx;
    const dy = y - hy;
    const dz = -Math.sqrt(Math.max(0, hr * hr - dx * dx - dy * dy));
    const k = (hr + out) / hr;
    return [hx + dx * k, hy + dy * k, hz + dz * k];
  };

  // The moustache: a tube across the face, `a` 0 at the parting to 1 at
  // either tip. Fullest a little out from the middle, thinning to the tips,
  // which droop well down (a walrus, not a handlebar).
  const halfWidth = Math.min(hr * 0.7, spread + er * 1.7);
  const top = eyeBottom + er * 0.5;
  const thick = (a: number) =>
    er * (0.5 + 0.18 * Math.sin(Math.PI * Math.min(a / 0.9, 1)) - 0.3 * a ** 4);
  const droop = (a: number) => top + er * (1.1 * a ** 2.4 - 0.1 * (1 - a));
  const SEGMENTS = 12;
  const along: { at: V3; r: number }[] = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    const u = (i / SEGMENTS) * 2 - 1;
    const a = Math.abs(u);
    const r = thick(a);
    along.push({ at: onFace(hx + u * halfWidth, droop(a), r * 0.05), r });
  }
  const WHITE = "#F4F1EA";
  const GREY = "#DAD5CC";
  const parting = along[SEGMENTS / 2].at;
  const prop: MoustacheProp = {
    kind: "moustache",
    center: parting,
    yaw: 0,
    spine: along.map((p) => sub(p.at, parting)),
    radii: along.map((p) => p.r),
    normals: along.map((p) => norm(sub(p.at, head.center))),
    colors: { hair: WHITE, tips: GREY },
  };
  const first = result.length;
  for (let i = 0; i < SEGMENTS; i++) {
    const a = along[i];
    const b = along[i + 1];
    // The tips a shade greyer, as an old salt's are.
    const tip = i === 0 || i === SEGMENTS - 1;
    result.push(
      capsuleBetween(a.at, b.at, (a.r + b.r) / 2, tip ? GREY : WHITE),
    );
  }
  // The fringe: tufts along its lower edge, so it reads as hair.
  for (const u of [-0.82, -0.6, -0.38, -0.16, 0.16, 0.38, 0.6, 0.82]) {
    const a = Math.abs(u);
    const r = thick(a);
    push({
      center: onFace(hx + u * halfWidth, droop(a) + r * 0.72, r * 0.1),
      radius: r * 0.48,
      color: "#E8E3D9",
    });
  }
  for (let k = first; k < result.length; k++) result[k].prop = prop;

  // The pipe, at the corner of the mouth on the herzie's right (the
  // viewer's left), tucked under the moustache.
  const side = -1;
  const cornerA = 0.55;
  const corner = onFace(
    hx + side * cornerA * halfWidth,
    droop(cornerA) + thick(cornerA) * 0.55,
    -er * 0.1,
  );
  // Its stem: out from the face (−z), a little out to the side and down.
  const stemEnd: V3 = [
    corner[0] + side * er * 0.55,
    corner[1] + er * 0.4,
    corner[2] - er * 1.7,
  ];
  const stem = capsuleBetween(corner, stemEnd, er * 0.13, "#26211F");
  stem.smoke = "mouth";
  result.push(stem);
  // A gold band where the stem meets the briar.
  const dir = sub(stemEnd, corner);
  const length = Math.hypot(...dir) || 1;
  push({
    center: stemEnd,
    radius: er * 0.18,
    color: "#C9A24A",
    finish: "metal",
    shape: {
      kind: "cylinder",
      axis: [
        (dir[0] / length) * er * 0.07,
        (dir[1] / length) * er * 0.07,
        (dir[2] / length) * er * 0.07,
      ],
    },
  });
  // The shank, on to the foot of the bowl.
  const BRIAR = "#8A552C";
  const foot: V3 = [
    stemEnd[0] + side * er * 0.15,
    stemEnd[1] + er * 0.12,
    stemEnd[2] - er * 0.5,
  ];
  result.push(capsuleBetween(stemEnd, foot, er * 0.21, BRIAR));
  // The bowl: upright (up is −y), its bottom rounded, a darker rim, and
  // the ember domed just proud of it.
  const bowlR = er * 0.5;
  const bowl: V3 = [foot[0], foot[1] - er * 0.45, foot[2] - er * 0.18];
  push({
    center: bowl,
    radius: bowlR,
    color: BRIAR,
    shape: { kind: "cylinder", axis: [0, er * 0.5, 0] },
  });
  push({
    center: [bowl[0], bowl[1] + er * 0.5, bowl[2]],
    radius: bowlR,
    color: BRIAR,
  });
  push({
    center: [bowl[0], bowl[1] - er * 0.5, bowl[2]],
    radius: bowlR * 1.08,
    color: "#5A3520",
    shape: { kind: "cylinder", axis: [0, er * 0.05, 0] },
  });
  push({
    center: [bowl[0], bowl[1] - er * 0.4, bowl[2]],
    radius: bowlR * 0.74,
    color: "#FF7A2C",
    smoke: "bowl",
  });
  return result;
}

/** Whether the Greedy Spirit is the worn spirit. */
export function hasSpiritEquipped(equipped?: Equipped): boolean {
  return equipped?.spirit === "spirit-orb";
}

/** Which side the worn spirit floats on. It has a slot of its own rather than
 * a ground side, so it always takes the same one, hovering above whatever
 * accessory stands there. */
const SPIRIT_SIDE: GroundSide = "right";

export function equippedCacheKey(equipped?: Equipped): string {
  if (!equipped) return "";
  // Derived from EQUIPPED_SLOTS so a new slot can never silently miss the key
  // and serve stale frames after equipping. `modifier` lives outside
  // EQUIPPED_SLOTS (it's an unbounded array, not a single-value slot) so it's
  // folded in separately, sorted for a stable key regardless of equip order.
  const slots = EQUIPPED_SLOTS.map((s) => `${s}:${equipped[s] ?? ""}`).join(
    ",",
  );
  const modifiers = [...(equipped.modifier ?? [])].sort().join("+");
  return `${slots},modifier:${modifiers}`;
}

// --- Held class equipment ---
// Class gear (classes.ts) is slung on the herzie's back, and drawn into its
// hands to fight. A herzie's hand is the far end of its one-sphere arm; the
// props are tagged with their own parts, "held-l" and "held-r", not the
// arm's — more than one "arm-l" sphere would read as the boss's chained arms
// (buildRig), and the cast poses the arm by placing its one sphere outright.
//
// Each prop is built in the hand (posed against the arm at rest), then slung:
// moved rigidly onto the back, which is where the model has it at rest — so
// every still view shows it there. Its HeldSocket remembers the way back to
// the hand. creaturePoseOffsets' drawPhase carries it between the two
// (heldPoses): on the back it rides the body; drawn, it turns with its arm
// about the shoulder; in between, the arm reaches up over its shoulder for it
// (drawArmDeltas) and it swings from the one to the other.
//
// The main hand is the casting arm, CAST_ARM, so the wave leaves from the
// stick, the disc or the lute; the off hand is the other.

/** Which arm each held part rides. */
export const HELD_ARM: Readonly<Record<string, string>> = {
  "held-l": "arm-l",
  "held-r": "arm-r",
};
/** The main hand's part: CAST_ARM's ("arm-l"). Spelled out, not derived,
 * since CAST_ARM is declared further down; a test pins the two together. */
export const MAIN_HELD = "held-l";
export const OFF_HELD = "held-r";

/** A held prop's way from the back to the hand. One per prop, shared by its
 * spheres, whose centers and axes are where it's slung. */
export interface HeldSocket {
  /** The palm, as it holds the prop with the arm at rest. */
  grip: V3;
  /** That point of it, slung on the back. */
  back: V3;
  /** Where on the back the hand reaches to take hold of it: the handle. */
  handle: V3;
  /** Turns the prop from how it lies on the back to how it's held. */
  toHand: Quat;
  /** Its length, from the hand out (a stick's tip), as it lies on the back:
   * what a swing lines up with the arm (see HeldSwing). */
  long: V3;
  /** The way its face looks as it lies there, square to `long`: with it,
   * how the prop stands when it's put on display (gl/gearDisplay). */
  face: V3;
  /** It hangs on a thread, the `index`th weight of `rig`, and swings (see
   * thread-physics.ts). */
  thread?: { rig: ThreadRig; index: number };
}

/** A rotation, as a unit quaternion [x, y, z, w]. */
type Quat = [number, number, number, number];

function cross(a: V3, b: V3): V3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function quatMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
const quatConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
function quatNorm(q: Quat): Quat {
  const n = Math.max(1e-12, Math.hypot(...q));
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}
/** `v` turned by `q`. */
function quatRotate(q: Quat, v: V3): V3 {
  const u: V3 = [q[0], q[1], q[2]];
  const t = scale(cross(u, v), 2);
  return add(add(v, scale(t, q[3])), cross(u, t));
}
/** The shortest turn taking direction `from` to direction `to`. */
function quatFromTo(from: V3, to: V3): Quat {
  const a = norm(from);
  const b = norm(to);
  const d = dot(a, b);
  if (d < -1 + 1e-9) {
    const axis = norm(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    return [...axis, 0];
  }
  return quatNorm([...cross(a, b), 1 + d]);
}
function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const to: Quat = d < 0 ? [-b[0], -b[1], -b[2], -b[3]] : b;
  d = Math.abs(d);
  if (d > 0.9995) {
    return quatNorm([0, 1, 2, 3].map((k) => a[k] + (to[k] - a[k]) * t) as Quat);
  }
  const th = Math.acos(d);
  const wa = Math.sin((1 - t) * th) / Math.sin(th);
  const wb = Math.sin(t * th) / Math.sin(th);
  return [0, 1, 2, 3].map((k) => a[k] * wa + to[k] * wb) as Quat;
}
/** The turn taking x, y and z to a frame whose x is `long` and whose y is
 * `face` (made square to it). */
function frameQuat(long: V3, face: V3): Quat {
  const x = norm(long);
  const y = norm(sub(face, scale(x, dot(face, x))));
  const z = cross(x, y);
  // Rows of the matrix whose columns are x, y, z.
  const [m00, m01, m02] = [x[0], y[0], z[0]];
  const [m10, m11, m12] = [x[1], y[1], z[1]];
  const [m20, m21, m22] = [x[2], y[2], z[2]];
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
  return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
}

interface Hand {
  /** Where the palm is. */
  at: V3;
  /** Unit vector down the arm, shoulder to hand. */
  dir: V3;
  /** −1 the creature's left (−x), 1 its right. */
  side: -1 | 1;
  /** Where the arm joins the torso. */
  shoulder: V3;
  /** The arm's radius: props are sized by it, so they fit any stage. */
  r: number;
  /** What the arm hangs off (the body, or the head before it): the prop is
   * slung on its back. Its radius takes in a cloak worn over it. */
  torso: { center: V3; radius: number };
  /** How much of that radius is the cloak (see handOf). */
  over: number;
}

/** `over`: how much further out than the torso's surface gear slings on
 * its back — a cloak's thickness when one's worn under it (see
 * CLOAK_CLEARANCE), so the gear rides on the cloak. */
function handOf(spheres: Sphere[], arm: string, over = 0): Hand | null {
  const sp = spheres.find((s) => s.part === arm);
  if (!sp) return null;
  const rig = buildRig(spheres);
  const shoulder = rig.shoulders[arm];
  const parent = rig.body ?? rig.head;
  if (!shoulder || !parent) return null;
  // Only a torso wears a cloak.
  const lift = rig.body ? over : 0;
  const v = sub(sp.center, shoulder);
  const len = Math.max(1e-9, Math.hypot(...v));
  const dir = scale(v, 1 / len);
  return {
    at: add(sp.center, scale(dir, sp.radius * 0.7)),
    dir,
    side: LIMB_SIDE[arm] ?? 1,
    shoulder,
    r: sp.radius,
    torso: { center: parent.center, radius: parent.radius + lift },
    over: lift,
  };
}

function norm(v: V3): V3 {
  return scale(v, 1 / Math.max(1e-9, Math.hypot(...v)));
}

/** Where the hand takes hold of a prop on the back: behind the top of its
 * shoulder, `reach` palm lengths from it — as far as its stubby arm goes —
 * and at least `lift` clear of the torso; and which way is out from there. */
function behindShoulder(hand: Hand, lift: number, reach = 1.45) {
  const { center, radius } = hand.torso;
  const palm = Math.hypot(...sub(hand.at, hand.shoulder));
  const at = add(
    hand.shoulder,
    scale(norm([-hand.side * 0.15, -0.6, 0.8]), palm * reach),
  );
  const out = norm(sub(at, center));
  const clear = radius + lift;
  return {
    at:
      Math.hypot(...sub(at, center)) < clear
        ? add(center, scale(out, clear))
        : at,
    out,
  };
}

/** A point on the back: `x` across (+ the creature's right) and `y` down
 * from the torso's middle, in torso radii, `lift` out from its surface. */
function onBack(hand: Hand, x: number, y: number, lift: number): V3 {
  const { center, radius } = hand.torso;
  const out: V3 = [x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))];
  return add(center, scale(out, radius + lift));
}

/** Up (−y), along a disc whose face looks along `face`. */
function upAcross(face: V3): V3 {
  return norm(sub([0, -1, 0], scale(face, -face[1])));
}

/** How a prop lies: a point of it, its length's direction, and the way its
 * face looks. */
interface Lie {
  at: V3;
  long: V3;
  face: V3;
}

/** `inHand`, built in the hand as it `held` it, slung on the back as it
 * lies there (`back`, the same point and directions of it). That point is
 * its handle, where the hand takes hold of it on the back — unless `handle`
 * says where that is instead (on the back). */
function slung(
  hand: Hand,
  inHand: Sphere[],
  held: Lie,
  back: Lie,
  handle: V3 = back.at,
): Sphere[] {
  const lying = frameQuat(back.long, back.face);
  const toHand = quatMul(frameQuat(held.long, held.face), quatConj(lying));
  const toBack = quatConj(toHand);
  const place = (p: V3) => add(back.at, quatRotate(toBack, sub(p, held.at)));
  const socket: HeldSocket = {
    grip: hand.at,
    back: place(hand.at),
    handle,
    toHand,
    long: quatRotate(toBack, held.long),
    face: quatRotate(lying, [0, 1, 0]),
  };
  return inHand.map((s) => ({
    ...s,
    center: place(s.center),
    shape: s.shape && { ...s.shape, axis: quatRotate(toBack, s.shape.axis) },
    held: socket,
  }));
}

type HeldBuilder = (spheres: Sphere[], part: string, hand: Hand) => Sphere[];

const held = (
  part: string,
  center: V3,
  radius: number,
  color: string,
  shape?: Shape,
  finish?: Sphere["finish"],
): Sphere => ({
  center,
  radius,
  zone: "wearable",
  part,
  color,
  shape,
  ...(finish && { finish }),
});

/** Which way an arm points at the ready, its gear drawn, from its shoulder
 * (see drawHand): out to its side, low and a little forward. */
function readyDir(side: number): V3 {
  return norm([side * 0.8, 0.3, -0.55]);
}

/** A direction in the hand as it's built (the arm at rest), for one that
 * should point `v` once the arm's at the ready: drawing turns the arm out
 * to it, and whatever it holds with it. */
function atTheReady(hand: Hand, v: V3): V3 {
  return quatRotate(quatConj(quatFromTo(hand.dir, readyDir(hand.side))), v);
}

/** Where a Percussionist's gear lies on its back, stacked like the discs:
 * the cymbal over the middle of the back, bell out, and the stick under
 * it, its grip peeping up past the cymbal's top rim. */
function percussionBack(hand: Hand) {
  const { r } = hand;
  // How far each rides off the back: the stick against it, the cymbal over
  // the stick.
  const cymbalLift = r * 0.45;
  const center = onBack(hand, 0, 0.05, cymbalLift);
  const out = norm(sub(center, hand.torso.center));
  const up = upAcross(out);
  return {
    cymbal: { center, out, up },
    // The grip above the rim; the stick leans a little toward its own
    // shoulder, so it reads as one thing behind the other.
    stickGrip: add(
      add(center, add(scale(up, r * 2.2), [hand.side * r * 0.9, 0, 0])),
      scale(out, -(cymbalLift - r * 0.2)),
    ),
    stickDown: norm(add(scale(up, -1), [-hand.side * 0.35, 0, 0])),
  };
}

/** Worn Stick: held like a wand, easy — out of the fist pointing forward
 * and a little down, once drawn. On the back, under the cymbal, grip up
 * (see percussionBack). */
const buildWornStick: HeldBuilder = (_s, part, hand) => {
  const { at, r } = hand;
  const half = r * 1.3;
  const axis = atTheReady(hand, norm([-hand.side * 0.08, 0.32, -1]));
  // The butt just behind the fist, the rest of it out ahead.
  const mid = add(at, scale(axis, half * 0.85));
  const back = percussionBack(hand);
  return slung(
    hand,
    [
      // Ebony, near black: dark against the cymbal's shine, and well below
      // the lute's brown neck.
      held(part, mid, r * 0.14, "#2a2422", {
        kind: "capsule",
        axis: scale(axis, half),
      }),
      held(part, add(mid, scale(axis, half)), r * 0.2, "#3b3330"),
    ],
    { at, long: axis, face: cross(axis, atTheReady(hand, [0, 0, 1])) },
    {
      at: back.stickGrip,
      long: back.stickDown,
      face: cross(back.stickDown, back.cymbal.out),
    },
  );
};

/** Old Cymbal: held at its side, edge to the front, the inside of it along
 * the herzie's flank and the bell out, once drawn. On the back, over the
 * stick, bell out (see percussionBack). */
const buildOldCymbal: HeldBuilder = (_s, part, hand) => {
  const { at, side, r } = hand;
  const face = atTheReady(hand, [side, 0, 0]);
  const forward = atTheReady(hand, [0, 0, -1]);
  const up = upAcross(face);
  // Just outside the hand, so the hand's behind it, and a little forward.
  const center = add(
    at,
    add(
      scale(face, r * 0.35),
      add(scale(forward, r * 0.3), scale(up, r * 0.2)),
    ),
  );
  const back = percussionBack(hand).cymbal;
  return slung(
    hand,
    [
      held(
        part,
        center,
        r * 1.5,
        "#d4b04c",
        {
          kind: "cylinder",
          axis: scale(face, r * 0.05),
          dome: r * 0.12,
        },
        "metal",
      ),
      // The bell, and verdigris at the rim: the patina stays dull.
      held(
        part,
        add(center, scale(face, r * 0.1)),
        r * 0.35,
        "#b8923a",
        {
          kind: "cylinder",
          axis: scale(face, r * 0.08),
        },
        "metal",
      ),
      held(
        part,
        add(center, add(scale(forward, r * 1.15), scale(up, r * 0.6))),
        r * 0.22,
        "#6fa38a",
        {
          kind: "cylinder",
          axis: scale(face, r * 0.06),
        },
      ),
    ],
    // By the top of its rim.
    { at: add(center, scale(up, r * 1.3)), long: up, face },
    {
      at: add(back.center, scale(back.up, r * 1.3)),
      long: back.up,
      face: back.out,
    },
    // Taken by the rim nearest its shoulder, as a disc is.
    rimToward(back.center, back.out, hand.shoulder, r * 1.4),
  );
};

/** The point on a disc's rim (`radius` from `center`, its face looking
 * `out`) nearest `toward`. */
function rimToward(center: V3, out: V3, toward: V3, radius: number): V3 {
  const to = sub(toward, center);
  return add(center, scale(norm(sub(to, scale(out, dot(to, out)))), radius));
}

/** One Compact Disc, upright in the palm, its face to the side; on the back
 * at `onIt`, lying flat against it. The hand takes it by the rim nearest
 * its shoulder. */
/** How far a held disc's middle is from its hand's, along the disc's face,
 * in arm radii: past the hand's surface by the hub's half-thickness. */
const DISC_STANDOFF = 1.08;

function discIn(
  part: string,
  hand: Hand,
  onIt: V3,
  size: number,
  thread?: HeldSocket["thread"],
): Sphere[] {
  const { at, side, r } = hand;
  // Once drawn, its face out to the side of the hand and turned some 25°
  // toward the front: the disc's plane runs mostly front to back. Drawing
  // turns the arm out to the ready (see drawHand), and the disc with it,
  // about 35° — so it's turned back by as much here.
  const face: V3 = norm([side * 0.7, -0.1, 0.1]);
  // Flat against the outside of the hand, palm on its face: clear of the
  // hand's sphere (a disc no bigger than the hand, through it, shows the
  // skin either side), and a little ahead of it and down.
  const ball = sub(at, scale(hand.dir, r * 0.7));
  const drop: V3 = [0, r * 0.15, -r * 0.5];
  const center = add(
    add(ball, scale(face, r * DISC_STANDOFF)),
    sub(drop, scale(face, dot(drop, face))),
  );
  const out = norm(sub(onIt, hand.torso.center));
  // The rim toward its shoulder, along the disc.
  const toShoulder = sub(hand.shoulder, onIt);
  const rim = add(
    onIt,
    scale(
      norm(sub(toShoulder, scale(out, dot(toShoulder, out)))),
      r * 0.9 * size,
    ),
  );
  const disc = slung(
    hand,
    [
      held(part, center, r * 0.95 * size, "#d9d9e8", {
        kind: "cylinder",
        axis: scale(face, r * 0.04),
      }),
      held(part, center, r * 0.22 * size, "#3a3a4a", {
        kind: "cylinder",
        axis: scale(face, r * 0.06),
      }),
    ],
    { at: center, long: [0, -1, 0], face },
    { at: onIt, long: [0, -1, 0], face: out },
    rim,
  );
  const socket = disc[0]?.held;
  if (socket && thread) socket.thread = thread;
  return disc;
}

/** How far each disc rides off the back, in arm radii: the upper one over
 * the lower. */
const DISC_LIFT: Record<string, number> = {
  [MAIN_HELD]: 0.18,
  [OFF_HELD]: 0.1,
};

/** How much lower than between the shoulders (torso radii) the discs
 * hang on the back: any higher and the upper one's rim cuts into the
 * head. */
const DISC_DROP = 0.26;

/**
 * Compact Discs: one item, a disc in each hand. On the back they hang down
 * the spine on invisible threads — the main hand's tied up between the
 * shoulders, the other tied to it — and swing as the herzie moves (see
 * thread-physics.ts). Built where they settle, so a still herzie shows them
 * as they'd really hang. `size`: the discs' radius, × the class pair's
 * (held the same way, by the same palm, whatever their size).
 */
const compactDiscs =
  (size: number): HeldBuilder =>
  (spheres, part, hand) => {
    const otherPart = part === MAIN_HELD ? OFF_HELD : MAIN_HELD;
    const other = handOf(spheres, HELD_ARM[otherPart], hand.over);
    const hung = [
      { part, hand },
      ...(other ? [{ part: otherPart, hand: other }] : []),
    ].sort((a, b) =>
      a.part === MAIN_HELD ? -1 : b.part === MAIN_HELD ? 1 : 0,
    );
    const top = hung[0].hand;
    const { center, radius } = top.torso;
    const lift = (h: (typeof hung)[number]) => h.hand.r * DISC_LIFT[h.part];
    // Where they'd hang: one above the other, down the spine — low enough
    // that the upper one's rim clears the head, a bigger pair hung lower by
    // as much as it's grown.
    const drop = DISC_DROP + ((size - 1) * 0.95 * top.r) / radius;
    const guess = hung.map((h, i) =>
      onBack(h.hand, 0, (i === 0 ? -0.32 : 0) + drop, lift(h)),
    );
    const knot = onBack(top, 0, -0.62 + drop, lift(hung[0]));
    const rig: ThreadRig = {
      knot,
      lengths: guess.map((g, i) =>
        Math.hypot(...sub(g, i === 0 ? knot : guess[i - 1])),
      ),
      rest: guess,
      center,
      clear: hung.map((h) => radius + lift(h)),
      parts: hung.map((h) => h.part),
    };
    rig.rest = settleThread(rig);
    return hung.flatMap((h, index) =>
      discIn(h.part, h.hand, rig.rest[index], size, { rig, index }),
    );
  };

/** Lute: in the hand, its body at the palm and the neck pointing forward
 * and a little down — carried easy. On the back, slung across: the neck up
 * behind the casting shoulder, where the hand takes it, the body low across
 * the back. */
const buildLute: HeldBuilder = (_s, part, hand) => {
  const { at, side, r } = hand;
  // Its face looks outward, away from the herzie.
  const face: V3 = [side, 0, 0];
  const neckDir = norm([0, 0.35, -1]);
  const body = add(at, [side * r * 0.35, -r * 0.1, 0]);
  const neckHalf = r * 1.1;
  const neckMid = add(body, scale(neckDir, r * 0.8 + neckHalf));
  const handle = behindShoulder(hand, r * 0.2).at;
  return slung(
    hand,
    [
      held(part, body, r * 0.95, "#c98a4b", {
        kind: "cylinder",
        axis: scale(face, r * 0.22),
        dome: r * 0.25,
      }),
      // Sound hole.
      held(
        part,
        add(body, [side * r * 0.24, 0, -r * 0.15]),
        r * 0.24,
        "#2b1a0e",
        {
          kind: "cylinder",
          axis: scale(face, r * 0.03),
        },
      ),
      held(part, neckMid, r * 0.16, "#6b4226", {
        kind: "capsule",
        axis: scale(neckDir, neckHalf),
      }),
      // Pegbox, bent back.
      held(
        part,
        add(neckMid, scale(neckDir, neckHalf + r * 0.25)),
        r * 0.2,
        "#4a2c18",
        {
          kind: "capsule",
          axis: scale(norm([0, 0.9, -0.3]), r * 0.18),
        },
      ),
    ],
    // By the neck.
    { at: add(neckMid, scale(neckDir, neckHalf * 0.3)), long: neckDir, face },
    {
      at: handle,
      // From the middle of the back, where the body sits, clear of it.
      long: norm(sub(handle, onBack(hand, -side * 0.15, 0.2, r * 0.7))),
      face: [0, 0, 1],
    },
  );
};

/** A held builder with its colours swapped, `colors` from the base's to
 * the new one's: how a Wilds instrument looks like the class instrument
 * it's built on, the same shape, in its own wood and metal. */
function recolored(
  build: HeldBuilder,
  colors: Readonly<Record<string, string>>,
): HeldBuilder {
  return (spheres, part, hand) =>
    build(spheres, part, hand).map((s) =>
      s.color && colors[s.color] ? { ...s, color: colors[s.color] } : s,
    );
}

const HELD_ITEM_BUILDERS: Record<string, HeldBuilder> = {
  "worn-stick": buildWornStick,
  "old-cymbal": buildOldCymbal,
  "compact-discs": compactDiscs(1),
  lute: buildLute,
  // The Wilds instruments (wilds-loot.ts): their base's prop, recoloured
  // (and the discs cut a size up).
  "thunderhide-sticks": recolored(buildWornStick, {
    // Storm-grey hide wrap, a lightning-yellow tip.
    "#2a2422": "#4a5070",
    "#3b3330": "#ffe066",
  }),
  "storm-cymbal": recolored(buildOldCymbal, {
    // Blued steel, lightning at the rim for the verdigris.
    "#d4b04c": "#9fb8d8",
    "#b8923a": "#6f88aa",
    "#6fa38a": "#ffe066",
  }),
  "stormcut-discs": recolored(compactDiscs(1.18), {
    "#d9d9e8": "#7fb4ff",
    "#3a3a4a": "#ffe066",
  }),
  "wildwood-lute": recolored(buildLute, {
    // Green-gold tonewood, a sky-blue neck.
    "#c98a4b": "#9fbf5a",
    "#2b1a0e": "#16240e",
    "#6b4226": "#4f8fc0",
    "#4a2c18": "#2c5a80",
  }),
};

function buildHeldSpheres(spheres: Sphere[], equipped: Equipped): Sphere[] {
  const out: Sphere[] = [];
  const over = cloakStyleFor(equipped) ? CLOAK_CLEARANCE : 0;
  for (const [slot, part] of [
    ["main_hand", MAIN_HELD],
    ["off_hand", OFF_HELD],
  ] as const) {
    const id = equipped[slot];
    const build = id && HELD_ITEM_BUILDERS[id];
    const hand = build ? handOf(spheres, HELD_ARM[part], over) : null;
    if (build && hand) {
      const prop = build(spheres, part, hand);
      out.push(...(hand.over > 0 ? liftOverCloak(prop, hand) : prop));
    }
  }
  // Class gear in the back slot stays on the back, whatever the hands draw
  // (the Lil Prince's cymbal; a player's back only takes cloaks and
  // wings): it lies where the off hand would sling it, and is part of the
  // torso, as anything worn is.
  const worn = equipped.back && HELD_ITEM_BUILDERS[equipped.back];
  const hand = worn ? handOf(spheres, HELD_ARM[OFF_HELD]) : null;
  if (worn && hand) {
    const torso = buildRig(spheres).body ? "body" : "head";
    for (const { held: _socket, ...s } of worn(spheres, torso, hand)) {
      out.push(s);
    }
  }
  return out;
}

/** How near a solid comes to `p`: its rims and faces (a cylinder's
 * domed middles), its capsule's ends, sampled. */
function nearestTo(s: Sphere, p: V3): number {
  if (!s.shape) return Math.hypot(...sub(s.center, p)) - s.radius;
  const { axis, dome = 0, kind } = s.shape;
  const ends = [add(s.center, axis), sub(s.center, axis)];
  if (kind === "capsule") {
    return Math.min(...ends.map((e) => Math.hypot(...sub(e, p)))) - s.radius;
  }
  const half = Math.max(1e-9, Math.hypot(...axis));
  const u = scale(axis, 1 / half);
  const a = norm(cross(u, Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const b = cross(u, a);
  let best = Number.POSITIVE_INFINITY;
  ends.forEach((e, k) => {
    const r = k === 0 ? (s.shape?.tipRadius ?? s.radius) : s.radius;
    const bulge = scale(u, (k === 0 ? 1 : -1) * Math.max(0, dome));
    best = Math.min(best, Math.hypot(...sub(add(e, bulge), p)));
    for (let i = 0; i < 16; i++) {
      const t = (i / 16) * Math.PI * 2;
      const rim = add(
        e,
        add(scale(a, Math.cos(t) * r), scale(b, Math.sin(t) * r)),
      );
      best = Math.min(best, Math.hypot(...sub(rim, p)));
    }
  });
  return best;
}

/** A prop slung over a cloak, moved straight out from the back till no part
 * of it sinks below the cloth: it rides on the cloak, and the cloak's drawn
 * tucked under it (see tuckUnderGear). Thread-hung props swing on their own
 * rig, and are left where they're hung. */
function liftOverCloak(prop: Sphere[], hand: Hand): Sphere[] {
  const socket = prop[0]?.held;
  if (!socket || socket.thread) return prop;
  const { center, radius } = hand.torso;
  let sum: V3 = [0, 0, 0];
  for (const s of prop) sum = add(sum, s.center);
  const out = norm(sub(scale(sum, 1 / prop.length), center));
  // Under the cloth: anywhere nearer the torso's middle than its surface
  // plus the cloak (hand.torso.radius takes that in already).
  let lift = 0;
  for (const s of prop) lift = Math.max(lift, radius - nearestTo(s, center));
  if (lift <= 0) return prop;
  const by = scale(out, lift);
  const moved: HeldSocket = {
    ...socket,
    back: add(socket.back, by),
    handle: add(socket.handle, by),
  };
  return prop.map((s) => ({ ...s, center: add(s.center, by), held: moved }));
}

/**
 * Drawing class gear off the back, as fractions of the draw (drawPhase
 * 0..1): the hand reaches up over its shoulder and back down to the prop's
 * handle, takes hold of it at GRAB — the prop hasn't moved till then — and
 * brings it round to the ready, overshooting a touch before it settles.
 * Putting it away plays the same path backward.
 */
export const DRAW = {
  /** The hand is at the handle: from here the prop goes with it. */
  grab: 0.4,
  /** The prop's settled in the hand the way it's held. */
  held: 0.8,
  /** The off hand draws this much later. */
  stagger: 0.1,
  /** How far up over its shoulder the reach bends (0: straight there). */
  over: 1.2,
  /** The furthest the arm stretches to reach a handle (arm lengths). Most
   * handles are behind the shoulder, in reach (see behindShoulder); the
   * discs, stacked down the spine, are past it — the hand gets as near as
   * it can and the disc's caught into it from there. */
  maxReach: 2,
  /** The overshoot into the ready (easeOutBack's). */
  overshoot: 1.6,
  /** At the ready, how much of the idle and walk swing the arm keeps. */
  sway: 0.5,
} as const;

const easeOutBack = (t: number) => {
  const c = DRAW.overshoot;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
};

/** How far drawn `part` is at `drawPhase`: the off hand a little behind. */
function heldPhase(part: string, drawPhase: number): number {
  if (part !== OFF_HELD) return drawPhase;
  return Math.max(0, (drawPhase - DRAW.stagger) / (1 - DRAW.stagger));
}

/** The socket of each held part there is. */
function heldSockets(spheres: Sphere[]): Record<string, HeldSocket> {
  const out: Record<string, HeldSocket> = {};
  for (const s of spheres) if (s.held && !out[s.part]) out[s.part] = s.held;
  return out;
}

/** Where the arm is, `p` through drawing the prop in `socket`, from the
 * `shoulder` it hangs off (`rest`: shoulder to arm, at rest): a direction,
 * and how far along it in arm lengths — so the palm is that far along it in
 * palm lengths. */
function drawHand(
  p: number,
  socket: HeldSocket,
  shoulder: V3,
  rest: V3,
  side: number,
): { dir: V3; reach: number } {
  const toHandle = sub(socket.handle, shoulder);
  const palm = Math.max(1e-9, Math.hypot(...sub(socket.grip, shoulder)));
  const grab = norm(toHandle);
  const grabReach = Math.min(
    DRAW.maxReach,
    Math.max(0.6, Math.hypot(...toHandle) / palm),
  );
  // Out to its side, low and a little forward: the prop's at the ready.
  const ready = readyDir(side);
  if (p < DRAW.grab) {
    // Up over the shoulder on the way: reaching straight for the back would
    // go through it.
    const u = easeOut(p / DRAW.grab);
    const over = scale(norm([side * 0.35, -1, 0.35]), DRAW.over);
    const dir = norm(
      add(
        add(scale(norm(rest), (1 - u) ** 2), scale(over, 2 * u * (1 - u))),
        scale(grab, u * u),
      ),
    );
    return { dir, reach: 1 + (grabReach - 1) * u };
  }
  // Eased in as well as out: straight off the grab at full speed would
  // flick it round in a frame.
  const t = easeOutBack(ease(DRAW.grab, 1, p));
  return {
    dir: norm(add(scale(grab, 1 - t), scale(ready, t))),
    reach: grabReach + (1 - grabReach) * t,
  };
}

/** Where each arm with a prop to draw is, `drawPhase` through the draw, as
 * offsets from rest (`deltas`, by `weight`), and how much of its own swing
 * it `keeps`: none through the draw, some at the ready. */
function drawArmDeltas(
  spheres: Sphere[],
  drawPhase: number,
): { deltas: V3[]; weight: number[]; keeps: number[] } {
  const deltas = spheres.map((): V3 => [0, 0, 0]);
  const weight = spheres.map(() => 0);
  const keeps = spheres.map(() => 1);
  const sockets = heldSockets(spheres);
  if (drawPhase <= 0 || Object.keys(sockets).length === 0)
    return { deltas, weight, keeps };
  const rig = buildRig(spheres);
  for (const [part, socket] of Object.entries(sockets)) {
    const arm = HELD_ARM[part];
    const i = spheres.findIndex((s) => s.part === arm);
    const shoulder = rig.shoulders[arm];
    if (i < 0 || !shoulder) continue;
    const p = heldPhase(part, drawPhase);
    const rest = sub(spheres[i].center, shoulder);
    const length = Math.hypot(...rest);
    const { dir, reach } = drawHand(
      p,
      socket,
      shoulder,
      rest,
      LIMB_SIDE[arm] ?? 1,
    );
    deltas[i] = sub(
      add(shoulder, scale(dir, length * reach)),
      spheres[i].center,
    );
    weight[i] = ease(0, 0.12, p);
    keeps[i] = 1 - weight[i] * (1 - DRAW.sway * ease(DRAW.held, 1, p));
  }
  return { deltas, weight, keeps };
}

/** Where each arm points, from its shoulder: at rest, and with `offsets`
 * applied. */
function armDirections(
  spheres: Sphere[],
  offsets: readonly V3[],
): Record<string, { shoulder: V3; shoulderNow: V3; rest: V3; now: V3 }> {
  const out: Record<
    string,
    { shoulder: V3; shoulderNow: V3; rest: V3; now: V3 }
  > = {};
  const rig = buildRig(spheres);
  const parent = rig.body ?? rig.head;
  const parentAt = parent ? spheres.indexOf(parent) : -1;
  const parentOff: V3 = parentAt >= 0 ? offsets[parentAt] : [0, 0, 0];
  for (const [heldPart, arm] of Object.entries(HELD_ARM)) {
    const i = spheres.findIndex((s) => s.part === arm);
    const shoulder = rig.shoulders[arm];
    if (i < 0 || !shoulder) continue;
    const shoulderNow = add(shoulder, parentOff);
    out[heldPart] = {
      shoulder,
      shoulderNow,
      rest: sub(spheres[i].center, shoulder),
      now: sub(add(spheres[i].center, offsets[i]), shoulderNow),
    };
  }
  return out;
}

/** A held prop, posed: where a point of it at rest (slung on the back) is
 * now, and how a direction of it has turned. */
export interface HeldPose {
  place(p: V3): V3;
  turn(v: V3): V3;
}

/**
 * Each held part's pose, `drawPhase` of the way from the back to the hand,
 * with the body and arms where `offsets` put them. On the back it rides the
 * body. From the grab on it goes with the hand — turning with the arm about
 * the shoulder, out with its reach (a cast reaches out) — held first just as
 * it lay when the hand took it, then shifting round in the hand to how it's
 * held. It's rigid throughout: nothing of it stretches.
 */
export function heldPoses(
  spheres: Sphere[],
  offsets: readonly V3[],
  drawPhase: number,
  /** How far each held part hanging on a thread has swung (see
   * CreatureMotion's heldSway). */
  sway?: Readonly<Record<string, V3>>,
  /** A strike under way (see heldSwing): its stick lines up with its arm. */
  swing?: HeldSwing,
): Record<string, HeldPose> {
  const out: Record<string, HeldPose> = {};
  const sockets = heldSockets(spheres);
  if (Object.keys(sockets).length === 0) return out;
  const arms = armDirections(spheres, offsets);
  for (const [part, socket] of Object.entries(sockets)) {
    const arm = arms[part];
    if (!arm) continue;
    const p = heldPhase(part, drawPhase);
    if (p <= DRAW.grab) {
      const ride = sub(arm.shoulderNow, arm.shoulder);
      const swung = sway?.[part];
      if (!socket.thread || !swung) {
        out[part] = { place: (x) => add(x, ride), turn: (v) => v };
        continue;
      }
      // Swung on its thread — settling back as the hand reaches for it, so
      // the grab takes it from where it rests — and hanging from it: it
      // tilts as its thread does, like a pendulum's bob.
      const { rig, index } = socket.thread;
      const settle = 1 - ease(0, DRAW.grab, p);
      const d = scale(swung, settle);
      const rest = rig.rest[index];
      const tiedRest = index === 0 ? rig.knot : rig.rest[index - 1];
      const tiedSwung = index === 0 ? undefined : sway?.[rig.parts[index - 1]];
      const tiedNow = tiedSwung
        ? add(tiedRest, scale(tiedSwung, settle))
        : tiedRest;
      const turn = quatFromTo(sub(tiedRest, rest), sub(tiedNow, add(rest, d)));
      const at = add(add(rest, ride), d);
      out[part] = {
        place: (x) => add(at, quatRotate(turn, sub(x, rest))),
        turn: (v) => quatRotate(turn, v),
      };
      continue;
    }
    // The arm as the draw had it at the grab (taking the arm over, so it's
    // where the arm was): how the prop lay against the hand.
    const palm = Math.hypot(...sub(socket.grip, arm.shoulder));
    const at = drawHand(
      DRAW.grab,
      socket,
      arm.shoulder,
      arm.rest,
      LIMB_SIDE[HELD_ARM[part]] ?? 1,
    );
    const fromGrab = quatConj(quatFromTo(arm.rest, at.dir));
    const grabPalm = add(arm.shoulder, scale(at.dir, palm * at.reach));
    // In the hand's own terms: the handle, and the turn, from as it lay to
    // as it's held. (Both ends are fixed, so the turn never flips.)
    const s = ease(DRAW.grab, DRAW.held, p);
    const inHand = quatSlerp(fromGrab, socket.toHand, s);
    const handle = add(
      scale(quatRotate(fromGrab, sub(socket.handle, grabPalm)), 1 - s),
      scale(quatRotate(socket.toHand, sub(socket.handle, socket.back)), s),
    );
    // Where the hand is now.
    const stretch =
      Math.hypot(...arm.now) / Math.max(1e-9, Math.hypot(...arm.rest));
    const armTurn = quatFromTo(arm.rest, arm.now);
    const hand = add(
      arm.shoulderNow,
      quatRotate(armTurn, scale(sub(socket.grip, arm.shoulder), stretch)),
    );
    let turn = quatMul(armTurn, inHand);
    let handleAt = add(hand, quatRotate(armTurn, handle));
    // Swung, the wrist turns it out along the arm, a little raised, and
    // round across the body as the swing goes, about the palm: a stick
    // swept like a blade, not chopped at the ground.
    if (swing && swing.weight > 0 && HELD_ARM[part] === swing.arm) {
      // Round the vertical, toward the other side (y is down).
      const a = (LIMB_SIDE[swing.arm] ?? 1) * swing.wrist;
      const [ax, ay, az] = norm(arm.now);
      const along = add(
        [
          ax * Math.cos(a) + az * Math.sin(a),
          ay,
          -ax * Math.sin(a) + az * Math.cos(a),
        ],
        swing.bend ?? [0, -STRIKE.wrist, 0],
      );
      const wrist = quatSlerp(
        [0, 0, 0, 1],
        quatFromTo(quatRotate(turn, socket.long), along),
        swing.weight,
      );
      turn = quatMul(wrist, turn);
      handleAt = add(hand, quatRotate(wrist, sub(handleAt, hand)));
    }
    out[part] = {
      place: (x) => add(handleAt, quatRotate(turn, sub(x, socket.handle))),
      turn: (v) => quatRotate(turn, v),
    };
  }
  return out;
}

/** `offsets` with every held part posed (see heldPoses). */
function holdProps(
  spheres: Sphere[],
  offsets: V3[],
  drawPhase: number,
  sway?: Readonly<Record<string, V3>>,
  swing?: HeldSwing,
): V3[] {
  const poses = heldPoses(spheres, offsets, drawPhase, sway, swing);
  if (Object.keys(poses).length === 0) return offsets;
  return offsets.map((d, i): V3 => {
    const pose = poses[spheres[i].part];
    return pose ? sub(pose.place(spheres[i].center), spheres[i].center) : d;
  });
}

/** How a shoe is coloured: the upper, the toe box, the sole, a stripe round
 * the sole, the laces, the cuff round the ankle and the heel tab. */
export interface ShoeColors {
  upper: string;
  toe: string;
  sole: string;
  stripe: string;
  laces: string;
  collar: string;
  tab: string;
  /** A loafer: one strap across the instep (in the `laces` colour) instead
   * of laces. */
  strap?: boolean;
  /** Polished: one hard highlight and a bright rim (finish "gloss") on
   * all but the sole. */
  gloss?: boolean;
}

/** How a pair of shoes looks, and whether it has wings. */
interface ShoeStyle extends ShoeColors {
  wings: boolean;
}

/** Eivind's Evasive Pair: a blue high-top on each foot, with a pale wing
 * sweeping up and back off its outer side. */
const EVASIVE_PAIR_STYLE: ShoeStyle = {
  upper: "#3F82D0",
  toe: "#D6E6F7",
  sole: "#F4F8FC",
  stripe: "#2F6DB5",
  laces: "#1A4580",
  collar: "#D6E6F7",
  tab: "#D6E6F7",
  wings: true,
};

/** FF Sneakers: black, a white sole with a pink stripe round it,
 * pink laces, cuff and heel tab. */
const FF_SNEAKERS_STYLE: ShoeStyle = {
  upper: "#2A2A32",
  toe: "#22222A",
  sole: "#F4F4F6",
  stripe: "#FF5FA8",
  laces: "#FF5FA8",
  collar: "#FF5FA8",
  tab: "#FF5FA8",
  wings: false,
};

/** Fylling's Loafers: dark brown polished leather, a tan sole, no laces. A
 * gold-toned strap tab across the instep stands in for the penny strap. */
const FYLLINGS_LOAFERS_STYLE: ShoeStyle = {
  upper: "#3E2A1E",
  toe: "#352418",
  sole: "#A8855A",
  stripe: "#A8855A",
  laces: "#C9A24A",
  collar: "#2A1B12",
  tab: "#2A1B12",
  strap: true,
  wings: false,
};

/** The class sets' shoes, each in its cloak's colours: the Troubadour's
 * purple velvet slippers with a gold strap, the Groove's black high-tops
 * with red and silver, the Drumhide's oxblood boots with a brass buckle. */
const TROUBADOUR_SLIPPERS_STYLE: ShoeStyle = {
  upper: "#7B3FB8",
  toe: "#5E2D92",
  sole: "#E8C35A",
  stripe: "#F2CF5B",
  laces: "#F2CF5B",
  collar: "#F2CF5B",
  tab: "#5E2D92",
  strap: true,
  wings: false,
};

const GROOVE_KICKS_STYLE: ShoeStyle = {
  upper: "#2A2A33",
  toe: "#1B1B23",
  sole: "#F4F4F6",
  stripe: "#D8373F",
  laces: "#D8373F",
  collar: "#B8B8C8",
  tab: "#D8373F",
  wings: false,
};

const DRUMHIDE_BOOTS_STYLE: ShoeStyle = {
  upper: "#7A2E24",
  toe: "#5E221A",
  sole: "#3A1A12",
  stripe: "#C9A03E",
  laces: "#D6AE48",
  collar: "#C9A27A",
  tab: "#5E221A",
  strap: true,
  wings: false,
};

/** Shiny Loafers (the Streetsmart set): polished oxblood leather, a penny
 * strap across the instep and a dark sole. */
const SHINY_LOAFERS_STYLE: ShoeStyle = {
  upper: "#6A2A20",
  toe: "#6A2A20",
  sole: "#2A1712",
  stripe: "#2A1712",
  laces: "#561F17",
  collar: "#561F17",
  tab: "#561F17",
  strap: true,
  gloss: true,
  wings: false,
};

const SHOE_STYLES: Record<string, ShoeStyle> = {
  "fyllings-loafers": FYLLINGS_LOAFERS_STYLE,
  "eivinds-evasive-pair": EVASIVE_PAIR_STYLE,
  "ff-sneakers-black": FF_SNEAKERS_STYLE,
  "troubadour-slippers": TROUBADOUR_SLIPPERS_STYLE,
  "groove-kicks": GROOVE_KICKS_STYLE,
  "drumhide-boots": DRUMHIDE_BOOTS_STYLE,
  "shiny-loafers": SHINY_LOAFERS_STYLE,
};

/** A shoe on each foot, in `style`. Only herzies with legs (stage 3) wear
 * them visibly. Every piece takes its leg's part, so the walk, the dance and
 * the stance carry it along. Nothing reaches below the leg's own bottom, so
 * the herzie stands exactly as tall.
 *
 * The 3D view draws each shoe as a model of its own (gl/props.ts: smooth
 * shapes, a real sole); these spheres are what the ray caster draws, and
 * what the model is posed by. The wings stay spheres in both. */
function buildShoeSpheres(spheres: Sphere[], style: ShoeStyle): Sphere[] {
  const result: Sphere[] = [];
  for (const part of ["leg-l", "leg-r"] as const) {
    const leg = spheres.find((s) => s.part === part && s.zone !== "wearable");
    if (!leg) continue;
    const [lx, ly, lz] = leg.center;
    const r = leg.radius;
    const side = LIMB_SIDE[part];
    const push = (
      center: V3,
      radius: number,
      color: string,
      shape?: Shape,
      sparkle?: Sphere["sparkle"],
    ) =>
      result.push({
        center,
        radius,
        zone: "wearable",
        part,
        color,
        shape,
        ...(sparkle && { sparkle }),
      });
    // Creature space is y down: up is −y; the face (and the toe) is −z.
    // A low shoe: it covers the bottom of the foot and leaves the rest of
    // the leg showing above it. Built from rings of small spheres round the
    // foot, not one big shell, so its top can sit low while its bottom is
    // still the leg's (where the feet are is read off center + radius).
    const zc = lz - r * 0.15;
    // The shoe's model, centred on the foot, its bottom the leg's.
    const center: V3 = [lx, ly + r * 0.5, zc];
    const prop: ShoeProp = {
      kind: "shoe",
      center,
      yaw: 0,
      r,
      leg: [lx - center[0], ly - center[1], lz - center[2]],
      style,
    };
    const first = result.length;
    const ring = (
      count: number,
      y: number,
      rx: number,
      rz: number,
      radius: number,
      color: (front: boolean) => string,
    ) => {
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2;
        const dz = -Math.cos(a) * rz;
        push(
          [lx + Math.sin(a) * rx, y, zc + dz],
          radius,
          color(dz < -rz * 0.7),
        );
      }
    };
    // The upper, with a toe box at the front.
    ring(14, ly + r * 0.5, r * 0.6, r * 0.8, r * 0.5, (front) =>
      front ? style.toe : style.upper,
    );
    push(
      [lx, ly + r * 0.5, zc],
      r * 0.5,
      style.upper,
      undefined,
      style.wings ? "foot" : undefined,
    );
    // The sole: a thin line round the bottom, just proud of the upper.
    ring(16, ly + r * 0.82, r * 0.86, r * 1.05, r * 0.18, () => style.sole);
    // The underside: heel-to-toe capsules close side by side, so the bottom
    // of the leg can't poke through between the rings. Their bottoms are
    // the leg's.
    // Short pieces, three to a row: like the wing, a long one would come
    // away from the foot as the leg swings.
    for (let k = -3; k <= 3; k++) {
      for (const dz of [-0.4, 0, 0.4]) {
        push(
          [lx + k * r * 0.2, ly + r * 0.8, zc + dz * r],
          r * 0.2,
          style.sole,
          { kind: "capsule", axis: [0, 0, r * 0.2] },
        );
      }
    }
    // Laces: two dots over the instep.
    push([lx, ly + r * 0.2, zc - r * 0.75], r * 0.12, style.laces);
    if (!style.strap)
      push([lx, ly + r * 0.35, zc - r * 0.95], r * 0.12, style.laces);
    // All of it is the shoe's model in 3D.
    for (let k = first; k < result.length; k++) result[k].prop = prop;
    if (!style.wings) continue;
    // The wing: three feathers on the outer side of the shoe, sweeping back,
    // a little up and a little away from the herzie, longest on top.
    const root: V3 = [lx + side * r * 1.0, ly + r * 0.35, zc + r * 0.1];
    const feathers = [
      [1.5, 0.55, 0.19, "#F4F9FE"],
      [1.25, 0.28, 0.17, "#DDEBF8"],
      [1.0, 0.05, 0.15, "#C3DAF2"],
    ] as const;
    // Each feather is a chain of small spheres, not one long capsule: the
    // walk swings a leg by moving its pieces' centers, never turning their
    // axes, so a long capsule's root would come away from the shoe.
    feathers.forEach(([length, rise, thick, color], f) => {
      const dir: V3 = [side * 0.3, -rise, 1];
      const n = Math.hypot(...dir);
      const count = Math.ceil(length / (thick * 0.8));
      for (let k = 0; k <= count; k++) {
        const t = k / count;
        const along = t * length * r;
        push(
          add(root, [
            (dir[0] / n) * along,
            (dir[1] / n) * along,
            (dir[2] / n) * along,
          ]),
          // Tapering a little toward the tip.
          r * thick * (1 - 0.35 * t),
          color,
          undefined,
          // The two upper feathers' tips shed the trail.
          k === count && f < 2 ? "wing" : undefined,
        );
      }
    });
  }
  return result;
}

function appendWearableSpheres(
  spheres: Sphere[],
  equipped: Equipped | undefined,
  cols: number,
  boomboxConfig?: BoomboxConfig,
): void {
  if (!equipped) return;

  if (equipped.face === "fangs") {
    spheres.push(...buildFangSpheres(spheres));
  }
  if (equipped.face === "ff-shades") {
    spheres.push(...buildShadesSpheres(spheres));
  }
  if (equipped.face === "fyllings-monocle") {
    spheres.push(...buildMonocleSpheres(spheres));
  }
  if (equipped.face === "sailors-starter-pack") {
    spheres.push(...buildSailorsPackSpheres(spheres));
  }
  if (equipped.face === "hipster-moustache") {
    // Its set (Streetsmart) worn in full: with a vape under it.
    const set = getItemSet("hipster-moustache");
    const vape = !!set && isSetFullyEquipped(equipped, set);
    spheres.push(...buildHipsterMoustacheSpheres(spheres, vape));
  }
  if (equipped.head === "headphones") {
    spheres.push(...buildHeadphoneSpheres(spheres));
  }
  if (equipped.head === "witch-hat") {
    spheres.push(...buildWitchHatSpheres(spheres));
  }
  if (equipped.head === "rainbow-headband") {
    spheres.push(...buildRainbowHeadbandSpheres(spheres));
  }
  if (equipped.head === "sixpence") {
    spheres.push(...buildSixpenceSpheres(spheres));
  }
  if (equipped.head === "plutus-crown") {
    spheres.push(...buildPlutusCrownSpheres(spheres));
  }
  if (equipped.head === "fabulous-fabian") {
    spheres.push(...buildFabianCapSpheres(spheres));
  }
  if (equipped.head === "fyllings-fedora") {
    spheres.push(...buildFedoraSpheres(spheres));
  }
  if (equipped.head === "guard-helm") {
    spheres.push(...buildGuardHelmSpheres(spheres));
  }
  if (equipped.head === "pepper-hair") {
    spheres.push(...buildPepperHairSpheres(spheres));
  }
  if (equipped.head === "fisherman-beanie") {
    spheres.push(...buildFishermanBeanieSpheres(spheres));
  }
  if (equipped.head === "troubadour-plume") {
    spheres.push(...buildPlumedBeretSpheres(spheres));
  }
  if (equipped.head === "groove-cap") {
    spheres.push(...buildGrooveCapSpheres(spheres));
  }
  if (equipped.head === "drumhide-helm") {
    spheres.push(...buildDrumhideHelmSpheres(spheres));
  }
  if (equipped.head === "eivinds-halo") {
    spheres.push(...buildHaloSpheres(spheres));
  }
  const shoeStyle = equipped.feet && SHOE_STYLES[equipped.feet];
  if (shoeStyle) spheres.push(...buildShoeSpheres(spheres, shoeStyle));
  const bodyBuilder = equipped.body && BODY_ITEM_BUILDERS[equipped.body];
  if (bodyBuilder) spheres.push(...bodyBuilder(spheres));

  for (const side of ["left", "right"] as const) {
    const itemId = equipped[groundSlot(side)];
    if (itemId === "boombox") {
      spheres.push(...buildBoomboxSpheres(spheres, cols, side, boomboxConfig));
    }
  }

  spheres.push(...buildHeldSpheres(spheres, equipped));

  const spirit = equipped.spirit ? floatingSpirit(equipped.spirit) : null;
  if (spirit && spheres.length > 0) {
    spheres.push(
      ...placeCompanion(
        spirit.local,
        petHoverY(spheres),
        spirit.size,
        cols,
        SPIRIT_SIDE,
        spirit.part,
      ),
    );
  }
}

/**
 * Equipable colour schemes, keyed by item id. A scheme replaces the herzie's
 * seeded body colour with a vertical gradient; the seed itself is untouched,
 * so unequipping restores the original creature.
 */
/** Colour-scheme key for Good ol' George's solid-gold body. It lives in the
 * `color` slot like a skin, but no catalog item has this id. */
export const GOLD_SCHEME_ID = "npc-gold";
/** Colour-scheme key for Nandor the Treatless, the same arrangement as
 * GOLD_SCHEME_ID. */
export const NANDOR_SCHEME_ID = "npc-nandor";
/** Colour-scheme key for Boboku's orange, the same arrangement again. */
export const BOBOKU_SCHEME_ID = "npc-boboku";
/** Colour-scheme key for Medea's pink-to-plum, the same arrangement again. */
export const MEDEA_SCHEME_ID = "npc-medea";
/** Colour-scheme key for the Tower Guard's slate, the same arrangement again. */
export const TOWER_GUARD_SCHEME_ID = "npc-tower-guard";
/** Colour-scheme key for Pip's mint green, the same arrangement again. */
export const PIP_SCHEME_ID = "npc-pip";
/** Colour-scheme key for Nakata's greys, the same arrangement again. */
export const NAKATA_SCHEME_ID = "npc-nakata";
/** Colour-scheme key for Madas's gold, creeping up him from the feet, the
 * same arrangement again. */
export const MADAS_SCHEME_ID = "npc-madas";
/** Colour-scheme key for the Lil Prince's golden hair and green coat, the
 * same arrangement again. */
export const LIL_PRINCE_SCHEME_ID = "npc-lil-prince";
/** Colour-scheme key for Pepper's red-to-crimson, the same arrangement
 * again. */
export const PEPPER_SCHEME_ID = "npc-pepper";

const COLOR_SCHEMES: Record<string, readonly string[]> = {
  prism: RAINBOW_RAMP,
  "poseidons-gift": OCEAN_RAMP,
  // Both ramps are built around a CREATURE_PALETTE entry (soft violet and
  // teal), so these two paint a herzie a colour it could already have
  // hatched with rather than introducing a new one.
  "purple-dane": VIOLET_RAMP,
  "thanks-for-all-the-fish": TEAL_RAMP,
  "pumpkin-spice": PUMPKIN_RAMP,
  // One colour, not the ramp. (The card keeps the ramp.)
  "ff-pink": [FF_PINK_RAMP[2]],
  // Black, one colour (not the ramp).
  "fyllings-black": [FYLLINGS_BLACK_RAMP[3]],
  // Milky coffee, one colour; the card keeps the foam.
  latte: [LATTE_RAMP[2]],
  // Not an item: Good ol' George's gold, applied only by the desktop's
  // Events emblem (see GOLD_SCHEME_ID). No player can equip it.
  [GOLD_SCHEME_ID]: GOLD_RAMP,
  [NANDOR_SCHEME_ID]: NANDOR_RAMP,
  [BOBOKU_SCHEME_ID]: BOBOKU_RAMP,
  [MEDEA_SCHEME_ID]: MEDEA_RAMP,
  [TOWER_GUARD_SCHEME_ID]: TOWER_GUARD_RAMP,
  [PIP_SCHEME_ID]: PIP_RAMP,
  [NAKATA_SCHEME_ID]: NAKATA_RAMP,
  [MADAS_SCHEME_ID]: MADAS_RAMP,
  [LIL_PRINCE_SCHEME_ID]: LIL_PRINCE_RAMP,
  [PEPPER_SCHEME_ID]: PEPPER_RAMP,
};

/** Skins that fill the body with water: see-through, as the translucent
 * ones are (they're among them), and the 3D view draws what the scheme
 * paints as clear glass with water in it, sloshing as the herzie moves
 * (herzieMaterial's WATER, water-physics.ts) and coloured by the scheme
 * from its surface down. The ray caster and the cards just paint the
 * colour. */
export const WATER_SKINS: ReadonlySet<string> = new Set(["poseidons-gift"]);

/** Skins that make the body see-through: the 3D view draws whatever the
 * scheme paints as tinted glass (herzieMaterial's GLASS), the eyes and
 * anything worn staying solid. The ray caster and the cards just paint the
 * colour. */
export const TRANSLUCENT_SKINS: ReadonlySet<string> = new Set([
  "ff-pink",
  ...WATER_SKINS,
]);

/** Skins woven in tweed: the 3D view lays a houndstooth over whatever the
 * scheme paints (herzieMaterial's TWEED). The ray caster and the cards just
 * paint the colour. */
export const TWEED_SKINS: ReadonlySet<string> = new Set<string>();

/** Whether this herzie's body is drawn in tweed (never a boss: its palette
 * is its own). */
export function hasTweedSkin(
  equipped?: Equipped,
  params?: CreatureParams,
): boolean {
  if (params?.bodyType === BOSS_BODY_TYPE) return false;
  return !!equipped?.color && TWEED_SKINS.has(equipped.color);
}

/** Whether this herzie's body is drawn see-through (a boss never is: its
 * palette is its own, see colorSchemeFor). */
export function hasTranslucentSkin(
  equipped?: Equipped,
  params?: CreatureParams,
): boolean {
  if (params?.bodyType === BOSS_BODY_TYPE) return false;
  return !!equipped?.color && TRANSLUCENT_SKINS.has(equipped.color);
}

/** Whether this herzie's body is filled with water (a boss's never is: its
 * palette is its own, see colorSchemeFor). */
export function hasWaterSkin(
  equipped?: Equipped,
  params?: CreatureParams,
): boolean {
  if (params?.bodyType === BOSS_BODY_TYPE) return false;
  return !!equipped?.color && WATER_SKINS.has(equipped.color);
}

/** True for spheres that a colour scheme is allowed to repaint. */
function isSchemePaintable(zone: ColorZone, hasOwnColor: boolean): boolean {
  return (
    !hasOwnColor &&
    zone !== "eye" &&
    zone !== "eye-evil" &&
    zone !== "pupil" &&
    zone !== "wearable"
  );
}

/**
 * Resolve the ramp for whatever colour scheme is equipped, if any.
 *
 * A boss always paints with VOID_RAMP and ignores equipped colour items: its
 * palette is part of what it *is*, not a skin over a seeded body colour. This
 * is also why the boss needs no entry in CREATURE_PALETTE — adding one there
 * would shift `colorIndex` for every existing seed, the same trap as bodyType.
 */
function colorSchemeFor(
  equipped?: Equipped,
  params?: CreatureParams,
): readonly string[] | undefined {
  if (params?.bodyType === BOSS_BODY_TYPE) return VOID_RAMP;
  const id = equipped?.color;
  if (!id) return undefined;
  const ramp = COLOR_SCHEMES[id];
  return ramp && ramp.length > 0 ? ramp : undefined;
}

/** The creature's spheres in world space, before rendering. Exported so tests
 * can assert on the geometry itself rather than on rendered cells. */
export function buildCreatureSpheres(
  params: CreatureParams,
  stage: number,
): Sphere[] {
  const spheres = BODY_BUILDERS[params.bodyType](params, stage);
  centerVertically(spheres);
  return spheres;
}

// --- Greedy Spirit dance hops ---
// While dancing, the spirit every so often hops along to the music, so it
// reads as alive rather than as a prop on a sine wave. A hop baked into the
// loop would recur on the exact same beat forever, which is the opposite of
// alive, so hops live in separate loop *variants* instead: identical to the
// plain dance loop except for the spirit during its hop(s). the host picks
// plain or a random variant at each loop boundary, so hops land at irregular
// times, heights and spacings. A variant only re-renders the frames its hops
// touch and shares the rest with the plain loop (see generateLoopFrames).
//
// Hops are snappy and locked to the beat: they launch as the boombox touches
// down and land on a later touchdown, sometimes chaining beat to beat.

interface SpiritHop {
  /** Frame the crouch starts on. */
  start: number;
  /** Apex height above rest, in world units (~11 terminal rows per unit). */
  height: number;
  crouch: number; // frames
  air: number; // frames
  settle: number; // frames
  /** Sideways distance covered, toward the herzie (negative = away). It is
   * kept after landing, so a variant's travels must sum to zero. Columns are
   * about twice as dense as rows (~24 per unit), so a little goes a long way. */
  travel: number;
  /** Degrees the spirit turns toward the herzie (negative = toward the
   * camera) to look where it is going, then eases back after landing. */
  turn: number;
}

interface HopOptions {
  travel?: number;
  turn?: number;
}

const HOP_CROUCH_DEPTH = 0.25; // of height
const HOP_SETTLE_DEPTH = 0.5; // of height, before the sin·(1-p) shaping

/** Boombox touchdowns — the beat — fall every DANCE_BEAT frames (390ms). */
const DANCE_BEAT = DANCE_FRAMES / (2 * DANCE.ground.cycles);

/** A dance hop that leaves the ground on beat `launchBeat` and lands `beats`
 * later, with a one-frame crouch just before the beat. `rebound` drops the
 * landing so the next hop can push straight off it. */
function danceHop(
  launchBeat: number,
  beats: number,
  height: number,
  {
    travel = 0,
    turn = 0,
    rebound = false,
  }: HopOptions & { rebound?: boolean } = {},
): SpiritHop {
  return {
    start: launchBeat * DANCE_BEAT - 1,
    height,
    crouch: 1,
    air: beats * DANCE_BEAT,
    settle: rebound ? 0 : 2,
    travel,
    turn,
  };
}

// Launches never sit on beat 0: every variant must match the plain loop on its
// first and last frame so swapping at the wrap is seamless.
const DANCE_SPIRIT_HOPS: readonly (readonly SpiritHop[])[] = [
  // Heights run higher than idle hops: the dance float already swings the
  // spirit about a row either way, and a smaller hop just disappears into it.
  [danceHop(1, 1, 0.2)],
  [danceHop(1, 2, 0.34)],
  [danceHop(2, 1, 0.24)],
  // Bouncing along: two quick hops, the second a touch higher.
  [danceHop(1, 1, 0.18, { rebound: true }), danceHop(2, 1, 0.24)],
  // Little hop, then a big one off the rebound.
  [danceHop(1, 1, 0.14, { rebound: true }), danceHop(2, 1, 0.32)],
  // Side-step: over toward the herzie on one beat, back out on the next.
  [
    danceHop(1, 1, 0.2, { travel: 0.08, turn: 10, rebound: true }),
    danceHop(2, 1, 0.2, { travel: -0.08, turn: -25 }),
  ],
];

/** Dance hop variants a host can choose between (indices 0..n-1). */
export const SPIRIT_DANCE_HOP_VARIANT_COUNT = DANCE_SPIRIT_HOPS.length;

function spiritHopsFor(
  variant: number | undefined,
): readonly SpiritHop[] | undefined {
  return variant === undefined ? undefined : DANCE_SPIRIT_HOPS[variant];
}

/** The glance leads the jump: it starts turning at least this many frames
 * before launch, and takes at least this long to ease back after landing. */
const HOP_TURN_LEAD = 3;

function hopLaunch(hop: SpiritHop): number {
  return hop.start + hop.crouch;
}

function hopLanding(hop: SpiritHop): number {
  return hopLaunch(hop) + hop.air;
}

/** First frame this hop moves anything. */
function hopFirstFrame(hop: SpiritHop): number {
  return hop.turn
    ? Math.min(hop.start, hopLaunch(hop) - HOP_TURN_LEAD)
    : hop.start;
}

/** One past the last frame this hop moves anything. Travel persists beyond
 * it, which isSpiritHopFrame accounts for by spanning the whole variant. */
function hopEndFrame(hop: SpiritHop): number {
  const release = hop.turn ? Math.max(hop.settle, HOP_TURN_LEAD) : hop.settle;
  return hopLanding(hop) + release;
}

/** Hermite ease-in-out, clamped to 0..1. */
function smoothstep(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/**
 * Height of one hop above rest at `frameIdx` (positive = up), 0 outside it.
 * Three phases, in the classic squash-and-stretch shape minus the squash
 * (spheres can't):
 *
 *   crouch  ease-in-out dip — the anticipation that sells the jump
 *   air     ballistic parabola from the crouch to rest: fast launch, slow
 *           hang at the apex, accelerating fall (gravity, not an easing)
 *   settle  the landing carries it below rest, then it springs back:
 *           sin(πp)·(1-p) starts moving downward like the fall and eases
 *           into rest with no velocity, so there is no pop on either end
 *
 * Air and settle sample mid-frame so no frame sits exactly on a boundary value.
 */
function hopHeight(frameIdx: number, hop: SpiritHop): number {
  const t = frameIdx - hop.start;
  const crouch = hop.height * HOP_CROUCH_DEPTH;
  if (t < 0 || t >= hop.crouch + hop.air + hop.settle) return 0;
  if (t < hop.crouch) {
    const p = (t + 1) / hop.crouch;
    return (-crouch * (1 - Math.cos(Math.PI * p))) / 2;
  }
  if (t < hop.crouch + hop.air) {
    const p = (t - hop.crouch + 0.5) / hop.air;
    return -crouch * (1 - p) + 4 * hop.height * p * (1 - p);
  }
  const p = (t - hop.crouch - hop.air + 0.5) / hop.settle;
  return -hop.height * HOP_SETTLE_DEPTH * Math.sin(Math.PI * p) * (1 - p);
}

/** Fraction of `hop.travel` covered by `frameIdx`. Linear through the air —
 * horizontal speed is constant in a ballistic jump, and paired with the
 * vertical parabola that traces a true arc. */
function hopTravel(frameIdx: number, hop: SpiritHop): number {
  const t = frameIdx - hopLaunch(hop);
  if (t < 0) return 0;
  if (t >= hop.air) return 1;
  return (t + 0.5) / hop.air;
}

/** 0..1 weight of `hop.turn` at `frameIdx`: eases in before launch (it looks
 * first, then jumps), holds through the air, eases out after landing. */
function hopTurn(frameIdx: number, hop: SpiritHop): number {
  const first = hopFirstFrame(hop);
  const launch = hopLaunch(hop);
  const landing = hopLanding(hop);
  const end = hopEndFrame(hop);
  if (frameIdx < first || frameIdx >= end) return 0;
  if (frameIdx < launch)
    return smoothstep((frameIdx - first + 1) / (launch - first));
  if (frameIdx < landing) return 1;
  return 1 - smoothstep((frameIdx - landing + 1) / (end - landing));
}

interface SpiritPose {
  /** World units above rest. */
  up: number;
  /** World units toward the herzie. */
  travel: number;
  /** Degrees toward the herzie. */
  turn: number;
}

function spiritPose(frameIdx: number, hops: readonly SpiritHop[]): SpiritPose {
  const pose = { up: 0, travel: 0, turn: 0 };
  for (const hop of hops) {
    pose.up += hopHeight(frameIdx, hop);
    pose.travel += hop.travel * hopTravel(frameIdx, hop);
    pose.turn += hop.turn * hopTurn(frameIdx, hop);
  }
  return pose;
}

/** Whether `frameIdx` differs from the plain dance loop in hop variant `variant`:
 * anywhere from its first hop's glance to its last hop's settle, gaps
 * included, since travel holds the spirit off its rest spot in between. */
export function isSpiritHopFrame(variant: number, frameIdx: number): boolean {
  const hops = spiritHopsFor(variant);
  if (!hops || hops.length === 0) return false;
  const first = Math.min(...hops.map(hopFirstFrame));
  const end = Math.max(...hops.map(hopEndFrame));
  return frameIdx >= first && frameIdx < end;
}

/**
 * Moves every Greedy Spirit sphere by the loop's bob plus its hop pose. The
 * turn rotates the spheres about the orb's own centre, so the eyes swing
 * round the body rather than the whole spirit orbiting. With no hops this is
 * exactly the plain bob (a zero-angle rotY is the identity).
 */
function spiritMover(
  spheres: Sphere[],
  frameIdx: number,
  hops: readonly SpiritHop[],
  bob: number,
): (s: Sphere) => Sphere {
  const pose = spiritPose(frameIdx, hops);
  let core: Sphere | undefined;
  for (const s of spheres) {
    if (s.part === "spirit" && (!core || s.radius > core.radius)) core = s;
  }
  const [cx, , cz] = core?.center ?? [0, 0, 0];
  // The herzie is centred on x = 0; the spirit sits to one side of it.
  const toward = cx < 0 ? 1 : -1;
  // Same sign convention as the placement yaw in placeCompanion.
  const yaw = (-toward * pose.turn * Math.PI) / 180;
  const dx = toward * pose.travel;
  // World +y points down the screen (the creature's feet are at maxY).
  const dy = bob - pose.up;
  return (s) => {
    const [rx, , rz] = rotY([s.center[0] - cx, 0, s.center[2] - cz], yaw);
    return {
      ...s,
      center: [cx + rx + dx, s.center[1] + dy, cz + rz] as V3,
    };
  };
}

// --- The rig ---
// A herzie's arms and legs are one sphere each, hung off a parent: the body
// at stage 3, the head before it. Every pose moves a limb by turning it about
// its joint, a point inside both the limb and its parent, so no pose can pull
// it off. Everything above the legs moves with the body or the head.

/** Which side a limb is on: −1 the creature's left (−x), 1 its right. */
const LIMB_SIDE: Record<string, -1 | 1> = {
  "arm-l": -1,
  "arm-r": 1,
  "leg-l": -1,
  "leg-r": 1,
};

/** Which side of the herzie a limb is on: −1 (−x) or 1 (+x), in creature
 * space — and so in the world's, turned by its heading, as seen from
 * behind: +1 is its left. */
export function limbSide(part: string): -1 | 1 {
  return LIMB_SIDE[part] ?? 1;
}
const isArm = (part: string) => part === "arm-l" || part === "arm-r";
const isLeg = (part: string) => part === "leg-l" || part === "leg-r";

/** How deep a shoulder sits inside the arm's parent, in arm radii. */
const SHOULDER_DEPTH = 0.3;
/** How high in the body the hips are, as a fraction of its radius below its
 * centre (y down). */
const HIP_HEIGHT = 0.35;

interface Rig {
  head: Sphere | undefined;
  body: Sphere | undefined;
  /** Each arm part's joint. */
  shoulders: Record<string, V3>;
  /** Each leg part's joint. */
  hips: Record<string, V3>;
  legs: boolean;
  /** Its arms are chains of spheres (the boss's), not one each. */
  chained: boolean;
  /** Creature-space y of its lowest point at rest: the soles, with legs. */
  floor: number;
}

function buildRig(spheres: Sphere[]): Rig {
  const head = largestPart(spheres, "head");
  const body = largestPart(spheres, "body");
  const parent = body ?? head;
  const shoulders: Record<string, V3> = {};
  const hips: Record<string, V3> = {};
  let floor = Number.NEGATIVE_INFINITY;
  for (const sp of spheres) {
    if (isSceneFixed(sp.part)) continue;
    // Held props can hang below a legless herzie; it still stands on itself.
    if (sp.part in HELD_ARM) continue;
    floor = Math.max(floor, sp.center[1] + sp.radius);
    if (isArm(sp.part) && parent) {
      // The arm sphere nearest the parent carries the shoulder (the boss's
      // arms are a chain of them).
      const prev = shoulders[sp.part];
      const d = Math.hypot(...sub(sp.center, parent.center));
      if (prev && Math.hypot(...sub(prev, parent.center)) <= d) continue;
      const depth = parent.radius - SHOULDER_DEPTH * sp.radius;
      shoulders[sp.part] = add(
        parent.center,
        scale(sub(sp.center, parent.center), depth / Math.max(d, 1e-9)),
      );
    } else if (isLeg(sp.part) && !hips[sp.part]) {
      hips[sp.part] = [
        sp.center[0],
        body ? body.center[1] + HIP_HEIGHT * body.radius : sp.center[1],
        sp.center[2],
      ];
    }
  }
  return {
    head,
    body,
    shoulders,
    hips,
    legs: Object.keys(hips).length > 0,
    chained: spheres.filter((sp) => sp.part === "arm-l").length > 1,
    floor,
  };
}

function add(a: V3, b: V3): V3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function scale(a: V3, k: number): V3 {
  return [a[0] * k, a[1] * k, a[2] * k];
}

/**
 * `p` turned about `pivot`: by `roll` in the frontal plane (x-y; positive
 * tips the top toward +x), then `pitch` in the side plane (y-z; positive
 * swings what hangs below toward the back, +z), then `yaw` about the
 * vertical (positive swings +x toward the front, −z). Creature space: y down,
 * front −z.
 */
function turnAbout(p: V3, pivot: V3, roll: number, pitch = 0, yaw = 0): V3 {
  let [x, y, z] = sub(p, pivot);
  let c = Math.cos(roll);
  let s = Math.sin(roll);
  [x, y] = [x * c - y * s, x * s + y * c];
  c = Math.cos(pitch);
  s = Math.sin(pitch);
  [y, z] = [y * c - z * s, y * s + z * c];
  c = Math.cos(yaw);
  s = Math.sin(yaw);
  [x, z] = [x * c + z * s, -x * s + z * c];
  return add(pivot, [x, y, z]);
}

/** What a spike moves with: the body (one on its flank) or the head (the
 * crest). */
function spikeOnBody(sp: Sphere, rig: Rig): boolean {
  const gap = (o: Sphere | undefined) =>
    o
      ? Math.hypot(...sub(sp.center, o.center)) - o.radius
      : Number.POSITIVE_INFINITY;
  return gap(rig.body) < gap(rig.head);
}

// --- Idle animation offsets ---

/** Each sphere's idle offset for `frameIdx`, as a delta so a pose can blend
 * it with the walk cycle (see creaturePoseOffsets). With legs, the body and
 * head breathe above feet that stay put; without, the herzie sits still on
 * the ground and only its ears and arms stir. */
function idleDeltas(spheres: Sphere[], frameIdx: number): V3[] {
  const t = frameIdx / IDLE_FRAMES;
  function wave(part: { amp: number; cycles: number }, phase: number) {
    return Math.sin(2 * Math.PI * t * part.cycles + phase) * part.amp;
  }

  const rig = buildRig(spheres);
  // A herzie without a body sits on its head, so that stays put. (The
  // boss has a body, and no legs: it breathes as it always did.)
  const bodyOff = rig.body ? wave(IDLE.body, 0) : 0;
  const headOff = rig.body ? wave(IDLE.head, 0) : 0;
  const earOff = headOff + wave(IDLE.ear, Math.PI / 4);
  const spikeOff = wave(IDLE.spike, Math.PI / 3);
  const spiritOff = wave(IDLE.spirit, Math.PI / 5);
  // The arms ride their parent, and sway about the shoulder in turn.
  const armParentOff = rig.body ? bodyOff : headOff;

  if (rig.chained) {
    // The boss, as it always breathed: each part bobs on its own, its long
    // arms in turn.
    const limb = (side: number) => wave(IDLE.limb, side === 1 ? Math.PI : 0);
    return spheres.map((s): V3 => {
      if (s.part === "spirit" || s.part === "pet") return [0, spiritOff, 0];
      if (s.part === "body") return [0, bodyOff, 0];
      if (s.part === "head" || s.part === "eye" || s.part === "pupil") {
        return [0, headOff, 0];
      }
      if (s.part === "ear") return [0, earOff - headOff, 0];
      if (s.part === "spike") return [0, spikeOff, 0];
      const side = LIMB_SIDE[s.part];
      return [0, side ? limb(side) : 0, 0];
    });
  }

  return spheres.map((s): V3 => {
    if (s.part === "spirit" || s.part === "pet") return [0, spiritOff, 0];
    if (s.part === "body") return [0, bodyOff, 0];
    if (s.part === "head" || s.part === "eye" || s.part === "pupil") {
      return [0, headOff, 0];
    }
    if (s.part === "ear") return [0, earOff, 0];
    if (s.part === "spike") {
      return [0, (spikeOnBody(s, rig) ? bodyOff : headOff) + spikeOff, 0];
    }
    const shoulder = rig.shoulders[s.part];
    if (shoulder) {
      const side = LIMB_SIDE[s.part];
      const raise = wave(IDLE.arm, side === 1 ? Math.PI : 0);
      const turned = turnAbout(s.center, shoulder, -side * raise);
      return add(sub(turned, s.center), [0, armParentOff, 0]);
    }
    return [0, 0, 0];
  });
}

// Returns a copy of the sphere list with the idle offsets applied.
function applyIdleOffsets(spheres: Sphere[], frameIdx: number): Sphere[] {
  const d = idleDeltas(spheres, frameIdx);
  return spheres.map((s, i) => ({ ...s, center: add(s.center, d[i]) }));
}

// --- Walk animation offsets ---
// One walk cycle is two steps (left, then right), as a fraction 0..1. The
// host advances it by distance covered, not by time, so the feet never
// slide. Lengths are fractions of the herzie's body scale, so they fit a
// stage 1 head as well as a stage 3 body. Creature space: front is -z, up is
// -y.

const WALK = {
  /** Stage 3: how far each leg swings forward and back about its hip
   * (radians). The body drops as the legs spread, which the grounding in
   * creaturePoseOffsets takes care of. */
  legAngle: 0.72,
  /** Stage 3: how high a foot lifts on its forward swing. */
  footLift: 0.14,
  /** Arms swing about the shoulder against the leg on their side (radians). */
  armAngle: 0.7,
  /** Stages 1-2 (no legs): one hop per step… */
  hop: 0.2,
  /** …rocking onto each side in turn (radians, about the bottom)… */
  roll: 0.08,
  /** …with ears and spikes trailing the hop by this fraction of a cycle. */
  flopLag: 0.08,
} as const;

/** Parts anchored to the scene rather than the creature: they never walk. */
const isSceneFixed = (part: string) =>
  part === "ground" || part === "spirit" || part === "pet";

/** Each sphere's walk offset at `phase` (0..1 of a cycle), as a delta. */
function walkDeltas(spheres: Sphere[], phase: number, stage: number): V3[] {
  const s = HERZIE_BODY.scale * CS;
  const theta = 2 * Math.PI * phase;
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  const rig = buildRig(spheres);
  // Arms swing forward against the leg on their side: the left back while
  // the left leg goes forward.
  const swingArm = (sp: Sphere): V3 => {
    const shoulder = rig.shoulders[sp.part];
    if (!shoulder) return [0, 0, 0];
    return sub(
      turnAbout(sp.center, shoulder, 0, 0, sin * WALK.armAngle),
      sp.center,
    );
  };

  if (rig.legs && stage >= 3) {
    return spheres.map((sp): V3 => {
      if (isSceneFixed(sp.part)) return [0, 0, 0];
      const hip = rig.hips[sp.part];
      if (hip) {
        // Right runs half a cycle behind the left: sin and cos flip sign.
        // A foot lifts while it swings forward.
        const side = LIMB_SIDE[sp.part];
        const swung = turnAbout(sp.center, hip, 0, side * sin * WALK.legAngle);
        const lift = -Math.max(0, -side * cos) * WALK.footLift * s;
        return add(sub(swung, sp.center), [0, lift, 0]);
      }
      return swingArm(sp);
    });
  }

  // No legs: a waddle. A hop per step, rocking onto alternate sides.
  const hopAt = (t: number) =>
    -Math.abs(Math.sin(2 * Math.PI * t)) * WALK.hop * s;
  const hop = hopAt(phase);
  const flop = hopAt(phase - WALK.flopLag);
  const roll = sin * WALK.roll;
  return spheres.map((sp): V3 => {
    if (isSceneFixed(sp.part)) return [0, 0, 0];
    // Rock about the bottom of the creature, so it pivots on its base.
    const [x, y] = sp.center;
    const rx = -(y - rig.floor) * roll;
    const ry = x * roll;
    const dy = sp.part === "ear" || sp.part === "spike" ? flop : hop;
    return add(swingArm(sp), [rx, dy + ry, 0]);
  });
}

/** Sitting (on a bench): the hips come forward and up off the seat, as
 * thighs would (fractions of the body scale, like WALK's)… */
const SIT = {
  hipReach: 0.28,
  hipLift: 0.05,
  /** …and each leg swings forward about its hip, a little short of
   * straight out, so the feet droop (radians). */
  legAngle: (80 * Math.PI) / 180,
} as const;

/** Each sphere's offset when seated, as a delta: legs out in front.
 * Herzies without legs just sit as they stand. */
function sitDeltas(spheres: Sphere[], stage: number): V3[] {
  const zero = spheres.map((): V3 => [0, 0, 0]);
  const rig = buildRig(spheres);
  if (stage < 3 || !rig.legs) return zero;
  const s = HERZIE_BODY.scale * CS;
  const shift: V3 = [0, -SIT.hipLift * s, -SIT.hipReach * s];
  return spheres.map((sp, i) => {
    const hip = rig.hips[sp.part];
    if (!hip) return zero[i];
    const out = turnAbout(sp.center, hip, 0, -SIT.legAngle);
    return add(sub(out, sp.center), shift);
  });
}

/**
 * A sonic cast, as fractions of its whole (castPhase 0..1): the right hand
 * draws back and in (anticipation), snaps out to the front, palm to the
 * target, at RELEASE — when the wave leaves it — holds there through a
 * little recoil (follow-through), and eases home.
 */
export const CAST = {
  /** End of the draw back. */
  drawn: 0.2,
  /** The hand is out: the wave leaves it. */
  release: 0.3,
  /** End of the hold, recoil and all. */
  held: 0.52,
  /** How far behind the shoulder the hand draws (fractions of the arm's
   * reach) and how far past its reach it thrusts. */
  draw: 0.75,
  reach: 1.45,
  /** The recoil: how far the hand gives back after the thrust. */
  recoil: 0.18,
  /** The body leans into the thrust (fractions of the body scale)… */
  lean: 0.09,
  /** …having rocked back on the draw. */
  rock: 0.04,
} as const;

const ease = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeIn = (t: number) => t * t * t;

/** The arm a herzie casts with: the one on its right as you look at its
 * back — the side a third-person camera sits over. (Creature space's +x
 * is its left from behind, once turned upright.) */
export const CAST_ARM = "arm-l";
/** Which way is outward for the casting arm, along creature x. */
const CAST_SIDE = -1;

/** How the hand moves: a sonic wave's palm thrust, a disc's throw, a
 * stick's strike, or a bare-handed jab ("punch", see PUNCH). A "bump"
 * moves no hand: the whole herzie lunges into what's in front of it (see
 * BUMP). A "slam" brings its stick down on the ground from overhead, on a
 * timeline of its own (see SLAM): a Percussionist's Rimshot. A "hush"
 * draws its lute in close and sweeps it out wide, both arms flung open on
 * the burst, on its own timeline too (see HUSH): a Bard's Silencio. */
export type CastStyle =
  | "cast"
  | "throw"
  | "strike"
  | "punch"
  | "bump"
  | "slam"
  | "hush";

/**
 * A disc thrown backhand, like a frisbee, on CAST's timeline (so it leaves
 * the hand at CAST.release just the same): the hand crosses in front of the
 * chest (the wind-up), whips out across to the front and its own side as it
 * lets go, carries on round past it (the follow-through) and comes home.
 */
export const THROW = {
  /** How far the hand tucks in at the wind-up, and reaches as it lets go
   * and follows through (arm lengths). */
  tuck: 0.8,
  reach: 1.4,
  follow: 1.25,
  /** The flick's snap back, just after the release. */
  recoil: 0.1,
} as const;

/** Where the casting hand is, `phase` through a cast aimed `pitch` above
 * level, as a direction from the shoulder (creature space: y down, front
 * −z) and how far along it, in arm lengths. `arm` is the arm that casts
 * (CAST_ARM unless it's throwing with its other hand); `style`, how. */
export function castHand(
  phase: number,
  pitch = 0,
  arm: string = CAST_ARM,
  style: CastStyle = "cast",
): { dir: V3; reach: number } {
  const hand =
    style === "throw"
      ? throwHandOutward(phase, pitch)
      : style === "strike"
        ? strikeHandOutward(phase, pitch)
        : style === "punch"
          ? punchHandOutward(phase, pitch)
          : style === "slam"
            ? slamHandOutward(phase)
            : style === "hush"
              ? hushArm(
                  phase,
                  HUSH.close,
                  HUSH.closeReach,
                  HUSH.wide,
                  HUSH.wideReach,
                )
              : castHandOutward(phase, pitch);
  hand.dir[0] *= LIMB_SIDE[arm] ?? CAST_SIDE;
  return hand;
}

/**
 * A bare-handed jab, on CAST's timeline (it lands at CAST.release): the
 * fist chambers back by its own side, shoots straight out toward the
 * middle of the chest's front (a straight punch, not a palm off to the
 * side), snaps back a touch and comes home. The body turns into it with a
 * deeper lean than a cast's (see castDeltas).
 */
export const PUNCH = {
  /** How far the fist pulls in at the chamber, and reaches at the blow
   * (arm lengths). */
  chamber: 0.75,
  reach: 1.65,
  /** The snap back off the blow. */
  snap: 0.18,
  /** The body's lean into it (fractions of the body scale). */
  lean: 0.16,
} as const;

/** castHand's punch, for an arm on the +x side. */
function punchHandOutward(
  phase: number,
  pitch: number,
): { dir: V3; reach: number } {
  const mix = (a: V3, b: V3, t: number): V3 =>
    norm(add(scale(a, 1 - t), scale(b, t)));
  const rest: V3 = [1, 0, 0];
  // Chambered: by its side, elbow back.
  const chambered: V3 = norm([0.55, 0.1, 0.75]);
  // The blow: straight ahead, a little in toward the middle.
  const front: V3 = norm([0.1, -Math.sin(pitch) - 0.05, -Math.cos(pitch)]);
  if (phase < CAST.drawn) {
    const t = easeOut(phase / CAST.drawn);
    return {
      dir: mix(rest, chambered, t),
      reach: 1 + (PUNCH.chamber - 1) * t,
    };
  }
  if (phase < CAST.release) {
    const t = easeIn((phase - CAST.drawn) / (CAST.release - CAST.drawn));
    return {
      dir: mix(chambered, front, t),
      reach: PUNCH.chamber + (PUNCH.reach - PUNCH.chamber) * t,
    };
  }
  if (phase < CAST.held) {
    const t = (phase - CAST.release) / (CAST.held - CAST.release);
    const snap = Math.sin(Math.min(1, t * 2) * Math.PI) * PUNCH.snap;
    return { dir: front, reach: PUNCH.reach - snap };
  }
  const t = ease(CAST.held, 1, phase);
  return {
    dir: mix(front, rest, t),
    reach: PUNCH.reach + (1 - PUNCH.reach) * t,
  };
}

/** castHand's throw, for an arm on the +x side. */
function throwHandOutward(
  phase: number,
  pitch: number,
): { dir: V3; reach: number } {
  const mix = (a: V3, b: V3, t: number): V3 =>
    norm(add(scale(a, 1 - t), scale(b, t)));
  const rest: V3 = [1, 0, 0];
  // Wound up across the chest, a little low: the disc held flat by the
  // other shoulder.
  const tucked: V3 = [-0.55, 0.12, -0.8];
  // Let go out front, a touch to its own side, along the aim.
  const front: V3 = norm([0.3, -Math.sin(pitch) - 0.05, -Math.cos(pitch)]);
  // Carried round past it, out to the side.
  const after: V3 = norm([0.9, -Math.sin(pitch) * 0.5, -0.45]);
  if (phase < CAST.drawn) {
    const t = easeOut(phase / CAST.drawn);
    return { dir: mix(rest, tucked, t), reach: 1 + (THROW.tuck - 1) * t };
  }
  if (phase < CAST.release) {
    const t = easeIn((phase - CAST.drawn) / (CAST.release - CAST.drawn));
    return {
      dir: mix(tucked, front, t),
      reach: THROW.tuck + (THROW.reach - THROW.tuck) * t,
    };
  }
  if (phase < CAST.held) {
    const t = (phase - CAST.release) / (CAST.held - CAST.release);
    const give = Math.sin(Math.min(1, t * 2) * Math.PI) * THROW.recoil;
    return {
      dir: mix(front, after, easeOut(t)),
      reach: THROW.reach + (THROW.follow - THROW.reach) * t - give,
    };
  }
  const t = ease(CAST.held, 1, phase);
  return {
    dir: mix(after, rest, t),
    reach: THROW.follow + (1 - THROW.follow) * t,
  };
}

/**
 * A stick's strike, on CAST's timeline (it lands at CAST.release): a
 * forehand sweep, nearly level at the chest — the way a third-person camera
 * behind the herzie sees a swing best. The hand cocks out and back by its
 * own shoulder (the wind-up), sweeps round to the front as it lands and
 * comes home. A herzie's arm is too short to cross its body, so the wrist
 * carries the sweep on (see heldSwing): cocked back on the wind-up, it
 * whips the stick through, and rolls it over across the front after —
 * a drummer's wrist.
 */
export const STRIKE = {
  /** Which way the hand points, about the shoulder, at the wind-up, the
   * blow and the end of the follow-through: radians round from straight
   * ahead toward its own side (negative: across the body), and above level
   * (negative: below). */
  wound: { yaw: 2.1, rise: 0.3 },
  struck: { yaw: 0.25, rise: 0.05 },
  follow: { yaw: 0.35, rise: -0.1 },
  /** How far the hand reaches at each (arm lengths). */
  windReach: 1.05,
  reach: 1.4,
  followReach: 1.3,
  /** The stick, in the hand: raised this much off the arm's line… */
  wrist: 0.3,
  /** …and turned round from it, across the body (radians; negative: back
   * behind the arm), at the wind-up, the blow and the end of the
   * follow-through. */
  cock: -0.55,
  whip: 0.2,
  roll: 1.25,
} as const;

/** How far the wrist turns the stick round from the arm's line, `phase`
 * through a strike (see STRIKE's cock, whip and roll). */
export function strikeWrist(phase: number): number {
  const { cock, whip, roll } = STRIKE;
  if (phase < CAST.drawn) return cock * easeOut(phase / CAST.drawn);
  if (phase < CAST.release) {
    const t = easeIn((phase - CAST.drawn) / (CAST.release - CAST.drawn));
    return cock + (whip - cock) * t;
  }
  if (phase < CAST.held) {
    const t = easeOut((phase - CAST.release) / (CAST.held - CAST.release));
    return whip + (roll - whip) * t;
  }
  return roll * (1 - ease(CAST.held, 1, phase));
}

/** A direction about the shoulder, for an arm on the +x side: `yaw` round
 * from straight ahead (−z) toward +x, `rise` above level (y is down). */
function swingDir(yaw: number, rise: number): V3 {
  const c = Math.cos(rise);
  return [Math.sin(yaw) * c, -Math.sin(rise), -Math.cos(yaw) * c];
}

/** castHand's strike, for an arm on the +x side. The hand goes round the
 * shoulder by its yaw, so the sweep keeps its reach rather than cutting
 * in toward the chest. */
function strikeHandOutward(
  phase: number,
  pitch: number,
): { dir: V3; reach: number } {
  const { wound, struck, follow } = STRIKE;
  const at = (
    a: { yaw: number; rise: number },
    b: { yaw: number; rise: number },
    t: number,
    lift = 0,
  ) =>
    swingDir(
      a.yaw + (b.yaw - a.yaw) * t,
      a.rise + (b.rise - a.rise) * t + lift,
    );
  // The blow follows the aim up or down; the sweep either side of it,
  // halfway.
  const aim = { yaw: struck.yaw, rise: struck.rise + pitch };
  if (phase < CAST.drawn) {
    const t = easeOut(phase / CAST.drawn);
    const rest: V3 = [1, 0, 0];
    const cocked = swingDir(wound.yaw, wound.rise + pitch * 0.5);
    return {
      dir: norm(add(scale(rest, 1 - t), scale(cocked, t))),
      reach: 1 + (STRIKE.windReach - 1) * t,
    };
  }
  if (phase < CAST.release) {
    const t = easeIn((phase - CAST.drawn) / (CAST.release - CAST.drawn));
    return {
      dir: at({ ...wound, rise: wound.rise + pitch * 0.5 }, aim, t),
      reach: STRIKE.windReach + (STRIKE.reach - STRIKE.windReach) * t,
    };
  }
  if (phase < CAST.held) {
    // Still fast off the blow, slowing as it runs out.
    const t = easeOut((phase - CAST.release) / (CAST.held - CAST.release));
    return {
      dir: at(aim, { ...follow, rise: follow.rise + pitch * 0.5 }, t),
      reach: STRIKE.reach + (STRIKE.followReach - STRIKE.reach) * t,
    };
  }
  const t = ease(CAST.held, 1, phase);
  const after = swingDir(follow.yaw, follow.rise + pitch * 0.5);
  return {
    dir: norm(add(scale(after, 1 - t), scale([1, 0, 0], t))),
    reach: STRIKE.followReach + (1 - STRIKE.followReach) * t,
  };
}

/** A strike's hold on its stick: the arm swinging, and how much (see
 * heldPoses). */
export interface HeldSwing {
  arm: string;
  weight: number;
  /** How far the wrist turns the stick across the body (see strikeWrist). */
  wrist: number;
  /** Which way the stick is tipped off the arm's line (creature space: y
   * down, front −z); a strike's is raised a little (STRIKE.wrist), a
   * slam's goes from back over the head to down at the ground. */
  bend?: V3;
}

/** The strike in `pose`, if one's under way. */
export function heldSwing(
  pose: Pick<CreatureMotion, "castPhase" | "castStyle" | "castArm">,
): HeldSwing | undefined {
  if (pose.castPhase === undefined) return;
  if (pose.castStyle === "slam")
    return {
      arm: pose.castArm ?? CAST_ARM,
      weight: castWeight(pose.castPhase, "slam"),
      wrist: 0,
      bend: slamBend(pose.castPhase),
    };
  if (pose.castStyle !== "strike") return;
  return {
    arm: pose.castArm ?? CAST_ARM,
    weight: castWeight(pose.castPhase),
    wrist: strikeWrist(pose.castPhase),
  };
}

/**
 * A ground slam (Rimshot), as fractions of its own timeline (SLAM_SECONDS;
 * it lands at `release`): the classic anticipation, action and follow-
 * through. It crouches as the stick goes up over its head and back
 * (`raised`), holds it there trembling with the charge (`hold`), springs a
 * little up on its toes (`hop`), then whips it down at the ground in front
 * of it, fast (`release`: contact), stays planted on it through the
 * impact (`planted`) and comes back up.
 */
export const SLAM = {
  raised: 0.42,
  hold: 0.57,
  hop: 0.655,
  /** Contact: 0.8 s into a 1.15 s slam. */
  release: 0.8 / 1.15,
  planted: 0.8,
  /** Where the hand is, about the shoulder (creature space, an arm on the
   * +x side): high over the head and a little back, then down at the
   * ground ahead. How far it reaches at each (arm lengths). */
  // Up and out to its side, past its head: a herzie's head is most of
  // it, so straight up would hide the stick behind it from the camera.
  overhead: [0.62, -0.82, 0.18] as V3,
  ground: [0.38, 0.72, -0.58] as V3,
  overReach: 2.3,
  groundReach: 2.1,
  /** The stick off the arm's line: back over the head on the wind-up,
   * down at the ground at the blow. */
  bendBack: [0, -0.7, 0.35] as V3,
  bendDown: [0, 0.45, -0.35] as V3,
  /** The tremble while it's held up (fractions of a hand direction). */
  tremble: 0.035,
  /** The body: rocked back on the wind-up, thrown forward into the blow
   * (fractions of the body scale). */
  rock: 0.09,
  lunge: 0.24,
} as const;

/** castHand's slam, for an arm on the +x side. */
function slamHandOutward(phase: number): { dir: V3; reach: number } {
  const rest: V3 = [1, 0, 0];
  const over = norm(SLAM.overhead);
  const ground = norm(SLAM.ground);
  const mix = (a: V3, b: V3, t: number): V3 =>
    norm(add(scale(a, 1 - t), scale(b, t)));
  if (phase < SLAM.raised) {
    const t = easeOut(phase / SLAM.raised);
    return { dir: mix(rest, over, t), reach: 1 + (SLAM.overReach - 1) * t };
  }
  if (phase < SLAM.hop) {
    // Held up, trembling with the charge, and climbing a touch higher as
    // it rises on its toes.
    const u = (phase - SLAM.raised) / (SLAM.hop - SLAM.raised);
    const shake = Math.sin(phase * 260) * SLAM.tremble * ease(0, 0.4, u);
    return {
      dir: norm(add(over, [shake, -0.08 * u, 0.06 * u])),
      reach: SLAM.overReach + 0.05 * u,
    };
  }
  if (phase < SLAM.release) {
    const t = easeIn((phase - SLAM.hop) / (SLAM.release - SLAM.hop));
    return {
      dir: mix(over, ground, t),
      reach: SLAM.overReach + (SLAM.groundReach - SLAM.overReach) * t,
    };
  }
  if (phase < SLAM.planted) return { dir: ground, reach: SLAM.groundReach };
  const t = ease(SLAM.planted, 1, phase);
  return {
    dir: mix(ground, rest, t),
    reach: SLAM.groundReach + (1 - SLAM.groundReach) * t,
  };
}

/** The slam's stick, tipped off its arm's line at `phase` (see SLAM). */
export function slamBend(phase: number): V3 {
  const mix = (a: V3, b: V3, t: number): V3 =>
    add(scale(a, 1 - t), scale(b, t));
  const lifted: V3 = [0, -STRIKE.wrist, 0];
  if (phase < SLAM.raised)
    return mix(lifted, SLAM.bendBack, easeOut(phase / SLAM.raised));
  if (phase < SLAM.hop) return SLAM.bendBack;
  if (phase < SLAM.release)
    return mix(
      SLAM.bendBack,
      SLAM.bendDown,
      easeIn((phase - SLAM.hop) / (SLAM.release - SLAM.hop)),
    );
  if (phase < SLAM.planted) return SLAM.bendDown;
  return mix(SLAM.bendDown, lifted, ease(SLAM.planted, 1, phase));
}

/** How far the whole body leans at `phase` through a slam, forward
 * positive (fractions of the body scale): back on the wind-up, thrown
 * forward into the blow, easing back after. */
export function slamLean(phase: number): number {
  if (phase < SLAM.hop) return -SLAM.rock * ease(0, SLAM.raised, phase);
  if (phase < SLAM.release) {
    const t = easeIn((phase - SLAM.hop) / (SLAM.release - SLAM.hop));
    return -SLAM.rock + (SLAM.rock + SLAM.lunge) * t;
  }
  if (phase < SLAM.planted) return SLAM.lunge;
  return SLAM.lunge * (1 - ease(SLAM.planted, 1, phase));
}

/**
 * The whole body through a slam, for the host to apply (HerzieModel's
 * body layer): how high it hops (world units) and how squashed (positive)
 * or stretched (negative). It sinks into a crouch as the stick goes up,
 * stretches up onto its toes, and lands the blow with a deep squash that
 * springs back.
 */
export function slamBody(phase: number): { lift: number; squash: number } {
  if (phase < SLAM.hold)
    return { lift: 0, squash: 0.09 * ease(0.05, SLAM.raised, phase) };
  if (phase < SLAM.release) {
    const u = (phase - SLAM.hold) / (SLAM.release - SLAM.hold);
    // Up off the crouch, highest just as the stick starts down, and back
    // to the ground on the blow.
    const lift = 0.22 * Math.sin(Math.min(1, u * 1.15) * Math.PI);
    return { lift: Math.max(0, lift), squash: 0.09 * (1 - u * 3) };
  }
  // The blow: a deep squash, springing back with a little wobble.
  const u = (phase - SLAM.release) / (1 - SLAM.release);
  const k = Math.exp(-u * 5);
  return { lift: 0, squash: 0.2 * k * Math.cos(u * 9) };
}

/**
 * A hush (Silencio), as fractions of its own timeline (HUSH_SECONDS; it
 * bursts at `release`): the lute drawn in close to the chest, the other
 * hand cupped over it, the herzie hunched over it as if holding a breath
 * (`drawn`, held to `gather`), then both arms swept out wide and the body
 * opened up, fast, the lute flung out to its side on the burst
 * (`release`), held open a beat (`held`) and home.
 */
export const HUSH = {
  drawn: 0.22,
  gather: 0.42,
  /** The burst: 0.5 s into a 0.85 s hush. */
  release: 0.5 / 0.85,
  held: 0.78,
  /** Where the lute's hand is, about the shoulder (creature space, an arm
   * on the +x side): in close before the chest, then out wide to its
   * side; how far it reaches at each (arm lengths). */
  close: [-0.1, 0.25, -0.95] as V3,
  wide: [0.9, -0.3, -0.3] as V3,
  closeReach: 0.85,
  wideReach: 1.7,
  /** The other hand: cupped in over the lute, then flung open as wide. */
  cupped: [-0.25, 0.1, -0.95] as V3,
  opened: [0.85, -0.4, -0.2] as V3,
  openReach: 1.3,
  /** The body: hunched over the lute, then thrown open on the burst
   * (fractions of the body scale). */
  hunch: 0.08,
  open: 0.07,
} as const;

/** A hush's arm (for an arm on the +x side) going from rest in to `close`
 * at `closeReach` and out to `wide` at `wideReach`, `phase` through it. */
function hushArm(
  phase: number,
  close: V3,
  closeReach: number,
  wide: V3,
  wideReach: number,
): { dir: V3; reach: number } {
  const rest: V3 = [1, 0, 0];
  const c = norm(close);
  const w = norm(wide);
  const mix = (a: V3, b: V3, t: number): V3 =>
    norm(add(scale(a, 1 - t), scale(b, t)));
  if (phase < HUSH.drawn) {
    const t = easeOut(phase / HUSH.drawn);
    return { dir: mix(rest, c, t), reach: 1 + (closeReach - 1) * t };
  }
  if (phase < HUSH.gather) {
    // Held in, drawing a touch closer as the breath is held.
    const u = (phase - HUSH.drawn) / (HUSH.gather - HUSH.drawn);
    return { dir: c, reach: closeReach - 0.08 * ease(0, 1, u) };
  }
  if (phase < HUSH.release) {
    const t = easeIn((phase - HUSH.gather) / (HUSH.release - HUSH.gather));
    return {
      dir: mix(c, w, t),
      reach: closeReach - 0.08 + (wideReach - closeReach + 0.08) * t,
    };
  }
  if (phase < HUSH.held) {
    // A small give off the burst, then steady.
    const t = (phase - HUSH.release) / (HUSH.held - HUSH.release);
    return {
      dir: w,
      reach: wideReach - Math.sin(Math.min(1, t * 2) * Math.PI) * 0.12,
    };
  }
  const t = ease(HUSH.held, 1, phase);
  return { dir: mix(w, rest, t), reach: wideReach + (1 - wideReach) * t };
}

/** How far the whole body leans at `phase` through a hush, forward
 * positive (fractions of the body scale): hunched over the lute, thrown
 * open (back) on the burst, easing upright after. */
export function hushLean(phase: number): number {
  if (phase < HUSH.gather) return HUSH.hunch * ease(0, HUSH.drawn, phase);
  if (phase < HUSH.release) {
    const t = easeIn((phase - HUSH.gather) / (HUSH.release - HUSH.gather));
    return HUSH.hunch - (HUSH.hunch + HUSH.open) * t;
  }
  if (phase < HUSH.held) return -HUSH.open;
  return -HUSH.open * (1 - ease(HUSH.held, 1, phase));
}

/** The whole body through a hush, as slamBody: a small crouch as it draws
 * the lute in, stretching up off it into the burst, and settling with a
 * little wobble. */
export function hushBody(phase: number): { lift: number; squash: number } {
  if (phase < HUSH.gather)
    return { lift: 0, squash: 0.08 * ease(0.02, HUSH.drawn, phase) };
  if (phase < HUSH.release) {
    const u = (phase - HUSH.gather) / (HUSH.release - HUSH.gather);
    return {
      lift: 0.06 * Math.sin(u * Math.PI * 0.5),
      squash: 0.08 - 0.18 * easeIn(u),
    };
  }
  const u = (phase - HUSH.release) / (1 - HUSH.release);
  const k = Math.exp(-u * 5);
  return { lift: 0.06 * k, squash: -0.1 * k * Math.cos(u * 8) };
}

/** A body bump, on CAST's timeline: it rears back on the wind-up, hops
 * forward to hit at CAST.release, and settles back where it stood
 * (fractions of the body scale). */
export const BUMP = {
  rear: 0.12,
  lunge: 0.55,
  hop: 0.14,
} as const;

/** How far forward (and up) a bump has carried the herzie at `phase`, in
 * body scales: [up, forward]. */
function bumpOffset(phase: number): [number, number] {
  if (phase < CAST.drawn) {
    return [0, -BUMP.rear * easeOut(phase / CAST.drawn)];
  }
  if (phase < CAST.release) {
    const t = easeIn((phase - CAST.drawn) / (CAST.release - CAST.drawn));
    return [
      BUMP.hop * Math.sin(t * Math.PI),
      -BUMP.rear + (BUMP.lunge + BUMP.rear) * t,
    ];
  }
  return [0, BUMP.lunge * (1 - ease(CAST.release, 1, phase))];
}

/** How long a catch's jolt takes, in seconds. */
export const CATCH_SECONDS = 0.2;

/** The catching arm's jolt, `phase` 0..1 through a catch, as a share of
 * the arm's radius: knocked back (creature +z) and down by the disc coming
 * home, quickly, then easing back. */
function catchJolt(phase: number): V3 {
  const p = Math.min(1, Math.max(0, phase));
  const k = Math.sin(Math.sqrt(p) * Math.PI) * (1 - p * 0.3);
  return [0, 0.25 * k, 0.6 * k];
}

/** castHand, for an arm on the +x side. */
function castHandOutward(
  phase: number,
  pitch: number,
): { dir: V3; reach: number } {
  const back: V3 = [0.55, 0.15, 0.82];
  // Out front and a little to its side, palm to the target: clear of the
  // body, so it reads from behind (where the camera is) as well as from
  // the front.
  const front: V3 = [0.42, -Math.sin(pitch) - 0.12, -Math.cos(pitch)];
  const mix = (a: V3, b: V3, t: number): V3 => {
    const v = add(scale(a, 1 - t), scale(b, t));
    return scale(v, 1 / Math.max(1e-9, Math.hypot(...v)));
  };
  if (phase < CAST.drawn) {
    const t = easeOut(phase / CAST.drawn);
    return { dir: mix([1, 0, 0], back, t), reach: 1 + (CAST.draw - 1) * t };
  }
  if (phase < CAST.release) {
    const t = easeIn((phase - CAST.drawn) / (CAST.release - CAST.drawn));
    return {
      dir: mix(back, front, t),
      reach: CAST.draw + (CAST.reach - CAST.draw) * t,
    };
  }
  if (phase < CAST.held) {
    // A quick give, then steady.
    const t = (phase - CAST.release) / (CAST.held - CAST.release);
    const give = Math.sin(Math.min(1, t * 2) * Math.PI) * CAST.recoil;
    return { dir: front, reach: CAST.reach - give };
  }
  const t = ease(CAST.held, 1, phase);
  return {
    dir: mix(front, [1, 0, 0], t),
    reach: CAST.reach + (1 - CAST.reach) * t,
  };
}

/** How much a cast takes over the pose at `phase`: in quickly, out as the
 * hand comes home, so it blends with the walk either side. */
export function castWeight(phase: number, style?: CastStyle): number {
  // A slam stays planted through its impact before letting go.
  if (style === "slam")
    return ease(0, 0.05, phase) * (1 - ease(0.86, 1, phase));
  // A hush holds its arms open past its burst, then lets go.
  if (style === "hush")
    return ease(0, 0.05, phase) * (1 - ease(0.84, 1, phase));
  return ease(0, 0.06, phase) * (1 - ease(0.75, 1, phase));
}

/** Each sphere's offset at `phase` through a cast, as a delta from rest:
 * the right arm, and a lean of everything with it. */
function castDeltas(
  spheres: Sphere[],
  phase: number,
  pitch: number,
  arm: string = CAST_ARM,
  style: CastStyle = "cast",
): V3[] {
  const rig = buildRig(spheres);
  const s = HERZIE_BODY.scale * CS;
  if (style === "bump") {
    // Everything but the legs (which stay planted, so it reads as a lunge
    // off them) goes with it.
    const [up, forward] = bumpOffset(phase);
    return spheres.map(
      (sp): V3 =>
        isSceneFixed(sp.part) || isLeg(sp.part)
          ? [0, 0, 0]
          : [0, -up * s, -forward * s],
    );
  }
  // Back on the draw, into the thrust, settling after (deeper for a
  // punch: the body goes with the fist; a slam's and a hush's have their
  // own timing).
  const into = style === "punch" ? PUNCH.lean : CAST.lean;
  const lean =
    style === "slam"
      ? slamLean(phase)
      : style === "hush"
        ? hushLean(phase)
        : phase < CAST.release
          ? -CAST.rock * ease(0, CAST.drawn, phase) +
            (CAST.rock + into) *
              easeIn(
                Math.max(0, phase - CAST.drawn) / (CAST.release - CAST.drawn),
              )
          : into * (1 - ease(CAST.release, 1, phase));
  const shoulder = rig.shoulders[arm];
  const hand = castHand(phase, pitch, arm, style);
  // A slam's other arm goes up too, for balance, and flings out on the
  // blow; a hush's cups the lute, then flings open with it.
  const other = style === "slam" || style === "hush" ? otherArm(arm) : null;
  const otherShoulder = other ? rig.shoulders[other] : undefined;
  return spheres.map((sp): V3 => {
    if (isSceneFixed(sp.part) || isLeg(sp.part)) return [0, 0, 0];
    const leaning: V3 = [0, 0, -lean * s];
    if (other && sp.part === other && otherShoulder) {
      const length = Math.hypot(...sub(sp.center, otherShoulder));
      const free =
        style === "hush"
          ? hushArm(phase, HUSH.cupped, 1, HUSH.opened, HUSH.openReach)
          : { dir: slamFreeArm(phase), reach: 1 };
      free.dir[0] *= LIMB_SIDE[other] ?? -CAST_SIDE;
      const at = add(otherShoulder, scale(free.dir, length * free.reach));
      return add(sub(at, sp.center), leaning);
    }
    if (sp.part !== arm || !shoulder) return leaning;
    const length = Math.hypot(...sub(sp.center, shoulder));
    const at = add(shoulder, scale(hand.dir, length * hand.reach));
    return add(sub(at, sp.center), leaning);
  });
}

/** The arm on the other side from `arm`. */
function otherArm(arm: string): string {
  return arm === "arm-l" ? "arm-r" : "arm-l";
}

/** A slam's free arm (for an arm on the +x side): out and up for balance
 * on the wind-up, flung out and back on the blow, home after. */
function slamFreeArm(phase: number): V3 {
  const rest: V3 = [1, 0, 0];
  const up = norm([0.75, -0.65, 0.1]);
  const flung = norm([0.85, -0.2, 0.5]);
  const mix = (a: V3, b: V3, t: number): V3 =>
    norm(add(scale(a, 1 - t), scale(b, t)));
  if (phase < SLAM.hop)
    return mix(rest, up, easeOut(Math.min(1, phase / SLAM.raised)));
  if (phase < SLAM.planted)
    return mix(up, flung, ease(SLAM.hop, SLAM.release, phase));
  return mix(flung, rest, ease(SLAM.planted, 1, phase));
}

/** The arm a herzie waves with: the one it doesn't cast with, so a wave
 * and a cast can share a moment. */
export const WAVE_ARM = "arm-r";
/** How far the waving hand reaches from its shoulder (arm lengths). */
const WAVE_REACH = 1.9;
/** How many times the hand swings to and fro in a wave, over which part of
 * it (phase 0..1). */
const WAVE_SWINGS = 3;
const WAVE_SWING_FROM = 0.12;
const WAVE_SWING_SPAN = 0.74;
/** One swing of the hand, in wave phase. */
export const WAVE_SWING_PHASE = WAVE_SWING_SPAN / WAVE_SWINGS;
/** Where in a wave (phase) the arm is all the way up and the weight all
 * shifted, before it comes down: anywhere in here, going back a whole
 * swing looks the same, which is how a wave is carried on. */
export const WAVE_HOLD = { from: 0.22, to: 0.8 } as const;

/** The hand's to-and-fro at `phase` through a wave, −1..1. */
function waveSwing(phase: number): number {
  return Math.sin(
    (Math.max(0, phase - WAVE_SWING_FROM) / WAVE_SWING_SPAN) *
      WAVE_SWINGS *
      Math.PI *
      2,
  );
}

/** How much a wave takes over its arm at `phase` (0..1): up quickly, held
 * through the swings, down at the end. */
export function waveWeight(phase: number): number {
  return ease(0, 0.16, phase) * (1 - ease(0.82, 1, phase));
}

/** The waving arm's offsets at `phase` through a wave, as deltas from
 * rest: raised up and out from its shoulder, the hand swinging side to
 * side over its head. Every other part stays put (zero). */
function waveDeltas(spheres: Sphere[], phase: number, arm: string): V3[] {
  const rig = buildRig(spheres);
  const shoulder = rig.shoulders[arm];
  const side = LIMB_SIDE[arm] ?? 1;
  // In time with the weight: swinging only once it's up.
  const swing = waveSwing(phase);
  // Creature space: y down, front −z. Up and out, a little forward, and
  // stretched past its rest length so the hand clears a big head.
  const dir = norm([side * (0.5 + 0.4 * swing), -1, -0.2]);
  return spheres.map((sp): V3 => {
    if (sp.part !== arm || !shoulder) return [0, 0, 0];
    const length = Math.hypot(...sub(sp.center, shoulder));
    const at = add(shoulder, scale(dir, length * WAVE_REACH));
    return sub(at, sp.center);
  });
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The emotes (besides the wave) posed here; the model times them. */
export type PoseEmote = "cheer" | "micdrop";

/** Where in a mic drop (phase 0..1) the mic leaves the hand. */
export const MIC_DROP_RELEASE = 0.6;

/** How much an emote takes over its arms at `phase`: up, held, down. */
export function emoteArmWeight(kind: PoseEmote, phase: number): number {
  if (kind === "cheer")
    return ease(0, 0.18, phase) * (1 - ease(0.84, 1, phase));
  if (kind === "micdrop")
    return ease(0, 0.2, phase) * (1 - ease(0.74, 0.94, phase));
  return 0;
}

/** The arms an emote takes over. */
function emoteArms(kind: PoseEmote, arm: string): readonly string[] {
  return kind === "cheer"
    ? ["arm-l", "arm-r"]
    : kind === "micdrop"
      ? [arm]
      : [];
}

/**
 * The arms of a cheer (both thrown up, pumping) or a mic drop (one hand
 * brought up in front of the face to hold the mic out, then opened wide to
 * let it go), as deltas from rest. Every other part stays put.
 */
function emoteArmDeltas(
  spheres: Sphere[],
  kind: PoseEmote,
  phase: number,
  micArm: string,
): V3[] {
  const rig = buildRig(spheres);
  const arms = emoteArms(kind, micArm);
  return spheres.map((sp): V3 => {
    const shoulder = rig.shoulders[sp.part];
    if (!shoulder || !arms.includes(sp.part)) return [0, 0, 0];
    const side = LIMB_SIDE[sp.part] ?? 1;
    let dir: V3;
    let reach: number;
    if (kind === "cheer") {
      // One pump a hop: out and up at the top of each of the three.
      const u = Math.min(1, Math.max(0, (phase - 0.1) / 0.8));
      const pump = 2 * Math.sin(Math.PI * ((u * 3) % 1)) - 1;
      dir = norm([side * (0.5 + 0.18 * pump), -1, -0.15]);
      reach = WAVE_REACH + 0.1 * pump;
    } else {
      // Straight out to the side, level with the shoulder.
      const held: V3 = norm([side * 1, -0.1, -0.2]);
      const open: V3 = norm([side * 1, 0.12, -0.2]);
      const rest = norm([side * 0.3, 1, 0]);
      const hold = ease(0.1, 0.26, phase);
      const letGo = ease(
        MIC_DROP_RELEASE - 0.02,
        MIC_DROP_RELEASE + 0.06,
        phase,
      );
      const home = ease(0.7, 0.94, phase);
      const raised = norm(add(scale(rest, 1 - hold), scale(held, hold)));
      const flung = norm(add(scale(raised, 1 - letGo), scale(open, letGo)));
      dir = norm(add(scale(flung, 1 - home), scale(rest, home)));
      reach = lerp(1, 1.85, hold);
    }
    const length = Math.hypot(...sub(sp.center, shoulder));
    return sub(add(shoulder, scale(dir, length * reach)), sp.center);
  });
}

/** A herzie with legs waves standing on one: it leans over the leg
 * opposite the waving arm and lifts the other off the ground. */
const WAVE_TILT = {
  /** How far it leans over the planted foot (radians)… */
  lean: 0.21,
  /** …rocking a little more and less in time with the hand. */
  sway: 0.035,
  /** How far the free leg swings out about its hip, and back (radians). */
  kick: 0.36,
  kickBack: 0.12,
} as const;

/** How much of the lean is on at `phase` (0..1 through a wave): it shifts
 * its weight as the arm goes up, and back down just after the arm. */
function waveTiltWeight(phase: number): number {
  return (
    ease(0.03, WAVE_HOLD.from, phase) * (1 - ease(WAVE_HOLD.to, 0.98, phase))
  );
}

/**
 * `offsets` (a waving herzie's pose) leaned onto one leg: the whole herzie
 * turned about the sole of the leg opposite `arm`, the top toward that
 * side, so the other foot lifts as the herzie tips — and that leg swings
 * out a little. Scaled by `weight` (0: standing on both feet, walking or
 * seated). Only herzies with legs.
 */
function waveTilt(
  spheres: Sphere[],
  offsets: V3[],
  phase: number,
  arm: string,
  weight: number,
): V3[] {
  const k = waveTiltWeight(phase) * weight;
  if (k <= 0) return offsets;
  const rig = buildRig(spheres);
  if (!rig.legs) return offsets;
  const side = LIMB_SIDE[arm] ?? 1;
  const planted = side > 0 ? "leg-l" : "leg-r";
  const free = side > 0 ? "leg-r" : "leg-l";
  const foot = spheres.find((sp) => sp.part === planted);
  const hip = rig.hips[free];
  if (!foot || !hip) return offsets;
  const sole: V3 = [
    foot.center[0],
    foot.center[1] + foot.radius,
    foot.center[2],
  ];
  // In time with the wave's swings, so the body rocks with the hand.
  const swing = waveSwing(phase);
  // Positive roll tips the top toward +x: lean away from the waving side.
  const roll = -side * (WAVE_TILT.lean + WAVE_TILT.sway * swing) * k;
  // A hanging leg swings toward −x on a positive roll: out is −side·kick.
  const kick = -side * WAVE_TILT.kick * (1 + 0.15 * swing) * k;
  const kickBack = WAVE_TILT.kickBack * k;
  return offsets.map((d, i): V3 => {
    const sp = spheres[i];
    if (isSceneFixed(sp.part)) return d;
    let at = add(sp.center, d);
    if (sp.part === free) at = turnAbout(at, add(hip, d), kick, kickBack);
    return sub(turnAbout(at, sole, roll), sp.center);
  });
}

/**
 * How far a seated herzie settles below where its feet stood, in creature
 * units: with its legs out, it rests on its bottom. 0 without legs.
 */
export function creatureSeatDrop(spheres: Sphere[], stage: number): number {
  const sit = sitDeltas(spheres, stage);
  let standing = Number.NEGATIVE_INFINITY;
  let seated = Number.NEGATIVE_INFINITY;
  spheres.forEach((sp, i) => {
    if (isSceneFixed(sp.part)) return;
    standing = Math.max(standing, sp.center[1] + sp.radius);
    seated = Math.max(seated, sp.center[1] + sit[i][1] + sp.radius);
  });
  return Math.max(0, standing - seated);
}

// --- Anchor points ---

function getAnchors(
  spheres: Sphere[],
  _params: CreatureParams,
  stage: number,
): AnchorPoint[] {
  const headBounds = getHeadBounds(spheres);
  if (!headBounds) return [];

  const anchors: AnchorPoint[] = [
    {
      name: "hat",
      localOffset: [0, -headBounds.radius * 1.1, 0],
      parentPart: "head",
      normalDir: [0, -1, 0],
    },
  ];

  if (stage >= 2) {
    const leftArm = spheres.find((s) => s.part === "arm-l");
    const rightArm = spheres.find((s) => s.part === "arm-r");
    if (leftArm) {
      anchors.push({
        name: "leftHand",
        localOffset: [-leftArm.radius, 0, 0],
        parentPart: "arm-l",
        normalDir: [-1, 0, 0],
      });
    }
    if (rightArm) {
      anchors.push({
        name: "rightHand",
        localOffset: [rightArm.radius, 0, 0],
        parentPart: "arm-r",
        normalDir: [1, 0, 0],
      });
    }
  }

  if (stage >= 3) {
    const bodySphere = spheres.find((s) => s.part === "body");
    if (bodySphere) {
      anchors.push({
        name: "neck",
        localOffset: [0, -bodySphere.radius * 0.9, -bodySphere.radius * 0.3],
        parentPart: "body",
        normalDir: [0, 0, -1],
      });
      anchors.push({
        name: "back",
        localOffset: [0, 0, bodySphere.radius * 1.1],
        parentPart: "body",
        normalDir: [0, 0, 1],
      });
    }
  }

  return anchors;
}

// --- Ray-sphere intersection ---

function raySphere(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  r: number,
): number {
  const lx = ox - cx,
    ly = oy - cy,
    lz = oz - cz;
  const a = dx * dx + dy * dy + dz * dz;
  const b = 2 * (lx * dx + ly * dy + lz * dz);
  const c = lx * lx + ly * ly + lz * lz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t > 0 ? t : -1;
}

function axisLength(axis: V3): number {
  return Math.sqrt(axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2]);
}

/** Distance along a unit ray to where it first enters `p`, or -1 for a miss.
 * Exported for tests. Capsules, cylinders and cones are convex, so the first
 * hit is the nearest of their surfaces' hits: the side, then either the flat
 * caps (cylinder, cone) or the end spheres (capsule). */
export function rayPrimitive(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  p: Primitive,
): number {
  const [cx, cy, cz] = p.center;
  const r = p.radius;
  const shape = p.shape;
  if (!shape) return raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r);

  const h = axisLength(shape.axis);
  if (h < 1e-9) return raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r);
  const ux = shape.axis[0] / h;
  const uy = shape.axis[1] / h;
  const uz = shape.axis[2] / h;

  // Work in the axis' frame: `along` is the position along it, the rest is
  // perpendicular to it.
  const lx = ox - cx;
  const ly = oy - cy;
  const lz = oz - cz;
  const along = lx * ux + ly * uy + lz * uz;
  const dAlong = dx * ux + dy * uy + dz * uz;
  const px = lx - ux * along;
  const py = ly - uy * along;
  const pz = lz - uz * along;
  const qx = dx - ux * dAlong;
  const qy = dy - uy * dAlong;
  const qz = dz - uz * dAlong;

  let best = Number.POSITIVE_INFINITY;
  const a = qx * qx + qy * qy + qz * qz;
  if (shape.kind === "cone") {
    // The side's radius runs linearly from r at −axis to the tip's at +axis:
    // ρ(s) = mid + slope·s. Squared along the ray, a quadratic in t; it also
    // meets the mirrored cone past the apex, which the range check drops.
    const tip = shape.tipRadius ?? 0;
    const slope = (tip - r) / (2 * h);
    const r0 = (r + tip) / 2 + slope * along;
    const ka = a - slope * slope * dAlong * dAlong;
    const kb = 2 * (px * qx + py * qy + pz * qz - slope * r0 * dAlong);
    const kc = px * px + py * py + pz * pz - r0 * r0;
    const sideHit = (t: number) => {
      const s = along + t * dAlong;
      if (t > 0 && t < best && Math.abs(s) <= h && r0 + slope * t * dAlong >= 0)
        best = t;
    };
    if (Math.abs(ka) < 1e-12) {
      if (Math.abs(kb) > 1e-12) sideHit(-kc / kb);
    } else {
      const disc = kb * kb - 4 * ka * kc;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        sideHit((-kb - sq) / (2 * ka));
        sideHit((-kb + sq) / (2 * ka));
      }
    }
    if (Math.abs(dAlong) > 1e-12) {
      for (let side = -1; side <= 1; side += 2) {
        const t = (side * h - along) / dAlong;
        if (t <= 0 || t >= best) continue;
        const ex = px + qx * t;
        const ey = py + qy * t;
        const ez = pz + qz * t;
        const cap = side < 0 ? r : tip;
        if (ex * ex + ey * ey + ez * ez <= cap * cap) best = t;
      }
    }
    return best === Number.POSITIVE_INFINITY ? -1 : best;
  }
  if (a > 1e-12) {
    const b = 2 * (px * qx + py * qy + pz * qz);
    const c = px * px + py * py + pz * pz - r * r;
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t > 0 && Math.abs(along + t * dAlong) <= h) best = t;
    }
  }

  if (shape.kind === "capsule") {
    for (let side = -1; side <= 1; side += 2) {
      const t = raySphere(
        ox,
        oy,
        oz,
        dx,
        dy,
        dz,
        cx + ux * h * side,
        cy + uy * h * side,
        cz + uz * h * side,
        r,
      );
      if (t > 0 && t < best) best = t;
    }
  } else if (shape.dome) {
    // A domed end sits where side·along = h + dome·(1 − ρ²/r²), ρ being the
    // distance from the axis; along the ray that's a quadratic in t. Dished
    // (dome < 0), the solid isn't convex, but the camera is outside it, so
    // the nearest surface hit is still where the ray enters.
    const k = -shape.dome / (r * r);
    const ka = k * a;
    const kc = k * (px * px + py * py + pz * pz) + h + shape.dome;
    const pq = 2 * k * (px * qx + py * qy + pz * qz);
    // Both roots matter: a slanted ray can cross the paraboloid out past the
    // rim (not on the cup) before it meets the end itself.
    const tryHit = (t: number) => {
      if (t <= 0 || t >= best) return;
      const ex = px + qx * t;
      const ey = py + qy * t;
      const ez = pz + qz * t;
      if (ex * ex + ey * ey + ez * ez <= r * r) best = t;
    };
    for (let side = -1; side <= 1; side += 2) {
      const qb = pq - side * dAlong;
      const qc = kc - side * along;
      if (Math.abs(ka) < 1e-12) {
        if (Math.abs(qb) > 1e-12) tryHit(-qc / qb);
        continue;
      }
      const disc = qb * qb - 4 * ka * qc;
      if (disc < 0) continue;
      const sq = Math.sqrt(disc);
      tryHit((-qb - sq) / (2 * ka));
      tryHit((-qb + sq) / (2 * ka));
    }
  } else if (Math.abs(dAlong) > 1e-12) {
    for (let side = -1; side <= 1; side += 2) {
      const t = (side * h - along) / dAlong;
      if (t <= 0 || t >= best) continue;
      const ex = px + qx * t;
      const ey = py + qy * t;
      const ez = pz + qz * t;
      if (ex * ex + ey * ey + ez * ez <= r * r) best = t;
    }
  }

  return best === Number.POSITIVE_INFINITY ? -1 : best;
}

/** The unit surface normal of `p` at a point on its surface. Exported for
 * tests. */
export function primitiveNormal(p: Primitive, hit: V3): V3 {
  const [cx, cy, cz] = p.center;
  const lx = hit[0] - cx;
  const ly = hit[1] - cy;
  const lz = hit[2] - cz;
  const shape = p.shape;
  const h = shape ? axisLength(shape.axis) : 0;
  if (!shape || h < 1e-9) {
    return [lx / p.radius, ly / p.radius, lz / p.radius];
  }
  const ux = shape.axis[0] / h;
  const uy = shape.axis[1] / h;
  const uz = shape.axis[2] / h;
  const along = lx * ux + ly * uy + lz * uz;
  const ex = lx - ux * along;
  const ey = ly - uy * along;
  const ez = lz - uz * along;
  const radial = Math.sqrt(ex * ex + ey * ey + ez * ez);

  if (shape.kind === "capsule") {
    // Away from the nearest point on the segment.
    const s = Math.max(-h, Math.min(h, along));
    const nx = lx - ux * s;
    const ny = ly - uy * s;
    const nz = lz - uz * s;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    return [nx / len, ny / len, nz / len];
  }
  const r = p.radius;
  if (shape.kind === "cone") {
    // On an end if nearer it than the side, else out from the axis, tipped
    // toward the narrow end by the side's slant.
    const tip = shape.tipRadius ?? 0;
    const slope = (tip - r) / (2 * h);
    const rho = (r + tip) / 2 + slope * along;
    if (h - Math.abs(along) < Math.abs(rho - radial) || radial < 1e-9) {
      const sign = along < 0 ? -1 : 1;
      return [ux * sign, uy * sign, uz * sign];
    }
    const nx = ex / radial - ux * slope;
    const ny = ey / radial - uy * slope;
    const nz = ez / radial - uz * slope;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    return [nx / len, ny / len, nz / len];
  }
  // Cylinder: on whichever surface the point is nearest, an end or the side.
  const dome = shape.dome ?? 0;
  const endAlong = h + dome * (1 - (radial * radial) / (r * r));
  if (Math.abs(endAlong - Math.abs(along)) < r - radial || radial < 1e-9) {
    const sign = along < 0 ? -1 : 1;
    if (!dome || radial < 1e-9) return [ux * sign, uy * sign, uz * sign];
    // The cap's slope tips the normal out from the axis (in, when dished).
    const slope = (-2 * dome) / (r * r);
    const nx = ux * sign - ex * slope;
    const ny = uy * sign - ey * slope;
    const nz = uz * sign - ez * slope;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    return [nx / len, ny / len, nz / len];
  }
  return [ex / radial, ey / radial, ez / radial];
}

// --- Texture patterns ---

function applyTexture(
  textureType: number,
  nx: number,
  ny: number,
  nz: number,
): number {
  const theta = Math.atan2(nx, nz);
  const phi = Math.asin(Math.max(-1, Math.min(1, ny)));

  switch (textureType) {
    case 1: // Spots
      return Math.sin(theta * 7) * Math.sin(phi * 7) > 0.3 ? 0.12 : 0;
    case 2: // Stripes
      return Math.sin(phi * 10) > 0.2 ? 0.1 : 0;
    case 3: // Gradient (darker at bottom)
      return (ny * 0.5 + 0.5) * 0.12 - 0.06;
    default: // Plain
      return 0;
  }
}

/** Cache-key suffix for a camera zoom; empty at 1 so existing keys hold. */
function zoomKey(zoom: number): string {
  return zoom === 1 ? "" : `:z${zoom}`;
}

function rowsKey(rows: number): string {
  return rows === SH ? "" : `:r${rows}`;
}

/** The column count wearables are placed against. Props that sit at the
 * frame's edge (the boombox, a floating pet) are placed from `cols`, which
 * assumes the default SH rows; a finer grid has more of both for the same
 * view, so this scales its cols back to the default grid's. */
function layoutCols(cols: number, rows: number): number {
  return rows === SH ? cols : Math.round((cols * SH) / rows);
}

// --- Anchor projection (FOV-based) ---

function projectPoint(
  p: V3,
  cols: number,
  halfW: number,
  halfH: number,
  rows: number = SH,
): [number, number, number] {
  const relZ = p[2] + CAM;
  if (relZ <= 0.01) return [cols / 2, rows / 2, 0];
  const ndcX = p[0] / (relZ * halfW);
  const ndcY = p[1] / (relZ * halfH);
  return [(ndcX + 1) * 0.5 * cols, (ndcY + 1) * 0.5 * rows, relZ];
}

// --- Color for zone ---

function zoneColor(
  zone: ColorZone,
  brightness: number,
  colors: ColorTriplet,
): string {
  switch (zone) {
    case "eye":
      return EYE_COLOR;
    case "eye-evil":
      // Unlike "eye", this one shades: a flat red disc read as a sticker, and
      // the falloff is what makes it look lit from inside.
      return brightness > 0.62
        ? EVIL_EYE_BRIGHT
        : brightness > 0.34
          ? EVIL_EYE_BASE
          : EVIL_EYE_DIM;
    case "pupil":
      return "#111111";
    case "accent":
      return brightness > 0.45 ? colors.base : colors.dim;
    case "dark":
      return colors.dim;
    case "wearable":
      return brightness > 0.6 ? "#888" : brightness > 0.3 ? "#666" : "#444";
    default:
      return brightness > 0.6
        ? colors.bright
        : brightness > 0.3
          ? colors.base
          : colors.dim;
  }
}

/**
 * How a primitive is shaded, for a host drawing the model with its own
 * lights. Mirrors renderCreatureFrame: with `diffuse` the light's
 * max(0, n·l),
 *
 *   lit = (gain + texture) · (floor + (1 − floor) · diffuse)
 *
 * (texture only when `textured`, see applyTexture), and the colour is
 * `shades[2]` above `hi`, `shades[1]` above `lo`, else `shades[0]`. A
 * scheme-painted primitive takes its shades from the scheme's gradient at
 * the height drawn instead (see schemeShades).
 */
export interface PrimitiveShading {
  gain: number;
  floor: number;
  textured: boolean;
  lo: number;
  hi: number;
  /** dim, base, bright. */
  shades: [string, string, string];
  schemePainted: boolean;
  /** Polished metal: see herzieMaterial. Absent otherwise. */
  metal?: true;
  /** Pearl: see herzieMaterial. Absent otherwise. */
  pearl?: true;
  /** A pearl veined like marble (black and pink through white): see
   * herzieMaterial's MARBLE. Absent otherwise. */
  marble?: true;
  /** Tinted glass (a lens): drawn see-through, see herzieMaterial's GLASS.
   * Absent otherwise. */
  lens?: true;
  /** A lens of clear glass (the monocle): the eye behind shows plainly.
   * See herzieMaterial's CLEAR. */
  clear?: true;
  /** Polished (patent leather, glossy gold): see herzieMaterial's GLOSS.
   * Absent otherwise. */
  gloss?: true;
}

/** The shades shadeWearableColor gives `hex`, dim to bright. */
function wearableShades(hex: string): [string, string, string] {
  return [
    shadeWearableColor(hex, 0),
    shadeWearableColor(hex, 0.45),
    shadeWearableColor(hex, 1),
  ];
}

export function primitiveShading(
  sp: Pick<Sphere, "zone" | "color" | "finish">,
  colors: ColorTriplet,
  scheme?: readonly string[],
): PrimitiveShading {
  // Lighting goes by zone, then by an own colour — as renderCreatureFrame's
  // `lit` does.
  let gain = 0.5;
  let floor = 0.15;
  let textured = false;
  if (sp.zone === "pupil") gain = 0;
  else if (sp.zone === "eye") gain = 0.75;
  else if (sp.zone === "eye-evil") {
    gain = 1;
    floor = 0.55;
  } else if (sp.color) {
    gain = 0.7;
    floor = 0.3;
  } else textured = true;

  // Colour goes by an own colour, then the scheme, then the zone — as its
  // cell colours do.
  const shading = (
    lo: number,
    hi: number,
    shades: [string, string, string],
    schemePainted = false,
  ): PrimitiveShading => ({
    gain,
    floor,
    textured,
    lo,
    hi,
    shades,
    schemePainted,
  });
  if (sp.color && sp.finish === "metal") {
    // Its own bands, as paint's: herzieMaterial darkens them under what it
    // mirrors.
    return { ...shading(0.3, 0.6, wearableShades(sp.color)), metal: true };
  }
  if (sp.color && sp.finish === "lens") {
    // Tinted glass stays dark in the sun: its lit band only a shade up
    // (paint's lifts 40% toward white, which turns a dark lens lavender).
    const [h, sat, l] = hexToHsl(sp.color);
    return {
      ...shading(0.3, 0.6, [
        shadeWearableColor(sp.color, 0),
        sp.color.toUpperCase(),
        hslToHex(h, sat, Math.min(1, l + 0.08)),
      ]),
      lens: true,
    };
  }
  if (sp.color && sp.finish === "clear-lens") {
    const [h, sat, l] = hexToHsl(sp.color);
    return {
      ...shading(0.3, 0.6, [
        shadeWearableColor(sp.color, 0),
        sp.color.toUpperCase(),
        hslToHex(h, sat, Math.min(1, l + 0.06)),
      ]),
      lens: true,
      clear: true,
    };
  }
  if (sp.color && sp.finish === "pearl") {
    return { ...shading(0.3, 0.6, wearableShades(sp.color)), pearl: true };
  }
  if (sp.color && sp.finish === "gloss") {
    return { ...shading(0.3, 0.6, wearableShades(sp.color)), gloss: true };
  }
  if (sp.color && sp.finish === "marble") {
    return {
      ...shading(0.3, 0.6, wearableShades(sp.color)),
      pearl: true,
      marble: true,
    };
  }
  if (sp.color) return shading(0.3, 0.6, wearableShades(sp.color));
  if (scheme && isSchemePaintable(sp.zone, false)) {
    return shading(0.3, 0.6, wearableShades(scheme[0]), true);
  }
  switch (sp.zone) {
    case "eye":
      return shading(0.3, 0.6, [EYE_COLOR, EYE_COLOR, EYE_COLOR]);
    case "eye-evil":
      return shading(0.34, 0.62, [
        EVIL_EYE_DIM,
        EVIL_EYE_BASE,
        EVIL_EYE_BRIGHT,
      ]);
    case "pupil":
      return shading(0.3, 0.6, ["#111111", "#111111", "#111111"]);
    case "accent":
      return shading(0.45, Number.POSITIVE_INFINITY, [
        colors.dim,
        colors.base,
        colors.base,
      ]);
    case "dark":
      return shading(0.3, 0.6, [colors.dim, colors.dim, colors.dim]);
    case "wearable":
      return shading(0.3, 0.6, ["#444", "#666", "#888"]);
    default:
      return shading(0.3, 0.6, [colors.dim, colors.base, colors.bright]);
  }
}

/** Each colour of a scheme as its shades (dim, base, bright), top first.
 * The scheme paints by height, a gradient down the painted surface's span
 * (see schemeSpan): its colours sit evenly along it, each in the middle of
 * its equal share of the span, and blend from one into the next, shade by
 * shade, in linear light. Above the first colour's place and below the
 * last's, that colour alone. */
export function schemeShades(
  scheme: readonly string[],
): [string, string, string][] {
  return scheme.map(wearableShades);
}

/** An sRGB channel (0 to 255) in linear light. */
function srgbToLinear(channel: number): number {
  const v = channel / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** A linear-light channel as sRGB (0 to 255). */
function linearToSrgb(v: number): number {
  return Math.round(
    255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055),
  );
}

/** A scheme's shades (see schemeShades) in linear light, ready to mix: nine
 * numbers a colour, the red, green and blue of its dim, base and bright. */
function schemeGradient(scheme: readonly string[]): number[] {
  const gradient: number[] = [];
  for (const shades of schemeShades(scheme)) {
    for (const hex of shades) {
      for (let i = 1; i < 7; i += 2) {
        gradient.push(srgbToLinear(parseInt(hex.slice(i, i + 2), 16)));
      }
    }
  }
  return gradient;
}

/** What a scheme paints `t` of the way down its span (0 its top, 1 its
 * bottom), in `shade` (0 dim, 1 base, 2 bright): see schemeShades. */
function gradientColor(gradient: number[], t: number, shade: number): string {
  const stops = gradient.length / 9;
  const at = Math.min(stops - 1, Math.max(0, t * stops - 0.5));
  const stop = Math.floor(at);
  const from = stop * 9 + shade * 3;
  const to = Math.min(stop + 1, stops - 1) * 9 + shade * 3;
  let hex = "#";
  for (let c = 0; c < 3; c++) {
    const a = gradient[from + c];
    hex += linearToSrgb(a + (gradient[to + c] - a) * (at - stop))
      .toString(16)
      .padStart(2, "0");
  }
  return hex.toUpperCase();
}

/** The bounds of the scheme-painted surface on the y axis (creature space, y
 * down): the span the scheme's gradient runs down (see schemeShades). */
export function schemeSpan(spheres: Sphere[]): [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const sp of spheres) {
    if (!isSchemePaintable(sp.zone, Boolean(sp.color))) continue;
    min = Math.min(min, sp.center[1] - sp.radius);
    max = Math.max(max, sp.center[1] + sp.radius);
  }
  return [min, max];
}

// --- Frame renderer ---

function renderCreatureFrame(
  spheres: Sphere[],
  yAngle: number,
  textureType: number,
  anchorDefs: AnchorPoint[],
  colors: ColorTriplet,
  cols: number = SW,
  colorScheme?: readonly string[],
  zoom = 1,
  /** A camera pitch (radians, positive looks down on the herzie), applied
   * after the turn like a real camera's elevation. Omitted, the fixed
   * DEFAULT_CAMERA_TILT_DEG tilt applies before the turn, as it always has. */
  pitch?: number,
  /** Rows in the grid (default SH). Scaling rows and cols together keeps the
   * framing and only changes the resolution. */
  rows: number = SH,
): FrameData {
  // Zooming widens (or narrows) the view plane about its centre: the camera
  // sees more of the scene through the same grid of cells.
  const halfW = halfWidthFor(cols, rows) / zoom;
  const halfH = HALF_H / zoom;
  const pitchCos = pitch === undefined ? 1 : Math.cos(pitch);
  const pitchSin = pitch === undefined ? 0 : Math.sin(pitch);
  const transformed = spheres.map((s) => {
    // Ground props (e.g. the boombox) and the Spirit Orb ("spirit") are both
    // anchored to the scene, not the creature — they keep their facing as the
    // herzie spins around its Y axis (manual drag-rotation shouldn't drag the
    // orb along with it). The orb gets its own independent breathing bob
    // instead, via applyIdleOffsets.
    const isFixed =
      s.part === "ground" || s.part === "spirit" || s.part === "pet";
    // Rotations are linear, so a shape's axis turns exactly as a point does.
    const view = (p: V3): V3 => {
      if (pitch !== undefined) {
        const turned = isFixed ? p : rotY(p, yAngle);
        return [
          turned[0],
          turned[1] * pitchCos - turned[2] * pitchSin,
          turned[1] * pitchSin + turned[2] * pitchCos,
        ];
      }
      const tilted: V3 = [
        p[0],
        p[1] * TILT_COS - p[2] * TILT_SIN,
        p[1] * TILT_SIN + p[2] * TILT_COS,
      ];
      return isFixed ? tilted : rotY(tilted, yAngle);
    };
    return {
      center: view(s.center),
      radius: s.radius,
      zone: s.zone,
      part: s.part,
      color: s.color,
      shape: s.shape && { ...s.shape, axis: view(s.shape.axis) },
      // A sphere enclosing the primitive, for a cheap reject per ray.
      bound: s.shape
        ? s.radius + axisLength(s.shape.axis) + Math.abs(s.shape.dome ?? 0)
        : s.radius,
    };
  });

  const bright: number[][] = Array.from({ length: rows }, () =>
    Array(cols).fill(-1),
  );
  const zones: ColorZone[][] = Array.from({ length: rows }, () =>
    Array<ColorZone>(cols).fill("primary"),
  );
  const pixelColors: (string | null)[][] = Array.from({ length: rows }, () =>
    Array(cols).fill(null),
  );

  // Surface extent of the scheme-painted body, measured in tilted space. rotY
  // preserves Y, so these bounds — and every hue derived from them — hold
  // steady as the herzie spins.
  let schemeYMin = Number.POSITIVE_INFINITY;
  let schemeYMax = Number.NEGATIVE_INFINITY;
  if (colorScheme) {
    for (const sp of transformed) {
      if (!isSchemePaintable(sp.zone, Boolean(sp.color))) continue;
      if (sp.center[1] - sp.radius < schemeYMin) {
        schemeYMin = sp.center[1] - sp.radius;
      }
      if (sp.center[1] + sp.radius > schemeYMax) {
        schemeYMax = sp.center[1] + sp.radius;
      }
    }
  }
  const schemeSpan = Math.max(1e-6, schemeYMax - schemeYMin);
  const gradient = colorScheme && schemeGradient(colorScheme);

  const oz = -CAM;

  for (let sy = 0; sy < rows; sy++) {
    for (let sx = 0; sx < cols; sx++) {
      const ndcX = ((sx + 0.5) / cols) * 2 - 1;
      const ndcY = ((sy + 0.5) / rows) * 2 - 1;
      const px = ndcX * halfW;
      const py = ndcY * halfH;
      const dLen = Math.sqrt(px * px + py * py + 1);
      const dx = px / dLen;
      const dy = py / dLen;
      const dz = 1 / dLen;

      let nearestT = Number.POSITIVE_INFINITY;
      let nearestIdx = -1;

      for (let i = 0; i < transformed.length; i++) {
        const sp = transformed[i];
        // Runs for every primitive in every cell. Nearly everything is a
        // sphere, tested directly; a shape only gets the full test once the
        // ray hits its bounding sphere.
        const t = sp.shape
          ? raySphere(
              0,
              0,
              oz,
              dx,
              dy,
              dz,
              sp.center[0],
              sp.center[1],
              sp.center[2],
              sp.bound,
            ) > 0
            ? rayPrimitive(0, 0, oz, dx, dy, dz, sp)
            : -1
          : raySphere(
              0,
              0,
              oz,
              dx,
              dy,
              dz,
              sp.center[0],
              sp.center[1],
              sp.center[2],
              sp.radius,
            );
        if (t > 0 && t < nearestT) {
          nearestT = t;
          nearestIdx = i;
        }
      }

      if (nearestIdx < 0) continue;

      const sp = transformed[nearestIdx];
      const hx = dx * nearestT;
      const hy = dy * nearestT;
      const hz = oz + dz * nearestT;

      const normal = primitiveNormal(sp, [hx, hy, hz]);
      const [nx, ny, nz] = normal;
      // Directional diffuse — max(0, ...) produces proper lit/shadow gradient
      const diffuse = Math.max(0, dot3(normal, LIGHT));

      let lit: number;
      if (sp.zone === "pupil") {
        // Pupils are colour-driven, not ramp-driven: RAMP_HERZIE is a single
        // glyph, so 1/(length-1) divided by zero and produced an undefined
        // glyph that canvas drew as the literal string "undefined".
        lit = 0;
      } else if (sp.zone === "eye") {
        lit = 0.75 * (0.15 + 0.85 * diffuse);
      } else if (sp.zone === "eye-evil") {
        // Biased high and compressed, so the eye stays hot even on the face's
        // shadow side — it should read as emitting, not as reflecting LIGHT.
        lit = 0.55 + 0.45 * diffuse;
      } else if (sp.color) {
        // Wearables keep clean shading — skip creature texture patterns.
        lit = 0.7 * (0.3 + 0.7 * diffuse);
      } else {
        const baseBright = 0.5 + applyTexture(textureType, nx, ny, nz);
        lit = baseBright * (0.15 + 0.85 * diffuse);
      }
      bright[sy][sx] = lit;
      zones[sy][sx] = sp.zone;
      if (sp.color) {
        pixelColors[sy][sx] = shadeWearableColor(sp.color, lit);
      } else if (
        gradient &&
        isSchemePaintable(sp.zone, false) &&
        schemeYMax > schemeYMin
      ) {
        // Hue comes from where the ray actually struck the surface, so the
        // head and body — each a single large sphere — carry a gradient
        // instead of one flat colour apiece. Shaded as shadeWearableColor
        // shades.
        pixelColors[sy][sx] = gradientColor(
          gradient,
          (hy - schemeYMin) / schemeSpan,
          lit > 0.6 ? 2 : lit > 0.3 ? 1 : 0,
        );
      }
    }
  }

  const EMPTY_CELL: Cell = { ch: " ", color: "" };
  const cells: Cell[][] = bright.map((row, y) =>
    row.map((val, x) => {
      if (val < 0) return EMPTY_CELL;
      const idx = Math.min(
        Math.floor(val * (RAMP_HERZIE.length - 1)),
        RAMP_HERZIE.length - 1,
      );
      const ch = RAMP_HERZIE[idx];
      if (ch === " ") return EMPTY_CELL;
      const color = pixelColors[y][x] ?? zoneColor(zones[y][x], val, colors);
      return { ch, color };
    }),
  );

  // Compute anchor screen positions
  const anchors: Record<string, FrameAnchor> = {};
  for (const anchor of anchorDefs) {
    const parentIdx = spheres.findIndex((s) => s.part === anchor.parentPart);
    if (parentIdx < 0) continue;

    const worldPos: V3 = [
      spheres[parentIdx].center[0] + anchor.localOffset[0],
      spheres[parentIdx].center[1] + anchor.localOffset[1],
      spheres[parentIdx].center[2] + anchor.localOffset[2],
    ];
    const tilted: V3 = [
      worldPos[0],
      worldPos[1] * TILT_COS - worldPos[2] * TILT_SIN,
      worldPos[1] * TILT_SIN + worldPos[2] * TILT_COS,
    ];
    // Ground props stay fixed while the creature spins, so their anchors must
    // skip the Y-rotation too (otherwise they'd drift off the prop).
    const isFixed = anchor.parentPart === "ground";
    const rotated = isFixed ? tilted : rotY(tilted, yAngle);
    const [screenX, screenY, depth] = projectPoint(
      rotated,
      cols,
      halfW,
      halfH,
      rows,
    );

    const nTilted: V3 = [
      anchor.normalDir[0],
      anchor.normalDir[1] * TILT_COS - anchor.normalDir[2] * TILT_SIN,
      anchor.normalDir[1] * TILT_SIN + anchor.normalDir[2] * TILT_COS,
    ];
    const nRotated = isFixed ? nTilted : rotY(nTilted, yAngle);
    const visible = nRotated[2] < 0;

    const parentRadius = transformed[parentIdx].radius;
    const screenRadius =
      depth > 0.01 ? (parentRadius / depth) * ((cols * 0.5) / halfW) : 0;

    anchors[anchor.name] = {
      screenX: Math.round(screenX),
      screenY: Math.round(screenY),
      visible,
      depth,
      screenRadius,
    };
  }

  return { cells, anchors };
}

// --- Public API ---

const frameCache = new Map<string, FrameData[]>();

/**
 * An array of `length` frames, each rendered the first time it's read and
 * kept from then on. Rendering a whole loop up front cost 40–90ms per new
 * look — every equip or unequip stalled on it before the herzie could show
 * the change — when the first frame alone is under a millisecond. Lazily, the
 * rest cost one frame's render per animation tick, the first time round.
 *
 * Still a real array (length, indexing, iteration all work), so callers and
 * the cache see no difference.
 */
function lazyFrames(
  length: number,
  render: (i: number) => FrameData,
): FrameData[] {
  const frames = new Array<FrameData>(length);
  for (let i = 0; i < length; i++) {
    Object.defineProperty(frames, i, {
      configurable: true,
      enumerable: true,
      get() {
        const frame = render(i);
        Object.defineProperty(frames, i, {
          value: frame,
          enumerable: true,
        });
        return frame;
      },
    });
  }
  return frames;
}

/**
 * Idle or dance loop, the dance loop optionally as a Greedy Spirit hop
 * variant. With a variant, frames outside its hops are the plain loop's own
 * objects, so a variant costs only the handful of frames it re-renders. The
 * variant is ignored for the idle loop and when no spirit is equipped.
 */
function generateLoopFrames(
  mode: "idle" | "dance",
  userId: string,
  stage: number,
  equipped: Equipped | undefined,
  paramsOverride: CreatureParams | undefined,
  cols: number,
  boomboxConfig: BoomboxConfig | undefined,
  spiritHopVariant: number | undefined,
  zoom: number,
  rows: number = SH,
): FrameData[] {
  const dancing = mode === "dance";
  const hops =
    dancing && hasSpiritEquipped(equipped)
      ? spiritHopsFor(spiritHopVariant)
      : undefined;
  const key = `${mode}:${paramsCacheKey(userId, paramsOverride)}:${stage}:${equippedCacheKey(equipped)}:${cols}:${boomboxKey(boomboxConfig)}${hops ? `:hop${spiritHopVariant}` : ""}${zoomKey(zoom)}${rowsKey(rows)}`;
  const cached = frameCache.get(key);
  if (cached) return cached;

  const plain = hops
    ? generateLoopFrames(
        mode,
        userId,
        stage,
        equipped,
        paramsOverride,
        cols,
        boomboxConfig,
        undefined,
        zoom,
        rows,
      )
    : undefined;

  const params = resolveCreatureParams(userId, paramsOverride);
  const baseSpheres = buildCreatureSpheres(params, stage);
  appendWearableSpheres(
    baseSpheres,
    equipped,
    layoutCols(cols, rows),
    boomboxConfig,
  );
  const anchors = getAnchors(baseSpheres, params, stage);
  const colors = buildColorTriplet(CREATURE_PALETTE[params.colorIndex]);
  const scheme = colorSchemeFor(equipped, params);

  const length = dancing ? DANCE_FRAMES : IDLE_FRAMES;
  const frames = lazyFrames(length, (i) => {
    if (plain && !isSpiritHopFrame(spiritHopVariant as number, i)) {
      return plain[i];
    }
    const animated = dancing
      ? applyDanceOffsets(baseSpheres, i, hops)
      : applyIdleOffsets(baseSpheres, i);
    return renderCreatureFrame(
      animated,
      DEFAULT_Y_ANGLE,
      params.textureType,
      anchors,
      colors,
      cols,
      scheme,
      zoom,
      undefined,
      rows,
    );
  });

  frameCache.set(key, frames);
  return frames;
}

/**
 * Generate idle animation frames — fixed Y angle with per-part breathing offsets.
 * 120 frames at 50ms = 6s loop.
 */
export function generateIdleFrames(
  userId: string,
  stage: number,
  equipped?: Equipped,
  paramsOverride?: CreatureParams,
  cols: number = SW,
  boomboxConfig?: BoomboxConfig,
  /** Camera zoom about the frame's centre (see renderCreatureFrame). */
  zoom = 1,
  /** Grid rows (see renderCreatureFrame): more rows and cols, finer. */
  rows: number = SH,
): FrameData[] {
  return generateLoopFrames(
    "idle",
    userId,
    stage,
    equipped,
    paramsOverride,
    cols,
    boomboxConfig,
    undefined,
    zoom,
    rows,
  );
}

/** How long each frame of the rotation loop shows, in ms (the old renderer's tick). */
export const ROTATION_FRAME_MS = 80;

/** The steady trail and flare a dangling item holds through the rotation
 * loop: a spin of one turn per `frameCount` frames at ROTATION_FRAME_MS. */
export function rotationLoopDangle(frameCount = 36): DangleState {
  const speed = (Math.PI * 2) / ((frameCount * ROTATION_FRAME_MS) / 1000);
  return steadyDangle(speed, DEFAULT_DANGLE_CONFIG);
}

/**
 * Generate rotation animation frames — continuous Y-axis spin.
 * 36 frames at 80ms. Anything dangling holds the trail a steady spin gives it.
 */
export function generateRotationFrames(
  userId: string,
  stage: number,
  frameCount = 36,
  equipped?: Equipped,
  paramsOverride?: CreatureParams,
  cols: number = SW,
  boomboxConfig?: BoomboxConfig,
  zoom = 1,
  rows: number = SH,
): FrameData[] {
  const key = `rot:${paramsCacheKey(userId, paramsOverride)}:${stage}:${equippedCacheKey(equipped)}:${cols}:${boomboxKey(boomboxConfig)}${zoomKey(zoom)}${rowsKey(rows)}`;
  const cached = frameCache.get(key);
  if (cached) return cached;

  const params = resolveCreatureParams(userId, paramsOverride);
  const built = buildCreatureSpheres(params, stage);
  appendWearableSpheres(built, equipped, layoutCols(cols, rows), boomboxConfig);
  const spheres = applyDangle(built, rotationLoopDangle(frameCount));
  const anchors = getAnchors(spheres, params, stage);
  const colors = buildColorTriplet(CREATURE_PALETTE[params.colorIndex]);
  const scheme = colorSchemeFor(equipped, params);

  const frames = lazyFrames(frameCount, (i) =>
    renderCreatureFrame(
      spheres,
      (i / frameCount) * Math.PI * 2,
      params.textureType,
      anchors,
      colors,
      cols,
      scheme,
      zoom,
      undefined,
      rows,
    ),
  );

  frameCache.set(key, frames);
  return frames;
}

/**
 * Generate dance animation frames — rhythmic bounce at DEFAULT_Y_ANGLE.
 * 24 frames at 65ms = 1560ms loop.
 *
 * `spiritHopVariant` (0..SPIRIT_DANCE_HOP_VARIANT_COUNT-1) returns that
 * Greedy Spirit on-beat hop variant of the loop instead of the plain one.
 */
export function generateDanceFrames(
  userId: string,
  stage: number,
  equipped?: Equipped,
  paramsOverride?: CreatureParams,
  cols: number = SW,
  boomboxConfig?: BoomboxConfig,
  spiritHopVariant?: number,
  zoom = 1,
  rows: number = SH,
): FrameData[] {
  return generateLoopFrames(
    "dance",
    userId,
    stage,
    equipped,
    paramsOverride,
    cols,
    boomboxConfig,
    spiritHopVariant,
    zoom,
    rows,
  );
}

/**
 * Render a single frame at an arbitrary Y angle with idle or dance offsets.
 * Used for real-time drag rendering. Produces identical output to
 * pre-computed frames when called with DEFAULT_Y_ANGLE.
 */
export function renderCreatureAtAngle(
  userId: string,
  stage: number,
  yAngle: number,
  frameIdx: number,
  dancing = false,
  equipped?: Equipped,
  paramsOverride?: CreatureParams,
  cols: number = SW,
  boomboxConfig?: BoomboxConfig,
  spiritHopVariant?: number,
  /** Pose for anything dangling, from the host's spin physics. */
  dangle?: DangleState,
  zoom = 1,
  rows: number = SH,
): FrameData {
  const params = resolveCreatureParams(userId, paramsOverride);
  const built = buildCreatureSpheres(params, stage);
  appendWearableSpheres(built, equipped, layoutCols(cols, rows), boomboxConfig);
  const baseSpheres = dangle ? applyDangle(built, dangle) : built;
  const anchors = getAnchors(baseSpheres, params, stage);
  const colors = buildColorTriplet(CREATURE_PALETTE[params.colorIndex]);
  const scheme = colorSchemeFor(equipped, params);
  const animated = dancing
    ? applyDanceOffsets(baseSpheres, frameIdx, spiritHopsFor(spiritHopVariant))
    : applyIdleOffsets(baseSpheres, frameIdx);
  return renderCreatureFrame(
    animated,
    yAngle,
    params.textureType,
    anchors,
    colors,
    cols,
    scheme,
    zoom,
    undefined,
    rows,
  );
}

/** A herzie's pose for renderCreaturePose: a blend of the idle loop and the
 * walk cycle, seen from a free camera. */
export interface CreaturePose {
  /** Turn about the vertical axis; 0 is square-on to the camera. */
  yAngle: number;
  /** Camera elevation in radians (see renderCreatureFrame's `pitch`). */
  pitch?: number;
  /** Frame of the idle loop, 0..IDLE_LOOP_FRAMES. */
  idleFrame: number;
  /** How far through a walk cycle (two steps), 0..1. */
  walkPhase: number;
  /** 0 standing (pure idle) to 1 walking (pure walk cycle). */
  walkWeight: number;
  /** How far its class gear is drawn (see CreatureMotion). */
  drawPhase?: number;
  /** How far gear on threads has swung (see CreatureMotion). */
  heldSway?: Readonly<Record<string, V3>>;
}

/** Frames in the idle loop, played at 50ms a frame. */
export const IDLE_LOOP_FRAMES = IDLE_FRAMES;

/** A herzie and everything it wears, in creature space (y down, front −z),
 * with what its colours are made from: what the ray caster draws, and what
 * a real-3D host (the Town) builds meshes from. */
export interface CreatureModel {
  spheres: Sphere[];
  colors: ColorTriplet;
  /** The colour scheme painting it (a prism…), if any. */
  scheme: readonly string[] | undefined;
  textureType: number;
}

/**
 * Builds a herzie's model. Props placed at the frame's edge (a floating pet)
 * are placed against `cols` x `rows`, the grid it would be drawn on.
 */
export function buildCreatureModel(
  userId: string,
  stage: number,
  equipped?: Equipped,
  paramsOverride?: CreatureParams,
  cols: number = SW,
  rows: number = SH,
): CreatureModel {
  const params = resolveCreatureParams(userId, paramsOverride);
  const spheres = buildCreatureSpheres(params, stage);
  appendWearableSpheres(spheres, equipped, layoutCols(cols, rows));
  return {
    spheres,
    colors: buildColorTriplet(CREATURE_PALETTE[params.colorIndex]),
    scheme: colorSchemeFor(equipped, params),
    textureType: params.textureType,
  };
}

/** Frames in the dance loop, which the old renderer played at 65ms a
 * frame (a 1.56s loop). */
export const DANCE_LOOP_FRAMES = DANCE_FRAMES;
/** Frames between the dance's beats (the boombox's touchdowns). */
export const DANCE_BEAT_FRAMES = DANCE_BEAT;

/** What a continuously animating host poses a herzie with (see
 * creaturePoseOffsets). */
export type CreatureMotion = Pick<
  CreaturePose,
  "idleFrame" | "walkPhase" | "walkWeight"
> & {
  /** Frame of the dance loop, 0..DANCE_LOOP_FRAMES (may be fractional). */
  danceFrame?: number;
  /** 0 not dancing to 1 dancing (music playing). */
  danceWeight?: number;
  /** 0 the dance to 1 a calm sway instead, for music with no beat to be
   * heard: no dips, hops, nods or taps, only the rock from side to side
   * (which the host slows), the arms hanging, the boombox still. */
  danceCalm?: number;
  /** The Greedy Spirit's hop variant for this dance loop, if any (see
   * SPIRIT_DANCE_HOP_VARIANT_COUNT). */
  spiritHopVariant?: number;
  /** How far anything worn that dangles (the chain, the pearls) swings. */
  dangle?: DangleState;
  /** 0 standing to 1 seated (on a bench): legs out in front. */
  sitWeight?: number;
  /** How far through a sonic cast it is, 0..1 (see CAST); undefined when
   * it isn't casting. */
  castPhase?: number;
  /** Where the cast is aimed: radians above level (negative: below). */
  castPitch?: number;
  /** The arm that casts (CAST_ARM unless given), and how (see THROW). */
  castArm?: string;
  castStyle?: CastStyle;
  /** How far through a catch's jolt `catchArm` is, 0..1 (see
   * CATCH_SECONDS); undefined when it isn't catching. */
  catchPhase?: number;
  catchArm?: string;
  /** How far through a wave (the emote) it is, 0..1; undefined when it
   * isn't waving. `waveArm` is the arm (WAVE_ARM unless given). */
  wavePhase?: number;
  waveArm?: string;
  /** A timed emote besides the wave (cheer, mic drop), and how far
   * through it is, 0..1. `emoteArm` is the arm a mic drop holds up. */
  emoteKind?: PoseEmote;
  emotePhase?: number;
  emoteArm?: string;
  /** Rolled back onto its back (herzies without legs sit like this): the
   * body's pitch in radians, negative is backward, and how fast it's
   * turning (see layBack). */
  layAngle?: number;
  layVel?: number;
  /** How far its class gear is drawn: 0 slung on its back to 1 in its
   * hands (see DRAW). */
  drawPhase?: number;
  /** How far gear hanging on threads on its back has swung from where it
   * rests, by held part (see thread-physics.ts). */
  heldSway?: Readonly<Record<string, V3>>;
};

/**
 * Each sphere's offset from its rest position in a pose: the idle loop
 * blended into the walk cycle by `walkWeight` and into the dance by
 * `danceWeight`, with anything dangling swung by `dangle`. `idleFrame` and
 * `danceFrame` may be fractional, for a host animating continuously.
 */
export function creaturePoseOffsets(
  spheres: Sphere[],
  stage: number,
  pose: CreatureMotion,
): V3[] {
  const base = pose.dangle ? applyDangle(spheres, pose.dangle) : spheres;
  const w = Math.min(1, Math.max(0, pose.walkWeight));
  const dw = Math.min(1, Math.max(0, pose.danceWeight ?? 0));
  const idle = idleDeltas(base, pose.idleFrame);
  const walk = w > 0 ? walkDeltas(base, pose.walkPhase, stage) : null;
  const sw = Math.min(1, Math.max(0, pose.sitWeight ?? 0));
  const sit = sw > 0 ? sitDeltas(base, stage) : null;
  const dance =
    dw > 0
      ? applyDanceOffsets(
          base,
          pose.danceFrame ?? 0,
          hasSpiritPart(base)
            ? spiritHopsFor(pose.spiritHopVariant)
            : undefined,
          Math.min(1, Math.max(0, pose.danceCalm ?? 0)),
        )
      : null;
  const cast =
    pose.castPhase !== undefined
      ? castDeltas(
          base,
          pose.castPhase,
          pose.castPitch ?? 0,
          pose.castArm,
          pose.castStyle,
        )
      : null;
  const castArm = pose.castArm ?? CAST_ARM;
  const cw =
    pose.castPhase !== undefined
      ? castWeight(pose.castPhase, pose.castStyle)
      : 0;
  const drawPhase = Math.min(1, Math.max(0, pose.drawPhase ?? 0));
  const draw = drawPhase > 0 ? drawArmDeltas(base, drawPhase) : null;
  const waveArm = pose.waveArm ?? WAVE_ARM;
  const wave =
    pose.wavePhase !== undefined
      ? waveDeltas(base, pose.wavePhase, waveArm)
      : null;
  const wavew = pose.wavePhase !== undefined ? waveWeight(pose.wavePhase) : 0;
  const emoteKind = pose.emoteKind;
  const emotePhase = pose.emotePhase ?? 0;
  const emoteArm = pose.emoteArm ?? WAVE_ARM;
  const ew =
    emoteKind !== undefined ? emoteArmWeight(emoteKind, emotePhase) : 0;
  const emoted =
    emoteKind !== undefined && ew > 0
      ? emoteArmDeltas(base, emoteKind, emotePhase, emoteArm)
      : null;
  const emotedArms =
    emoteKind !== undefined ? emoteArms(emoteKind, emoteArm) : [];
  const offsets = spheres.map((s, i): V3 => {
    const b = base[i].center;
    // Scene-anchored parts (a floating pet) keep their own idle bob even
    // mid-stride; everything else fades from idle into the walk.
    const iw = walk && !isSceneFixed(s.part) ? 1 - w : 1;
    const d = walk?.[i];
    let x = idle[i][0] * iw + (d ? d[0] * w : 0);
    let y = idle[i][1] * iw + (d ? d[1] * w : 0);
    let z = idle[i][2] * iw + (d ? d[2] * w : 0);
    const seated = sit?.[i];
    if (seated) {
      x += seated[0] * sw;
      y += seated[1] * sw;
      z += seated[2] * sw;
    }
    const moved = dance?.[i].center;
    if (moved) {
      x = x * (1 - dw) + (moved[0] - b[0]) * dw;
      y = y * (1 - dw) + (moved[1] - b[1]) * dw;
      z = z * (1 - dw) + (moved[2] - b[2]) * dw;
    }
    // Drawing gear takes its arm over (at the ready, it keeps some sway).
    const held = draw?.weight[i] ?? 0;
    if (draw && held > 0) {
      const g = draw.deltas[i];
      const keep = draw.keeps[i];
      x = x * keep + g[0] * held;
      y = y * keep + g[1] * held;
      z = z * keep + g[2] * held;
    }
    // A wave takes its arm over (a cast with that arm, after, wins).
    if (wave && s.part === waveArm && wavew > 0) {
      const g = wave[i];
      x = x * (1 - wavew) + g[0] * wavew;
      y = y * (1 - wavew) + g[1] * wavew;
      z = z * (1 - wavew) + g[2] * wavew;
    }
    // A cheer or a mic drop takes its arms over (a cast, after, wins).
    if (emoted && emotedArms.includes(s.part)) {
      const g = emoted[i];
      x = x * (1 - ew) + g[0] * ew;
      y = y * (1 - ew) + g[1] * ew;
      z = z * (1 - ew) + g[2] * ew;
    }
    // A cast takes the casting arm over; the lean adds to whatever else.
    const c = cast?.[i];
    if (c) {
      // The casting arm (and a slam's or a hush's other one) is the
      // cast's alone.
      const owned =
        (s.part === castArm && pose.castStyle !== "bump") ||
        ((pose.castStyle === "slam" || pose.castStyle === "hush") &&
          s.part === otherArm(castArm));
      const own = owned ? cw : 0;
      x = x * (1 - own) + c[0] * cw;
      y = y * (1 - own) + c[1] * cw;
      z = z * (1 - own) + c[2] * cw;
    }
    // A disc caught: its arm jolted back.
    if (pose.catchPhase !== undefined && s.part === pose.catchArm) {
      const j = catchJolt(pose.catchPhase);
      x += j[0] * s.radius;
      y += j[1] * s.radius;
      z += j[2] * s.radius;
    }
    // Plus where the swing put it.
    return [
      x + b[0] - s.center[0],
      y + b[1] - s.center[1],
      z + b[2] - s.center[2],
    ];
  });
  const posed = holdProps(
    spheres,
    offsets,
    drawPhase,
    pose.heldSway,
    heldSwing(pose),
  );
  // With legs, it waves standing on one — not while walking, dancing or
  // seated.
  const tilted =
    pose.wavePhase !== undefined && stage >= 3
      ? waveTilt(
          spheres,
          posed,
          pose.wavePhase,
          waveArm,
          (1 - w) * (1 - dw) * (1 - sw),
        )
      : posed;
  const laid =
    pose.layAngle !== undefined
      ? layBack(spheres, tilted, pose.layAngle, pose.layVel ?? 0)
      : tilted;
  return grounded(spheres, laid, 1 - sw);
}

/** How far back a herzie without legs rolls to lie on its back (radians),
 * and how far its arms fall out to the sides there. */
export const LAY_ANGLE = -1.5;
const LAY_ARMS = 0.7;

/**
 * `offsets` with a herzie that has no legs rolled by `angle` about the
 * middle of its biggest part: negative is back onto its back, a little
 * positive is the rock forward before it goes. It rolls the way a ball
 * does — it travels back by the arc it turns through — and is lowered or
 * raised so the lowest part always rests on the ground it stood on, so it
 * never sinks or floats mid-roll. Arms fall outward as it goes over, and
 * swing on past with `vel` (the angle's speed): the follow-through.
 */
function layBack(
  spheres: Sphere[],
  offsets: V3[],
  angle: number,
  vel: number,
): V3[] {
  const rig = buildRig(spheres);
  if (rig.legs || Math.abs(angle) < 1e-4) return offsets;
  let big = -1;
  spheres.forEach((sp, i) => {
    if (isSceneFixed(sp.part)) return;
    if (big < 0 || sp.radius > spheres[big].radius) big = i;
  });
  if (big < 0) return offsets;
  let at = spheres.map((sp, i) => add(sp.center, offsets[i]));
  const pivot = at[big];
  // Arms fall out to the sides (about each shoulder), more the further back
  // it is, and trail behind the turn.
  const down = Math.min(1, Math.max(0, -angle / -LAY_ANGLE));
  at = at.map((p, i) => {
    const sp = spheres[i];
    const shoulder = rig.shoulders[sp.part];
    if (!shoulder || !(sp.part === "arm-l" || sp.part === "arm-r")) return p;
    const side = LIMB_SIDE[sp.part] ?? 1;
    const swing = LAY_ARMS * down + 0.08 * vel;
    return turnAbout(p, shoulder, -side * swing);
  });
  const turned = at.map((p, i) =>
    isSceneFixed(spheres[i].part) ? p : turnAbout(p, pivot, 0, angle),
  );
  // The lowest part sits where the lowest part stood.
  let rest = Number.NEGATIVE_INFINITY;
  let low = Number.NEGATIVE_INFINITY;
  spheres.forEach((sp, i) => {
    if (isSceneFixed(sp.part)) return;
    rest = Math.max(rest, sp.center[1] + sp.radius);
    low = Math.max(low, turned[i][1] + sp.radius);
  });
  const dy = rest - low;
  // Rolling back: it goes back by the arc it has turned through.
  const roll = spheres[big].radius * Math.max(0, -angle);
  return turned.map((p, i): V3 => {
    const sp = spheres[i];
    if (isSceneFixed(sp.part)) return offsets[i];
    return sub(add(p, [0, dy, roll]), sp.center);
  });
}

/**
 * `offsets` with the herzie moved up or down so its lowest foot is on the
 * ground, by `weight` (0 seated, when it rests on its bottom instead). Each
 * motion keeps a foot planted on its own; blended together they needn't,
 * and this is what keeps a herzie from floating or sinking. It's also the
 * walk's bob: the body drops as the legs spread. No legs, no change.
 */
function grounded(spheres: Sphere[], offsets: V3[], weight: number): V3[] {
  if (weight <= 0) return offsets;
  let rest = Number.NEGATIVE_INFINITY;
  let lowest = Number.NEGATIVE_INFINITY;
  spheres.forEach((sp, i) => {
    // The foot itself, not what's worn on it: a shoe's wing reaches back
    // from the heel, dips as the leg swings, and would bob the herzie.
    if (!isLeg(sp.part) || sp.zone === "wearable") return;
    rest = Math.max(rest, sp.center[1] + sp.radius);
    lowest = Math.max(lowest, sp.center[1] + offsets[i][1] + sp.radius);
  });
  if (rest === Number.NEGATIVE_INFINITY) return offsets;
  const dy = (rest - lowest) * weight;
  if (Math.abs(dy) < 1e-12) return offsets;
  return offsets.map((d, i) =>
    isSceneFixed(spheres[i].part) ? d : [d[0], d[1] + dy, d[2]],
  );
}

function hasSpiritPart(spheres: Sphere[]): boolean {
  return spheres.some((s) => s.part === "spirit");
}

/** Built models for renderCreaturePose, which a host calls every frame:
 * building a creature and its wearables is pure, so it's done once per
 * look. Bounded, since every distinct look adds an entry. */
const poseBuildCache = new Map<
  string,
  CreatureModel & { anchors: AnchorPoint[] }
>();
const POSE_BUILD_CACHE_MAX = 32;

/**
 * Renders a herzie in any pose a game needs: any turn and camera pitch, and
 * anywhere between standing (the idle loop) and walking (the walk cycle).
 * With `walkWeight: 0` and no pitch it draws exactly what
 * renderCreatureAtAngle draws for the same idle frame.
 */
export function renderCreaturePose(
  userId: string,
  stage: number,
  pose: CreaturePose,
  equipped?: Equipped,
  paramsOverride?: CreatureParams,
  cols: number = SW,
  /** Grid rows (default SH): more rows and cols, same framing, finer. */
  rows: number = SH,
): FrameData {
  const key = `${paramsCacheKey(userId, paramsOverride)}:${stage}:${equippedCacheKey(equipped)}:${cols}${rowsKey(rows)}`;
  let built = poseBuildCache.get(key);
  if (!built) {
    const model = buildCreatureModel(
      userId,
      stage,
      equipped,
      paramsOverride,
      cols,
      rows,
    );
    built = {
      ...model,
      anchors: getAnchors(
        model.spheres,
        resolveCreatureParams(userId, paramsOverride),
        stage,
      ),
    };
    if (poseBuildCache.size >= POSE_BUILD_CACHE_MAX) {
      const oldest = poseBuildCache.keys().next().value;
      if (oldest !== undefined) poseBuildCache.delete(oldest);
    }
    poseBuildCache.set(key, built);
  }

  const { spheres } = built;
  const offsets = creaturePoseOffsets(spheres, stage, pose);
  const held = heldPoses(spheres, offsets, pose.drawPhase ?? 0, pose.heldSway);
  const animated = spheres.map((s, i) => {
    const d = offsets[i];
    const prop = s.shape && held[s.part];
    return {
      ...s,
      center: [
        s.center[0] + d[0],
        s.center[1] + d[1],
        s.center[2] + d[2],
      ] as V3,
      shape:
        prop && s.shape
          ? { ...s.shape, axis: prop.turn(s.shape.axis) }
          : s.shape,
    };
  });
  return renderCreatureFrame(
    animated,
    pose.yAngle,
    built.textureType,
    built.anchors,
    built.colors,
    cols,
    built.scheme,
    1,
    pose.pitch,
    rows,
  );
}

export function getCreatureColors(
  userId: string,
  paramsOverride?: CreatureParams,
): {
  dim: string;
  base: string;
  bright: string;
} {
  const params = resolveCreatureParams(userId, paramsOverride);
  return buildColorTriplet(CREATURE_PALETTE[params.colorIndex]);
}

export function clearCreatureCache(): void {
  frameCache.clear();
}
