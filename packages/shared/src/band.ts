// Bands: a herzie of level 25 takes a charter from Pepper (pepper.ts), two
// others sign it, and she founds the band for a fee. A band has a name, a
// tag worn over its members' names, three roles, a warehouse, and a level
// its members raise by giving coins to the Town Hall. On the Wilds,
// band-mates are allies (town-server `wilds.ts`).
//
// The rules live twice: here, and in the database (band_rule and
// band_level, 00196_bands.sql). band.test.ts checks the two agree.
//
// Kept free of React and the DOM: bundled into the Worker and vendored into
// the Deno edge functions.

/** The numbers bands run on. Each is `band_rule('<snake_case name>')` in
 * the database. */
export const BAND = {
  /** The level a herzie takes a charter at: its last stage. */
  foundLevel: 25,
  /** How many other herzies must sign a charter. */
  signers: 2,
  /** What founding costs, in coins. A sink: it goes to nobody. */
  foundFee: 5_000,
  /** Members a band holds, the Kingpin included. */
  maxMembers: 20,
  nameMin: 3,
  nameMax: 20,
  tagMin: 2,
  tagMax: 3,
  /** Days an unfinished charter keeps its name and tag. */
  charterDays: 7,
  /** Days an invite waits for its answer. */
  inviteDays: 7,
  /** Invites a band can have open at once. */
  maxOpenInvites: 20,
  /** Days a band waits before inviting a herzie that declined it. */
  reinviteDays: 7,
  /** Hours after leaving a founded band by choice before a herzie can
   * join, sign or found again. */
  rejoinHours: 24,
  /** Days between renames, and what one costs. */
  renameDays: 30,
  renameFee: 2_500,
  /** Days a Kingpin is away before the next in line may claim the crown. */
  claimDays: 30,
  /** The band notice's length. */
  noticeMax: 140,
  /** Tiles in the warehouse, counted as a bag's are (bankSlotsUsed). */
  warehouseTiles: 24,
  /** Days a new Rookie waits before taking from an open warehouse. */
  rookieWaitDays: 3,
  /** Log entries a band shows. */
  logSize: 200,
  /** Coins one herzie can donate in a (UTC) day. */
  donateDailyCap: 5_000,
} as const;

/** What opens the warehouse in Town (a card's openKey): the one built on to
 * the Town Hall. */
export const BAND_WAREHOUSE_KEY = "band_warehouse";
export const BAND_WAREHOUSE_NAME = "Band Warehouse";

// ---------------------------------------------------------------------------
// Roles

/** Highest first. */
export const BAND_ROLES = ["kingpin", "executive", "rookie"] as const;
export type BandRole = (typeof BAND_ROLES)[number];

export const BAND_ROLE_LABELS: Record<BandRole, string> = {
  kingpin: "Kingpin",
  executive: "Executive",
  rookie: "Rookie",
};

export function isBandRole(role: unknown): role is BandRole {
  return (BAND_ROLES as readonly unknown[]).includes(role);
}

/** Inviting, withdrawing an invite, setting the notice. */
export function isBandOfficer(role: BandRole): boolean {
  return role !== "rookie";
}

/** Whether a member may take from the warehouse now. A Rookie may once the
 * Kingpin has opened it, and BAND.rookieWaitDays after joining. */
export function canTakeFromWarehouse(
  member: { role: BandRole; joinedAt: string },
  open: boolean,
  now: number,
): boolean {
  if (isBandOfficer(member.role)) return true;
  return open && now >= rookieWaitEnds(member.joinedAt);
}

/** When a Rookie who joined at `joinedAt` may first take from an open
 * warehouse (ms since the epoch). */
export function rookieWaitEnds(joinedAt: string): number {
  return Date.parse(joinedAt) + BAND.rookieWaitDays * 86_400_000;
}

// ---------------------------------------------------------------------------
// Names and tags

/** As a herzie's name (name.ts), but beginning and ending on a letter or a
 * digit. */
