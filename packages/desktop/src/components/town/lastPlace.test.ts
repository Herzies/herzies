import { shipState, type WildsService } from "@herzies/shared";
import { inTownBounds } from "@herzies/shared/town-net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tutorial = vi.hoisted(() => ({ locked: false }));
vi.mock("../../lib/tutorial", () => ({ getTutorial: () => tutorial }));

import { ashoreAt } from "./airship/boarding";
import { onDeck } from "./airship/deck";
import { plankOf } from "./airship/gangplank";
import { buildingsOf, type TownMap, turned, waterRuns } from "./map";
import { HOME_MAP, mapById } from "./maps";
import { arrivalOn, portalsOf } from "./portal";

/** A day the Wilds' ship runs all through, every two minutes. */
const NOON = Date.UTC(2026, 6, 1, 12);
const MIN = 60_000;
const SERVICE: WildsService = {
  startsAt: NOON - 60 * MIN,
  endsAt: NOON + 60 * MIN,
  departEveryMs: 2 * MIN,
};
const key = (id: string) => `herzies.town.place:${id}`;

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: vi.fn((k: string, v: string) => void store.set(k, v)),
};
let page = Object.assign(new EventTarget(), { hidden: false });

/** The app, closed, and `ms` going by. */
function close(ms = 0): void {
  // Clearing the timers puts the clock back.
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now + ms);
}

/** The app, started: every module loaded afresh, as at launch (so imported
 * here, not up top), and nothing of the last one still running. */
async function launch() {
  vi.resetModules();
  close();
  page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", page);
  const place = await import("./lastPlace");
  const runtime = await import("./runtime");
  const service = await import("./airship/service");
  const { aboardNear } = await import("./airship/frames");
  const { seasonNow } = await import("./ambient");
  return { ...place, ...runtime, ...service, aboardNear, seasonNow };
}
type App = Awaited<ReturnType<typeof launch>>;

/** Walked to (x, z), and a beat gone by. */
function walk(app: App, x: number, z: number, heading = 1): void {
  Object.assign(app.townSave, { x, z, heading, azimuth: 2, polar: 1.1 });
  vi.advanceTimersByTime(1_000);
}

/** Left at (x, z) on `map`; the app closed, and started again `after` ms
 * later. */
async function leftAt(
  map: string,
  at: { x: number; z: number; heading?: number },
  after = 5_000,
) {
  const app = await launch();
  app.setWildsService(SERVICE);
  app.setPlaceOwner("a");
  app.goToMap(map, { heading: 1, ...at });
  vi.advanceTimersByTime(1_000);
  close(after);
  const next = await launch();
  next.setPlaceOwner("a");
  return next.townSave;
}

const spawn = { x: HOME_MAP.spawn.at[0], z: HOME_MAP.spawn.at[1] };
/** Plain ground, by Town's spawn. */
const OPEN = { x: spawn.x - 2, z: spawn.z + 1 };

