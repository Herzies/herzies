import { describe, expect, it } from "vitest";
import { crystalsOf } from "./Crystal";
import { groundBlend } from "./groundBlend";
import {
  BRIDGE_CLEARANCE,
  bridgesOf,
  buildingsOf,
  cellAt,
  cellCenter,
  emptyMap,
  facingAt,
  groundY,
  headlandAt,
  inland,
  islandRadius,
  MAP_SIZE,
  moveObjects,
  OFF,
  onBridge,
  onIsland,
  parseMap,
  pavingsOf,
  petWalkable,
  pruneAfloat,
  pruneFacing,
  prunePaving,
  pruneTurns,
  SPOT_NAMES,
  serializeMap,
  type TownMap,
  waterRuns,
  withFacing,
  withHeadlands,
  withPaving,
  withTurn,
  worldRadius,
} from "./map";
import { checkLinks, HOME_MAP, TOWN_MAPS_LOCAL } from "./maps";
import homeMap from "./maps/home.json";
import { onIce } from "./movement";
import { ROAMERS, standable } from "./roam";
import { TALK_RANGE } from "./runtime";
import { hallPorch } from "./townHallPlan";

const MID = MAP_SIZE / 2;

/** Paint `ch` into a layer at (col, row). */
function paint(
  map: TownMap,
  layer: "terrain" | "objects",
  col: number,
  row: number,
  ch: string,
) {
  const r = map[layer][row];
  map[layer][row] = r.slice(0, col) + ch + r.slice(col + 1);
}

