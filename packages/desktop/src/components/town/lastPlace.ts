import {
  nextDeparture,
  type ShipIndex,
  type ShipState,
  SKY_SHIPS,
  type SkyDock,
  shipState,
  WILDS_LEG_MS,
  type WildsService,
} from "@herzies/shared";
import { getTutorial } from "../../lib/tutorial";
import { ashoreAt } from "./airship/boarding";
import { BOARDED_AT, DECK_OBSTACLES, onDeck } from "./airship/deck";
import { nearDock, updateFleet } from "./airship/fleet";
import { setAboardNear } from "./airship/frames";
import { onPlank, plankOf } from "./airship/gangplank";
import {
  resumeWildsService,
  wildsService,
  wildsServiceKnown,
} from "./airship/service";
import { skyNow } from "./airship/skyClock";
import { seasonNow } from "./ambient";
import {
  buildingsOf,
  type MapId,
  type TownMap,
  turned,
  walkableAt,
  waterRuns,
} from "./map";
import { HOME_MAP, TOWN_MAPS_LOCAL } from "./maps";
import {
  arrivalOn,
  PORTAL_HALF_WIDTH,
  type Portal,
  portalSide,
  portalsOf,
} from "./portal";
import { goToMap, onMapChange, townLive, townSave } from "./runtime";

/**
 * Where each herzie was left: the app reloaded, updated, crashed or
 * switched to another of your herzies, it's found again where it stood,
 * seen as it was. Kept in localStorage, a place per herzie, on this
 * machine.
 *
 * Out in the open that's the very spot. Out of the boss's cave and the
 * Tower it's outside their door in Town; off the Wilds or the sky ship,
 * once there's no going on from there, the Sky Dock's pier in Town. If the
 * spot itself is no good any more (an update built a house on it), it's
 * the nearest one that is, or Town's spawn.
 *
 * Off until the app says whose place it is (setPlaceOwner): the sandbox,
 * the map editor and the website put their herzies where they like.
 */

const STORAGE_KEY = "herzies.town.place";
/** Bumped when what's saved changes shape: an older one is left be, and
 * that herzie starts at the spawn, once. */
const VERSION = 1;
/** How often it's looked at whether there's anything new to save (ms). */
const BEAT_MS = 1_000;
/** Back aboard a sky ship only this soon after being seen on it (ms): a
 * reload or an update, not the next day. */
const ABOARD_FOR_MS = 5 * 60_000;

/** How much room a herzie's middle needs round it to stand where it was
 * left: a little less than its body, so a spot right up against a wall is
 * still that spot... */
export const STAND_ROOM = 0.5;
/** ...and to be put somewhere new: a little more than its body. */
export const FRESH_ROOM = 0.65;
/** How far from where it was left it's put, at the most, before it's sent
 * to the spawn instead. */
const NUDGE_REACH = 6;
/** How finely that's searched: rings this far apart, and spots on each. */
const NUDGE_STEP = 0.5;
/** This close to a portal's disc is in its doorway. */
const DOORWAY = 1;

/** What's saved. */
export type SavedPlace = {
  v: typeof VERSION;
  map: MapId;
  x: number;
  z: number;
  heading: number;
  azimuth: number;
  polar: number;
  /** When, ms since the epoch. */
  at: number;
  /** On the Wilds or a sky ship: the ship's service, as it was known
   * then. A launch has to place the herzie before the events are in. */
  service?: WildsService | null;
  /** On a sky ship: which... */
  ship?: ShipIndex;
  /** ...and when the crossing it was aboard for lands (null: the ship was
   * laid up). */
  lands?: number | null;
};

/** Where a herzie starts. */
export type Start = {
  map: MapId;
  x: number;
  z: number;
  heading: number;
  azimuth: number;
  /** Null: as the camera is. */
  polar: number | null;
  ship?: ShipIndex;
  /** Which island its ship is nearest. */
  near?: SkyDock;
};

type Spot = { x: number; z: number; heading: number };

