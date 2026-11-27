import { MathUtils } from "three";
import { angleDelta } from "./animation.js";
import {
  type CatHost,
  type CatState,
  catPounce,
  newCatState,
  REST_STAND,
  stepCat,
} from "./cat.js";

/*
 * Megabyte, the robot dog spirit: a late-90s toy robot that walks after its
 * herzie. Where it goes and when it rests is the cat's own brain (cat.ts:
 * footsteps, sitting, lying, powering down, fetching, its herzie's prop);
 * this is what makes it a machine on top of that, kept apart from its body
 * (robodogModel.ts) so it can be tested on its own.
 *
 * How it moves, after the toy robots of the time (and what animators do to
 * make a machine move well rather than badly):
 *  - Every joint is a servo: driven toward its goal at a motor's pace, then
 *    a little loose, so it overshoots and settles rather than gliding in.
 *    The whole pose moves as one (sit, lie, power down: every joint starts
 *    and ends together), quick, then still.
 *  - Its head looks about in steps — a turn, a hold, a turn — and hums a
 *    little on its servos once it gets there. Its LED eyes look first.
 *  - What isn't driven swings: floppy hinged ears, its antenna, the tip of
 *    its tail. Follow-through is what keeps the stepped moves from looking
 *    cheap.
 *  - Its face is a visor of LEDs: cyan, green and happy, amber and pulsing
 *    when it's powered down; booting up in steps when it wakes.
 *  - Left standing long enough, now and then it does a backflip (and, every
 *    third time, a spin jump): it gets up, crouches and charges, flips,
 *    lands, and gives you its paw. Ta-da.
 *
 * World space, frame-rate independent (the springs are solved exactly), and
 * allocation-free per step, as the cat is.
 */

// --- LEDs --------------------------------------------------------------------

/** What its eyes show (see DogState.eyeGlyph). */
export const EYE_DOT = 0;
/** ^ ^ */
export const EYE_HAPPY = 1;
/** Flat lines: powered down. */
export const EYE_LINE = 2;
/** Half-height: drowsy. */
export const EYE_SLEEPY = 3;
/** Tall and narrow: locked on to something. */
export const EYE_FOCUS = 4;

/** What colour they are (see DogState.eyeColor). */
export const LED_CYAN = 0;
export const LED_GREEN = 1;
export const LED_AMBER = 2;
export const LED_WHITE = 3;
/** Every colour, round and round: charging up for a trick. */
export const LED_RAINBOW = 4;

// --- Tricks ------------------------------------------------------------------

/** The herzie still this long (seconds), and it's done nothing else lately:
 * a trick, now and then. */
const TRICK_AFTER = 18;
/** At least this long between tricks (seconds of real time); then this many
 * more (picked between) of the herzie standing about. */
const TRICK_GAP = 35;
const TRICK_WAIT = [6, 40] as const;
/** The first: this many seconds (picked between) after TRICK_AFTER. */
const TRICK_FIRST = [0, 8] as const;
/** Every this-many-th trick is a spin jump; the rest are backflips. */
const SPIN_EVERY = 3;

/** A trick's timeline, phase by phase (seconds): it notices it wants to,
 * crouches and charges, launches, is in the air, lands, settles, gives its
 * paw (ta-da), and stands back down. */
const NOTICE = 0.3;
const CROUCH = 0.45;
const LAUNCH = 0.1;
const AIR = 0.62;
const LAND = 0.1;
const SETTLE = 0.3;
const TADA = 1;
const RETURN = 0.35;
const CROUCH_AT = NOTICE;
const LAUNCH_AT = CROUCH_AT + CROUCH;
const AIR_AT = LAUNCH_AT + LAUNCH;
const LAND_AT = AIR_AT + AIR;
const SETTLE_AT = LAND_AT + LAND;
const TADA_AT = SETTLE_AT + SETTLE;
const RETURN_AT = TADA_AT + TADA;
export const TRICK_SECONDS = RETURN_AT + RETURN;
/** How high its middle goes (at size 1): a backflip, and a spin jump. */
const FLIP_HEIGHT = 0.72;
const SPIN_HEIGHT = 0.4;
/** In the air the flip turns fastest through the top (a bit of its speed
 * kept back for the ends). */
const SPIN_EASE = 0.5;

// --- Servos ------------------------------------------------------------------

/** Posture (rest levels a second): quick down, quicker up. Powering down
 * it goes in two drops, a beat between. */
const POSTURE_DOWN = 1.8;
const POSTURE_UP = 3.4;
const POSTURE_FREQUENCY = 2.6;
const POSTURE_DAMPING = 0.5;
const POWER_NOTCH = 2.5;
const POWER_PAUSE = 0.45;
/** The head: its motor's top speed (radians a second), its spring. */
const HEAD_RATE = 2.8;
const HEAD_FREQUENCY = 5.5;
const HEAD_DAMPING = 0.42;
/** Idle, it only turns its head for this much of a change, and holds each
 * look this long (picked between). */
