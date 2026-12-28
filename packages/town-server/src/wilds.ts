/**
 * The Wilds' free-for-all (see shared wilds-pvp.ts): everyone outside the
 * safe camp may hurt everyone else outside it, band-mates aside, and the
 * room judges every blow the way it judges a duel's (pvp.ts): casts and
 * skills from the aim alone, lag-compensated, through the cast budget and
 * a Slinger's discs. Pure like DuelRuntime (an injected clock and RNG):
 * `room.ts` feeds it frames, casts and skills, and relays what it returns.
 *
 * Band-mates are allies (wildsAllies, by the band each ticket carries):
 * their blows pass each other by, and what reaches allies in a boss fight
 * (fight.ts: a Bard's heal bolts, Soothing Drones, a Cymbrella's dome,
 * Haste, Rage, Focus, Resurrect) reaches them here at full strength, on
 * PvP health, among allies on the same side of the camp's edge
 * (wildsCanHelp, judged where a blow would find each: campwise). Helping
 * is never an attack: it ends nobody's protection and puts nobody in
 * combat, the helper or the helped.
 *
 * PvP health is the room's alone: it starts full, none of it reaches the
 * database, and being taken down never knocks a herzie out there. Down,
 * it lies where it fell for WILDS_PVP.respawnMs, then gets up in the camp
 * with full health and a moment's protection. Leaving mid-fight counts as
 * being taken down, and a herzie that comes back soon finds its health and
 * its protection as it left them: only a real arrival (first in, or back
 * after WILDS_PVP.keepMs) or getting up is protected afresh, so dropping
 * the socket (the app hides its window, and the client lets go of the
 * room while it's hidden) and coming back is no way to stay untouchable.
 */
import {
  aimDirection,
  DISC_RANGE,
  discLandsAfterMs,
  HERZIE_BODY,
  hitDamage,
  STRIKE_DAMAGE,
} from "@herzies/shared/combat";
import { DUEL, duelAttackShare } from "@herzies/shared/duel";
import {
  activeBuffs,
  applyBuff,
  BACKSPIN_DISCS,
  BACKSPIN_SPREAD,
  type Buff,
  buffMultiplier,
  buffReductions,
  CYMBAL_TRAP,
  cymbalLandsAfterMs,
  FORBIDDEN_FREQUENCY,
  isSkillId,
  MULTISPIN,
  multispinRecords,
  RIMSHOT,
  SILENCIO,
  SKILL_COOLDOWN_GRACE_MS,
  SKILL_DEFS,
  type SkillId,
  shuffleBounces,
  skillDurationMs,
  skillValue,
} from "@herzies/shared/skills";
import { buffMult } from "@herzies/shared/stats";
import {
  type ServerMessage,
  type SkillRefusal,
  TOWN_MAPS,
  type TownBand,
} from "@herzies/shared/town-net";
import { inWildsSafeCamp } from "@herzies/shared/wilds";
import {
  WILDS_PVP,
  wildsAllies,
  wildsCanHelp,
  wildsDamage,
  wildsInCombat,
  wildsRegenStep,
  wildsSonicCap,
} from "@herzies/shared/wilds-pvp";
import { BLEED_SKILLS, type BleedSkill, Bleeds, bleedTag } from "./bleed";
import {
  focused,
  quickness,
  type ShelterDome,
  shelterOf,
  TUNING,
} from "./boss";
import { BARD_BUFF_MAX, CastBudget, StunReturns } from "./budgets";
import { HOLD_CORRECT_EVERY_MS, HOLD_EASE_MS, HOLD_SLACK } from "./duel";
import {
  boltHeal,
  boltMeets,
  CHANNEL_SLACK,
  type Channel,
  dronesHeal,
  type Outbound,
  reviveHp,
  type SkillResult,
} from "./fight";
import { DiscHands } from "./hands";
import { PositionHistory } from "./history";
import {
  all,
  buffMsg,
  castMeets,
  firstAlong,
  type PvpBody,
  type PvpKit,
  type PvpTicket,
  pvpKit,
  round,
  seenAt,
  to,
} from "./pvp";
import { Spin } from "./spin";

/** A herzie arriving in the room, as the free-for-all needs it. */
export type WildsPeer = {
  uid: string;
  id: number;
  name: string;
  x: number;
  z: number;
  combat: PvpTicket;
  /** Its band, from its ticket: its band-mates are its allies. Absent:
   * it's in none. */
  band?: TownBand;
};

/** What a call into the runtime means for the room: what to tell whom,
 * herzies to stand somewhere (getting up in the camp: the room moves
 * them there, resets their move guard and tells them), and herzies taken
 * down (for the Wilds' loot: each drops a card where it fell). */
export type WildsEffects = {
  out: Outbound[];
  place: { uid: string; x: number; z: number }[];
  downs: WildsDown[];
};

/** A herzie taken down (or gone mid-fight, which counts the same): who,
 * by whom, and where it fell. */
export type WildsDown = {
  victim: string;
  victimId: number;
  killer: string;
  at: { x: number; z: number };
};

/** Who last hurt a herzie, as they were then. */
type Hitter = { uid: string; id: number; name: string };

type Brawler = PvpKit & {
  uid: string;
  id: number;
  name: string;
  hp: number;
  ready: Map<SkillId, number>;
  /** Its band, from its newest ticket (null: none): its band-mates are
   * its allies (wildsAllies). */
  band: TownBand | null;
  /** Its own (Shuffle, its Cymbrella's, its Multispin's), and the Haste,
   * Rage and Focus it played, or an ally played beside it. */
  buffs: Buff[];
  /** Taken down: it gets up in the camp then. */
  downUntil: number | null;
  /** Hits on it don't count until then (just arrived, or got up; carried
   * over a reconnect, never renewed by one). */
  shieldUntil: number;
  /** Stunned until then. */
  stunUntil: number;
  stuns: StunReturns;
  /** Where it's held (down, or stunned), and since when. */
  heldAt: { x: number; z: number };
  heldFrom: number;
  /** When it was last put right while held. */
  correctedAt: number;
  /** Held by a Cymbal Trap from `rootFrom` until `rootUntil`, at `rootAt`:
   * it can't walk, but casts and uses its skills. Its holds' returns are
   * its own, apart from its stuns'. */
  rootFrom: number;
  rootUntil: number;
  rootAt: { x: number; z: number };
  roots: StunReturns;
  /** A Rimshot or a Silencio winding up: it lands at `until` where it
   * began. */
  slam: {
    skill: "rimshot" | "silencio";
    until: number;
    x: number;
    z: number;
    level: number;
  } | null;
  /** Its Multispin's records, while they spin. */
  spin: Spin | null;
  /** When it last took, and last dealt, PvP damage. */
  hurtAt: number;
  dealtAt: number;
  /** Who hurt it last (the one credited if it leaves mid-fight). */
  lastHitBy: Hitter | null;
  /** Its next step of health back, once out of combat. */
  regenAt: number;
};

