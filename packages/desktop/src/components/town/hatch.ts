import { RARITIES, RARITY_COLORS } from "@herzies/shared";
import { useSyncExternalStore } from "react";
import * as THREE from "three";
import { awaitGuide } from "../../lib/tutorial";
import {
  type LootTier,
  sfxRiftClose,
  sfxRiftEject,
  sfxRiftOpen,
  sfxRiftWork,
} from "./sfx";
import { RIFT, type Rift } from "./vfx/Rifts";

/**
 * A herzie's hatching, at Home. Nobody's there yet: the world's up, empty,
 * with a name to give (HatchForm). Hatch opens one of the little black
 * holes things drop out of (vfx/Rifts) over where the herzie will stand; it
 * works away as long as its guide's does later (RIFT.smallOpenMs), or until
 * the server has the herzie if that's longer, then lets it drop out, onto
 * its feet. Only then does Home's own UI come up round it, and a little
 * after, its guide (GuideEntrance).
 *
 * The herzie hatched is Home's own (the Player): until it's let go it's
 * drawn at no size (and, before there is one, as a stand-in nobody sees),
 * so the camera stands where Home's does, and its shaders are compiled
 * with the world's.
 *
 * An account's second and third herzies hatch the same way (hatchAnother,
 * from the Select herzie screen), beside the one that's there: that one
 * steps out of sight while the name's given, and the hole lets go of the
 * new one. They get no guide: their player has had the tutorial.
 *
 * Selecting another of the account's herzies swaps them through the same
 * hole (swapOut, from the Select herzie screen): it opens over the one
 * that's there and draws it up, works until the server has made the swap,
 * and lets the other one drop out. No name's asked, and Home's UI, faded
 * while the Select herzie screen's up, stays faded until it's landed: a
 * swap takes as long as its hole does.
 *
 * A module store, like homeMode: the app says who's there and what's asked
 * (main.tsx, HatchForm); the scene draws from it every frame (HatchHole,
 * Player).
 */
export type HatchPhase =
  /** Nobody's hatching: the app as it is. */
  | "none"
  /** Nobody yet: a name's being given. */
  | "naming"
  /** A swap: the hole's open over the herzie that's there, drawing it up. */
  | "in"
  /** Hatch was pressed: the hole's open, working. */
  | "hole"
  /** It's let go: the herzie drops out, lands, and stands there a moment. */
  | "out";

export type HatchState = {
  phase: HatchPhase;
  /** The settings' preview: nothing's registered, the player's own herzie
   * hatches again. */
  preview: boolean;
  /** Another herzie than the one that was there: hatched beside it, or
   * swapped in for it. */
  another: boolean;
  /** Swapped in: one the account has already. No name to give, and Home's
   * UI comes back as soon as it's landed. */
  swap: boolean;
};

/** Every knob in one place. */
export const HATCH = {
  /** The hole: the rarest kind, and as big on screen as the one its guide
   * comes by after it (GuideEntrance), a small one. That one opens nearer
   * Home's camera: this one, higher and further back, is that much bigger
   * in the world. */
  tier: 4 as LootTier,
  radius: RIFT.small * 1.175,
  /** Its middle: this high over where the herzie's feet will stand (its
   * rim clear of the herzie's head), and this far behind that (from the
   * camera), so the herzie comes out in front of it. */
  height: 2.7,
  back: 0.6,
  /** Out of its middle, a speck: growing as it falls to its feet... */
  dropMs: 480,
  /** ...and landing with a squash that springs back. */
  landMs: 520,
  squash: 0.36,
  /** Home's lens is wide: what's high over the herzie is drawn stretched
   * upward (about twice as tall, at the hole). Squashed by this much at
   * the hole's middle, and less on the way down, it looks itself all the
   * way. */
  lens: 0.5,
  /** Standing there, before Home's own UI comes up round it. */
  standMs: 900,
  /** A swap: once the hole's open, the herzie under it is drawn up into
   * its middle in this long... */
  pullMs: 460,
  /** ...and it works at least this long before letting the other out. */
  swapMs: 450,
  /** The herzie's there and nothing's drawing it out (the world's not up,
   * the window's hidden): hatched anyway, after this long. */
  giveUpMs: 4_000,
} as const;

/** It settles on the rarest colour there is. */
const COLOR = new THREE.Color(RARITY_COLORS[RARITIES[RARITIES.length - 1]]);

/** How the hatching herzie is drawn. */
export type HatchPose = {
  /** Its size, of its own (0: not there yet). */
  scale: number;
  /** Squash and stretch, on top: across, and up. */
  wide: number;
  tall: number;
  /** Where its middle is: 1 at the hole's, 0 where it stands. */
  fall: number;
  /** Its shadow on the ground, 0 to 1. */
  shadow: number;
};

let phase: HatchPhase = "none";
let preview = false;
/** Hatching another herzie, or swapping one in: the seed of the one that
 * was there, which the hole mustn't let go of. Null: neither. */
let beside: string | null = null;
let swap = false;
/** A swap's herzie is on its way up: called once it's in the hole (true),
 * or the swap's off before that (false). */
