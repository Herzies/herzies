/**
 * Integration tests for bands (00197): the charter and its signatures,
 * founding, invites, leaving, ranks and the crown, renaming, disbanding, a
 * game master's rulings, and where a band shows on a profile and a board.
 * The warehouse and donations have their own files.
 *
 * Requires: `npx supabase start`
 */
import { BAND } from "@herzies/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as adminBandRoute } from "@/app/api/admin/band/route";
import { GET as leaderboardRoute } from "@/app/api/leaderboard/route";
import { GET as lookupRoute } from "@/app/api/lookup/route";
import {
  api,
  charterBand,
  currencyOf,
  DAY_MS,
  daysAgo,
  foundBand,
  freshName,
  freshTag,
  get,
  join,
  type Player,
  player,
  rolesOf,
  setRow,
  syncOf,
  takeGone,
} from "./band-helpers";
import {
  cleanupTestData,
  createTestHerzie,
  getAdminClient,
  getUnits,
  seedInventory,
  setLocalEnv,
} from "./integration-helpers";

const ADMIN_SECRET = "test-admin-secret";

async function adminBand(body: Record<string, unknown>, secret = true) {
  const res = await adminBandRoute(
    new Request("http://localhost/api/admin/band", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret && { "x-admin-secret": ADMIN_SECRET }),
      },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, body: await res.json() };
}

/** How far `iso` is from `ms` from now, in ms. */
function offBy(iso: string, ms: number): number {
  return Math.abs(Date.parse(iso) - (Date.now() + ms));
}

/** Herzies put straight into a band as Rookies, to fill it without an
 * invite each. */
async function fill(bandId: string, count: number): Promise<void> {
  const admin = getAdminClient();
  const stamp = Date.now();
  await Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const { data, error } = await admin.auth.admin.createUser({
        email: `test-fill-${stamp}-${i}@herzies.test`,
        password: "test-password-123",
        email_confirm: true,
      });
      if (error || !data.user) throw new Error(`fill: ${error?.message}`);
      await createTestHerzie(data.user.id, { inventory_v2: {} });
      const { error: memberError } = await admin
        .from("band_members")
        .insert({ user_id: data.user.id, band_id: bandId });
      if (memberError) throw new Error(`fill: ${memberError.message}`);
    }),
  );
}

beforeEach(async () => {
  setLocalEnv();
  process.env.GAME_ADMIN_SECRET = ADMIN_SECRET;
  await cleanupTestData();
});

afterAll(async () => {
  await cleanupTestData();
});

describe("taking a charter", () => {
  it("is for herzies of level 25: 24 is turned away", async () => {
    const young = await player({ level: BAND.foundLevel - 1 });
    const grown = await player({ level: BAND.foundLevel });

    const refused = await api.charter(young, freshName(), freshTag());
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({
      error: "You need to be level 25 to form a band",
      reason: "level",
    });

    const name = freshName();
    const tag = freshTag();
    const taken = await api.charter(grown, name, tag);
    expect(taken.status).toBe(200);
    expect(taken.body.band.membership).toMatchObject({
      name,
      tag,
      founded: false,
      role: "kingpin",
      members: 1,
    });
    // A charter keeps its name for seven days.
    expect(
      offBy(taken.body.band.membership.lapsesAt, BAND.charterDays * DAY_MS),
    ).toBeLessThan(60_000);
  });

  it("turns away a tag and a name the word filter blocks", async () => {
    const founder = await player({ level: BAND.foundLevel });

    const tag = await api.charter(founder, freshName(), "KKK");
    expect(tag.status).toBe(400);
    expect(tag.body).toEqual({
      error: "That tag isn't allowed.",
      reason: "invalid",
    });

    const name = await api.charter(founder, "Slut Squad", freshTag());
    expect(name.status).toBe(400);
    expect(name.body).toEqual({
      error: "That name isn't allowed.",
      reason: "invalid",
    });

    expect((await syncOf(founder)).membership).toBeNull();
  });

  it("stores the tag in capitals and the name with its spaces tidied", async () => {
    const founder = await player({ level: BAND.foundLevel });
    const tag = freshTag();
    const word = freshName().slice(6);

    const taken = await api.charter(
      founder,
      `  Owls   ${word} `,
      ` ${tag.toLowerCase()}`,
    );
    expect(taken.status).toBe(200);
    expect(taken.body.band.membership).toMatchObject({
      name: `Owls ${word}`,
      tag,
    });
  });

  it("refuses a name another band has, whatever its case, and a taken tag", async () => {
    const first = await charterBand();
    const second = await player({ level: BAND.foundLevel });

    const name = await api.charter(
      second,
      first.name.toUpperCase(),
      freshTag(),
    );
    expect(name.status).toBe(409);
    expect(name.body).toEqual({
      error: "That name is taken",
      reason: "name-taken",
    });

    const tag = await api.charter(second, freshName(), first.tag);
    expect(tag.status).toBe(409);
    expect(tag.body).toEqual({
      error: "That tag is taken",
      reason: "tag-taken",
    });

    expect((await syncOf(second)).membership).toBeNull();
  });

  it("refuses a herzie that already holds a charter", async () => {
    const band = await charterBand();

    const again = await api.charter(band.kingpin, freshName(), freshTag());
    expect(again.status).toBe(409);
    expect(again.body).toEqual({
      error: "You're already in a band",
      reason: "in-band",
    });
    expect((await syncOf(band.kingpin)).membership?.name).toBe(band.name);
  });

  it("checks a name and a tag: what's wrong with them first, then whether they're taken", async () => {
    const band = await charterBand();
    const asker = await player();

    const shape = await api.check(asker, "ab", "toolong");
    expect(shape.status).toBe(200);
    expect(shape.body).toEqual({
      nameError: "A band's name is 3 to 20 characters.",
      tagError: "A tag is 2 or 3 letters or numbers.",
    });

    const taken = await api.check(
      asker,
      band.name.toLowerCase(),
      band.tag.toLowerCase(),
    );
    expect(taken.body).toEqual({
      nameError: "That name is taken.",
      tagError: "That tag is taken.",
    });

    // One bad, one free: each is answered on its own.
    const mixed = await api.check(asker, freshName(), "GM");
    expect(mixed.body).toEqual({
      nameError: null,
      tagError: "That tag isn't allowed.",
    });

    // A band's own name and tag are free to it: a rename may keep either.
    const own = await api.check(band.kingpin, band.name, band.tag);
    expect(own.body).toEqual({ nameError: null, tagError: null });
  });
});