describe("town map", () => {
  it("has a place for everyone who comes to Town", () => {
    // It's painted by hand, so only check what the game relies on.
    for (const kind of Object.keys(SPOT_NAMES)) {
      // The Tower Guard and Madas stand wherever a map is given their
      // spot, if any (Madas: the Wilds' camp).
      if (kind === "tower_guard" || kind === "madas") continue;
      expect(HOME_MAP.spots[kind], kind).toHaveLength(2);
    }
    expect(HOME_MAP.spare.length).toBeGreaterThan(0);
  });

  it("round-trips through its file format", () => {
    const map = emptyMap();
    paint(map, "terrain", MID, MID, "~");
    paint(map, "objects", MID + 3, MID, "R");
    map.spots = { merchant: [-8, -1] };
    const back = parseMap(JSON.parse(serializeMap(map)));
    expect(back).toEqual(map);
  });

  it("maps cells to the world and back", () => {
    const g = { size: MAP_SIZE };
    expect(cellCenter(g, MID, MID)).toEqual([0.5, 0.5]);
    expect(cellAt(g, 0.5, 0.5)).toEqual([MID, MID]);
    expect(cellAt(g, -0.1, -0.1)).toEqual([MID - 1, MID - 1]);
    expect(onIsland(g, 0, 0)).toBe(false);
    expect(onIsland(g, 0, MID)).toBe(true);
    // The western rim cell is partly over the edge: on the island, but not
    // inland.
    expect(inland(g, 0, MID)).toBe(false);
    expect(inland(g, MID, MID)).toBe(true);
  });

  it("rejects broken maps", () => {
    const bad = emptyMap();
    paint(bad, "terrain", MID, MID, "x");
    expect(() => parseMap(bad)).toThrow(/unknown "x"/);

    const offIsland = emptyMap();
    paint(offIsland, "objects", 0, 0, "T");
    expect(() => parseMap(offIsland)).toThrow(/off the island/);

    const rim = emptyMap();
    paint(rim, "terrain", 0, MID, "~");
    expect(() => parseMap(rim)).toThrow(/water on the rim/);

    const wetTree = emptyMap();
    paint(wetTree, "terrain", MID, MID, "~");
    paint(wetTree, "objects", MID, MID, "T");
    expect(() => parseMap(wetTree)).toThrow(/standing in water/);

    const far = emptyMap();
    far.spawn.at = [41, 0];
    expect(() => parseMap(far)).toThrow(/past the edge/);

    const short = emptyMap();
    short.terrain = short.terrain.slice(1);
    expect(() => parseMap(short)).toThrow(/expected 86 rows/);
  });

  it("merges open water into runs", () => {
    const map = emptyMap();
    for (let c = MID - 3; c < MID + 3; c++) paint(map, "terrain", c, MID, "~");
    paint(map, "terrain", MID, MID + 1, "~");
    expect(waterRuns(map)).toEqual([
      { x0: -3, x1: 3, z0: 0, z1: 1 },
      { x0: 0, x1: 1, z0: 1, z1: 2 },
    ]);
  });

  describe("bridges", () => {
    /** A stream running north–south, with a bridge of `w` x `h` cells. */
    function bridged(w: number, h: number, degrees?: number, ch = "#") {
      let map = emptyMap();
      for (let r = MID - 6; r <= MID + 6; r++)
        for (let c = MID - 6; c <= MID + 6; c++)
          paint(map, "terrain", c, r, "~");
      for (let r = 0; r < h; r++)
        for (let c = 0; c < w; c++) paint(map, "objects", MID + c, MID + r, ch);
      if (degrees !== undefined) map = withTurn(map, MID, MID, degrees);
      return map;
    }

    it("runs a deck along its longer side, round its middle", () => {
      const [b] = bridgesOf(bridged(5, 2));
      expect(b.along).toBe("x");
      expect([b.length, b.width]).toEqual([5, 2]);
      expect(b.pivot).toEqual([2.5, 1]);
      expect(bridgesOf(bridged(2, 5))[0].along).toBe("z");
    });

    it("lets you onto the deck, and stands water back from its sides", () => {
      const map = bridged(5, 1);
      expect(onBridge(map, 2.5, 0.5)).toBe(true);
      expect(onBridge(map, 2.5, 1.2)).toBe(false);
      expect(onBridge(map, 2.5, 1.2, BRIDGE_CLEARANCE + 1)).toBe(true);
      const open = (x: number, z: number) =>
        waterRuns(map).some(
          (w) => x > w.x0 && x < w.x1 && z > w.z0 && z < w.z1,
        );
      expect(open(2.6, 0.5)).toBe(false);
      expect(open(2.6, 1 + BRIDGE_CLEARANCE / 2)).toBe(false);
      expect(open(2.6, 1 + BRIDGE_CLEARANCE + 0.1)).toBe(true);
      expect(open(-3, 0.5)).toBe(true);
    });

    it("turns with its anchor, and the passage turns with it", () => {
      const map = bridged(6, 1, 45);
      const [b] = bridgesOf(map);
      expect(b.turn).toBeCloseTo(Math.PI / 4);
      const [cx, cz] = b.pivot;
      // Along the deck's turned axis, there's a way across.
      const d = 2.4 * Math.SQRT1_2;
      const [ax, az] = [cx + d, cz - d];
      expect(onBridge(map, ax, az)).toBe(true);
      expect(onBridge(map, cx + 2.4, cz)).toBe(false);
      const blocked = (x: number, z: number) =>
        waterRuns(map).some(
          (w) => x > w.x0 && x < w.x1 && z > w.z0 && z < w.z1,
        );
      expect(blocked(ax, az)).toBe(false);
      expect(blocked(cx + 2.4, cz)).toBe(true);
      expect(pruneTurns(map).turns).toEqual({ [`${MID},${MID}`]: 45 });
    });

    it("humps a brick bridge's roadway over the water", () => {
      const map = bridged(6, 2, undefined, "^");
      const [b] = bridgesOf(map);
      expect(b.kind).toBe("brick");
      const [cx, cz] = b.pivot;
      // Highest in the middle, level with the banks at either end, an
      // arch between.
      const crown = groundY(map, cx, cz);
      expect(crown).toBeCloseTo(0.66, 9);
      expect(groundY(map, cx - 3, cz)).toBeCloseTo(0, 9);
      expect(groundY(map, cx + 3, cz)).toBeCloseTo(0, 9);
      expect(groundY(map, cx + 1.5, cz)).toBeCloseTo(crown * 0.75, 9);
      // Right across the roadway: as far past its cells as the water lets
      // you stray, and no further.
      const edge = cz + 1 + BRIDGE_CLEARANCE;
      expect(groundY(map, cx, edge - 0.01)).toBeCloseTo(crown, 9);
      expect(groundY(map, cx, edge + 0.01)).toBe(0);
      // It's a bridge like any other: a way across, and no water under it.
      expect(onBridge(map, cx, cz)).toBe(true);
      expect(parseMap(JSON.parse(serializeMap(map))).objects).toEqual(
        map.objects,
      );
      // Turned, its arch turns with it.
      const turned = bridged(6, 1, 45, "^");
      const [tx, tz] = bridgesOf(turned)[0].pivot;
      const d = 1.5 * Math.SQRT1_2;
      expect(groundY(turned, tx + d, tz - d)).toBeCloseTo(crown * 0.75, 9);
      expect(groundY(turned, tx + 1.5, tz)).toBe(0);
    });

    it("keeps a footbridge level, and apart from a brick one beside it", () => {
      const map = bridged(6, 2);
      const [b] = bridgesOf(map);
      expect(b.kind).toBe("wood");
      expect(groundY(map, ...b.pivot)).toBe(0);
      for (let c = 0; c < 6; c++) paint(map, "objects", MID + c, MID + 2, "^");
      expect(bridgesOf(parseMap(map)).map((x) => [x.kind, x.width])).toEqual([
        ["wood", 2],
        ["brick", 1],
      ]);
    });

    it("can be painted over water, and moved over it", () => {
      const map = bridged(3, 1);
      expect(parseMap(JSON.parse(serializeMap(map))).objects).toEqual(
        map.objects,
      );
      expect(moveObjects(map, MID, MID, 1, 0)).not.toBeNull();
    });

    it("isn't ice", () => {
      const map = bridged(5, 1);
      expect(onIce(map, 2.5, 0.5, 1)).toBe(false);
      expect(onIce(map, 2.5, 3, 1)).toBe(true);
    });
  });

  describe("what stands on the water", () => {
    const AFLOAT = ["l", "r", "w", "d"];
    /** A pond, 13 cells across, in the middle. */
    function pond() {
      const map = emptyMap();
      for (let r = MID - 6; r <= MID + 6; r++)
        for (let c = MID - 6; c <= MID + 6; c++)
          paint(map, "terrain", c, r, "~");
      return map;
    }

    it("is kept in the file, on the water", () => {
      let map = pond();
      for (const [i, ch] of AFLOAT.entries())
        paint(map, "objects", MID + i, MID, ch);
      for (const [i, ch] of [..."hyPafWtuni"].entries())
        paint(map, "objects", MID - 10 + i * 2, MID + 10, ch);
      map = withFacing(map, MID + 2, MID, 3);
      expect(parseMap(JSON.parse(serializeMap(map)))).toEqual(map);
    });

    it("isn't let ashore, nor what's ashore into the water", () => {
      for (const ch of AFLOAT) {
        const map = pond();
        paint(map, "objects", MID + 10, MID, ch);
        expect(() => parseMap(map)).toThrow(/only stands on water/);
      }
      for (const ch of "hyPafWtuniT") {
        const map = pond();
        paint(map, "objects", MID, MID, ch);
        expect(() => parseMap(map)).toThrow(/standing in water/);
      }
    });

    it("isn't let under a bridge, however it's turned", () => {
      const map = pond();
      for (let c = 0; c < 6; c++) paint(map, "objects", MID + c, MID, "#");
      // Clear of the bridge as painted, under it once it's turned upright.
      paint(map, "objects", MID + 3, MID + 2, "l");
      paint(map, "objects", MID - 4, MID, "d");
      expect(() => parseMap(map)).not.toThrow();
      expect(pruneAfloat(map)).toBe(map);
      const turned = withTurn(map, MID, MID, 90);
      expect(() => parseMap(turned)).toThrow(/under a bridge/);
      const cleared = pruneAfloat(turned);
      expect(() => parseMap(cleared)).not.toThrow();
      expect(cleared.objects[MID + 2][MID + 3]).toBe(".");
      expect(cleared.objects[MID][MID - 4]).toBe("d");
    });

    it("moves about on the water and nowhere else", () => {
      const map = pond();
      paint(map, "objects", MID, MID, "w");
      paint(map, "objects", MID + 10, MID, "f");
      expect(moveObjects(map, MID, MID, 2, 1)?.objects[MID + 1][MID + 2]).toBe(
        "w",
      );
      expect(moveObjects(map, MID, MID, 8, 0)).toBeNull();
      expect(moveObjects(map, MID + 10, MID, -8, 0)).toBeNull();
      expect(moveObjects(map, MID + 10, MID, 1, 0)).not.toBeNull();
    });
  });

  it("marks off-island cells with spaces", () => {
    const map = emptyMap();
    expect(map.terrain[0][0]).toBe(OFF);
    expect(map.terrain[MID][MID]).toBe(".");
  });

  it("builds one house per patch, split into rectangles", () => {
    const map = emptyMap();
    // An L: a 3×2 block with a 1×2 wing below its west end…
    for (let r = 10; r < 12; r++) {
      for (let c = 20; c < 23; c++) paint(map, "objects", c, r, "H");
    }
    paint(map, "objects", 20, 12, "H");
    paint(map, "objects", 20, 13, "H");
    // …and a separate hut.
    paint(map, "objects", 60, 60, "H");

    const [l, hut] = buildingsOf(map);
    expect(l.rects).toEqual([
      { col: 20, row: 10, w: 3, h: 2, x0: -23, z0: -33 },
      { col: 20, row: 12, w: 1, h: 2, x0: -23, z0: -31 },
    ]);
    expect(hut.rects).toEqual([
      { col: 60, row: 60, w: 1, h: 1, x0: 17, z0: 17 },
    ]);
    // The L is north-west of town: its door faces south-east, and the
    // south side's middle is open ground (the wing is on the west end).
    expect(l.door?.side).toBe("s");
    // The hut is south-east: its door faces north or west.
    expect(["n", "w"]).toContain(hut.door?.side);
  });

  it("parses the new things", () => {
    const map = emptyMap();
    for (const [i, ch] of [
      "v",
      "*",
      "m",
      "H",
      "$",
      "C",
      "A",
      "@",
      "B",
      "I",
      "F",
    ].entries()) {
      paint(map, "objects", MID + i * 2, MID, ch);
    }
    expect(() => parseMap(map)).not.toThrow();
    const kinds = buildingsOf(parseMap(map)).map((b) => b.kind);
    expect(kinds).toContain("tower");
    expect(kinds).toContain("hall");
  });

  it("has the Tower on the home island, its door toward the plaza", () => {
    const towers = buildingsOf(parseMap(homeMap)).filter(
      (b) => b.kind === "tower",
    );
    expect(towers).toHaveLength(1);
    expect(towers[0].door?.side).toBe("s");
    // Its old portal disc is gone.
    expect(homeMap.portals).not.toHaveProperty("56,5");
  });

  it("has one Town Hall, by far the biggest building in Town", () => {
    const halls = buildingsOf(HOME_MAP).filter((b) => b.kind === "hall");
    expect(halls).toHaveLength(1);
    const [hall] = halls;
    expect(hall.door).not.toBeNull();
    const cells = (b: (typeof halls)[number]) =>
      b.rects.reduce((n, r) => n + r.w * r.h, 0);
    for (const b of buildingsOf(HOME_MAP)) {
      if (b !== hall) expect(cells(hall)).toBeGreaterThan(cells(b) * 2);
    }
  });
});

