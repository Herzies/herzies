import { generateCreatureParams } from "@herzies/shared/creature-params";
import {
  decodeSnapshot,
  encodeStateFrame,
  type ServerMessage,
  signTownTicket,
  TOWN_BEAT_EVERY_MS,
  TOWN_CLOSE,
  TOWN_MAPS,
  TOWN_PROTOCOL,
  TOWN_SPRINT_SPEED,
  type TownBand,
  type TownState,
} from "@herzies/shared/town-net";
import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { checkMove, newGuard, RateLimiter, startingPoint } from "../src/rules";

const SECRET = "test-secret";
let shardSeq = 0;

const at = (x: number, z: number, speed = 0): TownState => ({
  x,
  z,
  heading: 0,
  speed,
  flags: 0,
});

type Client = {
  ws: WebSocket;
  messages: ServerMessage[];
  snapshots: NonNullable<ReturnType<typeof decodeSnapshot>>[];
  closed: Promise<number>;
  next: (t: ServerMessage["t"]) => Promise<ServerMessage>;
};

async function connect(shard: number, query = ""): Promise<Client> {
  const res = await exports.default.fetch(
    `https://town.test/v1/town/home?shard=${shard}${query}`,
    { headers: { upgrade: "websocket" } },
  );
  const ws = res.webSocket;
  if (!ws) throw new Error(`no websocket: ${res.status}`);
  ws.accept();
  // workerd hands client-side binary frames over as Blobs by default.
  (ws as unknown as { binaryType: string }).binaryType = "arraybuffer";
  const messages: ServerMessage[] = [];
  const snapshots: Client["snapshots"] = [];
  const waiters: Array<() => void> = [];
  ws.addEventListener("message", (e) => {
    if (typeof e.data === "string") messages.push(JSON.parse(e.data));
    else {
      const s = decodeSnapshot(e.data as ArrayBuffer);
      if (s) snapshots.push(s);
    }
    for (const w of waiters.splice(0)) w();
  });
  const closed = new Promise<number>((resolve) =>
    ws.addEventListener("close", (e) => resolve(e.code)),
  );
  const next = async (t: ServerMessage["t"]) => {
    for (let i = 0; i < 100; i++) {
      const idx = messages.findIndex((m) => m.t === t);
      if (idx >= 0) return messages.splice(idx, 1)[0];
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 50);
      });
    }
    throw new Error(`no ${t} message`);
  };
  return { ws, messages, snapshots, closed, next };
}

async function ticket(
  uid: string,
  name = uid,
  exp = Date.now() / 1000 + 600,
  em?: string[],
  gm?: true,
  g?: unknown,
) {
  return signTownTicket(
    {
      uid,
      name,
      look: { seed: `HERZ-${uid}`, stage: 1 },
      exp,
      ...(em ? { em } : {}),
      ...(gm ? { gm } : {}),
      ...(g ? { g: g as TownBand } : {}),
    },
    SECRET,
  );
}

