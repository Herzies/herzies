import { BAND, type BandMembership, type BandSync } from "@herzies/shared";
import { describe, expect, it } from "vitest";
import {
  BAND_QUEST,
  bandQuestStage,
  canGiveNow,
  charterSigned,
  heldBandQuest,
  numberWord,
  PEPPER_ALWAYS,
  PEPPER_SAYS,
  pepperLines,
  pepperState,
} from "./pepper";

const membership = (over: Partial<BandMembership> = {}): BandMembership => ({
  id: "owls",
  name: "Night Owls",
  tag: "OWL",
  founded: true,
  role: "rookie",
  xp: 0,
  members: 3,
  openWarehouse: false,
  joinedAt: "2026-12-01T00:00:00Z",
  ...over,
});

const sync = (mine: BandMembership | null): BandSync => ({
  membership: mine,
  invites: [],
  invitePref: "everyone",
});

/** A charter with `signed` signatures, held by its founder or not. */
const charter = (signed: number, founder = true) =>
  sync(
    membership({
      founded: false,
      role: founder ? "kingpin" : "rookie",
      members: signed + 1,
      lapsesAt: "2026-12-18T00:00:00Z",
    }),
  );

describe("where a herzie stands with Pepper", () => {
  it("is too young a level short of founding, and old enough at it", () => {
    const band = sync(null);
    expect(pepperState({ level: 1, band })).toBe("young");
    expect(pepperState({ level: BAND.foundLevel - 1, band })).toBe("young");
    expect(pepperState({ level: BAND.foundLevel, band })).toBe("can-found");
    expect(pepperState({ level: BAND.foundLevel + 1, band })).toBe("can-found");
  });

  it("has no band until a server that knows bands has answered", () => {
    expect(pepperState({ level: BAND.foundLevel, band: null })).toBe(
      "can-found",
    );
    expect(pepperState({ level: 3, band: undefined })).toBe("young");
  });

  it("waits out a leave only when it could otherwise found", () => {
    const band = sync(null);
    expect(pepperState({ level: BAND.foundLevel, band, cooling: true })).toBe(
      "cooling",
    );
    expect(
      pepperState({ level: BAND.foundLevel - 1, band, cooling: true }),
    ).toBe("young");
    // A band joined since outranks a refusal remembered from before.
    expect(
      pepperState({
        level: BAND.foundLevel,
        band: sync(membership()),
        cooling: true,
      }),
    ).toBe("member");
  });

  it("holds a charter until the last signature is on it", () => {
    const level = BAND.foundLevel;
    expect(pepperState({ level, band: charter(0) })).toBe("charter");
    expect(pepperState({ level, band: charter(BAND.signers - 1) })).toBe(
      "charter",
    );
    expect(pepperState({ level, band: charter(BAND.signers) })).toBe(
      "charter-ready",
    );
  });

  it("tells a charter's founder from its signers", () => {
    expect(pepperState({ level: 4, band: charter(1, false) })).toBe("signed");
    // Signed and complete: founding is still the founder's to do.
    expect(pepperState({ level: 30, band: charter(BAND.signers, false) })).toBe(
      "signed",
    );
    expect(pepperState({ level: 30, band: charter(1, true) })).toBe("charter");
  });

  it("tells a band's Kingpin from its other members", () => {
    const of = (role: BandMembership["role"]) =>
      pepperState({ level: 30, band: sync(membership({ role })) });
    expect(of("kingpin")).toBe("kingpin");
    expect(of("executive")).toBe("member");
    expect(of("rookie")).toBe("member");
  });

  it("goes by the band, not the level, once there is one", () => {
    expect(
      pepperState({ level: 2, band: sync(membership({ role: "rookie" })) }),
    ).toBe("member");
  });
});

describe("Pepper's quest", () => {
  const stage = (level: number, band: BandSync | null, cooling = false) =>
    bandQuestStage(pepperState({ level, band, cooling }));

  it("is locked below the founding level and offered from it", () => {
    expect(stage(BAND.foundLevel - 1, sync(null))).toBe("locked");
    expect(stage(BAND.foundLevel, sync(null))).toBe("offered");
    expect(stage(BAND.foundLevel, null)).toBe("offered");
  });

  it("stays offered to a herzie that left a band today", () => {
    expect(stage(BAND.foundLevel, sync(null), true)).toBe("offered");
  });

  it("is active with a charter, and ready with its last signature", () => {
    const level = BAND.foundLevel;
    expect(stage(level, charter(0))).toBe("active");
    expect(stage(level, charter(BAND.signers - 1))).toBe("active");
    expect(stage(level, charter(BAND.signers))).toBe("ready");
  });

  it("isn't a signer's, nor anyone's in a band", () => {
    expect(stage(30, charter(BAND.signers, false))).toBeNull();
    expect(stage(30, sync(membership({ role: "kingpin" })))).toBeNull();
    expect(stage(30, sync(membership({ role: "rookie" })))).toBeNull();
  });

  it("is held by a charter's founder only, until the band is founded", () => {
    expect(heldBandQuest(null)).toBeNull();
    expect(heldBandQuest(undefined)).toBeNull();
    expect(heldBandQuest(sync(null))).toBeNull();
    expect(heldBandQuest(charter(1, false))).toBeNull();
    expect(heldBandQuest(sync(membership({ role: "kingpin" })))).toBeNull();
  });

  it("counts its signatures and carries its charter", () => {
    const none = heldBandQuest(charter(0));
    expect(none).toMatchObject({ signed: 0, ready: false });
    expect(none?.charter).toMatchObject({
      name: "Night Owls",
      tag: "OWL",
      lapsesAt: "2026-12-18T00:00:00Z",
    });
    expect(heldBandQuest(charter(BAND.signers - 1))).toMatchObject({
      signed: BAND.signers - 1,
      ready: false,
    });
    expect(heldBandQuest(charter(BAND.signers))).toMatchObject({
      signed: BAND.signers,
      ready: true,
    });
  });

  it("never counts more signatures than a charter wants", () => {
    expect(heldBandQuest(charter(BAND.signers + 3))).toMatchObject({
      signed: BAND.signers,
      ready: true,
    });
  });

  it("takes its numbers from the rules", () => {
    expect(BAND_QUEST.objectives.sign).toBe(
      `${numberWord(BAND.signers).replace(/^./, (c) => c.toUpperCase())} herzies sign your charter`,
    );
    expect(BAND_QUEST.lapses).toContain(`${BAND.charterDays} days`);
    expect(BAND_QUEST.locked).toBe(`Needs level ${BAND.foundLevel}`);
    expect(BAND_QUEST.progress(1)).toBe(
      `Form a Band: 1 of ${BAND.signers} signatures`,
    );
    expect(BAND_QUEST.description("Night Owls")).toContain('"Night Owls"');
  });
});