const startAt = (map: TownMap, at: Spot, polar: number | null): Start => ({
  map: map.id,
  x: at.x,
  z: at.z,
  heading: at.heading,
  // Behind the herzie, looking the way it faces.
  azimuth: at.heading - Math.PI,
  polar,
});

const spawnOf = (map: TownMap): Spot => ({
  x: map.spawn.at[0],
  z: map.spawn.at[1],
  heading: map.spawn.heading,
});

/** When the crossing that being aboard now is for lands: the one under
 * way, or the next to leave (null: the ship's laid up). */
function landing(st: ShipState): number | null {
  if (st.kind === "flying") return st.arrivesAt;
  return st.until === null ? null : st.until + WILDS_LEG_MS;
}

/** Whether someone aboard for the crossing landing at `lands` would still
 * be: it hasn't left, it's under way, or it's in and still tied up. */
function stillAboard(st: ShipState, lands: number): boolean {
  return landing(st) === lands || (st.kind === "docked" && st.since === lands);
}

// --- Somewhere to stand ------------------------------------------------------

/** The portal whose doorway a spot is in, if any (a door is gone through
 * with E, so there's no harm in standing at one). */
function doorwayAt(map: TownMap, x: number, z: number): Portal | null {
  return (
    portalsOf(map).find((p) => {
      if (p.door) return false;
      const { ahead, across } = portalSide(p, x, z);
      return (
        Math.abs(ahead) < DOORWAY && Math.abs(across) < PORTAL_HALF_WIDTH + 0.5
      );
    }) ?? null
  );
}

/** Whether a spot is nearer than `room` to a box. */
const inBox = (
  x: number,
  z: number,
  b: { x0: number; x1: number; z0: number; z1: number },
  room: number,
) =>
  Math.hypot(
    x - Math.min(b.x1, Math.max(b.x0, x)),
    z - Math.min(b.z1, Math.max(b.z0, z)),
  ) < room;

/**
 * Whether there's ground to stand on at a spot, with `room` round it, as
 * far as the map can say before there's a world: on the island, out of
 * open water (unless it's frozen over) and not in a house.
 * What's on it besides (a tree, a bench, a visitor) is the physics' to say:
 * see Footing.
 */
export function openAt(
  map: TownMap,
  x: number,
  z: number,
  room: number,
): boolean {
  if (map.ship)
    return (
      onDeck(x, z) &&
      DECK_OBSTACLES.every((o) => Math.hypot(x - o.x, z - o.z) >= o.r + room)
    );
  if (!walkableAt(map, x, z)) return false;
  if (
    seasonNow.look.ice <= 0.5 &&
    waterRuns(map).some((w) => inBox(x, z, w, room))
  )
    return false;
  for (const b of buildingsOf(map)) {
    // Round, and narrower than its cells: the physics knows.
    if (b.kind === "tower") continue;
    const [bx, bz] = turned({ turn: -b.turn, pivot: b.pivot }, x, z);
    for (const r of b.rects) {
      const box = { x0: r.x0, x1: r.x0 + r.w, z0: r.z0, z1: r.z0 + r.h };
      if (inBox(bx, bz, box, room)) return false;
    }
  }
  return !doorwayAt(map, x, z);
}

/** The free spot nearest (x, z), within a few steps; null if there's none. */
export function nearestFree(
  x: number,
  z: number,
  free: (x: number, z: number) => boolean,
): { x: number; z: number } | null {
  for (let r = NUDGE_STEP; r <= NUDGE_REACH; r += NUDGE_STEP) {
    const n = Math.ceil((2 * Math.PI * r) / NUDGE_STEP);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI;
      const nx = x + Math.sin(a) * r;
      const nz = z + Math.cos(a) * r;
      if (free(nx, nz)) return { x: nx, z: nz };
    }
  }
  return null;
}

/** Where to go from a spot that's no good: the nearest that is, else the
 * map's start (on a ship's deck, just in from its gangway). */
