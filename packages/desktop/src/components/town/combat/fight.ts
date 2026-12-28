import {
  type ClassRole,
  getItemIcon,
  ITEMS,
  isSkillId,
  SKILL_DEFS,
  type SkillId,
} from "@herzies/shared";
import { BOSS_STAND } from "@herzies/shared/combat";
import { MOB, towerXpPerKill } from "@herzies/shared/tower";
import type {
  BossTelegraph,
  FightState,
  LootDrop,
  RaidState,
  ServerMessage,
  SkillRefusal,
  TowerFloor,
  TowerMob,
} from "@herzies/shared/town-net";
import { TOWN_TICK_MS } from "@herzies/shared/town-net";
import { useSyncExternalStore } from "react";
import { logActivity } from "../../../lib/activity";
import { notify } from "../../../lib/notices";
import { townSave } from "../runtime";
import {
  sfxBleedStack,
  sfxChannel,
  sfxCymbalClang,
  sfxCymbalThrow,
  sfxDomeBlock,
  sfxDomeUp,
  sfxDown,
  sfxForbiddenThrow,
  sfxHurt,
  sfxImpact,
  sfxPortal,
  sfxRevive,
  sfxSlam,
  sfxStun,
  sfxTaunt,
  sfxWarn,
} from "../sfx";
import { setHpNow, setRegenFrozen } from "../vitals";
import { discLanded, setBleed } from "./bleeds";
import {
  pushBleedNumber,
  pushDamageNumber,
  pushHealNumber,
  pushHurtNumber,
  pushStunLabel,
} from "./DamageNumbers";
import { noteDomeHit, removeDome } from "./domes";
import { drawDelayMs } from "./drawDelay";
import { setBossResults } from "./results";
import {
  clearBuff,
  emitSkills,
  entityAt,
  noteSkillCast,
  resetSkills,
  setBuff,
  setChannel,
  setReadyAt,
  skills,
} from "./skills";
import { beginSlam, cancelSlam } from "./slams";
import { resetHealers, setHealer } from "./stance";
import { combat, shake } from "./state";
import { stuns } from "./stuns";
import { cancelCymbal, catchCymbal, throwCymbal } from "./traps";
import type { Vec3 } from "./waves";
import { waveField } from "./waves";

/**
 * The boss fight as the client holds it: what the Town server last said,
 * on the client's own clock. Written by {@link handleBossMessage} from the
 * socket, read by the frame loop (the boss, the floor shapes) and, through
 * {@link useBossFight}, by the HUD.
 */

/** A shape on the floor, with its times on this machine's clock
 * (`performance.now()` ms). */
export type FloorShape = BossTelegraph & {
  /** When it appeared, and when it lands, locally. */
  from: number;
  lands: number;
  /** When it landed (null: still coming), and whether it hit you. */
  resolvedAt: number | null;
};

export type Closing = {
  why: "victory" | "escaped" | "sealed" | "wiped";
  /** performance.now() ms the room shuts. */
  at: number;
};

export const bossFight = {
  /** In the boss room, in a fight. */
  on: false,
  event: "",
  hp: 0,
  maxHp: 1,
  phase: 1 as 1 | 2 | 3,
  shapes: [] as FloorShape[],
  /** Everyone's health in the room, by entity id. */
  health: new Map<number, { hp: number; maxHp: number }>(),
  you: null as number | null,
  closing: null as Closing | null,
  /** The boss fell: who landed the blow (an entity id), and when
   * (performance.now() ms). */
  victory: null as { by: number; at: number } | null,
  /** What's been dropped for you, a batch per drop (boss loot, each Tower
   * kill that paid one): every batch stays on the ground until it's picked
   * up or you leave. Dropped by LootDrops. */
  loots: [] as LootBatch[],
  /** In the Tower: the floor (its mobs are in {@link towerMobs}), and when
   * its mobs enrage (performance.now() ms; null from an older server). */
  tower: null as
    | (Omit<TowerFloor, "mobs" | "enrageIn"> & { enrageAt: number | null })
    | null,
  /** When the boss was last hit and when you last were (performance.now()
   * ms), for the bar's flash and the screen's. */
  bossHitAt: Number.NEGATIVE_INFINITY,
  youHitAt: Number.NEGATIVE_INFINITY,
  /** When the boss last slammed the floor, for it to rear and drop. */
  slammedAt: Number.NEGATIVE_INFINITY,
  /** In the cave: the raid (its times on this machine's clock), or null
   * (the Tower, or an older server without a lobby). */
  raid: null as RaidView | null,
  /** Your place so far in your own role's award (see AwardMine), of how
   * many are in its ranking. */
  standing: null as { role: ClassRole; rank: number; of: number } | null,
  /** Where the boss has been, newest last (drawn a moment behind, like a
   * mob: see {@link bossNow}). */
  bossPath: [] as { at: number; x: number; z: number; yaw: number }[],
  /** What the boss is saying, until when (performance.now() ms). */
  say: null as { text: string; until: number } | null,
};

