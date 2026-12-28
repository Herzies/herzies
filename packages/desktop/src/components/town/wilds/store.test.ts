import type { ServerMessage, TownBand } from "@herzies/shared/town-net";
import { WILDS_SAFE_CAMP } from "@herzies/shared/wilds";
import { WILDS_PVP } from "@herzies/shared/wilds-pvp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMyTownBand } from "../band";
import {
  feedLine,
  handleWildsMessage,
  inCombatUntil,
  myWildsDown,
  myWildsHp,
  onWildsEvent,
  resetWilds,
  type WildsContext,
  type WildsEvent,
  wildsAlly,
  wildsBarOf,
  wildsFoe,
  wildsHeld,
  wildsHelps,
  wildsHurt,
  wildsMate,
  wildsOn,
  wildsRaisable,
  wildsRooted,
} from "./store";

/** The server's clock runs this far behind this machine's. */
const OFFSET = 5_000;
let now = 0;
let map = "wilds";
let events: WildsEvent[] = [];
let off: () => void = () => {};

const ctx: WildsContext = { toLocal: (t) => t + OFFSET, map: () => map };
const recv = (m: ServerMessage) => handleWildsMessage(m, ctx);
const welcome = (you = 1) => recv({ t: "welcome", you, players: [] });

/** Out in the free-for-all; in the camp. */
const OUT = { x: 30, z: 0 };
const OUT2 = { x: 34, z: 0 };
const CAMP = { x: WILDS_SAFE_CAMP.x, z: WILDS_SAFE_CAMP.z };
const CAMP2 = { x: WILDS_SAFE_CAMP.x + 2, z: WILDS_SAFE_CAMP.z };
/** Two bands, as the room says them. */
const OWLS: TownBand = { id: "band-owls", tag: "OWL" };
const LARKS: TownBand = { id: "band-larks", tag: "LRK" };

beforeEach(() => {
  now = 0;
  map = "wilds";
  events = [];
  vi.spyOn(performance, "now").mockImplementation(() => now);
  off = onWildsEvent((e) => events.push(e));
  resetWilds();
  setMyTownBand(null);
});

afterEach(() => {
  off();
  vi.restoreAllMocks();
});