const HEAD_STEP = 0.28;
const HEAD_HOLD = [0.35, 0.9] as const;
/** The hum of its servos once a move lands (radians, for this long). */
const HUM = 0.007;
const HUM_SECONDS = 0.15;
/** Its floppy ears and its antenna: loose springs. */
const EAR_FREQUENCY = 3.8;
const EAR_DAMPING = 0.2;
const ANTENNA_FREQUENCY = 4.5;
const ANTENNA_DAMPING = 0.14;
/** A bump of the body (landing, stopping): how it springs back. */
const BOUNCE_FREQUENCY = 5;
const BOUNCE_DAMPING = 0.35;

// --- Little life -------------------------------------------------------------

/** Waking from powered down: its boot-up, eyes and head (seconds). */
export const BOOT_SECONDS = 1.4;
/** A glitch: a joint snaps and back, its eyes flicker (seconds), every so
 * often (picked between) while it stands about. */
const GLITCH_SECONDS = 0.07;
const GLITCH_EVERY = [20, 40] as const;
/** A curious tilt of its head (seconds), now and then as it looks at the
 * herzie. */
const TILT_SECONDS = 1.2;
/** Its yaps: the jaw opens this long, this far apart. */
const YAP_SECONDS = 0.09;
/** Gait: ground per full cycle (all four feet) at size 1, walking and
 * trotting; a little longer at a dash. Turning on the spot, it steps this
 * many cycles a radian. */
const STRIDE_WALK = 0.5;
const STRIDE_TROT = 0.95;
const TURN_STEPS = 0.2;

export type DogTrick = "none" | "rise" | "flip" | "spin";

/** One joint: where it is, how fast it's going. */
export type Joint = { x: number; v: number };
/** A servo: `drive` walks to its goal no faster than the motor, and the
 * joint follows it on a spring, a little loose. */
export type Servo = Joint & { drive: number };

export type DogState = {
  /** Its getting about: the cat's brain (cat.ts). */
  walk: CatState;
  /** Its gait, by the ground covered (0..1), and where it was last step. */
  phase: number;
  lastX: number;
  lastZ: number;
  lastHeading: number;
  /** Its posture, on the cat's rest levels (0 stand .. 3 powered down),
   * moved as a servo; and how long it's paused at a notch going down. */
  posture: Servo;
  postureWait: number;
  /** Its body bumped up or down (landing, stopping), springing back. */
  bounce: Joint;
  /** Head turn (+: to its left), tilt (+: up) and roll (+: its right ear
   * down), relative to its body; the look it's holding, and for how long
   * more; how long since its last move landed. */
  headYaw: Servo;
  headPitch: Servo;
  headRoll: Servo;
  lookYaw: number;
  lookPitch: number;
  lookFor: number;
  landed: number;
  /** Seconds into a curious head tilt (−1: none), and which way. */
  tilt: number;
  tiltSide: number;
  /** Each ear's flap (radians, + up and out), left then right. */
  earLeft: Joint;
  earRight: Joint;
  /** The tail: its wag (side to side) and lift, and its tip, which lags.
   * The wag's own phase, how hard and fast it wags, and how long more
   * it's wagging hard. */
  tailPan: Joint;
  tailLift: Joint;
  tailTip: Joint;
  wagPhase: number;
  wag: number;
  wagRate: number;
  wagFor: number;
  /** The antenna's bend, forward and sideways (radians). */
  antennaPitch: Joint;
  antennaSide: Joint;
  /** Its jaw (0 shut .. 1 open); yaps still to come, and time to the next. */
  jaw: Joint;
  yaps: number;
  yapIn: number;
  /** Its eyes: what they show (EYE_*), what colour (LED_*), how bright
   * (0..1), and which way they look (−1 its right .. 1 its left). */
  eyeGlyph: number;
  eyeColor: number;
  eyeLevel: number;
  eyeLook: number;
  /** Seconds of happy face left. */
  happy: number;
  /** Seconds into its boot-up (−1: not booting). */
  boot: number;
  /** A glitch: seconds in (−1: none), which joint (0 ear, 1 tail, 2 head),
   * and until the next. */
  glitch: number;
  glitchPart: number;
  glitchIn: number;
  /** Its trick: what (rise: getting up for one), how far in (seconds), how
   * many it's done, the gap since the last, and how long more it waits. */
  trick: DogTrick;
  trickTime: number;
  tricks: number;
  sinceTrick: number;
  trickIn: number;
  /** The trick, as its body shows it: lifted (at size 1), flipped (+: nose
   * up and over backward) and spun (radians); legs tucked in (0..1);
   * crouched (0..1); legs pushed out straight (0..1); its right forepaw
   * raised (0..1); and a shiver as it charges (radians). */
  trickLift: number;
  trickPitch: number;
  trickYaw: number;
  tuck: number;
  crouch: number;
  extend: number;
  paw: number;
  shiver: number;
  /** What it was doing last step, to catch the moment things change. */
  wasHostMoving: boolean;
  wasStill: number;
  wasFetch: CatState["fetch"];
  wasWatching: boolean;
  wasMoving: number;
  wasTwitch: number;
  wasFlick: number;
  wasYawn: number;
  wasHeadYawVelocity: number;
  wasHeadPitchVelocity: number;
  wasLiftVelocity: number;
  wasSpeed: number;
  wasTrickPitch: number;
  wasTrickLift: number;
  wasFlipRate: number;
};

