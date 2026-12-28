import { describe, expect, it } from "vitest";
import { afloatNear, DUCKS_ROAM, duckFamilies } from "./duckPlan";
import {
  DUCK,
  type Duck,
  duckFlock,
  type Family,
  type Flock,
  gapBetween,
  type Pose,
  poseOf,
  swimOn,
} from "./duckSwim";
import { emptyMap, MAP_SIZE, onBridge, parseMap, type TownMap } from "./map";
import homeMap from "./maps/home.json";
import { floatsAt } from "./waterProps";

const HOME = parseMap(homeMap);
const MID = MAP_SIZE / 2;
const FRAME = 1 / 60;
/** Nobody anywhere near. */
const NOBODY = { x: 500, z: 500 };

/** An island with these rows of water ("~") round its middle, and a family
 * of ducks painted in the middle of them. */
function pond(rows: string[]): TownMap {
  const map = emptyMap();
  const put = (lines: string[], row: number, col: number, what: string) => {
    lines[row] =
      lines[row].slice(0, col) + what + lines[row].slice(col + what.length);
  };
  const top = MID - Math.floor(rows.length / 2);
  for (const [i, row] of rows.entries()) {
    put(map.terrain, top + i, MID - Math.floor(row.length / 2), row);
  }
  put(map.objects, MID, MID, "d");
  return map;
}

const flockOn = (map: TownMap, luck = 0): Flock =>
  duckFlock(duckFamilies(map, luck));

/** Lets them be for so many seconds, looking in after every frame. */
function watch(
  flock: Flock,
  seconds: number,
  look: (t: number) => void,
  you = NOBODY,
  frame = FRAME,
) {
  for (let t = 0; t < seconds; t += frame) {
    swimOn(flock, frame, you);
    look(t);
  }
}

/** How far to its side a duck's in the water. */
const SIDE = { mother: 0.25, duckling: 0.15 };

/** Whether a duck's afloat, from one side of it to the other. */
function afloat(map: TownMap, d: Duck): boolean {
  const out = d.little ? SIDE.duckling : SIDE.mother;
  return [-out, 0, out].every((s) =>
    floatsAt(map, d.x + Math.cos(d.heading) * s, d.z - Math.sin(d.heading) * s),
  );
}

const away = (a: { x: number; z: number }, b: { x: number; z: number }) =>
  Math.hypot(a.x - b.x, a.z - b.z);