describe("laid paving", () => {
  /** Cobblestone `w` by `h` cells, from the island's middle (so from the
   * world's origin), laid turned `deg`. */
  const paved = (w: number, h: number, deg?: number) => {
    const map = emptyMap();
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) paint(map, "terrain", MID + c, MID + r, "c");
    }
    return deg === undefined ? map : withPaving(map, MID, MID, deg);
  };

  it("lies turned about its middle, not where it was painted", () => {
    const map = paved(6, 2, 45);
    const [p] = pavingsOf(map);
    expect(p.pivot).toEqual([3, 1]);
    // Its length now runs up and to the right (as a building's would).
    const d = 2.5 * Math.SQRT1_2;
    expect(groundBlend(map, 3 + d, 1 - d).cobble).toBeCloseTo(1, 9);
    expect(groundBlend(map, 3 + d, 1 - d).turn).toBeCloseTo(Math.PI / 4, 9);
    // The end of it as painted is grass again.
    expect(groundBlend(map, 5.5, 1)).toMatchObject({ cobble: 0, turn: 0 });
    expect(groundBlend(map, 5.5, 1).grass).toBeCloseTo(1, 9);
  });

  it("has straight edges: half paving all along them", () => {
    const map = paved(6, 2, 30);
    const [c, s] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    for (const t of [-2.4, -1.3, 0, 0.7, 2.4]) {
      // `t` along its long side, one cell out from its middle.
      const edge = groundBlend(map, 3 + t * c + s, 1 - t * s + c);
      expect(edge.cobble).toBeCloseTo(0.5, 9);
      expect(edge.grass).toBeCloseTo(0.5, 9);
    }
  });

  it("stays water where it's turned over some", () => {
    const map = paved(6, 2);
    for (let r = -4; r < 0; r++) {
      for (let c = 0; c < 6; c++) paint(map, "terrain", MID + c, MID + r, "~");
    }
    const d = 2.5 * Math.SQRT1_2;
    expect(groundBlend(withPaving(map, MID, MID, 45), 3 + d, 1 - d).wet).toBe(
      groundBlend(map, 3 + d, 1 - d).wet,
    );
  });

  it("is kept in the file, and forgotten once its first cell's painted away", () => {
    const map = paved(3, 3, -35);
    const back = parseMap(JSON.parse(serializeMap(map)));
    expect(back.paving).toEqual({ [`${MID},${MID}`]: -35 });
    expect(serializeMap(paved(3, 3))).not.toContain("paving");
    const gone = { ...map, terrain: [...map.terrain] };
    paint(gone, "terrain", MID, MID, ".");
    expect(prunePaving(gone).paving).toEqual({});
    expect(() => parseMap(JSON.parse(serializeMap(gone)))).toThrow(/paving/);
  });
});