const joint = (): Joint => ({ x: 0, v: 0 });
const servo = (): Servo => ({ x: 0, v: 0, drive: 0 });

export function newDogState(seed = 0): DogState {
  const walk = newCatState(seed);
  const r = walk.random;
  return {
    walk,
    phase: r(),
    lastX: 0,
    lastZ: 0,
    lastHeading: 0,
    posture: servo(),
    postureWait: 0,
    bounce: joint(),
    headYaw: servo(),
    headPitch: servo(),
    headRoll: servo(),
    lookYaw: 0,
    lookPitch: 0,
    lookFor: 0,
    landed: 1,
    tilt: -1,
    tiltSide: 1,
    earLeft: joint(),
    earRight: joint(),
    tailPan: joint(),
    tailLift: joint(),
    tailTip: joint(),
    wagPhase: 0,
    wag: 0,
    wagRate: 2.5,
    wagFor: 0,
    antennaPitch: joint(),
    antennaSide: joint(),
    jaw: joint(),
    yaps: 0,
    yapIn: 0,
    eyeGlyph: EYE_DOT,
    eyeColor: LED_CYAN,
    eyeLevel: 1,
    eyeLook: 0,
    happy: 0,
    boot: -1,
    glitch: -1,
    glitchPart: 0,
    glitchIn: between(r, GLITCH_EVERY),
    trick: "none",
    trickTime: 0,
    tricks: 0,
    sinceTrick: TRICK_GAP,
    trickIn: between(r, TRICK_FIRST),
    trickLift: 0,
    trickPitch: 0,
    trickYaw: 0,
    tuck: 0,
    crouch: 0,
    extend: 0,
    paw: 0,
    shiver: 0,
    wasHostMoving: false,
    wasStill: 0,
    wasFetch: "none",
    wasWatching: false,
    wasMoving: 0,
    wasTwitch: -1,
    wasFlick: -1,
    wasYawn: -1,
    wasHeadYawVelocity: 0,
    wasHeadPitchVelocity: 0,
    wasLiftVelocity: 0,
    wasSpeed: 0,
    wasTrickPitch: 0,
    wasFlipRate: 0,
    wasTrickLift: 0,
  };
}

function between(r: () => number, [lo, hi]: readonly [number, number]) {
  return lo + r() * (hi - lo);
}

/** One damped spring step toward `goal`, solved exactly over `dt`
 * (as cat.ts's springTo), in place. */
function spring(
  j: Joint,
  goal: number,
  frequency: number,
  damping: number,
  dt: number,
): void {
  const omega = 2 * Math.PI * frequency;
  const y = damping * omega;
  const j0 = j.x - goal;
  const decay = Math.exp(-y * dt);
  if (damping >= 1) {
    const j1 = j.v + j0 * omega;
    j.v = (j.v - j1 * omega * dt) * decay;
    j.x = goal + (j0 + j1 * dt) * decay;
    return;
  }
  const w = omega * Math.sqrt(1 - damping * damping);
  const b = (j.v + y * j0) / w;
  const c = Math.cos(w * dt);
  const s = Math.sin(w * dt);
  j.v = decay * ((b * w - y * j0) * c - (j0 * w + y * b) * s);
  j.x = goal + decay * (j0 * c + b * s);
}

/** A servo step: its drive at the motor's pace toward `goal`, the joint
 * sprung after it. */
function drive(
  s: Servo,
  goal: number,
  rate: number,
  frequency: number,
  damping: number,
  dt: number,
): void {
  const d = goal - s.drive;
  const most = rate * dt;
  s.drive += Math.abs(d) <= most ? d : Math.sign(d) * most;
  spring(s, s.drive, frequency, damping, dt);
}

function snap(s: Servo, x: number) {
  s.x = s.drive = x;
  s.v = 0;
}

/** Smooth 0→1→0 over [0, 1]. */
function bump(t: number): number {
  return t <= 0 || t >= 1 ? 0 : Math.sin(t * Math.PI);
}

