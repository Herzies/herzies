import { describe, expect, it } from "vitest";
import { chimneysOf, windowLightsOf } from "./Buildings";
import {
  CLUB_EDGE_HEIGHT,
  CLUB_EXTRA_DEPTH,
  CLUB_MOUND_HEIGHT,
  clubHillHeight,
} from "./clubHill";
import {
  AUCTION_MAX_TURN,
  buildingsOf,
  emptyMap,
  MAP_SIZE,
  moveObjects,
  parseMap,
  serializeMap,
  type TownMap,
  withTurn,
} from "./map";
import { towerPlace } from "./towerPlan";

const MID = MAP_SIZE / 2;

function paintHome(map: TownMap, col: number, row: number) {
  for (let r = row; r < row + 3; r++) {
    const line = map.objects[r];
    map.objects[r] = `${line.slice(0, col)}HHH${line.slice(col + 3)}`;
  }
}

describe("chimneys", () => {
  it("puts smoke on top of the homes that have a chimney", () => {
    const map = emptyMap();
    for (let i = 0; i < 8; i++) paintHome(map, MID - 20 + i * 5, MID);
    const chimneys = chimneysOf(map);
    // Most homes this size have one (about two in three), not all.
    expect(chimneys.length).toBeGreaterThan(2);
    expect(chimneys.length).toBeLessThan(8);
    for (const [x, y, z] of chimneys) {
      // Above the walls, over the row of homes.
      expect(y).toBeGreaterThan(4.6);
      expect(z).toBeGreaterThan(0);
      expect(z).toBeLessThan(3);
      expect(x).toBeGreaterThan(-20);
      expect(x).toBeLessThan(20);
    }
  });

  it("gives tiny homes none", () => {
    const map = emptyMap();
    const line = map.objects[MID];
    map.objects[MID] = `${line.slice(0, MID)}H${line.slice(MID + 1)}`;
    expect(chimneysOf(map)).toEqual([]);
  });
});

describe("window lights", () => {
  it("lights every wall of a home with windows on it", () => {
    const map = emptyMap();
    paintHome(map, MID, MID);
    // A 3×3 home: a window each on its three plain walls (its door wall
    // is too short either side of the door for one).
    expect(windowLightsOf(map)).toHaveLength(3);
  });

  it("lights the Tower's ground windows, facing out of it", () => {
    const map = emptyMap();
    for (let r = MID; r < MID + 5; r++) {
      const line = map.objects[r];
      map.objects[r] = `${line.slice(0, MID)}IIIII${line.slice(MID + 5)}`;
    }
    const [tower] = buildingsOf(map);
    expect(tower.kind).toBe("tower");
    const at = towerPlace(tower);
    const lights = windowLightsOf(map);
    expect(lights).toHaveLength(4);
    for (const l of lights) {
      const [dx, dz] = [l.at[0] - at.x, l.at[2] - at.z];
      // On the drum (not out at the cells' corners), looking away from it.
      expect(Math.hypot(dx, dz)).toBeLessThan(2.5);
      expect(dx * l.out[0] + dz * l.out[1]).toBeGreaterThan(2);
    }
  });
});

describe("the auction house", () => {
  it("lights its windows, but none behind the portico", () => {
    const map = emptyMap();
    // 4 wide, 8 deep, west of the middle: its door faces east, into town.
    for (let r = MID - 4; r < MID + 4; r++) {
      const line = map.objects[r];
      map.objects[r] = `${line.slice(0, MID - 12)}AAAA${line.slice(MID - 8)}`;
    }
    const [hall] = buildingsOf(map);
    expect(hall.kind).toBe("auction");
    expect(hall.door?.side).toBe("e");
    const lights = windowLightsOf(map);
    expect(lights.length).toBeGreaterThan(0);
    // Nothing looks out east, through the columns.
    expect(lights.filter(({ out }) => out[0] > 0.5)).toEqual([]);
  });
});

describe("turning toward town", () => {
  function paint(map: TownMap, ch: string, col: number, row: number) {
    for (let r = row; r < row + 4; r++) {
      const line = map.objects[r];
      map.objects[r] =
        `${line.slice(0, col)}${ch.repeat(4)}${line.slice(col + 4)}`;
    }
  }

  it("turns the auction house clockwise toward the middle, a little", () => {
    const map = emptyMap();
    // North-west of the middle, its door east: the middle is south-east of
    // it, so it turns clockwise (seen from above), as far as it may.
    paint(map, "A", MID - 14, MID - 12);
    const [hall] = buildingsOf(map);
    expect(hall.door?.side).toBe("e");
    expect(hall.turn).toBeCloseTo(-AUCTION_MAX_TURN);
  });

  it("leaves everything else square to the grid", () => {
    const map = emptyMap();
    paint(map, "$", MID - 14, MID - 12);
    expect(buildingsOf(map)[0].turn).toBe(0);
  });
  it("turns as far as the editor turned it, any kind", () => {
    const map = emptyMap();
    paint(map, "$", MID - 14, MID - 12);
    const [shop] = buildingsOf(map);
    const turnedMap = withTurn(map, ...shop.anchor, -15);
    expect(buildingsOf(turnedMap)[0].turn).toBeCloseTo((-15 * Math.PI) / 180);
  });

  it("overrides the auction house's own lean, even back to square", () => {
    const map = emptyMap();
    paint(map, "A", MID - 14, MID - 12);
    const [hall] = buildingsOf(map);
    expect(buildingsOf(withTurn(map, ...hall.anchor, 0))[0].turn).toBe(0);
  });

  it("keeps its turn through the file", () => {
    const map = emptyMap();
    paint(map, "$", MID - 14, MID - 12);
    const [shop] = buildingsOf(map);
    const saved = serializeMap(withTurn(map, ...shop.anchor, 30));
    const back = parseMap(JSON.parse(saved));
    expect(buildingsOf(back)[0].turn).toBeCloseTo(Math.PI / 6);
  });

  it("refuses a turn on a cell that isn't a building's corner", () => {
    const map = emptyMap();
    paint(map, "$", MID - 14, MID - 12);
    const bad = { ...map, turns: { [`${MID},${MID}`]: 10 } };
    expect(() => parseMap(bad)).toThrow(/turns/);
  });
});

