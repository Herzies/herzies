/**
 * The water in a herzie that's filled with it (a water skin, see the
 * renderer's WATER_SKINS): how its surface moves as the herzie does, and
 * where it sits.
 *
 * Not a fluid simulation. As in the bottles games fill convincingly (Half-
 * Life: Alyx's, and the shaders made after them), nothing flows: the surface
 * is a shape with a few springs on it, driven by how its container moves,
 * and the shader draws what that shape would show. The springs are a
 * sloshing liquid's own lowest modes, so it moves as one does:
 *
 *  - slosh: the surface tilts. Speed up and the water piles up behind; stop
 *    and it runs on forward; then it rocks back and forth and settles. A
 *    pendulum, driven by the container's acceleration, pulled level by
 *    gravity — and so by less of it in a fall, where the water floats, and
 *    by more on a landing.
 *  - dish: the middle sinks and the rim climbs, or the other way. A landing
 *    throws the water up the walls and it rocks back into a hump; a spin
 *    draws a vortex, the hollow a turning bucket's water takes, once the
 *    water has picked the spin up.
 *  - agitation: how churned up it is. Shaking raises it and it calms on its
 *    own; the ripples, the froth and the bubbles are drawn from it.
 *
 * Where the surface sits is by volume (levelFor): however the body's parts
 * lie and however the surface tilts, the same amount of water is under it.
 *
 * Pure: HerzieModel owns a WaterSim, steps it each frame with where the
 * body's water is, and hands the surface to its glass (herzieMaterial's
 * WATER).
 */

type V3 = [number, number, number];

/** How the water feels. Lengths are in the units its container is tracked
 * in (the world's), times in seconds. */
export interface WaterConfig {
  /** Gravity, in units a second squared: what pulls the surface level. */
  gravity: number;
  /** The slosh's rocking under plain gravity, in cycles a second, and how
   * fast it dies out (its damping ratio: 0 never, 1 without a wobble). */
  frequency: number;
  damping: number;
  /** How hard speeding up throws it (1: the tilt a pendulum would take). */
  thrown: number;
  /** The steepest tilt shown, as a slope (rise over run). Past it the tilt
   * eases off (tanh): the water never climbs out. */
  maxSlope: number;
  /** The dish's own rocking and damping: quicker than the slosh, as a
   * liquid's second mode is. */
  dishFrequency: number;
  dishDamping: number;
  /** How far a gentle shove upward dishes it, rim over middle: in surface
   * radii per g. A walk's bob and a dance's beat are gentle; harder ones
   * throw it little further (see SHOVE_EASE). */
  dishThrown: number;
  /** The deepest dish shown, either way, in surface radii. */
  maxDish: number;
  /** Seconds the water takes to pick up its container's spin. */
  spinUp: number;
  /** How fast shaking churns it up (per second, per g over `steady`), the
   * shaking it takes in its stride (in g: a walk's bob), and the seconds it
   * takes to calm. */
  churn: number;
  steady: number;
  calm: number;
}

// Tuned by eye in the desktop's water lab (/water-lab.html), from a real
// container's numbers: a body half a unit across sloshes at about 2 Hz
// under the herzies' gravity; slowed a little, and under-damped enough to
// rock three or four times, it reads as more water than there is.
export const DEFAULT_WATER_CONFIG: WaterConfig = {
  gravity: 52,
  frequency: 1.55,
  damping: 0.12,
  thrown: 0.5,
  maxSlope: 0.55,
  dishFrequency: 2.3,
  dishDamping: 0.17,
  dishThrown: 0.5,
  maxDish: 0.45,
  spinUp: 0.55,
  churn: 1.9,
  steady: 0.06,
  calm: 1.5,
};

export interface WaterSim {
  /** The surface's tilt: its slope along x and along z (rise over run), and
   * how fast each is changing. */
  slope: [number, number];
  slopeVelocity: [number, number];
  /** How far the rim stands over the middle, in surface radii (negative:
   * the middle's humped), and how fast that's changing. */
  dish: number;
  dishVelocity: number;
  /** How fast the water itself is turning about y, radians a second. */
  spin: number;
  /** How churned up it is, 0 (glassy) to 1. */
  agitation: number;
  /** Seconds it has run: what its ripples and bubbles move by. */
  time: number;
  /** Where its container was at the last step and how fast it was going
   * (smoothed), and how much of that is known yet: 0 nothing, 1 where, 2
   * how fast too. */
  position: V3;
  velocity: V3;
  tracked: 0 | 1 | 2;
}

/** What moves the water this step. */
export interface WaterInput {
  /** Where the middle of the water is, y up, in a space that isn't itself
   * speeding up (the world, or a ship's deck). */
  position: V3;
  /** How fast its container turns about y, radians a second. */
  turnRate: number;
  /** The surface's radius: a vortex's hollow deepens with it. */
  radius: number;
}