/** Fast in, eased out (a servo's move, end to end), over [0, 1]. */
function easeOut(t: number): number {
  const u = MathUtils.clamp(t, 0, 1);
  return 1 - (1 - u) ** 3;
}

/** 0 → 1 over [a, b], smoothed. */
const ramp = MathUtils.smoothstep;

/** Whether the herzie's moving, as the cat's brain counts it. */
function moving(speed: number) {
  return speed > 0.3;
}

/** Whether it's free to do a trick now (bar the waiting). */
function trickable(state: DogState, host: CatHost, speed: number): boolean {
  const w = state.walk;
  return (
    !host.afk &&
    !host.dancing &&
    !moving(speed) &&
    w.fetch === "none" &&
    !w.target &&
    !w.following &&
    w.react < 0 &&
    w.stretch < 0 &&
    w.hop < 0 &&
    !w.perched &&
    w.propPlan === "none" &&
    !w.lieDown &&
    !w.homeRush &&
    !w.homeStart &&
    !(host.icy?.(w.position.x, w.position.z) ?? false)
  );
}

/**
 * Moves the dog on by `dt` seconds after its herzie (whose ground speed is
 * `speed`): its getting about (stepCat), then everything a robot does with
 * it. A first step, or a long frame, puts it on its spot, settled.
 */
export function stepDog(
  state: DogState,
  host: CatHost,
  speed: number,
  dt: number,
): void {
  const w = state.walk;
  const fresh = !w.started || dt > 1;
  if (fresh) endTrick(state, false);
  // A trick under way keeps it on its feet where it is.
  w.held = state.trick !== "none";
  stepCat(w, host, speed, dt);
  if (fresh) {
    settleDog(state);
    return;
  }
  if (dt <= 0) return;
  const r = w.random;
  const t = w.clock;
  const hostMoving = moving(speed);

  // --- What's just happened ---------------------------------------------
  // The herzie setting off after a while stood about: it's pleased.
  if (hostMoving && !state.wasHostMoving && state.wasStill > 3) {
    cheer(state, 0.9, 1.4);
    state.yaps = 2;
    state.yapIn = 0;
  }
  // Caught what it went for.
  if (w.fetch === "holding" && state.wasFetch !== "holding") {
    cheer(state, 1.2, 1.6);
    state.bounce.v -= 0.5;
  }
  // Waking from powered down: it boots up. (The cat's brain yawns, then.)
  if (w.yawn >= 0 && state.wasYawn < 0 && state.posture.x > 2.2) {
    state.boot = 0;
  }
  if (state.boot >= 0) {
    state.boot += dt;
    if (state.boot > BOOT_SECONDS) state.boot = -1;
  }
  // Looking over at the herzie: now and then a tilt of its head, or a wag.
  const watching = w.watchFor > 0;
  if (watching && !state.wasWatching && state.posture.x < 1.5) {
    if (r() < 0.35) {
      state.tilt = 0;
      state.tiltSide = r() < 0.5 ? -1 : 1;
    } else if (r() < 0.5) state.wagFor = Math.max(state.wagFor, 1.2 + r());
  }
  state.wasWatching = watching;
  if (state.tilt >= 0) {
    state.tilt += dt;
    if (state.tilt > TILT_SECONDS) state.tilt = -1;
  }
  // Stopping short: it sinks a little and back.
  if (w.moving < 0.3 && state.wasMoving >= 0.3) state.bounce.v -= 0.25;
  state.wasMoving = w.moving;
  state.happy = Math.max(0, state.happy - dt);
  state.wagFor = Math.max(0, state.wagFor - dt);

  // --- Tricks -------------------------------------------------------------
  stepTrick(state, host, speed, dt);

  // --- Gait: by the ground it covers --------------------------------------
  {
    const k = host.scale;
    let moved = Math.hypot(
      w.position.x - state.lastX,
      w.position.z - state.lastZ,
    );
    // A jump across the map (a respawn): no steps for that.
    if (moved > 2 * k) moved = 0;
    const turned = Math.abs(angleDelta(state.lastHeading, w.heading));
    const dash = ramp(w.speed / k, 5.5, 8);
    const stride =
      MathUtils.lerp(STRIDE_WALK, STRIDE_TROT, w.trot) * (1 + 0.3 * dash) * k;
    const pivot = w.speed < 0.3 * k ? turned * TURN_STEPS : 0;
    state.phase = (state.phase + moved / stride + pivot) % 1;
    state.lastX = w.position.x;
    state.lastZ = w.position.z;
    state.lastHeading = w.heading;
  }

  // --- Posture: the whole pose as one move ------------------------------------
  {
    const goal = state.trick === "none" ? w.restTarget : REST_STAND;
    const p = state.posture;
    const up = goal < p.drive;
    // Powering down: a drop, a beat, and the rest of the way.
    let to = goal;
    if (!up && p.drive < POWER_NOTCH && goal > POWER_NOTCH) {
      to = POWER_NOTCH;
      if (Math.abs(p.drive - POWER_NOTCH) < 1e-6) {
        state.postureWait += dt;
        if (state.postureWait > POWER_PAUSE) to = goal;
      }
    } else state.postureWait = 0;
    const rate = up ? POSTURE_UP * (w.following ? 1.4 : 1) : POSTURE_DOWN;
    const wasDriving = p.drive !== to;
    drive(
      p,
      to,
      to > POWER_NOTCH ? rate * 0.5 : rate,
      POSTURE_FREQUENCY,
      POSTURE_DAMPING,
      dt,
    );
    // Arrived: down onto its haunches with a little squash; up with a pop.
    if (wasDriving && p.drive === to) state.bounce.v += up ? 0.12 : -0.2;
  }
  spring(state.bounce, 0, BOUNCE_FREQUENCY, BOUNCE_DAMPING, dt);

  stepHead(state, dt);
  stepLimbs(state, host, dt, watching);
  stepEyes(state, t);

  // --- Glitches ---------------------------------------------------------------
  if (state.glitch >= 0) {
    state.glitch += dt;
    if (state.glitch > GLITCH_SECONDS) state.glitch = -1;
  } else if (
    w.moving < 0.2 &&
    state.posture.x < 1.5 &&
    state.trick === "none" &&
    state.boot < 0
  ) {
    state.glitchIn -= dt;
    if (state.glitchIn <= 0) {
      state.glitch = 0;
      state.glitchPart = Math.floor(r() * 3);
      state.glitchIn = between(r, GLITCH_EVERY);
    }
  }

  state.wasHostMoving = hostMoving;
  state.wasStill = w.still;
  state.wasFetch = w.fetch;
  state.wasTwitch = w.twitch;
  state.wasFlick = w.flick;
  state.wasYawn = w.yawn;
  state.wasSpeed = w.speed;
}