describe("founding", () => {
  it("waits for two signatures, then charges the fee once", async () => {
    const band = await charterBand({ currency: BAND.foundFee + 300 });
    const first = await player();
    const second = await player();

    const none = await api.found(band.kingpin);
    expect(none.status).toBe(409);
    expect(none.body).toEqual({
      error: "The charter needs more signatures",
      reason: "signatures",
      need: 2,
    });

    // A signer sees the charter waiting before it answers.
    const invited = await api.invite(band.kingpin, {
      friendCode: first.friendCode,
    });
    expect(invited.status).toBe(200);
    expect((await syncOf(first)).invites).toMatchObject([
      {
        id: invited.body.invite.id,
        name: band.name,
        tag: band.tag,
        founded: false,
        members: 1,
        from: band.kingpin.name,
      },
    ]);
    const signed = await api.answer(first, invited.body.invite.id, true);
    expect(signed.body.joined).toBe(true);
    expect(signed.body.band.membership).toMatchObject({
      name: band.name,
      founded: false,
      role: "rookie",
    });

    const one = await api.found(band.kingpin);
    expect(one.body).toMatchObject({ reason: "signatures", need: 1 });
    expect(await currencyOf(band.kingpin)).toBe(BAND.foundFee + 300);

    await join(band.kingpin, second);
    const founded = await api.found(band.kingpin);
    expect(founded.status).toBe(200);
    expect(founded.body.newCurrency).toBe(300);
    expect(founded.body.band.membership).toMatchObject({
      founded: true,
      role: "kingpin",
      members: 3,
    });
    expect(founded.body.band.membership.lapsesAt).toBeUndefined();

    const again = await api.found(band.kingpin);
    expect(again.status).toBe(409);
    expect(again.body.reason).toBe("founded");
    expect(await currencyOf(band.kingpin)).toBe(300);

    expect(await rolesOf(first)).toEqual({
      [band.kingpin.name]: "kingpin",
      [first.name]: "rookie",
      [second.name]: "rookie",
    });
  });

  it("refuses a founder one coin short, and keeps the charter", async () => {
    const band = await charterBand({
      signers: BAND.signers,
      currency: BAND.foundFee - 1,
    });

    const refused = await api.found(band.kingpin);
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({
      error: "Not enough currency",
      reason: "insufficient-funds",
    });
    expect(await currencyOf(band.kingpin)).toBe(BAND.foundFee - 1);
    expect((await syncOf(band.kingpin)).membership).toMatchObject({
      founded: false,
      members: 3,
    });
  });
});