beforeEach(() => {
  vi.useFakeTimers({ now: NOON });
  store.clear();
  storage.setItem.mockClear();
  tutorial.locked = false;
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a herzie left in Town", () => {
  it("is right where it was, seen as it was, days later", async () => {
    const app = await launch();
    app.setPlaceOwner("a");
    walk(app, OPEN.x, OPEN.z, 0.7);
    vi.setSystemTime(NOON + 9 * 24 * 60 * MIN);
    const next = await launch();
    next.setPlaceOwner("a");
    expect(next.townSave).toMatchObject({
      map: "home",
      ...OPEN,
      heading: 0.7,
      azimuth: 2,
      polar: 1.1,
    });
  });

  it("gets up from the bench it was left on", async () => {
    const app = await launch();
    app.setPlaceOwner("a");
    app.townLive.seat = {
      ...spawn,
      y: 0,
      heading: 0,
      stand: { x: OPEN.x, z: OPEN.z },
    };
    walk(app, spawn.x, spawn.z);
    const next = await launch();
    next.setPlaceOwner("a");
    expect(next.townSave).toMatchObject(OPEN);
  });

  it("is outside the house an update built on it", async () => {
    const b = buildingsOf(HOME_MAP).find((h) => h.kind === "home");
    if (!b) throw new Error("no house in Town");
    const r = b.rects[0];
    // Just inside its south wall.
    const [x, z] = turned(b, r.x0 + r.w / 2, r.z0 + r.h - 0.3);
    const at = await leftAt("home", { x, z });
    const app = await launch();
    expect(app.openAt(HOME_MAP, at.x, at.z, app.STAND_ROOM)).toBe(true);
    const moved = Math.hypot(at.x - x, at.z - z);
    expect(moved).toBeGreaterThan(0.5);
    expect(moved).toBeLessThan(6.5);
  });

  it("is out of the water, but for on the ice while it lasts", async () => {
    const app = await launch();
    const { x0, x1, z0, z1 } = waterRuns(HOME_MAP).sort(
      (a, b) => b.x1 - b.x0 - (a.x1 - a.x0),
    )[0];
    const wet = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 };
    const { look } = app.seasonNow;
    app.seasonNow.look = { ...look, ice: 1 };
    expect(app.openAt(HOME_MAP, wet.x, wet.z, app.STAND_ROOM)).toBe(true);
    app.seasonNow.look = { ...look, ice: 0 };
    expect(app.openAt(HOME_MAP, wet.x, wet.z, app.STAND_ROOM)).toBe(false);
    // Summer: ashore, near by (or at the spawn).
    const at = await leftAt("home", wet);
    expect(app.openAt(HOME_MAP, at.x, at.z, app.STAND_ROOM)).toBe(true);
  });

  it("starts at the spawn from somewhere there's nothing near", async () => {
    expect(await leftAt("home", { x: 300, z: 300 })).toMatchObject(spawn);
    expect(await leftAt("atlantis", OPEN)).toMatchObject({ map: "home" });
  });

  it("isn't in a portal's doorway, to be taken straight in", async () => {
    const mouth = portalsOf(HOME_MAP).find((p) => p.to === "bossroom");
    if (!mouth) throw new Error("no cave in Town");
    const out = arrivalOn(HOME_MAP, "bossroom");
    expect(
      await leftAt("home", { x: mouth.x + 0.1, z: mouth.z }),
    ).toMatchObject({ map: "home", ...out });
  });

  it("is down on the pier if it was up the gangplank", async () => {
    const p = plankOf(HOME_MAP);
    if (!p) throw new Error("no dock in Town");
    const up = { x: p.foot.x + p.dx * 3, z: p.foot.z + p.dz * 3 };
    expect(await leftAt("home", up)).toMatchObject(ashoreAt("home"));
  });
});

describe("a herzie left in a room", () => {
  it.each([
    "bossroom",
    "tower",
  ])("is outside the %s, facing out", async (id) => {
    const room: TownMap = mapById(id);
    const [x, z] = room.spawn.at;
    const at = await leftAt(id, { x, z });
    expect(at).toMatchObject({ map: "home", ...arrivalOn(HOME_MAP, id) });
    expect(at.azimuth).toBeCloseTo(at.heading - Math.PI);
  });
});

describe("a herzie left on the Wilds", () => {
  const [x, z] = mapById("wilds").spawn.at;

  it("is still there while a ship's yet to come for it", async () => {
    expect(await leftAt("wilds", { x, z })).toMatchObject({
      map: "wilds",
      x,
      z,
    });
  });

  it("is on Town's pier once the last ship has gone", async () => {
    const at = await leftAt("wilds", { x, z }, 90 * MIN);
    expect(at).toMatchObject({ map: "home", ...ashoreAt("home") });
    expect(inTownBounds("home", at.x, at.z)).toBe(true);
  });

  it("goes by the service that's on, once that's known", async () => {
    const app = await launch();
    app.setWildsService(SERVICE);
    app.setPlaceOwner("a");
    app.goToMap("wilds", { x, z, heading: 1 });
    vi.advanceTimersByTime(1_000);
    const next = await launch();
    next.setWildsService(null);
    next.setPlaceOwner("a");
    expect(next.townSave.map).toBe("home");
  });

  it("has the ship called off if it was while the app was shut", async () => {
    await leftAt("wilds", { x, z });
    const next = await launch();
    next.setPlaceOwner("a");
    expect(next.wildsService()).toEqual(SERVICE);
    expect(next.wildsServiceKnown()).toBe(false);
    next.setWildsService(null);
    expect(next.wildsService()).toBeNull();
  });
});