/** Pleased: a happy face and a hard wag, for this long. */
function cheer(state: DogState, face: number, wag: number) {
  state.happy = Math.max(state.happy, face);
  state.wagFor = Math.max(state.wagFor, wag);
}

/** Puts its body where its brain is, all settled: a first sighting, a long
 * gap, or a host that set its brain by hand (sat it down on a stage). */
export function settleDog(state: DogState): void {
  const w = state.walk;
  snap(state.posture, w.rest);
  state.postureWait = 0;
  state.bounce.x = state.bounce.v = 0;
  snap(state.headYaw, 0);
  snap(state.headPitch, 0);
  snap(state.headRoll, 0);
  state.lookYaw = state.lookPitch = 0;
  state.lastX = w.position.x;
  state.lastZ = w.position.z;
  state.lastHeading = w.heading;
  state.wasStill = w.still;
  state.wasHostMoving = false;
  state.wasFetch = w.fetch;
  state.boot = -1;
  stepEyes(state, w.clock);
}

function endTrick(state: DogState, done: boolean) {
  if (done) {
    state.tricks++;
    state.sinceTrick = 0;
    state.trickIn = between(state.walk.random, TRICK_WAIT);
  }
  state.trick = "none";
  state.trickTime = 0;
  state.trickLift = state.trickPitch = state.trickYaw = 0;
  state.tuck = state.crouch = state.extend = state.paw = state.shiver = 0;
  state.walk.held = false;
}