async function join(
  shard: number,
  uid: string,
  pos = at(0, 0),
  em?: string[],
  gm?: true,
  g?: unknown,
) {
  const c = await connect(shard);
  c.ws.send(
    JSON.stringify({
      t: "hello",
      v: TOWN_PROTOCOL,
      ticket: await ticket(uid, uid, undefined, em, gm, g),
      at: pos,
    }),
  );
  const welcome = await c.next("welcome");
  return { ...c, id: (welcome as { you: number }).you, welcome };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("rules", () => {
  it("allows walking and refuses impossible speeds", () => {
    const g = newGuard(0, 0, 0);
    let x = 0;
    for (let t = 66; t < 3000; t += 66) {
      x += 4.5 * 0.066;
      expect(checkMove(g, x, 0, t, "home")).toBe(true);
    }
    const r = newGuard(0, -20, 0);
    let z = -20;
    let refused = false;
    for (let t = 66; t < 3000; t += 66) {
      z += 20 * 0.066;
      if (!checkMove(r, 0, z, t, "home")) refused = true;
    }
    expect(refused).toBe(true);
  });

  it("allows a jump back to the spawn point, but nowhere else", () => {
    const g = newGuard(30, 0, 0);
    expect(checkMove(g, -30, 0, 100, "home")).toBe(false);
    // Home's spawn, as the map has it.
    const { spawn } = TOWN_MAPS.home;
    expect(checkMove(g, spawn.x, spawn.z, 100, "home")).toBe(true);
  });

  it("allows sprinting, and refuses anything faster", () => {
    const g = newGuard(0, -20, 0);
    let z = -20;
    // Sprint speed, in the client's tick steps.
    for (let t = 66; t < 3000; t += 66) {
      z += TOWN_SPRINT_SPEED * 0.066;
      expect(checkMove(g, 0, z, t, "home")).toBe(true);
    }
    const r = newGuard(0, -20, 0);
    let y = -20;
    let refused = false;
    for (let t = 66; t < 3000; t += 66) {
      y += 20 * 0.066;
      if (!checkMove(r, 0, y, t, "home")) refused = true;
    }
    expect(refused).toBe(true);
  });

  it("refuses leaving the island", () => {
    const g = newGuard(0, 39.9, 0);
    expect(checkMove(g, 0, 41, 1000, "home")).toBe(false);
  });

  it("lets you out past its edge up the Sky Dock's gangplank, and no further", () => {
    const [x0, z0] = TOWN_MAPS.home.gangplank.from;
    const [x1, z1] = TOWN_MAPS.home.gangplank.to;
    const g = newGuard(x0, z0, 0);
    expect(checkMove(g, x1, z1, 2000, "home")).toBe(true);
    expect(startingPoint("home", x1, z1)).toEqual({ x: x1, z: z1 });
    // Off its side, into the sky.
    expect(checkMove(g, x1, z1 + 2, 3000, "home")).toBe(false);
  });

  it("lets you out on the headland behind the Town Hall, and no further", () => {
    const [{ at, out }] = TOWN_MAPS.home.headlands;
    const a = (at * Math.PI) / 180;
    /** A spot toward its middle, `r` from the island's. */
    const toward = (r: number) => ({ x: Math.sin(a) * r, z: -Math.cos(a) * r });
    const rim = toward(TOWN_MAPS.home.radius);
    const tip = toward(TOWN_MAPS.home.radius + out - 0.1);
    const past = toward(TOWN_MAPS.home.radius + out + 1);
    const g = newGuard(rim.x, rim.z, 0);
    expect(checkMove(g, tip.x, tip.z, 2_000, "home")).toBe(true);
    // Come back there after a reload.
    expect(startingPoint("home", tip.x, tip.z)).toEqual(tip);
    expect(checkMove(g, past.x, past.z, 4_000, "home")).toBe(false);
  });

  it("has you where you were left right at the rim, however that's rounded", () => {
    expect(startingPoint("home", 39.9988, 0.3141)).toEqual({
      x: 39.9988,
      z: 0.3141,
    });
    expect(startingPoint("home", 0.01, 40.004)).toEqual({ x: 0.01, z: 40.004 });
  });

  it("holds the Wilds to its own island and spawn", () => {
    const g = newGuard(81.5, 0, 0);
    expect(checkMove(g, 84, 0, 1000, "wilds")).toBe(false);
    expect(checkMove(g, -66.5, 0.5, 100, "wilds")).toBe(true);
    expect(startingPoint("wilds", 90, 0)).toEqual({ x: -66.5, z: 0.5 });
    expect(startingPoint("wilds", 0, 10)).toEqual({ x: 0, z: 10 });
  });

  it("in a fight, only lets a herzie onto the spawn when the server sent it", () => {
    // The boss room's spawn is (0, 10): from the far side, a jump there is
    // a hop out of a slam, not a respawn.
    const g = newGuard(0, -10, 0, "bossroom");
    expect(checkMove(g, 0, 10, 100, "bossroom")).toBe(false);
    const t = newGuard(12, 0, 0, "tower");
    t.respawn = true;
    expect(checkMove(t, -12.5, 0.5, 100, "tower")).toBe(true);
    // Spent: a second one isn't.
    expect(checkMove(t, 12, 0, 200, "tower")).toBe(false);
  });

  it("in a fight, holds a lag burst to about a second of sprinting", () => {
    const g = newGuard(0, 0, 0, "bossroom");
    expect(checkMove(g, 0, 12, 5_000, "bossroom")).toBe(false);
    expect(checkMove(g, 0, 10, 5_000, "bossroom")).toBe(true);
  });

  it("rate-limits bursts", () => {
    const l = new RateLimiter(10, 5, 0);
    const ok = Array.from({ length: 8 }, () => l.take(0)).filter(Boolean);
    expect(ok.length).toBe(5);
    expect(l.take(100)).toBe(true);
  });
});

describe("room", () => {
  it("refuses a bad ticket and an outdated client", async () => {
    const shard = ++shardSeq;
    const bad = await connect(shard);
    bad.ws.send(JSON.stringify({ t: "hello", v: TOWN_PROTOCOL, ticket: "x.y", at: at(0, 0) }));
    expect(await bad.closed).toBe(TOWN_CLOSE.auth);

    const expired = await connect(shard);
    expired.ws.send(
      JSON.stringify({
        t: "hello",
        v: TOWN_PROTOCOL,
        ticket: await ticket("e", "e", Date.now() / 1000 - 1),
        at: at(0, 0),
      }),
    );
    expect(await expired.closed).toBe(TOWN_CLOSE.auth);

    const old = await connect(shard);
    old.ws.send(JSON.stringify({ t: "hello", v: 0, ticket: await ticket("o") }));
    expect(await old.closed).toBe(TOWN_CLOSE.outdated);
  });

  it("refuses movement before hello", async () => {
    const c = await connect(++shardSeq);
    c.ws.send(encodeStateFrame(0, at(1, 1)));
    expect(await c.closed).toBe(TOWN_CLOSE.auth);
  });

  it("introduces players to each other and relays movement", async () => {
    const shard = ++shardSeq;
    const a = await join(shard, "a", at(1, 2));
    // With the land it knows, or the app takes it for a room that only
    // knows the round island, and nobody's seen on the others.
    expect(a.welcome).toMatchObject({ players: [], land: TOWN_MAPS.home });

    const b = await join(shard, "b", at(3, 4));
    const others = (b.welcome as { players: { id: number; name: string }[] })
      .players;
    expect(others.map((p) => p.name)).toEqual(["a"]);
    // The newcomer gets a full snapshot of who's where.
    await sleep(50);
    expect(b.snapshots[0]?.entries[0]).toMatchObject({
      id: a.id,
      state: { x: 1, z: 2 },
    });
    const joined = (await a.next("join")) as { player: { id: number } };
    expect(joined.player.id).toBe(b.id);

    a.ws.send(encodeStateFrame(1, at(1.2, 2, 4.5)));
    await sleep(200);
    const seen = b.snapshots
      .flatMap((s) => s.entries)
      .filter((e) => e.id === a.id);
    expect(seen.at(-1)?.state).toMatchObject({ x: 1.2, z: 2, speed: 4.5 });

    a.ws.close(1000);
    const left = (await b.next("leave")) as { id: number };
    expect(left.id).toBe(a.id);
  });

  it("marks a game master and shows a band to everyone, and follows a renewed ticket", async () => {
    const shard = ++shardSeq;
    const gm = await join(shard, "gm", at(1, 2), undefined, true);
    const b = await join(shard, "b", at(3, 4));
    type Seen = { id: number; gm?: true };
    const [seen] = (b.welcome as { players: Seen[] }).players;
    expect(seen).toMatchObject({ id: gm.id, gm: true });
    const joined = (await gm.next("join")) as { player: Seen };
    expect(joined.player.id).toBe(b.id);
    expect(joined.player.gm).toBeUndefined();
    // Losing the role takes the mark off without a reconnect.
    gm.ws.send(JSON.stringify({ t: "ticket", ticket: await ticket("gm") }));
    const look = (await b.next("look")) as { player: Seen };
    expect(look.player.id).toBe(gm.id);
    expect(look.player.gm).toBeUndefined();

    // A band the same way (in the same room: a file has only so many).
    const owls = { id: "band-owls", tag: "OWL" };
    type Banded = { id: number; band?: TownBand };
    const a = await join(shard, "a", at(1, 2), undefined, undefined, owls);
    expect((a.welcome as { players: Banded[] }).players).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: b.id })]),
    );
    expect(
      (a.welcome as { players: Banded[] }).players.some((p) => p.band),
    ).toBe(false);
    // A welcome lists the others, so its own band comes as its own look.
    const own = (await a.next("look")) as { player: Banded };
    expect(own.player).toMatchObject({ id: a.id, band: owls });
    const arrived = (await b.next("join")) as { player: Banded };
    expect(arrived.player).toMatchObject({ id: a.id, band: owls });
    // No band, no look of itself.
    await sleep(100);
    expect(b.messages.some((m) => m.t === "look")).toBe(false);

    // Kept with the socket, for a room that hibernates.
    const rooms = (env as unknown as { TOWN_ROOM: DurableObjectNamespace })
      .TOWN_ROOM;
    const kept = await runInDurableObject(
      rooms.get(rooms.idFromName(`home:${shard}`)),
      (_room: unknown, state: DurableObjectState) =>
        state
          .getWebSockets()
          .map(
            (ws) =>
              (
                ws.deserializeAttachment() as {
                  player?: { uid: string; band?: TownBand };
                }
              ).player,
          ),
    );
    expect(kept.find((p) => p?.uid === "a")?.band).toEqual(owls);
    expect(kept.find((p) => p?.uid === "b")?.band).toBeUndefined();

    const lookOf = async (c: typeof a) =>
      ((await c.next("look")) as { player: Banded }).player;
    const renew = async (c: typeof a, uid: string, g?: unknown) =>
      c.ws.send(
        JSON.stringify({
          t: "ticket",
          ticket: await ticket(uid, uid, undefined, undefined, undefined, g),
        }),
      );
    // The same band again: nothing to tell.
    await renew(a, "a", owls);
    await sleep(150);
    expect(a.messages.some((m) => m.t === "look")).toBe(false);
    expect(b.messages.some((m) => m.t === "look")).toBe(false);
    // A renamed tag reaches everyone, the herzie itself too.
    const renamed = { id: "band-owls", tag: "OW2" };
    await renew(a, "a", renamed);
    expect(await lookOf(b)).toMatchObject({ id: a.id, band: renamed });
    expect(await lookOf(a)).toMatchObject({ id: a.id, band: renamed });
    // Joining one.
    await renew(b, "b", owls);
    expect(await lookOf(a)).toMatchObject({ id: b.id, band: owls });
    expect(await lookOf(b)).toMatchObject({ id: b.id, band: owls });
    // Leaving it takes the tag off.
    await renew(a, "a");
    const left = await lookOf(b);
    expect(left.id).toBe(a.id);
    expect(left.band).toBeUndefined();
    expect((await lookOf(a)).band).toBeUndefined();

    // What isn't a band is dropped: still in none, so nothing to tell.
    for (const g of [
      { id: "g", tag: "owl" },
      { id: "g", tag: "TOOLONG" },
      { id: "", tag: "OWL" },
      { id: "x".repeat(65), tag: "OWL" },
      { id: 7, tag: "OWL" },
      "OWL",
    ])
      await renew(a, "a", g);
    await sleep(200);
    expect(b.messages.some((m) => m.t === "look")).toBe(false);
    expect(a.messages.some((m) => m.t === "look")).toBe(false);
  });

  it("corrects an impossible move", async () => {
    const a = await join(++shardSeq, "a", at(0, 0));
    a.ws.send(encodeStateFrame(1, at(25, 0, 4.5)));
    expect(await a.next("correct")).toMatchObject({ x: 0, z: 0 });
  });

  it("tells an eater out of a fight to eat through the app", async () => {
    const a = await join(++shardSeq, "eater");
    a.ws.send(JSON.stringify({ t: "eat", item: "star-candy", seq: 7 }));
    expect(await a.next("ate")).toEqual({
      t: "ate",
      seq: 7,
      item: "star-candy",
      ok: false,
      reason: "not-here",
    });
  });

  it("lets a reconnecting herzie keep its place", async () => {
    const shard = ++shardSeq;
    const watcher = await join(shard, "w");
    const first = await join(shard, "same");
    await watcher.next("join");
    const second = await join(shard, "same");
    expect(await first.closed).toBe(TOWN_CLOSE.replaced);
    expect(second.id).toBe(first.id);
    // Watchers see it carry on, not leave and come back.
    await watcher.next("look");
    expect(watcher.messages.some((m) => m.t === "leave")).toBe(false);
  });

  it("turns newcomers away from a full room", async () => {
    const shard = ++shardSeq;
    await join(shard, "1");
    await join(shard, "2");
    await join(shard, "3");
    const fourth = await connect(shard);
    expect(await fourth.closed).toBe(TOWN_CLOSE.full);
  });

  it("broadcasts a look change from a renewed ticket", async () => {
    const shard = ++shardSeq;
    const a = await join(shard, "a");
    const b = await join(shard, "b");
    await a.next("join");
    b.ws.send(JSON.stringify({ t: "ticket", ticket: await ticket("b", "renamed") }));
    const look = (await a.next("look")) as { player: { name: string } };
    expect(look.player.name).toBe("renamed");
  });

  // One room for both: the tests have only TOWN_MAX_SHARDS of them.
  it("relays an owned emote, once per cooldown, and drops one not owned; and a beat, once per interval, kept for whoever arrives later", async () => {
    const shard = ++shardSeq;
    const a = await join(shard, "a", at(0, 0), ["wave"]);
    const b = await join(shard, "b");
    await a.next("join");
    a.ws.send(JSON.stringify({ t: "emote", e: "wave" }));
    expect(await b.next("emote")).toEqual({ t: "emote", id: a.id, e: "wave" });
    // Too soon after: dropped.
    a.ws.send(JSON.stringify({ t: "emote", e: "wave" }));
    // Not owned: dropped too.
    b.ws.send(JSON.stringify({ t: "emote", e: "wave" }));
    await sleep(200);
    expect(b.messages.some((m) => m.t === "emote")).toBe(false);
    expect(a.messages.some((m) => m.t === "emote")).toBe(false);

    const beat = { bpm: 124, at: 1_000 };
    a.ws.send(JSON.stringify({ t: "beat", beat }));
    expect(await b.next("beat")).toEqual({ t: "beat", id: a.id, beat });
    // Too soon after: dropped.
    a.ws.send(JSON.stringify({ t: "beat", beat: null }));
    await sleep(200);
    expect(b.messages.some((m) => m.t === "beat")).toBe(false);
    // A newcomer gets the beat with the player.
    const c = await join(shard, "c");
    if (c.welcome.t !== "welcome") throw new Error("no welcome");
    expect(c.welcome.players.find((p) => p.id === a.id)?.beat).toEqual(beat);
    // Later on, music with no beat goes out too (their herzie sways), and
    // the music stopping.
    await sleep(TOWN_BEAT_EVERY_MS);
    a.ws.send(JSON.stringify({ t: "beat", beat: "none" }));
    expect(await c.next("beat")).toEqual({ t: "beat", id: a.id, beat: "none" });
    await sleep(TOWN_BEAT_EVERY_MS);
    a.ws.send(JSON.stringify({ t: "beat", beat: null }));
    expect(await c.next("beat")).toEqual({ t: "beat", id: a.id, beat: null });
    // A beat no music has counts against its sender: past MAX_STRIKES
    // (90), well short of a flood.
    for (let i = 0; i < 95; i++)
      b.ws.send(JSON.stringify({ t: "beat", beat: { bpm: 9000, at: 0 } }));
    expect(await b.closed).toBe(TOWN_CLOSE.kicked);
  });

  it("refuses someone else's ticket as a renewal", async () => {
    const a = await join(++shardSeq, "a");
    a.ws.send(JSON.stringify({ t: "ticket", ticket: await ticket("mallory") }));
    expect(await a.closed).toBe(TOWN_CLOSE.auth);
  });

  it("kicks a flooding client", async () => {
    const a = await join(++shardSeq, "a");
    for (let i = 0; i < 400; i++) a.ws.send("{}");
    expect(await a.closed).toBe(TOWN_CLOSE.kicked);
  });
});

