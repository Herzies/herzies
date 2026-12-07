import { describe, expect, it } from "vitest";
import { PIP_KEY } from "./pip.js";
import { dailyQuestFor, OLDIE_YEARS, QUESTS, questOfferFor } from "./quests.js";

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
  it("rotates both kinds", () => {
    const kinds = QUESTS.filter((q) => q.giver === PIP_KEY).map((q) => q.kind);
    expect(kinds.sort()).toEqual(["new_artist", "oldie"]);
    for (const k of kinds) expect(dayFor(k)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("asks for songs from before a year between 1940 and 2000", () => {
    const day = dayFor("oldie");
    const offer = questOfferFor(PIP_KEY, "user-a", day);
    expect(OLDIE_YEARS).toContain(offer?.params.before);
    expect(OLDIE_YEARS[0]).toBe(1940);
    expect(OLDIE_YEARS[OLDIE_YEARS.length - 1]).toBe(2000);
    expect(offer?.title).toBe(`Before ${offer?.params.before}`);
  });
});