/** Waits for its moment, gets up, and does its trick. */
function stepTrick(state: DogState, host: CatHost, speed: number, dt: number) {
  const w = state.walk;
  state.sinceTrick += dt;
  if (state.trick === "none") {
    if (
      trickable(state, host, speed) &&
      w.still > TRICK_AFTER &&
      state.sinceTrick > TRICK_GAP
    ) {
      state.trickIn -= dt;
      if (state.trickIn <= 0) {
        state.trick = "rise";
        state.trickTime = 0;
        // Powered down: it boots up first.
        if (state.posture.x > 2.2) state.boot = 0;
      }
    }
    return;
  }
  if (state.trick === "rise") {
    // Off it goes after all (the herzie's moving, something to fetch): no
    // trick this time.
    if (!trickable(state, host, speed)) {
      endTrick(state, false);
      return;
    }
    // Up, booted, and still: go.
    if (
      state.boot < 0 &&
      state.posture.x < 0.06 &&
      Math.abs(state.posture.v) < 0.6
    ) {
      state.trick =
        state.tricks % SPIN_EVERY === SPIN_EVERY - 1 ? "spin" : "flip";
      state.trickTime = 0;
    }
    return;
  }
  // Under way: it lands what it started. Past the landing, it cuts the
  // ta-da short if the herzie's off.
  state.trickTime += dt;
  const time = state.trickTime;
  if (
    time >= TRICK_SECONDS ||
    (time > TADA_AT && (moving(speed) || w.target !== null || host.afk))
  ) {
    endTrick(state, true);
    return;
  }
  const flip = state.trick === "flip";
  const turn = Math.PI * 2;
  // Crouching to charge, and the shiver of it at the bottom.
  const crouchIn = ramp(time, CROUCH_AT, CROUCH_AT + CROUCH * 0.65);
  const launch = ramp(time, LAUNCH_AT, AIR_AT);
  state.crouch = crouchIn * (1 - launch);
  state.shiver =
    time > CROUCH_AT + CROUCH * 0.6 && time < LAUNCH_AT ? 0.012 : 0;
  state.extend = bump(
    MathUtils.clamp((time - LAUNCH_AT) / (LAUNCH + AIR * 0.3), 0, 1),
  );
  // Off the ground: a ballistic arc, its middle rising from its launch.
  const kick = flip ? 0.55 : 0;
  let lift = 0;
  let angle = 0;
  if (time < AIR_AT) {
    const u = ramp(time, LAUNCH_AT, AIR_AT);
    lift = 0.05 * u * u;
    angle = kick * u * u;
  } else if (time < LAND_AT) {
    const u = (time - AIR_AT) / AIR;
    const height = flip ? FLIP_HEIGHT : SPIN_HEIGHT;
    lift = height * 4 * u * (1 - u) + 0.05 * (1 - u);
    const eased = u - (SPIN_EASE / turn) * Math.sin(turn * u);
    angle = kick + (turn - kick - 0.12) * eased;
    // Legs in through the top, out again for the landing.
    state.tuck =
      ramp(u, 0, 0.2) * (1 - ramp(u, 0.68, 0.95)) * (flip ? 1 : 0.65);
  } else {
    // Down: the last of the turn, a squash, and settling.
    const u = MathUtils.clamp((time - LAND_AT) / LAND, 0, 1);
    angle = turn - 0.12 * (1 - easeOut(u));
    state.tuck = 0;
    const squash = ramp(time, LAND_AT, SETTLE_AT);
    state.crouch = 0.55 * squash * (1 - ramp(time, SETTLE_AT, TADA_AT));
  }
  // The landing: a thump, and pleased with itself.
  if (time - dt < LAND_AT && time >= LAND_AT) {
    state.bounce.v -= 1.1;
    cheer(state, TADA + SETTLE + LAND, TADA + SETTLE + 0.4);
    state.yaps = 2;
    state.yapIn = SETTLE;
  }
  state.trickLift = lift;
  state.trickPitch = flip ? angle : 0;
  state.trickYaw = flip ? 0 : angle;
  // Ta-da: its right forepaw up.
  state.paw =
    ramp(time, TADA_AT, TADA_AT + 0.18) *
    (1 - ramp(time, RETURN_AT - 0.2, RETURN_AT));
}

/** Its head: where its brain wants it to look, turned in steps, by servo. */
function stepHead(state: DogState, dt: number) {
  const w = state.walk;
  const r = w.random;
  // Where to look: its brain's look (the quick one, its ears' lead).
  let yaw = w.earYaw;
  let pitch = w.headPitch;
  let roll = 0;
  let stepped = w.moving < 0.4 && state.trick === "none" && state.boot < 0;
  if (state.boot >= 0) {
    // Self-test: left, right, centre.
    const b = state.boot;
    yaw = b < 0.6 ? 0 : b < 0.85 ? 0.3 : b < 1.1 ? -0.3 : 0;
    pitch = 0;
  }
  if (state.trick !== "none" && state.trick !== "rise") {
    const time = state.trickTime;
    stepped = false;
    if (time < LAUNCH_AT) {
      // Eyes up, at what it's about to do.
      yaw = 0;
      pitch = 0.22;
    } else if (time < TADA_AT) {
      yaw = 0;
      pitch = time < LAND_AT ? -0.25 : 0;
    } else {
      // Ta-da: at the herzie, head cocked.
      pitch = 0.1;
      roll = 0.26;
    }
  }
  if (state.tilt >= 0) {
    const u = state.tilt / TILT_SECONDS;
    roll += state.tiltSide * 0.38 * (u < 0.85 ? 1 : 0);
  }
  // Idle, it holds a look until there's enough of a change, or a while's
  // gone by and there's any at all.
  state.lookFor -= dt;
  if (!stepped) {
    state.lookYaw = yaw;
    state.lookPitch = pitch;
    state.lookFor = 0;
  } else {
    const off = Math.max(
      Math.abs(yaw - state.lookYaw),
      Math.abs(pitch - state.lookPitch),
    );
    if (off > HEAD_STEP || (state.lookFor <= 0 && off > 0.05)) {
      state.lookYaw = yaw;
      state.lookPitch = pitch;
      state.lookFor = between(r, HEAD_HOLD);
    }
  }
  drive(
    state.headYaw,
    state.lookYaw,
    HEAD_RATE,
    HEAD_FREQUENCY,
    HEAD_DAMPING,
    dt,
  );
  drive(
    state.headPitch,
    state.lookPitch,
    HEAD_RATE,
    HEAD_FREQUENCY,
    HEAD_DAMPING,
    dt,
  );
  drive(state.headRoll, roll, 3.2, 5, 0.4, dt);
  // Arrived (its motors at the look, the joints all but still): its servos
  // hum a moment. −1 while it's on the move.
  const arrived =
    state.headYaw.drive === state.lookYaw &&
    state.headPitch.drive === state.lookPitch &&
    Math.abs(state.headYaw.v) < 0.08 &&
    Math.abs(state.headPitch.v) < 0.08;
  if (!arrived) state.landed = -1;
  else state.landed = state.landed < 0 ? 0 : state.landed + dt;
}