const NAME_SHAPE = /^[a-zA-Z0-9](?:[a-zA-Z0-9 _-]*[a-zA-Z0-9])?$/;
const TAG_SHAPE = /^[A-Z0-9]+$/;

/** The chat's blocklist (check_chat_content, 00015), by hand: band.test.ts
 * reads that migration and checks none is missing here. */
export const BAND_BLOCKED_WORDS: readonly string[] = [
  "nigger",
  "nigga",
  "faggot",
  "fag",
  "retard",
  "kike",
  "spic",
  "chink",
  "wetback",
  "tranny",
  "cunt",
  "whore",
  "slut",
];

/** Blocked words long enough to be refused anywhere in a name, spaces and
 * dashes aside ("Re-tards United"). The short ones only as whole words (a
 * plural is still the word): "Scunthorpe" is a fine name for a band. */
const BLOCKED_ANYWHERE_FROM = 6;

/** Tags nobody wears: slurs, the crude ones, and the ones that pass for
 * staff. */
export const BAND_BLOCKED_TAGS: readonly string[] = [
  "KKK",
  "FAG",
  "NIG",
  "NGR",
  "KYS",
  "SS",
  "88",
  "NZI",
  "CNT",
  "FUK",
  "FCK",
  "FU",
  "CUM",
  "DIK",
  "COK",
  "TIT",
  "ASS",
  "SEX",
  "GM",
  "MOD",
  "DEV",
  "ADM",
  "NPC",
];

/** A band name as it's stored: trimmed, runs of spaces as one. */
export function normalizeBandName(name: string): string {
  return name.trim().replace(/ {2,}/g, " ");
}

/** A tag as it's stored: trimmed, in capitals. */
export function normalizeBandTag(tag: string): string {
  return tag.trim().toUpperCase();
}

function isBlockedName(name: string): boolean {
  const lower = name.toLowerCase();
  const words = lower.split(/[^a-z0-9]+/);
  const squashed = lower.replace(/[^a-z0-9]/g, "");
  return BAND_BLOCKED_WORDS.some(
    (w) =>
      words.includes(w) ||
      words.includes(`${w}s`) ||
      words.includes(`${w}z`) ||
      (w.length >= BLOCKED_ANYWHERE_FROM && squashed.includes(w)),
  );
}

/** What's wrong with a band name (already normalized), or null. */
export function validateBandName(name: string): string | null {
  if (name.length < BAND.nameMin || name.length > BAND.nameMax)
    return `A band's name is ${BAND.nameMin} to ${BAND.nameMax} characters.`;
  if (!NAME_SHAPE.test(name))
    return "A band's name can only contain letters, numbers, spaces, hyphens, and underscores, and starts and ends with a letter or a number.";
  if (isBlockedName(name)) return "That name isn't allowed.";
  return null;
}

/** What's wrong with a tag (already normalized), or null. */
export function validateBandTag(tag: string): string | null {
  if (
    tag.length < BAND.tagMin ||
    tag.length > BAND.tagMax ||
    !TAG_SHAPE.test(tag)
  )
    return `A tag is ${BAND.tagMin} or ${BAND.tagMax} letters or numbers.`;
  if (BAND_BLOCKED_TAGS.includes(tag) || isBlockedName(tag))
    return "That tag isn't allowed.";
  return null;
}

/** What's wrong with a band notice, or null. An empty one is fine: it
 * clears the notice. */
export function validateBandNotice(notice: string): string | null {
  if (notice.length > BAND.noticeMax)
    return `A notice is ${BAND.noticeMax} characters or less.`;
  if (/[\r\n]/.test(notice)) return "A notice is one line.";
  if (isBlockedName(notice)) return "That notice isn't allowed.";
  return null;
}

// ---------------------------------------------------------------------------
// Levels

/** The XP a band has at the start of each level, level 1 first. Each level
 * costs about 1.6 times the one before (10,000 for level 2, 430,000 for
 * level 10). A coin donated is one XP. `band_level` in the database holds
 * the same list. */
export const BAND_LEVEL_XP: readonly number[] = [
  0, 10_000, 26_000, 51_000, 91_000, 156_000, 261_000, 431_000, 701_000,
  1_131_000,
];

