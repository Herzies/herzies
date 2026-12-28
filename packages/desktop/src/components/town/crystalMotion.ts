// How the Town's Crystal moves (see Crystal.tsx): its charge gliding to where
// it is, its turning, and the attune — the diamonds drawn in while you cast,
// thrown out as it goes off, and swung back on a spring. No three.js here:
// numbers in, numbers out.

/** What the Crystal's told each frame. */
export type CrystalCue = {
  /** Fill / capacity, above 1 when overcharged. */
  charge: number;
  /** Whether the Crystal's on at all; off, it stands dormant. */
  awake: boolean;
  /** When the last attune went off, and the time now (both in seconds, on
   * the same clock). */
  burstAt: number;
  now: number;
  /** How far through an attune's cast you are, 0 to 1 (1 while the server
   * is being asked); null: not attuning. */
  cast: number | null;
};

export type CrystalMotion = {
  /** The charge as shown: gliding after the real one. */
  charge: number;
  /** 0 dormant to 1 awake. */
  awake: number;
  /** How far the crystal and its diamonds have turned, in radians. */
  turn: number;
  orbit: number;
  /** Where its slow pulse is, in radians, and how far its motes have risen:
   * added up a frame at a time, so a change of pace never makes them jump. */
  pulse: number;
  rise: number;
  /** Where the diamonds are: -1 drawn right in, 0 resting, above 0 thrown
   * out. And how fast they're going. */
  reach: number;
  speed: number;
  /** The attune it last went off for, and seconds since. */
  burstAt: number;
  since: number;
};

export function restingCrystal(): CrystalMotion {
  return {
    charge: 0,
    awake: 0,
    turn: 0,
    orbit: 0,
    pulse: 0,
    rise: 0,
    reach: 0,
    speed: 0,
    burstAt: Number.NEGATIVE_INFINITY,
    since: Number.POSITIVE_INFINITY,
  };
}

/** The most charge that shows: past it, it looks no fuller. */
const MOST = 1.5;
/** How long the charge takes to get most of the way to a new value, filling
 * and draining, in seconds. */
const FILL_TIME = 0.33;
const DRAIN_TIME = 0.4;
/** An attune empties it. The light stays this long after it goes off (s),
 * so the burst is of a full crystal, and then runs out. */
const BURST_HOLD = 0.16;
/** How long it takes to wake or go dormant, in seconds. */
const WAKE_TIME = 0.6;

/** The diamonds' spring: how quickly they swing (radians a second) and how
 * soon they settle (0 never, 1 without swinging back at all). */
const SWING = 8.5;
const SETTLE = 0.24;
/** How hard they're thrown out as it goes off. */
const THROW = 17;
/** Longest step the spring is worked out over (s): a slow frame is taken
 * in several, so it can't fly apart. */
const STEP = 1 / 120;
/** A burst heard of later than this (s) isn't thrown for: the Town wasn't
 * being drawn when it went off. */
const LATE = 0.5;

/** Moves the Crystal on by `dt` seconds. */
export function stepCrystal(
  m: CrystalMotion,
  cue: CrystalCue,
  dt: number,
): void {
  const step = Math.min(dt, 0.1);
  m.since = Math.max(0, cue.now - cue.burstAt);
  if (cue.burstAt !== m.burstAt) {
    m.burstAt = cue.burstAt;
    if (m.since < LATE) m.speed = THROW;
  }

  const to = Math.min(cue.charge, MOST);
  if (to >= m.charge) m.charge += (to - m.charge) * eased(step, FILL_TIME);
  else if (m.since > BURST_HOLD)
    m.charge += (to - m.charge) * eased(step, DRAIN_TIME);
  m.awake += (Number(cue.awake) - m.awake) * eased(step, WAKE_TIME);

  const fill = Math.min(1, m.charge) * m.awake;
  const over = Math.max(0, m.charge - 1) * m.awake;
  // Drawn in slowly at first, then all at once.
  const drawn = cue.cast === null ? 0 : cue.cast * cue.cast;

  const n = Math.max(1, Math.ceil(step / STEP));
  const h = step / n;
  for (let i = 0; i < n; i++) {
    const pull = (-drawn - m.reach) * SWING * SWING;
    m.speed += (pull - m.speed * 2 * SETTLE * SWING) * h;
    m.reach += m.speed * h;
  }

  m.turn += step * m.awake * (0.14 + 0.2 * fill + 0.9 * drawn);
  m.orbit += step * m.awake * (0.22 + 0.5 * fill + 0.3 * over + 3 * drawn);
  m.pulse += step * (0.9 + 1.4 * fill + 0.8 * over);
  m.rise += step * (0.07 + 0.13 * fill + 0.06 * over + 0.4 * drawn);
}

/** The fraction of the way to go in `dt` seconds, for something that takes
 * about `time` to get most of the way: the same at any frame rate. */
function eased(dt: number, time: number): number {
  return 1 - Math.exp(-dt / time);
}

/** How white its glass goes as it goes off, 1 dying away to 0: gone well
 * before the afterglow, so white fades to aqua and never to grey. */
export function crystalFlash(since: number): number {
  return since < FLASH_SECONDS ? (1 - since / FLASH_SECONDS) ** 2 : 0;
}
const FLASH_SECONDS = 0.6;

/** The light it leaves round it, 1 dying away to 0. */
export function crystalAfterglow(since: number): number {
  return since < AFTERGLOW_SECONDS ? (1 - since / AFTERGLOW_SECONDS) ** 2 : 0;
}
const AFTERGLOW_SECONDS = 1.5;

/** How strongly it lights the square at night, 0 to 1: a little when empty,
 * nothing while dormant. */
export function crystalLightLevel(m: CrystalMotion): number {
  const fill = Math.min(1, m.charge);
  const breath = 1 + 0.06 * Math.sin(m.pulse);
  return Math.min(
    1,
    m.awake * (0.12 + 0.68 * fill) * breath + 0.3 * crystalAfterglow(m.since),
  );
}
