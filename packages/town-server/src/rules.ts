/**
 * The server's checks on what clients claim. Clients move their own herzies
 * (so walking feels instant), and the server only accepts moves a herzie
 * could really make. It doesn't re-run collisions: the Town is a social
 * space, so walking through a tree with a hacked client isn't worth a
 * physics engine on the server.
 */
import {
  inTownBounds,
  TOWN_MAPS,
  TOWN_SPRINT_SPEED,
  TOWN_TICKETED_MAPS,
  type TownMapId,
} from "@herzies/shared/town-net";

/** The fastest a herzie really goes: a sprint with the most its gear can
 * add (MAX_MOVE_SPEED, +50%; shared items.test.ts keeps the gear inside
 * it). */
const TOP_SPEED = TOWN_SPRINT_SPEED * 1.5;
/** How much faster than that a herzie may seem to go. Packets arrive
 * bunched up, so some slack is needed on top of the real top speed. */
const SPEED_SLACK = 1.2;
/** Distance a herzie may build up while its packets are delayed. */
const MAX_BUDGET = TOP_SPEED * 2;
/** In a fight (the boss room, the Tower, a duel) less: a whole budget
 * there is a step out of a telegraph and back, or across the arena to a
 * boss. A lag spike longer than this is corrected, as fighting games do. */
const FIGHT_BUDGET = TOP_SPEED * 1.25;

function fightRules(map: TownMapId, g?: MoveGuard): boolean {
  return TOWN_TICKETED_MAPS.has(map) || !!g?.fight;
}

function budgetFor(map: TownMapId, g?: MoveGuard): number {
  return fightRules(map, g) ? FIGHT_BUDGET : MAX_BUDGET;
}
/** A jump onto the spawn point is a respawn, which is allowed. */
const SPAWN_TOLERANCE = 1.5;
/** Leeway past the walkable edge, for rounding on the wire. */
const EDGE_TOLERANCE = 0.5;

export type MoveGuard = {
  x: number;
  z: number;
  /** When the last accepted move arrived, ms. */
  at: number;
  /** Distance the herzie may still cover right now. */
  budget: number;
  /** A jump onto the spawn the server sent it on (the Tower's next
   * floor): in a fight, the only one allowed. Spent on use. */
  respawn?: boolean;
  /** In a duel, on a peaceful map: held to a fight's rules (its budget,
   * and no hop onto the spawn to get out of the ring). */
  fight?: boolean;
};

export function newGuard(
  x: number,
  z: number,
  now: number,
  map?: TownMapId,
): MoveGuard {
  return { x, z, at: now, budget: map ? budgetFor(map) : MAX_BUDGET };
}

/** Whether a move to (x, z) at `now` is possible; updates the guard if so. */
export function checkMove(
  g: MoveGuard,
  x: number,
  z: number,
  now: number,
  map: TownMapId,
): boolean {
  const { spawn } = TOWN_MAPS[map];
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (!inTownBounds(map, x, z, EDGE_TOLERANCE)) return false;
  const cap = budgetFor(map, g);
  const elapsed = Math.max(0, now - g.at) / 1000;
  const budget = Math.min(cap, g.budget + elapsed * TOP_SPEED * SPEED_SLACK);
  const distance = Math.hypot(x - g.x, z - g.z);
  // Anywhere peaceful, a jump onto the spawn is a respawn. In a fight it
  // must be one the server sent (or anyone could hop out of a slam).
  const respawn =
    Math.hypot(x - spawn.x, z - spawn.z) <= SPAWN_TOLERANCE &&
    (!fightRules(map, g) || !!g.respawn);
  if (distance > budget && !respawn) return false;
  g.x = x;
  g.z = z;
  g.at = now;
  if (respawn && distance > budget) {
    g.budget = cap;
    g.respawn = false;
  } else g.budget = budget - distance;
  return true;
}

/** Where a newcomer may start: where they say, if it's on the island (or
 * its gangplank: stepping ashore, that's where you join). */
export function startingPoint(
  map: TownMapId,
  x: unknown,
  z: unknown,
): { x: number; z: number } {
  const { spawn } = TOWN_MAPS[map];
  if (
    typeof x === "number" &&
    typeof z === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(z) &&
    inTownBounds(map, x, z, EDGE_TOLERANCE)
  )
    return { x, z };
  return { ...spawn };
}

/** A token bucket: `rate` messages a second, bursts up to `burst`. */
export class RateLimiter {
  private tokens: number;
  private at: number;
  constructor(
    private rate: number,
    private burst: number,
    now: number,
  ) {
    this.tokens = burst;
    this.at = now;
  }

  take(now: number): boolean {
    this.tokens = Math.min(
      this.burst,
      this.tokens + ((now - this.at) / 1000) * this.rate,
    );
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
