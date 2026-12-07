import { describe, expect, it } from "vitest";
import { PIP_KEY } from "./pip.js";
import {
  dailyQuestFor,
  OLDIE_DECADES,
  QUESTS,
  questOfferFor,
} from "./quests.js";

/** A day Pip hands out the given kind, searching forward from Nov 1 2026. */
function dayFor(kind: string): string {
  const d = new Date("2026-11-01T00:00:00Z");
  for (let i = 0; i < 400; i++) {
    const day = d.toISOString().slice(0, 10);
    if (dailyQuestFor(PIP_KEY, day)?.kind === kind) return day;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  throw new Error(`no ${kind} day`);
}

describe("Pip's quests", () => {
  it("rotates all four kinds", () => {
    const kinds = QUESTS.filter((q) => q.giver === PIP_KEY).map((q) => q.kind);
    expect(kinds.sort()).toEqual(["artists", "new_artist", "oldie", "songs"]);
    for (const k of kinds) expect(dayFor(k)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("asks for a song from one decade, the 1950s to the 1990s", () => {
    const day = dayFor("oldie");
    const offers = ["a", "b", "c", "d", "e", "f", "g", "h"].map(
      (u) => questOfferFor(PIP_KEY, `user-${u}`, day)?.params,
    );
    for (const p of offers) {
      expect(OLDIE_DECADES).toContain(p?.from);
      expect(p?.before).toBe((p?.from ?? 0) + 10);
    }
    const offer = questOfferFor(PIP_KEY, "user-a", day);
    expect(offer?.title).toBe(`The ${offer?.params.from}s`);
  });
});
