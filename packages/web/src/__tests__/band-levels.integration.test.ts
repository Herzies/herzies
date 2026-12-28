/**
 * Integration tests for band donations, levels and the Bands board
 * (00196): a coin given to the Town Hall is one band XP, each herzie gives
 * up to a cap a day, and founded bands are ranked by what they've been
 * given.
 *
 * Requires: `npx supabase start`
 */
import { BAND, BAND_LEVEL_XP } from "@herzies/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET as leaderboardRoute } from "@/app/api/leaderboard/route";
import {
  api,
  charterBand,
  currencyOf,
  daysAgo,
  foundBand,
  get,
  type Player,
  player,
  setRow,
  syncOf,
} from "./band-helpers";
import { cleanupTestData, setLocalEnv } from "./integration-helpers";

async function giveCoins(p: Player, currency: number) {
  await setRow("herzies", { user_id: p.userId }, { currency });
}

beforeEach(async () => {
  setLocalEnv();
  await cleanupTestData();
});

afterAll(async () => {
  await cleanupTestData();
});

describe("donating", () => {
  it("turns each coin into one band XP, and counts what the member gave", async () => {
    const band = await foundBand();
    const [donor, other] = band.members;
    await giveCoins(donor, 1_000);

    const given = await api.donate(donor, 300);
    expect(given.status).toBe(200);
    expect(given.body).toMatchObject({
      newCurrency: 700,
      xp: 300,
      leveled: false,
      donated: 300,
      donatedToday: 300,
    });
    expect(given.body.band.membership.xp).toBe(300);
    expect(await currencyOf(donor)).toBe(700);

    const again = await api.donate(donor, 200);
    expect(again.body).toMatchObject({
      newCurrency: 500,
      xp: 500,
      donated: 500,
      donatedToday: 500,
    });

    const view = (await api.view(other)).body.view;
    expect(view.band.xp).toBe(500);
    expect(
      Object.fromEntries(
        (view.members as { name: string; donated: number }[]).map((m) => [
          m.name,
          m.donated,
        ]),
      ),
    ).toEqual({ [band.kingpin.name]: 0, [donor.name]: 500, [other.name]: 0 });
    expect((await api.view(donor)).body.view.me).toMatchObject({
      donated: 500,
      donatedToday: 500,
    });
    expect((await api.log(other)).body.entries[0]).toMatchObject({
      kind: "donated",
      actor: donor.name,
      coins: 200,
    });

    // What was given stays when the giver goes.
    await api.leave(donor);
    expect((await syncOf(other)).membership?.xp).toBe(500);
  });

  it("stops at 5,000 a day for each herzie, and says how much is left", async () => {
    const band = await foundBand();
    const [donor, other] = band.members;
    await giveCoins(donor, BAND.donateDailyCap * 2);
    await giveCoins(other, BAND.donateDailyCap);

    expect((await api.donate(donor, BAND.donateDailyCap - 1_000)).status).toBe(
      200,
    );
    const over = await api.donate(donor, 1_001);
    expect(over.status).toBe(409);
    expect(over.body).toEqual({
      error: "You can give 5,000 coins a day",
      reason: "cap",
      left: 1_000,
    });
    expect(await currencyOf(donor)).toBe(BAND.donateDailyCap + 1_000);

    const rest = await api.donate(donor, 1_000);
    expect(rest.status).toBe(200);
    expect(rest.body.donatedToday).toBe(BAND.donateDailyCap);
    const none = await api.donate(donor, 1);
    expect(none.body).toMatchObject({ reason: "cap", left: 0 });

    // The cap is each herzie's own.
    const theirs = await api.donate(other, BAND.donateDailyCap);
    expect(theirs.status).toBe(200);
    expect(theirs.body.xp).toBe(BAND.donateDailyCap * 2);

    // And a new day starts it over.
    await setRow(
      "band_profiles",
      { user_id: donor.userId },
      { donated_day: daysAgo(1).slice(0, 10) },
    );
    const tomorrow = await api.donate(donor, 500);
    expect(tomorrow.status).toBe(200);
    expect(tomorrow.body).toMatchObject({
      donatedToday: 500,
      donated: BAND.donateDailyCap + 500,
    });
  });

  it("says when a gift takes the band up a level", async () => {
    const band = await foundBand();
    const [donor] = band.members;
    await giveCoins(donor, 1_000);
    await setRow("bands", { id: band.id }, { xp: BAND_LEVEL_XP[1] - 100 });

    const short = await api.donate(donor, 99);
    expect(short.body).toMatchObject({
      xp: BAND_LEVEL_XP[1] - 1,
      leveled: false,
    });

    const crossing = await api.donate(donor, 1);
    expect(crossing.status).toBe(200);
    expect(crossing.body).toMatchObject({ xp: 10_000, leveled: true });
    expect(
      (await api.log(band.kingpin)).body.entries.slice(0, 2),
    ).toMatchObject([
      { kind: "level", level: 2 },
      { kind: "donated", actor: donor.name, coins: 1 },
    ]);

    const past = await api.donate(donor, 50);
    expect(past.body).toMatchObject({ xp: 10_050, leveled: false });
  });

  it("refuses more coins than the herzie has, a gift of nothing, and a charter", async () => {
    const band = await foundBand();
    const [donor] = band.members;
    await giveCoins(donor, 50);

    const poor = await api.donate(donor, 51);
    expect(poor.status).toBe(400);
    expect(poor.body).toEqual({
      error: "Not enough currency",
      reason: "insufficient-funds",
    });
    for (const amount of [0, -5]) {
      const nothing = await api.donate(donor, amount);
      expect(nothing.status).toBe(400);
      expect(nothing.body).toEqual({
        error: "Invalid amount",
        reason: "bad-amount",
      });
    }
    expect(await currencyOf(donor)).toBe(50);
    expect((await syncOf(donor)).membership?.xp).toBe(0);

    const charter = await charterBand({ currency: 500 });
    const early = await api.donate(charter.kingpin, 100);
    expect(early.status).toBe(409);
    expect(early.body).toEqual({
      error: "The band isn't founded yet",
      reason: "charter",
    });
    expect(await currencyOf(charter.kingpin)).toBe(500);

    const loner = await player({ currency: 500 });
    const none = await api.donate(loner, 100);
    expect(none.status).toBe(409);
    expect(none.body.reason).toBe("no-band");
  });
});