/** How much its servos hum right now (radians). */
export function dogHum(state: DogState): number {
  const l = state.landed;
  return l >= 0 && l < HUM_SECONDS ? HUM * (1 - l / HUM_SECONDS) : 0;
}

/** Ears, tail, antenna and jaw: the loose bits, and the wagging. */
function stepLimbs(
  state: DogState,
  host: CatHost,
  dt: number,
  watching: boolean,
) {
  const w = state.walk;
  const p = state.posture.x;
  const sleep = MathUtils.clamp(p - 2, 0, 1);
  const lie = MathUtils.clamp(p - 1, 0, 1);
  const tricking = state.trick === "flip" || state.trick === "spin";
  const happy = state.happy > 0;

  // How the body's moving: what the loose bits feel.
  const liftVelocity =
    (state.trickLift - state.wasTrickLift) / dt + state.bounce.v;
  const lift = (liftVelocity - state.wasLiftVelocity) / dt;
  state.wasLiftVelocity = liftVelocity;
  state.wasTrickLift = state.trickLift;
  const forward = (w.speed - state.wasSpeed) / dt / host.scale;
  const flipRate = (state.trickPitch - state.wasTrickPitch) / dt;
  state.wasTrickPitch = state.trickPitch;
  const yawAccel = (state.headYaw.v - state.wasHeadYawVelocity) / dt;
  const pitchAccel = (state.headPitch.v - state.wasHeadPitchVelocity) / dt;
  state.wasHeadYawVelocity = state.headYaw.v;
  state.wasHeadPitchVelocity = state.headPitch.v;

  // Ears: up when it's alert or pleased, down powered down, pinned back
  // charging for a trick; flopping with every bump.
  let ear = 0.2;
  if (happy || watching) ear = 0.42;
  if (w.fetch === "going" || w.fetch === "pounce") ear = 0.5;
  ear = MathUtils.lerp(ear, -0.05, lie);
  ear = MathUtils.lerp(ear, -0.45, sleep);
  if (tricking) ear = MathUtils.lerp(ear, -0.3, state.crouch);
  ear += w.moving * 0.08 * Math.sin(state.phase * Math.PI * 4);
  for (const side of [-1, 1] as const) {
    const e = side < 0 ? state.earLeft : state.earRight;
    e.v -= lift * 1.3 * dt;
    e.v += yawAccel * side * 0.8 * dt;
    // A twitch (its brain's): the one ear flicks up.
    if (w.twitch >= 0 && state.wasTwitch < 0 && w.twitchEar === side) e.v += 7;
    spring(e, ear, EAR_FREQUENCY, EAR_DAMPING, dt);
  }

  // Tail: wagging, a servo's wag (it hits the ends), the tip whipping
  // after it.
  if (w.flick >= 0 && state.wasFlick < 0 && p < 2.5)
    state.wagFor = Math.max(state.wagFor, 0.8);
  let amount = 0;
  let rate = 2.5;
  if (state.wagFor > 0 || happy) {
    amount = 0.6;
    rate = 4;
  } else if (w.moving > 0.4) {
    amount = 0.25;
    rate = 2.5;
  } else if (watching) amount = 0.35;
  amount *= 1 - sleep;
  if (tricking && state.trickTime < AIR_AT) amount = 0;
  state.wag = MathUtils.damp(state.wag, amount, 8, dt);
  state.wagRate = MathUtils.damp(state.wagRate, rate, 4, dt);
  state.wagPhase = (state.wagPhase + state.wagRate * dt) % 1;
  const s = Math.sin(state.wagPhase * Math.PI * 2);
  const wave = Math.sign(s) * Math.abs(s) ** 0.55;
  const pan = state.wag * wave - w.turnRate * 0.08;
  spring(state.tailPan, pan, 9, 0.55, dt);
  let raise = MathUtils.lerp(0.45, 0.75, Math.min(1, state.wag * 1.6));
  raise = MathUtils.lerp(raise, 0.1, lie);
  raise = MathUtils.lerp(raise, -0.15, sleep);
  if (tricking) raise = MathUtils.lerp(raise, 0.9, state.crouch);
  spring(state.tailLift, raise, 4, 0.5, dt);
  spring(state.tailTip, state.tailPan.x, 6, 0.3, dt);

  // Antenna: whipped about by everything.
  const flipAccel = (flipRate - state.wasFlipRate) / dt;
  state.wasFlipRate = flipRate;
  state.antennaPitch.v +=
    (lift * 1.2 + forward * 0.4 - pitchAccel * 0.6 - flipAccel * 0.12) * dt;
  state.antennaSide.v -= yawAccel * 0.9 * dt;
  spring(state.antennaPitch, 0, ANTENNA_FREQUENCY, ANTENNA_DAMPING, dt);
  spring(state.antennaSide, 0, ANTENNA_FREQUENCY, ANTENNA_DAMPING, dt);

  // Jaw: yaps, a mouthful when it's carrying something, an idle yawn.
  let jaw = 0;
  if (w.fetch === "holding" || w.fetch === "returning") jaw = 0.25;
  if (w.yawn >= 0 && state.boot < 0) jaw = 0.8 * bump(w.yawn / 1.3);
  if (state.yaps > 0) {
    state.yapIn -= dt;
    if (state.yapIn <= -YAP_SECONDS) {
      state.yaps--;
      state.yapIn = YAP_SECONDS;
    } else if (state.yapIn <= 0) jaw = 1;
  }
  spring(state.jaw, jaw, 10, 0.6, dt);
}