/** The raid as the client holds it: RaidState with its times local
 * (performance.now() ms), and whether you're in the fight. */
export type RaidView = Omit<
  RaidState,
  "startsAt" | "lockedAt" | "enrageAt" | "hardAt" | "you"
> & {
  startsAt: number;
  lockedAt: number | null;
  enrageAt: number | null;
  hardAt: number | null;
  you: "in" | "out" | "watching";
};

/** One drop of loot: what you got (the pending drops behind it; an empty
 * id is a dev drop, nothing to collect), and when the room said so
 * (performance.now() ms). */
export type LootBatch = {
  id: number;
  drops: LootDrop[];
  at: number;
  /** Tossed down in front of you (the dev drop), not out of the boss. */
  here?: boolean;
  /** Out of a Tower mob, where it fell. */
  from?: { x: number; z: number };
};

/** One Tower mob as the client holds it: the last few places the server
 * said it was (for drawing it smoothly, a moment behind), its health, and
 * when it fell. */
export type MobView = {
  id: number;
  /** Its kind (MOB_KINDS), and whether it's an elite (1) or the Warden. */
  kind: "brute" | "spitter" | "lunger";
  rank: 0 | 1 | 2;
  hp: number;
  maxHp: number;
  /** Winding up a swing. */
  windup: boolean;
  samples: { at: number; x: number; z: number; yaw: number }[];
  /** performance.now() ms it fell (null: up). */
  downAt: number | null;
  /** performance.now() ms it was last hit, for the flash. */
  hitAt: number;
};

/** The Tower's mobs, by id. */
export const towerMobs = new Map<number, MobView>();

/** How many of the floor's mobs are still up. */
export function mobsLeft(): number {
  let n = 0;
  for (const m of towerMobs.values()) if (m.downAt === null) n++;
  return n;
}

/** A gap in samples longer than this was the thing standing still: pin
 * its old spot just before the new one rather than glide across the gap. */
const QUIET_GAP_MS = TOWN_TICK_MS * 2.5;

/** Where the boss stands at `at` (performance.now() ms; drawn a moment
 * behind the newest word, like a mob), and which way it faces. Its home
 * until the server says otherwise. */
export function bossNow(
  at: number = performance.now() - drawDelayMs(),
  /** Written into and returned, for a caller that asks every frame. */
  out: { x: number; z: number; yaw: number } = { x: 0, z: 0, yaw: 0 },
): {
  x: number;
  z: number;
  yaw: number;
} {
  const s = bossFight.bossPath;
  if (!s.length) {
    out.x = BOSS_STAND.x;
    out.z = BOSS_STAND.z;
    out.yaw = Math.PI;
    return out;
  }
  return sampleAt(s, at, out);
}

/** Where something is at `at`, between its (in order, at least one)
 * samples, its yaw turned the short way round; held at the first or the
 * last outside them. Written into `out`, and returned. */
function sampleAt<T extends { x: number; z: number; yaw: number }>(
  s: readonly { at: number; x: number; z: number; yaw: number }[],
  at: number,
  out: T,
): T {
  for (let i = s.length - 1; i > 0; i--) {
    const a = s[i - 1];
    const b = s[i];
    if (a.at <= at && at <= b.at) {
      const k = b.at > a.at ? (at - a.at) / (b.at - a.at) : 1;
      let dy = b.yaw - a.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      out.x = a.x + (b.x - a.x) * k;
      out.z = a.z + (b.z - a.z) * k;
      out.yaw = a.yaw + dy * k;
      return out;
    }
  }
  const p = at < s[0].at ? s[0] : s[s.length - 1];
  out.x = p.x;
  out.z = p.z;
  out.yaw = p.yaw;
  return out;
}

/** Add a sample to a path, in order, pinning the old spot after a quiet
 * spell, and keep the last `keep`. */
function pushSample(
  s: { at: number; x: number; z: number; yaw: number }[],
  at: number,
  x: number,
  z: number,
  yaw: number,
  keep: number,
) {
  const last = s[s.length - 1];
  if (last && at <= last.at) return;
  if (last && at - last.at > QUIET_GAP_MS)
    s.push({ at: at - TOWN_TICK_MS, x: last.x, z: last.z, yaw: last.yaw });
  s.push({ at, x, z, yaw });
  while (s.length > keep) s.shift();
}