/** A herzie that left: its health, when it gets up if it was down, and
 * when its protection ends (spent while it's away), until the room forgets
 * it (WILDS_PVP.keepMs) and its next arrival is a fresh one. */
type Kept = {
  hp: number;
  downUntil: number | null;
  shieldUntil: number;
  until: number;
};

type PendingHit = {
  at: number;
  by: string;
  to: string;
  amount: number;
  crit: boolean;
  /** The attack's share of a wave. */
  mult: number;
  /** A Cymbal Trap's: how long it holds its victim (ms, before the
   * returns). */
  hold?: number;
  /** One of a Forbidden Frequency's or a Silencio's bleed hits (said so
   * to its thrower). */
  bleed?: true;
};

export class WildsPvpRuntime {
  private brawlers = new Map<string, Brawler>();
  private kept = new Map<string, Kept>();
  /** Hits in flight: rolled at the cast, judged as they land. */
  private pending: PendingHit[] = [];
  private domes: ShelterDome[] = [];
  /** Bards whose lute is in its heal stance (user ids): a band's only,
   * with its lute in hand (mayHeal). */
  private healers = new Set<string>();
  /** Heal bolts in flight: who sent each, at whom, when it lands, and
   * where its Bard stood as the camp's edge has it (campwise). */
  private bolts: {
    by: string;
    target: string;
    at: number;
    from: { x: number; z: number };
  }[] = [];
  /** Resurrects being played, by their Bard. */
  private channels = new Map<string, Channel>();
  /** Bleeds by the bleeding herzie's uid: Forbidden Frequency's discs and
   * bleeds (FORBIDDEN_FREQUENCY.herzieMs each), and Silencio's. */
  private bleeds: Record<BleedSkill, Bleeds> = {
    "forbidden-frequency": new Bleeds(FORBIDDEN_FREQUENCY.herzieMs),
    silencio: new Bleeds(SKILL_DEFS.silencio.durationMs ?? 0, 1),
  };
  private casts = new CastBudget(TUNING.castEveryMs, TUNING.castBurst);
  private hands = new DiscHands();
  private history = new PositionHistory();

  constructor(private readonly rand: () => number = Math.random) {}

  /** Something to keep the room ticking for: hits or heal bolts in flight,
   * bleeds, a Rimshot or a Silencio winding up, a Resurrect being played,
   * records spinning, someone down, or someone's health still coming
   * back. */
  get live(): boolean {
    if (
      this.pending.length ||
      this.bolts.length ||
      this.channels.size ||
      BLEED_SKILLS.some((skill) => this.bleeds[skill].busy)
    )
      return true;
    for (const b of this.brawlers.values())
      if (b.downUntil !== null || b.slam || b.spin || b.hp < b.maxHp)
        return true;
    return false;
  }

  /** Whether `uid` has taken or dealt PvP damage lately: the room holds
   * its moves to a fight's rules then (no hop back onto the spawn). */
  fighting(uid: string, now: number): boolean {
    const b = this.brawlers.get(uid);
    return !!b && wildsInCombat(Math.max(b.hurtAt, b.dealtAt), now);
  }

  /** `uid`'s standing as the room tells it (tests, and a newcomer). */
  standing(uid: string, now: number): ServerMessage | null {
    const b = this.brawlers.get(uid);
    return b ? this.stateMsg(b, now) : null;
  }

  /** Whether `uid` is down (lying where it fell). */
  isDown(uid: string): boolean {
    return this.brawlers.get(uid)?.downUntil != null;
  }

  // --- Coming and going.

  /** `p` arrived (protected a moment), or came back within keepMs (as it
   * left: its health, its time down, what's left of its protection); and
   * told everyone else's standing. The same herzie on a new socket just
   * carries on. */
  join(p: WildsPeer, now: number): WildsEffects {
    const e = effects();
    this.prune(now);
    this.history.record(p.uid, now, p.x, p.z);
    const was = this.brawlers.get(p.uid);
    if (was) {
      // Its Resurrect stops, and its stance is said again on the way in:
      // the room knew both by the id it had.
      this.stopChannel(p.uid, e.out);
      this.healers.delete(p.uid);
      was.id = p.id;
      was.name = p.name;
      Object.assign(was, pvpKit(p.combat));
      was.band = p.band ?? null;
      was.hp = Math.min(was.hp, was.maxHp);
      e.out.push(...this.welcome(p.uid, now));
      return e;
    }
    const b = brawler(p, now);
    this.brawlers.set(p.uid, b);
    e.out.push(...this.welcome(p.uid, now));
    const kept = this.kept.get(p.uid);
    this.kept.delete(p.uid);
    if (kept?.downUntil != null) {
      if (now >= kept.downUntil) {
        // Its time down is over: up in the camp, as if it never left.
        this.respawn(b, now, e);
        return e;
      }
      // Still down: where it is now, until its time is up.
      b.hp = 0;
      b.downUntil = kept.downUntil;
      b.shieldUntil = 0;
      b.heldAt = { x: p.x, z: p.z };
      b.heldFrom = now;
    } else if (kept) {
      b.hp = Math.min(b.maxHp, kept.hp);
      b.shieldUntil = kept.shieldUntil;
    }
    e.out.push(all(this.stateMsg(b, now)));
    return e;
  }

  /** `p` was here when the room went to sleep (with nobody hurt or down,
   * see `live`): it carries on at full health, nothing to tell. */
  adopt(p: WildsPeer, now: number): void {
    const b = brawler(p, now);
    b.shieldUntil = 0;
    this.brawlers.set(p.uid, b);
    this.history.record(p.uid, now, p.x, p.z);
  }

  /** `uid`'s fresh ticket: how it fights from now (its health as it is),
   * and its band. Whoever that makes its ally is one at once: blows and
   * bolts already in flight are judged as they land. */
  renew(
    uid: string,
    p: Pick<WildsPeer, "combat" | "band">,
    now: number,
  ): WildsEffects {
    const e = effects();
    const b = this.brawlers.get(uid);
    if (!b) return e;
    const wasMax = b.maxHp;
    Object.assign(b, pvpKit(p.combat));
    b.band = p.band ?? null;
    // Its lute put away, or its band left: no more heal stance.
    if (this.healers.has(uid) && !mayHeal(b)) {
      this.healers.delete(uid);
      e.out.push(all({ t: "stance", id: b.id, heal: false }));
    }
    if (b.maxHp === wasMax) return e;
    // A level up: full stays full, hurt stays as hurt.
    b.hp = b.hp >= wasMax ? b.maxHp : Math.min(b.hp, b.maxHp);
    if (b.downUntil !== null) b.hp = 0;
    e.out.push(all(this.stateMsg(b, now)));
    return e;
  }

