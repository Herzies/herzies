import {
  BAND,
  BAND_LEVEL_XP,
  BAND_ONLINE_MS,
  type BandLogEntry,
  type BandMembership,
  type BandSync,
  ITEMS,
} from "@herzies/shared";
import { describe, expect, it, vi } from "vitest";

// The bridge reaches for Tauri: nothing here calls it.
vi.mock("../tauri-bridge", () => ({ herzies: {} }));

import {
  bandAgo,
  bandLogLine,
  bandNews,
  charterLapses,
  isBandOnline,
} from "./band";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("bandAgo", () => {
  it("says how long ago in the biggest unit that fits", () => {
    expect(bandAgo(ago(20_000), NOW)).toBe("just now");
    expect(bandAgo(ago(5 * MIN), NOW)).toBe("5 min ago");
    expect(bandAgo(ago(3 * HOUR + 59 * MIN), NOW)).toBe("3 h ago");
    expect(bandAgo(ago(2 * DAY + HOUR), NOW)).toBe("2 d ago");
  });

  it("says never for a herzie that was never seen", () => {
    expect(bandAgo(null, NOW)).toBe("never");
    expect(bandAgo("not a date", NOW)).toBe("never");
  });
});

describe("isBandOnline", () => {
  it("counts a herzie seen within the window as online", () => {
    expect(isBandOnline(ago(BAND_ONLINE_MS), NOW)).toBe(true);
    expect(isBandOnline(ago(BAND_ONLINE_MS + 1), NOW)).toBe(false);
    expect(isBandOnline(null, NOW)).toBe(false);
  });
});

describe("charterLapses", () => {
  it("counts down in days, then hours", () => {
    const at = (ms: number) => new Date(NOW + ms).toISOString();
    expect(charterLapses(at(5 * DAY + HOUR), NOW)).toBe("lapses in 5 days");
    expect(charterLapses(at(DAY + HOUR), NOW)).toBe("lapses in 1 day");
    expect(charterLapses(at(3 * HOUR + MIN), NOW)).toBe("lapses in 3 h");
    expect(charterLapses(at(10 * MIN), NOW)).toBe("lapses within the hour");
    expect(charterLapses(undefined, NOW)).toBe("");
  });
});

describe("bandLogLine", () => {
  const line = (entry: Partial<BandLogEntry>) =>
    bandLogLine({ id: 1, at: ago(0), kind: "joined", ...entry });
  const [item] = ITEMS;

  it("says who came and went", () => {
    expect(line({ kind: "founded", actor: "Mia" })).toBe(
      "Mia founded the band",
    );
    expect(line({ kind: "joined", actor: "Mia" })).toBe("Mia joined");
    expect(line({ kind: "left", actor: "Mia" })).toBe("Mia left");
    expect(line({ kind: "kicked", actor: "Mia", target: "Bo" })).toBe(
      "Mia kicked Bo",
    );
  });

  it("says who changed rank", () => {
    expect(line({ kind: "promoted", actor: "Mia", target: "Bo" })).toBe(
      "Mia made Bo an Executive",
    );
    expect(line({ kind: "demoted", actor: "Mia", target: "Bo" })).toBe(
      "Mia made Bo a Rookie",
    );
  });

  it("says where the crown went", () => {
    expect(line({ kind: "crown", actor: "Mia", target: "Bo" })).toBe(
      "Mia handed the crown to Bo",
    );
    expect(line({ kind: "claimed", actor: "Bo", target: "Mia" })).toBe(
      "Bo claimed the crown from Mia",
    );
    expect(line({ kind: "passed", target: "Bo" })).toBe(
      "The crown passed to Bo",
    );
  });

  it("says a rename, by the Kingpin or by nobody", () => {
    const renamed = {
      kind: "renamed",
      name: "Night Owls",
      tag: "OWL",
    } as const;
    expect(line({ ...renamed, actor: "Mia" })).toBe(
      'Mia renamed the band "Night Owls" (OWL)',
    );
    expect(line(renamed)).toBe('The band was renamed "Night Owls" (OWL)');
  });

  it("says the warehouse opening and closing to Rookies", () => {
    expect(line({ kind: "opened", actor: "Mia" })).toBe(
      "Mia opened the warehouse to Rookies",
    );
    expect(line({ kind: "closed", actor: "Mia" })).toBe(
      "Mia closed the warehouse to Rookies",
    );
  });

  it("says donations with thousands separated, and levels", () => {
    expect(line({ kind: "donated", actor: "Mia", coins: 12_500 })).toBe(
      "Mia gave 12,500 coins",
    );
    expect(line({ kind: "level", level: 4 })).toBe("The band reached level 4");
  });

  it("names what went into the warehouse and out of it", () => {
    expect(line({ kind: "deposit", actor: "Mia", itemId: item.id })).toBe(
      `Mia put in "${item.name}"`,
    );
    expect(
      line({ kind: "withdraw", actor: "Bo", itemId: item.id, quantity: 1 }),
    ).toBe(`Bo took out "${item.name}"`);
  });

  it("counts a stack and marks an upgraded copy", () => {
    expect(
      line({ kind: "deposit", actor: "Mia", itemId: item.id, quantity: 3 }),
    ).toBe(`Mia put in 3× "${item.name}"`);
    expect(
      line({
        kind: "withdraw",
        actor: "Mia",
        itemId: item.id,
        upgradeLevel: 2,
      }),
    ).toBe(`Mia took out "${item.name}" +2`);
  });

  it("shows the id of an item it doesn't know", () => {
    expect(
      line({ kind: "deposit", actor: "Mia", itemId: "from-the-future" }),
    ).toBe('Mia put in "from-the-future"');
  });
});