function pushBossAt(x: number, z: number, yaw: number, at: number) {
  pushSample(bossFight.bossPath, at, x, z, yaw, 8);
}

function raidView(r: RaidState, clock: Clock, you?: RaidView["you"]): RaidView {
  return {
    ...r,
    startsAt: clock.toLocal(r.startsAt),
    lockedAt: r.lockedAt !== undefined ? clock.toLocal(r.lockedAt) : null,
    enrageAt: r.enrageAt !== undefined ? clock.toLocal(r.enrageAt) : null,
    hardAt: r.hardAt !== undefined ? clock.toLocal(r.hardAt) : null,
    you: you ?? r.you ?? bossFight.raid?.you ?? "in",
  };
}

/** What a refused skill says, when the player can do something about it
 * (the room's refusals, and the ones the app can see coming). */
export const REFUSALS: Record<SkillRefusal, string> = {
  "no-target": "No one knocked out near enough to bring back.",
  "not-yet": "That only works once the fight is on.",
  instrument: "Your class's skills need its instrument in your main hand.",
  duel: "That skill doesn't work in a duel.",
  wilds: "That skill doesn't work on other herzies.",
};

/** Where a mob is at `at` (performance.now() ms), between its samples. */
export function mobAt(
  m: MobView,
  at: number,
  /** Written into and returned, for a caller that asks every frame. */
  out: { x: number; z: number; yaw: number } = { x: 0, z: 0, yaw: 0 },
): { x: number; z: number; yaw: number } {
  if (!m.samples.length) {
    out.x = 0;
    out.z = 0;
    out.yaw = 0;
    return out;
  }
  return sampleAt(m.samples, at, out);
}

/** A stun the server just told of, ending at `until` (local ms), on
 * something at (x, y, z): the word over it, and its sound. Only once per
 * stun (`was` is the end already known). */
function announceStun(
  until: number,
  was: number,
  now: number,
  at: readonly [number, number, number],
) {
  if (until <= now || until <= was + 50) return;
  pushStunLabel(at);
  sfxStun();
}

function syncMobs(
  mobs: readonly TowerMob[],
  now: number,
  toLocal?: (serverTime: number) => number,
) {
  for (const w of mobs) {
    let m = towerMobs.get(w.id);
    if (!m) {
      m = {
        id: w.id,
        kind: w.k ?? "brute",
        rank: w.e ?? 0,
        hp: w.hp,
        maxHp: w.maxHp,
        windup: false,
        samples: [],
        downAt: null,
        hitAt: Number.NEGATIVE_INFINITY,
      };
      towerMobs.set(w.id, m);
    }
    m.hp = w.hp;
    m.maxHp = w.maxHp;
    m.windup = w.s === 1;
    pushSample(m.samples, now, w.x, w.z, w.yaw, 6);
    if (w.st !== undefined && toLocal) {
      const until = toLocal(w.st);
      const was = stuns.mobs.get(w.id) ?? 0;
      stuns.mobs.set(w.id, until);
      announceStun(until, was, now, [w.x, MOB.top + 0.5, w.z]);
    }
  }
}

function setTower(f: TowerFloor, now: number) {
  const was = bossFight.tower;
  if (!was || was.floor !== f.floor) towerMobs.clear();
  const { mobs, enrageIn, ...floor } = f;
  bossFight.tower = {
    ...floor,
    enrageAt: enrageIn === undefined ? null : now + enrageIn,
  };
  syncMobs(mobs, now);
}

/** Tells one drop of loot from the next (LootDrops keys on it). */
let lootSeq = 0;
/** A crit's hit-stop, ms: the world holds still a beat. */
const CRIT_STOP_MS = 60;
/** How long after a blow felt to land here the server's word on it may
 * take (a round trip, and some): within it, the word adds no second thud. */
const MELEE_FELT_MS = 500;
/** The least time between two impact sounds from hits landing at once. */
const IMPACT_GAP_MS = 45;
/** When the boss's warning last sounded (performance.now() ms). */
let lastWarnAt = Number.NEGATIVE_INFINITY;

/** A tiny store that tells its listeners at most once a frame: a burst of
 * messages in one frame (each is its own task, so React can't batch them)
 * re-renders once. */