  /**
   * `uid` left the room (or its socket closed). Hurt by someone in the
   * last WILDS_PVP.combatMs, it's as good as taken down: the last to hurt
   * it gets the line. Its health, its time down and its protection are
   * kept a while for when it comes back: everyone's, hurt or not, or a
   * reconnect would be a fresh arrival.
   */
  gone(uid: string, now: number): WildsEffects {
    const e = effects();
    const b = this.brawlers.get(uid);
    if (!b) return e;
    const at = this.history.at(uid, now) ?? b.heldAt;
    // The Resurrect it was playing stops, and any that was raising it.
    this.stopChannel(uid, e.out);
    for (const [by, c] of [...this.channels])
      if (c.target === uid) this.stopChannel(by, e.out);
    this.brawlers.delete(uid);
    this.history.forget(uid);
    this.casts.forget(uid);
    this.hands.forget(uid);
    // The stance goes too: it's said again on the way back in.
    this.healers.delete(uid);
    this.domes = this.domes.filter((d) => d.by !== uid);
    this.pending = this.pending.filter((h) => h.by !== uid && h.to !== uid);
    this.bolts = this.bolts.filter((x) => x.by !== uid && x.target !== uid);
    // Its bleeds go with it; those it threw last end, nobody to credit.
    for (const skill of BLEED_SKILLS) {
      this.bleeds[skill].end(uid);
      for (const key of this.bleeds[skill].forget(uid))
        this.bleedOver(key, skill, b.id, now, e);
    }
    let downUntil = b.downUntil;
    if (downUntil === null && b.lastHitBy && wildsInCombat(b.hurtAt, now)) {
      downUntil = now + WILDS_PVP.respawnMs;
      this.feed(b.lastHitBy, b, at, true, now, e);
    }
    this.kept.set(uid, {
      hp: downUntil !== null ? 0 : b.hp,
      downUntil,
      shieldUntil: b.shieldUntil,
      until: now + WILDS_PVP.keepMs,
    });
    return e;
  }

  // --- The fight.

  /** Where the room has `uid` now (fed from its moves). */
  onState(uid: string, x: number, z: number, now: number): void {
    if (this.brawlers.has(uid)) this.history.record(uid, now, x, z);
  }

  /**
   * Where `uid`'s move to (x, z) is held, if it is: where it lies while
   * it's down, where it was stunned while it is, and where a Cymbal Trap
   * caught it while that holds. `correct`: tell it (as a duel's hold: past
   * HOLD_SLACK, after the ease, not too often). Null: it moves freely.
   */
  hold(
    uid: string,
    x: number,
    z: number,
    now: number,
  ): { x: number; z: number; correct: boolean } | null {
    const b = this.brawlers.get(uid);
    if (!b) return null;
    let at: { x: number; z: number };
    let since: number;
    if (b.downUntil !== null || now < b.stunUntil) {
      at = b.heldAt;
      since = b.heldFrom;
    } else if (now < b.rootUntil) {
      at = b.rootAt;
      since = b.rootFrom;
    } else return null;
    const correct =
      Math.hypot(x - at.x, z - at.z) > HOLD_SLACK &&
      now - since >= HOLD_EASE_MS &&
      now - b.correctedAt >= HOLD_CORRECT_EVERY_MS;
    if (correct) b.correctedAt = now;
    return { x: at.x, z: at.z, correct };
  }

  /**
   * A basic cast, judged like a duelist's: its cast budget, its aim (with
   * the assist) at the first herzie in its way as its client saw them, and
   * the flight time. From the camp, or at herzies in it, down, still
   * protected or its allies, it meets nobody. Attacking from outside the
   * camp ends your own protection. A Bard's lute in its heal stance sends
   * an ally a bolt instead (healBolt). "ignored": not now (down, stunned,
   * a Rimshot winding up).
   */
  cast(
    uid: string,
    yaw: number,
    pitch: number,
    now: number,
  ): { result: "hit" | "miss" | "cooldown" | "ignored"; out: Outbound[] } {
    const out: Outbound[] = [];
    const b = this.brawlers.get(uid);
    if (!b || b.downUntil !== null || now < b.stunUntil || b.slam)
      return { result: "ignored", out };
    const pos = this.history.at(uid, now);
    if (!pos) return { result: "ignored", out };
    const quick = quickness(b.buffs, now, b.stats.timing);
    if (!this.casts.spend(uid, now, quick)) return { result: "cooldown", out };
    // Its lute in its heal stance: a bolt for an ally, never a blow.
    if (this.healers.has(uid))
      return { result: this.healBolt(b, pos, yaw, pitch, now), out };
    const camp = inWildsSafeCamp(pos.x, pos.z);
    if (!camp) this.unshield(b, now, out);
    const hit = camp
      ? null
      : castMeets(b, pos, yaw, pitch, this.foes(uid, now));
    // Both discs out: see BossEngine.cast.
    if (
      b.attack === "disc" &&
      !this.hands.take(uid, now, hit?.dist ?? null, quick)
    )
      return { result: "miss", out };
    if (!hit) return { result: "miss", out };
    this.queue(b, hit.uid, now, now + hit.flightMs, hit.mult);
    return { result: "hit", out };
  }

  /**
   * A Bard switched its lute's stance, as in a boss fight
   * (FightRuntime.stance). Only a Bard with its lute and a band heals
   * here (its band-mates are the only allies there are); anyone else
   * asking is just told they attack. Returns the word for the room (no
   * word if nothing changed).
   */
  stance(uid: string, heal: boolean): Outbound[] {
    const b = this.brawlers.get(uid);
    if (!b) return [];
    const can = heal && mayHeal(b);
    if (can === this.healers.has(uid)) return [];
    if (can) this.healers.add(uid);
    else this.healers.delete(uid);
    return [all({ t: "stance", id: b.id, heal: can })];
  }

  /**
   * A heal bolt, as in a boss fight (FightRuntime.healBolt): at the ally
   * nearest the aim as its client saw them (never itself, never the
   * downed, who need a Resurrect), on its side of the camp's edge,
   * landing after a wave's flight. With no ally in the cone it does
   * nothing. It has spent a cast like any other, hurts nobody, and isn't
   * an attack: its Bard stays protected, and out of combat.
   */
  private healBolt(
    b: Brawler,
    pos: { x: number; z: number },
    yaw: number,
    pitch: number,
    now: number,
  ): "hit" | "miss" {
    const from = this.campwise(b.uid, now) ?? pos;
    const allies: PvpBody[] = [];
    for (const o of this.brawlers.values()) {
      if (o === b || o.downUntil !== null || !wildsAllies(b.band, o.band))
        continue;
      const seen = seenAt(this.history, o.uid, now);
      if (seen && wildsCanHelp(from, seen))
        allies.push({ uid: o.uid, x: seen.x, z: seen.z });
    }
    const hit = boltMeets(pos, yaw, pitch, allies);
    if (!hit) return "miss";
    this.bolts.push({
      by: b.uid,
      target: hit.ally.uid,
      at: now + hit.flightMs,
      from,
    });
    return "hit";
  }