describe("the Bands board", () => {
  function board(p: Player, name = "bands") {
    return get(leaderboardRoute, `/leaderboard?board=${name}`, p);
  }

  it("ranks founded bands by XP, the older first on a tie, and marks the asker's own", async () => {
    // More XP than any band the local database's own players could have,
    // so these three head the board.
    const top = 2_000_000_000;
    const [first, older, newer] = [
      await foundBand(),
      await foundBand(),
      await foundBand(),
    ];
    const charter = await charterBand();
    await setRow("bands", { id: first.id }, { xp: top + 1 });
    // Founded in the other order, to show it's the founding that breaks
    // the tie.
    await setRow(
      "bands",
      { id: newer.id },
      { xp: top, founded_at: daysAgo(1) },
    );
    await setRow(
      "bands",
      { id: older.id },
      { xp: top, founded_at: daysAgo(5) },
    );
    await setRow("bands", { id: charter.id }, { xp: top + 5 });

    const res = await board(newer.members[0]);
    expect(res.status).toBe(200);
    expect(res.body.entries.slice(0, 3)).toEqual([
      { rank: 1, name: first.name, tag: first.tag, xp: top + 1, members: 3 },
      { rank: 2, name: older.name, tag: older.tag, xp: top, members: 3 },
      {
        rank: 3,
        name: newer.name,
        tag: newer.tag,
        xp: top,
        members: 3,
        mine: true,
      },
    ]);
    expect(
      (res.body.entries as { name: string }[]).map((e) => e.name),
    ).not.toContain(charter.name);

    // Someone in no band sees the same board, none of it marked.
    const outsider = await board(await player());
    expect(
      (outsider.body.entries as { mine?: boolean }[]).some((e) => e.mine),
    ).toBe(false);
  });

  it("has no friends version, and isn't mistaken for the XP board", async () => {
    const band = await foundBand();

    expect((await board(band.kingpin, "bands_friends")).body).toEqual({
      entries: [],
    });
    const bands = await board(band.kingpin);
    const mine = (bands.body.entries as { name: string }[]).find(
      (e) => e.name === band.name,
    );
    expect(mine).toMatchObject({ tag: band.tag, members: 3, mine: true });
    expect(mine).not.toHaveProperty("level");
  });
});
