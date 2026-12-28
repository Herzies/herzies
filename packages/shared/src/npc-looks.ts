import {
  BOBOKU_SCHEME_ID,
  GOLD_SCHEME_ID,
  LIL_PRINCE_SCHEME_ID,
  MADAS_SCHEME_ID,
  MEDEA_SCHEME_ID,
  NAKATA_SCHEME_ID,
  NANDOR_SCHEME_ID,
  PEPPER_SCHEME_ID,
  PIP_SCHEME_ID,
  TOWER_GUARD_SCHEME_ID,
} from "./creature-renderer.js";
import type { Equipped } from "./items.js";

// How the Town's visitors look, shared so the desktop and the website draw
// the same characters. Seeds are fixed NPC seeds (never a real user id), so a
// visitor looks the same for everyone. The boss has no fixed look: each boss
// is seeded from its own event (`boss:<event id>`).

/** George's look: one fixed seed, painted solid gold, because George is rich
 * and wants you to know it. */
export const GEORGE_SEED = "npc:good-ol-george";
export const GEORGE_EQUIPPED: Equipped = { color: GOLD_SCHEME_ID };

/** Orphiez's look: a fixed seed like George's (VISITORS.song_hunt.seed), in
 * the teal skin, with headphones on — he's listening for it everywhere. */
export const ORPHIEZ_EQUIPPED: Equipped = {
  head: "headphones",
  color: "thanks-for-all-the-fish",
};

/** Nandor the Treatless's look: a vampire, so fangs on a pale face over a
 * blood-red cloak (NANDOR_RAMP). */
export const NANDOR_SEED = "npc:nandor-the-treatless";
export const NANDOR_EQUIPPED: Equipped = {
  face: "fangs",
  color: NANDOR_SCHEME_ID,
};

/** Boboku's look: grown up (stage 3), orange, in a tweed sixpence and ur
 * mom's favourite bowtie. */
export const BOBOKU_SEED = "npc:boboku";
export const BOBOKU_STAGE = 3;
export const BOBOKU_EQUIPPED: Equipped = {
  head: "sixpence",
  body: "bowtie",
  color: BOBOKU_SCHEME_ID,
};

/** Medea's look: stage 2, candy pink sinking to plum (MEDEA_RAMP). */
export const MEDEA_SEED = "npc:medea";
export const MEDEA_STAGE = 2;
export const MEDEA_EQUIPPED: Equipped = { color: MEDEA_SCHEME_ID };

/** The Tower Guard's look: grown up (stage 3), in navy, under a steel helm
 * with a red crest. */
export const TOWER_GUARD_SEED = "npc:tower-guard";
export const TOWER_GUARD_STAGE = 3;
export const TOWER_GUARD_EQUIPPED: Equipped = {
  head: "guard-helm",
  color: TOWER_GUARD_SCHEME_ID,
};

/** Plutus's look: grown up (stage 3), in violet, with his crown, pearls at
 * his throat and a troubadour's mantle: he's seen every instrument in Town
 * change hands. */
export const MARKET_SEED = "npc:plutus";
export const MARKET_STAGE = 3;
export const MARKET_EQUIPPED: Equipped = {
  head: "plutus-crown",
  body: "pearl-necklace",
  back: "troubadour-mantle",
  color: "purple-dane",
};

/** Nakata's look: grown up (stage 3), in quiet greys, under an old
 * fedora: an old man who talks to cats. */
export const NAKATA_SEED = "npc:nakata";
export const NAKATA_STAGE = 3;
export const NAKATA_EQUIPPED: Equipped = {
  head: "fyllings-fedora",
  color: NAKATA_SCHEME_ID,
};

/** Pip's look: a hatchling (stage 1) in mint green, with headphones on that
 * are a little too big for him — he's still learning. */
export const PIP_SEED = "npc:pip";
export const PIP_STAGE = 1;
export const PIP_EQUIPPED: Equipped = {
  head: "headphones",
  color: PIP_SCHEME_ID,
};

/** Blåmann the skipper's look: grown up (stage 3), teal (Thanks for all the
 * fish!), in a red Fisherman Beanie (one that has been near a boat) and the Sailor's
 * Starter Pack — a white walrus moustache and his pipe, smoking: an old
 * hand who's crossed the sky more times than he's crossed the street. */
export const SKIPPER_SEED = "npc:skipper";
export const SKIPPER_STAGE = 3;
export const SKIPPER_EQUIPPED: Equipped = {
  head: "fisherman-beanie",
  face: "sailors-starter-pack",
  color: "thanks-for-all-the-fish",
};

/** Madas's look: stage 2, gold from the bottom up and still grubby at the
 * crown (MADAS_RAMP), under Plutus' Crown (or one just like it: he swears
 * it's his), with a monocle for counting it all. (No Lariat: neckwear
 * needs a body to hang on, and stage 2 hasn't grown one.) */
export const MADAS_SEED = "npc:madas";
export const MADAS_STAGE = 2;
export const MADAS_EQUIPPED: Equipped = {
  head: "plutus-crown",
  face: "fyllings-monocle",
  color: MADAS_SCHEME_ID,
};

/** The Lil Prince's look: small (stage 2, the size a class is chosen
 * at), golden hair over a pale green coat (LIL_PRINCE_RAMP), and one of
 * nearly everything: a lute in one hand, a stick in the other and a cymbal
 * on his back. (He carries them drawn: see lookOf's `armed`.) */
export const LIL_PRINCE_SEED = "npc:lil-prince";
export const LIL_PRINCE_STAGE = 2;
export const LIL_PRINCE_EQUIPPED: Equipped = {
  main_hand: "lute",
  off_hand: "worn-stick",
  back: "old-cymbal",
  color: LIL_PRINCE_SCHEME_ID,
};

/** Pepper's look: grown up (stage 3), pepper red sinking to dark crimson
 * (PEPPER_RAMP), and dressed to be looked at: Fylling's Necktie, pulled
 * tight, his Cape over her shoulders, his Monocle to look a charter (and
 * whoever brought it) over with, and Shiny Loafers. No hat: every other
 * grown-up in Town wears one, or a crown, and she doesn't hold with them.
 * Her hair is put up instead, white and braided (the renderer's
 * "pepper-hair": hers alone, no item). */
export const PEPPER_SEED = "npc:pepper";
export const PEPPER_STAGE = 3;
export const PEPPER_EQUIPPED: Equipped = {
  head: "pepper-hair",
  face: "fyllings-monocle",
  body: "fyllings-necktie",
  back: "fyllings-cape",
  feet: "shiny-loafers",
  color: PEPPER_SCHEME_ID,
};