  /**
   * A class skill, as in a duel: its attacks hit whoever they meet outside
   * the camp, its allies aside. Its heals and buffs are its own and its
   * allies', as in a boss fight (a herzie in no band has no allies:
   * they're its own alone). Taunt means nothing to herzies (refused,
   * "wilds"), nor Resurrect to a herzie with no band to raise.
   */
  skill(
    uid: string,
    skillId: string,
    yaw: number,
    pitch: number,
    now: number,
  ): {
    result: SkillResult;
    readyAt: number;
    reason?: SkillRefusal;
    out: Outbound[];
  } {
    const out: Outbound[] = [];
    const b = this.brawlers.get(uid);
    if (!b || b.downUntil !== null || now < b.stunUntil)
      return { result: "ignored", readyAt: 0, out };
    if (!isSkillId(skillId) || !b.skills.has(skillId))
      return { result: "unknown", readyAt: 0, out };
    if (skillId === "taunt" || (skillId === "resurrect" && !b.band))
      return { result: "refused", readyAt: 0, reason: "wilds", out };
    if (!b.armed)
      return { result: "refused", readyAt: 0, reason: "instrument", out };
    const pos = this.history.at(uid, now);
    if (!pos) return { result: "ignored", readyAt: 0, out };
    const readyAt = b.ready.get(skillId) ?? 0;
    if (now < readyAt) {
      const early = readyAt - now <= SKILL_COOLDOWN_GRACE_MS;
      return { result: early ? "early" : "cooldown", readyAt, out };
    }
    const def = SKILL_DEFS[skillId];
    const level = b.skills.get(skillId) ?? 1;
    const value = skillValue(skillId, level);
    const used = all({
      t: "skill",
      by: b.id,
      skill: skillId,
      level,
      x: round(pos.x),
      z: round(pos.z),
      yaw: round(yaw),
    });

    if (skillId === "resurrect") {
      // As in a boss fight (FightRuntime.useSkill): played over the downed
      // ally nearest in reach, for its channel (stepChannels). It's taken
      // until that's done; the cooldown proper starts when it lands, and
      // one cut short costs none.
      const target = this.nearestDowned(b, pos, def.radius ?? 0, now);
      if (!target)
        return { result: "refused", readyAt: 0, reason: "no-target", out };
      const until = now + (def.channelMs ?? 0);
      this.channels.set(uid, {
        target: target.uid,
        until,
        x: pos.x,
        z: pos.z,
        level,
      });
      b.ready.set(skillId, until);
      out.push(used, all({ t: "channel", by: b.id, target: target.id, until }));
      return { result: "used", readyAt: until, out };
    }

    b.ready.set(skillId, now + def.cooldownMs);
    out.push(used);
    const camp = inWildsSafeCamp(pos.x, pos.z);

    if (skillId === "soothing-drones") {
      // Itself and every ally within its radius, as in a boss fight: each
      // the skill's share of its own health.
      for (const o of this.reached(b, pos, def.radius ?? 0, now)) {
        const heal = Math.min(
          o.maxHp - o.hp,
          Math.round(dronesHeal(value, o.maxHp, b.stats.euphony)),
        );
        if (heal <= 0) continue;
        o.hp += heal;
        out.push(all(this.stateMsg(o, now)));
      }
    } else if (skillId === "cymbrella") {
      // A dome where it stands: hits on it there are blocked, and hits on
      // its allies standing in it (see shelter).
      const ms = Math.round(value * 1000);
      this.domes.push({
        x: pos.x,
        z: pos.z,
        from: now,
        until: now + ms,
        by: uid,
      });
      out.push(
        all(
          buffMsg(
            b.id,
            this.buff(b, { id: "cymbrella", value: 1, until: now + ms }, now),
          ),
        ),
      );
    } else if (
      skillId === "haste" ||
      skillId === "rage" ||
      skillId === "focus"
    ) {
      // Itself and every ally standing near, as in a boss fight. Euphony
      // strengthens it like any buff, to a ceiling.
      const strength = Math.min(
        BARD_BUFF_MAX[skillId],
        value * buffMult(b.stats.euphony),
      );
      const until = now + skillDurationMs(skillId, level);
      for (const o of this.reached(b, pos, def.radius ?? 0, now))
        out.push(
          all(
            buffMsg(
              o.id,
              this.buff(
                o,
                { id: skillId, value: strength, until, by: uid },
                now,
              ),
            ),
          ),
        );
    } else if (skillId === "multispin") {
      // Records round it for its length: whoever it may hurt takes a hit
      // from each that touches them (stepSpins). The app draws them from
      // the buff.
      if (!camp) this.unshield(b, now, out);
      const records = multispinRecords(level);
      const until = now + skillDurationMs(skillId, level);
      b.spin = new Spin(now, until, records);
      out.push(
        all(
          buffMsg(
            b.id,
            this.buff(b, { id: "multispin", value: records, until }, now),
          ),
        ),
      );
    } else if (skillId === "shuffle") {
      const until = now + skillDurationMs(skillId, level);
      const bounces = shuffleBounces(level);
      out.push(
        all(
          buffMsg(
            b.id,
            this.buff(b, { id: "shuffle", value: bounces, until }, now),
          ),
        ),
      );
    } else if (skillId === "backspin") {
      if (!camp) {
        this.unshield(b, now, out);
        const foes = this.foes(uid, now);
        // Each a disc: `value` of a wave, at a disc's share (as in a duel).
        const mult = value * DUEL.discShare;
        const half = (BACKSPIN_DISCS - 1) / 2;
        for (let i = 0; i < BACKSPIN_DISCS; i++) {
          const dir = aimDirection(yaw + (i - half) * BACKSPIN_SPREAD, pitch);
          const hit = firstAlong(pos, dir, foes, DISC_RANGE);
          if (hit)
            this.queue(b, hit.uid, now, now + discLandsAfterMs(hit.dist), mult);
        }
      }
    } else if (skillId === "forbidden-frequency") {
      // A disc that bleeds the first it meets where it lands
      // (stepBleeds).
      if (!camp) {
        this.unshield(b, now, out);
        const hit = firstAlong(
          pos,
          aimDirection(yaw, pitch),
          this.foes(uid, now),
          DISC_RANGE,
        );
        if (hit)
          this.bleeds["forbidden-frequency"].throw({
            at: now + discLandsAfterMs(hit.dist),
            by: uid,
            key: hit.uid,
            level,
            stats: focused(b.stats, b.buffs, now),
          });
      }
    } else if (skillId === "cymbal-trap") {
      // Thrown: a stick's blow on the first it meets when it gets there,
      // and a hold (see land).
      if (!camp) {
        this.unshield(b, now, out);
        const hit = firstAlong(
          pos,
          aimDirection(yaw, pitch),
          this.foes(uid, now),
          CYMBAL_TRAP.range,
        );
        if (hit)
          this.queue(
            b,
            hit.uid,
            now,
            now + cymbalLandsAfterMs(hit.dist),
            CYMBAL_TRAP.damage * duelAttackShare("melee", STRIKE_DAMAGE),
            Math.round(value * 1000),
          );
      }
    } else if (skillId === "rimshot" || skillId === "silencio") {
      if (!camp) this.unshield(b, now, out);
      // The wind-up: it lands where it began, when it's done (stepSlams).
      b.slam = {
        skill: skillId,
        until: now + (def.castMs ?? 0),
        x: pos.x,
        z: pos.z,
        level,
      };
    }
    return { result: "used", readyAt: now + def.cooldownMs, out };
  }