describe("a herzie left on the sky ship", () => {
  const spot = { x: 2, z: 3 };
  /** Just after the ship's left home. */
  const sailing = () => {
    for (let t = NOON; ; t += 500) {
      const st = shipState(SERVICE, 0, t);
      if (st.kind === "flying" && st.from === "home") return { t, st };
    }
  };

  it("is aboard still, in the sky, after a quick restart", async () => {
    vi.setSystemTime(sailing().t);
    expect(await leftAt("airship", spot, 5_000)).toMatchObject({
      map: "airship",
      ship: 0,
      ...spot,
    });
  });

  it("is aboard at the far dock, with that island drawn round it", async () => {
    const { t, st } = sailing();
    vi.setSystemTime(t);
    await leftAt("airship", spot, st.arrivesAt - t + 1_000);
    const next = await launch();
    next.setPlaceOwner("a");
    expect(next.townSave.map).toBe("airship");
    expect(next.aboardNear()).toBe("wilds");
  });

  it("is on Town's pier once the ship's gone on without it", async () => {
    vi.setSystemTime(sailing().t);
    expect(await leftAt("airship", spot, 2 * MIN)).toMatchObject({
      map: "home",
      ...ashoreAt("home"),
    });
  });

  it("is on the pier the next day", async () => {
    vi.setSystemTime(sailing().t);
    expect(await leftAt("airship", spot, 24 * 60 * MIN)).toMatchObject({
      map: "home",
    });
  });

  it("is on deck, not over the rail", async () => {
    vi.setSystemTime(sailing().t);
    const at = await leftAt("airship", { x: 9, z: 3 }, 1_000);
    expect(at.map).toBe("airship");
    expect(onDeck(at.x, at.z)).toBe(true);
  });
});

describe("switching herzies", () => {
  it("leaves one where it is and finds the other where it was", async () => {
    const app = await launch();
    app.setPlaceOwner("a");
    walk(app, OPEN.x, OPEN.z);
    // Never been anywhere: the spawn, and the one walking is moved there.
    app.setPlaceOwner("b");
    expect(app.townSave).toMatchObject({ map: "home", ...spawn });
    expect(app.townLive.teleport).toMatchObject(spawn);
    walk(app, spawn.x + 1, spawn.z);
    // Not yet saved by the beat: saved on the way out.
    app.townSave.x = spawn.x + 1.5;
    app.setPlaceOwner("a");
    expect(app.townSave).toMatchObject(OPEN);
    app.setPlaceOwner("b");
    expect(app.townSave.x).toBe(spawn.x + 1.5);
  });

  it("doesn't stir a herzie just hatched at the spawn", async () => {
    const app = await launch();
    app.setPlaceOwner("new");
    expect(app.townSave.arrival).toBe(0);
    expect(app.townLive.teleport).toBeNull();
  });

  it("starts one still in the tutorial at the spawn, in sight of the Crystal", async () => {
    tutorial.locked = true;
    const app = await launch();
    app.setPlaceOwner("a");
    walk(app, OPEN.x - 3, OPEN.z);
    const next = await launch();
    next.setPlaceOwner("a");
    expect(next.townSave).toMatchObject(spawn);
  });
});

describe("saving", () => {
  it("saves nothing until it's told whose place it is", async () => {
    const app = await launch();
    walk(app, OPEN.x, OPEN.z);
    app.savePlace();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("writes only when something's changed, once a beat at most", async () => {
    const app = await launch();
    app.setPlaceOwner("a");
    walk(app, OPEN.x, OPEN.z);
    const writes = storage.setItem.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    app.savePlace();
    expect(storage.setItem).toHaveBeenCalledTimes(writes);
    for (let i = 1; i <= 100; i++) {
      app.townSave.x = OPEN.x + i * 0.01;
      vi.advanceTimersByTime(10);
    }
    expect(storage.setItem).toHaveBeenCalledTimes(writes + 1);
  });

  it("saves as the page goes, and just after arriving elsewhere", async () => {
    const app = await launch();
    app.setPlaceOwner("a");
    app.townSave.x = OPEN.x;
    window.dispatchEvent(new Event("pagehide"));
    expect(app.loadPlace("a")?.x).toBe(OPEN.x);
    app.townSave.x = OPEN.x + 0.5;
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    expect(app.loadPlace("a")?.x).toBe(OPEN.x + 0.5);
    // Not in the middle of the step that took it there.
    app.goToMap("bossroom");
    expect(app.loadPlace("a")?.map).toBe("home");
    vi.advanceTimersByTime(0);
    expect(app.loadPlace("a")?.map).toBe("bossroom");
  });

  it.each([
    ["nonsense", "{"],
    ["an older version", JSON.stringify({ v: 0, map: "home", ...OPEN })],
    [
      "a place that's no number",
      JSON.stringify({ v: 1, map: "home", x: null, z: 3 }),
    ],
  ])("starts at the spawn from %s", async (_, raw) => {
    store.set(key("a"), raw);
    const app = await launch();
    app.setPlaceOwner("a");
    expect(app.townSave).toMatchObject({ map: "home", ...spawn });
  });

  it("goes on without storage", async () => {
    const no = () => {
      throw new Error("denied");
    };
    vi.stubGlobal("localStorage", { getItem: no, setItem: no });
    const app = await launch();
    app.setPlaceOwner("a");
    walk(app, OPEN.x, OPEN.z);
    expect(app.townSave).toMatchObject(OPEN);
  });
});
