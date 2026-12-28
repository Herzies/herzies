import { describe, expect, it } from "vitest";
import { blankState, EntityBuffer, ServerClock } from "./town-interpolation.js";
import {
  castSeqOf,
  castsBetween,
  decodeCastFrame,
  decodeSnapshot,
  decodeStateFrame,
  encodeCastFrame,
  encodeSnapshot,
  encodeStateFrame,
  nearestOnTownLand,
  onTownLand,
  quantizeState,
  signTownTicket,
  signVitalsRequest,
  TOWN_CAST_MASK,
  TOWN_FLAG_AFK,
  TOWN_FLAG_COMBAT,
  TOWN_FLAG_DANCING,
  TOWN_FLAG_JUMP,
  TOWN_FLAG_SITTING,
  TOWN_MAPS,
  TOWN_TICK_MS,
  type TownState,
  type TownTicketPayload,
  verifyTownTicket,
  verifyVitalsRequest,
  withCastSeq,
} from "./town-net.js";

const state = (x: number, z: number, speed = 4.5, heading = 0): TownState => ({
  x,
  z,
  heading,
  speed,
  flags: 0,
});

describe("movement frames", () => {
  it("round-trips a state to within the wire's precision", () => {
    const s = { x: -12.344, z: 39.99, heading: 7.5, speed: 4.5, flags: 1 };
    const out = decodeStateFrame(encodeStateFrame(70000, s));
    expect(out?.seq).toBe(70000 & 0xffff);
    expect(out?.state.x).toBeCloseTo(s.x, 2);
    expect(out?.state.z).toBeCloseTo(s.z, 2);
    expect(out?.state.heading).toBeCloseTo(7.5 - Math.PI * 2, 3);
    expect(out?.state.speed).toBeCloseTo(4.5, 1);
    expect(out?.state.flags).toBe(1);
  });

  it("clamps rather than wrapping out-of-range values", () => {
    const out = decodeStateFrame(encodeStateFrame(0, state(9999, -9999, 99)));
    expect(out?.state.x).toBeCloseTo(327.67);
    expect(out?.state.z).toBeCloseTo(-327.67);
    expect(out?.state.speed).toBeCloseTo(12.75);
  });

  it("matches quantizeState exactly", () => {
    const s = state(1.23456, -7.891, 3.33, 2.2);
    expect(decodeStateFrame(encodeStateFrame(1, s))?.state).toEqual(
      quantizeState(s),
    );
  });

  it("rejects frames of the wrong size or kind", () => {
    expect(decodeStateFrame(new ArrayBuffer(3))).toBeNull();
    expect(decodeStateFrame(encodeSnapshot(0, []))).toBeNull();
    expect(decodeSnapshot(encodeStateFrame(0, state(0, 0)))).toBeNull();
    const truncated = encodeSnapshot(1, [
      { id: 1, age: 0, state: state(0, 0) },
    ]).slice(0, 15);
    expect(decodeSnapshot(truncated)).toBeNull();
  });

  it("round-trips a snapshot", () => {
    const entries = [
      { id: 3, age: 12, state: quantizeState(state(1, 2)) },
      { id: 65535, age: 255, state: quantizeState(state(-3, 4, 0, 1)) },
    ];
    const out = decodeSnapshot(encodeSnapshot(1_760_000_000_123.5, entries));
    expect(out?.serverTime).toBe(1_760_000_000_123.5);
    expect(out?.entries).toEqual(entries);
  });
});

describe("the land a room lets you walk", () => {
  const land = TOWN_MAPS.home;

  it("leaves you where you are on it, and off it finds somewhere that's on it", () => {
    for (let x = -60; x <= 60; x += 1.3) {
      for (let z = -60; z <= 60; z += 1.3) {
        const at = nearestOnTownLand(land, x, z);
        if (onTownLand(land, x, z, -0.2)) expect(at).toEqual({ x, z });
        // However it's rounded on the wire.
        const sent = quantizeState(state(at.x, at.z));
        expect(onTownLand(land, sent.x, sent.z), `${x}, ${z}`).toBe(true);
      }
    }
  });

  it("keeps whoever's beside a gangplank to its side, not back ashore", () => {
    const { from, to, half } = land.gangplank;
    const [dx, dz] = [to[0] - from[0], to[1] - from[1]];
    const len = Math.hypot(dx, dz);
    const high = { x: from[0] + dx * 0.8, z: from[1] + dz * 0.8 };
    for (const side of [-1, 1]) {
      const off = side * (half + 1);
      const [x, z] = [high.x + (dz / len) * off, high.z - (dx / len) * off];
      const at = nearestOnTownLand(land, x, z);
      expect(Math.hypot(at.x - x, at.z - z)).toBeCloseTo(1.1, 1);
    }
  });
});