  /** Advance to `now`: Rimshots slam and Silencios burst, hits and heal
   * bolts land, Resurrects are played out, the downed get up in the camp,
   * and health comes back to those out of combat. */
  step(now: number): WildsEffects {
    const e = effects();
    this.prune(now);
    this.stepSlams(now, e);
    this.stepSpins(now, e);
    this.stepBleeds(now, e);
    this.land(now, e);
    this.landBolts(now, e);
    this.stepChannels(now, e);
    for (const b of this.brawlers.values()) {
      if (b.downUntil !== null) {
        if (now >= b.downUntil) this.respawn(b, now, e);
        continue;
      }
      if (
        b.hp < b.maxHp &&
        now >= b.regenAt &&
        !wildsInCombat(Math.max(b.hurtAt, b.dealtAt), now)
      ) {
        b.hp = Math.min(b.maxHp, b.hp + wildsRegenStep(b.maxHp));
        b.regenAt = now + WILDS_PVP.regenEveryMs;
        e.out.push(all(this.stateMsg(b, now)));
      }
    }
    this.domes = this.domes.filter((d) => d.until > now);
    return e;
  }

  /** Heal bolts that have arrived, as a boss fight's (FightRuntime's
   * landBolts): what each restores of its ally's health, up to full, in
   * fractions of health as there (a bolt is small: whole health would
   * bend its share). Nothing for the downed, for one that's no longer its
   * Bard's ally, or across the camp's edge: its ally stands where a blow
   * landing now would find it (campwise). Nobody's protection or combat
   * is touched. */
  private landBolts(now: number, e: WildsEffects) {
    if (!this.bolts.length) return;
    const due = this.bolts.filter((x) => x.at <= now);
    if (!due.length) return;
    this.bolts = this.bolts.filter((x) => x.at > now);
    for (const bolt of due) {
      const bard = this.brawlers.get(bolt.by);
      const o = this.brawlers.get(bolt.target);
      if (!bard || !o || o.downUntil !== null) continue;
      if (!wildsAllies(bard.band, o.band)) continue;
      const at = this.campwise(o.uid, bolt.at);
      if (!at || !wildsCanHelp(bolt.from, at)) continue;
      const heal = Math.min(
        o.maxHp - o.hp,
        boltHeal(o.maxHp, bard.stats.euphony),
      );
      if (!(heal > 0)) continue;
      o.hp += heal;
      e.out.push(all(this.stateMsg(o, now)));
    }
  }

  /** Resurrects being played, as a boss fight's (FightRuntime's
   * stepChannels). One stops short when its Bard moves, or there's no
   * ally lying there for it to raise any more: it got up in the camp
   * first (its time down runs on through the channel), it left, or it's
   * no ally now. (A Bard that falls or is stunned loses it at once:
   * takeDown, stun.) Played out, its ally stands up where it fell. */
  private stepChannels(now: number, e: WildsEffects) {
    for (const [by, c] of [...this.channels]) {
      const bard = this.brawlers.get(by);
      const v = this.brawlers.get(c.target);
      const at = bard ? this.history.at(by, now) : null;
      // Still lying there when the channel's done: its time down isn't up
      // before then.
      const lying =
        v?.downUntil != null && (now < v.downUntil || c.until <= v.downUntil);
      const ok =
        bard &&
        v &&
        lying &&
        at &&
        Math.hypot(at.x - c.x, at.z - c.z) <= CHANNEL_SLACK &&
        this.raises(bard, v, now);
      if (!ok) {
        this.stopChannel(by, e.out);
        continue;
      }
      if (now < c.until) continue;
      this.channels.delete(by);
      this.raise(bard, v, c.level, now, e);
    }
  }

  /** `bard`'s Resurrect is played out: `v` stands up where it fell with
   * the skill's share of its health, as in a boss fight (reviveHp). It's
   * back in the fight it fell in: no trip to the camp, no arrival
   * protection, and as much in combat as the blow that felled it left it.
   * The card it dropped stays dropped. */
  private raise(
    bard: Brawler,
    v: Brawler,
    level: number,
    now: number,
    e: WildsEffects,
  ) {
    v.downUntil = null;
    v.hp = reviveHp(level, v.maxHp, bard.stats.euphony);
    v.shieldUntil = 0;
    bard.ready.set("resurrect", now + SKILL_DEFS.resurrect.cooldownMs);
    e.out.push(
      all({ t: "channel", by: bard.id, target: null, until: 0 }),
      all({ t: "revived", id: v.id, by: bard.id }),
      all(this.stateMsg(v, now)),
    );
  }

  /** Wind-ups that are done land where they began, on everyone they may
   * hurt within reach. A Rimshot's slam: the blow, and a roll for a stun.
   * A Silencio's wave: a bleed (stepBleeds: down, the camp or a dome of
   * their own spares them); a herzie moves itself, so it isn't flung. */
  private stepSlams(now: number, e: WildsEffects) {
    for (const b of this.brawlers.values()) {
      const s = b.slam;
      if (!s || now < s.until) continue;
      b.slam = null;
      if (inWildsSafeCamp(s.x, s.z)) continue;
      const reach = s.skill === "silencio" ? SILENCIO.radius : RIMSHOT.radius;
      for (const foe of this.foes(b.uid, now)) {
        if (Math.hypot(foe.x - s.x, foe.z - s.z) > reach + HERZIE_BODY.radius)
          continue;
        if (s.skill === "silencio") {
          this.bleeds.silencio.throw({
            at: now,
            by: b.uid,
            key: foe.uid,
            level: s.level,
            stats: focused(b.stats, b.buffs, now),
          });
          continue;
        }
        // Two blows of a stick.
        this.queue(
          b,
          foe.uid,
          now,
          now,
          RIMSHOT.damage * duelAttackShare("melee", STRIKE_DAMAGE),
        );
        const v = this.brawlers.get(foe.uid);
        if (
          v &&
          this.rand() < skillValue("rimshot", s.level) &&
          now >= v.stunUntil
        )
          this.stun(v, now, e);
      }
    }
  }