/** The surface as drawn: the sim's own, eased off at its limits. */
export interface WaterSurface {
  slopeX: number;
  slopeZ: number;
  dish: number;
  agitation: number;
}

// Fixed substep, so a dropped frame can't blow the springs up.
const SUBSTEP = 1 / 240;
/** Seconds the container's velocity is smoothed over. Moves don't land
 * evenly on frames, and its acceleration is a difference of differences:
 * all noise, unsmoothed. */
const VELOCITY_SMOOTHING = 0.08;
/** Faster than this and it didn't move there, it was put there (a portal, a
 * respawn): nothing is thrown. */
const PLACED_SPEED = 60;
/** The hardest it's thrown, in g: a stop in a single frame is dozens. */
const MAX_THROW = 6;
/** How much of gravity's pull is left in free fall (none would let the
 * surface drift for good), and the most a hard landing makes it. */
const MIN_PULL = 0.04;
const MAX_PULL = 3;
/** How much a container turning under its water churns it, against shaking
 * it: by the rim's speed through the water, as a Froude number. */
const SHEAR_CHURN = 0.15;
/** The shove upward (in g) past which a harder one dishes the surface
 * little further (tanh). A landing is twenty times a dance's bob; drawn in
 * proportion, either the dance wouldn't show or the landing would empty
 * the herzie. */
const SHOVE_EASE = 0.5;
/** How much of a fall's weightlessness humps the surface, against a shove
 * of the same size dishing it: falling, the water has only its own
 * momentum to move it. */
const FLOAT = 0.35;

export function createWaterSim(): WaterSim {
  return {
    slope: [0, 0],
    slopeVelocity: [0, 0],
    dish: 0,
    dishVelocity: 0,
    spin: 0,
    agitation: 0,
    time: 0,
    position: [0, 0, 0],
    velocity: [0, 0, 0],
    tracked: 0,
  };
}

/** Advances it `dt` seconds. */
export function stepWater(
  sim: WaterSim,
  dt: number,
  input: WaterInput,
  config: WaterConfig = DEFAULT_WATER_CONFIG,
): void {
  const span = Math.min(dt, 0.1);
  if (!(span > 0)) return;
  const x = input.position[0];
  const y = input.position[1];
  const z = input.position[2];
  if (!Number.isFinite(x + y + z + input.turnRate + input.radius)) {
    sim.tracked = 0;
    return;
  }
  // How the container sped up this step, in g.
  let ax = 0;
  let ay = 0;
  let az = 0;
  if (sim.tracked > 0) {
    const vx = (x - sim.position[0]) / span;
    const vy = (y - sim.position[1]) / span;
    const vz = (z - sim.position[2]) / span;
    if (Math.hypot(vx, vy, vz) > PLACED_SPEED) {
      sim.tracked = 1;
    } else if (sim.tracked === 1) {
      // The first it's known to be moving at all: that's no speeding up.
      sim.velocity[0] = vx;
      sim.velocity[1] = vy;
      sim.velocity[2] = vz;
      sim.tracked = 2;
    } else {
      const k = 1 - Math.exp(-span / VELOCITY_SMOOTHING);
      const dx = (vx - sim.velocity[0]) * k;
      const dy = (vy - sim.velocity[1]) * k;
      const dz = (vz - sim.velocity[2]) * k;
      sim.velocity[0] += dx;
      sim.velocity[1] += dy;
      sim.velocity[2] += dz;
      const g = config.gravity * span;
      ax = dx / g;
      ay = dy / g;
      az = dz / g;
      const thrown = Math.hypot(ax, ay, az);
      if (thrown > MAX_THROW) {
        ax *= MAX_THROW / thrown;
        ay *= MAX_THROW / thrown;
        az *= MAX_THROW / thrown;
      }
    }
  } else {
    sim.tracked = 1;
  }
  sim.position[0] = x;
  sim.position[1] = y;
  sim.position[2] = z;

  // What's left of gravity's pull on the water, as its container sees it:
  // none in a fall, more than its own pushing off or landing.
  const pull = Math.min(MAX_PULL, Math.max(MIN_PULL, 1 + ay));
  const shove = SHOVE_EASE * Math.tanh(ay / SHOVE_EASE) * (ay > 0 ? 1 : FLOAT);
  const w = config.frequency * Math.PI * 2;
  const wd = config.dishFrequency * Math.PI * 2;
  const { slope, slopeVelocity } = sim;
  let done = 0;
  while (done < span) {
    const h = Math.min(SUBSTEP, span - done);
    done += h;
    // Semi-implicit Euler: stable for a spring at this step size.
    // The slosh: a pendulum in the container, swung back by its speeding up.
    slopeVelocity[0] +=
      (-w * w * (pull * slope[0] + config.thrown * ax) -
        2 * config.damping * w * slopeVelocity[0]) *
      h;
    slopeVelocity[1] +=
      (-w * w * (pull * slope[1] + config.thrown * az) -
        2 * config.damping * w * slopeVelocity[1]) *
      h;
    slope[0] += slopeVelocity[0] * h;
    slope[1] += slopeVelocity[1] * h;
    // The water takes up its container's spin, and hollows as it turns:
    // rim over middle by ω²r²/2g, the paraboloid of a turning bucket.
    sim.spin +=
      (input.turnRate - sim.spin) * (1 - Math.exp(-h / config.spinUp));
    const vortex = Math.min(
      config.maxDish,
      (sim.spin * sim.spin * input.radius) / (2 * config.gravity),
    );
    // The dish: toward the vortex's hollow, and thrown up the walls by
    // whatever shoves the container up under it.
    sim.dishVelocity +=
      (-wd * wd * (pull * (sim.dish - vortex) - config.dishThrown * shove) -
        2 * config.dishDamping * wd * sim.dishVelocity) *
      h;
    sim.dish += sim.dishVelocity * h;
  }
  // However it's thrown about, it stays something that can settle.
  const wild = 4 * config.maxSlope;
  slope[0] = Math.min(wild, Math.max(-wild, slope[0]));
  slope[1] = Math.min(wild, Math.max(-wild, slope[1]));
  sim.dish = Math.min(
    4 * config.maxDish,
    Math.max(-4 * config.maxDish, sim.dish),
  );

  // Shaking it churns it, and so does the glass turning under it.
  const shear =
    (Math.abs(input.turnRate - sim.spin) * input.radius) /
    Math.sqrt(config.gravity * Math.max(input.radius, 1e-6));
  const shaken = Math.hypot(ax, ay, az) + SHEAR_CHURN * shear;
  sim.agitation = Math.min(
    1,
    sim.agitation * Math.exp(-span / config.calm) +
      config.churn * Math.max(0, shaken - config.steady) * span,
  );
  sim.time += span;
}

