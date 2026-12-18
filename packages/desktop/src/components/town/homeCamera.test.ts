import { VIEW_CAMERA_DISTANCE, VIEW_FRAME_HEIGHT } from "@herzies/shared/gl";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { HATCH } from "./hatch";
import {
  azimuthWithOnLeft,
  blendPose,
  type FramedMiddle,
  frameMiddle,
  type HomePose,
  homeAzimuth,
  homePose,
  lerpAngle,
} from "./homeCamera";
import { cellCenter, objectAt } from "./map";
import { HOME_MAP } from "./maps";

const pose = (): HomePose => ({
  position: new THREE.Vector3(),
  target: new THREE.Vector3(),
  fov: 0,
  pan: 0,
});

describe("homePose", () => {
  const center = new THREE.Vector3(3, 1.2, -4);
  const feet = new THREE.Vector3(3, 0, -4);
  const frame = { feetY: 400, viewHeight: 300, zoom: 1 };

  it("stands Home's distance from the herzie's middle, looking at it", () => {
    const p = homePose(center, feet, 0.5, frame, 380, 600, pose());
    expect(p.position.distanceTo(center)).toBeCloseTo(VIEW_CAMERA_DISTANCE, 5);
    expect(p.target.equals(center)).toBe(true);
  });

  it("draws the herzie as big as Home's box did, on any canvas", () => {
    for (const height of [520, 700, 900]) {
      const p = homePose(center, feet, 0, frame, 380, height, pose());
      // World units per px at the herzie's middle, on the canvas...
      const perPx =
        (2 *
          VIEW_CAMERA_DISTANCE *
          Math.tan(THREE.MathUtils.degToRad(p.fov / 2))) /
        height;
      // ...as in Home's box.
      expect(perPx).toBeCloseTo(VIEW_FRAME_HEIGHT / frame.viewHeight, 6);
    }
  });

  it("zooming out widens the lens", () => {
    const near = homePose(center, feet, 0, frame, 380, 600, pose());
    const far = homePose(
      center,
      feet,
      0,
      { ...frame, zoom: 0.8 },
      380,
      600,
      pose(),
    );
    expect(far.fov).toBeGreaterThan(near.fov);
  });

  it("pans so the feet land where Home stands them", () => {
    const p = homePose(center, feet, 1.1, frame, 380, 600, pose());
    const cam = new THREE.PerspectiveCamera(p.fov, 380 / 600, 0.05, 100);
    cam.position.copy(p.position);
    cam.lookAt(p.target);
    cam.setViewOffset(380, 600, 0, p.pan, 380, 600);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const y = ((1 - feet.clone().project(cam).y) / 2) * 600;
    expect(y).toBeCloseTo(frame.feetY, 3);
  });

  it("stands in front of the herzie", () => {
    const heading = 0.3;
    const p = homePose(
      center,
      feet,
      homeAzimuth(heading),
      frame,
      380,
      600,
      pose(),
    );
    const toCamera = p.position.clone().sub(center).setY(0).normalize();
    const forward = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
    expect(toCamera.dot(forward)).toBeGreaterThan(0.9);
  });
});

describe("frameMiddle", () => {
  const frame = { feetY: 451, viewHeight: 304, zoom: 1 };
  const feet = new THREE.Vector3(0, 0, 0);
  /** Where a hatching's hole is drawn (px down the canvas), framed on a
   * middle `height` over the feet. */
  function holeY(height: number): number {
    const p = homePose(
      new THREE.Vector3(0, height, 0),
      feet,
      0,
      frame,
      1024,
      728,
      pose(),
    );
    const cam = new THREE.PerspectiveCamera(p.fov, 1024 / 728, 0.1, 400);
    cam.position.copy(p.position);
    cam.lookAt(p.target);
    cam.setViewOffset(1024, 728, 0, p.pan, 1024, 728);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const hole = new THREE.Vector3(0, HATCH.height, -HATCH.back);
    return ((1 - hole.project(cam).y) / 2) * 728;
  }
  // A grown herzie's middle, and a hatchling's.
  const GROWN = 1.3;
  const SMALL = 0.5;

  it("keeps a hole where it is in the picture while the herzie under it is changed for another", () => {
    // Framed on each herzie's own middle, the hole would be drawn
    // somewhere else for the one let out than for the one taken in.
    expect(Math.abs(holeY(GROWN) - holeY(SMALL))).toBeGreaterThan(3);
    const m: FramedMiddle = { height: null, settling: false };
    const taken = holeY(frameMiddle(m, GROWN, true, 0.1));
    // In the hole, the herzie drawn becomes the small one.
    for (let i = 0; i < 120; i++)
      expect(holeY(frameMiddle(m, SMALL, true, 0.1))).toBe(taken);
  });

  it("goes to the new herzie's middle once the hole has closed, and follows a herzie's own at once otherwise", () => {
    const m: FramedMiddle = { height: null, settling: false };
    frameMiddle(m, GROWN, true, 0.1);
    frameMiddle(m, SMALL, true, 0.1);
    // Closed: on its way, not there in one frame.
    const first = frameMiddle(m, SMALL, false, 0.1);
    expect(first).toBeLessThan(GROWN);
    expect(first).toBeGreaterThan(SMALL);
    for (let i = 0; i < 120; i++) frameMiddle(m, SMALL, false, 0.1);
    expect(m).toEqual({ height: SMALL, settling: false });
    // No hole: a herzie that grows is framed as it is, the same frame.
    expect(frameMiddle(m, GROWN, false, 0.1)).toBe(GROWN);
  });
});