  /** Bleeds that arrived (Forbidden Frequency's discs, Silencio's at once)
   * take hold on whoever may still be hurt (up, out of the camp, no ally
   * of its thrower by now, no dome taking it), and bleeds tick: stacks ×
   * its skill's share of a wave at a disc's share, from its thrower's
   * stats (Sonic Power held to its victim's level band, no crit) as hard as its
   * Rage makes it, landing as a hit at once. A bleed whose thrower has
   * become its victim's ally ticks for nothing. */
  private stepBleeds(now: number, e: WildsEffects) {
    for (const skill of BLEED_SKILLS) {
      const bleeds = this.bleeds[skill];
      for (const disc of bleeds.landed(now)) {
        const v = this.brawlers.get(disc.key);
        const by = this.brawlers.get(disc.by);
        if (!v || !by || v.downUntil !== null || this.inCamp(v.uid, disc.at))
          continue;
        if (wildsAllies(by.band, v.band)) continue;
        if (this.shelter(v, disc.at)) continue;
        const b = bleeds.stack(disc, now);
        e.out.push(
          all({
            t: "bleed",
            by: by.id,
            target: v.id,
            ...bleedTag(skill),
            stacks: b.stacks,
            until: b.until,
          }),
        );
      }
      for (const { key, bleed: b } of bleeds.ticks(now)) {
        const v = this.brawlers.get(key);
        const by = this.brawlers.get(b.by);
        if (!v || !by || wildsAllies(by.band, v.band)) continue;
        const { amount } = hitDamage(
          {
            ...b.stats,
            sonicPower: Math.min(b.stats.sonicPower, wildsSonicCap(v.level)),
            critChance: 0,
          },
          this.rand,
        );
        this.pending.push({
          at: now,
          by: by.uid,
          to: v.uid,
          amount,
          crit: false,
          mult:
            skillValue(skill, b.level) *
            DUEL.discShare *
            buffMultiplier(by.buffs, "damage", now),
          bleed: true,
        });
      }
    }
  }

  /** The `skill` bleed on `uid` (last thrown by entity `by`) ended early:
   * it fell, or its thrower left. The room sees it stop. */
  private bleedOver(
    uid: string,
    skill: BleedSkill,
    by: number,
    now: number,
    e: WildsEffects,
  ) {
    const v = this.brawlers.get(uid);
    if (v)
      e.out.push(
        all({
          t: "bleed",
          by,
          target: v.id,
          ...bleedTag(skill),
          stacks: 0,
          until: now,
        }),
      );
  }

  /** Multispins' records touch whoever their Slinger may hurt, round
   * wherever it stands: a hit of MULTISPIN.damage of a wave at a disc's
   * share (as Backspin's), landing at once. From the camp they touch
   * nobody; touching someone ends the Slinger's own protection. */
  private stepSpins(now: number, e: WildsEffects) {
    for (const b of this.brawlers.values()) {
      const s = b.spin;
      if (!s) continue;
      const pos = this.history.at(b.uid, now);
      const bodies =
        pos && !inWildsSafeCamp(pos.x, pos.z)
          ? this.foes(b.uid, now).map((f) => ({
              key: f.uid,
              x: f.x,
              z: f.z,
              r: HERZIE_BODY.radius,
            }))
          : [];
      const touches = s.touches(now, (t) => this.history.at(b.uid, t), bodies);
      if (touches.length) this.unshield(b, now, e.out);
      for (const touch of touches)
        this.queue(b, touch.key, now, now, MULTISPIN.damage * DUEL.discShare);
      if (s.over(now)) b.spin = null;
    }
  }

  /** Stunned by a Rimshot: held where it stands, its own Rimshot (if
   * winding up) or Resurrect (if it's playing one) lost, for a mob's stun
   * scaled for a herzie with its diminishing returns. */
  private stun(v: Brawler, now: number, e: WildsEffects) {
    const ms = v.stuns.take(now, RIMSHOT.stunMs * WILDS_PVP.stunScale);
    v.stunUntil = now + ms;
    v.heldFrom = now;
    v.heldAt = this.history.at(v.uid, now) ?? v.heldAt;
    this.dropSlam(v, e.out);
    this.stopChannel(v.uid, e.out);
    e.out.push(all({ t: "pvpStun", id: v.id, until: v.stunUntil }));
  }

  /** Caught by a Cymbal Trap thrown by `by`: held where it stands (it may
   * turn, cast and use its skills, a Rimshot winding up included), for
   * `base` with its holds' diminishing returns. Not while it already is. */
  private root(
    v: Brawler,
    by: Brawler,
    now: number,
    base: number,
    e: WildsEffects,
  ) {
    if (now < v.rootUntil) return;
    const ms = v.roots.take(now, base);
    v.rootFrom = now;
    v.rootUntil = now + ms;
    v.rootAt = this.history.at(v.uid, now) ?? v.heldAt;
    e.out.push(all({ t: "trap", by: by.id, target: v.id, until: v.rootUntil }));
  }

  /** Hits that have arrived land: on nobody in the camp (now or a moment
   * ago, in the defender's favour) and on no ally (they may have become
   * allies while it flew), a dome may take them, and the last of a
   * herzie's health takes it down. */
  private land(now: number, e: WildsEffects) {
    if (!this.pending.length) return;
    const due = this.pending
      .filter((h) => h.at <= now)
      .sort((x, y) => x.at - y.at);
    if (!due.length) return;
    this.pending = this.pending.filter((h) => h.at > now);
    for (const h of due) {
      const by = this.brawlers.get(h.by);
      const v = this.brawlers.get(h.to);
      if (!by || !v || v.downUntil !== null) continue;
      if (wildsAllies(by.band, v.band)) continue;
      if (this.inCamp(v.uid, h.at)) continue;
      const dome = this.shelter(v, h.at);
      if (dome) {
        e.out.push(
          to(by.uid, {
            t: "pvpHit",
            target: v.id,
            damage: 0,
            crit: h.crit,
            blocked: true,
            ...(h.bleed ? { bleed: true as const } : {}),
          }),
        );
        continue;
      }
      const damage = wildsDamage({
        amount: h.amount,
        mult: h.mult,
        def: v.def,
        reductions: buffReductions(v.buffs, h.at),
        maxHp: v.maxHp,
      });
      v.hp = Math.max(0, v.hp - damage);
      v.hurtAt = now;
      by.dealtAt = now;
      v.lastHitBy = { uid: by.uid, id: by.id, name: by.name };
      e.out.push(
        to(by.uid, {
          t: "pvpHit",
          target: v.id,
          damage,
          crit: h.crit,
          ...(h.bleed ? { bleed: true as const } : {}),
        }),
      );
      if (v.hp <= 0) this.takeDown(v, by, now, e);
      else {
        e.out.push(all(this.stateMsg(v, now, by.id)));
        if (h.hold) this.root(v, by, now, h.hold, e);
      }
    }
  }