let drawnIn: ((ok: boolean) => void) | null = null;
/** Who's there: the herzie's seed; null: nobody yet; undefined: not known
 * (nobody's logged in, the app's still loading). */
let seed: string | null | undefined;
/** The hole, there (shut) from the naming on: its shaders are compiled
 * before it opens. */
let rift: Rift | null = null;
/** When the herzie landed (performance.now() ms); null: none hatched this
 * run. */
let landedAt: number | null = null;
let hum: { stop: () => void } | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];
let snapshot: HatchState = { phase, preview, another: false, swap };
const listeners = new Set<() => void>();
const pose: HatchPose = { scale: 0, wide: 1, tall: 1, fall: 1, shadow: 0 };

function publish(): void {
  const another = beside !== null;
  if (
    snapshot.phase === phase &&
    snapshot.preview === preview &&
    snapshot.another === another &&
    snapshot.swap === swap
  )
    return;
  snapshot = { phase, preview, another, swap };
  for (const l of listeners) l();
}

function later(fn: () => void, at: number): void {
  timers.push(setTimeout(fn, Math.max(0, at - performance.now())));
}

function clearTimers(): void {
  for (const t of timers) clearTimeout(t);
  timers = [];
}

function quiet(): void {
  hum?.stop();
  hum = null;
}

/** The hole, shut. */
function hole(): Rift {
  return {
    key: "hatch",
    at: new THREE.Vector3(),
    tier: HATCH.tier,
    radius: HATCH.radius,
    color: COLOR.clone(),
    openAt: Number.POSITIVE_INFINITY,
    ejectAt: Number.POSITIVE_INFINITY,
    closeAt: Number.POSITIVE_INFINITY,
    vanish: false,
  };
}

function name(asPreview: boolean): void {
  clearTimers();
  phase = "naming";
  preview = asPreview;
  // Shut, until Hatch is pressed.
  rift = hole();
  publish();
}

function end(): void {
  clearTimers();
  quiet();
  phase = "none";
  preview = false;
  beside = null;
  swap = false;
  rift = null;
  const waiting = drawnIn;
  drawnIn = null;
  publish();
  waiting?.(false);
}

/** The herzie's there, with the hole open: if nothing lets it out (see
 * HATCH.giveUpMs), it's hatched all the same. */
function giveUpAfter(now: number): void {
  later(() => {
    if (phase !== "hole") return;
    landedAt = performance.now();
    if (guided()) awaitGuide(false);
    end();
  }, now + HATCH.giveUpMs);
}

/** Whether the herzie hatching gets a guide: an account's first does. */
function guided(): boolean {
  return !preview && beside === null;
}

/** From main.tsx: who's logged in has this herzie (its seed), has none
 * (null), or isn't known yet (undefined). */
export function feedHatch(next: string | null | undefined): void {
  if (next === seed) return;
  seed = next;
  if (next === undefined) {
    // Logged out mid-hatch: no guide's coming for anyone.
    if (phase === "hole") awaitGuide(false);
    end();
  } else if (next === null) {
    if (phase === "none") name(false);
  } else if (phase === "naming" && !preview) {
    // There without hatching here (it was hatched somewhere else).
    end();
  } else if (phase === "hole") giveUpAfter(performance.now());
}

/** The settings' preview: the player's own herzie, hatching again. */
export function previewHatch(): void {
  if (phase === "none" && typeof seed === "string") name(true);
}

/** The preview's closed. */
export function closeHatchPreview(): void {
  if (preview) end();
}

/** From the Select herzie screen: another herzie, beside the one that's
 * there. Its name's asked for; cancelHatch calls it off. */
export function hatchAnother(): void {
  if (phase !== "none" || typeof seed !== "string") return;
  beside = seed;
  name(false);
}

/** No other herzie after all: the one that's there steps back in. */
export function cancelHatch(): void {
  if (phase === "naming" && beside !== null) end();
}

/**
 * From the Select herzie screen: the herzie that's there is to be swapped
 * for another of the account's. The hole opens over it and draws it up;
 * resolves once it's in (true: now ask the server for the other one, which
 * the hole lets go of when the app's state brings it), or false if there's
 * no swapping now. failSwap lets the first one back out.
 */
export function swapOut(): Promise<boolean> {
  if (phase !== "none" || typeof seed !== "string")
    return Promise.resolve(false);
  const now = performance.now();
  const inAt = now + RIFT.openMs + HATCH.pullMs;
  beside = seed;
  swap = true;
  rift = hole();
  rift.openAt = now;
  rift.ejectAt = inAt + HATCH.swapMs;
  phase = "in";
  sfxRiftOpen();
  hum = sfxRiftWork((rift.ejectAt - now) / 1000, rift.tier);
  publish();
  return new Promise((resolve) => {
    drawnIn = resolve;
    later(() => {
      drawnIn = null;
      phase = "hole";
      // The other one's there already (swapped on another device, just
      // now): out even if nothing draws it.
      if (seed !== beside) giveUpAfter(performance.now());
      publish();
      resolve(true);
    }, inAt);
  });
}

/** No other herzie after all (the server won't swap, or is away): the hole
 * lets the one it took back out. */