describe("invites", () => {
  it("are an officer's to send: a Rookie can't, an Executive can", async () => {
    const band = await foundBand();
    const [rookie, executive] = band.members;
    const target = await player();
    await api.role(band.kingpin, executive, "executive");

    const refused = await api.invite(rookie, {
      friendCode: target.friendCode,
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({
      error: "Your rank can't do that",
      reason: "rank",
    });
    expect((await syncOf(target)).invites).toEqual([]);

    const sent = await api.invite(executive, {
      friendCode: target.friendCode,
    });
    expect(sent.status).toBe(200);
    expect(sent.body.invite).toMatchObject({
      name: target.name,
      by: executive.name,
    });
    // The officers see it open; the Rookie isn't shown it.
    expect((await api.view(band.kingpin)).body.view.invites).toMatchObject([
      { id: sent.body.invite.id, name: target.name },
    ]);
    expect((await api.view(rookie)).body.view.invites).toEqual([]);
  });

  it("finds a herzie by name whatever its case, and says so when there's none", async () => {
    const band = await foundBand();
    const target = await player();

    const sent = await api.invite(band.kingpin, {
      name: target.name.toUpperCase(),
    });
    expect(sent.status).toBe(200);
    expect((await syncOf(target)).invites).toHaveLength(1);

    const nobody = await api.invite(band.kingpin, { name: "No_Such-Herzie" });
    expect(nobody.status).toBe(404);
    expect(nobody.body).toEqual({
      error: "No herzie by that name",
      reason: "not-found",
    });
  });

  it("go out once, and not again for a week after a decline", async () => {
    const band = await foundBand();
    const target = await player();

    const sent = await api.invite(band.kingpin, {
      friendCode: target.friendCode,
    });
    const twice = await api.invite(band.kingpin, {
      friendCode: target.friendCode,
    });
    expect(twice.status).toBe(409);
    expect(twice.body).toEqual({
      error: "They already have an invite from your band",
      reason: "already-invited",
    });

    const declined = await api.answer(target, sent.body.invite.id, false);
    expect(declined.status).toBe(200);
    expect(declined.body.joined).toBe(false);
    expect(declined.body.band.membership).toBeNull();
    expect(declined.body.band.invites).toEqual([]);

    const after = await api.invite(band.kingpin, {
      friendCode: target.friendCode,
    });
    expect(after.status).toBe(409);
    expect(after.body).toMatchObject({
      error: "They declined not long ago",
      reason: "declined-recently",
    });
    expect(offBy(after.body.until, BAND.reinviteDays * DAY_MS)).toBeLessThan(
      60_000,
    );
  });

  it("can be taken back, and the herzie no longer sees it", async () => {
    const band = await foundBand();
    const target = await player();
    const sent = await api.invite(band.kingpin, {
      friendCode: target.friendCode,
    });

    const withdrawn = await api.withdrawInvite(
      band.kingpin,
      sent.body.invite.id,
    );
    expect(withdrawn.status).toBe(200);
    expect((await syncOf(target)).invites).toEqual([]);

    const late = await api.answer(target, sent.body.invite.id, true);
    expect(late.status).toBe(409);
    expect(late.body.reason).toBe("gone");
    expect((await syncOf(target)).membership).toBeNull();
  });

  it("respect who a herzie takes them from: nobody, or friends only", async () => {
    const band = await foundBand();
    const target = await player();

    const set = await api.prefs(target, "nobody");
    expect(set.status).toBe(200);
    expect(set.body.band.invitePref).toBe("nobody");
    const closed = await api.invite(band.kingpin, {
      friendCode: target.friendCode,
    });
    expect(closed.status).toBe(409);
    expect(closed.body).toEqual({
      error: "They aren't accepting band invites",
      reason: "not-accepting",
    });

    await api.prefs(target, "friends");
    const stranger = await api.invite(band.kingpin, {
      friendCode: target.friendCode,
    });
    expect(stranger.body.reason).toBe("not-accepting");

    await setRow(
      "herzies",
      { user_id: target.userId },
      { friend_codes: [band.kingpin.friendCode] },
    );
    const friend = await api.invite(band.kingpin, {
      friendCode: target.friendCode,
    });
    expect(friend.status).toBe(200);
    expect((await syncOf(target)).invites).toHaveLength(1);
  });

  it("can't reach a herzie that has a band already", async () => {
    const band = await foundBand();
    const other = await foundBand();

    const theirs = await api.invite(band.kingpin, {
      friendCode: other.members[0].friendCode,
    });
    expect(theirs.status).toBe(409);
    expect(theirs.body).toEqual({
      error: "They're already in a band",
      reason: "in-band",
    });

    const ours = await api.invite(band.kingpin, {
      friendCode: band.members[0].friendCode,
    });
    expect(ours.status).toBe(409);
    expect(ours.body).toEqual({
      error: "They're already in your band",
      reason: "member",
    });
  });

  it("lapse after seven days", async () => {
    const band = await foundBand();
    const target = await player();
    const sent = await api.invite(band.kingpin, {
      friendCode: target.friendCode,
    });
    await setRow(
      "band_invites",
      { id: sent.body.invite.id },
      { created_at: daysAgo(BAND.inviteDays + 1) },
    );

    expect((await syncOf(target)).invites).toEqual([]);
    const late = await api.answer(target, sent.body.invite.id, true);
    expect(late.status).toBe(409);
    expect(late.body).toEqual({
      error: "That invite is no longer open",
      reason: "gone",
    });
    expect((await syncOf(target)).membership).toBeNull();

    // And the band may ask again.
    const again = await api.invite(band.kingpin, {
      friendCode: target.friendCode,
    });
    expect(again.status).toBe(200);
  });

  it("stop at twenty members: two accepting at once for the last seat, one joins", async () => {
    const band = await foundBand();
    await fill(band.id, BAND.maxMembers - 4);
    const [a, b, late] = [await player(), await player(), await player()];
    const toA = await api.invite(band.kingpin, { friendCode: a.friendCode });
    const toB = await api.invite(band.kingpin, { friendCode: b.friendCode });
    expect(toA.status).toBe(200);
    expect(toB.status).toBe(200);

    const answers = await Promise.all([
      api.answer(a, toA.body.invite.id, true),
      api.answer(b, toB.body.invite.id, true),
    ]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    const lost = answers.find((r) => r.status === 409);
    expect(lost?.body).toEqual({ error: "The band is full", reason: "full" });

    const sync = await syncOf(band.kingpin);
    expect(sync.membership?.members).toBe(BAND.maxMembers);
    const joined = [await syncOf(a), await syncOf(b)].filter(
      (s) => s.membership !== null,
    );
    expect(joined).toHaveLength(1);

    const full = await api.invite(band.kingpin, {
      friendCode: late.friendCode,
    });
    expect(full.status).toBe(409);
    expect(full.body).toEqual({ error: "The band is full", reason: "full" });
  }, 60_000);
});

describe("leaving", () => {
  it("by choice means a day's wait before the next band; being kicked doesn't", async () => {
    const band = await foundBand({ members: 3 });
    const other = await foundBand();
    const [leaver, kicked] = band.members;

    const left = await api.leave(leaver);
    expect(left.status).toBe(200);
    expect(left.body.disbanded).toBe(false);
    expect(left.body.band.membership).toBeNull();
    // It chose to go: nothing to be told.
    expect((await syncOf(leaver)).gone).toBeUndefined();

    const toLeaver = await api.invite(other.kingpin, {
      friendCode: leaver.friendCode,
    });
    const tooSoon = await api.answer(leaver, toLeaver.body.invite.id, true);
    expect(tooSoon.status).toBe(409);
    expect(tooSoon.body).toMatchObject({
      error: "You left a band less than a day ago",
      reason: "cooldown",
    });
    expect(
      offBy(tooSoon.body.until, BAND.rejoinHours * 3_600_000),
    ).toBeLessThan(60_000);
    expect((await syncOf(leaver)).membership).toBeNull();

    const kick = await api.kick(band.kingpin, kicked);
    expect(kick.status).toBe(200);
    expect(kick.body.band.membership.members).toBe(2);
    expect((await syncOf(kicked)).gone).toEqual({
      name: band.name,
      why: "kicked",
    });
    await join(other.kingpin, kicked);
    expect((await syncOf(kicked)).membership?.name).toBe(other.name);

    // The wait runs out.
    await setRow(
      "band_profiles",
      { user_id: leaver.userId },
      { left_at: daysAgo(2) },
    );
    const later = await api.answer(leaver, toLeaver.body.invite.id, true);
    expect(later.status).toBe(200);
  });

  it("isn't for a Kingpin with members; alone, it disbands the band", async () => {
    const band = await foundBand();

    const refused = await api.leave(band.kingpin);
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({
      error: "Hand over the crown or disband first",
      reason: "kingpin",
    });

    for (const member of band.members) {
      expect((await api.kick(band.kingpin, member)).status).toBe(200);
    }
    const left = await api.leave(band.kingpin);
    expect(left.status).toBe(200);
    expect(left.body.disbanded).toBe(true);
    expect(left.body.band.membership).toBeNull();

    const free = await api.check(band.kingpin, band.name, band.tag);
    expect(free.body).toEqual({ nameError: null, tagError: null });
    expect((await api.view(band.kingpin)).body).toEqual({ view: null });
  });

  it("lets a signer withdraw, and the founder tear the charter up", async () => {
    const band = await charterBand({ signers: 2 });
    const [withdrawer, signer] = band.members;

    const withdrawn = await api.leave(withdrawer);
    expect(withdrawn.body).toMatchObject({ disbanded: false });
    expect((await syncOf(band.kingpin)).membership?.members).toBe(2);
    // No wait after a charter: it was never a band.
    await join(band.kingpin, withdrawer);

    const torn = await api.leave(band.kingpin);
    expect(torn.status).toBe(200);
    expect(torn.body.disbanded).toBe(true);
    expect((await syncOf(signer)).gone).toEqual({
      name: band.name,
      why: "torn",
    });
    expect((await syncOf(signer)).membership).toBeNull();
  });

  it("waits while the herzie is on the Wilds, as kicking and disbanding do", async () => {
    const band = await foundBand();
    const [member] = band.members;
    await setRow(
      "herzies",
      { user_id: member.userId },
      { wilds_until: new Date(Date.now() + 60_000).toISOString() },
    );

    const leave = await api.leave(member);
    expect(leave.status).toBe(409);
    expect(leave.body).toEqual({
      error: "You can't leave a band while you're on the Wilds",
      reason: "wilds",
    });

    const kick = await api.kick(band.kingpin, member);
    expect(kick.status).toBe(409);
    expect(kick.body).toEqual({
      error: "They're on the Wilds. Wait until they're back",
      reason: "wilds",
    });

    const disband = await api.disband(band.kingpin, band.name);
    expect(disband.status).toBe(409);
    expect(disband.body).toEqual({
      error: "Some of your band is on the Wilds. Wait until they're back",
      reason: "wilds",
    });
    expect((await syncOf(member)).membership?.members).toBe(3);

    // Back in Town.
    await setRow(
      "herzies",
      { user_id: member.userId },
      { wilds_until: new Date(Date.now() - 1_000).toISOString() },
    );
    expect((await api.leave(member)).status).toBe(200);
  });
});

describe("ranks", () => {
  it("are the Kingpin's to give, and kicking is the Kingpin's alone", async () => {
    const band = await foundBand();
    const [executive, rookie] = band.members;

    const promoted = await api.role(band.kingpin, executive, "executive");
    expect(promoted.status).toBe(200);
    expect((await rolesOf(rookie))[executive.name]).toBe("executive");

    const same = await api.role(band.kingpin, executive, "executive");
    expect(same.status).toBe(400);
    expect(same.body).toEqual({ error: "Nothing to change", reason: "same" });

    for (const refused of [
      await api.kick(executive, rookie),
      await api.role(executive, rookie, "executive"),
      await api.crown(executive, rookie),
      await api.role(rookie, executive, "rookie"),
    ]) {
      expect(refused.status).toBe(403);
      expect(refused.body.reason).toBe("rank");
    }
    expect(await rolesOf(rookie)).toEqual({
      [band.kingpin.name]: "kingpin",
      [executive.name]: "executive",
      [rookie.name]: "rookie",
    });

    const demoted = await api.role(band.kingpin, executive, "rookie");
    expect(demoted.status).toBe(200);
    expect((await rolesOf(rookie))[executive.name]).toBe("rookie");

    const outsider = await player();
    const notOurs = await api.kick(band.kingpin, outsider);
    expect(notOurs.status).toBe(404);
    expect(notOurs.body).toEqual({
      error: "They're not in your band",
      reason: "not-member",
    });
  });

  it("handing over the crown leaves the old Kingpin an Executive", async () => {
    const band = await foundBand();
    const [heir, rookie] = band.members;

    const handed = await api.crown(band.kingpin, heir);
    expect(handed.status).toBe(200);
    expect(handed.body.band.membership.role).toBe("executive");
    expect(await rolesOf(rookie)).toEqual({
      [band.kingpin.name]: "executive",
      [heir.name]: "kingpin",
      [rookie.name]: "rookie",
    });

    // The crown's powers went with it.
    expect((await api.kick(band.kingpin, rookie)).status).toBe(403);
    expect((await api.kick(heir, rookie)).status).toBe(200);
  });

  it("the crown can be claimed after thirty days away, by the longest-serving Executive only", async () => {
    const band = await foundBand({ members: 3 });
    const [newer, elder, rookie] = band.members;
    await api.role(band.kingpin, newer, "executive");
    await api.role(band.kingpin, elder, "executive");
    // The elder joined second but has served longest; the Rookie longer
    // still, which counts for nothing while there are Executives.
    await setRow(
      "band_members",
      { user_id: elder.userId },
      { joined_at: daysAgo(40) },
    );
    await setRow(
      "band_members",
      { user_id: rookie.userId },
      { joined_at: daysAgo(90) },
    );

    await setRow(
      "herzies",
      { user_id: band.kingpin.userId },
      { last_synced_at: daysAgo(BAND.claimDays - 1) },
    );
    const early = await api.claim(elder);
    expect(early.status).toBe(409);
    expect(early.body).toEqual({
      error: "The crown isn't yours to claim",
      reason: "not-yours",
    });
    expect((await api.view(elder)).body.view.canClaim).toBe(false);

    await setRow(
      "herzies",
      { user_id: band.kingpin.userId },
      { last_synced_at: daysAgo(BAND.claimDays + 1) },
    );
    expect((await api.view(elder)).body.view.canClaim).toBe(true);
    expect((await api.view(newer)).body.view.canClaim).toBe(false);
    for (const notNext of [newer, rookie]) {
      const refused = await api.claim(notNext);
      expect(refused.status).toBe(409);
      expect(refused.body.reason).toBe("not-yours");
    }

    const claimed = await api.claim(elder);
    expect(claimed.status).toBe(200);
    expect(claimed.body.band.membership.role).toBe("kingpin");
    expect(await rolesOf(rookie)).toEqual({
      [band.kingpin.name]: "executive",
      [elder.name]: "kingpin",
      [newer.name]: "executive",
      [rookie.name]: "rookie",
    });
  });

  it("with no Executives, the longest-serving Rookie may claim it", async () => {
    const band = await foundBand();
    const [first, second] = band.members;
    await setRow(
      "band_members",
      { user_id: second.userId },
      { joined_at: daysAgo(20) },
    );
    await setRow(
      "herzies",
      { user_id: band.kingpin.userId },
      { last_synced_at: daysAgo(BAND.claimDays + 1) },
    );

    expect((await api.claim(first)).body.reason).toBe("not-yours");
    const claimed = await api.claim(second);
    expect(claimed.status).toBe(200);
    expect(await rolesOf(first)).toEqual({
      [band.kingpin.name]: "executive",
      [second.name]: "kingpin",
      [first.name]: "rookie",
    });
  });

  it("a Kingpin whose herzie is deleted passes the crown to the longest-serving Executive", async () => {
    const band = await foundBand({ members: 3 });
    const [rookie, newer, elder] = band.members;
    await api.role(band.kingpin, newer, "executive");
    await api.role(band.kingpin, elder, "executive");
    await setRow(
      "band_members",
      { user_id: elder.userId },
      { joined_at: daysAgo(40) },
    );
    await setRow(
      "band_members",
      { user_id: rookie.userId },
      { joined_at: daysAgo(90) },
    );

    const { error } = await getAdminClient()
      .from("herzies")
      .delete()
      .eq("user_id", band.kingpin.userId);
    expect(error).toBeNull();

    expect(await rolesOf(rookie)).toEqual({
      [elder.name]: "kingpin",
      [newer.name]: "executive",
      [rookie.name]: "rookie",
    });
    const log = (await api.log(rookie)).body.entries;
    expect(log[0]).toMatchObject({ kind: "passed", target: elder.name });
    // The band goes on: its new Kingpin can act.
    expect((await api.kick(elder, rookie)).status).toBe(200);
  });
});

describe("the notice", () => {
  it("is an officer's to set, trimmed and word-filtered", async () => {
    const band = await foundBand();
    const [rookie] = band.members;

    const set = await api.notice(band.kingpin, "  Raid on Friday  ");
    expect(set.status).toBe(200);
    expect((await api.view(rookie)).body.view.band.notice).toBe(
      "Raid on Friday",
    );

    const crude = await api.notice(band.kingpin, "you whore");
    expect(crude.status).toBe(400);
    expect(crude.body).toEqual({
      error: "That notice isn't allowed.",
      reason: "invalid",
    });
    const long = await api.notice(band.kingpin, "a".repeat(BAND.noticeMax + 1));
    expect(long.status).toBe(400);
    expect(long.body.reason).toBe("invalid");

    const refused = await api.notice(rookie, "Mine now");
    expect(refused.status).toBe(403);
    expect((await api.view(rookie)).body.view.band.notice).toBe(
      "Raid on Friday",
    );
  });
});

describe("a charter left unfinished", () => {
  it("lapses after seven days: its founder is told once, and the name is free", async () => {
    const band = await charterBand({ signers: 1 });
    await setRow(
      "bands",
      { id: band.id },
      { created_at: daysAgo(BAND.charterDays + 1) },
    );

    const sync = await syncOf(band.kingpin);
    expect(sync.membership).toBeNull();
    expect(sync.gone).toEqual({ name: band.name, why: "lapsed" });
    expect((await syncOf(band.members[0])).gone).toEqual({
      name: band.name,
      why: "lapsed",
    });

    // Handed over: the next sync doesn't say it again.
    await takeGone(band.kingpin);
    expect((await syncOf(band.kingpin)).gone).toBeUndefined();

    const next = await player({ level: BAND.foundLevel });
    const taken = await api.charter(next, band.name, band.tag);
    expect(taken.status).toBe(200);
    expect(taken.body.band.membership.name).toBe(band.name);
  });

  it("frees its name without anyone syncing first", async () => {
    const band = await charterBand();
    await setRow(
      "bands",
      { id: band.id },
      { created_at: daysAgo(BAND.charterDays + 1) },
    );

    const next = await player({ level: BAND.foundLevel });
    const taken = await api.charter(next, band.name, band.tag);
    expect(taken.status).toBe(200);
    expect((await api.view(band.kingpin)).body).toEqual({ view: null });
  });
});

describe("renaming", () => {
  it("costs 2,500, once every thirty days, and may change only the tag", async () => {
    const band = await foundBand({ currency: BAND.renameFee * 2 + 100 });
    const other = await foundBand();
    const tag = freshTag();

    const rookie = await api.rename(band.members[0], freshName(), tag);
    expect(rookie.status).toBe(403);

    const renamed = await api.rename(band.kingpin, band.name, tag);
    expect(renamed.status).toBe(200);
    expect(renamed.body.newCurrency).toBe(BAND.renameFee + 100);
    expect(renamed.body.band.membership).toMatchObject({
      name: band.name,
      tag,
    });
    expect((await syncOf(band.members[0])).membership?.tag).toBe(tag);

    const tooSoon = await api.rename(band.kingpin, freshName(), tag);
    expect(tooSoon.status).toBe(409);
    expect(tooSoon.body).toMatchObject({
      error: "A band can be renamed once every 30 days",
      reason: "too-soon",
    });
    expect(offBy(tooSoon.body.until, BAND.renameDays * DAY_MS)).toBeLessThan(
      60_000,
    );

    await setRow(
      "bands",
      { id: band.id },
      { renamed_at: daysAgo(BAND.renameDays + 1) },
    );
    const taken = await api.rename(band.kingpin, other.name.toUpperCase(), tag);
    expect(taken.status).toBe(409);
    expect(taken.body).toEqual({
      error: "That name is taken",
      reason: "name-taken",
    });
    const blocked = await api.rename(band.kingpin, band.name, "MOD");
    expect(blocked.status).toBe(400);
    expect(blocked.body.reason).toBe("invalid");
    const unchanged = await api.rename(band.kingpin, band.name, tag);
    expect(unchanged.status).toBe(400);
    expect(unchanged.body.reason).toBe("same");

    // None of the refusals cost anything.
    expect(await currencyOf(band.kingpin)).toBe(BAND.renameFee + 100);
    expect((await syncOf(band.kingpin)).membership?.name).toBe(band.name);
  });

  it("refuses a Kingpin who can't pay", async () => {
    const band = await foundBand({ currency: BAND.renameFee - 1 });

    const refused = await api.rename(band.kingpin, freshName(), band.tag);
    expect(refused.status).toBe(400);
    expect(refused.body.reason).toBe("insufficient-funds");
    expect((await syncOf(band.kingpin)).membership?.name).toBe(band.name);
  });
});

describe("disbanding", () => {
  it("takes the band's name typed out, and an empty warehouse", async () => {
    const band = await foundBand();
    const [first, second] = band.members;
    await seedInventory(band.kingpin.userId, { boombox: 1 });
    const [unit] = await getUnits(band.kingpin.userId);
    expect((await api.deposit(band.kingpin, unit.id)).status).toBe(200);

    const wrong = await api.disband(band.kingpin, `${band.name}x`);
    expect(wrong.status).toBe(400);
    expect(wrong.body).toEqual({
      error: "That isn't the band's name",
      reason: "name-mismatch",
    });

    const notKingpin = await api.disband(first, band.name);
    expect(notKingpin.status).toBe(403);

    const holding = await api.disband(band.kingpin, band.name);
    expect(holding.status).toBe(409);
    expect(holding.body).toEqual({
      error: "Empty the warehouse first",
      reason: "warehouse",
    });
    expect((await syncOf(first)).membership?.name).toBe(band.name);

    expect((await api.take(band.kingpin, unit.id)).status).toBe(200);
    const done = await api.disband(
      band.kingpin,
      `  ${band.name.toUpperCase()} `,
    );
    expect(done.status).toBe(200);
    expect(done.body.band.membership).toBeNull();

    for (const member of [first, second]) {
      const sync = await syncOf(member);
      expect(sync.membership).toBeNull();
      expect(sync.gone).toEqual({ name: band.name, why: "disbanded" });
    }
    // The Kingpin did it: nothing to be told.
    expect((await syncOf(band.kingpin)).gone).toBeUndefined();
    // No wait for anyone, and the name is free at once.
    const next = await charterBand();
    await join(next.kingpin, first);
    const free = await api.check(second, band.name, band.tag);
    expect(free.body).toEqual({ nameError: null, tagError: null });
  });

  it("never carries the one-shot `gone` in a route's answer", async () => {
    // The sync hands that word over, once; an answer that carried it too
    // would tell the app twice.
    const band = await foundBand();
    const [member] = band.members;
    await api.kick(band.kingpin, member);
    expect((await syncOf(member)).gone?.why).toBe("kicked");

    const answer = await api.prefs(member, "everyone");
    expect(answer.status).toBe(200);
    expect(answer.body.band.membership).toBeNull();
    expect("gone" in answer.body.band).toBe(false);
    expect((await syncOf(member)).gone?.why).toBe("kicked");
  });
});

describe("a game master's ruling", () => {
  it("needs the admin secret", async () => {
    const band = await foundBand();

    const refused = await adminBand(
      { band: band.tag, action: "disband" },
      false,
    );
    expect(refused.status).toBe(401);
    expect((await syncOf(band.kingpin)).membership?.name).toBe(band.name);
  });

  it("renames a band found by its tag, with no fee and no wait", async () => {
    const band = await foundBand();
    const other = await foundBand();
    await setRow("bands", { id: band.id }, { renamed_at: daysAgo(1) });
    const name = freshName();

    const renamed = await adminBand({
      band: band.tag.toLowerCase(),
      action: "rename",
      name: `  ${name} `,
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toEqual({ ok: true });
    // Only the name was given: the tag stays.
    expect((await syncOf(band.kingpin)).membership).toMatchObject({
      name,
      tag: band.tag,
    });
    expect(await currencyOf(band.kingpin)).toBe(0);

    const crude = await adminBand({
      band: name,
      action: "rename",
      tag: "KKK",
    });
    expect(crude.status).toBe(400);
    expect(crude.body).toEqual({
      error: "That tag isn't allowed.",
      reason: "invalid",
    });

    const taken = await adminBand({
      band: name.toUpperCase(),
      action: "rename",
      name: other.name,
    });
    expect(taken.status).toBe(409);
    expect(taken.body.reason).toBe("name-taken");
    expect((await syncOf(band.kingpin)).membership?.name).toBe(name);

    const unknown = await adminBand({
      band: freshName(),
      action: "rename",
      name: freshName(),
    });
    expect(unknown.status).toBe(404);
    expect(unknown.body.reason).toBe("not-found");
  });

  it("disbands a band found by its name, and hands the warehouse to the Kingpin", async () => {
    const band = await foundBand();
    const [member] = band.members;
    await seedInventory(
      member.userId,
      { boombox: 1 },
      {
        levels: { boombox: 4 },
      },
    );
    const [unit] = await getUnits(member.userId);
    expect((await api.deposit(member, unit.id)).status).toBe(200);

    const done = await adminBand({
      band: band.name.toLowerCase(),
      action: "disband",
    });
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ ok: true });

    expect(await getUnits(band.kingpin.userId)).toMatchObject([
      { id: unit.id, item_id: "boombox", upgrade_level: 4 },
    ]);
    expect(await getUnits(member.userId)).toEqual([]);
    for (const p of [band.kingpin, member]) {
      const sync = await syncOf(p);
      expect(sync.membership).toBeNull();
      expect(sync.gone).toEqual({ name: band.name, why: "gm" });
    }
  });
});

describe("where a band shows", () => {
  /** A viewer who is nobody's friend, a member of a founded band, and a
   * herzie that only holds a charter. */
  async function cast() {
    const band = await foundBand();
    const charter = await charterBand();
    const viewer = await player();
    return { band, member: band.members[0], holder: charter.kingpin, viewer };
  }

  function lookup(viewer: Player, query: string) {
    return get(lookupRoute, `/lookup?${query}`, viewer);
  }

  it("on a profile, for a stranger too: a founded band's members only", async () => {
    const { band, member, holder, viewer } = await cast();

    const one = await lookup(viewer, `code=${member.friendCode}`);
    expect(one.body.herzie.band).toEqual({
      name: band.name,
      tag: band.tag,
      xp: 0,
      role: "rookie",
    });

    const many = await lookup(
      viewer,
      `codes=${[band.kingpin, holder, viewer].map((p) => p.friendCode).join(",")}`,
    );
    const bands = Object.fromEntries(
      (many.body.herzies as { friendCode: string; band?: unknown }[]).map(
        (h) => [h.friendCode, h.band],
      ),
    );
    expect(bands).toEqual({
      [band.kingpin.friendCode]: {
        name: band.name,
        tag: band.tag,
        xp: 0,
        role: "kingpin",
      },
      [holder.friendCode]: undefined,
      [viewer.friendCode]: undefined,
    });
  });

  it("on a herzie board, as the tag beside the name", async () => {
    const { band, member, holder, viewer } = await cast();
    await setRow(
      "herzies",
      { user_id: viewer.userId },
      { friend_codes: [member.friendCode, holder.friendCode] },
    );

    const board = await get(
      leaderboardRoute,
      "/leaderboard?board=xp_friends",
      viewer,
    );
    const tags = Object.fromEntries(
      (board.body.entries as { name: string; bandTag?: string }[]).map((e) => [
        e.name,
        e.bandTag,
      ]),
    );
    expect(tags).toEqual({
      [member.name]: band.tag,
      [holder.name]: undefined,
      [viewer.name]: undefined,
    });
  });
});
