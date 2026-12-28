import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BAND,
  BAND_BLOCKED_WORDS,
  BAND_LEVEL_XP,
  BAND_MAX_LEVEL,
  bandLevel,
  bandLevelProgress,
  bandSyncFromRow,
  canTakeFromWarehouse,
  normalizeBandName,
  normalizeBandTag,
  validateBandName,
  validateBandNotice,
  validateBandTag,
} from "./band.js";

const migration = (name: string) =>
  readFileSync(
    new URL(`../../../supabase/migrations/${name}`, import.meta.url),
    "utf8",
  );

describe("a band's name", () => {
  it("is 3 to 20 of a herzie name's characters", () => {
    expect(validateBandName("Night Owls")).toBeNull();
    expect(validateBandName("B-Side_2")).toBeNull();
    expect(validateBandName("No")).not.toBeNull();
    expect(validateBandName("x".repeat(21))).not.toBeNull();
    expect(validateBandName("Owls!")).not.toBeNull();
  });

  it("starts and ends on a letter or a number", () => {
    expect(validateBandName("-Owls")).not.toBeNull();
    expect(validateBandName("Owls_")).not.toBeNull();
  });

  it("is stored trimmed, with runs of spaces as one", () => {
    expect(normalizeBandName("  Night   Owls ")).toBe("Night Owls");
  });

  it("can't hold a blocked word, whole or run together", () => {
    expect(validateBandName("The Fag Club")).toBe("That name isn't allowed.");
    expect(validateBandName("xRetardsx")).toBe("That name isn't allowed.");
    expect(validateBandName("Re-tard Squad")).toBe("That name isn't allowed.");
  });

  it("may hold a short blocked word inside another word", () => {
    expect(validateBandName("Scunthorpe United")).toBeNull();
  });
});

describe("a tag", () => {
  it("is 2 or 3 capitals or digits", () => {
    expect(validateBandTag("OWL")).toBeNull();
    expect(validateBandTag("B2")).toBeNull();
    expect(validateBandTag("O")).not.toBeNull();
    expect(validateBandTag("OWLS")).not.toBeNull();
    expect(validateBandTag("owl")).not.toBeNull();
    expect(validateBandTag("O L")).not.toBeNull();
  });

  it("is stored in capitals", () => {
    expect(normalizeBandTag(" owl ")).toBe("OWL");
  });

  it("can't be a slur, crude, or pass for staff", () => {
    for (const tag of ["KKK", "FAG", "SS", "GM", "MOD"]) {
      expect(validateBandTag(tag)).toBe("That tag isn't allowed.");
    }
  });
});

describe("a band notice", () => {
  it("is one line of up to 140 characters, or empty", () => {
    expect(validateBandNotice("")).toBeNull();
    expect(validateBandNotice("Raid on the Wilds at eight.")).toBeNull();
    expect(validateBandNotice("x".repeat(BAND.noticeMax + 1))).not.toBeNull();
    expect(validateBandNotice("one\ntwo")).not.toBeNull();
  });

  it("goes through the word filter", () => {
    expect(validateBandNotice("no sluts allowed")).not.toBeNull();
  });
});

describe("a band's level", () => {
  it("starts at 1 and rises as each level's XP is reached", () => {
    expect(bandLevel(0)).toBe(1);
    expect(bandLevel(9_999)).toBe(1);
    expect(bandLevel(10_000)).toBe(2);
    expect(bandLevel(25_999)).toBe(2);
    expect(bandLevel(26_000)).toBe(3);
  });

  it("stops at the top level however much is given", () => {
    expect(bandLevel(1_131_000)).toBe(BAND_MAX_LEVEL);
    expect(bandLevel(50_000_000)).toBe(BAND_MAX_LEVEL);
  });

  it("costs more each level", () => {
    const costs = BAND_LEVEL_XP.slice(1).map((xp, i) => xp - BAND_LEVEL_XP[i]);
    for (let i = 1; i < costs.length; i++) {
      expect(costs[i]).toBeGreaterThan(costs[i - 1]);
    }
  });

  it("says how far through its level a band is", () => {
    expect(bandLevelProgress(14_000)).toEqual({
      level: 2,
      into: 4_000,
      needed: 16_000,
      share: 0.25,
    });
  });

  it("has no next level at the top: the bar is full", () => {
    const top = bandLevelProgress(2_000_000);
    expect(top.level).toBe(BAND_MAX_LEVEL);
    expect(top.needed).toBeNull();
    expect(top.share).toBe(1);
  });
});

