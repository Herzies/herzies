import type { TownBand } from "@herzies/shared/town-net";
import { useSyncExternalStore } from "react";

/**
 * The player's own band as the Town's room holds it: what everyone else
 * there sees over the player's name, and what the room tells band-mates
 * by. Written by the connection from what the room says of the player's
 * own herzie (never from the app's state, which can be a ticket ahead of
 * the room); read by the name plates and the player menu.
 */

let mine: TownBand | null = null;
const listeners = new Set<() => void>();

/** The room said which band the player's herzie is in (null: none, or
 * no room). */
export function setMyTownBand(band: TownBand | null | undefined) {
  const next = band ?? null;
  if (next?.id === mine?.id && next?.tag === mine?.tag) return;
  mine = next;
  for (const l of listeners) l();
}

/** The player's band in this room; null: none. */
export function myTownBand(): TownBand | null {
  return mine;
}

/** Whether a herzie in `band` is the player's band-mate: both in a band,
 * and the same one. */
export function isBandMate(band: TownBand | null | undefined): boolean {
  return !!band && !!mine && band.id === mine.id;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** The player's band in this room, re-rendering when it changes. */
export function useMyTownBand(): TownBand | null {
  return useSyncExternalStore(subscribe, myTownBand);
}

/** A band's tag over a name or in a heading: small capitals, the theme's
 * green for the player's own band and a band-mate's, a quiet white for
 * everyone else's, so the name stays the loudest thing. */
export function bandTagClass(mate: boolean): string {
  return `text-[9px] font-medium leading-tight tracking-[0.08em] ${
    mate ? "text-green" : "text-white/80"
  }`;
}