  /** `v` is taken down by `by`: it lies where it fell, its buffs, its
   * Rimshot and the Resurrect it was playing gone, until it gets up in
   * the camp (or an ally's Resurrect raises it); the line goes out. */
  private takeDown(v: Brawler, by: Brawler, now: number, e: WildsEffects) {
    v.downUntil = now + WILDS_PVP.respawnMs;
    v.heldAt = this.history.at(v.uid, now) ?? v.heldAt;
    v.heldFrom = now;
    v.stunUntil = 0;
    v.rootUntil = 0;
    this.dropSlam(v, e.out);
    this.stopChannel(v.uid, e.out);
    v.spin = null;
    for (const skill of BLEED_SKILLS) {
      const bleed = this.bleeds[skill].end(v.uid);
      if (bleed)
        this.bleedOver(
          v.uid,
          skill,
          this.brawlers.get(bleed.by)?.id ?? 0,
          now,
          e,
        );
    }
    for (const b of activeBuffs(v.buffs, now))
      e.out.push(all({ t: "buffOff", id: v.id, buff: b.id }));
    v.buffs = [];
    this.domes = this.domes.filter((d) => d.by !== v.uid);
    e.out.push(all(this.stateMsg(v, now, by.id)));
    this.feed(
      { uid: by.uid, id: by.id, name: by.name },
      v,
      v.heldAt,
      false,
      now,
      e,
    );
  }

  /** Up in the camp: full health, protected a moment, put on the spawn. */
  private respawn(b: Brawler, now: number, e: WildsEffects) {
    const { spawn } = TOWN_MAPS.wilds;
    b.hp = b.maxHp;
    b.downUntil = null;
    b.shieldUntil = now + WILDS_PVP.shieldMs;
    b.stunUntil = 0;
    b.rootUntil = 0;
    b.hurtAt = Number.NEGATIVE_INFINITY;
    b.dealtAt = Number.NEGATIVE_INFINITY;
    b.lastHitBy = null;
    b.heldAt = { ...spawn };
    this.history.forget(b.uid);
    this.history.record(b.uid, now, spawn.x, spawn.z);
    this.hands.forget(b.uid);
    e.place.push({ uid: b.uid, x: spawn.x, z: spawn.z });
    e.out.push(all(this.stateMsg(b, now)));
  }

  /** The line: `by` took `v` down (or `v` left mid-fight, `logged`). To
   * the two of them and anyone within WILDS_PVP.feedRange of `at`. */
  private feed(
    by: Hitter,
    v: Pick<Brawler, "uid" | "id" | "name">,
    at: { x: number; z: number },
    logged: boolean,
    now: number,
    e: WildsEffects,
  ) {
    const msg: ServerMessage = {
      t: "pvpFeed",
      by: this.brawlers.get(by.uid)?.id ?? null,
      byName: by.name,
      victim: v.id,
      victimName: v.name,
      ...(logged ? { logged: true as const } : {}),
    };
    const near = new Set([by.uid, v.uid]);
    for (const b of this.brawlers.values()) {
      const p = this.history.at(b.uid, now);
      if (p && Math.hypot(p.x - at.x, p.z - at.z) <= WILDS_PVP.feedRange)
        near.add(b.uid);
    }
    for (const uid of near)
      if (this.brawlers.has(uid)) e.out.push(to(uid, msg));
    e.downs.push({
      victim: v.uid,
      victimId: v.id,
      killer: by.uid,
      at: { ...at },
    });
  }

  // --- Helpers.

  /** Everyone `uid` may hurt now, where its client saw them: up, out of
   * the camp, no longer protected, and no ally of its. Its casts fly
   * through the rest. */
  private foes(uid: string, now: number): PvpBody[] {
    const me = this.brawlers.get(uid);
    const out: PvpBody[] = [];
    for (const b of this.brawlers.values()) {
      if (b.uid === uid || b.downUntil !== null || now < b.shieldUntil)
        continue;
      if (wildsAllies(me?.band, b.band)) continue;
      const seen = seenAt(this.history, b.uid, now);
      if (seen && !inWildsSafeCamp(seen.x, seen.z))
        out.push({ uid: b.uid, x: seen.x, z: seen.z });
    }
    return out;
  }

  /** Where `uid` stands at `t` as the camp's edge has it: in the camp if
   * it is, or was a moment before (in the defender's favour, as a blow
   * landing then has it). Help is judged from there too (wildsCanHelp):
   * a herzie no blow can reach reaches nobody outside, so a healer can't
   * stand on the line. */
  private campwise(uid: string, t: number): { x: number; z: number } | null {
    let at: { x: number; z: number } | null = null;
    for (const when of [t, t - TUNING.rewindMs]) {
      const p = this.history.at(uid, when);
      if (!p) continue;
      if (inWildsSafeCamp(p.x, p.z)) return p;
      at ??= p;
    }
    return at;
  }

  /** Whether `uid` stands in the camp at `t`, or did a moment before. */
  private inCamp(uid: string, t: number): boolean {
    const p = this.campwise(uid, t);
    return !!p && inWildsSafeCamp(p.x, p.z);
  }

  /** Who `b`'s help reaches from `pos` (Soothing Drones, Haste, Rage,
   * Focus): itself, and every ally on its feet within `radius`, as in a
   * boss fight, on its side of the camp's edge. */
  private reached(
    b: Brawler,
    pos: { x: number; z: number },
    radius: number,
    now: number,
  ): Brawler[] {
    const out = [b];
    const from = this.campwise(b.uid, now) ?? pos;
    for (const o of this.brawlers.values()) {
      if (o === b || o.downUntil !== null || !wildsAllies(b.band, o.band))
        continue;
      const at = this.history.at(o.uid, now);
      if (!at || Math.hypot(at.x - pos.x, at.z - pos.z) > radius) continue;
      const side = this.campwise(o.uid, now);
      if (side && wildsCanHelp(from, side)) out.push(o);
    }
    return out;
  }