describe("tickets", () => {
  const payload: TownTicketPayload = {
    uid: "u1",
    name: "eddie",
    look: { seed: "HERZ-2CCV", stage: 2, equipped: { head: "cap" } },
    exp: 2000,
  };

  it("verifies a ticket it signed", async () => {
    const t = await signTownTicket(payload, "s3cret");
    expect(await verifyTownTicket(t, "s3cret", 1000)).toEqual(payload);
  });

  it("rejects a wrong secret, an expired ticket, and tampering", async () => {
    const t = await signTownTicket(payload, "s3cret");
    expect(await verifyTownTicket(t, "other", 1000)).toBeNull();
    expect(await verifyTownTicket(t, "s3cret", 2000)).toBeNull();
    const forged = await signTownTicket({ ...payload, name: "mallory" }, "x");
    const spliced = `${forged.split(".")[0]}.${t.split(".")[1]}`;
    expect(await verifyTownTicket(spliced, "s3cret", 1000)).toBeNull();
    expect(await verifyTownTicket("garbage", "s3cret", 1000)).toBeNull();
    expect(await verifyTownTicket("a.b!c", "s3cret", 1000)).toBeNull();
  });
});

describe("ServerClock", () => {
  it("draws about a tick and a half behind on a steady link", () => {
    const clock = new ServerClock();
    for (let i = 0; i < 300; i++) {
      const server = 10_000 + i * TOWN_TICK_MS;
      clock.observe(server, server + 5_000 + 40);
    }
    const now = 10_000 + 300 * TOWN_TICK_MS + 5_040;
    const behind = now - 5_040 - clock.renderTime(now);
    expect(behind).toBeGreaterThanOrEqual(TOWN_TICK_MS * 1.5 - 1);
    expect(behind).toBeLessThan(TOWN_TICK_MS * 2);
  });

  it("draws further behind when packets arrive unevenly", () => {
    const steady = new ServerClock();
    const jittery = new ServerClock();
    for (let i = 0; i < 300; i++) {
      const server = i * TOWN_TICK_MS;
      steady.observe(server, server + 40);
      jittery.observe(server, server + 40 + ((i * 37) % 120));
    }
    expect(jittery.delay).toBeGreaterThan(steady.delay + 50);
  });
});

describe("EntityBuffer", () => {
  it("interpolates between states", () => {
    const b = new EntityBuffer();
    b.push(0, state(0, 0));
    b.push(100, state(1, 0));
    const s = b.sample(50);
    expect(s?.x).toBeCloseTo(0.5);
  });

  it("turns the short way round", () => {
    const b = new EntityBuffer();
    b.push(0, state(0, 0, 0, 0.1));
    b.push(100, state(0, 0, 0, Math.PI * 2 - 0.1));
    expect(b.sample(50)?.heading).toBeCloseTo(0, 5);
  });

  it("ignores states that arrive out of order", () => {
    const b = new EntityBuffer();
    b.push(100, state(1, 0));
    b.push(50, state(9, 9));
    expect(b.sample(100)?.x).toBe(1);
  });

  it("jumps across a teleport instead of sliding", () => {
    const b = new EntityBuffer();
    b.push(0, state(0, 0));
    b.push(66, state(30, 0));
    expect(b.sample(33)?.x).toBe(0);
    expect(b.sample(66)?.x).toBe(30);
  });

  it("starts walking promptly after standing still a long time", () => {
    const b = new EntityBuffer();
    b.push(0, state(0, 0, 0));
    b.push(10_000, state(0.3, 0));
    // Still at the old spot until a tick before the new state, not
    // creeping across the ten-second gap.
    expect(b.sample(5_000)?.x).toBe(0);
    expect(b.sample(10_000 - TOWN_TICK_MS)?.x).toBe(0);
    expect(b.sample(10_000)?.x).toBeCloseTo(0.3);
  });

  it("extrapolates a walker briefly, then stops it", () => {
    const b = new EntityBuffer();
    b.push(0, state(0, 0));
    b.push(100, state(0.45, 0));
    expect(b.sample(150)?.x).toBeCloseTo(0.675);
    const late = b.sample(1_000);
    expect(late?.x).toBeCloseTo(0.45 + 0.45 * 2.5);
    expect(late?.speed).toBe(0);
  });

  it("holds a herzie that stopped", () => {
    const b = new EntityBuffer();
    b.push(0, state(0, 0));
    b.push(100, state(0.45, 0, 0));
    expect(b.sample(500)?.x).toBeCloseTo(0.45);
  });

  it("forgets old states", () => {
    const b = new EntityBuffer();
    for (let t = 0; t < 10_000; t += 66) b.push(t, state(t / 1000, 0));
    b.sample(9_900);
    expect(
      (b as unknown as { samples: unknown[] }).samples.length,
    ).toBeLessThan(25);
  });

  it("fills the state it's given, as it would a new one", () => {
    const b = new EntityBuffer();
    b.push(0, state(0, 0, 4.5, 0.1));
    b.push(100, state(0.45, 0.2, 4.5, 0.3));
    const out = blankState();
    for (const t of [-50, 0, 50, 150, 1_000]) {
      expect(b.sample(t, out)).toBe(out);
      expect(out).toEqual(b.sample(t));
    }
    expect(new EntityBuffer().sample(0, out)).toBeNull();
  });
});

