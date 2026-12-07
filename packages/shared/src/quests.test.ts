import { describe, expect, it } from "vitest";
import { PIP_KEY } from "./pip.js";
import {
  getQuest,
  OLDIE_DECADES,
  periodEnd,
  periodStart,
  QUESTS,
  questCount,
  questsFor,
} from "./quests.js";

describe("Pip's quests", () => {
  it("hands out two dailies and four weeklies", () => {
    const given = questsFor("user-a", "2026-12-07").map((q) => [
      q.period,
      q.kind,
      q.target,
    ]);
    expect(given).toEqual([
      ["daily", "minutes", 30],
      ["daily", "songs", 10],
      ["weekly", "new_artist", 3],
      ["weekly", "artists", 25],
      ["weekly", "minutes", 300],
      ["weekly", "oldie", 1],
    ]);
    expect(QUESTS.every((q) => q.giver === PIP_KEY)).toBe(true);
    expect(questCount(PIP_KEY, "daily")).toBe(2);
    expect(questCount(PIP_KEY, "weekly")).toBe(4);
  });

  it("still pays out retired dailies finished before the weeklies", () => {
    expect(getQuest("pip_new_artist")?.reward.coins).toBe(200);
    expect(QUESTS.some((q) => q.id === "pip_new_artist")).toBe(false);
  });

  it("runs weeks Monday to Monday, UTC", () => {
    // 2026-12-07 is a Monday.
    for (const day of ["2026-12-07", "2026-12-09", "2026-12-13"])
      expect(periodStart("weekly", day)).toBe("2026-12-07");
    expect(periodStart("weekly", "2026-12-14")).toBe("2026-12-14");
    expect(periodStart("weekly", "2027-01-01")).toBe("2026-12-28");
    expect(periodStart("daily", "2026-12-09")).toBe("2026-12-09");

    const sunday = new Date("2026-12-13T23:30:00Z");
    expect(periodEnd("weekly", sunday).toISOString()).toBe(
      "2026-12-14T00:00:00.000Z",
    );
    expect(periodEnd("daily", sunday).toISOString()).toBe(
      "2026-12-14T00:00:00.000Z",
    );
    expect(
      periodEnd("weekly", new Date("2026-12-14T00:00:00Z")).toISOString(),
    ).toBe("2026-12-21T00:00:00.000Z");
  });

  it("asks for a song from one decade, the same all week", () => {
    const decade = (user: string, day: string) =>
      questsFor(user, day).find((q) => q.kind === "oldie");
    const weeks = [
      ["2026-12-07", "2026-12-09", "2026-12-13"],
      ["2026-12-14", "2026-12-17", "2026-12-20"],
      ["2026-12-21", "2026-12-22", "2026-12-27"],
    ];
    const users = ["a", "b", "c", "d", "e", "f"];
    for (const days of weeks)
      for (const u of users) {
        const q = decade(`user-${u}`, days[0]);
        expect(OLDIE_DECADES).toContain(q?.params.from);
        expect(q?.params.before).toBe((q?.params.from ?? 0) + 10);
        expect(q?.title).toBe(`The ${q?.params.from}s`);
        for (const day of days) expect(decade(`user-${u}`, day)).toEqual(q);
      }
    // Not one decade for everyone, every week.
    const seen = new Set(
      weeks.flatMap(([d]) =>
        users.map((u) => decade(`user-${u}`, d)?.params.from),
      ),
    );
    expect(seen.size).toBeGreaterThan(1);
  });
});