function frameStore() {
  let version = 0;
  let queued = false;
  const listeners = new Set<() => void>();
  const flush = () => {
    queued = false;
    version++;
    for (const l of listeners) l();
  };
  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };
  const get = () => version;
  return {
    emit() {
      if (queued) return;
      queued = true;
      if (typeof requestAnimationFrame === "function")
        requestAnimationFrame(flush);
      else queueMicrotask(flush);
    },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

/** The fight's shape: stages, floor shapes, minions, lines, the end. */
const shapeStore = frameStore();
/** Health only (the boss's and everyone's): it changes on nearly every
 * tick of a fight, and only the HUD shows it. */
const hpStore = frameStore();
const emit = shapeStore.emit;
const emitHp = hpStore.emit;

/** Re-render when the fight changes shape (not every frame, nor on every
 * hit: see {@link useBossHp}). */
export function useBossFight(): number {
  return shapeStore.use();
}

/** Re-render when anyone's health (the boss's too) changes. */
export function useBossHp(): number {
  return hpStore.use();
}

/** Out of the boss room: forget the fight. */
export function resetBossFight(): void {
  if (
    !bossFight.on &&
    !bossFight.shapes.length &&
    !bossFight.closing &&
    !bossFight.loots.length
  ) {
    // No fight to forget, but a practice's buffs, domes and slams (and
    // where everyone stood) don't come along to the next island.
    resetSkills();
    return;
  }
  bossFight.on = false;
  setRegenFrozen(false);
  bossFight.event = "";
  bossFight.shapes = [];
  bossFight.health.clear();
  bossFight.closing = null;
  bossFight.victory = null;
  bossFight.loots = [];
  bossFight.you = null;
  bossFight.tower = null;
  bossFight.raid = null;
  bossFight.standing = null;
  bossFight.bossPath = [];
  bossFight.say = null;
  towerMobs.clear();
  resetSkills();
  resetHealers();
  emit();
  emitHp();
}

/** How long a landed shape lingers (its flash) before it's gone, ms. */
export const SHAPE_FLASH_MS = 380;

export type Clock = {
  /** A server time as performance.now() ms. */
  toLocal: (serverTime: number) => number;
  you: () => number | null;
};

/** How high over the boss's feet a damage number pops: about its face. */
const BOSS_NUMBER_Y = BOSS_STAND.top * 0.7;

/** How far from the boss's middle a herzie's middle is kept: its body and
 * a herzie's (Player's capsule). */
const SHOVE_RADIUS = BOSS_STAND.radius * 0.92 + 0.55;

/**
 * (x, z) pushed out of the boss's body, if it's in it: a roaming or
 * charging boss shoves herzies aside rather than swallowing them (its
 * collider is kinematic, and a character controller won't step out of one
 * that moved onto it). Unchanged outside the cave, or with no boss up.
 */
export function shoveFromBoss(x: number, z: number): { x: number; z: number } {
  if (!bossFight.on || bossFight.tower || bossFight.victory) return { x, z };
  if (bossFight.raid?.stage === "lobby") return { x, z };
  const b = bossNow();
  const dx = x - b.x;
  const dz = z - b.z;
  const d = Math.hypot(dx, dz);
  if (d >= SHOVE_RADIUS) return { x, z };
  // Dead centre: out the way it's facing's side.
  if (d < 1e-3) return { x: b.x + SHOVE_RADIUS, z: b.z };
  return { x: b.x + (dx / d) * SHOVE_RADIUS, z: b.z + (dz / d) * SHOVE_RADIUS };
}

/** Whether (x, z) is in a charge's lane (with a herzie's width of slack). */
function inLane(t: BossTelegraph, x: number, z: number): boolean {
  const yaw = t.yaw ?? 0;
  const dx = x - t.x;
  const dz = z - t.z;
  const along = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const across = Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw));
  return along >= 0 && along <= (t.len ?? 0) + 0.5 && across <= t.r + 0.5;
}

function shape(t: BossTelegraph, clock: Clock): FloorShape {
  return {
    ...t,
    from: clock.toLocal(t.at),
    lands: clock.toLocal(t.hitAt),
    resolvedAt: null,
  };
}

/** Apply one server message to the fight. Anything that isn't about the
 * fight is ignored. */
