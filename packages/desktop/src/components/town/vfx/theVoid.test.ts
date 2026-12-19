import { describe, expect, it } from "vitest";
import {
  newVoidMood,
  VOID,
  voidEinstein,
  voidFeed,
  voidGive,
  voidLensSource,
  voidMood,
  voidRefuse,
  voidRest,
  voidWake,
} from "./theVoid";

describe("the Void's lens", () => {
  const reach = VOID.radius * VOID.reach;

  it("wakes as you come near, and only then", () => {
    expect(voidWake(VOID.far + 10)).toBe(0);
    expect(voidWake(VOID.near)).toBe(1);
    expect(voidWake(0)).toBe(1);
    const mid = voidWake((VOID.near + VOID.far) / 2);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it("bends light only from behind the dark while asleep, and past it awake", () => {
    // Asleep, the ring is inside the dark: nothing outside it turns inside
    // out. Awake it stands clear of the dark, and of its own light's reach.
    expect(voidEinstein(0, 0)).toBeLessThan(VOID.radius);
    expect(voidEinstein(1, 0)).toBeGreaterThan(VOID.radius * 1.5);
    expect(voidEinstein(1, 1)).toBeLessThan(reach / 2);
  });

  it("smears what's behind it into a ring, turns the inside out, and leaves the far field alone", () => {
    const e = voidEinstein(1, 0);
    // Just outside the ring light comes from nearer the middle; just inside
    // it, from the far side.
    const ringAt = [e * 0.9, e * 1.1].map((r) => voidLensSource(r, e, reach));
    expect(ringAt[0]).toBeLessThan(0);
    expect(ringAt[1]).toBeGreaterThan(0);
    expect(ringAt[1]).toBeLessThan(e * 1.1);
    // Nothing moves at its reach or past it, and it gets there smoothly.
    expect(voidLensSource(reach, e, reach)).toBe(reach);
    expect(voidLensSource(reach * 2, e, reach)).toBe(reach * 2);
    expect(reach * 0.99 - voidLensSource(reach * 0.99, e, reach)).toBeLessThan(
      0.001,
    );
    // Further out, always less bent: no second ring, no fold.
    let last = Number.NEGATIVE_INFINITY;
    for (let r = VOID.radius; r < reach; r += 0.05) {
      const from = voidLensSource(r, e, reach);
      expect(from).toBeGreaterThan(last);
      last = from;
    }
  });
});

describe("what the Void is doing", () => {
  const mood = newVoidMood();
  const own = newVoidMood().tint.getHex();

  it("rests till it's fed, then works till it gives", () => {
    voidRest();
    expect(voidMood(1_000, mood)).toMatchObject({ work: 0, flash: 0, size: 1 });
    expect(mood.tint.getHex()).toBe(own);

    voidFeed(1_000);
    expect(voidMood(1_000 + VOID.workInMs, mood).work).toBe(1);
    // However long the answer takes, it's still working.
    expect(voidMood(9_000, mood).work).toBe(1);
    expect(voidMood(9_000, mood).flash).toBe(0);
  });

  it("settles on what it gives, flashes as it lets go, and is itself again after", () => {
    voidFeed(0);
    voidGive(2_000, "#0070dd");
    // Settled just before the gift: its rim is the gift's colour.
    voidMood(2_000 - 1, mood);
    expect(mood.tint.getHexString()).toBe("0070dd");
    expect(mood.flash).toBe(0);
    // The gift: the flash at its brightest, the kick on its way out.
    expect(voidMood(2_000, mood).flash).toBe(1);
    expect(voidMood(2_000 + VOID.kickMs / 2, mood).size).toBeCloseTo(
      1 + VOID.kick,
    );
    // And over.
    voidMood(2_000 + VOID.calmMs + VOID.flashMs, mood);
    expect(mood).toMatchObject({ work: 0, flash: 0, size: 1 });
    expect(mood.tint.getHex()).toBe(own);
  });

  it("draws in when it refuses, without a flash", () => {
    voidFeed(0);
    voidRefuse(500);
    const mid = voidMood(500 + VOID.refuseMs / 2, mood);
    expect(mid.size).toBeLessThan(1);
    expect(mid.flash).toBe(0);
    voidMood(500 + VOID.refuseMs, mood);
    expect(mood).toMatchObject({ work: 0, flash: 0, size: 1 });
    expect(mood.tint.getHex()).toBe(own);
  });
});