describe("cast counts in the flags", () => {
  it("carries a count of casts beside the other flags, untouched", () => {
    const others =
      TOWN_FLAG_AFK | TOWN_FLAG_SITTING | TOWN_FLAG_DANCING | TOWN_FLAG_COMBAT;
    for (let seq = 0; seq < 20; seq++) {
      const flags = withCastSeq(others, seq);
      expect(castSeqOf(flags)).toBe(seq % 8);
      expect(flags & others).toBe(others);
      // It survives the trip, in its byte.
      const back = quantizeState({ x: 0, z: 0, heading: 0, speed: 0, flags });
      expect(back.flags).toBe(flags);
    }
  });

  it("keeps the jump bit apart from the count and the other flags", () => {
    const others =
      TOWN_FLAG_AFK | TOWN_FLAG_SITTING | TOWN_FLAG_DANCING | TOWN_FLAG_COMBAT;
    expect(TOWN_FLAG_JUMP & (others | TOWN_CAST_MASK)).toBe(0);
    const flags = withCastSeq(others | TOWN_FLAG_JUMP, 5);
    const back = quantizeState({ x: 0, z: 0, heading: 0, speed: 0, flags });
    expect(back.flags & TOWN_FLAG_JUMP).toBe(TOWN_FLAG_JUMP);
    expect(castSeqOf(back.flags)).toBe(5);
    const frame = decodeStateFrame(
      encodeStateFrame(1, { x: 0, z: 0, heading: 0, speed: 0, flags }),
    );
    expect(frame?.state.flags).toBe(flags);
  });

  it("counts the casts between two counts, round the wrap", () => {
    expect(castsBetween(2, 2)).toBe(0);
    expect(castsBetween(2, 5)).toBe(3);
    expect(castsBetween(6, 1)).toBe(3);
  });
});

describe("vitals requests", () => {
  const secret = "s3cret-for-tests";
  const body = JSON.stringify({ action: "report", hp: [] });
  const ts = 1_700_000_000_000;

  it("verifies what the Town server signed", async () => {
    const sig = await signVitalsRequest(body, ts, "nonce-12345", secret);
    expect(
      await verifyVitalsRequest(
        body,
        ts,
        "nonce-12345",
        sig,
        secret,
        ts + 1000,
      ),
    ).toBe(true);
  });

  it("rejects a changed body, nonce, timestamp or secret", async () => {
    const sig = await signVitalsRequest(body, ts, "nonce-12345", secret);
    const ok = (b: string, t: number, n: string, s: string) =>
      verifyVitalsRequest(b, t, n, sig, s, ts + 1000);
    expect(await ok(`${body} `, ts, "nonce-12345", secret)).toBe(false);
    expect(await ok(body, ts + 1, "nonce-12345", secret)).toBe(false);
    expect(await ok(body, ts, "nonce-12346", secret)).toBe(false);
    expect(await ok(body, ts, "nonce-12345", "other")).toBe(false);
  });

  it("rejects stale and future requests", async () => {
    const sig = await signVitalsRequest(body, ts, "nonce-12345", secret);
    expect(
      await verifyVitalsRequest(
        body,
        ts,
        "nonce-12345",
        sig,
        secret,
        ts + 61_000,
      ),
    ).toBe(false);
    expect(
      await verifyVitalsRequest(
        body,
        ts,
        "nonce-12345",
        sig,
        secret,
        ts - 61_000,
      ),
    ).toBe(false);
  });

  it("is not a ticket signature, and a ticket signature is not this", async () => {
    const ticket = await signTownTicket(
      { uid: "u", name: "n", look: { seed: "s", stage: 1 }, exp: 9e9 },
      secret,
    );
    const [, sig] = ticket.split(".");
    expect(
      await verifyVitalsRequest(body, ts, "nonce-12345", sig, secret, ts),
    ).toBe(false);
  });
});

describe("cast frames", () => {
  it("round-trips an aim to the wire's precision", () => {
    const out = decodeCastFrame(
      encodeCastFrame({ seq: 70000, yaw: -2.5, pitch: 0.4 }),
    );
    expect(out?.seq).toBe(70000 & 0xffff);
    expect(out?.yaw).toBeCloseTo(-2.5, 3);
    expect(out?.pitch).toBeCloseTo(0.4, 3);
  });

  it("clamps rather than wrapping, and rejects other frames", () => {
    const out = decodeCastFrame(
      encodeCastFrame({ seq: 0, yaw: 99, pitch: -99 }),
    );
    expect(out?.yaw).toBeCloseTo(3.2767, 4);
    expect(out?.pitch).toBeCloseTo(-3.2767, 4);
    expect(decodeCastFrame(new ArrayBuffer(3))).toBeNull();
    expect(decodeCastFrame(encodeStateFrame(0, state(0, 0)))).toBeNull();
    expect(
      decodeStateFrame(encodeCastFrame({ seq: 0, yaw: 0, pitch: 0 })),
    ).toBeNull();
  });
});
