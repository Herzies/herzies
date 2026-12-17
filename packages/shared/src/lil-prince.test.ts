import { describe, expect, it } from "vitest";
import { CLASS_DEFS, CLASS_IDS, CLASS_STAGE } from "./classes.js";
import { levelForStage } from "./leveling.js";
import { LIL_PRINCE_LINE_MAX, lilPrinceLines } from "./lil-prince.js";

/** As long as a herzie's name gets (name.ts). */
const NAME = "Bartholomew the 20th";
const CLASS_LEVEL = levelForStage(CLASS_STAGE);

const small = { name: NAME, level: CLASS_LEVEL - 1, stage: CLASS_STAGE - 1 };
const ready = { name: NAME, level: CLASS_LEVEL, stage: CLASS_STAGE };
const classed = CLASS_IDS.map((cls) => ({ ...ready, class: cls }));

describe("what the Lil Prince says", () => {
  it("has its own lines for each herzie he meets", () => {
    const pools = [small, ready, ...classed].map(lilPrinceLines);
    const all = pools.flat();
    for (const pool of pools) {
      expect(pool.length).toBeGreaterThanOrEqual(5);
      expect(pool.length).toBeLessThanOrEqual(8);
    }
    // The three situations share nothing; the classes share only what
    // doesn't name the class.
    const [tooSmall, choosing, ...chosen] = pools.map((p) => new Set(p));
    for (const line of tooSmall) expect(choosing.has(line)).toBe(false);
    for (const has of chosen) {
      for (const line of has) {
        expect(tooSmall.has(line)).toBe(false);
        expect(choosing.has(line)).toBe(false);
      }
    }
    expect(new Set(chosen.map((p) => [...p].join("|"))).size).toBe(
      CLASS_IDS.length,
    );
    expect(all.some((line) => line.includes(NAME))).toBe(true);
  });

  it("tells a herzie too small for a class which level to come back at", () => {
    const lines = lilPrinceLines(small);
    expect(lines.some((l) => l.includes(`level ${CLASS_LEVEL}`))).toBe(true);
    // Not a word about choosing yet.
    expect(lines.some((l) => /choose/i.test(l))).toBe(false);
  });

  it("offers all three classes to one that can choose, and says to", () => {
    const lines = lilPrinceLines(ready);
    for (const id of CLASS_IDS) {
      expect(lines.some((l) => l.includes(CLASS_DEFS[id].name))).toBe(true);
    }
    expect(lines.some((l) => /choose/i.test(l))).toBe(true);
  });

  it("talks to a herzie with a class about that class", () => {
    for (const herzie of classed) {
      const lines = lilPrinceLines(herzie);
      const own = CLASS_DEFS[herzie.class].name;
      expect(lines.some((l) => l.includes(own))).toBe(true);
      for (const id of CLASS_IDS) {
        if (id === herzie.class) continue;
        expect(lines.some((l) => l.includes(CLASS_DEFS[id].name))).toBe(false);
      }
    }
  });

  it("keeps every line short enough for his speech bubble", () => {
    for (const herzie of [small, ready, ...classed]) {
      for (const line of lilPrinceLines(herzie)) {
        expect(line.length, line).toBeLessThanOrEqual(LIL_PRINCE_LINE_MAX);
      }
    }
  });
});
