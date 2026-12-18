/**
 * How many herzies one account may hold, and what opens each slot.
 *
 * The server decides (00185: unlocked_slots, create_herzie), and remembers
 * an opened slot for good. This is the same rule for the client to explain
 * a locked slot with; an integration test keeps the two equal.
 */

/** The most herzies an account can hold. */
export const MAX_HERZIES = 3;

/** The second slot opens when any one herzie reaches this level. */
export const SECOND_SLOT_LEVEL = 10;

/** The third slot opens when the herzies' levels add up to this. One herzie
 * that far along opens it alone. */
export const THIRD_SLOT_LEVELS = 20;

/** New herzies an account may hatch in any seven days, its first included. */
export const HERZIES_PER_WEEK = 3;

/** Days a deleted herzie can be restored, before it's gone for good (00187:
 * herzie_restore_window). */
export const RESTORE_DAYS = 7;

/** Slots the given herzies' levels open, before any already opened. */
export function unlockedSlots(levels: readonly number[]): number {
  let slots = 1;
  if (levels.some((level) => level >= SECOND_SLOT_LEVEL)) slots++;
  if (levels.reduce((sum, level) => sum + level, 0) >= THIRD_SLOT_LEVELS) {
    slots++;
  }
  return slots;
}

/** A herzie as the Select herzie screen lists it. */
export interface HerzieSummary {
  /** `Herzie.id`: what a switch names. */
  id: string;
  name: string;
  level: number;
  stage: number;
  class: string | null;
  friendCode: string;
  appearance: Record<string, unknown>;
  equipped: Record<string, unknown>;
  /** The one the account is playing. */
  active: boolean;
}

/** A deleted herzie that can still be restored. */
export interface DeletedHerzie extends HerzieSummary {
  /** When it's gone for good (ISO): seven days after it was deleted. */
  purgeAt: string;
}

/** An account's herzies, oldest first, how many slots it has opened, and
 * the deleted ones it can still get back, first deleted first. Those take
 * no slot until they're restored. */
export interface HerzieList {
  slots: number;
  herzies: HerzieSummary[];
  deleted: DeletedHerzie[];
}
