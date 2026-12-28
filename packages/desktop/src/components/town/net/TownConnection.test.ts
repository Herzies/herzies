import {
  decodeStateFrame,
  encodeSnapshot,
  inTownBounds,
  TOWN_CLOSE,
  TOWN_MAPS,
  TOWN_PONG,
  TOWN_TICK_MS,
  TOWN_WALK_SPEED,
  type TownState,
  withCastSeq,
} from "@herzies/shared";
import { WALK_SPEED } from "@herzies/shared/gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLANK_WALK_HALF } from "../airship/deck";
import { plankOf } from "../airship/gangplank";
import { isBandMate, myTownBand } from "../band";
import { walkableAt, worldRadius } from "../map";
import { HOME_MAP, TOWN_MAPS_LOCAL, WORLD_RADIUS } from "../runtime";
import { socketBase, TownConnection } from "./TownConnection";

/** Just enough of a browser WebSocket to drive the connection. */
class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  binaryType = "blob";
  sent: Array<string | ArrayBuffer> = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string | ArrayBuffer) {
    this.sent.push(d);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(data: unknown) {
    this.onmessage?.({ data: typeof data === "string" ? data : data });
  }
  json(m: unknown) {
    this.receive(JSON.stringify(m));
  }
  drop(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  get states() {
    return this.sent
      .filter((d): d is ArrayBuffer => typeof d !== "string")
      .map((d) => decodeStateFrame(d)?.state);
  }
}

const ticket = { ticket: "t", url: "wss://town.test", exp: 1e12 };

function setup(state: Partial<TownState> = {}) {
  const here: TownState = {
    x: 1,
    z: 2,
    heading: 0,
    speed: 0,
    flags: 0,
    ...state,
  };
  const corrections: Array<[number, number]> = [];
  const getTicket = vi.fn(async () => ticket);
  const conn = new TownConnection({
    map: "home",
    getTicket,
    readState: () => here,
    onCorrect: (x, z) => corrections.push([x, z]),
  });
  return { conn, here, corrections, getTicket };
}

/** Lets the ticket promise settle and the socket get created. */
const settle = () => vi.advanceTimersByTimeAsync(0);
const latest = () => FakeSocket.all[FakeSocket.all.length - 1];

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("TownConnection", () => {
  it("says hello with where the herzie is, and goes online on welcome", async () => {
    const { conn } = setup();
    conn.start();
    await settle();
    const ws = latest();
    expect(ws.url).toBe("wss://town.test/v1/town/home?shard=0");
    expect(ws.binaryType).toBe("arraybuffer");
    ws.open();
    const hello = JSON.parse(ws.sent[0] as string);
    expect(hello).toMatchObject({
      t: "hello",
      ticket: "t",
      at: { x: 1, z: 2 },
    });
    ws.json({
      t: "welcome",
      you: 7,
      players: [{ id: 3, name: "eddie", look: { seed: "s", stage: 1 } }],
    });
    expect(conn.status).toBe("online");
    expect([...conn.remotes.keys()]).toEqual([3]);
  });

  it("sets its clock by the welcome, before any snapshot", async () => {
    const { conn } = setup();
    conn.start();
    await settle();
    latest().open();
    const clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
    latest().json({ t: "welcome", you: 1, players: [], now: 1.8e12 });
    clock.mockRestore();
    // A shield the server ends 5 s on is 5 s on here too.
    expect(conn.clock.toLocal(1.8e12 + 5_000)).toBe(6_000);
  });

  it("sends movement only when it changes", async () => {
    const { conn, here } = setup();
    conn.start();
    await settle();
    latest().open();
    latest().json({ t: "welcome", you: 1, players: [] });
    await vi.advanceTimersByTimeAsync(TOWN_TICK_MS * 10);
    expect(latest().states.length).toBe(1);
    here.x = 1.5;
    here.speed = 4.5;
    await vi.advanceTimersByTimeAsync(TOWN_TICK_MS);
    expect(latest().states.at(-1)).toMatchObject({ x: 1.5, speed: 4.5 });
    expect(latest().states.length).toBe(2);
  });

  it("feeds snapshots to other players' buffers, not its own", async () => {
    const { conn } = setup();
    conn.start();
    await settle();
    latest().open();
    latest().json({
      t: "welcome",
      you: 1,
      players: [{ id: 2, name: "b", look: { seed: "s", stage: 1 } }],
    });
    const at = (x: number): TownState => ({
      x,
      z: 0,
      heading: 0,
      speed: 0,
      flags: 0,
    });
    latest().receive(
      encodeSnapshot(5000, [
        { id: 1, age: 0, state: at(9) },
        { id: 2, age: 0, state: at(3) },
      ]),
    );
    expect(conn.remotes.get(2)?.buffer.sample(5000)?.x).toBe(3);
    expect(conn.remotes.has(1)).toBe(false);
  });

  it("counts another player's casts off each state as it arrives", async () => {
    const { conn } = setup();
    conn.start();
    await settle();
    latest().open();
    latest().json({
      t: "welcome",
      you: 1,
      players: [{ id: 2, name: "b", look: { seed: "s", stage: 1 } }],
    });
    const cast = (n: number, t: number) =>
      latest().receive(
        encodeSnapshot(t, [
          {
            id: 2,
            age: 0,
            state: {
              x: 0,
              z: 0,
              heading: 0,
              speed: 0,
              flags: withCastSeq(0, n),
            },
          },
        ]),
      );
    const r = () => conn.remotes.get(2);
    // The first count heard is where they're at, not casts to show.
    cast(6, 5000);
    expect(r()?.pendingCasts).toBe(0);
    // Nor what changes in the moment after meeting them: what they did
    // before you saw them isn't replayed.
    cast(7, 5033);
    expect(r()?.pendingCasts).toBe(0);
    cast(6, 5040);
    const later = performance.now() + 2000;
    const clock = vi.spyOn(performance, "now").mockReturnValue(later);
    // Two casts, round the wrap, between ticks.
    cast(0, 5066);
    expect(r()?.pendingCasts).toBe(2);
    // Each stamped with when it was made, to be shown as the drawn clock
    // gets there.
    expect(r()?.castTimes).toEqual([5066, 5066]);
    cast(0, 5132);
    expect(r()?.pendingCasts).toBe(2);
    // A backlog is capped, keeping the newest.
    cast(7, 5200);
    expect(r()?.pendingCasts).toBe(3);
    expect(r()?.castTimes).toEqual([5200, 5200, 5200]);
    clock.mockRestore();
  });

  it("moves to another island's room", async () => {
    const { conn } = setup();
    conn.start();
    await settle();
    latest().open();
    latest().json({ t: "welcome", you: 1, players: [] });
    conn.setMap("wilds");
    await settle();
    expect(latest().url).toBe("wss://town.test/v1/town/wilds?shard=0");
    expect(FakeSocket.all.length).toBe(2);
  });

  it("moves to the next shard when a room is full", async () => {
    const { conn } = setup();
    conn.start();
    await settle();
    latest().drop(TOWN_CLOSE.full);
    await vi.advanceTimersByTimeAsync(1);
    expect(latest().url).toContain("shard=1");
  });

  it("gives up on an outdated app, and on being replaced", async () => {
    const a = setup();
    a.conn.start();
    await settle();
    latest().drop(TOWN_CLOSE.outdated);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(a.conn.status).toBe("outdated");
    expect(FakeSocket.all.length).toBe(1);

    const b = setup();
    b.conn.start();
    await settle();
    latest().drop(TOWN_CLOSE.replaced);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(b.conn.status).toBe("replaced");
    expect(FakeSocket.all.length).toBe(2);
  });

  it("reconnects with a fresh ticket after an auth failure", async () => {
    const { conn, getTicket } = setup();
    conn.start();
    await settle();
    latest().drop(TOWN_CLOSE.auth);
    await vi.advanceTimersByTimeAsync(BACKOFF_CEILING);
    expect(getTicket).toHaveBeenCalledTimes(2);
    expect(FakeSocket.all.length).toBe(2);
  });

  it("stays off when multiplayer is switched off", async () => {
    const { conn, getTicket } = setup();
    getTicket.mockRejectedValue("off");
    conn.start();
    await settle();
    expect(conn.status).toBe("off");
    expect(FakeSocket.all.length).toBe(0);
  });

  it("drops a connection that went silent and reconnects", async () => {
    const { conn } = setup();
    conn.start();
    await settle();
    latest().open();
    latest().json({ t: "welcome", you: 1, players: [] });
    await vi.advanceTimersByTimeAsync(40_000);
    expect(FakeSocket.all.length).toBeGreaterThan(1);
  });

  it("passes on the server's corrections", async () => {
    const { conn, corrections } = setup();
    conn.start();
    await settle();
    latest().open();
    latest().json({ t: "welcome", you: 1, players: [] });
    latest().json({ t: "correct", x: 4, z: 5 });
    expect(corrections).toEqual([[4, 5]]);
  });

  /** The land a server from before Town had a headland knows. */
  const onRoundIsland = ({ x, z }: { x: number; z: number }) =>
    Math.hypot(x, z) <= TOWN_MAPS.home.radius;
  /** Out on the headland, `off` degrees round from its middle. */
  const onHeadland = (off: number): [x: number, z: number] => {
    const [{ at, out }] = TOWN_MAPS.home.headlands;
    const a = ((at + off) * Math.PI) / 180;
    const r = TOWN_MAPS.home.radius + out * 0.7;
    return [Math.sin(a) * r, -Math.cos(a) * r];
  };

  it("walks about a headland an older server doesn't know, told only of what it does", async () => {
    const { conn, here } = setup({ x: 13, z: 12 });
    conn.start();
    await settle();
    latest().open();
    latest().json({ t: "welcome", you: 1, players: [] });
    // Whole milliseconds, so each step sees a tick go by.
    const tick = Math.ceil(TOWN_TICK_MS);
    await vi.advanceTimersByTimeAsync(tick);
    for (const [x1, z1] of [onHeadland(-8), onHeadland(8), [13, 12]]) {
      const [x0, z0] = [here.x, here.z];
      const step = (TOWN_WALK_SPEED * tick) / 1000;
      const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step);
      for (let i = 1; i <= steps; i++) {
        here.x = x0 + ((x1 - x0) * i) / steps;
        here.z = z0 + ((z1 - z0) * i) / steps;
        const before = latest().states.at(-1) as TownState;
        latest().receive(TOWN_PONG);
        await vi.advanceTimersByTimeAsync(tick);
        const now = latest().states.at(-1) as TownState;
        expect(onRoundIsland(now)).toBe(true);
        // Nor faster than it walks, which is refused too.
        expect(Math.hypot(now.x - before.x, now.z - before.z)).toBeLessThan(
          step * 1.2,
        );
      }
    }
    expect(latest().states.at(-1)).toMatchObject({ x: 13, z: 12 });
    expect(FakeSocket.all.length).toBe(1);
  });

  it("joins from there at the nearest spot the server knows, till it knows the headland", async () => {
    const [x, z] = onHeadland(0);
    const { conn } = setup({ x, z });
    const hello = () => JSON.parse(latest().sent[0] as string).at;
    const where = () => [hello().x, hello().z].map((n) => n.toFixed(1));
    const there = [x, z].map((n) => n.toFixed(1));
    conn.start();
    await settle();
    latest().open();
    expect(where()).toEqual(there);
    // It has the herzie at the spawn, for want of anywhere better: said
    // again, in words it knows.
    latest().json({ t: "welcome", you: 1, players: [] });
    expect(conn.status).not.toBe("online");
    await vi.advanceTimersByTimeAsync(BACKOFF_CEILING);
    latest().open();
    expect(onRoundIsland(hello())).toBe(true);
    expect(Math.hypot(hello().x, hello().z)).toBeGreaterThan(39);
    latest().json({ t: "welcome", you: 1, players: [] });
    expect(conn.status).toBe("online");
    // The server's updated, and comes back knowing it.
    latest().drop(1006);
    await vi.advanceTimersByTimeAsync(BACKOFF_CEILING);
    latest().open();
    latest().json({
      t: "welcome",
      you: 1,
      players: [],
      land: TOWN_MAPS.home,
    });
    await vi.advanceTimersByTimeAsync(BACKOFF_CEILING);
    latest().open();
    expect(where()).toEqual(there);
  });

  it("keeps everyone's band, and the player's own as the room says it", async () => {
    const { conn } = setup();
    conn.start();
    await settle();
    const ws = latest();
    ws.open();
    const look = { seed: "s", stage: 1 };
    const owls = { id: "owls", tag: "OWL" };
    const larks = { id: "larks", tag: "LRK" };
    ws.json({
      t: "welcome",
      you: 7,
      players: [{ id: 3, name: "eddie", look, band: owls }],
    });
    expect(conn.remotes.get(3)?.band).toEqual(owls);
    // Nothing said of the player's own herzie yet: in no band.
    expect(myTownBand()).toBeNull();
    expect(isBandMate(conn.remotes.get(3)?.band)).toBe(false);
    ws.json({ t: "look", player: { id: 7, name: "me", look, band: owls } });
    expect(myTownBand()).toEqual(owls);
    expect(conn.remotes.has(7)).toBe(false);
    expect(isBandMate(conn.remotes.get(3)?.band)).toBe(true);
    ws.json({ t: "join", player: { id: 4, name: "fay", look, band: larks } });
    expect(conn.remotes.get(4)?.band).toEqual(larks);
    expect(isBandMate(conn.remotes.get(4)?.band)).toBe(false);
    ws.json({ t: "join", player: { id: 5, name: "gus", look } });
    expect(conn.remotes.get(5)?.band).toBeNull();
    // Eddie leaves the band, Gus joins it.
    ws.json({ t: "look", player: { id: 3, name: "eddie", look } });
    expect(conn.remotes.get(3)?.band).toBeNull();
    ws.json({ t: "look", player: { id: 5, name: "gus", look, band: owls } });
    expect(isBandMate(conn.remotes.get(5)?.band)).toBe(true);
    // The player leaves it too: nobody's a band-mate.
    ws.json({ t: "look", player: { id: 7, name: "me", look } });
    expect(myTownBand()).toBeNull();
    expect(isBandMate(conn.remotes.get(5)?.band)).toBe(false);
    // Out of the room, the band it said goes with it.
    ws.json({ t: "look", player: { id: 7, name: "me", look, band: owls } });
    expect(myTownBand()).toEqual(owls);
    conn.stop();
    expect(myTownBand()).toBeNull();
  });

  it("keeps worn titles, and has its say before leaving a room", async () => {
    const leaving = vi.fn();
    const conn: TownConnection = new TownConnection({
      map: "home",
      getTicket: vi.fn(async () => ticket),
      readState: () => ({ x: 0, z: 0, heading: 0, speed: 0, flags: 0 }),
      onLeaving: () => {
        leaving();
        conn.sendDuel({ op: "yield" });
      },
    });
    conn.start();
    await settle();
    const ws = latest();
    ws.open();
    const look = { seed: "s", stage: 1 };
    ws.json({
      t: "welcome",
      you: 7,
      players: [{ id: 3, name: "eddie", look, title: "duel-10" }],
    });
    expect(conn.remotes.get(3)?.title).toBe("duel-10");
    ws.json({ t: "join", player: { id: 4, name: "fay", look } });
    expect(conn.remotes.get(4)?.title).toBeNull();
    ws.json({ t: "look", player: { id: 3, name: "eddie", look } });
    expect(conn.remotes.get(3)?.title).toBeNull();
    conn.setMap("wilds");
    expect(leaving).toHaveBeenCalledOnce();
    expect(JSON.parse(ws.sent.at(-1) as string)).toEqual({
      t: "duel",
      op: "yield",
    });
  });
});