describe("moving things", () => {
  function paint(map: TownMap, ch: string, col: number, row: number) {
    for (let r = row; r < row + 4; r++) {
      const line = map.objects[r];
      map.objects[r] =
        `${line.slice(0, col)}${ch.repeat(4)}${line.slice(col + 4)}`;
    }
  }

  it("moves a whole building, turn and all", () => {
    const map = emptyMap();
    paint(map, "$", MID - 14, MID - 12);
    const [shop] = buildingsOf(map);
    const before = withTurn(map, ...shop.anchor, 20);
    const after = moveObjects(before, MID - 13, MID - 11, 3, 2);
    expect(after).not.toBeNull();
    const [moved] = buildingsOf(after as TownMap);
    expect(moved.anchor).toEqual([MID - 11, MID - 10]);
    expect(moved.rects[0]).toMatchObject({ w: 4, h: 4 });
    expect(moved.turn).toBeCloseTo((20 * Math.PI) / 180);
    expect(buildingsOf(after as TownMap)).toHaveLength(1);
  });

  it("moves a single object, keeping which way it faces", () => {
    const map = { ...emptyMap(), facing: { [`${MID},${MID}`]: 3 } };
    const row = map.objects[MID];
    map.objects[MID] = `${row.slice(0, MID)}_${row.slice(MID + 1)}`;
    const after = moveObjects(map, MID, MID, -2, 1) as TownMap;
    expect(after.objects[MID + 1][MID - 2]).toBe("_");
    expect(after.objects[MID][MID]).toBe(".");
    expect(after.facing).toEqual({ [`${MID - 2},${MID + 1}`]: 3 });
  });

  it("won't move onto something else", () => {
    const map = emptyMap();
    paint(map, "$", MID - 14, MID - 12);
    paint(map, "H", MID - 8, MID - 12);
    expect(moveObjects(map, MID - 14, MID - 12, 3, 0)).toBeNull();
  });

  it("won't move off the island", () => {
    const map = emptyMap();
    paint(map, "$", MID - 14, MID - 12);
    expect(moveObjects(map, MID - 14, MID - 12, -MAP_SIZE, 0)).toBeNull();
  });
});

describe("the club", () => {
  function paintClub(map: TownMap, col: number, row: number) {
    for (let r = row; r < row + 5; r++) {
      const line = map.objects[r];
      map.objects[r] = `${line.slice(0, col)}KKKKKKK${line.slice(col + 7)}`;
    }
  }

  it("is one club building, with its door on a side", () => {
    const map = emptyMap();
    paintClub(map, MID, MID);
    const buildings = buildingsOf(map);
    expect(buildings).toHaveLength(1);
    expect(buildings[0].kind).toBe("club");
    expect(buildings[0].door).not.toBeNull();
  });

  it("has two warm-lit windows either side of its door", () => {
    const map = emptyMap();
    paintClub(map, MID, MID);
    const lights = windowLightsOf(map);
    expect(lights).toHaveLength(2);
    // Both look out the same way, one each side of the door.
    expect(lights[0].out).toEqual(lights[1].out);
    expect(lights[0].at).not.toEqual(lights[1].at);
  });
});

describe("club hill", () => {
  it("is bare ground in front of the wall, low at the cells' edge, round on top", () => {
    expect(clubHillHeight(5, 9, 0, -1)).toBe(0);
    const top = clubHillHeight(5, 9, 0, (9 + CLUB_EXTRA_DEPTH) * 0.28);
    expect(top).toBeGreaterThan(CLUB_MOUND_HEIGHT - 0.01);
    expect(
      clubHillHeight(5, 9, 2.5, (9 + CLUB_EXTRA_DEPTH) * 0.28),
    ).toBeCloseTo(CLUB_EDGE_HEIGHT, 0);
    // Far past the apron: nothing.
    expect(clubHillHeight(5, 9, 20, 4)).toBe(0);
    expect(clubHillHeight(5, 9, 0, 40)).toBe(0);
  });

  it("slopes down all the way out, with no step at the cells' edge", () => {
    let last = Number.POSITIVE_INFINITY;
    let worst = 0;
    for (let l = 0; l <= 7; l += 0.05) {
      const h = clubHillHeight(5, 9, -l, 6);
      expect(h).toBeLessThanOrEqual(last + 1e-9);
      if (last !== Number.POSITIVE_INFINITY && l > 2.6)
        worst = Math.max(worst, last - h);
      last = h;
    }
    // Outside the cells it's a gentle apron: no more than a few cm per 5cm step.
    expect(worst).toBeLessThan(0.1);
  });

  it("stops short of wet ground, so grass never hangs over a pond", () => {
    const dry = clubHillHeight(5, 9, 0, 4, 0);
    expect(dry).toBeGreaterThan(1);
    expect(clubHillHeight(5, 9, 0, 4, 0.1)).toBe(0);
    expect(clubHillHeight(5, 9, 0, 4, 0.05)).toBeLessThan(dry);
  });

  it("rises without jumps along the wall", () => {
    let last = clubHillHeight(5, 9, -2.5, 0);
    for (let l = -2.4; l <= 2.5; l += 0.1) {
      const h = clubHillHeight(5, 9, l, 0);
      expect(Math.abs(h - last)).toBeLessThan(0.8);
      last = h;
    }
  });
});
