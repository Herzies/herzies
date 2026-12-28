import { classDef } from "@herzies/shared/boss-fight";
import {
  HEAL_BOLT,
  HERZIE_BODY,
  hitDamage,
  WAVE_HAND_HEIGHT,
} from "@herzies/shared/combat";
import { DUEL } from "@herzies/shared/duel";
import {
  MULTISPIN,
  multispinRecords,
  RIMSHOT,
  SKILL_DEFS,
  skillDurationMs,
  skillValue,
} from "@herzies/shared/skills";
import { buffMult, healMult } from "@herzies/shared/stats";
import {
  TOWN_MAPS,
  type ServerMessage,
  type TownBand,
} from "@herzies/shared/town-net";
import { WILDS_SAFE_CAMP } from "@herzies/shared/wilds";
import {
  WILDS_PVP,
  wildsDamage,
  wildsMaxHp,
  wildsRegenStep,
  wildsSonicCap,
} from "@herzies/shared/wilds-pvp";
import { describe, expect, it } from "vitest";
import { rng } from "../src/boss";
import { BARD_BUFF_MAX } from "../src/budgets";
import type { Outbound } from "../src/fight";
import {
  type WildsEffects,
  type WildsPeer,
  WildsPvpRuntime,
} from "../src/wilds";
import { type Role, realTicket } from "./herzies";

const T0 = 5_000_000;
/** Everyone's arrival protection is over. */
const OPEN = T0 + WILDS_PVP.shieldMs;
/** Out in the free-for-all, well clear of the camp (and each other's
 * spots within a wave's reach). */
const A = { x: 30, z: 0 };
const B = { x: 34, z: 0 };
/** In the camp. */
const CAMP = { x: WILDS_SAFE_CAMP.x, z: WILDS_SAFE_CAMP.z };
/** Two bands: a herzie's band-mates are its allies. */
const OWLS: TownBand = { id: "band-owls", tag: "OWL" };
const LARKS: TownBand = { id: "band-larks", tag: "LRK" };

type Msg<T extends ServerMessage["t"]> = Extract<ServerMessage, { t: T }>;

/** A Wilds room's worth of herzies, as the runtime hears of them.
 * `bands`: who's in which (by uid), as their tickets say; the rest are
 * in none. */
function wilds(
  rand: () => number = rng(7),
  bands: Record<string, TownBand> = {},
) {
  const rt = new WildsPvpRuntime(rand);
  const ids = new Map<string, number>();
  const kits = new Map<string, WildsPeer["combat"]>();
  const join = (
    uid: string,
    at: { x: number; z: number },
    role: Role = "bard",
    level = 20,
    now = T0,
  ): WildsEffects => {
    const id = ids.get(uid) ?? ids.size + 1;
    ids.set(uid, id);
    const t = realTicket(uid, role, level);
    const combat = { look: t.look, st: t.st, sk: t.sk, lv: t.lv, cls: t.cls };
    kits.set(uid, combat);
    const band = bands[uid];
    return rt.join(
      {
        uid,
        id,
        name: `Herzie ${uid}`,
        x: at.x,
        z: at.z,
        combat,
        ...(band ? { band } : {}),
      },
      now,
    );
  };
  const move = (uid: string, at: { x: number; z: number }, now: number) =>
    rt.onState(uid, at.x, at.z, now);
  /** `uid`'s ticket renewed at `now`: in `band` from then (none: in no
   * band), fighting as it did. */
  const renew = (uid: string, band: TownBand | undefined, now: number) => {
    const combat = kits.get(uid);
    if (!combat) throw new Error(`${uid} never joined`);
    return rt.renew(uid, { combat, ...(band ? { band } : {}) }, now);
  };
  return { rt, ids, join, move, renew };
}

/** What was said of kind `t`: to the whole room, or to `to` alone. */
function said<T extends ServerMessage["t"]>(
  from: Outbound[] | WildsEffects,
  t: T,
  to?: string,
): Msg<T>[] {
  const out = "out" in from ? from.out : from;
  return out
    .filter(
      (o) =>
        o.msg.t === t &&
        (to === undefined ? o.to === "all" : o.to !== "all" && o.to.uid === to),
    )
    .map((o) => o.msg as Msg<T>);
}

/** Step 50 ms at a time from `from` to `until`, collecting what's said. */
function run(rt: WildsPvpRuntime, from: number, until: number): WildsEffects {
  const e: WildsEffects = { out: [], place: [], downs: [] };
  for (let t = from; t <= until; t += 50) {
    const s = rt.step(t);
    e.out.push(...s.out);
    e.place.push(...s.place);
    e.downs.push(...s.downs);
  }
  return e;
}

/** Step 50 ms at a time until a Cymbal Trap's hold is said: it, when, and
 * everything said till then. */
function trapLands(rt: WildsPvpRuntime, from: number, until: number) {
  const e: WildsEffects = { out: [], place: [], downs: [] };
  for (let t = from; t <= until; t += 50) {
    const s = rt.step(t);
    e.out.push(...s.out);
    const [msg] = said(s, "trap");
    if (msg) return { msg, at: t, e };
  }
  throw new Error("no trap");
}

/** A cast's yaw and pitch from `from` at a herzie standing at `to`. */
function aim(from: { x: number; z: number }, to: { x: number; z: number }) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return {
    yaw: Math.atan2(dx, dz),
    pitch: Math.atan2(HERZIE_BODY.chest - WAVE_HAND_HEIGHT, Math.hypot(dx, dz)),
  };
}

/** `by` (at `from`) casts at the herzie at `to` at `now`. */
function castAt(
  rt: WildsPvpRuntime,
  by: string,
  from: { x: number; z: number },
  to: { x: number; z: number },
  now: number,
) {
  const { yaw, pitch } = aim(from, to);
  return rt.cast(by, yaw, pitch, now);
}

/** `a` keeps casting at `b` (every 700 ms, letting each land) until `b`
 * is down; what was said, and when it went down. */
function bringDown(
  w: { rt: WildsPvpRuntime; ids: Map<string, number> },
  a: string,
  b: string,
  from: { x: number; z: number },
  to: { x: number; z: number },
  start: number,
) {
  const e: WildsEffects = { out: [], place: [], downs: [] };
  let t = start;
  for (let i = 0; i < 100; i++) {
    const c = castAt(w.rt, a, from, to, t);
    e.out.push(...c.out);
    const s = run(w.rt, t, t + 650);
    e.out.push(...s.out);
    e.place.push(...s.place);
    e.downs.push(...s.downs);
    t += 700;
    if (said(s, "pvp").some((m) => m.id === w.ids.get(b) && m.down))
      return { e, downAt: t - 700, t };
  }
  throw new Error("never went down");
}