/** The first retry is never later than this. */
const BACKOFF_CEILING = 1_000;

describe("the server's idea of the Town matches the app's", () => {
  it("agrees on the walkable radius, spawn and walking speed", () => {
    expect(TOWN_MAPS.home.radius).toBe(WORLD_RADIUS);
    expect([TOWN_MAPS.home.spawn.x, TOWN_MAPS.home.spawn.z]).toEqual(
      HOME_MAP.spawn.at,
    );
    expect(TOWN_WALK_SPEED).toBe(WALK_SPEED);
  });

  it("knows every island there is, and each one's shape and spawn", () => {
    const ids = [...TOWN_MAPS_LOCAL.keys()].sort();
    expect(Object.keys(TOWN_MAPS).sort()).toEqual(ids);
    for (const map of TOWN_MAPS_LOCAL.values()) {
      const server = TOWN_MAPS[map.id as keyof typeof TOWN_MAPS];
      expect(server.radius).toBe(worldRadius(map));
      expect([server.spawn.x, server.spawn.z]).toEqual(map.spawn.at);
      // Reshaped an island in the map editor? The diff is what goes in
      // TOWN_MAPS (packages/shared/src/town-net.ts), or the server won't
      // let anyone walk there.
      const headlands = "headlands" in server ? server.headlands : undefined;
      expect(headlands, `TOWN_MAPS.${map.id}.headlands`).toEqual(map.headlands);
    }
  });

  it("lets you walk wherever the app does, to the edge and no further", () => {
    const STEP = 0.5;
    const wrong: string[] = [];
    for (const map of TOWN_MAPS_LOCAL.values()) {
      // Its gangplank is the ship's; and a ship's deck, the rail's.
      if (map.ship) continue;
      const id = map.id as keyof typeof TOWN_MAPS;
      const half = map.size / 2;
      const p = plankOf(map);
      for (let x = -half; x <= half; x += STEP) {
        for (let z = -half; z <= half; z += STEP) {
          if (p && Math.hypot(x - p.foot.x, z - p.foot.z) < 7) continue;
          const app = walkableAt(map, x, z);
          if (app === inTownBounds(id, x, z)) continue;
          wrong.push(`${id} ${x},${z}: ${app ? "refused" : "let out"}`);
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it("knows where each Sky Dock's gangplank runs, up into the gangway", () => {
    // Moved a dock in the map editor? The diff is the new entry for
    // TOWN_MAPS in packages/shared/src/town-net.ts.
    const r2 = (n: number) => Math.round(n * 100) / 100;
    for (const map of TOWN_MAPS_LOCAL.values()) {
      const p = plankOf(map);
      const server = TOWN_MAPS[map.id as keyof typeof TOWN_MAPS];
      const g = "gangplank" in server ? server.gangplank : undefined;
      // As far up it as a step from the island may go (see keepOnIsland).
      const far = p ? p.aboard + 0.1 : 0;
      const want = p && {
        from: [r2(p.foot.x), r2(p.foot.z)],
        to: [r2(p.foot.x + p.dx * far), r2(p.foot.z + p.dz * far)],
        half: PLANK_WALK_HALF,
      };
      expect(g ?? null, `TOWN_MAPS.${map.id}.gangplank`).toEqual(want);
    }
  });
});

describe("socketBase", () => {
  it("makes a WebSocket URL of whatever the server's config says", () => {
    expect(socketBase("wss://t.dev/")).toBe("wss://t.dev");
    expect(socketBase("https://t.dev")).toBe("wss://t.dev");
    expect(socketBase("http://localhost:8787")).toBe("ws://localhost:8787");
    expect(socketBase("herzies-town.novasism.workers.dev")).toBe(
      "wss://herzies-town.novasism.workers.dev",
    );
  });
});