describe("taking from the warehouse", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const joined = (daysAgo: number) =>
    new Date(now - daysAgo * 86_400_000).toISOString();

  it("is the Kingpin's and the Executives', open or not", () => {
    for (const role of ["kingpin", "executive"] as const) {
      expect(
        canTakeFromWarehouse({ role, joinedAt: joined(0) }, false, now),
      ).toBe(true);
    }
  });

  it("is a Rookie's only once it's open", () => {
    const rookie = { role: "rookie" as const, joinedAt: joined(30) };
    expect(canTakeFromWarehouse(rookie, false, now)).toBe(false);
    expect(canTakeFromWarehouse(rookie, true, now)).toBe(true);
  });

  it("makes a new Rookie wait three days", () => {
    expect(
      canTakeFromWarehouse(
        { role: "rookie", joinedAt: joined(2.9) },
        true,
        now,
      ),
    ).toBe(false);
    expect(
      canTakeFromWarehouse({ role: "rookie", joinedAt: joined(3) }, true, now),
    ).toBe(true);
  });
});

describe("what band_sync answers", () => {
  it("reads as no band state on a database from before bands", () => {
    expect(bandSyncFromRow(undefined)).toBeUndefined();
    expect(bandSyncFromRow(null)).toBeUndefined();
  });

  it("leaves out a null `gone`", () => {
    const sync = bandSyncFromRow({
      membership: null,
      invites: [],
      invitePref: "friends",
      gone: null,
    });
    expect(sync).toEqual({
      membership: null,
      invites: [],
      invitePref: "friends",
    });
  });

  it("keeps the word that a band is gone", () => {
    const gone = { name: "Night Owls", why: "kicked" };
    expect(
      bandSyncFromRow({
        membership: null,
        invites: [],
        invitePref: "everyone",
        gone,
      })?.gone,
    ).toEqual(gone);
  });
});

describe("the SQL side", () => {
  const sql = migration("00197_bands.sql");

  it("uses the same rules as band.ts", () => {
    const rule = (name: string) =>
      Number(sql.match(new RegExp(`when '${name}'\\s+then (\\d+)`))?.[1]);
    const snake = (key: string) =>
      key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
    for (const [key, value] of Object.entries(BAND)) {
      expect(rule(snake(key)), key).toBe(value);
    }
  });

  it("starts each level at the same XP", () => {
    const list = sql.match(/unnest\(array\[([\d,\s]+)\]::bigint\[\]\)/)?.[1];
    expect(list?.split(",").map((n) => Number(n.trim()))).toEqual([
      ...BAND_LEVEL_XP,
    ]);
  });

  it("holds a name and a tag to the shapes band.ts allows", () => {
    expect(sql).toContain(
      `char_length(name) between ${BAND.nameMin} and ${BAND.nameMax}`,
    );
    expect(sql).toContain(`tag ~ '^[A-Z0-9]{${BAND.tagMin},${BAND.tagMax}}$'`);
    expect(sql).toContain(`char_length(notice) <= ${BAND.noticeMax}`);
  });
});

describe("the chat's blocklist", () => {
  it("is all in the bands' word filter", () => {
    const list = migration("00015_chat_messages.sql").match(
      /blocked_words text\[\] := array\[([^\]]+)\]/,
    )?.[1];
    const words = [...(list ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(words.length).toBeGreaterThan(0);
    for (const word of words) {
      expect(BAND_BLOCKED_WORDS, word).toContain(word);
    }
  });
});
