import { describe, expect, it } from "vitest";
import { PIP_KEY } from "./pip.js";
import { dailyQuests, OLDIE_DECADES, QUESTS } from "./quests.js";

describe("Pip's dailies", () => {
  it("hands out all five every day", () => {
    const kinds = dailyQuests("user-a", "2026-12-07").map((q) => q.kind);
    expect(kinds).toEqual([
      "new_artist",
      "songs",
      "artists",
      "oldie",
      "minutes",
    ]);
    expect(QUESTS.every((q) => q.giver === PIP_KEY)).toBe(true);
  });

  it("asks for a song from one decade, the same all day", () => {
    const decade = (user: string, day: string) =>
      dailyQuests(user, day).find((q) => q.kind === "oldie");
    const days = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"];
    const users = ["a", "b", "c", "d", "e", "f"];
    for (const day of days)
      for (const u of users) {
        const q = decade(`user-${u}`, day);
        expect(OLDIE_DECADES).toContain(q?.params.from);
        expect(q?.params.before).toBe((q?.params.from ?? 0) + 10);
        expect(q?.title).toBe(`The ${q?.params.from}s`);
        expect(decade(`user-${u}`, day)).toEqual(q);
      }
    // Not one decade for everyone, every day.
    const seen = new Set(
      days.flatMap((d) =>
        users.map((u) => decade(`user-${u}`, d)?.params.from),
      ),
    );
    expect(seen.size).toBeGreaterThan(1);
  });
});