describe("Pepper", () => {
  const [x, z] = HOME_MAP.spots.pepper;

  it("stands out of doors, on clear ground", () => {
    const [col, row] = cellAt(HOME_MAP, x, z);
    expect([".", "g", "c"]).toContain(HOME_MAP.terrain[row][col]);
    expect(HOME_MAP.objects[row][col]).toBe(".");
  });

  // Everywhere the app sends you to her it's "outside the Town Hall", and
  // at its warehouse "by the steps".
  it("stands by the Town Hall's steps", () => {
    const [hall] = buildingsOf(HOME_MAP).filter((b) => b.kind === "hall");
    const steps = hallPorch(hall);
    expect(Math.hypot(x - steps.x, z - steps.z)).toBeLessThan(8);
  });
});

describe("headlands", () => {
  /** Out toward the north-west corner of the grid. */
  const NW = { at: 315, width: 60, out: 5 };
  /** A point `r` from the middle on the bearing `deg`. */
  const toward = (deg: number, r: number): [number, number] => [
    Math.sin((deg * Math.PI) / 180) * r,
    -Math.cos((deg * Math.PI) / 180) * r,
  ];

  it("is land past the round edge, where it is and nowhere else", () => {
    const round = emptyMap(40);
    const map = withHeadlands(round, [NW]);
    const [col, row] = cellAt(map, ...toward(315, 23));
    expect(onIsland(round, col, row)).toBe(false);
    expect(onIsland(map, col, row)).toBe(true);
    expect(map.terrain[row][col]).toBe(".");
    // The other corners are as they were.
    for (const deg of [45, 135, 225]) {
      const [c, r] = cellAt(map, ...toward(deg, 23));
      expect(map.terrain[r][c]).toBe(OFF);
    }
    // You can walk out on it, as far short of its edge as anywhere.
    const walk = petWalkable(map);
    expect(walk(...toward(315, 21.5))).toBe(true);
    expect(walk(...toward(315, 22.5))).toBe(false);
    expect(walk(...toward(45, 17.5))).toBe(false);
    expect(headlandAt(map, ...toward(285, 1))).toBe(0);
    expect(parseMap(JSON.parse(serializeMap(map)))).toEqual(map);
  });

  it("takes what stood on it with it when it goes", () => {
    const round = emptyMap(40);
    const map = withHeadlands(round, [NW]);
    const [col, row] = cellAt(map, ...toward(315, 22));
    paint(map, "objects", col, row, "_");
    const gone = withHeadlands(withFacing(map, col, row, 3), []);
    expect(gone.objects).toEqual(round.objects);
    expect(gone.terrain).toEqual(round.terrain);
    expect(gone.facing).toEqual({});
    expect(gone.headlands).toBeUndefined();
  });

  it("only goes where the grid has room for it", () => {
    // Due north the round edge touches the grid's.
    const north = { ...emptyMap(40), headlands: [{ ...NW, at: 0 }] };
    expect(() => parseMap(north)).toThrow(/past the grid/);
    const room = { ...withHeadlands(emptyMap(40), [NW]), room: "dark" };
    expect(() => parseMap(room)).toThrow(/only an island/);
  });
});

