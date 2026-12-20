import { TOWN_SPRINT_SPEED } from "@herzies/shared";
import { ICE_SPEED, turnToward, WALK_SPEED } from "@herzies/shared/gl";
import { MathUtils } from "three";
import type { TownInput } from "./input";
import { cellAt, onBridge, petWalkable, type TownMap, terrainAt } from "./map";

/** Speeding up and slowing down (per second, MathUtils.damp rates):
 * quick to start, quicker to stop, so it feels responsive but not
 * weightless. */
const ACCELERATION = 10;
const DECELERATION = 14;
/** How much grip the ice gives, times the ground's: slow to get going,
 * and gliding on a good while after you let go. */
export const ICE_GRIP = 0.15;
/** Letting go on ice: it slows this much more gently again than its
 * grip alone would have it — a long glide. */
const ICE_GLIDE = 0.55;

/** Whether a point is on ice: water, frozen over (`ice`, 0–1, past
 * half; see Seasons.ts). Bridges aren't. */
export function onIce(map: TownMap, x: number, z: number, ice: number) {
  return (
    ice > 0.5 &&
    terrainAt(map, ...cellAt(map, x, z)) === "~" &&
    !onBridge(map, x, z)
  );
}

/** Where a pet on foot (the cat spirit) may walk on an island, and where
 * its feet slip: dry land within `reach` (petWalkable), and the water too
 * while it's frozen over (`ice()`, read as it goes: see onIce). */
export function petFooting(
  map: TownMap,
  reach: number,
  ice: () => number,
): {
  walkable: (x: number, z: number) => boolean;
  icy: (x: number, z: number) => boolean;
} {
  const dry = petWalkable(map, reach);
  const icy = (x: number, z: number) => onIce(map, x, z, ice());
  return { walkable: (x, z) => dry(x, z) || icy(x, z), icy };
}
/** Turning to face where it walks: eased, but never faster than this. */
const TURN_RATE = 14;
const MAX_TURN_SPEED = 12;

export type Mover = { vx: number; vz: number; heading: number };

/**
 * One fixed step of the player's intent, before collisions: where it wants
 * to go and which way it faces. Pure, so the controls can be tested
 * without a scene.
 *
 * - WASD walks relative to the camera (`azimuth`, camera-controls'
 *   convention: 0 puts the camera on the +z side, looking toward -z).
 * - Holding the right mouse button turns the herzie with the camera, so
 *   A/D strafe; holding both buttons walks forward.
 * - Holding Shift runs.
 * - Otherwise the herzie turns to face where it walks.
 */
export function stepMover(
  m: Mover,
  input: TownInput,
  azimuth: number,
  dt: number,
  /** Its gear's move speed, as a multiplier (1 + moveSpeed%): the Tailwind
   * Cloak's +8%. Capped by MAX_MOVE_SPEED, which stays inside the server's
   * slack (see items.test.ts), so the server needn't know. */
  speedScale = 1,
  /** How well its feet hold the ground: 1, or ICE_GRIP on ice. */
  grip = 1,
): void {
  // Camera-relative directions on the ground: forward is away from it.
  const fx = -Math.sin(azimuth);
  const fz = -Math.cos(azimuth);
  const rx = Math.cos(azimuth);
  const rz = -Math.sin(azimuth);
  const both = input.mouseLeft && input.mouseRight;
  const ahead = (input.forward || both ? 1 : 0) - (input.back ? 1 : 0);
  const side = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  let mx = fx * ahead + rx * side;
  let mz = fz * ahead + rz * side;
  const len = Math.hypot(mx, mz);
  if (len > 0) {
    mx /= len;
    mz /= len;
  }

  // On ice it's slow to get going, and slower still to stop: it glides.
  const rate =
    len > 0
      ? ACCELERATION * grip
      : DECELERATION * (grip < 1 ? grip * ICE_GLIDE : 1);
  // Holding Shift runs. (The server allows up to TOWN_SPRINT_SPEED.)
  const stride = (input.sprint ? TOWN_SPRINT_SPEED : WALK_SPEED) * speedScale;
  // On ice (less grip), the feet slip: less way made for the same steps.
  const top = grip < 1 ? stride * ICE_SPEED : stride;
  m.vx = MathUtils.damp(m.vx, mx * top, rate, dt);
  m.vz = MathUtils.damp(m.vz, mz * top, rate, dt);

  if (input.mouseRight) {
    m.heading = turnToward(
      m.heading,
      Math.atan2(fx, fz),
      TURN_RATE * 2,
      MAX_TURN_SPEED * 2,
      dt,
    );
  } else if (len > 0) {
    m.heading = turnToward(
      m.heading,
      Math.atan2(mx, mz),
      TURN_RATE,
      MAX_TURN_SPEED,
      dt,
    );
  }
}

/**
 * Which camera azimuth walking is relative to. Normally the camera's own,
 * so W is always "away from the camera". But left-dragging is for looking
 * around: while the left button alone is held the walk keeps its
 * direction, so you can look at something without veering toward it. On
 * release, walking follows the camera again.
 */
export function walkAzimuth(
  previous: number | null,
  cameraAzimuth: number,
  input: TownInput,
): number {
  const lookingAround = input.mouseLeft && !input.mouseRight;
  return lookingAround && previous !== null ? previous : cameraAzimuth;
}