export function handleBossMessage(m: ServerMessage, clock: Clock): void {
  const now = performance.now();
  switch (m.t) {
    case "welcome": {
      // Who you are in the room, fight or not (a resurrect in town is
      // drawn by entity).
      bossFight.you = m.you;
      // A new room: nobody's known to be healing here (the Wilds says
      // who is next, a fight in its state below).
      resetHealers();
      if (!m.fight) {
        // Back into a room with no fight on (it ended while we were away,
        // or the room started over): what we had is over. The end screen
        // and any loot stay, as for a fight that closed.
        if (bossFight.on) {
          bossFight.on = false;
          bossFight.shapes = [];
          bossFight.raid = null;
          bossFight.standing = null;
          bossFight.say = null;
          bossFight.bossPath = [];
          towerMobs.clear();
          setRegenFrozen(false);
          emitHp();
        }
        emit();
        return;
      }
      applyFight(m.fight, clock, m.you);
      emit();
      emitHp();
      return;
    }
    case "boss":
      bossFight.hp = m.hp;
      bossFight.maxHp = m.maxHp;
      // A new phase changes the fight's shape; a hit is only health.
      if (m.phase !== bossFight.phase) emit();
      bossFight.phase = m.phase;
      bossFight.bossHitAt = now;
      emitHp();
      return;
    case "telegraph": {
      if (!bossFight.on) return;
      const { t: _t, ...t } = m;
      bossFight.shapes.push(shape(t, clock));
      if (m.mob === undefined) {
        // The boss's own: one warning a volley, not one per shape.
        if (now - lastWarnAt > 250) {
          lastWarnAt = now;
          sfxWarn(Math.max(0.4, (clock.toLocal(m.hitAt) - now) / 1000));
        }
        if (m.kind === "scatter" && m.target === clock.you())
          notify("You're marked: step away from everyone!", {
            kind: "info",
            holdMs: 2_500,
          });
        if (m.kind === "lane" && inLane(m, townSave.x, townSave.z))
          notify("It's charging at you: get out of its path!", {
            kind: "info",
            holdMs: 2_000,
          });
      }
      emit();
      return;
    }
    case "resolve": {
      const s = bossFight.shapes.find((x) => x.id === m.id);
      if (s) s.resolvedAt = now;
      const you = clock.you();
      const hitYou = you !== null && m.hits.includes(you);
      // A dome turned it away from these: a ripple where it struck, and
      // the clang of it.
      if (m.sheltered?.length) {
        for (const id of m.sheltered) {
          const e = entityAt.get(id);
          if (e) noteDomeHit(e.x, e.z, s?.x ?? e.x, s?.z ?? e.z, now);
        }
        sfxDomeBlock();
      }
      // A minion's swing is its own, smaller thing: the boss doesn't slam
      // for it, and far ones are barely felt.
      const minion = s?.mob !== undefined;
      if (!minion) {
        bossFight.slammedAt = now;
        sfxSlam();
      }
      if (hitYou) {
        bossFight.youHitAt = now;
        shake(minion ? 0.3 : 0.45);
        sfxHurt();
      } else if (!minion) {
        // Felt more the nearer it lands.
        const me = you !== null ? entityAt.get(you) : undefined;
        const d = s && me ? Math.hypot(s.x - me.x, s.z - me.z) : 8;
        shake(0.12 * Math.max(0.25, 1 - d / 16));
      }
      emit();
      return;
    }
    case "bump":
      // Walked into a mob: felt like a minion's swing (the hurt number
      // comes with the `hp` that follows).
      bossFight.youHitAt = now;
      shake(0.3);
      sfxHurt();
      emit();
      return;
    case "hp": {
      // Yours went down: the amount pops off your herzie. Anyone's went up
      // (a heal, a bite to eat, a revive): in green, over them. In a room
      // HP only rises from those.
      const was = bossFight.health.get(m.id)?.hp;
      const mine = m.id === clock.you();
      if (mine && was !== undefined && m.hp < was) pushHurtNumber(was - m.hp);
      if (was !== undefined && m.hp > was)
        pushHealNumber(mine ? null : m.id, m.hp - was);
      bossFight.health.set(m.id, { hp: m.hp, maxHp: m.maxHp });
      if (m.id === clock.you()) setHpNow(m.hp, m.hp <= 0, m.maxHp);
      emitHp();
      return;
    }
    case "hit": {
      const mob = m.mob !== undefined ? towerMobs.get(m.mob) : undefined;
      // A bleed hit: its own number, quiet (no marker, shake or sound).
      const pop = m.bleed
        ? (at: Vec3, _crit: boolean, key: string) =>
            pushBleedNumber(at, m.damage, key)
        : (at: Vec3, crit: boolean, key: string) =>
            pushDamageNumber(at, m.damage, crit, key);
      if (mob) {
        mob.hitAt = now;
        const at = mobAt(mob, now - drawDelayMs());
        const jitter = () => (Math.random() - 0.5) * 0.6;
        pop(
          [at.x + jitter(), MOB.top + 0.3, at.z + jitter()],
          m.crit,
          `mob${m.mob}`,
        );
      } else {
        combat.bossHitAt = now;
        const jitter = (Math.random() - 0.5) * 1.6;
        const at = bossNow();
        pop([at.x + jitter, BOSS_NUMBER_Y, at.z], m.crit, "boss");
      }
      if (m.bleed) return;
      combat.hitAt = now;
      combat.hitCrit = m.crit;
      // A blow you already felt land (its thud, its hold, its shake): the
      // server's word on it is the number, and a crit's sting. One feel
      // per blow, not two.
      const felt = now - combat.meleeFeltAt < MELEE_FELT_MS;
      if (felt && !m.crit) return;
      // Your own hits: a nudge, a jolt on a crit, but never enough to keep
      // the camera rattling through a long fight. A crit holds the world
      // still for a beat.
      if (combat.trauma < 0.3) shake(m.crit ? 0.22 : felt ? 0 : 0.05);
      if (m.crit) combat.slowUntil = now + CRIT_STOP_MS;
      // One sound for a blow that strikes several at once.
      if (m.crit || now - combat.impactAt > IMPACT_GAP_MS) {
        combat.impactAt = now;
        sfxImpact(m.crit ? "crit" : "hit");
      }
      return;
    }
    case "down":
      setHpNow(0, true);
      sfxDown();
      emit();
      return;
    case "victory":
      // Whatever it was winding up dies with it: off the floor.
      bossFight.shapes = [];
      bossFight.victory = { by: m.by, at: now };
      bossFight.closing = {
        why: "victory",
        at: clock.toLocal(m.closesAt),
      };
      emit();
      return;
    case "results":
      setBossResults(
        { outcome: m.outcome, awards: m.awards, mine: m.mine },
        bossFight.victory?.at ?? null,
        now,
      );
      return;
    case "loot":
      if (!m.drops.length) return;
      bossFight.loots = [
        ...bossFight.loots,
        {
          id: ++lootSeq,
          drops: m.drops,
          at: now,
          ...(m.at ? { from: m.at } : {}),
        },
      ];
      emit();
      return;
    case "mobs": {
      const before = towerMobs.size;
      syncMobs(m.mobs, m.at !== undefined ? clock.toLocal(m.at) : now, (t) =>
        clock.toLocal(t),
      );
      if (towerMobs.size !== before) emit();
      return;
    }
    case "mobDown": {
      const mob = towerMobs.get(m.mob);
      // The Tower's fought alone: every kill is yours, and pays XP.
      const tower = bossFight.tower;
      if (mob && mob.downAt === null && tower)
        logActivity(`Received +${towerXpPerKill(tower.floor)} XP`);
      if (mob) {
        mob.hp = 0;
        mob.downAt = now;
      }
      emit();
      return;
    }
    case "floor": {
      const was = bossFight.tower;
      setTower(m, now);
      if (m.cleared && !(was?.floor === m.floor && was.cleared)) {
        notify(
          m.chest
            ? `Floor ${m.floor} cleared! The Warden left a chest.`
            : `Floor ${m.floor} cleared! The way on is open.`,
          { kind: "success" },
        );
        sfxPortal();
      } else if (!m.cleared && was && was.floor !== m.floor) {
        notify(`Floor ${m.floor}`, { kind: "info" });
      }
      emit();
      return;
    }
    case "closing":
      bossFight.closing = { why: m.why, at: clock.toLocal(m.closesAt) };
      // The fight's over: nothing more lands, so nothing stays drawn.
      bossFight.shapes = [];
      // The wipe has its own banner (moments.ts); the log keeps it.
      if (m.why === "wiped")
        logActivity("The boss won: everyone in the raid was knocked out");
      emit();
      return;
    case "standing":
      bossFight.standing = { role: m.role, rank: m.rank, of: m.of };
      emitHp();
      return;
    case "bossAt":
      pushBossAt(
        m.x,
        m.z,
        m.yaw,
        m.at !== undefined ? clock.toLocal(m.at) : now,
      );
      if (m.st !== undefined) {
        const until = clock.toLocal(m.st);
        const was = stuns.boss;
        stuns.boss = until;
        announceStun(until, was, now, [m.x, BOSS_STAND.top + 0.6, m.z]);
      }
      return;
    case "say":
      bossFight.say = { text: m.text, until: clock.toLocal(m.until) };
      emit();
      return;
    case "raid": {
      const was = bossFight.raid;
      const { t: _t, ...r } = m;
      bossFight.raid = raidView(r, clock);
      // In the fight, its start is the FIGHT! banner (moments.ts).
      if (
        was?.stage === "lobby" &&
        r.stage === "fight" &&
        bossFight.raid.you !== "in"
      )
        notify("The fight began without you.", { kind: "info" });
      emit();
      return;
    }
    case "buffOff":
      clearBuff(m.id, m.buff);
      return;
    case "stance":
      setHealer(m.id, m.heal);
      return;
    case "channel": {
      // A Rimshot's or a Silencio's wind-up cut short (its caster knocked
      // out, stunned or gone): not a Resurrect at all.
      if (m.target === null && cancelSlam(m.by)) return;
      if (m.target === null) {
        const was = skills.channels.get(m.by);
        setChannel(m.by, null);
        // Yours stopped short: nothing spent, ready again.
        if (m.by === clock.you()) {
          setReadyAt("resurrect", now);
          if (was && now < was.until - 200)
            notify("Resurrect stopped: hold still while you play.", {
              kind: "info",
              holdMs: 2_500,
            });
        }
      } else {
        setChannel(m.by, {
          target: m.target,
          from: now,
          until: clock.toLocal(m.until),
        });
        if (m.by === clock.you() || m.target === clock.you()) sfxChannel();
      }
      return;
    }
    case "revived": {
      if (m.by === clock.you()) {
        setReadyAt("resurrect", now + SKILL_DEFS.resurrect.cooldownMs);
        logActivity("Brought a fallen herzie back to its feet");
      }
      if (m.id === clock.you()) {
        if (m.by < 0) {
          // The boss fell: up again, to get to the loot.
          notify("The boss fell! You're back on your feet: grab your loot.", {
            kind: "success",
          });
        } else {
          notify("A Bard played you back to your feet!", { kind: "success" });
          logActivity("Resurrected by a Bard");
        }
      }
      // A burst of light where they stand back up, for everyone.
      {
        const at = entityAt.get(m.id);
        if (at) waveField.burst([at.x, at.top * 0.6, at.z], [0, 1, 0], "crit");
        if (at || m.id === clock.you() || m.by === clock.you()) sfxRevive();
      }
      // Outside a fight nobody's health is tracked: the hp that follows
      // counts up from nothing, for its heal number.
      if (!bossFight.health.has(m.id))
        bossFight.health.set(m.id, { hp: 0, maxHp: 0 });
      emit();
      return;
    }
    case "out":
      if (bossFight.raid) bossFight.raid = { ...bossFight.raid, you: "out" };
      emit();
      return;
    case "skill": {
      // Yours played the moment you pressed it.
      if (m.by === clock.you() || !isSkillId(m.skill)) return;
      if (m.skill === "taunt") sfxTaunt();
      // A teammate's dome going up: the call to run in.
      else if (m.skill === "cymbrella") sfxDomeUp();
      // A teammate's Rimshot or Silencio winding up (their herzie plays
      // it: see RemotePlayers).
      else if (m.skill === "rimshot" || m.skill === "silencio")
        beginSlam(m.by, m.skill, m.x, m.z, now);
      // A Cymbal Trap thrown (their herzie throws it: see RemotePlayers).
      else if (m.skill === "cymbal-trap") {
        throwCymbal(m.by, m.x, m.z, m.yaw, now);
        sfxCymbalThrow();
      }
      // A Forbidden Frequency's disc (drawn by BleedVFX from the cast).
      else if (m.skill === "forbidden-frequency") sfxForbiddenThrow();
      noteSkillCast({
        by: m.by,
        skill: m.skill,
        level: m.level,
        x: m.x,
        z: m.z,
        yaw: m.yaw,
        at: now,
      });
      return;
    }
    case "trap":
      // A Cymbal Trap's cymbal caught something (yours too): it circles
      // it until the hold ends. Being held yourself is the duel's or the
      // Wilds' to say (their stores); this is the show.
      catchCymbal(
        m.by,
        m.mob
          ? { kind: "mob", id: m.target }
          : { kind: "herzie", id: m.target },
        clock.toLocal(m.until),
        now,
      );
      sfxCymbalClang();
      return;
    case "bleed": {
      // A bleed on something (yours too), Forbidden Frequency's or
      // Silencio's, its stacks and how long; 0 stacks: over. Its ticks
      // come as hits.
      const landed = setBleed(
        m.skill ?? "forbidden-frequency",
        m.boss
          ? { kind: "boss" }
          : m.mob
            ? { kind: "mob", id: m.target }
            : { kind: "herzie", id: m.target },
        m.stacks,
        clock.toLocal(m.until),
        m.by,
        now,
      );
      // A Silencio's lands on everything it caught at once: its burst is
      // the sound of it (sfxSilencio), not a tick a target.
      if (landed && !m.skill) sfxBleedStack();
      return;
    }
    case "buff":
      setBuff(m.id, {
        buff: m.buff,
        value: m.value,
        until: clock.toLocal(m.until),
        ...(m.kind ? { kind: m.kind } : {}),
      });
      return;
    case "skillDenied": {
      // The prediction was wrong: the server's word on when it's ready.
      const id =
        skills.sent.get(m.seq) ?? (isSkillId(m.skill) ? m.skill : null);
      if (!id) return;
      skills.sent.delete(m.seq);
      setReadyAt(id as SkillId, m.readyAt > 0 ? clock.toLocal(m.readyAt) : now);
      // Nor is the buff you put on yourself.
      if (
        id === "cymbrella" ||
        id === "taunt" ||
        id === "haste" ||
        id === "shuffle" ||
        id === "multispin" ||
        id === "rage" ||
        id === "focus"
      )
        clearBuff(clock.you() ?? -1, id);
      // Nor the dome you put up: nobody may run into one that isn't there.
      if (id === "cymbrella") removeDome(clock.you() ?? -1);
      // Nor the Rimshot or Silencio you wound up: it never lands (Combat
      // sees it gone and stops the motion, the root and the wind-up sound).
      if (id === "rimshot" || id === "silencio") cancelSlam(clock.you() ?? -1);
      // Nor the cymbal you threw.
      if (id === "cymbal-trap") cancelCymbal(clock.you() ?? -1);
      // Nor the Forbidden Frequency disc: gone from the air.
      if (id === "forbidden-frequency") discLanded.set(clock.you() ?? -1, now);
      if (m.reason) notify(REFUSALS[m.reason], { kind: "info" });
      emitSkills();
      return;
    }
    case "skillUp":
      if (!isSkillId(m.skill)) return;
      skills.list = skills.list.map((s) =>
        s.id === m.skill ? { id: m.skill, level: m.level } : s,
      );
      notify(`Leveled up "${SKILL_DEFS[m.skill].name}" to Lv. ${m.level}`, {
        kind: "success",
      });
      emitSkills();
      return;
  }
}

