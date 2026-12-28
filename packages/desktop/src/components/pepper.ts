import {
  BAND,
  type BandMembership,
  type BandSync,
  PEPPER_NAME,
} from "@herzies/shared";

/**
 * Pepper, the Band Manager, outside the Town Hall: where a herzie stands
 * with her, and what she says to it there. Strict but fair, and sure that
 * nobody does anything alone. Her panel (PepperPanel.tsx) offers what the
 * state allows.
 */

/** Where a herzie stands with Pepper. */
export type PepperState =
  /** No band, and not yet old enough to found one. */
  | "young"
  /** No band, old enough, but it left one less than a day ago. */
  | "cooling"
  /** No band, old enough: her quest is there for the accepting. */
  | "can-found"
  /** Holds a charter that still wants signatures. */
  | "charter"
  /** Holds a charter with its signatures: the quest is ready to turn in. */
  | "charter-ready"
  /** Signed somebody else's charter. */
  | "signed"
  /** In a band, not its Kingpin. */
  | "member"
  /** Its band's Kingpin. */
  | "kingpin";

/** How many others have signed a charter: everyone on it but its founder. */
export function charterSigned(charter: BandMembership): number {
  return Math.max(0, charter.members - 1);
}

/**
 * Where a herzie of `level` with `band` stands with Pepper. `cooling` is
 * what only a refusal tells: it left a band by choice less than
 * BAND.rejoinHours ago, which no sync carries.
 */
export function pepperState({
  level,
  band,
  cooling = false,
}: {
  level: number;
  band: BandSync | null | undefined;
  cooling?: boolean;
}): PepperState {
  const mine = band?.membership;
  if (!mine) {
    if (level < BAND.foundLevel) return "young";
    return cooling ? "cooling" : "can-found";
  }
  if (mine.founded) return mine.role === "kingpin" ? "kingpin" : "member";
  const held = heldBandQuest(band);
  if (!held) return "signed";
  return held.ready ? "charter-ready" : "charter";
}

/** Small numbers as Pepper says them. */
const WORDS = ["no", "one", "two", "three", "four", "five", "six"];

/** `n` in words while it's small, in digits past that. */
export function numberWord(n: number): string {
  return WORDS[n] ?? String(n);
}

/** `text` with its first letter a capital. */
function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---------------------------------------------------------------------------
// The quest
//
// Founding a band is a quest Pepper gives. It has no row of its own on the
// server: accepting it is taking a charter, the charter is its whole state,
// and turning it in is founding. So it is read off the band sync here, for
// her panel, the Quests window and the notices alike.

/** How far along Pepper's quest is for a herzie that could have it. */
export type BandQuestStage =
  /** Offered, but the herzie is too young to accept it. */
  | "locked"
  /** There to accept. */
  | "offered"
  /** Accepted: a charter is held and still wants signatures. */
  | "active"
  /** Every signature is on the charter: it is turned in at Pepper. */
  | "ready";

/**
 * The stage of Pepper's quest for a herzie in `state`, or null where it has
 * none: it signed somebody else's charter, or it is in a band already.
 * Having left a band today doesn't withdraw the offer; accepting it is
 * what's refused.
 */
export function bandQuestStage(state: PepperState): BandQuestStage | null {
  switch (state) {
    case "young":
      return "locked";
    case "cooling":
    case "can-found":
      return "offered";
    case "charter":
      return "active";
    case "charter-ready":
      return "ready";
    default:
      return null;
  }
}

/** Pepper's quest as a herzie holds it: its charter and how far that is. */
export interface HeldBandQuest {
  /** The charter the quest is for: its name, its tag, when it lapses. */
  charter: BandMembership;
  /** Signatures on it, never more than the BAND.signers it wants. */
  signed: number;
  /** Every signature is on: it can be turned in. */
  ready: boolean;
}

/**
 * The quest a herzie with `band` holds, or null when it holds none: only a
 * charter's founder has it (a charter's Kingpin from the start), not its
 * signers, and not once the band is founded.
 */
export function heldBandQuest(
  band: BandSync | null | undefined,
): HeldBandQuest | null {
  const charter = band?.membership;
  if (!charter || charter.founded || charter.role !== "kingpin") return null;
  const signed = Math.min(BAND.signers, charterSigned(charter));
  return { charter, signed, ready: signed >= BAND.signers };
}

/** The quest's words, wherever it's shown or spoken of. */
export const BAND_QUEST = {
  title: "Form a Band",
  giver: PEPPER_NAME,
  /** What founding takes, as she puts it when she offers it. */
  pitch:
    "A band is other herzies putting their names next to yours. I want that in writing before the stamp comes out.",
  objectives: {
    sign: `${capitalised(numberWord(BAND.signers))} herzies sign your charter`,
    fee: `Bring it back to ${PEPPER_NAME} with the fee`,
  },
  reward: "The band, and you its Kingpin",
  lapses: `Lapses ${BAND.charterDays} days after it's accepted`,
  locked: `Needs level ${BAND.foundLevel}`,
  /** What a herzie too young for it can do meanwhile. */
  join: "Anyone can join a band.",
  /** How signatures are asked for. */
  hint: "Ask herzies to sign from the band window [G], their profile, or their name in Town.",
  ready: "Ready to turn in",
  /** In the quest log and the band window, away from her. */
  seeGiver: `Ready to turn in. See ${PEPPER_NAME}.`,
  /** What it asks, in the quest log, naming the charter it's for. */
  description: (name: string) =>
    `Get ${numberWord(BAND.signers)} signatures on the charter for "${name}", then bring it back to ${PEPPER_NAME} with the fee.`,
  /** The notice as a charter is taken. */
  accepted: 'Quest accepted: "Form a Band"',
  /** The notice as a signature arrives that isn't the last. */
  progress: (signed: number) =>
    `Form a Band: ${signed} of ${BAND.signers} signatures`,
  /** The notice as the last signature arrives, worded as sync words a
   * finished quest of Pip's (game-server.ts). */
  complete: `Quest complete: Finished "Form a Band" — go see ${PEPPER_NAME}`,
};