export function freeFrom(
  map: TownMap,
  at: Spot,
  free: (x: number, z: number) => boolean,
): Spot {
  const near = nearestFree(at.x, at.z, free);
  if (near) return { ...near, heading: at.heading };
  return map.ship ? { ...BOARDED_AT } : spawnOf(map);
}

// --- Where it starts ---------------------------------------------------------

/** Where the herzie left at `saved` starts, with the sky ship on `service`
 * at `now` (ms since the epoch). */
export function startFrom(
  saved: SavedPlace | null,
  service: WildsService | null,
  now: number,
): Start {
  const map = saved && TOWN_MAPS_LOCAL.get(saved.map);
  if (!saved || !map) return startAt(HOME_MAP, spawnOf(HOME_MAP), null);
  // Out of a room, at its door.
  if (map.room || map.combat)
    return startAt(HOME_MAP, arrivalOn(HOME_MAP, map.id), saved.polar);
  const pier = () => startAt(HOME_MAP, ashoreAt("home"), saved.polar);
  // With no ship home still to leave the Wilds, there's no way off them.
  if (map.id === "wilds" && nextDeparture(service, "wilds", now) === null)
    return pier();
  const aboard: Pick<Start, "ship" | "near"> = {};
  if (map.ship) {
    const age = now - saved.at;
    const ship = saved.ship ?? 0;
    const st = shipState(service, ship, now);
    if (
      age > ABOARD_FOR_MS ||
      typeof saved.lands !== "number" ||
      !stillAboard(st, saved.lands)
    )
      return pier();
    aboard.ship = ship;
    aboard.near = nearDock(st, now);
  }
  // Up a gangplank: its ship may have gone. Down on the pier.
  const plank = plankOf(map);
  if (
    plank &&
    (map.id === "home" || map.id === "wilds") &&
    !walkableAt(map, saved.x, saved.z) &&
    onPlank(plank, saved.x, saved.z, plank.aboard + 0.5, 1)
  )
    return startAt(map, ashoreAt(map.id), saved.polar);
  // In the mouth of a portal: a step out in front of it.
  const door = doorwayAt(map, saved.x, saved.z);
  if (door) return startAt(map, arrivalOn(map, door.to), saved.polar);
  if (openAt(map, saved.x, saved.z, STAND_ROOM))
    return {
      map: map.id,
      x: saved.x,
      z: saved.z,
      heading: saved.heading,
      azimuth: saved.azimuth,
      polar: saved.polar,
      ...aboard,
    };
  const at = freeFrom(map, saved, (x, z) => openAt(map, x, z, FRESH_ROOM));
  return { ...startAt(map, at, saved.polar), ...aboard };
}

// --- What's saved ------------------------------------------------------------

/** Whose place this is: the herzie's id. Null: nobody's, and nothing's
 * saved. */
let owner: string | null = null;
/** What was last saved for them, but for when: nothing's written again
 * till that changes. */
let written: string | null = null;
let beating = false;

const keyOf = (id: string) => `${STORAGE_KEY}:${id}`;
/** To the millimetre: a herzie standing still is standing still. */
const mm = (n: number) => Math.round(n * 1_000) / 1_000;

const isService = (s: unknown): s is WildsService => {
  const v = s as WildsService | null;
  return (
    !!v &&
    Number.isFinite(v.startsAt) &&
    Number.isFinite(v.endsAt) &&
    Number.isFinite(v.departEveryMs) &&
    v.departEveryMs > 0
  );
};

/** The place saved for herzie `id`; null if there's none, or none that can
 * be made sense of. */
export function loadPlace(id: string): SavedPlace | null {
  try {
    const p: SavedPlace | null = JSON.parse(
      localStorage.getItem(keyOf(id)) ?? "null",
    );
    if (p?.v !== VERSION || typeof p.map !== "string") return null;
    const numbers = [p.x, p.z, p.heading, p.azimuth, p.polar, p.at];
    if (!numbers.every(Number.isFinite)) return null;
    const ship = p.ship ?? 0;
    if (!Number.isInteger(ship) || ship < 0 || ship >= SKY_SHIPS) return null;
    return { ...p, ship, service: isService(p.service) ? p.service : null };
  } catch {
    return null;
  }
}