function applyFight(f: FightState, clock: Clock, you: number) {
  bossFight.on = true;
  // In the room the server's value is the truth, and health doesn't regen.
  setRegenFrozen(true);
  const me = f.health.find((h) => h.id === you);
  if (me) setHpNow(me.hp, me.hp <= 0, me.maxHp);
  bossFight.event = f.event;
  bossFight.hp = f.hp;
  bossFight.maxHp = f.maxHp;
  bossFight.phase = f.phase;
  bossFight.shapes = f.telegraphs.map((t) => shape(t, clock));
  bossFight.health = new Map(
    f.health.map((h) => [h.id, { hp: h.hp, maxHp: h.maxHp }]),
  );
  bossFight.closing = null;
  bossFight.victory = null;
  bossFight.loots = [];
  if (f.tower) setTower(f.tower, performance.now());
  else bossFight.tower = null;
  const now = performance.now();
  bossFight.raid = f.raid ? raidView(f.raid, clock, f.raid.you) : null;
  bossFight.bossPath = [];
  if (f.bossAt) pushBossAt(f.bossAt.x, f.bossAt.z, f.bossAt.yaw, now);
  bossFight.say = f.say
    ? { text: f.say.text, until: clock.toLocal(f.say.until) }
    : null;
  if (!f.tower) towerMobs.clear();
  if (f.mobs) syncMobs(f.mobs, now);
  skills.buffs.clear();
  for (const b of f.buffs ?? [])
    setBuff(b.id, {
      buff: b.buff,
      value: b.value,
      until: clock.toLocal(b.until),
      ...(b.kind ? { kind: b.kind } : {}),
    });
  skills.channels.clear();
  for (const c of f.channels ?? [])
    setChannel(c.by, {
      target: c.target,
      from: now,
      until: clock.toLocal(c.until),
    });
  resetHealers();
  for (const id of f.healers ?? []) setHealer(id, true);
}

/** Drop shapes that landed a while ago. Called by the frame loop. */
export function pruneShapes(now: number): void {
  const s = bossFight.shapes;
  if (!s.length) return;
  const keep = s.filter(
    (x) => x.resolvedAt === null || now - x.resolvedAt < SHAPE_FLASH_MS,
  );
  if (keep.length !== s.length) {
    bossFight.shapes = keep;
    // Re-render, so a landed shape is taken off the floor.
    emit();
  }
}

/**
 * Dev only (Settings > Debug > "Drop Test Loot"): a random item tossed down
 * in front of you, wherever you are in the Town, to watch and tune the
 * drop, the pickup and the spirit's fetch. Nothing is granted.
 */
export function debugDropLoot(count = 1): void {
  const pool = ITEMS.filter((i) => getItemIcon(i));
  const pick = () => pool[Math.floor(Math.random() * pool.length)].id;
  // Stamped NaN: the Town isn't drawing while Settings is open, so the
  // drop starts on its first frame back.
  bossFight.loots = [
    ...bossFight.loots,
    {
      id: ++lootSeq,
      drops: Array.from({ length: count }, () => ({ id: "", item: pick() })),
      at: Number.NaN,
      here: true,
    },
  ];
  emit();
}