/** The amounts offered beside the field when giving to the Town Hall. */
export const GIVE_PICKS: readonly number[] = [500, 1_000];

/**
 * The most a herzie with `coins` can give to the Town Hall now, having
 * given `donatedToday` since the (UTC) day began: what it has, or what's
 * left of the day's allowance, whichever is less. Never below nothing, even
 * if the allowance has shrunk under what was already given.
 */
export function canGiveNow({
  coins,
  donatedToday,
}: {
  coins: number;
  donatedToday: number;
}): number {
  const left = BAND.donateDailyCap - donatedToday;
  return Math.max(0, Math.min(Math.trunc(coins), left));
}

/** What she may say to anyone. */
export const PEPPER_ALWAYS: readonly string[] = [
  "Name. Level. Band. I ask everyone.",
  "Rules are for everyone. That's what makes them rules.",
  "The Hall belongs to the Town. I only keep the keys. And the ledger. And the stamp.",
  "From each according to their playlist, to each according to their need.",
  "Nobody ever built anything alone. Ask the Tower.",
  "I don't wear a crown. Somebody has to set an example.",
  "Queue here. It is a queue even when it's only you.",
];

const MEMBER_LINES = [
  "Kingpin is a job, not a crown. I've had to explain this before.",
  "The warehouse is everyone's. So is the mess.",
  "A band grows the way anything good does: a little from everybody.",
  "Every coin given is a coin shared. I checked the arithmetic.",
  "The Hall doesn't keep it. The Hall is all of you.",
];

/**
 * What Pepper says to a herzie in `state`: `once` first, as it walks up or
 * as the state is reached, then `lines` in no order (the state's own, and
 * what she says to anyone).
 */
export function pepperLines(
  state: PepperState,
  {
    level,
    membership,
  }: { level: number; membership: BandMembership | null | undefined },
): { once: string | null; lines: readonly string[] } {
  const signers = numberWord(BAND.signers);
  let once: string | null = null;
  let own: string[] = [];
  switch (state) {
    case "young":
      once = `Level ${level}. Come back at ${BAND.foundLevel}. Old enough to be responsible for other people.`;
      own = ["You can still join one. Someone only has to ask you."];
      break;
    case "cooling":
      once = "You left a band today. Sleep on it.";
      own = [once];
      break;
    case "can-found":
      once = `${BAND.foundLevel}. Good. Old enough to be responsible for other people.`;
      own = [
        `No band? We'll fix that. A charter, a name on it, and ${signers} signatures.`,
        `A band of one is a hobby. Bring me ${signers} signatures.`,
      ];
      break;
    case "charter": {
      const need = membership
        ? Math.max(1, BAND.signers - charterSigned(membership))
        : BAND.signers;
      once = `Your charter needs ${need} more ${need === 1 ? "signature" : "signatures"}. I can count. So can you.`;
      own = [
        "Ask them nicely. A signature is a promise.",
        `${BAND.charterDays} days, then I file it under "almost".`,
      ];
      break;
    }
    case "charter-ready":
      once = `${capitalised(signers)} signatures. Look at that: other people.`;
      own = ["The fee isn't mine. It's the Town's. Everything is."];
      break;
    case "signed":
      once = `You've signed for "${membership?.name ?? ""}". Now its founder brings it back to me. Remind them.`;
      break;
    case "member":
      own = MEMBER_LINES;
      break;
    case "kingpin":
      own = [
        "You're Kingpin. That means you carry the most, not the least.",
        "Thinking of a new name? Once a month. I'm not made of ink.",
        ...MEMBER_LINES,
      ];
      break;
  }
  return { once, lines: [...own, ...PEPPER_ALWAYS] };
}

const GAVE_LINES = [
  "Received. The Town thanks you. So do I, briefly.",
  "Entered in the ledger. In pen.",
  "That's a brick in somebody else's wall too. Good.",
];

/** What she says as something is done at her. */
export const PEPPER_SAYS = {
  /** As the quest is accepted, before the charter has a name. */
  naming: "Then it needs a name. I don't file blanks.",
  charter: `Signed and dated. Now go and find ${numberWord(BAND.signers)} herzies who'll put their name next to yours.`,
  torn: "Torn up. The name's free again. So are you.",
  founded: (name: string) =>
    `Stamped. "${name}" is a band. Don't make me regret the ink.`,
  renamed: "Changed. I've corrected the ledger. In pen.",
  disbanding: "Type its name. I want to be sure you mean it.",
  disbanded: "Done. It was a good name.",
  /** For a gift to the Town Hall, in turn: the `n`th gift's line, so two
   * in a row never get the same one. */
  gave: (n: number) => GAVE_LINES[n % GAVE_LINES.length],
  /** For the gift that raised the band to `level`. */
  leveled: (level: number) =>
    `Level ${level}. That's what many hands look like.`,
};