describe("watchers", () => {
  type Watched = {
    id: number;
    name: string;
    look: { seed: string; equipped?: unknown; body?: unknown };
  };
  const watch = (shard: number) => connect(shard, "&watch=1");

  it("sees herzies come, walk and go, in their own bodies, without names or codes", async () => {
    const shard = ++shardSeq;
    const a = await join(shard, "a", at(1, 2));
    const w = await watch(shard);
    const welcome = (await w.next("welcome")) as { you: number; players: Watched[] };
    expect(welcome.you).toBe(0);
    expect(welcome.players).toHaveLength(1);
    expect(welcome.players[0].name).toBe("");
    expect(welcome.players[0].look.seed).toMatch(/^W-[0-9a-f]{16}$/);
    expect(welcome.players[0].look.body).toEqual(generateCreatureParams("HERZ-a"));
    // The friend code itself is never sent.
    expect(JSON.stringify(welcome)).not.toContain("HERZ-a");
    await sleep(50);
    expect(w.snapshots[0]?.entries[0]).toMatchObject({ id: a.id, state: { x: 1, z: 2 } });

    const b = await join(shard, "b");
    const joined = (await w.next("join")) as { player: Watched };
    expect(joined.player).toMatchObject({ id: b.id, name: "" });
    expect(joined.player.look.seed).not.toBe("HERZ-b");
    // The same herzie keeps the same stand-in.
    b.ws.send(JSON.stringify({ t: "ticket", ticket: await ticket("b", "renamed") }));
    const look = (await w.next("look")) as { player: Watched };
    expect(look.player.name).toBe("");
    expect(look.player.look.seed).toBe(joined.player.look.seed);

    a.ws.send(encodeStateFrame(1, at(1.2, 2, 4.5)));
    await sleep(200);
    const seen = w.snapshots.flatMap((s) => s.entries).filter((e) => e.id === a.id);
    expect(seen.at(-1)?.state).toMatchObject({ x: 1.2, z: 2 });

    a.ws.close(1000);
    expect(((await w.next("leave")) as { id: number }).id).toBe(a.id);
    // Players' business stays with players.
    expect(w.messages.every((m) => ["welcome", "join", "look", "leave"].includes(m.t))).toBe(true);
  });

  it("never takes a player's place, and has its own limit", async () => {
    const shard = ++shardSeq;
    await watch(shard);
    await watch(shard);
    const third = await watch(shard);
    expect(await third.closed).toBe(TOWN_CLOSE.full);
    // A full house of watchers still lets all three players in.
    await join(shard, "1");
    await join(shard, "2");
    const p3 = await join(shard, "3");
    expect(p3.id).toBeGreaterThan(0);
  });

  it("isn't asked to say hello, and is shown out if it talks", async () => {
    const shard = ++shardSeq;
    const w = await watch(shard);
    await w.next("welcome");
    await sleep(5_500);
    expect(w.ws.readyState).toBe(WebSocket.OPEN);
    w.ws.send(JSON.stringify({ t: "hello", v: TOWN_PROTOCOL, ticket: await ticket("x") }));
    expect(await w.closed).toBe(TOWN_CLOSE.kicked);
  }, 10_000);

  it("may only watch the home island", async () => {
    const f = (path: string) =>
      exports.default.fetch(`https://town.test${path}`, { headers: { upgrade: "websocket" } });
    expect((await f("/v1/town/wilds?shard=0&watch=1")).status).toBe(400);
    expect((await f("/v1/town/bossroom?shard=0&watch=1")).status).toBe(400);
  });
});

describe("worker", () => {
  it("routes only known maps and websockets", async () => {
    const f = (path: string, init?: RequestInit) =>
      exports.default.fetch(`https://town.test${path}`, init);
    expect((await f("/health")).status).toBe(200);
    expect((await f("/v1/town/home")).status).toBe(426);
    expect(
      (await f("/v1/town/moon", { headers: { upgrade: "websocket" } })).status,
    ).toBe(404);
    expect(
      (await f("/v1/town/home?shard=99", { headers: { upgrade: "websocket" } }))
        .status,
    ).toBe(400);
  });
});