/** Where the herzie is now, but for when. */
function placeNow(): Omit<SavedPlace, "at"> {
  // On a bench, it gets back up from it.
  const { x, z } = townLive.seat?.stand ?? townSave;
  const place = {
    v: VERSION,
    map: townSave.map,
    x: mm(x),
    z: mm(z),
    heading: mm(townSave.heading),
    azimuth: mm(townSave.azimuth),
    polar: mm(townSave.polar),
  } as const;
  if (place.map !== "wilds" && place.map !== "airship") return place;
  const service = wildsService();
  if (place.map === "wilds") return { ...place, service };
  const { ship } = townSave;
  const lands = landing(shipState(service, ship, skyNow()));
  return { ...place, service, ship, lands };
}

/** Save where the herzie is now, if it's anywhere new. By itself it's saved
 * about once a second as it goes, on arriving on another island and as the
 * page goes away; this is for whatever else is about to end the app. */
export function savePlace(): void {
  // In the tutorial it starts at the spawn each time: in sight of the
  // Crystal it's being sent to.
  if (owner === null || getTutorial().locked) return;
  const place = placeNow();
  const key = JSON.stringify(place);
  if (key === written) return;
  written = key;
  try {
    localStorage.setItem(
      keyOf(owner),
      JSON.stringify({ ...place, at: Date.now() }),
    );
  } catch {
    // Private mode, or full: it starts where it was last saved, or at the
    // spawn.
  }
}

/** Keeps the place saved, from the first herzie on. */
function beat(): void {
  if (beating) return;
  beating = true;
  setInterval(savePlace, BEAT_MS);
  // Not there and then: stepping aboard a ship is in the middle of a step
  // of the physics.
  onMapChange(() => setTimeout(savePlace, 0));
  window.addEventListener("pagehide", savePlace);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) savePlace();
  });
}

/** What's still to see to of putting the herzie back. */
export const putBack = {
  /** The spot it was put on, till the physics has seen there's room for it
   * (Footing) or it's walked off it. */
  at: null as { map: MapId; x: number; z: number } | null,
  /** It's seen as it was, the first time it's out of Home, rather than from
   * behind (CameraRig): the app opens on Home, whatever was left. */
  view: false,
};

/** From main.tsx: the herzie being played (its id). The last one's place is
 * saved, and this one's where it was left; one that's never been anywhere
 * is at Town's spawn. Before the world's up that's simply where it starts;
 * in a world already up it arrives there. */
export function setPlaceOwner(id: string): void {
  if (owner === id) return;
  savePlace();
  owner = id;
  written = null;
  beat();
  const saved = loadPlace(id);
  if (!saved && atSpawn()) return;
  if (!wildsServiceKnown() && saved?.service) resumeWildsService(saved.service);
  const start = startFrom(saved, wildsService(), skyNow());
  if (start.ship !== undefined && start.near) {
    townSave.ship = start.ship;
    setAboardNear(start.near);
    // Where the ship is, before the first frame asks.
    updateFleet();
  }
  goToMap(start.map, start);
  townSave.azimuth = start.azimuth;
  if (start.polar !== null) townSave.polar = start.polar;
  putBack.at = { map: start.map, x: start.x, z: start.z };
  // Not on a ship, which has turned since.
  putBack.view = start.azimuth === saved?.azimuth && start.ship === undefined;
}

/** Standing at Town's spawn already: where the app starts, and where a
 * herzie's just hatched. */
function atSpawn(): boolean {
  const { x, z } = spawnOf(HOME_MAP);
  return (
    townSave.map === HOME_MAP.id &&
    Math.hypot(townSave.x - x, townSave.z - z) < 0.5
  );
}