describe("bandNews", () => {
  const member = (over: Partial<BandMembership> = {}): BandMembership => ({
    id: "g1",
    name: "Night Owls",
    tag: "OWL",
    founded: true,
    role: "rookie",
    xp: 0,
    members: 5,
    openWarehouse: false,
    joinedAt: ago(10 * DAY),
    ...over,
  });
  const sync = (
    membership: BandMembership | null,
    gone?: BandSync["gone"],
  ): BandSync => ({
    membership,
    invites: [],
    invitePref: "everyone",
    ...(gone ? { gone } : {}),
  });

  it("says nothing when nothing changed", () => {
    expect(bandNews(sync(member()), sync(member()))).toEqual([]);
    expect(bandNews(sync(null), sync(null))).toEqual([]);
  });

  it("says nothing on the first state: there's no before", () => {
    expect(
      bandNews(null, sync(member({ role: "kingpin", xp: 99_999 }))),
    ).toEqual([]);
  });

  it("says why a band is gone, once", () => {
    const gone = (why: NonNullable<BandSync["gone"]>["why"]) =>
      bandNews(sync(member()), sync(null, { name: "Night Owls", why }));
    expect(gone("kicked")).toEqual(['You were removed from "Night Owls"']);
    expect(gone("disbanded")).toEqual(['"Night Owls" was disbanded']);
    expect(gone("lapsed")).toEqual([
      'The charter for "Night Owls" ran out of time',
    ]);
    expect(gone("torn")).toEqual(['The charter for "Night Owls" was torn up']);
    expect(gone("gm")).toEqual(['"Night Owls" was disbanded by a game master']);

    const still = sync(null, { name: "Night Owls", why: "kicked" });
    expect(bandNews(still, still)).toEqual([]);
  });

  it("says a band lost while the app was closed", () => {
    expect(
      bandNews(null, sync(null, { name: "Night Owls", why: "kicked" })),
    ).toEqual(['You were removed from "Night Owls"']);
  });

  it("says nothing when the player left by itself", () => {
    expect(bandNews(sync(member()), sync(null))).toEqual([]);
  });

  it("says a new role in the same band", () => {
    expect(
      bandNews(sync(member()), sync(member({ role: "executive" }))),
    ).toEqual(['You\'re now an Executive of "Night Owls"']);
    expect(
      bandNews(
        sync(member({ role: "executive" })),
        sync(member({ role: "kingpin" })),
      ),
    ).toEqual(['You\'re now the Kingpin of "Night Owls"']);
    expect(
      bandNews(sync(member({ role: "executive" })), sync(member())),
    ).toEqual(['You\'re now a Rookie of "Night Owls"']);
  });

  it("leaves handing over the crown to the action that did it", () => {
    expect(
      bandNews(
        sync(member({ role: "kingpin" })),
        sync(member({ role: "executive" })),
      ),
    ).toEqual([]);
  });

  it("says nothing about a role in another band", () => {
    expect(
      bandNews(
        sync(member()),
        sync(member({ id: "g2", name: "Larks", role: "kingpin" })),
      ),
    ).toEqual([]);
  });

  it("says a level reached, not XP within one", () => {
    const [, two, three] = BAND_LEVEL_XP;
    expect(
      bandNews(sync(member({ xp: two - 1 })), sync(member({ xp: two }))),
    ).toEqual(['"Night Owls" reached level 2']);
    expect(
      bandNews(sync(member({ xp: two })), sync(member({ xp: three - 1 }))),
    ).toEqual([]);
  });

  it("tells a charter's signers it became a band, not its founder", () => {
    const charter = (founded: boolean, role: BandMembership["role"]) =>
      sync(member({ founded, role, members: 3 }));
    expect(bandNews(charter(false, "rookie"), charter(true, "rookie"))).toEqual(
      ['"Night Owls" is founded'],
    );
    expect(
      bandNews(charter(false, "kingpin"), charter(true, "kingpin")),
    ).toEqual([]);
  });

  it("says the founder's quest moving on as signatures arrive", () => {
    const charter = (members: number, role: BandMembership["role"]) =>
      sync(member({ founded: false, role, members }));
    expect(bandNews(charter(1, "kingpin"), charter(2, "kingpin"))).toEqual([
      `Form a Band: 1 of ${BAND.signers} signatures`,
    ]);
    expect(
      bandNews(
        charter(BAND.signers, "kingpin"),
        charter(BAND.signers + 1, "kingpin"),
      ),
    ).toEqual(['Quest complete: Finished "Form a Band" — go see Pepper']);
    // Both at once: only that it's ready.
    expect(
      bandNews(charter(1, "kingpin"), charter(BAND.signers + 1, "kingpin")),
    ).toEqual(['Quest complete: Finished "Form a Band" — go see Pepper']);
    // A signature withdrawn, and a charter that's somebody else's.
    expect(bandNews(charter(2, "kingpin"), charter(1, "kingpin"))).toEqual([]);
    expect(bandNews(charter(1, "rookie"), charter(2, "rookie"))).toEqual([]);
  });
});
