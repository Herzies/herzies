import { PIP_KEY, PIP_NAME } from "./pip.js";

// Quests: small tasks handed out by Town NPCs. Each giver offers one quest a
// day (UTC), picked from their pool; you accept it from them, it completes on
// its own as you listen, and you turn it in to them for the reward. The rows
// live in user_quests (00130); progress is made server side, per kind.

/** How a quest's progress is made. All of them move on a track change
 * (noteQuestTrack in game-server.ts, from sync and the Spotify cron).
 * - `songs`: play `target` different songs since taking it
 *   (quest_note_listen, 00174).
 * - `artists`: play `target` different artists since taking it (same).
 * - `new_artist`: play an artist with no earlier row in your listen history
 *   (quest_note_artist).
 * - `oldie`: play a song first released in [params.from, params.before)
 *   (MusicBrainz). */
export type QuestKind = "songs" | "artists" | "new_artist" | "oldie";

/** What one copy of a quest is about, picked when it's offered and stored
 * on the row (user_quests.params). */
export interface QuestParams {
  /** `oldie`: the song's first release year is at least this (its decade).
   * Absent on the older "before N" quests. */
  from?: number;
  /** `oldie`: the song's first release year has to be below this. */
  before?: number;
}

export interface QuestDef {
  /** Stable id, stored on the row (user_quests.quest_id). */
  id: string;
  /** Who gives it: an NPC key (PIP_KEY). */
  giver: string;
  title: string;
  description: string;
  kind: QuestKind;
  /** How much progress completes it. */
  target: number;
  /** Paid on turn-in: coins and items (quests don't give XP; that's
   * listening's). */
  reward: QuestReward;
}

export interface QuestReward {
  coins: number;
  /** Copies handed over with the coins (quest_claim, 00136). */
  items?: { itemId: string; quantity: number }[];
  /** Crystal Shards, spent to grow the Crystal (quest_claim, 00140). */
  shards?: number;
}

/** What every one of Pip's quests pays. */
const PIP_REWARD: QuestReward = {
  coins: 500,
  items: [{ itemId: "star-candy", quantity: 10 }],
  shards: 1,
};

export const QUESTS: readonly QuestDef[] = [
  {
    id: "pip_songs",
    giver: PIP_KEY,
    title: "Ten Songs",
    description: "Listen to 10 different songs.",
    kind: "songs",
    target: 10,
    reward: PIP_REWARD,
  },
  {
    id: "pip_artists",
    giver: PIP_KEY,
    title: "Five Artists",
    description: "Listen to 5 different artists.",
    kind: "artists",
    target: 5,
    reward: PIP_REWARD,
  },
  {
    id: "pip_new_artist",
    giver: PIP_KEY,
    title: "Something New",
    description: "Listen to an artist you've never listened to before.",
    kind: "new_artist",
    target: 1,
    reward: PIP_REWARD,
  },
  {
    id: "pip_oldie",
    giver: PIP_KEY,
    title: "Golden Oldie",
    description: "Listen to a song from long before Pip was born.",
    kind: "oldie",
    target: 1,
    reward: PIP_REWARD,
  },
];

/** Everyone who gives quests, by key, with the name shown for them. */
export const QUEST_GIVERS: Readonly<Record<string, string>> = {
  [PIP_KEY]: PIP_NAME,
};

export function getQuest(id: string): QuestDef | undefined {
  return QUESTS.find((q) => q.id === id);
}

/** The quest a giver offers on a day (`YYYY-MM-DD`, UTC): one from their
 * pool, the same for everyone that day. Undefined for a giver with none. */
export function dailyQuestFor(
  giver: string,
  day: string,
): QuestDef | undefined {
  const pool = QUESTS.filter((q) => q.giver === giver);
  if (pool.length === 0) return undefined;
  return pool[hash(`${giver}:${day}`) % pool.length];
}

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/** A quest as one player is offered it: the definition, with what this copy
 * is about filled into its title and description. */
export interface QuestOffer extends QuestDef {
  params: QuestParams;
}

/** The decades an oldie quest can ask for (their first year): the 1950s
 * to the 1990s. */
export const OLDIE_DECADES: readonly number[] = [1950, 1960, 1970, 1980, 1990];

/**
 * What a giver offers one player on a day: today's quest (dailyQuestFor),
 * and for an oldie, its decade. Seeded by player and day, so the offer reads
 * the same until it's taken, and the server picks the same one when it is.
 */
export function questOfferFor(
  giver: string,
  userId: string,
  day: string,
): QuestOffer | undefined {
  const def = dailyQuestFor(giver, day);
  if (!def) return undefined;
  const seed = hash(`${userId}:${giver}:${day}`);
  if (def.kind === "oldie") {
    const from = OLDIE_DECADES[seed % OLDIE_DECADES.length];
    return {
      ...def,
      title: `The ${from}s`,
      description: `Listen to a song first released in the ${from}s.`,
      params: { from, before: from + 10 },
    };
  }
  return { ...def, params: {} };
}
