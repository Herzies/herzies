import { PIP_KEY, PIP_NAME } from "./pip.js";

// Quests: small tasks handed out by Town NPCs. Every day (UTC) each giver
// has all of their quests out at once, started by themselves (quest_dailies,
// 00174); they complete on their own as you listen, and you turn each in to
// whoever gave it for its reward. The rows live in user_quests (00130);
// progress is made server side, per kind.

/** How a quest's progress is made. All of them move on a track change
 * (noteQuestTrack in game-server.ts, from sync and the Spotify cron).
 * - `new_artist`: play an artist with no earlier row in your listen history
 *   (quest_note_artist).
 * - `songs`: play `target` different songs today (quest_note_progress,
 *   00174).
 * - `artists`: play `target` different artists today (same).
 * - `oldie`: play a song first released in [params.from, params.before)
 *   (MusicBrainz).
 * - `minutes`: listen for `target` minutes, counted from params.start, the
 *   listened total when the day's quests began (same). */
export type QuestKind =
  | "new_artist"
  | "songs"
  | "artists"
  | "oldie"
  | "minutes";

/** What one copy of a quest is about, picked when it's put in place and
 * stored on the row (user_quests.params). */
export interface QuestParams {
  /** `oldie`: the song's first release year is at least this (its decade).
   * Absent on the older "before N" quests. */
  from?: number;
  /** `oldie`: the song's first release year has to be below this. */
  before?: number;
  /** `minutes`: total minutes listened when the quest began (set by the
   * database). */
  start?: number;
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

/** What each of Pip's dailies pays. */
const PIP_REWARD: QuestReward = {
  coins: 200,
  items: [{ itemId: "star-candy", quantity: 1 }],
};

/** Pip's dailies, in the order he lists them. */
export const QUESTS: readonly QuestDef[] = [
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
    id: "pip_oldie",
    giver: PIP_KEY,
    title: "Golden Oldie",
    description: "Listen to a song from long before Pip was born.",
    kind: "oldie",
    target: 1,
    reward: PIP_REWARD,
  },
  {
    id: "pip_minutes",
    giver: PIP_KEY,
    title: "Half an Hour",
    description: "Listen for 30 minutes.",
    kind: "minutes",
    target: 30,
    reward: PIP_REWARD,
  },
];

/** Paid on top of the last turn-in that leaves all of a giver's dailies for
 * a day turned in (quest_claim, 00174). */
export const ALL_DONE_REWARD: Readonly<Record<string, QuestReward>> = {
  [PIP_KEY]: { coins: 0, shards: 1 },
};

/** Everyone who gives quests, by key, with the name shown for them. */
export const QUEST_GIVERS: Readonly<Record<string, string>> = {
  [PIP_KEY]: PIP_NAME,
};

export function getQuest(id: string): QuestDef | undefined {
  return QUESTS.find((q) => q.id === id);
}

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/** A quest as one player gets it on a day: the definition, with what this
 * copy is about filled into its title and description. */
export interface DailyQuest extends QuestDef {
  params: QuestParams;
}

/** The decades an oldie quest can ask for (their first year): the 1950s
 * to the 1990s. */
export const OLDIE_DECADES: readonly number[] = [1950, 1960, 1970, 1980, 1990];

/**
 * Every quest one player has on a day (`YYYY-MM-DD`, UTC), in QUESTS order:
 * an oldie's decade seeded by player and day, so every call that day picks
 * the same one.
 */
export function dailyQuests(userId: string, day: string): DailyQuest[] {
  return QUESTS.map((def) => {
    if (def.kind === "oldie") {
      const seed = hash(`${userId}:${def.giver}:${day}`);
      const from = OLDIE_DECADES[seed % OLDIE_DECADES.length];
      return {
        ...def,
        title: `The ${from}s`,
        description: `Listen to a song first released in the ${from}s.`,
        params: { from, before: from + 10 },
      };
    }
    return { ...def, params: {} };
  });
}