describe("blendPose", () => {
  it("swings round the herzie, never through it", () => {
    const center = new THREE.Vector3(0, 1, 0);
    const follow = new THREE.Vector3(0, 5, -12);
    const home = homePose(
      center,
      new THREE.Vector3(0, 0, 0),
      0,
      { feetY: 400, viewHeight: 300, zoom: 1 },
      380,
      600,
      pose(),
    );
    const at = new THREE.Vector3();
    const look = new THREE.Vector3();
    const closest = Math.min(VIEW_CAMERA_DISTANCE, follow.distanceTo(center));
    for (let i = 0; i <= 20; i++) {
      blendPose(center, follow, center, home, i / 20, at, look);
      expect(at.distanceTo(center)).toBeGreaterThan(closest - 1e-6);
    }
    blendPose(center, follow, center, home, 1, at, look);
    expect(at.distanceTo(home.position)).toBeLessThan(1e-6);
  });
});

describe("azimuthWithOnLeft", () => {
  // The Town's follow camera (CameraRig): its distance, tilt and lens.
  const ORBIT = 12;
  const POLAR = 1.2;
  const FOV = 55;

  /** Where `spot` lands across the picture (-1 the left edge, 1 the
   * right) for a camera orbiting `target` at `azimuth`. */
  function across(
    target: THREE.Vector3,
    spot: THREE.Vector3,
    azimuth: number,
    aspect: number,
  ): THREE.Vector3 {
    const cam = new THREE.PerspectiveCamera(FOV, aspect, 0.1, 400);
    cam.position.setFromSphericalCoords(ORBIT, POLAR, azimuth).add(target);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    return spot.clone().project(cam);
  }
  const lens = (aspect: number) =>
    Math.tan(THREE.MathUtils.degToRad(FOV) / 2) * aspect;

  it("puts the spot that far toward the left edge, wherever it is", () => {
    const target = new THREE.Vector3(4, 1, -2);
    for (const aspect of [380 / 548, 16 / 10]) {
      for (const bearing of [-2.5, -0.4, 0.9, 3]) {
        const spot = target
          .clone()
          .add(
            new THREE.Vector3(Math.sin(bearing) * 7, 0, Math.cos(bearing) * 7),
          );
        const azimuth = azimuthWithOnLeft(
          bearing,
          7,
          0.55,
          ORBIT,
          POLAR,
          lens(aspect),
        );
        const seen = across(target, spot, azimuth, aspect);
        expect(seen.x).toBeCloseTo(-0.55, 4);
        // In front of the camera, not behind it.
        expect(seen.z).toBeLessThan(1);
      }
    }
  });

  it("puts a spot too near for that square to the left", () => {
    const target = new THREE.Vector3(0, 1, 0);
    const spot = new THREE.Vector3(0, 1, 1.5);
    const azimuth = azimuthWithOnLeft(0, 1.5, 0.9, ORBIT, POLAR, lens(1.6));
    const seen = across(target, spot, azimuth, 1.6);
    expect(seen.x).toBeLessThan(-0.1);
    expect(seen.x).toBeGreaterThan(-0.9);
  });

  it("shows the Crystal on the left from where Home stands, small window and big", () => {
    const spawn = new THREE.Vector3(
      HOME_MAP.spawn.at[0],
      1,
      HOME_MAP.spawn.at[1],
    );
    let crystal: THREE.Vector3 | null = null;
    for (let row = 0; row < HOME_MAP.size; row++)
      for (let col = 0; col < HOME_MAP.size; col++) {
        if (objectAt(HOME_MAP, col, row) !== "Q") continue;
        const [x, z] = cellCenter(HOME_MAP, col, row);
        crystal = new THREE.Vector3(x, 1.75, z);
      }
    if (!crystal) throw new Error("Home has no Crystal");
    const dx = crystal.x - spawn.x;
    const dz = crystal.z - spawn.z;
    // Within CameraRig's reach for framing it.
    expect(Math.hypot(dx, dz)).toBeLessThan(14);
    for (const aspect of [380 / 548, 16 / 10]) {
      const azimuth = azimuthWithOnLeft(
        Math.atan2(dx, dz),
        Math.hypot(dx, dz),
        0.55,
        ORBIT,
        POLAR,
        lens(aspect),
      );
      const seen = across(spawn, crystal, azimuth, aspect);
      expect(seen.x).toBeGreaterThan(-0.75);
      expect(seen.x).toBeLessThan(-0.35);
      expect(Math.abs(seen.y)).toBeLessThan(0.8);
    }
  });
});

describe("lerpAngle", () => {
  it("goes the short way round", () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(0.1, -0.1, 0.5)).toBeCloseTo(0, 6);
  });
});
