import { describe, expect, it } from "vitest";
import { snowShowerAt } from "./weather";

const MINUTE = 60_000;
/** A winter's worth of minutes, from 1 December 2026 (UTC). */
const FROM = Date.UTC(2026, 11, 1);
const MINUTES = 90 * 24 * 60;

describe("snow showers", () => {
  it("snow less of the time than not, but some of it, in showers that come and go", () => {
    let snowing = 0;
    let showers = 0;
    let was = false;
    for (let m = 0; m < MINUTES; m++) {
      const on = snowShowerAt(FROM + m * MINUTE) > 0;
      if (on) snowing++;
      if (on && !was) showers++;
      was = on;
    }
    const share = snowing / MINUTES;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.45);
    // Several a day, not one long fall.
    expect(showers / 90).toBeGreaterThan(3);
  });

  it("eases in and out rather than switching", () => {
    let biggest = 0;
    let last = snowShowerAt(FROM);
    for (let s = 1; s < 3 * 24 * 3600; s += 5) {
      const now = snowShowerAt(FROM + s * 1000);
      biggest = Math.max(biggest, Math.abs(now - last));
      last = now;
    }
    // 5 s against a 3-minute ease.
    expect(biggest).toBeLessThan(0.05);
  });
});