describe("the Wilds' free-for-all", () => {
  it("hurts anyone out of the camp, and nobody from it or in it", () => {
    const w = wilds();
    w.join("a", A);
    w.join("b", B);
    const cast = castAt(w.rt, "a", A, B, OPEN);
    expect(cast.result).toBe("hit");
    const e = run(w.rt, OPEN, OPEN + 500);
    const [hit] = said(e, "pvpHit", "a");
    expect(hit.target).toBe(2);
    expect(hit.damage).toBeGreaterThan(0);
    const max = wildsMaxHp(20);
    expect(said(e, "pvp")).toEqual([
      { t: "pvp", id: 2, hp: max - hit.damage, maxHp: max, by: 1 },
    ]);

    // b steps into the camp: a's casts meet nobody.
    w.move("b", CAMP, OPEN + 1_000);
    expect(castAt(w.rt, "a", A, CAMP, OPEN + 2_000).result).toBe("miss");
    // Nor do b's, out of it (a stands outside).
    expect(castAt(w.rt, "b", CAMP, A, OPEN + 2_000).result).toBe("miss");
    expect(said(run(w.rt, OPEN + 2_000, OPEN + 3_000), "pvpHit", "a")).toEqual(
      [],
    );
  });

  it("drops a blow that lands on someone who reached the camp", () => {
    const w = wilds();
    // Just outside the camp, on its island side, and further in.
    const inward = -Math.sign(WILDS_SAFE_CAMP.x);
    const edge = {
      x: WILDS_SAFE_CAMP.x + inward * (WILDS_SAFE_CAMP.r + 1),
      z: 0.5,
    };
    const far = { x: edge.x + inward * 20, z: 0.5 };
    w.join("a", far);
    w.join("b", edge);
    expect(castAt(w.rt, "a", far, edge, OPEN).result).toBe("hit");
    // In before the wave gets there (20 units: ~770 ms).
    w.move("b", { x: edge.x - inward * 2, z: 0.5 }, OPEN + 100);
    expect(said(run(w.rt, OPEN, OPEN + 1_500), "pvpHit", "a")).toEqual([]);
  });

  it("protects arrivals 5 s, or until they attack", () => {
    const w = wilds();
    const joined = w.join("a", A);
    expect(said(joined, "pvp")).toEqual([
      {
        t: "pvp",
        id: 1,
        hp: wildsMaxHp(20),
        maxHp: wildsMaxHp(20),
        shield: OPEN,
      },
    ]);
    // A newcomer hears of a's protection.
    const b = w.join("b", B, "bard", 20, T0 + 1_000);
    expect(said(b, "pvp", "b")).toEqual([
      expect.objectContaining({ id: 1, shield: OPEN }),
    ]);
    // a may not touch b yet; attacking (from outside the camp) ends its
    // own protection, not b's.
    const attack = castAt(w.rt, "a", A, B, T0 + 2_000);
    expect(attack.result).toBe("miss");
    expect(said(attack.out, "pvp")).toEqual([
      { t: "pvp", id: 1, hp: wildsMaxHp(20), maxHp: wildsMaxHp(20) },
    ]);
    // So b may touch a.
    expect(castAt(w.rt, "b", B, A, T0 + 2_800).result).toBe("hit");
  });

  it("doesn't protect a herzie again for leaving and coming back", () => {
    // The exploit: the app drops its socket while its window is hidden, and
    // each hello used to be an arrival (5 s fresh), so hiding and showing
    // the window over and over kept a herzie out of reach for good.
    const w = wilds();
    w.join("a", A);
    w.join("b", B);
    const pvpOf = (e: WildsEffects, id: number) =>
      said(e, "pvp").find((m) => m.id === id);
    // Back a second later: what's left of its protection, not a new one.
    w.rt.gone("b", T0 + 1_000);
    expect(pvpOf(w.join("b", B, "bard", 20, T0 + 2_000), 2)).toMatchObject({
      shield: OPEN,
    });
    // Out once that's over, back at once, twice over: never protected.
    for (const t of [OPEN + 500, OPEN + 2_000]) {
      w.rt.gone("b", t);
      const back = w.join("b", B, "bard", 20, t + 400);
      expect(pvpOf(back, 2)).not.toHaveProperty("shield");
      expect(castAt(w.rt, "a", A, B, t + 450).result).toBe("hit");
    }
    // Protection given up by attacking doesn't come back with a reconnect.
    const c = wilds();
    c.join("a", A);
    c.join("b", B);
    expect(castAt(c.rt, "b", B, A, T0 + 1_000).result).toBe("miss");
    c.rt.gone("b", T0 + 1_500);
    expect(pvpOf(c.join("b", B, "bard", 20, T0 + 2_000), 2)).not.toHaveProperty(
      "shield",
    );
    expect(castAt(c.rt, "a", A, B, T0 + 2_100).result).toBe("hit");
  });

  it("protects a herzie back after a while as a new arrival", () => {
    const w = wilds();
    w.join("a", A);
    w.join("b", B);
    const left = OPEN + 1_000;
    w.rt.gone("b", left);
    const back = left + WILDS_PVP.keepMs;
    expect(
      said(w.join("b", B, "bard", 20, back), "pvp").find((m) => m.id === 2),
    ).toMatchObject({ shield: back + WILDS_PVP.shieldMs });
    expect(castAt(w.rt, "a", A, B, back + 100).result).toBe("miss");
  });

  it("takes a herzie down, then stands it up in the camp 6 s later", () => {
    const w = wilds();
    w.join("a", A);
    w.join("b", B);
    w.join("near", { x: 30, z: 20 });
    w.join("far", { x: -40, z: 0 });
    const max = wildsMaxHp(20);
    const { e, downAt, t } = bringDown(w, "a", "b", A, B, OPEN);
    // No hit took more than 30% of b's health.
    for (const h of said(e, "pvpHit", "a"))
      expect(h.damage).toBeLessThanOrEqual(DUEL.maxHitFraction * max);
    const down = said(e, "pvp").find((m) => m.down);
    expect(down).toMatchObject({ id: 2, hp: 0, by: 1 });
    expect(down?.down).toBeGreaterThan(downAt);
    expect(down?.down).toBeLessThanOrEqual(downAt + 700 + WILDS_PVP.respawnMs);
    // The line: to the two of them and anyone near, not across the island.
    const feed = {
      t: "pvpFeed",
      by: 1,
      byName: "Herzie a",
      victim: 2,
      victimName: "Herzie b",
    };
    expect(said(e, "pvpFeed", "a")).toEqual([feed]);
    expect(said(e, "pvpFeed", "b")).toEqual([feed]);
    expect(said(e, "pvpFeed", "near")).toEqual([feed]);
    expect(said(e, "pvpFeed", "far")).toEqual([]);
    // And the room hears of it, for b's dropped card (where it fell).
    expect(e.downs).toEqual([
      { victim: "b", victimId: 2, killer: "a", at: { x: B.x, z: B.z } },
    ]);
    expect(w.rt.isDown("b")).toBe(true);
    expect(w.rt.isDown("a")).toBe(false);

    // Down: held where it fell, can't act, can't be hurt.
    const held = w.rt.hold("b", 50, 0, t + 1_000);
    expect(held).toMatchObject({ x: B.x, z: B.z, correct: true });
    expect(castAt(w.rt, "b", B, A, t).result).toBe("ignored");
    expect(castAt(w.rt, "a", A, B, t + 400).result).toBe("miss");

    // Up in the camp, full health, protected.
    const up = run(w.rt, t, (down?.down ?? 0) + 100);
    const { spawn } = TOWN_MAPS.wilds;
    expect(up.place).toEqual([{ uid: "b", x: spawn.x, z: spawn.z }]);
    const stood = said(up, "pvp").find((m) => m.id === 2);
    expect(stood).toMatchObject({ hp: max, maxHp: max });
    expect(stood?.down).toBeUndefined();
    expect(stood?.shield).toBe((down?.down ?? 0) + WILDS_PVP.shieldMs);
    expect(w.rt.hold("b", spawn.x, spawn.z, (down?.down ?? 0) + 200)).toBe(
      null,
    );
  });

  it("holds a big herzie's Sonic Power to its victim's level + 10", () => {
    // A rand that never crits, and rolls the top of the spread.
    const w = wilds(() => 0.999);
    w.join("big", A, "record_slinger", 60);
    w.join("small", B, "bard", 10);
    castAt(w.rt, "big", A, B, OPEN);
    const [hit] = said(run(w.rt, OPEN, OPEN + 1_000), "pvpHit", "big");
    const big = realTicket("x", "record_slinger", 60);
    const small = realTicket("y", "bard", 10);
    const sp = big.st?.[0] ?? 0;
    expect(sp).toBeGreaterThan(wildsSonicCap(10));
    const roll = (sonicPower: number) =>
      wildsDamage({
        amount: hitDamage(
          {
            sonicPower,
            critChance: big.st?.[2] ?? 0,
            critDamage: big.st?.[3] ?? 0,
          },
          () => 0.999,
        ).amount,
        mult: DUEL.discShare,
        def: classDef("bard", small.st?.[5] ?? 0),
        maxHp: wildsMaxHp(10),
      });
    expect(hit.damage).toBe(roll(wildsSonicCap(10)));
    expect(hit.damage).toBeLessThan(roll(sp));
  });

  it("credits the last hitter when a herzie leaves mid-fight", () => {
    const w = wilds();
    w.join("a", A);
    w.join("b", B);
    w.join("c", { x: 30, z: 4 });
    castAt(w.rt, "a", A, B, OPEN);
    run(w.rt, OPEN, OPEN + 500);
    // Left 3 s after the blow: as good as taken down.
    const left = w.rt.gone("b", OPEN + 3_000);
    const feed = {
      t: "pvpFeed",
      by: 1,
      byName: "Herzie a",
      victim: 2,
      victimName: "Herzie b",
      logged: true,
    };
    expect(said(left, "pvpFeed", "a")).toEqual([feed]);
    expect(said(left, "pvpFeed", "c")).toEqual([feed]);
    expect(left.downs).toEqual([
      { victim: "b", victimId: 2, killer: "a", at: { x: B.x, z: B.z } },
    ]);
    // Back at once: still down until its time is up, then up in the camp.
    const back = w.join("b", B, "bard", 20, OPEN + 4_000);
    expect(said(back, "pvp").find((m) => m.id === 2)).toMatchObject({
      hp: 0,
      down: OPEN + 3_000 + WILDS_PVP.respawnMs,
    });
    expect(run(w.rt, OPEN + 4_000, OPEN + 9_100).place).toEqual([
      { uid: "b", ...TOWN_MAPS.wilds.spawn },
    ]);

    // Leaving once the fight's over counts for nothing.
    const w2 = wilds();
    w2.join("a", A);
    w2.join("b", B);
    castAt(w2.rt, "a", A, B, OPEN);
    run(w2.rt, OPEN, OPEN + 500);
    const calm = w2.rt.gone("b", OPEN + WILDS_PVP.combatMs + 500);
    expect(said(calm, "pvpFeed", "a")).toEqual([]);
    expect(calm.downs).toEqual([]);
  });

  it("keeps a leaver's PvP health 30 s, so a reconnect doesn't heal", () => {
    const w = wilds();
    w.join("a", A);
    w.join("b", B);
    castAt(w.rt, "a", A, B, OPEN);
    const [hit] = said(run(w.rt, OPEN, OPEN + 500), "pvpHit", "a");
    const max = wildsMaxHp(20);
    // Out of combat (no line), not yet healed (no steps run).
    const left = OPEN + WILDS_PVP.combatMs + 1_000;
    w.rt.gone("b", left);
    const back = w.join("b", B, "bard", 20, left + 20_000);
    expect(said(back, "pvp").find((m) => m.id === 2)).toMatchObject({
      hp: max - hit.damage,
    });
    // Gone longer than that: full health again.
    w.rt.gone("b", left + 21_000);
    const later = w.join("b", B, "bard", 20, left + 21_000 + WILDS_PVP.keepMs);
    expect(said(later, "pvp").find((m) => m.id === 2)).toMatchObject({
      hp: max,
    });
  });

  it("heals out of combat, from 10 s after the last blow", () => {
    const w = wilds();
    w.join("a", A);
    w.join("b", B);
    castAt(w.rt, "a", A, B, OPEN);
    const e = run(w.rt, OPEN, OPEN + 500);
    const hurt = said(e, "pvp")[0].hp;
    const landedAt = OPEN + 300;
    // Still in combat: nothing back.
    const during = run(w.rt, OPEN + 550, landedAt + WILDS_PVP.combatMs - 300);
    expect(said(during, "pvp")).toEqual([]);
    const after = run(
      w.rt,
      landedAt + WILDS_PVP.combatMs - 250,
      landedAt + WILDS_PVP.combatMs + 1_000,
    );
    const steps = said(after, "pvp").filter((m) => m.id === 2);
    expect(steps.length).toBeGreaterThanOrEqual(1);
    const max = wildsMaxHp(20);
    expect(hurt).toBeLessThan(max);
    expect(steps[0].hp).toBe(Math.min(max, hurt + wildsRegenStep(max)));
  });

  it("has Taunt and Resurrect do nothing to herzies", () => {
    const w = wilds();
    w.join("tank", A, "percussionist");
    w.join("bard", B, "bard");
    expect(w.rt.skill("tank", "taunt", 0, 0, OPEN)).toMatchObject({
      result: "refused",
      reason: "wilds",
    });
    expect(w.rt.skill("bard", "resurrect", 0, 0, OPEN)).toMatchObject({
      result: "refused",
      reason: "wilds",
    });
  });

  it("shelters only a Cymbrella's owner under its dome", () => {
    const w = wilds();
    w.join("a", A);
    w.join("tank", B, "percussionist");
    const beside = { x: B.x, z: 1.2 };
    w.join("c", beside);
    expect(w.rt.skill("tank", "cymbrella", 0, 0, OPEN).result).toBe("used");
    castAt(w.rt, "a", A, B, OPEN + 100);
    castAt(w.rt, "a", A, beside, OPEN + 800);
    const e = run(w.rt, OPEN + 100, OPEN + 1_500);
    const hits = said(e, "pvpHit", "a");
    expect(hits[0]).toMatchObject({ target: 2, damage: 0, blocked: true });
    expect(hits[1].target).toBe(3);
    expect(hits[1].damage).toBeGreaterThan(0);
  });

  it("stuns with a Rimshot at half a mob's, less each time", () => {
    // Every roll stuns.
    const w = wilds(() => 0);
    w.join("tank", A, "percussionist");
    w.join("b", { x: A.x + 2, z: 0 });
    const castMs = SKILL_DEFS.rimshot.castMs ?? 0;
    w.rt.skill("tank", "rimshot", 0, 0, OPEN);
    const first = said(run(w.rt, OPEN, OPEN + castMs + 50), "pvpStun");
    expect(first).toHaveLength(1);
    const landed = first[0].until - RIMSHOT.stunMs * WILDS_PVP.stunScale;
    expect(landed).toBeGreaterThanOrEqual(OPEN + castMs);
    // Held while stunned.
    expect(w.rt.hold("b", A.x + 5, 0, landed + 100)).not.toBeNull();
    const again = OPEN + SKILL_DEFS.rimshot.cooldownMs;
    w.rt.skill("tank", "rimshot", 0, 0, again);
    const second = said(run(w.rt, again, again + castMs + 50), "pvpStun");
    expect(second).toHaveLength(1);
    const ms = second[0].until - (again + castMs);
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual((RIMSHOT.stunMs * WILDS_PVP.stunScale) / 2);
  });

  it("holds the first a Cymbal Trap meets where it stood; it may still cast", () => {
    const w = wilds();
    w.join("tank", A, "percussionist");
    w.join("b", B);
    const { yaw, pitch } = aim(A, B);
    expect(w.rt.skill("tank", "cymbal-trap", yaw, pitch, OPEN).result).toBe("used");
    const { msg, at, e } = trapLands(w.rt, OPEN, OPEN + 1_000);
    const base = Math.round(skillValue("cymbal-trap", 5) * 1000);
    expect(msg).toEqual({ t: "trap", by: 1, target: 2, until: at + base });
    expect(said(e, "pvpHit", "tank")[0].damage).toBeGreaterThan(0);
    expect(w.rt.hold("b", B.x + 3, 0, at + 600)).toMatchObject(B);
    expect(castAt(w.rt, "b", B, A, at + 600).result).toBe("hit");
    expect(w.rt.skill("b", "haste", 0, 0, at + 650).result).toBe("used");
    expect(w.rt.hold("b", B.x + 3, 0, msg.until)).toBeNull();
  });

  it("a second Cymbal Trap on the held only hurts; one soon after holds half as long", () => {
    const w = wilds();
    const from = {
      t1: A,
      t2: { x: A.x, z: 4 },
      t3: { x: A.x, z: -4 },
    };
    for (const [uid, at] of Object.entries(from)) w.join(uid, at, "percussionist");
    w.join("b", B);
    const toss = (by: keyof typeof from, now: number) => {
      const { yaw, pitch } = aim(from[by], B);
      return w.rt.skill(by, "cymbal-trap", yaw, pitch, now).result;
    };
    const base = Math.round(skillValue("cymbal-trap", 5) * 1000);
    expect(toss("t1", OPEN)).toBe("used");
    const first = trapLands(w.rt, OPEN, OPEN + 1_000);
    expect(first.msg).toMatchObject({ by: 1, target: 4, until: first.at + base });
    // Already held: the blow lands, the hold is as it was.
    expect(toss("t2", first.at + 50)).toBe("used");
    const during = run(w.rt, first.at + 50, first.at + 1_000);
    expect(said(during, "trap")).toEqual([]);
    expect(said(during, "pvpHit", "t2")[0].damage).toBeGreaterThan(0);
    // Let go, and caught again inside CYMBAL_TRAP.drWindowMs: half as long.
    const later = first.msg.until + 100;
    expect(w.rt.hold("b", B.x + 3, 0, later)).toBeNull();
    expect(toss("t3", later)).toBe("used");
    const second = trapLands(w.rt, later, later + 1_000);
    expect(second.msg).toMatchObject({ by: 3, target: 4 });
    expect(second.msg.until - second.at).toBe(base / 2);
  });

  it("a Cymbal Trap a dome takes holds nobody", () => {
    const w = wilds();
    w.join("a", A, "percussionist");
    w.join("tank", B, "percussionist");
    expect(w.rt.skill("tank", "cymbrella", 0, 0, OPEN).result).toBe("used");
    const { yaw, pitch } = aim(A, B);
    expect(w.rt.skill("a", "cymbal-trap", yaw, pitch, OPEN + 100).result).toBe("used");
    const e = run(w.rt, OPEN + 100, OPEN + 1_500);
    expect(said(e, "pvpHit", "a")[0]).toMatchObject({ target: 2, damage: 0, blocked: true });
    expect(said(e, "trap")).toEqual([]);
    expect(w.rt.hold("tank", B.x + 3, 0, OPEN + 1_000)).toBeNull();
  });

  it("spins Multispin records that hit whoever's beside, never the protected", () => {
    const w = wilds();
    // B a record's orbit off, halfway between two records at the start.
    const beside = {
      x: B.x - MULTISPIN.radius * Math.cos(Math.PI / 5),
      z: B.z - MULTISPIN.radius * Math.sin(Math.PI / 5),
    };
    w.join("dj", beside, "record_slinger");
    w.join("b", B);
    expect(w.rt.skill("dj", "multispin", 0, 0, OPEN).result).toBe("used");
    const turn = run(w.rt, OPEN + 50, OPEN + MULTISPIN.turnMs);
    const hits = said(turn, "pvpHit", "dj");
    expect(hits).toHaveLength(multispinRecords(5));
    expect(hits.every((h) => h.target === 2 && h.damage > 0)).toBe(true);
    // A newcomer on the same spot is still protected: only b is hit.
    w.join("c", B, "bard", 20, OPEN + MULTISPIN.turnMs);
    const next = run(w.rt, OPEN + MULTISPIN.turnMs + 50, OPEN + 2 * MULTISPIN.turnMs);
    expect(said(next, "pvpHit", "dj").map((h) => h.target)).toEqual(
      Array(multispinRecords(5)).fill(2),
    );
  });

  it("carries a reconnecting herzie on, unprotected and as hurt", () => {
    const w = wilds();
    w.join("a", A);
    w.join("b", B);
    castAt(w.rt, "a", A, B, OPEN);
    run(w.rt, OPEN, OPEN + 500);
    // A second socket for b (no leave in between): same fight.
    const again = w.join("b", B, "bard", 20, OPEN + 600);
    expect(said(again, "pvp")).toEqual([]);
    expect(castAt(w.rt, "a", A, B, OPEN + 1_400).result).toBe("hit");
  });
});