/** Its eyes: what its face says right now. */
function stepEyes(state: DogState, t: number) {
  const w = state.walk;
  const p = state.posture.x;
  let glyph = EYE_DOT;
  let color = LED_CYAN;
  let level = 1;
  const time = state.trickTime;
  const tricking = state.trick === "flip" || state.trick === "spin";
  if (state.boot >= 0) {
    // Boot: a flash, dark, then up in four steps.
    const b = state.boot;
    if (b < 0.06) color = LED_WHITE;
    else if (b < 0.22) level = 0;
    else if (b < 0.62) level = Math.ceil((b - 0.22) / 0.1) / 4;
  } else if (tricking && time < LAND_AT) {
    color = LED_RAINBOW;
    glyph = time < LAUNCH_AT ? EYE_FOCUS : EYE_DOT;
  } else if (state.happy > 0) {
    color = LED_GREEN;
    glyph = EYE_HAPPY;
    // Landing a trick: two flashes.
    if (tricking && time > TADA_AT && time < TADA_AT + 0.72)
      level = Math.floor((time - TADA_AT) / 0.18) % 2 ? 0.25 : 1;
  } else if (p > 2) {
    // Powering down: dimmer in three drops; then a slow amber pulse.
    const s = MathUtils.clamp(p - 2, 0, 1);
    if (s > 0.9) {
      color = LED_AMBER;
      glyph = EYE_LINE;
      level = 0.2 + 0.1 * Math.sin(t * Math.PI * 2 * 0.2);
    } else {
      glyph = EYE_SLEEPY;
      level = 1 - 0.75 * (Math.floor(s * 3.33) / 3);
    }
  } else if (w.yawn >= 0) {
    glyph = EYE_LINE;
  } else if (p > 1.5) {
    glyph = EYE_SLEEPY;
    level = 0.8;
  } else if (w.fetch === "going" || w.fetch === "pounce") {
    glyph = EYE_FOCUS;
  }
  // Blinks: the display off a moment.
  if (
    glyph !== EYE_LINE &&
    state.boot < 0 &&
    w.blink >= 0 &&
    w.blink < 0.08 &&
    !tricking
  )
    level = 0;
  // A glitch: a flicker.
  if (state.glitch >= 0 && state.glitch < 0.035) level *= 0.2;
  state.eyeGlyph = glyph;
  state.eyeColor = color;
  state.eyeLevel = level;
  // They look where the head's about to go.
  state.eyeLook = MathUtils.clamp(
    (state.lookYaw - state.headYaw.x) * 2.2,
    -1,
    1,
  );
}

/** A glitch's snap on joint `part` (0 ear, 1 tail, 2 head), right now. */
export function dogGlitch(state: DogState, part: number): number {
  return state.glitch >= 0 && state.glitchPart === part ? 1 : 0;
}

/** How far into its pounce (or a hop) it is, 0..1, or −1 (the cat's). */
export function dogPounce(state: DogState): number {
  return catPounce(state.walk);
}

export const DOG_TIMING = {
  TRICK_AFTER,
  TRICK_GAP,
  TRICK_SECONDS,
  AIR_AT,
  LAND_AT,
  TADA_AT,
  BOOT_SECONDS,
} as const;
