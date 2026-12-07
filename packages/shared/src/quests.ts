import { PIP_KEY, PIP_NAME } from "./pip.js";

// Quests: small tasks handed out by Town NPCs. Each giver has a set of
// dailies (a new set every UTC day) and a set of weeklies (a new set every
// UTC Monday), all out at once and started by themselves (quest_dailies,
// 00174, 00175); they complete on their own as you listen, and you turn each
// in to whoever gave it for its reward. The rows live in user_quests (00130);
// progress is made server side, per kind.

/** How long a quest runs: until the next UTC midnight, or the next UTC
 * Monday. Stored on the row (user_quests.period, 00175); the row's `day` is
 * the day its period began. */
export type QuestPeriod = "daily" | "weekly";

/** How a quest's progress is made. All of them move on a track change
 * (noteQuestTrack in game-server.ts, from sync and the Spotify cron), and
 * all of them count within the quest's period.
 * - `new_artist`: play `target` artists with no earlier row in your listen
 *   history (quest_note_artist).
 * - `songs`: play `target` different songs (quest_note_progress, 00174).
 * - `artists`: play `target` different artists (same).
 * - `oldie`: play a song first released in [params.from, params.before)
 *   (MusicBrainz).
 * - `minutes`: listen for `target` minutes, counted from params.start, the
 *   listened total when the quest began (same). */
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
  period: QuestPeriod;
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
const PIP_DAILY_REWARD: QuestReward = {
  coins: 200,
  items: [{ itemId: "star-candy", quantity: 1 }],
};

/** What each of Pip's weeklies pays. */
const PIP_WEEKLY_REWARD: QuestReward = {
  coins: 750,
  items: [{ itemId: "star-candy", quantity: 3 }],
};

/** Pip's quests: his dailies, then his weeklies, each in the order he lists
 * them. */
export const QUESTS: readonly QuestDef[] = [
  {
    id: "pip_minutes",
    giver: PIP_KEY,
    period: "daily",
    title: "Half an Hour",
    description: "Listen for 30 minutes.",
    kind: "minutes",
    target: 30,
    reward: PIP_DAILY_REWARD,
  },
  {
    id: "pip_songs",
    giver: PIP_KEY,
    period: "daily",
    title: "Ten Songs",
    description: "Listen to 10 different songs.",
    kind: "songs",
    target: 10,
    reward: PIP_DAILY_REWARD,
  },
  {
    id: "pip_weekly_new_artists",
    giver: PIP_KEY,
    period: "weekly",
    title: "Something New",
    description: "Listen to 3 artists you've never listened to before.",
    kind: "new_artist",
    target: 3,
    reward: PIP_WEEKLY_REWARD,
  },
  {
    id: "pip_weekly_artists",
    giver: PIP_KEY,
    period: "weekly",
    title: "Twenty-Five Artists",
    description: "Listen to 25 different artists.",
    kind: "artists",
    target: 25,
    reward: PIP_WEEKLY_REWARD,
  },
  {
    id: "pip_weekly_minutes",
    giver: PIP_KEY,
    period: "weekly",
    title: "Five Hours",
    description: "Listen for 5 hours (300 minutes).",
    kind: "minutes",
    target: 300,
    reward: PIP_WEEKLY_REWARD,
  },
  {
    id: "pip_weekly_oldie",
    giver: PIP_KEY,
    period: "weekly",
    title: "Golden Oldie",
    description: "Listen to a song from long before Pip was born.",
    kind: "oldie",
    target: 1,
    reward: PIP_WEEKLY_REWARD,
  },
];

/** Dailies Pip no longer hands out (they're weeklies now, 00175). Kept so
 * one finished before then still pays what it promised when turned in. */
const RETIRED_QUESTS: readonly QuestDef[] = [
  {
    id: "pip_new_artist",
    giver: PIP_KEY,
    period: "daily",
    title: "Something New",
    description: "Listen to an artist you've never listened to before.",
    kind: "new_artist",
    target: 1,
    reward: PIP_DAILY_REWARD,
  },
  {
    id: "pip_artists",
    giver: PIP_KEY,
    period: "daily",
    title: "Five Artists",
    description: "Listen to 5 different artists.",
    kind: "artists",
    target: 5,
    reward: PIP_DAILY_REWARD,
  },
  {
    id: "pip_oldie",
    giver: PIP_KEY,
    period: "daily",
    title: "Golden Oldie",
    description: "Listen to a song from long before Pip was born.",
    kind: "oldie",
    target: 1,
    reward: PIP_DAILY_REWARD,
  },
];

/** Paid on top of the last turn-in that leaves all of a giver's quests for
 * one period turned in (quest_claim, 00175). */
export const ALL_DONE_REWARD: Readonly<
  Record<string, Readonly<Partial<Record<QuestPeriod, QuestReward>>>>
> = {
  [PIP_KEY]: {
    daily: { coins: 0, shards: 1 },
    weekly: { coins: 0, shards: 2 },
  },
};

/** Everyone who gives quests, by key, with the name shown for them. */
export const QUEST_GIVERS: Readonly<Record<string, string>> = {
  [PIP_KEY]: PIP_NAME,
};

/** A quest by id, retired ones included (for their reward). */
export function getQuest(id: string): QuestDef | undefined {
  return (
    QUESTS.find((q) => q.id === id) ?? RETIRED_QUESTS.find((q) => q.id === id)
  );
}

/** How many quests a giver hands out each period. */
export function questCount(giver: string, period: QuestPeriod): number {
  return QUESTS.filter((q) => q.giver === giver && q.period === period).length;
}

/** The day (`YYYY-MM-DD`, UTC) the period running on `day` began: that day
 * for dailies, its week's Monday for weeklies. */
export function periodStart(period: QuestPeriod, day: string): string {
  if (period === "daily") return day;
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** When the period running at `now` ends: the next UTC midnight, or the
 * next UTC Monday. */
export function periodEnd(period: QuestPeriod, now: Date): Date {
  const start = periodStart(period, now.toISOString().slice(0, 10));
  const end = new Date(`${start}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + (period === "weekly" ? 7 : 1));
  return end;
}

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/** A quest as one player gets it for a period: the definition, with what
 * this copy is about filled into its title and description. */
export interface GivenQuest extends QuestDef {
  params: QuestParams;
}

/** The decades an oldie quest can ask for (their first year): the 1950s
 * to the 1990s. */
export const OLDIE_DECADES: readonly number[] = [1950, 1960, 1970, 1980, 1990];

/**
 * Every quest one player has on a day (`YYYY-MM-DD`, UTC), in QUESTS order:
 * an oldie's decade seeded by player and the day its period began, so every
 * call that period picks the same one.
 */
export function questsFor(userId: string, day: string): GivenQuest[] {
  return QUESTS.map((def) => {
    if (def.kind === "oldie") {
      const start = periodStart(def.period, day);
      const seed = hash(`${userId}:${def.giver}:${start}`);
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