export const BAND_MAX_LEVEL = BAND_LEVEL_XP.length;

/** A band's level at `xp`. */
export function bandLevel(xp: number): number {
  let level = 1;
  while (level < BAND_MAX_LEVEL && xp >= BAND_LEVEL_XP[level]) level++;
  return level;
}

/** How far a band at `xp` is through its level: XP into it, XP the level
 * takes (null at the top level, where there's no next one), and the share
 * done (1 at the top). */
export function bandLevelProgress(xp: number): {
  level: number;
  into: number;
  needed: number | null;
  share: number;
} {
  const level = bandLevel(xp);
  const from = BAND_LEVEL_XP[level - 1];
  if (level >= BAND_MAX_LEVEL)
    return { level, into: xp - from, needed: null, share: 1 };
  const needed = BAND_LEVEL_XP[level] - from;
  const into = xp - from;
  return { level, into, needed, share: Math.min(1, into / needed) };
}

// ---------------------------------------------------------------------------
// What the server tells

/** A herzie's band, as every sync carries it (band_sync, 00196). */
export interface BandMembership {
  id: string;
  name: string;
  tag: string;
  /** False while it's a charter still gathering signatures: no tag over
   * the name, no allies, no warehouse, no donations yet. */
  founded: boolean;
  role: BandRole;
  /** Coins donated to it, all time: its level is bandLevel(xp). */
  xp: number;
  /** Members now (a charter: the founder and its signers). */
  members: number;
  /** A charter: when it lapses (ISO). */
  lapsesAt?: string;
  /** Whether Rookies may take from the warehouse. */
  openWarehouse: boolean;
  joinedAt: string;
}

/** An invite waiting for this herzie's answer: to join a band, or to sign
 * a charter (`founded` false). */
export interface BandInvite {
  id: string;
  name: string;
  tag: string;
  founded: boolean;
  xp: number;
  members: number;
  /** Who sent it. */
  from: string;
  createdAt: string;
}

/** Who may invite a herzie to a band (Settings → Privacy). */
export const BAND_INVITE_PREFS = ["everyone", "friends", "nobody"] as const;
export type BandInvitePref = (typeof BAND_INVITE_PREFS)[number];

/** Why a herzie's band is gone, when it didn't choose that itself. */
export type BandGoneReason =
  /** The Kingpin removed it. */
  | "kicked"
  /** The Kingpin disbanded the band. */
  | "disbanded"
  /** A charter ran out of time. */
  | "lapsed"
  /** A charter's founder tore it up. */
  | "torn"
  /** A game master disbanded the band. */
  | "gm";

/** The band part of a sync. */
export interface BandSync {
  membership: BandMembership | null;
  /** Invites waiting for an answer, newest first. */
  invites: BandInvite[];
  invitePref: BandInvitePref;
  /** Handed over once: the band this herzie was in and isn't any more,
   * and why. */
  gone?: { name: string; why: BandGoneReason };
}

/** What band_sync (00196) answered, as a BandSync: the database says "no
 * word" with a null `gone`, the type by leaving it out. Undefined when it
 * isn't one at all (a database from before bands). */
export function bandSyncFromRow(raw: unknown): BandSync | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const row = raw as Partial<Record<keyof BandSync, unknown>>;
  const gone = row.gone as BandSync["gone"] | null | undefined;
  return {
    membership: (row.membership as BandMembership | null | undefined) ?? null,
    invites: Array.isArray(row.invites) ? (row.invites as BandInvite[]) : [],
    invitePref: BAND_INVITE_PREFS.includes(row.invitePref as BandInvitePref)
      ? (row.invitePref as BandInvitePref)
      : "everyone",
    ...(gone ? { gone } : {}),
  };
}

/** A member as the band window lists it. */
export interface BandMember {
  /** Its friend code: what the window names it by when acting on it. */
  friendCode: string;
  name: string;
  role: BandRole;
  level: number;
  stage: number;
  joinedAt: string;
  /** When it last synced (ISO), or null if never. */
  lastSeenAt: string | null;
  /** Coins it has donated to this band. */
  donated: number;
}

