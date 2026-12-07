import { PIP_KEY, PIP_NAME } from "./pip.js";
import { getPipGenre, PIP_GENRES } from "./pip-genres.js";

// Quests: small tasks handed out by Town NPCs. Each giver offers one quest a
// day (UTC), picked from their pool; you accept it from them, it completes on
// its own as you listen, and you turn it in to them for the reward. The rows
// live in user_quests (00130); progress is made server side, per kind.

/** How a quest's progress is made. All of them move on a track change
 * (noteQuestTrack in game-server.ts, from sync and the Spotify cron).
 * - `new_artist`: play an artist with no earlier row in your listen history
 *   (quest_note_artist).
 * - `genre`: play a song tagged with the genre in params.genre (the tags the
 *   app sent, else the artist's genres on Wikidata).
 * - `oldie`: play a song first released before params.before (MusicBrainz). */
export type QuestKind = "new_artist" | "genre" | "oldie";

/** What one copy of a quest is about, picked when it's offered and stored
 * on the row (user_quests.params). */
export interface QuestParams {
  /** `genre`: a PipGenre key. */
  genre?: string;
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
    id: "pip_new_artist",
    giver: PIP_KEY,
    title: "Something New",
    description: "Listen to an artist you've never listened to before.",
    kind: "new_artist",
    target: 1,
    reward: PIP_REWARD,
  },
  {
    id: "pip_genre",
    giver: PIP_KEY,
    title: "Never Heard of It",
    description: "Listen to a song from a genre Pip hasn't found yet.",
    kind: "genre",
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
 * pool, the same for everyone that day. Undefined for a giver with none.
 * `genres: false` (game_flags.genres off) leaves genre quests out. */
export function dailyQuestFor(
  giver: string,
  day: string,
  { genres = true }: { genres?: boolean } = {},
): QuestDef | undefined {
  const pool = QUESTS.filter(
    (q) => q.giver === giver && (genres || q.kind !== "genre"),
  );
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

/** The years an oldie quest can ask for songs from before: 1940 (so, the
 * 1930s and earlier) up to 2000, in steps of five. */
export const OLDIE_YEARS: readonly number[] = Array.from(
  { length: 13 },
  (_, i) => 1940 + i * 5,
);

/**
 * What a giver offers one player on a day: today's quest (dailyQuestFor),
 * and for the kinds that need one, its genre or year. Seeded by player and
 * day, so the offer reads the same until it's taken, and the server picks
 * the same one when it is. `foundGenres`: genre keys Pip has already asked this
 * player for, never offered again (while any are left). `genres`: as
 * dailyQuestFor.
 */
export function questOfferFor(
  giver: string,
  userId: string,
  day: string,
  foundGenres: readonly string[] = [],
  options: { genres?: boolean } = {},
): QuestOffer | undefined {
  const def = dailyQuestFor(giver, day, options);
  if (!def) return undefined;
  const seed = hash(`${userId}:${giver}:${day}`);
  if (def.kind === "genre") {
    const found = new Set(foundGenres);
    const fresh = PIP_GENRES.filter((g) => !found.has(g.key));
    const pool = fresh.length > 0 ? fresh : PIP_GENRES;
    const genre = pool[seed % pool.length];
    return {
      ...def,
      title: `Never Heard of ${genre.name}`,
      description: `Listen to a ${genre.name} song. Pip's never found one.`,
      params: { genre: genre.key },
    };
  }
  if (def.kind === "oldie") {
    const before = OLDIE_YEARS[seed % OLDIE_YEARS.length];
    return {
      ...def,
      title: `Before ${before}`,
      description: `Listen to a song first released before ${before}.`,
      params: { before },
    };
  }
  return { ...def, params: {} };
}

/** The genre a genre quest's params name, if it's one Pip knows. */
export function questGenre(params: QuestParams | null | undefined) {
  return params?.genre ? getPipGenre(params.genre) : undefined;
}