describe("a charter's signatures", () => {
  it("counts everyone on it but its founder", () => {
    expect(charterSigned(membership({ members: 1 }))).toBe(0);
    expect(charterSigned(membership({ members: 3 }))).toBe(2);
    expect(charterSigned(membership({ members: 0 }))).toBe(0);
  });
});

describe("what Pepper says", () => {
  it("counts the signatures a charter still needs", () => {
    const one = charter(BAND.signers - 1).membership;
    expect(pepperLines("charter", { level: 25, membership: one }).once).toBe(
      "Your charter needs 1 more signature. I can count. So can you.",
    );
    const none = charter(0).membership;
    expect(pepperLines("charter", { level: 25, membership: none }).once).toBe(
      `Your charter needs ${BAND.signers} more signatures. I can count. So can you.`,
    );
  });

  it("tells the young their level and the one to come back at", () => {
    expect(pepperLines("young", { level: 7, membership: null }).once).toBe(
      `Level 7. Come back at ${BAND.foundLevel}. Old enough to be responsible for other people.`,
    );
  });

  it("names the charter a signer signed", () => {
    const signed = charter(1, false).membership;
    expect(
      pepperLines("signed", { level: 3, membership: signed }).once,
    ).toContain('"Night Owls"');
  });

  it("says to a Kingpin all she says to a member, and more", () => {
    const member = pepperLines("member", { level: 30, membership: null });
    const kingpin = pepperLines("kingpin", { level: 30, membership: null });
    expect(member.once).toBeNull();
    for (const line of member.lines) expect(kingpin.lines).toContain(line);
    expect(kingpin.lines.length).toBeGreaterThan(member.lines.length);
  });

  it("draws from what she says to anyone, in every state", () => {
    const states = [
      "young",
      "cooling",
      "can-found",
      "charter",
      "charter-ready",
      "signed",
      "member",
      "kingpin",
    ] as const;
    for (const state of states) {
      const { lines } = pepperLines(state, { level: 25, membership: null });
      for (const line of PEPPER_ALWAYS) expect(lines).toContain(line);
    }
  });

  it("spells small numbers and writes the rest", () => {
    expect(numberWord(2)).toBe("two");
    expect(numberWord(12)).toBe("12");
  });
});

describe("what can be given to the Town Hall now", () => {
  const cap = BAND.donateDailyCap;

  it("is the herzie's coins while they're less than what's left", () => {
    expect(canGiveNow({ coins: 300, donatedToday: 0 })).toBe(300);
    expect(canGiveNow({ coins: 300, donatedToday: cap - 301 })).toBe(300);
    expect(canGiveNow({ coins: 0, donatedToday: 0 })).toBe(0);
  });

  it("is all of both when the coins are just what's left", () => {
    expect(canGiveNow({ coins: cap, donatedToday: 0 })).toBe(cap);
    expect(canGiveNow({ coins: 1_200, donatedToday: cap - 1_200 })).toBe(1_200);
  });

  it("is what's left of the day when the herzie has more than that", () => {
    expect(canGiveNow({ coins: cap * 10, donatedToday: 0 })).toBe(cap);
    expect(canGiveNow({ coins: cap * 10, donatedToday: cap - 1 })).toBe(1);
  });

  it("is nothing once the allowance is spent", () => {
    expect(canGiveNow({ coins: cap * 10, donatedToday: cap })).toBe(0);
  });

  it("never goes below nothing when more was given than the day now allows", () => {
    expect(canGiveNow({ coins: cap * 10, donatedToday: cap + 2_000 })).toBe(0);
    expect(canGiveNow({ coins: 0, donatedToday: cap + 2_000 })).toBe(0);
  });
});

describe("what Pepper says to a gift", () => {
  it("never says the same thing to two gifts in a row", () => {
    for (let n = 0; n < 7; n++)
      expect(PEPPER_SAYS.gave(n + 1)).not.toBe(PEPPER_SAYS.gave(n));
  });

  it("names the level a gift raised the band to", () => {
    expect(PEPPER_SAYS.leveled(4)).toBe(
      "Level 4. That's what many hands look like.",
    );
  });
});