describe("the Wilds on the client", () => {
  it("is on only in a Wilds room", () => {
    welcome();
    expect(wildsOn()).toBe(true);
    map = "home";
    welcome();
    expect(wildsOn()).toBe(false);
    // Anything said of PvP outside the Wilds is dropped.
    expect(recv({ t: "pvp", id: 2, hp: 1, maxHp: 10 })).toBe(true);
    expect(wildsBarOf(2)).toBeUndefined();
  });

  it("aims only at herzies it may hurt, out of the camp", () => {
    welcome();
    expect(wildsFoe(2, null, OUT2, OUT)).toBe(true);
    expect(wildsFoe(2, null, CAMP, OUT)).toBe(false);
    expect(wildsFoe(2, null, OUT2, CAMP)).toBe(false);
    expect(wildsFoe(1, null, OUT, OUT)).toBe(false);
    // Protected (server ms 1 000 → here 6 000), then not.
    recv({ t: "pvp", id: 2, hp: 100, maxHp: 100, shield: 1_000 });
    expect(wildsFoe(2, null, OUT2, OUT)).toBe(false);
    now = 6_001;
    expect(wildsFoe(2, null, OUT2, OUT)).toBe(true);
    // Down: not a target; nor is anyone while you're down.
    recv({ t: "pvp", id: 2, hp: 0, maxHp: 100, down: 9_000 });
    expect(wildsFoe(2, null, OUT2, OUT)).toBe(false);
    recv({ t: "pvp", id: 3, hp: 100, maxHp: 100 });
    recv({ t: "pvp", id: 1, hp: 0, maxHp: 100, down: 9_000 });
    expect(wildsFoe(3, null, OUT2, OUT)).toBe(false);
  });

  it("never aims at a band-mate: the room would pass it by", () => {
    welcome();
    setMyTownBand(OWLS);
    expect(wildsFoe(2, OWLS, OUT2, OUT)).toBe(false);
    expect(wildsMate(OWLS)).toBe(true);
    // Another band's herzie, or one in none, is fair game as ever.
    expect(wildsFoe(3, LARKS, OUT2, OUT)).toBe(true);
    expect(wildsFoe(4, null, OUT2, OUT)).toBe(true);
    expect(wildsMate(LARKS)).toBe(false);
    expect(wildsMate(null)).toBe(false);
    // In no band yourself, everyone is: two bandless herzies aren't
    // allies either.
    setMyTownBand(null);
    expect(wildsFoe(2, OWLS, OUT2, OUT)).toBe(true);
    expect(wildsFoe(4, undefined, OUT2, OUT)).toBe(true);
    expect(wildsMate(null)).toBe(false);
    // A band-mate is only an ally (its name green) on the Wilds.
    setMyTownBand(OWLS);
    map = "home";
    welcome();
    expect(wildsMate(OWLS)).toBe(false);
  });

  it("locks heals onto band-mates who are up, on your side of the camp's edge", () => {
    welcome();
    setMyTownBand(OWLS);
    // Out in the open together; protected or not makes no odds to a heal.
    expect(wildsAlly(2, OWLS, OUT2, OUT)).toBe(true);
    recv({ t: "pvp", id: 2, hp: 60, maxHp: 100, shield: 1_000 });
    expect(wildsAlly(2, OWLS, OUT2, OUT)).toBe(true);
    expect(wildsHurt(2)).toBe(true);
    expect(wildsHurt(5)).toBe(false);
    // Not across the camp's edge, either way; both in the camp it reaches.
    expect(wildsAlly(2, OWLS, CAMP, OUT)).toBe(false);
    expect(wildsAlly(2, OWLS, OUT2, CAMP)).toBe(false);
    expect(wildsAlly(2, OWLS, CAMP2, CAMP)).toBe(true);
    // Nobody who isn't a band-mate, and never yourself.
    expect(wildsAlly(3, LARKS, OUT2, OUT)).toBe(false);
    expect(wildsAlly(4, null, OUT2, OUT)).toBe(false);
    expect(wildsAlly(1, OWLS, OUT, OUT)).toBe(false);
    // Down, it needs a Resurrect, not a bolt: in reach of yours while it
    // lies on your side of the edge.
    expect(wildsRaisable(2, OWLS, OUT2, OUT)).toBe(false);
    recv({ t: "pvp", id: 2, hp: 0, maxHp: 100, down: 9_000 });
    expect(wildsAlly(2, OWLS, OUT2, OUT)).toBe(false);
    expect(wildsRaisable(2, OWLS, OUT2, OUT)).toBe(true);
    expect(wildsRaisable(2, OWLS, OUT2, CAMP)).toBe(false);
    recv({ t: "pvp", id: 3, hp: 0, maxHp: 100, down: 9_000 });
    expect(wildsRaisable(3, LARKS, OUT2, OUT)).toBe(false);
    // Another Bard's bolts go by the same rule, between it and its own.
    expect(wildsHelps(LARKS, OUT, 4, LARKS, OUT2)).toBe(true);
    expect(wildsHelps(LARKS, OUT, 4, OWLS, OUT2)).toBe(false);
    expect(wildsHelps(LARKS, CAMP, 4, LARKS, OUT2)).toBe(false);
    expect(wildsHelps(LARKS, OUT, 3, LARKS, OUT2)).toBe(false);
    // Down yourself, you help nobody; and with no band there's nobody
    // to help.
    recv({ t: "pvp", id: 5, hp: 50, maxHp: 100 });
    recv({ t: "pvp", id: 1, hp: 0, maxHp: 100, down: 9_000 });
    expect(wildsAlly(5, OWLS, OUT2, OUT)).toBe(false);
    expect(wildsRaisable(2, OWLS, OUT2, OUT)).toBe(false);
    welcome();
    setMyTownBand(null);
    expect(wildsAlly(5, OWLS, OUT2, OUT)).toBe(false);
  });

  it("stands a herzie a Bard raised up where it fell, still in its fight", () => {
    welcome();
    recv({ t: "pvp", id: 1, hp: 100, maxHp: 100 });
    now = 1_000;
    recv({ t: "pvp", id: 1, hp: 0, maxHp: 100, down: 2_000, by: 2 });
    expect(myWildsDown()).toBe(true);
    events = [];
    // A band-mate's Resurrect: up (also the fight store's, for its show),
    // then its health, a heal to show.
    now = 4_000;
    expect(recv({ t: "revived", id: 1, by: 3 })).toBe(false);
    expect(myWildsDown()).toBe(false);
    expect(wildsHeld()).toBe(false);
    recv({ t: "pvp", id: 1, hp: 40, maxHp: 100 });
    expect(events).toEqual([
      { k: "up", id: 1 },
      { k: "hp", id: 1, hp: 40, was: 0, maxHp: 100, by: null },
    ]);
    expect(myWildsHp()).toEqual({ hp: 40, maxHp: 100 });
    // No trip to the camp, so the fight isn't over: no sailing out of it
    // until the blow that felled you is 10 s old.
    expect(inCombatUntil()).toBe(1_000 + WILDS_PVP.combatMs);
    expect(wildsBarOf(1)).toBeDefined();
  });

  it("shows a herzie's bar once it's hurt, and while in a fight", () => {
    welcome();
    recv({ t: "pvp", id: 2, hp: 100, maxHp: 100, shield: 1_000 });
    expect(wildsBarOf(2)).toBeUndefined();
    now = 7_000;
    recv({ t: "pvp", id: 2, hp: 80, maxHp: 100, by: 1 });
    expect(wildsBarOf(2)).toMatchObject({ hp: 80, maxHp: 100 });
    expect(events).toContainEqual({
      k: "hp",
      id: 2,
      hp: 80,
      was: 100,
      maxHp: 100,
      by: 1,
    });
    // Healed to full: shown a while longer (it was just in a fight).
    now = 8_000;
    recv({ t: "pvp", id: 2, hp: 100, maxHp: 100 });
    expect(wildsBarOf(2)).toBeDefined();
    now = 7_000 + WILDS_PVP.combatMs;
    expect(wildsBarOf(2)).toBeUndefined();
  });

  it("goes down, holds you, counts down and stands you up", () => {
    welcome();
    recv({ t: "pvp", id: 1, hp: 100, maxHp: 100 });
    expect(myWildsHp()).toEqual({ hp: 100, maxHp: 100 });
    now = 1_000;
    recv({ t: "pvp", id: 1, hp: 0, maxHp: 100, down: 2_000, by: 2 });
    expect(myWildsDown()).toBe(true);
    expect(wildsHeld()).toBe(true);
    expect(events.map((e) => e.k)).toEqual(["hp", "down"]);
    // In combat (no boarding a ship home) for the window after the hit.
    expect(inCombatUntil()).toBe(1_000 + WILDS_PVP.combatMs);
    // Up in the camp: no heal number, and the fight's over.
    events = [];
    now = 7_000;
    recv({ t: "pvp", id: 1, hp: 100, maxHp: 100, shield: 7_000 });
    expect(myWildsDown()).toBe(false);
    expect(wildsHeld()).toBe(false);
    expect(events).toEqual([{ k: "up", id: 1 }]);
    expect(inCombatUntil()).toBe(Number.NEGATIVE_INFINITY);
  });

  it("holds you while stunned", () => {
    welcome();
    recv({ t: "pvp", id: 1, hp: 90, maxHp: 100 });
    recv({ t: "pvpStun", id: 1, until: 500 });
    now = 5_400;
    expect(wildsHeld()).toBe(true);
    now = 5_500;
    expect(wildsHeld()).toBe(false);
  });

  it("holds your feet while a cymbal traps you, and nothing else", () => {
    welcome();
    recv({ t: "pvp", id: 1, hp: 90, maxHp: 100 });
    // Also the room's (its cymbal's show): not the free-for-all's alone.
    expect(recv({ t: "trap", by: 2, target: 1, until: 500 })).toBe(false);
    now = 5_400;
    expect(wildsRooted()).toBe(true);
    // Not a stun: you may still attack and use skills.
    expect(wildsHeld()).toBe(false);
    now = 5_500;
    expect(wildsRooted()).toBe(false);
    // A mob held that shares your id isn't you.
    recv({ t: "trap", by: 2, target: 1, mob: true, until: 2_000 });
    expect(wildsRooted()).toBe(false);
  });

  it("is never in combat outside the Wilds", () => {
    map = "home";
    welcome();
    expect(inCombatUntil()).toBe(Number.NEGATIVE_INFINITY);
  });

  it("forgets herzies that leave", () => {
    welcome();
    recv({ t: "pvp", id: 2, hp: 50, maxHp: 100 });
    expect(wildsBarOf(2)).toBeDefined();
    expect(recv({ t: "leave", id: 2 })).toBe(false);
    expect(wildsBarOf(2)).toBeUndefined();
  });

  it("words the kill feed for whoever reads it", () => {
    const m = {
      t: "pvpFeed" as const,
      by: 1,
      byName: "Ada",
      victim: 2,
      victimName: "Bo",
    };
    expect(feedLine(m, 1)).toBe('Took down "Bo"');
    expect(feedLine(m, 2)).toBe('"Ada" took you down');
    expect(feedLine(m, 3)).toBe('"Ada" took down "Bo"');
    expect(feedLine({ ...m, logged: true }, 1)).toBe(
      'Took down "Bo" (they left mid-fight)',
    );
    welcome();
    recv({ ...m, by: 1 });
    expect(events).toContainEqual({
      k: "feed",
      text: 'Took down "Bo"',
      won: true,
    });
  });
});
