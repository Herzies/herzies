import { BOBOKU_KEY } from "@herzies/shared";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { bobokuFrontsOf, roofLightsOf, type ShopFront } from "./Buildings";
import {
  buildingsOf,
  emptyMap,
  groundY,
  MAP_SIZE,
  type TownMap,
  turned,
  withTurn,
} from "./map";
import { mapById } from "./maps";
import { shopSignBeam, shopSignBoards } from "./shopSignsGeometry";
import { SIGN_BEAM, SIGN_SWING, signsOn } from "./shopSignsPlan";

const MID = MAP_SIZE / 2;
/** How tall the tallest herzie is, hat and all. */
const HERZIE = 2.6;

/** A shop 8 by 8 with its middle at (x, z), and who stands two steps out from
 * its door, which looks toward the middle of town. */
function shopAt(x: number, z: number, who: string, degrees = 0): TownMap {
  const map = emptyMap();
  for (let r = MID + z - 4; r < MID + z + 4; r++) {
    const line = map.objects[r];
    const c = MID + x - 4;
    map.objects[r] = `${line.slice(0, c)}${"$".repeat(8)}${line.slice(c + 8)}`;
  }
  const [shop] = buildingsOf(map);
  const on = withTurn(map, ...shop.anchor, degrees);
  const [b] = buildingsOf(on);
  const [ox, oz] = [-Math.sign(x), -Math.sign(z)];
  return { ...on, spots: { [who]: turned(b, x + ox * 6, z + oz * 6) } };
}

/** Every corner of a front's signs, in the world, swung as far as they go. */
function corners(g: THREE.BufferGeometry, front: ShopFront, swing: number) {
  const at = g.attributes.position;
  const { hang } = g.attributes;
  return Array.from({ length: at.count }, (_, i) => {
    const p = new THREE.Vector3().fromBufferAttribute(at, i);
    if (hang) {
      const from = new THREE.Vector3().fromBufferAttribute(hang, i);
      p.sub(from)
        .applyAxisAngle(new THREE.Vector3(1, 0, 0), swing)
        .add(from);
    }
    return p
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), front.yaw)
      .add(new THREE.Vector3(front.x, front.y, front.z));
  });
}

function boardsOf(front: ShopFront): THREE.BufferGeometry {
  const boards = shopSignBoards(front);
  if (!boards) throw new Error("no signs on the shop");
  return boards;
}

describe("the signs on Boboku's shop", () => {
  it("hang on its front, whichever side that is and however it's turned", () => {
    for (const [x, z] of [
      [-20, 0],
      [20, 0],
      [0, -20],
      [0, 20],
    ]) {
      for (const degrees of [0, 35, -120]) {
        const map = shopAt(x, z, BOBOKU_KEY, degrees);
        const [front, ...rest] = bobokuFrontsOf(map);
        expect(rest).toEqual([]);
        expect(signsOn(front).map((s) => s.sign)).toEqual([
          "lute",
          "disc",
          "cymbal",
        ]);
        // The row's middle is straight out from the door, toward him.
        const box = new THREE.Box3().setFromPoints(
          corners(boardsOf(front), front, 0),
        );
        const mid = box.getCenter(new THREE.Vector3());
        const [bx, bz] = map.spots[BOBOKU_KEY];
        const out = 2 - SIGN_BEAM.out;
        expect(Math.hypot(mid.x - bx, mid.z - bz)).toBeCloseTo(out, 1);
      }
    }
  });

  it("are gone when somebody else keeps it, or nobody does", () => {
    expect(bobokuFrontsOf(shopAt(-20, 0, "medea"))).toEqual([]);
    const empty = { ...shopAt(-20, 0, BOBOKU_KEY), spots: {} };
    expect(bobokuFrontsOf(empty)).toEqual([]);
  });

  it("leave off the ones there's no room for, the lute last", () => {
    const front = (half: number) => ({ from: -half, to: half, windows: [] });
    expect(signsOn(front(4))).toHaveLength(3);
    expect(signsOn(front(2)).map((s) => s.sign)).toEqual(["lute"]);
    expect(signsOn(front(0.5))).toEqual([]);
    // A wall that only runs on to the right.
    expect(
      signsOn({ from: -1.5, to: 4, windows: [2.9] }).map((s) => s.sign),
    ).toEqual(["lute", "cymbal"]);
  });

  it("clear a herzie's hat, the wall and the fairy lights in Town", () => {
    const map = mapById("home");
    const [front] = bobokuFrontsOf(map);
    const [fx, fz] = [Math.sin(front.yaw), Math.cos(front.yaw)];
    const lights = roofLightsOf(map);
    const beam = shopSignBeam(front) as THREE.BufferGeometry;
    let top = 0;
    for (const p of corners(beam, front, 0)) top = Math.max(top, p.y);
    for (const swing of [-SIGN_SWING, SIGN_SWING]) {
      for (const p of corners(boardsOf(front), front, swing)) {
        expect(p.y - groundY(map, p.x, p.z)).toBeGreaterThan(HERZIE);
        const out = (p.x - front.x) * fx + (p.z - front.z) * fz;
        expect(out).toBeGreaterThan(0.2);
      }
    }
    for (const l of lights) {
      if (Math.hypot(l.x - front.x, l.z - front.z) > 5) continue;
      expect(l.y - top).toBeGreaterThan(0.1);
    }
  });
});