describe("turned objects", () => {
  it("keeps turns through saving and loading", () => {
    let map = emptyMap();
    const mid = MAP_SIZE / 2;
    const line = map.objects[mid];
    map.objects[mid] = `${line.slice(0, mid)}R${line.slice(mid + 1)}`;
    map = withFacing(map, mid, mid, 3);
    const back = parseMap(JSON.parse(serializeMap(map)));
    expect(back.facing).toEqual({ [`${mid},${mid}`]: 3 });
    expect(facingAt(back, mid, mid)).toBeCloseTo((3 * Math.PI) / 4, 9);
    // Wrapping round: 8 is 0, -1 is 7.
    expect(withFacing(map, mid, mid, 8).facing?.[`${mid},${mid}`]).toBe(0);
    expect(withFacing(map, mid, mid, -1).facing?.[`${mid},${mid}`]).toBe(7);
  });

  it("forgets a turn when its object is painted away", () => {
    const mid = MAP_SIZE / 2;
    const map = withFacing(emptyMap(), mid, mid, 2);
    expect(pruneFacing(map).facing).toEqual({});
  });

  it("turns away a bad turn", () => {
    const map = { ...emptyMap(), facing: { "1,2,x": 9 } };
    expect(() => parseMap(JSON.parse(JSON.stringify(map)))).toThrow(/facing/);
  });

  it("leaves maps without turns as they were", () => {
    expect(serializeMap(emptyMap())).not.toContain("facing");
  });

  it("reads a version 1 file as the home island", () => {
    const { id, name, origin, version, ...rest } = emptyMap();
    const back = parseMap({ ...rest, version: 1 });
    expect(back).toMatchObject({ version: 2, id: "home", origin: [0, 0, 0] });
  });

  it("sizes each island by its own grid", () => {
    const small = emptyMap(36, "pond", "Pond");
    expect(islandRadius(small)).toBe(18);
    expect(worldRadius(small)).toBe(15);
    expect(small.terrain).toHaveLength(36);
    expect(cellCenter(small, 18, 18)).toEqual([0.5, 0.5]);
    expect(parseMap(JSON.parse(serializeMap(small)))).toEqual(small);
    const odd = { ...emptyMap(36, "pond", "x"), size: 35 };
    expect(() => parseMap(odd)).toThrow(/even/);
  });

  it("needs every portal to lead somewhere, and links only on portals", () => {
    const map = emptyMap(36, "pond", "Pond");
    paint(map, "objects", 18, 18, "O");
    expect(() => parseMap(map)).toThrow(/leads nowhere/);
    map.portals = { "18,18": { to: "home" } };
    const back = parseMap(JSON.parse(serializeMap(map)));
    expect(back.portals).toEqual({ "18,18": { to: "home" } });
    map.portals = { "18,18": { to: "home" }, "17,18": { to: "home" } };
    expect(() => parseMap(map)).toThrow(/no portal there/);
    map.portals = { "18,18": { to: "pond" } };
    expect(() => parseMap(map)).toThrow(/back to this island/);
  });

  it("links every committed island's portals to an island there is", () => {
    expect(() => checkLinks(TOWN_MAPS_LOCAL.values())).not.toThrow();
    const lost = emptyMap(36, "lost", "Lost");
    paint(lost, "objects", 18, 18, "O");
    lost.portals = { "18,18": { to: "nowhere" } };
    expect(() => checkLinks([lost])).toThrow(/no "nowhere"/);
  });

  it("wants one Sky dock each on Town and the Wilds, and none elsewhere", () => {
    const lost = emptyMap(36, "lost", "Lost");
    paint(lost, "objects", 18, 18, "X");
    expect(() => checkLinks([lost])).toThrow(/only Town and the Wilds/);
    const home = structuredClone(TOWN_MAPS_LOCAL.get("home") as TownMap);
    paint(home, "objects", 10, 40, "X");
    expect(() => checkLinks([home])).toThrow(/needs one Sky dock, has 2/);
  });
});