export function failSwap(): void {
  if (!swap || phase !== "hole" || !rift) return;
  quiet();
  rift.ejectAt = performance.now();
  letGo();
}

/** Hatch was pressed: the hole opens, and works away. */
export function pressHatch(): void {
  if (phase !== "naming" || !rift) return;
  const now = performance.now();
  rift.openAt = now;
  rift.ejectAt = now + RIFT.smallOpenMs;
  rift.closeAt = Number.POSITIVE_INFINITY;
  phase = "hole";
  sfxRiftOpen();
  hum = sfxRiftWork((rift.ejectAt - now) / 1000, rift.tier);
  // Its guide comes to it once it's out (GuideEntrance).
  if (guided()) awaitGuide();
  // Who's hatching is there already (the preview): out even if nothing
  // draws it. Another herzie isn't until the server's made it (feedHatch).
  if (typeof seed === "string" && seed !== beside) giveUpAfter(now);
  publish();
}

/** No herzie after all (the name's taken, the server's away): the hole
 * shuts, and the name's asked for again. */
export function failHatch(): void {
  if (phase !== "hole" || !rift) return;
  clearTimers();
  quiet();
  rift.ejectAt = rift.closeAt = performance.now();
  sfxRiftClose();
  awaitGuide(false);
  phase = "naming";
  publish();
}

/**
 * From the scene, every frame: `drawn` is the seed of the herzie it's
 * drawing. The hole works until that's the one hatched, then lets it go.
 */
export function stepHatch(now: number, drawn: string): void {
  if (phase !== "hole" || !rift) return;
  if (seed !== drawn || seed === beside) {
    // Not there yet (the server's slow): it keeps working, rather than
    // letting go of nothing. Put off from frame to frame, its rim not yet
    // settling: once the herzie's there it's out as soon as the rim has.
    rift.ejectAt = Math.max(rift.ejectAt, now + RIFT.settleMs + 50);
    return;
  }
  if (now < rift.ejectAt) return;
  letGo();
}

/** The hole lets go, at its `ejectAt`, of the herzie the scene's drawing. */
function letGo(): void {
  if (!rift) return;
  clearTimers();
  const at = rift.ejectAt;
  rift.closeAt = at + RIFT.lingerMs;
  landedAt = at + HATCH.dropMs;
  phase = "out";
  sfxRiftEject(rift.tier);
  later(sfxRiftClose, rift.closeAt);
  // Swapped in, Home's UI comes back once it's landed: no standing first.
  later(end, landedAt + HATCH.landMs + (swap ? 0 : HATCH.standMs));
  publish();
}

/** How the Player's herzie is drawn at `now`; null: as it is (nobody's
 * hatching). The same object each time. */
export function hatchPose(now: number): HatchPose | null {
  if (phase === "none") return null;
  if (phase === "in" && rift) {
    // As it is until the hole's open, then up into its middle: slowly,
    // then all at once, thinning as it goes.
    const u = Math.min(
      1,
      Math.max(0, (now - rift.openAt - RIFT.openMs) / HATCH.pullMs),
    );
    pose.fall = u * u;
    pose.scale = 1 - 0.95 * pose.fall;
    pose.shadow = 1 - pose.fall;
    pose.wide = 1 - 0.3 * u;
    pose.tall = (1 + 0.35 * u) * (1 - HATCH.lens * pose.fall);
    return pose;
  }
  pose.scale = 0;
  pose.wide = pose.tall = pose.fall = 1;
  pose.shadow = 0;
  if (phase !== "out" || !rift) return pose;
  const t = now - rift.ejectAt;
  // Falling: from rest, growing quickly out of a speck, a little stretched.
  const u = Math.min(1, Math.max(0, t / HATCH.dropMs));
  pose.scale = 0.05 + 0.95 * (1 - (1 - u) * (1 - u));
  pose.fall = 1 - u * u;
  pose.shadow = u * u;
  let squash = -0.08 * Math.sin(u * Math.PI);
  // Landed: squashed, and springing back through a little stretch.
  const v = Math.min(1, (t - HATCH.dropMs) / HATCH.landMs);
  if (v > 0)
    squash = HATCH.squash * Math.exp(-4 * v) * Math.sin(v * 3 * Math.PI);
  pose.wide = 1 + squash * 0.7;
  pose.tall = (1 - squash) * (1 - HATCH.lens * pose.fall);
  return pose;
}

/** The hatching herzie's shadow on the ground, 0 to 1 (1 with nobody
 * hatching). */
export function hatchShadow(): number {
  return hatchPose(performance.now())?.shadow ?? 1;
}

/** The hole; null with nobody hatching. Its `at` is the scene's to set. */
export function hatchRift(): Rift | null {
  return rift;
}

/** When the herzie hatched this run landed (performance.now() ms). */
export function hatchLandedAt(): number | null {
  return landedAt;
}

export function getHatch(): HatchState {
  return snapshot;
}

export function useHatch(): HatchState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}

/** For tests: back to how the app starts. */
export function resetHatch(): void {
  seed = undefined;
  landedAt = null;
  end();
}