/** Its container is in another space now (off a ship's deck onto the land),
 * whose axes are the old ones turned `yaw` radians about y: its tilt is
 * turned with them, and where it was is forgotten (it's followed afresh
 * from its next step, so the change itself throws nothing). */
export function reframeWater(sim: WaterSim, yaw: number): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const v of [sim.slope, sim.slopeVelocity]) {
    const [x, z] = v;
    v[0] = x * c + z * s;
    v[1] = -x * s + z * c;
  }
  sim.tracked = 0;
}

/** The surface to draw: into `out` if given. */
export function waterSurface(
  sim: WaterSim,
  config: WaterConfig = DEFAULT_WATER_CONFIG,
  out: WaterSurface = { slopeX: 0, slopeZ: 0, dish: 0, agitation: 0 },
): WaterSurface {
  const steep = Math.hypot(sim.slope[0], sim.slope[1]);
  const eased =
    steep > 1e-9
      ? (config.maxSlope * Math.tanh(steep / config.maxSlope)) / steep
      : 1;
  out.slopeX = sim.slope[0] * eased;
  out.slopeZ = sim.slope[1] * eased;
  out.dish = config.maxDish * Math.tanh(sim.dish / config.maxDish);
  out.agitation = sim.agitation;
  return out;
}

/**
 * How much of a body lies under a plane. `spheres` holds its `count` parts
 * (x, y, z and radius each); the plane is the points p where n·p = d, n a
 * unit vector pointing up out of the water.
 *
 * Each part's own cap, summed: where parts overlap, that counts twice —
 * the same way every time, so a level found for it (levelFor) still holds
 * one amount of water as the parts move.
 */
export function volumeBelow(
  spheres: ArrayLike<number>,
  count: number,
  nx: number,
  ny: number,
  nz: number,
  d: number,
): number {
  let volume = 0;
  for (let i = 0; i < count; i++) {
    const at = i * 4;
    const r = spheres[at + 3];
    // How deep the part stands in it: 0 clear of the water, 2r under it.
    const h = Math.min(
      2 * r,
      Math.max(
        0,
        d -
          (nx * spheres[at] + ny * spheres[at + 1] + nz * spheres[at + 2]) +
          r,
      ),
    );
    volume += (Math.PI / 3) * h * h * (3 * r - h);
  }
  return volume;
}

/** Where a surface with that normal sits to have `volume` under it (see
 * volumeBelow): the plane's d. */
export function levelFor(
  spheres: ArrayLike<number>,
  count: number,
  nx: number,
  ny: number,
  nz: number,
  volume: number,
): number {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const at = i * 4;
    const along =
      nx * spheres[at] + ny * spheres[at + 1] + nz * spheres[at + 2];
    lo = Math.min(lo, along - spheres[at + 3]);
    hi = Math.max(hi, along + spheres[at + 3]);
  }
  if (!(hi > lo)) return 0;
  // The volume only grows with the level: halve the gap down to nothing.
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (volumeBelow(spheres, count, nx, ny, nz, mid) < volume) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