/** An invite a band has open, as its officers see it. */
export interface BandOpenInvite {
  id: string;
  /** Who's invited, and who invited them. */
  name: string;
  by: string;
  createdAt: string;
}

/** The whole band, as its window shows it to a member (band_view). */
export interface BandView {
  band: {
    id: string;
    name: string;
    tag: string;
    founded: boolean;
    xp: number;
    notice: string;
    openWarehouse: boolean;
    createdAt: string;
    foundedAt: string | null;
    /** A charter: when it lapses. */
    lapsesAt?: string;
    /** When it may next be renamed (ISO); absent when it may now. */
    renameAt?: string;
  };
  me: {
    role: BandRole;
    joinedAt: string;
    donated: number;
    /** Coins given today (UTC), against BAND.donateDailyCap. */
    donatedToday: number;
  };
  /** Kingpin first, then Executives, then Rookies, each longest-serving
   * first. */
  members: BandMember[];
  /** Open invites: empty for a Rookie, who isn't shown them. */
  invites: BandOpenInvite[];
  /** The Kingpin has been away BAND.claimDays and this herzie is next in
   * line. */
  canClaim: boolean;
}

export type BandLogKind =
  | "founded"
  /** Joined the band, or signed its charter. */
  | "joined"
  | "left"
  | "kicked"
  | "promoted"
  | "demoted"
  /** The Kingpin handed the crown to `target`. */
  | "crown"
  /** `actor` claimed the crown from a Kingpin who'd been away. */
  | "claimed"
  /** The crown passed to `target` by itself: the Kingpin's herzie is no
   * more. */
  | "passed"
  | "renamed"
  /** The warehouse was opened to Rookies, or closed to them. */
  | "opened"
  | "closed"
  | "donated"
  | "level"
  | "deposit"
  | "withdraw";

/** The kinds the warehouse's own Log tab shows. */
export const BAND_WAREHOUSE_LOG_KINDS: readonly BandLogKind[] = [
  "deposit",
  "withdraw",
];

/** One thing that happened in a band. */
export interface BandLogEntry {
  id: number;
  at: string;
  kind: BandLogKind;
  /** Who did it, by name as it was then. Absent on `level` and `passed`. */
  actor?: string;
  /** Who it was done to (`kicked`, `promoted`, `demoted`, `crown`,
   * `claimed`, `passed`). */
  target?: string;
  /** `donated`. */
  coins?: number;
  /** `level`: the level reached. */
  level?: number;
  /** `deposit`, `withdraw`. */
  itemId?: string;
  upgradeLevel?: number;
  quantity?: number;
  /** `renamed`: the new name and tag. */
  name?: string;
  tag?: string;
}

/** One tile of the warehouse: a single copy, or a stack of a stackable
 * item. */
export interface WarehouseEntry {
  /** The copy's id in the warehouse (a stack: one of its copies'). */
  id: string;
  itemId: string;
  upgradeLevel: number;
  quantity: number;
}

/** The warehouse as its window shows it (band_warehouse_json). */
export interface WarehouseView {
  tiles: number;
  used: number;
  /** Whether Rookies may take from it. */
  open: boolean;
  /** Whether this herzie may take from it now. */
  canWithdraw: boolean;
  /** A Rookie still waiting: when it may (ISO). */
  waitUntil?: string;
  entries: WarehouseEntry[];
}

/** A band on the Bands board (band_board). */
export interface BandBoardEntry {
  rank: number;
  name: string;
  tag: string;
  xp: number;
  members: number;
  /** The asker's own band. */
  mine?: boolean;
}

/** A herzie's band as its profile card shows it to anyone. */
export interface ProfileBand {
  name: string;
  tag: string;
  xp: number;
  role: BandRole;
}

/** How long since a herzie last synced still counts as online: the app
 * syncs at least once a minute while it's open. */
export const BAND_ONLINE_MS = 150_000;