describe("committed maps", () => {
  it("are saved as the editor saves them", () => {
    const files = import.meta.glob<string>("./maps/*.json", {
      eager: true,
      query: "?raw",
      import: "default",
    });
    for (const text of Object.values(files)) {
      expect(serializeMap(parseMap(JSON.parse(text)))).toBe(text);
    }
    expect(Object.keys(files).length).toBeGreaterThan(1);
  });
});

describe("the Crystal", () => {
  // Listening XP and drops wait in it (see @herzies/shared crystal.ts), so
  // the Town without one strands them. "Q" is CRYSTAL in Crystal.tsx.
  it("stands in the Town exactly once", () => {
    const map = parseMap(homeMap);
    const count = map.objects.join("").split("Q").length - 1;
    expect(count).toBe(1);
  });
});

describe("the Void", () => {
  const map = parseMap(homeMap);
  const [x, z] = map.spots.void;

  it("hangs over open ground, with room to walk round it", () => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        expect(standable(map, x + dx, z + dz), `${dx}, ${dz}`).toBe(true);
      }
    }
  });

  // E opens whoever's nearest in talking distance: were anyone to stand
  // (or, Pip, wander) inside the Void's, half of its lawn would open them.
  it("has its lawn to itself", () => {
    const far = ([px, pz]: readonly number[]) => Math.hypot(px - x, pz - z);
    expect(far(map.spawn.at)).toBeGreaterThan(TALK_RANGE);
    for (const [kind, at] of Object.entries(map.spots)) {
      if (kind === "void") continue;
      const roams = ROAMERS[kind]?.radius ?? 0;
      expect(far(at), kind).toBeGreaterThan(TALK_RANGE + roams);
    }
    for (const at of map.spare) expect(far(at)).toBeGreaterThan(TALK_RANGE);
  });
});

describe("the Lil Prince", () => {
  const map = parseMap(homeMap);
  const [x, z] = map.spots.lil_prince;
  const far = ([px, pz]: readonly number[]) => Math.hypot(px - x, pz - z);

  // Talking wins over the Crystal: were its reach to overlap his talk
  // range, E by the Crystal would open him instead.
  it("stands clear of the Crystal", () => {
    const [{ x, z, reach }] = crystalsOf(map);
    expect(far([x, z])).toBeGreaterThan(TALK_RANGE + reach);
  });

  it("stands on open ground, with room round him", () => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        expect(standable(map, x + dx, z + dz)).toBe(true);
      }
    }
    // Nobody arrives in Town on top of him, and nobody else stands (or,
    // Pip, wanders) within talking distance of him.
    expect(far(map.spawn.at)).toBeGreaterThan(TALK_RANGE - 1);
    for (const [kind, at] of Object.entries(map.spots)) {
      if (kind === "lil_prince") continue;
      const roams = ROAMERS[kind]?.radius ?? 0;
      expect(far(at), kind).toBeGreaterThan(TALK_RANGE + 1 + roams);
    }
    for (const at of map.spare) {
      expect(far(at)).toBeGreaterThan(TALK_RANGE + 1);
    }
  });
});