describe("the Wilds' free-for-all among band-mates", () => {
  const max = wildsMaxHp(20);
  /** A level-20 Bard's Euphony, as its ticket has it. */
  const euphony = realTicket("x", "bard", 20).st?.[6] ?? 0;
  /** What one of its heal bolts restores in a boss fight, of `max`. */
  const bolt = HEAL_BOLT * healMult(euphony) * max;
  /** Beside A: in a stick's reach, a Rimshot's and a Silencio's, and on
   * a Multispin's orbit. */
  const NEAR = { x: A.x + MULTISPIN.radius, z: 0 };
  /** Beside A the other way: in a Resurrect's reach, out of B's line. */
  const M = { x: A.x, z: 3 };

  /** The last health the room told of herzie `id`. */
  const hpOf = (e: WildsEffects | Outbound[], id: number) =>
    said(e, "pvp")
      .filter((m) => m.id === id)
      .at(-1)?.hp;

  /** A band's Bard (a, 1) and its band-mate (m, 2) beside it, and a
   * stranger (c, 3) whose casts have just hurt m: m's health after. More
   * may be in bands (`bands`). */
  function struck(bands: Record<string, TownBand> = {}) {
    const w = wilds(rng(7), { a: OWLS, m: OWLS, ...bands });
    w.join("a", A);
    w.join("m", M);
    w.join("c", B);
    const e: Outbound[] = [];
    for (const t of [OPEN, OPEN + 700, OPEN + 1_400]) {
      castAt(w.rt, "c", B, M, t);
      e.push(...run(w.rt, t, t + 650).out);
    }
    return { ...w, hp: hpOf(e, 2) ?? max, at: OPEN + 2_100 };
  }

  /** The same three, and c has brought m down beside a: when the room
   * last ran (`t`), when m gets up in the camp, and what was said. */
  function fallen(bands: Record<string, TownBand> = { a: OWLS, m: OWLS }) {
    const w = wilds(rng(7), bands);
    w.join("a", A);
    w.join("m", M);
    w.join("c", B);
    const { e, t } = bringDown(w, "c", "m", B, M, OPEN);
    const getsUpAt = said(e, "pvp").find((x) => x.id === 2 && x.down)?.down;
    if (getsUpAt === undefined) throw new Error("m isn't down");
    return { ...w, e, t, getsUpAt };
  }

  it("lets no cast, skill or bleed hurt an ally, and all of them a stranger", () => {
    const { yaw, pitch } = aim(A, NEAR);
    const cast = (rt: WildsPvpRuntime) => castAt(rt, "a", A, NEAR, OPEN);
    const skill = (id: string) => (rt: WildsPvpRuntime) =>
      rt.skill("a", id, yaw, pitch, OPEN);
    const attacks: {
      name: string;
      role: Role;
      go: (rt: WildsPvpRuntime) => unknown;
      /** How long until it has landed (a bleed: ticked). */
      ms: number;
    }[] = [
      { name: "a wave", role: "bard", go: cast, ms: 500 },
      { name: "a disc", role: "record_slinger", go: cast, ms: 500 },
      { name: "a stick", role: "percussionist", go: cast, ms: 500 },
      { name: "Backspin", role: "record_slinger", go: skill("backspin"), ms: 500 },
      {
        name: "Forbidden Frequency",
        role: "record_slinger",
        go: skill("forbidden-frequency"),
        ms: 2_500,
      },
      {
        name: "Multispin",
        role: "record_slinger",
        go: skill("multispin"),
        ms: MULTISPIN.turnMs,
      },
      {
        name: "Rimshot",
        role: "percussionist",
        go: skill("rimshot"),
        ms: (SKILL_DEFS.rimshot.castMs ?? 0) + 200,
      },
      { name: "Cymbal Trap", role: "percussionist", go: skill("cymbal-trap"), ms: 500 },
      {
        name: "Silencio",
        role: "bard",
        go: skill("silencio"),
        ms: (SKILL_DEFS.silencio.castMs ?? 0) + 2_500,
      },
    ];
    const others: [string, TownBand | undefined, boolean][] = [
      ["a band-mate", OWLS, false],
      ["another band's herzie", LARKS, true],
      ["a herzie in no band", undefined, true],
    ];
    for (const attack of attacks)
      for (const [who, band, hurt] of others) {
        const what = `${attack.name} at ${who}`;
        // Every Rimshot stuns.
        const w = wilds(() => 0, { a: OWLS, ...(band ? { b: band } : {}) });
        w.join("a", A, attack.role);
        w.join("b", NEAR);
        attack.go(w.rt);
        const e = run(w.rt, OPEN, OPEN + attack.ms);
        const hits = said(e, "pvpHit", "a");
        if (hurt) {
          expect(hits.some((h) => h.damage > 0), what).toBe(true);
          expect(hpOf(e, 2), what).toBeLessThan(max);
          continue;
        }
        // An ally: nothing lands, nothing takes hold, and it isn't told.
        expect(hits, what).toEqual([]);
        expect(said(e, "pvp").filter((m) => m.id === 2), what).toEqual([]);
        expect(said(e, "bleed"), what).toEqual([]);
        expect(said(e, "trap"), what).toEqual([]);
        expect(said(e, "pvpStun"), what).toEqual([]);
      }
  });

  it("flies a shot through an ally to the enemy behind it", () => {
    const between = { x: 32, z: 0 };
    for (const role of ["bard", "record_slinger"] as const) {
      const w = wilds(rng(7), { a: OWLS, m: OWLS });
      w.join("a", A, role);
      w.join("m", between);
      w.join("b", B);
      expect(castAt(w.rt, "a", A, B, OPEN).result).toBe("hit");
      const e = run(w.rt, OPEN, OPEN + 1_000);
      expect(said(e, "pvpHit", "a").map((h) => h.target)).toEqual([3]);
      expect(said(e, "pvp").map((m) => m.id)).toEqual([3]);
    }
    // A thrown cymbal too: it holds the enemy, not the ally in its way.
    const w = wilds(rng(7), { a: OWLS, m: OWLS });
    w.join("a", A, "percussionist");
    w.join("m", between);
    w.join("b", B);
    const { yaw, pitch } = aim(A, B);
    w.rt.skill("a", "cymbal-trap", yaw, pitch, OPEN);
    expect(trapLands(w.rt, OPEN, OPEN + 1_000).msg.target).toBe(3);
  });

  it("drops a blow on its way when the two become allies", () => {
    // 20 units: ~770 ms of flight.
    const far = { x: A.x + 20, z: 0 };
    const w = wilds(rng(7), { a: OWLS });
    w.join("a", A);
    w.join("b", far);
    expect(castAt(w.rt, "a", A, far, OPEN).result).toBe("hit");
    // b's ticket is renewed into a's band while the wave flies.
    w.renew("b", OWLS, OPEN + 100);
    const e = run(w.rt, OPEN, OPEN + 1_500);
    expect(said(e, "pvpHit", "a")).toEqual([]);
    expect(said(e, "pvp")).toEqual([]);
    // And a's casts fly through it from then on.
    expect(castAt(w.rt, "a", A, far, OPEN + 1_600).result).toBe("miss");
    // Out of the band again: the next one lands.
    w.renew("b", undefined, OPEN + 2_000);
    expect(castAt(w.rt, "a", A, far, OPEN + 2_100).result).toBe("hit");
    expect(
      said(run(w.rt, OPEN + 2_100, OPEN + 3_500), "pvpHit", "a"),
    ).toHaveLength(1);
  });

  it("stops a bleed hurting once its thrower is its victim's ally", () => {
    const w = wilds(rng(7), { a: OWLS });
    w.join("a", A, "record_slinger");
    w.join("b", B);
    const { yaw, pitch } = aim(A, B);
    w.rt.skill("a", "forbidden-frequency", yaw, pitch, OPEN);
    const before = run(w.rt, OPEN, OPEN + 1_500);
    expect(said(before, "bleed")).toHaveLength(1);
    expect(said(before, "pvpHit", "a").some((h) => h.bleed)).toBe(true);
    // Still bleeding (12 s of it) when b joins a's band: no tick lands.
    w.renew("b", OWLS, OPEN + 1_520);
    const after = run(w.rt, OPEN + 1_550, OPEN + 6_000);
    expect(said(after, "pvpHit", "a")).toEqual([]);
    expect(said(after, "pvp")).toEqual([]);
  });

  it("sends a Bard's heal bolt to an ally, for a boss fight's share of its health", () => {
    const w = struck();
    expect(w.hp).toBeLessThan(max);
    expect(w.rt.stance("a", true)).toEqual([
      { to: "all", msg: { t: "stance", id: 1, heal: true } },
    ]);
    // Said once: asking again changes nothing.
    expect(w.rt.stance("a", true)).toEqual([]);
    expect(castAt(w.rt, "a", A, M, w.at)).toEqual({ result: "hit", out: [] });
    const e = run(w.rt, w.at, w.at + 500);
    const told = said(e, "pvp");
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ id: 2, maxHp: max });
    expect(told[0].hp).toBeCloseTo(w.hp + bolt, 6);
    // A heal, not a blow: no hit said, nobody named as hurting it.
    expect(told[0]).not.toHaveProperty("by");
    expect(said(e, "pvpHit", "a")).toEqual([]);
    // It spends the cast budget as any cast does.
    const quick = [0, 1, 2].map(
      () => castAt(w.rt, "a", A, M, w.at + 1_500).result,
    );
    expect(quick).toEqual(["hit", "hit", "cooldown"]);
    // Never past full health.
    let t = w.at + 2_000;
    let hp = hpOf(run(w.rt, w.at + 1_500, t), 2) ?? 0;
    for (let i = 0; i < 40 && hp < max; i++, t += 600) {
      castAt(w.rt, "a", A, M, t);
      hp = hpOf(run(w.rt, t, t + 550), 2) ?? hp;
    }
    expect(hp).toBe(max);
    // Full: a bolt goes, and restores nothing.
    expect(castAt(w.rt, "a", A, M, t).result).toBe("hit");
    expect(said(run(w.rt, t, t + 500), "pvp")).toEqual([]);
  });

  it("heals nobody with no ally under the aim: not a stranger, not the downed", () => {
    const w = struck();
    w.rt.stance("a", true);
    // At the stranger: no bolt for it, and no blow either.
    expect(castAt(w.rt, "a", A, B, w.at).result).toBe("miss");
    // At nobody at all.
    const nowhere = { x: A.x - 10, z: 0 };
    expect(castAt(w.rt, "a", A, nowhere, w.at + 500).result).toBe("miss");
    const e = run(w.rt, w.at, w.at + 1_500);
    expect(said(e, "pvp")).toEqual([]);
    expect(said(e, "pvpHit", "a")).toEqual([]);
    // Its ally taken down: a bolt isn't a Resurrect.
    const { t } = bringDown(w, "c", "m", B, M, w.at + 2_000);
    expect(w.rt.isDown("m")).toBe(true);
    expect(castAt(w.rt, "a", A, M, t).result).toBe("miss");
    // A Bard in no band has no heal stance to take: it attacks.
    expect(w.rt.stance("c", true)).toEqual([]);
    expect(castAt(w.rt, "c", B, A, t + 100).result).toBe("hit");
  });

  it("keeps a heal bolt on its own side of the camp's edge", () => {
    const inward = -Math.sign(WILDS_SAFE_CAMP.x);
    const edge = WILDS_SAFE_CAMP.x + inward * WILDS_SAFE_CAMP.r;
    const inside = { x: edge - inward * 2, z: 0.5 };
    const outside = { x: edge + inward * 2, z: 0.5 };
    const beyond = { x: edge + inward * 5, z: 0.5 };
    const w = wilds(rng(7), { a: OWLS, m: OWLS });
    w.join("a", inside);
    w.join("m", outside);
    w.join("c", { x: edge + inward * 12, z: 0.5 });
    const hurt: Outbound[] = [];
    for (const t of [OPEN, OPEN + 700, OPEN + 1_400]) {
      castAt(w.rt, "c", { x: edge + inward * 12, z: 0.5 }, outside, t);
      hurt.push(...run(w.rt, t, t + 650).out);
    }
    let hp = hpOf(hurt, 2) ?? max;
    expect(hp).toBeLessThan(max - 3 * bolt);
    w.rt.stance("a", true);
    const t = OPEN + 2_100;
    // From the camp, nobody outside it.
    expect(castAt(w.rt, "a", inside, outside, t).result).toBe("miss");
    // Just stepped out: still the camp's, as a blow at it would find (no
    // standing on the line, safe and healing).
    w.move("a", inside, t + 490);
    w.move("a", beyond, t + 500);
    expect(castAt(w.rt, "a", beyond, outside, t + 550).result).toBe("miss");
    // Out in the open: it reaches.
    expect(castAt(w.rt, "a", beyond, outside, t + 1_000).result).toBe("hit");
    const healed = hpOf(run(w.rt, t + 1_000, t + 1_500), 2);
    expect(healed).toBeCloseTo(hp + bolt, 6);
    hp = healed ?? hp;
    // Its ally back in the camp: nothing reaches in. A bolt already on
    // its way doesn't either.
    expect(castAt(w.rt, "a", beyond, outside, t + 2_000).result).toBe("hit");
    w.move("m", inside, t + 2_010);
    expect(said(run(w.rt, t + 2_050, t + 2_500), "pvp")).toEqual([]);
    expect(castAt(w.rt, "a", beyond, inside, t + 3_000).result).toBe("miss");
    // Both in the camp: it reaches.
    w.move("a", { x: inside.x, z: 3 }, t + 3_500);
    expect(
      castAt(w.rt, "a", { x: inside.x, z: 3 }, inside, t + 4_000).result,
    ).toBe("hit");
    expect(hpOf(run(w.rt, t + 4_000, t + 4_500), 2)).toBeCloseTo(hp + bolt, 6);
  });

  it("keeps Drones, buffs, a dome and a Resurrect on their side of it too", () => {
    const inward = -Math.sign(WILDS_SAFE_CAMP.x);
    const edge = WILDS_SAFE_CAMP.x + inward * WILDS_SAFE_CAMP.r;
    // A Bard (a, 1) and a Percussionist (tank, 3) just inside the camp,
    // their band-mate (m, 2) just outside it, in reach of everything
    // they have; a stranger (c, 4) further out.
    const inside = { x: edge - inward, z: 0.5 };
    const outside = { x: edge + inward * 1.5, z: 0.5 };
    const beyond = { x: edge + inward * 12, z: 0.5 };
    const w = wilds(rng(7), { a: OWLS, m: OWLS, tank: OWLS });
    w.join("a", inside);
    w.join("m", outside);
    w.join("tank", { x: inside.x, z: 2.5 }, "percussionist");
    w.join("c", beyond);
    castAt(w.rt, "c", beyond, outside, OPEN);
    expect(hpOf(run(w.rt, OPEN, OPEN + 650), 2)).toBeLessThan(max);
    // From the camp: itself and the band-mate in there with it, not the
    // one outside.
    const haste = w.rt.skill("a", "haste", 0, 0, OPEN + 700);
    expect(said(haste.out, "buff").map((b) => b.id)).toEqual([1, 3]);
    const drones = w.rt.skill("a", "soothing-drones", 0, 0, OPEN + 700);
    expect(drones.result).toBe("used");
    expect(said(drones.out, "pvp")).toEqual([]);
    // A dome put up in the camp shelters nobody outside it.
    expect(w.rt.skill("tank", "cymbrella", 0, 0, OPEN + 800).result).toBe(
      "used",
    );
    castAt(w.rt, "c", beyond, outside, OPEN + 1_300);
    const [hit] = said(run(w.rt, OPEN + 1_300, OPEN + 1_950), "pvpHit", "c");
    expect(hit).toMatchObject({ target: 2 });
    expect(hit.damage).toBeGreaterThan(0);
    // Nor does a Resurrect reach out of it; from outside, it does.
    const { t } = bringDown(w, "c", "m", beyond, outside, OPEN + 2_000);
    expect(w.rt.skill("a", "resurrect", 0, 0, t)).toMatchObject({
      result: "refused",
      reason: "no-target",
    });
    const out = { x: outside.x, z: 2 };
    w.move("a", inside, t + 90);
    w.move("a", out, t + 100);
    expect(w.rt.skill("a", "resurrect", 0, 0, t + 400).result).toBe("used");
  });

  it("leaves a helper's protection and combat timer alone, and the helped one's", () => {
    const w = struck({ h: OWLS, n: OWLS });
    // A band-mate arrives (protected 5 s) and heals at once.
    const H = { x: A.x, z: 8 };
    w.join("h", H, "bard", 20, w.at);
    w.rt.stance("h", true);
    expect(castAt(w.rt, "h", H, M, w.at + 100).result).toBe("hit");
    const e = run(w.rt, w.at + 100, w.at + 600);
    // m is healed, and nothing is said of h: protected still, as it was.
    expect(said(e, "pvp").map((m) => m.id)).toEqual([2]);
    expect(w.rt.standing("h", w.at + 600)).toMatchObject({
      shield: w.at + WILDS_PVP.shieldMs,
    });
    expect(w.rt.fighting("h", w.at + 600)).toBe(false);
    // So the stranger's cast at it still meets nobody.
    expect(castAt(w.rt, "c", B, H, w.at + 700).result).toBe("miss");
    // Being helped: a Haste on a newcomer leaves it protected, and
    // neither of them in combat.
    const N = { x: A.x - 3, z: 0 };
    w.join("n", N, "bard", 20, w.at + 800);
    const haste = w.rt.skill("a", "haste", 0, 0, w.at + 900);
    expect(said(haste.out, "buff").map((b) => b.id)).toContain(5);
    expect(said(haste.out, "pvp")).toEqual([]);
    expect(w.rt.standing("n", w.at + 900)).toMatchObject({
      shield: w.at + 800 + WILDS_PVP.shieldMs,
    });
    expect(w.rt.fighting("n", w.at + 900)).toBe(false);
    expect(w.rt.fighting("a", w.at + 900)).toBe(false);
  });

  it("heals a Bard and its allies in reach with Soothing Drones, nobody else", () => {
    const reach = SKILL_DEFS["soothing-drones"].radius ?? 0;
    const at = {
      a: A,
      m: { x: A.x, z: 4 },
      far: { x: A.x, z: reach + 3 },
      s: { x: A.x, z: -4 },
      c: { x: A.x + 8, z: 0 },
    };
    const w = wilds(rng(7), { a: OWLS, m: OWLS, far: OWLS, s: LARKS });
    for (const [uid, p] of Object.entries(at)) w.join(uid, p);
    // The stranger c hurts all four.
    const e: Outbound[] = [];
    let t = OPEN;
    for (const uid of ["a", "m", "far", "s"] as const) {
      castAt(w.rt, "c", at.c, at[uid], t);
      e.push(...run(w.rt, t, t + 650).out);
      t += 700;
    }
    const before = [1, 2, 3, 4].map((id) => hpOf(e, id) ?? max);
    for (const hp of before) expect(hp).toBeLessThan(max);
    const used = w.rt.skill("a", "soothing-drones", 0, 0, t);
    expect(used.result).toBe("used");
    const heal = Math.round(
      skillValue("soothing-drones", 5) * healMult(euphony) * max,
    );
    // Itself and its ally in reach; not the ally out of it, nor the
    // stranger beside it.
    expect(said(used.out, "pvp")).toEqual([
      { t: "pvp", id: 1, hp: Math.min(max, before[0] + heal), maxHp: max },
      { t: "pvp", id: 2, hp: Math.min(max, before[1] + heal), maxHp: max },
    ]);
  });

  it("shelters a Cymbrella's allies standing in its dome, not strangers", () => {
    const beside = { x: B.x, z: 1.2 };
    const other = { x: B.x, z: -1.2 };
    const w = wilds(rng(7), { tank: OWLS, m: OWLS, s: LARKS });
    w.join("a", A);
    w.join("tank", B, "percussionist");
    w.join("m", beside);
    w.join("s", other);
    expect(w.rt.skill("tank", "cymbrella", 0, 0, OPEN).result).toBe("used");
    castAt(w.rt, "a", A, beside, OPEN + 100);
    castAt(w.rt, "a", A, other, OPEN + 800);
    const hits = said(run(w.rt, OPEN + 100, OPEN + 1_500), "pvpHit", "a");
    expect(hits[0]).toMatchObject({ target: 3, damage: 0, blocked: true });
    expect(hits[1].target).toBe(4);
    expect(hits[1].damage).toBeGreaterThan(0);

    // Allies as they are when the blow lands, not when the dome went up:
    // m joins the tank's band with a wave already on its way (~770 ms).
    const from = { x: beside.x - 20, z: beside.z };
    const late = wilds(rng(7), { tank: OWLS });
    late.join("a", from);
    late.join("tank", B, "percussionist");
    late.join("m", beside);
    late.rt.skill("tank", "cymbrella", 0, 0, OPEN);
    expect(castAt(late.rt, "a", from, beside, OPEN + 100).result).toBe("hit");
    late.renew("m", OWLS, OPEN + 300);
    expect(
      said(run(late.rt, OPEN + 100, OPEN + 1_500), "pvpHit", "a"),
    ).toEqual([{ t: "pvpHit", target: 3, damage: 0, crit: false, blocked: true }]);
  });

  it("gives Haste, Rage and Focus to allies standing near, as in a boss fight", () => {
    const w = wilds(rng(7), { a: OWLS, m: OWLS, far: OWLS, s: LARKS });
    w.join("a", A);
    w.join("m", { x: A.x, z: 4 });
    w.join("far", { x: A.x, z: (SKILL_DEFS.haste.radius ?? 0) + 3 });
    w.join("s", { x: A.x, z: -4 });
    for (const id of ["haste", "rage", "focus"] as const) {
      const used = w.rt.skill("a", id, 0, 0, OPEN);
      expect(used.result).toBe("used");
      const buff = {
        t: "buff",
        buff: id,
        value: Math.min(
          BARD_BUFF_MAX[id],
          skillValue(id, 5) * buffMult(euphony),
        ),
        until: OPEN + skillDurationMs(id, 5),
      };
      // Itself and its ally in reach: not the ally out of it, nor the
      // stranger beside it.
      expect(said(used.out, "buff")).toEqual([
        { ...buff, id: 1 },
        { ...buff, id: 2 },
      ]);
    }
  });

  it("raises a downed ally where it fell, back in the fight", () => {
    const w = fallen();
    const channelMs = SKILL_DEFS.resurrect.channelMs ?? 0;
    const played = w.rt.skill("a", "resurrect", 0, 0, w.t);
    const until = w.t + channelMs;
    expect(played).toMatchObject({ result: "used", readyAt: until });
    expect(said(played.out, "channel")).toEqual([
      { t: "channel", by: 1, target: 2, until },
    ]);
    // Three seconds to play: nothing until then.
    const during = run(w.rt, w.t + 50, until - 50);
    expect(said(during, "revived")).toEqual([]);
    expect(w.rt.isDown("m")).toBe(true);
    const e = w.rt.step(until);
    expect(said(e, "channel")).toEqual([
      { t: "channel", by: 1, target: null, until: 0 },
    ]);
    expect(said(e, "revived")).toEqual([{ t: "revived", id: 2, by: 1 }]);
    // Up with the skill's share of its health, as in a boss fight; not
    // down, and with no protection.
    const hp = Math.round(max * skillValue("resurrect", 5) * healMult(euphony));
    expect(hp).toBeGreaterThan(0);
    expect(hp).toBeLessThan(max);
    expect(said(e, "pvp")).toEqual([{ t: "pvp", id: 2, hp, maxHp: max }]);
    // Where it fell: nobody is put anywhere, and it walks freely.
    expect(e.place).toEqual([]);
    expect(w.rt.isDown("m")).toBe(false);
    expect(w.rt.hold("m", M.x + 1, M.z, until + 50)).toBeNull();
    // Back in the fight it fell in: in combat, and the stranger's next
    // cast lands. Its Bard isn't in it for having helped.
    expect(w.rt.fighting("m", until + 50)).toBe(true);
    expect(w.rt.fighting("a", until + 50)).toBe(false);
    expect(castAt(w.rt, "c", B, M, until + 100).result).toBe("hit");
    // Its time down would have been up by now: no trip to the camp.
    const later = run(w.rt, until + 100, w.getsUpAt + 500);
    expect(said(later, "pvpHit", "c")).toHaveLength(1);
    expect(later.place).toEqual([]);
    // The card it dropped stays dropped: one takedown, and no more word
    // to the room's loot.
    expect(w.e.downs).toHaveLength(1);
    expect(later.downs).toEqual([]);
    // The cooldown runs from when it landed.
    expect(w.rt.skill("a", "resurrect", 0, 0, until + 200)).toMatchObject({
      result: "cooldown",
      readyAt: until + SKILL_DEFS.resurrect.cooldownMs,
    });
  });

  it("stops a Resurrect whose Bard moves, falls or is stunned, at no cost", () => {
    const moved = fallen();
    moved.rt.skill("a", "resurrect", 0, 0, moved.t);
    moved.move("a", { x: A.x + 1, z: 0 }, moved.t + 500);
    expect(said(moved.rt.step(moved.t + 550), "channel")).toEqual([
      { t: "channel", by: 1, target: null, until: 0 },
    ]);
    expect(moved.rt.isDown("m")).toBe(true);
    // Nothing spent: played again from where it stands now.
    expect(
      moved.rt.skill("a", "resurrect", 0, 0, moved.t + 600).result,
    ).toBe("used");

    // Every Rimshot stuns: the stranger's (a Percussionist's, in reach of
    // both, a out of its swing at m) cuts it short.
    const C = { x: A.x + 1.5, z: 1.5 };
    const stunned = wilds(() => 0, { a: OWLS, m: OWLS });
    stunned.join("a", A);
    stunned.join("m", M);
    stunned.join("c", C, "percussionist");
    const { t } = bringDown(stunned, "c", "m", C, M, OPEN);
    stunned.rt.skill("a", "resurrect", 0, 0, t);
    stunned.rt.skill("c", "rimshot", 0, 0, t + 100);
    const e = run(stunned.rt, t + 100, t + 1_500);
    expect(said(e, "pvpStun").map((m) => m.id)).toEqual([1]);
    expect(said(e, "channel")).toContainEqual({
      t: "channel",
      by: 1,
      target: null,
      until: 0,
    });
    expect(said(run(stunned.rt, t + 1_550, t + 3_500), "revived")).toEqual([]);
  });

  it("refuses a Resurrect with no downed ally in reach", () => {
    // Its ally is up.
    const up = struck();
    expect(up.rt.skill("a", "resurrect", 0, 0, up.at)).toMatchObject({
      result: "refused",
      reason: "no-target",
    });
    // The herzie down beside it is no ally of its.
    const stranger = fallen({ a: OWLS, m: LARKS });
    expect(
      stranger.rt.skill("a", "resurrect", 0, 0, stranger.t),
    ).toMatchObject({ result: "refused", reason: "no-target" });
    // Its ally is down out of reach.
    const far = fallen();
    const away = { x: A.x - (SKILL_DEFS.resurrect.radius ?? 0), z: 0 };
    far.move("a", away, far.t);
    expect(far.rt.skill("a", "resurrect", 0, 0, far.t)).toMatchObject({
      result: "refused",
      reason: "no-target",
    });
    // Refused costs nothing: in reach again, it's played.
    far.move("a", A, far.t + 100);
    expect(far.rt.skill("a", "resurrect", 0, 0, far.t + 100).result).toBe(
      "used",
    );
  });

  it("raises nobody once the ally has got up in the camp", () => {
    const w = fallen();
    // Begun too late: m's time down is up a second before the channel is.
    const late = w.getsUpAt - (SKILL_DEFS.resurrect.channelMs ?? 0) + 1_000;
    expect(w.rt.skill("a", "resurrect", 0, 0, late).result).toBe("used");
    const e = run(w.rt, late + 50, w.getsUpAt + 2_000);
    const { spawn } = TOWN_MAPS.wilds;
    expect(e.place).toEqual([{ uid: "m", x: spawn.x, z: spawn.z }]);
    expect(said(e, "revived")).toEqual([]);
    // The channel stops, as a boss fight's does when its target is up.
    expect(said(e, "channel")).toEqual([
      { t: "channel", by: 1, target: null, until: 0 },
    ]);
    expect(said(e, "pvp")).toEqual([
      {
        t: "pvp",
        id: 2,
        hp: max,
        maxHp: max,
        shield: w.getsUpAt + WILDS_PVP.shieldMs,
      },
    ]);
    // Nothing spent: it's ready, with nobody to play it for.
    expect(
      w.rt.skill("a", "resurrect", 0, 0, w.getsUpAt + 2_100),
    ).toMatchObject({ result: "refused", reason: "no-target" });
  });

  it("still refuses Taunt, and Resurrect to a Bard in no band", () => {
    const w = wilds(rng(7), { tank: OWLS, m: OWLS });
    w.join("tank", A, "percussionist");
    w.join("m", B);
    w.join("bard", M);
    expect(w.rt.skill("tank", "taunt", 0, 0, OPEN)).toMatchObject({
      result: "refused",
      reason: "wilds",
    });
    expect(w.rt.skill("bard", "resurrect", 0, 0, OPEN)).toMatchObject({
      result: "refused",
      reason: "wilds",
    });
  });

  it("tells a newcomer who's healing, and ends the stance with the band", () => {
    const w = struck();
    w.rt.stance("a", true);
    const late = w.join("late", { x: 40, z: 10 }, "bard", 20, w.at);
    expect(said(late, "stance", "late")).toEqual([
      { t: "stance", id: 1, heal: true },
    ]);
    // Out of its band: the room hears its lute attacks again, and it
    // does, its old band-mates too.
    const left = w.renew("a", undefined, w.at + 100);
    expect(said(left, "stance")).toEqual([{ t: "stance", id: 1, heal: false }]);
    expect(castAt(w.rt, "a", A, M, w.at + 200).result).toBe("hit");
    expect(
      said(run(w.rt, w.at + 200, w.at + 700), "pvpHit", "a"),
    ).toHaveLength(1);
    // Nor can it take the stance up again without one.
    expect(w.rt.stance("a", true)).toEqual([]);
  });
});
