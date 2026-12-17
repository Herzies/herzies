import {
  BOBOKU_EQUIPPED,
  BOBOKU_KEY,
  BOBOKU_SEED,
  BOBOKU_STAGE,
  BOSS_BODY_TYPE,
  GEORGE_EQUIPPED,
  GEORGE_SEED,
  generateCreatureParams,
  LIL_PRINCE_EQUIPPED,
  LIL_PRINCE_KEY,
  LIL_PRINCE_SEED,
  LIL_PRINCE_STAGE,
  MADAS_EQUIPPED,
  MADAS_KEY,
  MADAS_SEED,
  MADAS_STAGE,
  MARKET_EQUIPPED,
  MARKET_KEY,
  MARKET_SEED,
  MARKET_STAGE,
  MEDEA_EQUIPPED,
  MEDEA_KEY,
  MEDEA_SEED,
  MEDEA_STAGE,
  NAKATA_EQUIPPED,
  NAKATA_KEY,
  NAKATA_SEED,
  NAKATA_STAGE,
  NANDOR_EQUIPPED,
  NANDOR_SEED,
  ORPHIEZ_EQUIPPED,
  PIP_EQUIPPED,
  PIP_KEY,
  PIP_SEED,
  PIP_STAGE,
  SKIPPER_EQUIPPED,
  SKIPPER_KEY,
  SKIPPER_SEED,
  SKIPPER_STAGE,
  TOUCH_GRASS_EQUIPPED,
  TOUCH_GRASS_KEY,
  TOUCH_GRASS_SEED,
  TOUCH_GRASS_STAGE,
  TOWER_GUARD_EQUIPPED,
  TOWER_GUARD_KEY,
  TOWER_GUARD_SEED,
  TOWER_GUARD_STAGE,
  touchGrassName,
  VISITORS,
} from "@herzies/shared";
import type { HerzieLook } from "@herzies/shared/gl";

export type EventCard = {
  type: string;
  title: string;
  description: string | null;
  status: "live" | "scheduled" | "idle";
  /** Ends-at when live, starts-at when scheduled. */
  at: string | null;
  detail?: string;
  /** What opening the card selects (an event id, or "song_hunt" for the hunt
   * view); null when there is nothing to open yet. */
  openKey: string | null;
  /** For a stable React key. */
  eventId?: string;
  /** Wears a "!" for a reason of its own (the Tower Guard owes you), in
   * place of the usual "you haven't talked to them yet". */
  notice?: boolean;
  /** What the E prompt beside them says, in place of "Talk to <title>"
   * (Grass: "Touch grass"). */
  prompt?: string;
};

export function formatIn(at: string): string {
  const ms = new Date(at).getTime() - Date.now();
  if (ms <= 0) return "now";
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

/** A herzie's look, as the 3D model takes it. */
export type Look = HerzieLook;

/** A visitor's look, and whether they carry their class gear in their
 * hands rather than slung on their back (the Lil Prince). */
export type VisitorLook = Look & { armed?: boolean };

/** The visitor's own look, the same one their screen shows. */
export function lookOf(card: EventCard): VisitorLook {
  switch (card.type) {
    case LIL_PRINCE_KEY:
      return {
        seed: LIL_PRINCE_SEED,
        stage: LIL_PRINCE_STAGE,
        equipped: LIL_PRINCE_EQUIPPED,
        armed: true,
      };
    case "song_hunt":
      return {
        seed: VISITORS.song_hunt.seed ?? "npc:orphiez",
        stage: 2,
        equipped: ORPHIEZ_EQUIPPED,
      };
    case "merchant":
      return { seed: GEORGE_SEED, stage: 2, equipped: GEORGE_EQUIPPED };
    case "treat_trader":
      return { seed: NANDOR_SEED, stage: 2, equipped: NANDOR_EQUIPPED };
    case BOBOKU_KEY:
      return {
        seed: BOBOKU_SEED,
        stage: BOBOKU_STAGE,
        equipped: BOBOKU_EQUIPPED,
      };
    case MEDEA_KEY:
      return {
        seed: MEDEA_SEED,
        stage: MEDEA_STAGE,
        equipped: MEDEA_EQUIPPED,
      };
    case MARKET_KEY:
      return {
        seed: MARKET_SEED,
        stage: MARKET_STAGE,
        equipped: MARKET_EQUIPPED,
      };
    case PIP_KEY:
      return { seed: PIP_SEED, stage: PIP_STAGE, equipped: PIP_EQUIPPED };
    case NAKATA_KEY:
      return {
        seed: NAKATA_SEED,
        stage: NAKATA_STAGE,
        equipped: NAKATA_EQUIPPED,
      };
    case MADAS_KEY:
      return {
        seed: MADAS_SEED,
        stage: MADAS_STAGE,
        equipped: MADAS_EQUIPPED,
      };
    case SKIPPER_KEY:
      return {
        seed: SKIPPER_SEED,
        stage: SKIPPER_STAGE,
        equipped: SKIPPER_EQUIPPED,
      };
    case TOWER_GUARD_KEY:
      return {
        seed: TOWER_GUARD_SEED,
        stage: TOWER_GUARD_STAGE,
        equipped: TOWER_GUARD_EQUIPPED,
      };
    // Green as Grass, white as Snow: whichever it's called.
    case TOUCH_GRASS_KEY:
      return {
        seed: TOUCH_GRASS_SEED,
        stage: TOUCH_GRASS_STAGE,
        equipped:
          TOUCH_GRASS_EQUIPPED[
            card.title === touchGrassName("snow") ? "snow" : "grass"
          ],
      };
    case "boss_fight": {
      const seed = `boss:${card.eventId ?? ""}`;
      return {
        seed,
        stage: 3,
        params: { ...generateCreatureParams(seed), bodyType: BOSS_BODY_TYPE },
      };
    }
    default:
      return { seed: `npc:${card.type}`, stage: 2 };
  }
}

/** The boss is in town but no longer standing. */
export const isDown = (card: EventCard) =>
  card.type === "boss_fight" && card.detail === "Defeated!";
