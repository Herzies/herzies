/**
 * The weather: now and then it rains, and sometimes it storms; in winter,
 * now and then it snows. The same for everyone, worked out from the clock
 * alone — no server: each slot of the day (UTC) either rains (or snows) or
 * doesn't, by a hash of its number, eased in over its first minutes and out
 * over its last. The pure part; Weather (the component) applies the rain,
 * DayLight the snow.
 */

import { hash01 } from "./map";

/** Whether there's weather at all. Off for now: nothing rains, no rainbow,
 * and the rain's pass isn't even in the frame (see Post). Everything that
 * reacts to rain reads `ambient.uRain`, which just stays 0. */
export const WEATHER_ON = false;

/** A half hour. */
const SLOT_MS = 30 * 60_000;
/** How many slots rain, of all of them. */
const RAIN_CHANCE = 0.08;
/** The rain comes and goes over this long at either end of a slot. */
const EASE_MS = 2.5 * 60_000;
/** Rain this heavy comes with thunder. */
const STORM_FROM = 0.85;

/** What the weather's doing at a moment. */
export type Weather = {
  /** How hard it's raining, 0–1. */
  rain: number;
  /** Whether this is a storm (lightning and thunder), while it rains. */
  storm: boolean;
};

/** How hard it would rain in a slot at its height: 0 for a dry one. */
function slotRain(slot: number): number {
  const h = hash01(slot, 1);
  if (h >= RAIN_CHANCE) return 0;
  // Light showers more often than downpours.
  const k = h / RAIN_CHANCE;
  return 0.35 + k * k * 0.65;
}

/** A shower at `now`: its slot's height (`peak`), and how hard it's
 * falling (`amount`), eased in at the slot's start and out at its end:
 * from and to nothing next to a clear slot, and next to another shower,
 * from and to halfway between the two heights (where that one eases from),
 * so it just goes on, a little harder or softer. The eases are far shorter
 * than half a slot. */
function showerAt(
  now: number,
  slotMs: number,
  easeMs: number,
  peakOf: (slot: number) => number,
): { peak: number; amount: number } {
  const slot = Math.floor(now / slotMs);
  const into = now - slot * slotMs;
  const peak = peakOf(slot);
  if (peak === 0) return { peak, amount: 0 };
  const edge = (next: number) => (next > 0 ? (next + peak) / 2 : 0);
  const fromStart =
    (edge(peakOf(slot - 1)) - peak) * (1 - smooth(into / easeMs));
  const toEnd =
    (edge(peakOf(slot + 1)) - peak) * (1 - smooth((slotMs - into) / easeMs));
  return { peak, amount: peak + fromStart + toEnd };
}

/** The weather at `now` (ms since the epoch). */
export function weatherAt(now: number): Weather {
  const { peak, amount } = showerAt(now, SLOT_MS, EASE_MS, slotRain);
  return { rain: amount, storm: peak >= STORM_FROM };
}

/** Snow comes in showers of 20 minutes or longer (slots that snow running
 * on into each other), most of the time not: it falls about a third of
 * the time. Unlike the rain it's on: it's the snow's only schedule. */
const SNOW_SLOT_MS = 20 * 60_000;
const SNOW_CHANCE = 0.3;
const SNOW_EASE_MS = 3 * 60_000;

/** How hard it would snow in a slot at its height: 0 for a clear one. */
function slotSnow(slot: number): number {
  const h = hash01(slot, 2);
  if (h >= SNOW_CHANCE) return 0;
  // Flurries more often than heavy snow.
  const k = h / SNOW_CHANCE;
  return 0.4 + k * k * 0.6;
}

/** How hard a snow shower is falling at `now` (ms since the epoch), 0–1:
 * what the season's snowfall (Seasons.ts) is scaled by. */
export function snowShowerAt(now: number): number {
  return showerAt(now, SNOW_SLOT_MS, SNOW_EASE_MS, slotSnow).amount;
}

/** When the rain last stopped before `now`, in ms since the epoch, or
 * null if it's raining or hasn't rained in a day: the rainbow's cue. */
export function rainEndedAt(now: number): number | null {
  const slot = Math.floor(now / SLOT_MS);
  if (slotRain(slot) > 0) return null;
  for (let back = 1; back <= 48; back++) {
    if (slotRain(slot - back) > 0) return (slot - back + 1) * SLOT_MS;
  }
  return null;
}

function smooth(k: number): number {
  const t = Math.min(1, Math.max(0, k));
  return t * t * (3 - 2 * t);
}

/** Overrides, for looking at the weather (the sandbox, the map editor):
 * null to follow the clock. */
export const weatherOverride: { rain: number | null; storm: boolean } = {
  rain: null,
  storm: false,
};

/** No weather: what weatherNow says while it's off (one, not one a frame). */
const CLEAR: Weather = Object.freeze({ rain: 0, storm: false });

/** The weather now, as shown. */
export function weatherNow(now = Date.now()): Weather {
  if (!WEATHER_ON) return CLEAR;
  if (weatherOverride.rain !== null) {
    return { rain: weatherOverride.rain, storm: weatherOverride.storm };
  }
  return weatherAt(now);
}

/** How strong the rainbow is now, 0–1: for a couple of minutes after a
 * shower, by day (the caller checks the sun). */
export function rainbowNow(now = Date.now()): number {
  if (!WEATHER_ON) return 0;
  if (weatherOverride.rain !== null) return 0;
  const ended = rainEndedAt(now);
  if (ended === null) return 0;
  const since = now - ended;
  // Up while the last drops fall, full for a while, then gone.
  const up = smooth(since / 30_000);
  const down = 1 - smooth((since - 150_000) / 60_000);
  return Math.max(0, Math.min(up, down));
}

/** The lightning: a flash every so often in a storm, each a quick bright
 * stroke that dies away. Stepped every frame by Weather; read by what
 * lights up with it. */
export const lightning = {
  /** How bright the flash is right now, 0–1. */
  flash: 0,
  /** Seconds until the next stroke. */
  next: 5,
};

/** One frame of the lightning. */
export function stepLightning(storm: boolean, rain: number, dt: number) {
  const l = lightning;
  // A stroke is a few quick flickers dying out over a third of a second.
  l.flash = Math.max(0, l.flash - dt * 4);
  if (!storm || rain < 0.5) return;
  l.next -= dt;
  if (l.next <= 0) {
    l.flash = 1;
    l.next = 6 + Math.random() * 18;
  }
}