  /** The dome sheltering `v` from a blow landing at `t`, if any: its own,
   * or an ally's that it stands in, as a boss fight's shelters everyone
   * in it. Allies as they are when the blow lands, not when the dome went
   * up; and an ally's dome is help, so it stands on `v`'s side of the
   * camp's edge. */
  private shelter(v: Brawler, t: number): ShelterDome | null {
    const at = this.campwise(v.uid, t);
    return shelterOf(
      this.domes.filter(
        (d) =>
          d.by === v.uid ||
          (wildsAllies(this.brawlers.get(d.by)?.band, v.band) &&
            !!at &&
            wildsCanHelp(d, at)),
      ),
      {
        uid: v.uid,
        alive: true,
        maxHp: v.maxHp,
        posAt: (when) => this.history.at(v.uid, when),
      },
      t,
    );
  }

  /** Whether `bard`'s Resurrect may raise `v`: its ally, down, lying on
   * its side of the camp's edge. */
  private raises(bard: Brawler, v: Brawler, now: number): boolean {
    if (v.downUntil === null || !wildsAllies(bard.band, v.band)) return false;
    const from = this.campwise(bard.uid, now);
    return !!from && wildsCanHelp(from, v.heldAt);
  }

  /** The downed ally nearest `pos` within `radius` that `b` may raise
   * (raises), and that nobody is raising already. */
  private nearestDowned(
    b: Brawler,
    pos: { x: number; z: number },
    radius: number,
    now: number,
  ): Brawler | null {
    let best: Brawler | null = null;
    let bestD = radius;
    for (const o of this.brawlers.values()) {
      if (o === b || !this.raises(b, o, now)) continue;
      if ([...this.channels.values()].some((c) => c.target === o.uid)) continue;
      const d = Math.hypot(o.heldAt.x - pos.x, o.heldAt.z - pos.z);
      if (d <= bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  /** A hit from `by` on `victimUid` landing at `at`: rolled `now`, with
   * `by`'s Sonic Power held to its victim's level band (its crit chance as
   * a Focus has it, its share of a wave as hard as a Rage makes it).
   * `hold`: a Cymbal Trap's (ms). */
  private queue(
    by: Brawler,
    victimUid: string,
    now: number,
    at: number,
    mult: number,
    hold?: number,
  ) {
    const v = this.brawlers.get(victimUid);
    if (!v) return;
    const stats = focused(
      {
        ...by.stats,
        sonicPower: Math.min(by.stats.sonicPower, wildsSonicCap(v.level)),
      },
      by.buffs,
      now,
    );
    const { amount, crit } = hitDamage(stats, this.rand);
    this.pending.push({
      at,
      by: by.uid,
      to: victimUid,
      amount,
      crit,
      mult: mult * buffMultiplier(by.buffs, "damage", now),
      ...(hold ? { hold } : {}),
    });
  }

  private buff(b: Brawler, next: Buff, now: number): Buff {
    b.buffs = applyBuff(b.buffs, next, now);
    return b.buffs.find((x) => x.id === next.id) as Buff;
  }

  /** It attacked: no longer protected. */
  private unshield(b: Brawler, now: number, out: Outbound[]) {
    if (now >= b.shieldUntil) return;
    b.shieldUntil = 0;
    out.push(all(this.stateMsg(b, now)));
  }

  /** A Rimshot or a Silencio winding up is lost; the room sees it stop. */
  private dropSlam(b: Brawler, out: Outbound[]) {
    if (!b.slam) return;
    b.slam = null;
    out.push(all({ t: "channel", by: b.id, target: null, until: 0 }));
  }

  /** The Resurrect `by` is playing stops short, as a boss fight's does:
   * nothing spent, ready again; the room sees it stop. */
  private stopChannel(by: string, out: Outbound[]) {
    if (!this.channels.delete(by)) return;
    const bard = this.brawlers.get(by);
    if (!bard) return;
    bard.ready.delete("resurrect");
    out.push(all({ t: "channel", by: bard.id, target: null, until: 0 }));
  }

  /** Everyone else's standing, for `uid`: those not at full health, up
   * and unprotected (nothing to tell of them); and, as a boss fight's
   * state says them, who else's lute is in its heal stance and the
   * Resurrects being played. */
  private welcome(uid: string, now: number): Outbound[] {
    const out: Outbound[] = [];
    for (const b of this.brawlers.values()) {
      const plain =
        b.hp >= b.maxHp && b.downUntil === null && now >= b.shieldUntil;
      if (b.uid !== uid && !plain) out.push(to(uid, this.stateMsg(b, now)));
      if (b.uid !== uid && this.healers.has(b.uid))
        out.push(to(uid, { t: "stance", id: b.id, heal: true }));
    }
    for (const [by, c] of this.channels) {
      const bard = this.brawlers.get(by);
      const v = this.brawlers.get(c.target);
      if (bard && v)
        out.push(
          to(uid, { t: "channel", by: bard.id, target: v.id, until: c.until }),
        );
    }
    return out;
  }

  private prune(now: number) {
    for (const [uid, k] of this.kept) if (now >= k.until) this.kept.delete(uid);
  }

  private stateMsg(b: Brawler, now: number, by?: number): ServerMessage {
    return {
      t: "pvp",
      id: b.id,
      hp: b.hp,
      maxHp: b.maxHp,
      ...(b.downUntil !== null ? { down: b.downUntil } : {}),
      ...(now < b.shieldUntil ? { shield: b.shieldUntil } : {}),
      ...(by !== undefined ? { by } : {}),
    };
  }
}

/** A herzie just arrived: full PvP health, protected a moment (`join`
 * takes back what a returning one left with). */
function brawler(p: WildsPeer, now: number): Brawler {
  const kit = pvpKit(p.combat);
  return {
    ...kit,
    uid: p.uid,
    id: p.id,
    name: p.name,
    hp: kit.maxHp,
    ready: new Map(),
    band: p.band ?? null,
    buffs: [],
    downUntil: null,
    shieldUntil: now + WILDS_PVP.shieldMs,
    stunUntil: 0,
    stuns: new StunReturns(RIMSHOT.drWindowMs),
    heldAt: { x: p.x, z: p.z },
    heldFrom: now,
    rootFrom: 0,
    rootUntil: 0,
    rootAt: { x: p.x, z: p.z },
    roots: new StunReturns(CYMBAL_TRAP.drWindowMs),
    correctedAt: Number.NEGATIVE_INFINITY,
    slam: null,
    spin: null,
    hurtAt: Number.NEGATIVE_INFINITY,
    dealtAt: Number.NEGATIVE_INFINITY,
    lastHitBy: null,
    regenAt: 0,
  };
}

/** Whether `b`'s lute may heal: a Bard holding it (only a lute sends
 * waves), in a band (its band-mates are the only allies there are). */
function mayHeal(b: Pick<Brawler, "armed" | "attack" | "band">): boolean {
  return b.armed && b.attack === "wave" && b.band !== null;
}

function effects(): WildsEffects {
  return { out: [], place: [], downs: [] };
}