describe("the ducks in Town", () => {
  it("keep to open water for twenty minutes, clear of the lilies, reeds, boats and bridges", () => {
    const flock = flockOn(HOME);
    const [family] = flock.families;
    const things = afloatNear(
      HOME,
      family.water.x,
      family.water.z,
      DUCKS_ROAM + 3,
    );
    expect(things.length).toBeGreaterThan(10);
    let aground = 0;
    let onThings = 0;
    watch(flock, 1200, () => {
      for (const d of flock.ducks) {
        if (!afloat(HOME, d) || onBridge(HOME, d.x, d.z)) aground++;
        const out = d.little ? SIDE.duckling : SIDE.mother;
        if (things.some((t) => away(t, d) < t.r + out)) onThings++;
      }
    });
    expect(aground).toBe(0);
    expect(onThings).toBe(0);
  });

  it("get about: all over their end of the lake, and never the same round twice", () => {
    const flock = flockOn(HOME);
    const { mother, water } = flock.families[0];
    const squares = new Set<string>();
    const stops: { x: number; z: number }[] = [];
    let mode = "";
    let swum = 0;
    let furthest = 0;
    let last = { x: mother.x, z: mother.z };
    watch(flock, 1200, () => {
      const f = flock.families[0];
      squares.add(`${Math.floor(mother.x / 2)},${Math.floor(mother.z / 2)}`);
      if (f.mode === "rest" && mode === "swim") {
        stops.push({ x: mother.x, z: mother.z });
      }
      mode = f.mode;
      swum += away(mother, last);
      furthest = Math.max(furthest, away(mother, water));
      last = { x: mother.x, z: mother.z };
    });
    expect(squares.size).toBeGreaterThan(45);
    expect(swum).toBeGreaterThan(200);
    expect(furthest).toBeGreaterThan(8);
    expect(furthest).toBeLessThan(DUCKS_ROAM + 1);
    // Never the same place twice running...
    expect(stops.length).toBeGreaterThan(20);
    for (let i = 1; i < stops.length; i++) {
      expect(away(stops[i], stops[i - 1])).toBeGreaterThan(1);
    }
    // ...nor one trip after another over again: any two in a row that match
    // two others are a round starting to show.
    let again = 0;
    for (let i = 1; i < stops.length; i++) {
      for (let j = i + 1; j < stops.length; j++) {
        if (
          away(stops[i], stops[j]) < 1.5 &&
          away(stops[i - 1], stops[j - 1]) < 1.5
        ) {
          again++;
        }
      }
    }
    expect(again).toBeLessThanOrEqual(1);
  });

  it("stay a family: ducklings near her, strung out, and nobody through anybody", () => {
    const flock = flockOn(HOME);
    const { mother, ducklings } = flock.families[0];
    expect(ducklings).toHaveLength(4);
    let furthest = 0;
    let through = 0;
    let looks = 0;
    let near = 0;
    watch(flock, 1200, () => {
      for (const [i, d] of flock.ducks.entries()) {
        for (const o of flock.ducks.slice(i + 1)) {
          if (gapBetween(d, o) < -0.1) through++;
        }
      }
      for (const d of ducklings) {
        const off = away(d, mother);
        furthest = Math.max(furthest, off);
        looks++;
        if (off < 3.5) near++;
      }
    });
    expect(through).toBe(0);
    expect(furthest).toBeLessThan(8);
    expect(near / looks).toBeGreaterThan(0.85);
  });

  it("never go faster than a duck can, even after minutes with nobody looking", () => {
    const flock = flockOn(HOME);
    const poses = flock.ducks.map((d): Pose => ({ ...d.is }));
    const pose: Pose = { ...poses[0] };
    for (let i = 0; i < 60 * 400; i++) {
      // Mostly smooth, now and then a hitch, and once in a while a long
      // time away; somebody turning up on the bank meanwhile.
      const dt = i % 700 === 0 ? 240 : i % 37 === 0 ? 0.12 : FRAME;
      const you = i % 2000 < 1000 ? NOBODY : { x: 24, z: 14 };
      swimOn(flock, dt, you);
      for (const [k, d] of flock.ducks.entries()) {
        poseOf(flock, d, pose);
        const most = DUCK.top * (Math.min(dt, 0.25) + 1 / 30) + 1e-6;
        if (away(pose, poses[k]) > most) {
          expect(away(pose, poses[k])).toBeLessThanOrEqual(most);
        }
        Object.assign(poses[k], pose);
        if (!afloat(HOME, d)) expect(afloat(HOME, d)).toBe(true);
      }
    }
  });

  it("swim the same way at any frame rate", () => {
    const at = (frame: number) => {
      const flock = flockOn(HOME);
      watch(flock, 60, () => {}, NOBODY, frame);
      // To the same moment, near enough.
      return flock.ducks.map((d) => ({ x: d.x, z: d.z }));
    };
    const smooth = at(1 / 120);
    for (const [k, p] of at(1 / 24).entries()) {
      expect(away(p, smooth[k])).toBeLessThan(0.15);
    }
  });

  it("paddle off when somebody walks up, all of them, and settle further away", () => {
    for (let luck = 0; luck < 8; luck++) {
      const flock = flockOn(HOME, luck);
      const { mother } = flock.families[0];
      watch(flock, 20 + luck * 7, () => {});
      const you = { x: mother.x - 2.5, z: mother.z - 1 };
      let fastest = 0;
      watch(
        flock,
        12,
        () => {
          fastest = Math.max(fastest, mother.speed);
        },
        you,
      );
      expect(fastest).toBeGreaterThan(DUCK.cruise[1]);
      for (const d of flock.ducks) {
        expect(away(d, you)).toBeGreaterThan(DUCK.shy);
      }
    }
  });

  it("leave no ripples behind them when they're still", () => {
    const flock = flockOn(HOME);
    const still = new Map(flock.ducks.map((d) => [d, 0]));
    let floated = 0;
    let waves = 0;
    watch(flock, 300, () => {
      for (const d of flock.ducks) {
        const t = d.speed < 0.05 ? (still.get(d) ?? 0) + FRAME : 0;
        still.set(d, t);
        if (t > 2) {
          floated++;
          if (d.is.wake > 0.02) waves++;
        }
      }
    });
    expect(floated).toBeGreaterThan(1000);
    expect(waves).toBe(0);
  });
});

describe("ducks painted anywhere there's water", () => {
  it.each([
    ["a puddle", ["~~", "~~"], 0],
    ["a small pond", ["~~~", "~~~", "~~~"], 1],
    ["a stream", Array.from({ length: 15 }, () => "~~~"), 3],
  ])("make do with %s", (_, rows, least) => {
    const map = pond(rows);
    const flock = flockOn(map);
    const [family]: Family[] = flock.families;
    expect(family.ducklings.length).toBeGreaterThanOrEqual(least);
    let aground = 0;
    let turned = 0;
    let heading = family.mother.heading;
    watch(flock, 300, () => {
      for (const d of flock.ducks) {
        if (!floatsAt(map, d.x, d.z)) aground++;
      }
      turned += Math.abs(Math.sin((family.mother.heading - heading) / 2));
      heading = family.mother.heading;
    });
    expect(aground).toBe(0);
    // Alive, even with nowhere to go.
    expect(turned).toBeGreaterThan(1);
  });

  it("float and turn where they are in a ditch with no room to swim", () => {
    const flock = flockOn(pond(Array.from({ length: 9 }, () => "~")));
    expect(flock.ducks).toHaveLength(1);
    const [duck] = flock.ducks;
    const from = { x: duck.x, z: duck.z };
    const headings = new Set<number>();
    watch(flock, 60, () => headings.add(Math.round(duck.heading)));
    expect(away(duck, from)).toBeLessThan(0.3);
    expect(headings.size).toBeGreaterThan(1);
  });

  it("put up with somebody by a pond they can't leave", () => {
    const map = pond(["~~~", "~~~", "~~~"]);
    const flock = flockOn(map);
    const { mother } = flock.families[0];
    const you = { x: mother.x - 2.6, z: mother.z };
    let hurrying = 0;
    watch(
      flock,
      120,
      (t) => {
        if (t > 20 && mother.speed > 0.7) hurrying += FRAME;
        for (const d of flock.ducks) {
          if (!floatsAt(map, d.x, d.z)) expect(d).toBe("afloat");
        }
      },
      you,
    );
    // Not back and forth for as long as you stand there.
    expect(hurrying).toBeLessThan(10);
  });
});
