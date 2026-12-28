import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { CylinderCollider } from "@react-three/rapier";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useTutorial } from "../../lib/tutorial";
import { ambient } from "./ambient";
import { ATTUNE_CAST_MS, crystalCast, useAttuning } from "./attune";
import { useCastsShadows } from "./castsShadows";
import { reducedMotion } from "./combat/state";
import {
  clearGlassMaterial,
  crystalOrder,
  glassLampShadow,
  glassShadow,
} from "./crystalGlass";
import {
  crystalNow,
  diamondMaterial,
  haloMaterial,
  motesMaterial,
  ringMaterial,
  ringShows,
  shaftMaterial,
  stoneMaterial,
} from "./crystalLight";
import {
  CRYSTAL_GEOMETRY,
  HALO_GEOMETRY,
  SHARD_GEOMETRY,
} from "./crystalModel";
import {
  CAMP_SIZE,
  CRYSTAL_HALF,
  CRYSTAL_Y,
  DIAMONDS,
  FOOT_R,
  GROWN,
  LIFTING,
  MOTE_GEOMETRY,
  PLINTH_GEOMETRY,
  RING_GEOMETRY,
  ROCK_GEOMETRY,
  ROCKS,
  SHAFT_GEOMETRY,
  TOWN_SIZE,
} from "./crystalMonument";
import {
  type CrystalCue,
  type CrystalMotion,
  crystalAfterglow,
  crystalFlash,
  crystalLightLevel,
  restingCrystal,
  stepCrystal,
} from "./crystalMotion";
import { crystalAlwaysShown, crystalLive, useCrystal } from "./crystalState";
import { homeMode } from "./homeMode";
import { cellCenter, groundY, objectAt, type TownMap } from "./map";

// The Crystal: Town's landmark, a tall crystal of clear cut glass floating
// over a plinth of rough stone, with small diamonds of the same cut circling
// it. Listening charges it (see @herzies/shared crystal.ts); walk up and press
// E to attune and take what it's holding. It is its own meter: it goes from
// dusty blue to glowing aqua, and the rocks round its foot lift off the ground
// one by one. A small one stands by the camp on the Wilds. Its shapes are
// crystalMonument.ts, its glass crystalGlass.ts, its light crystalLight.ts,
// how it moves crystalMotion.ts.

/** The map char for the Crystal ("quartz"). Painted with Q in the editor. */
export const CRYSTAL = "Q";

/** Where a Crystal stands, and how big it is there. */
export type CrystalSpot = {
  x: number;
  y: number;
  z: number;
  /** Times the size its shapes are made at (see crystalMonument.ts). */
  size: number;
  /** How far out from its middle you bump into it. */
  foot: number;
  /** How close you need to be to attune, from its middle. */
  reach: number;
  /** How high over the ground the crystal's middle floats, and how far its
   * tip is above that. */
  middle: number;
  half: number;
};

/** How far past the plinth it can be attuned from: a couple of steps, the
 * same for a big one and a small one. */
const STEPS_OUT = 1.64;

/** Every Crystal on the map. */
export function crystalsOf(map: TownMap): CrystalSpot[] {
  const size = map.id === "wilds" ? CAMP_SIZE : TOWN_SIZE;
  const foot = FOOT_R * size;
  const out: CrystalSpot[] = [];
  for (let row = 0; row < map.size; row++)
    for (let col = 0; col < map.size; col++) {
      if (objectAt(map, col, row) !== CRYSTAL) continue;
      const [x, z] = cellCenter(map, col, row);
      out.push({
        x,
        y: groundY(map, x, z),
        z,
        size,
        foot,
        reach: foot + STEPS_OUT,
        middle: CRYSTAL_Y * size,
        half: CRYSTAL_HALF * size,
      });
    }
  return out;
}

/** The Crystal within reach, nearest first (null: none). */
export function crystalNear(
  crystals: readonly CrystalSpot[],
  x: number,
  z: number,
): CrystalSpot | null {
  let best: CrystalSpot | null = null;
  let nearest = Number.POSITIVE_INFINITY;
  for (const c of crystals) {
    const d = Math.hypot(x - c.x, z - c.z);
    if (d < c.reach && d < nearest) {
      nearest = d;
      best = c;
    }
  }
  return best;
}

/** How far it sinks while dormant, its point down in the plinth's hollow. */
const DORMANT_SINK = 0.36;
/** Over the crystal's tip, where the "!" hangs: as far over a small one's,
 * being as big itself. */
const MARKER_UP = 0.6;
/** How strong the burst's light is with motion reduced: a glow, no flash. */
const GENTLE_BURST = 0.3;
/** The Town's Crystals share how they are: they show the same resonance. */
const motion = restingCrystal();
const cue: CrystalCue = {
  charge: 0,
  awake: false,
  burstAt: 0,
  now: 0,
  cast: null,
};

/** How strongly it lights the square at night (read by NightLights). */
export function crystalGlow(): number {
  return crystalLightLevel(motion);
}

/** How far in from where they lie the rocks hang, over the plinth's lowest
 * step: clear of whoever stands beside it. */
const HANG_IN = 0.45;
const place = new THREE.Matrix4();
const at = new THREE.Vector3();
const turned = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, "YXZ");
const size = new THREE.Vector3();

/** Puts the rocks where they are: lying round the foot, or hanging in the
 * air, one after another as it fills. */
function placeRocks(mesh: THREE.InstancedMesh, m: CrystalMotion): void {
  const charge = m.charge * m.awake;
  for (let i = 0; i < ROCKS.length; i++) {
    const { deg, out, size: s, yaw, lifts } = ROCKS[i];
    const up = lifts
      ? THREE.MathUtils.smoothstep(charge * LIFTING - lifts.turn, 0, 1)
      : 0;
    const a = THREE.MathUtils.degToRad(deg);
    const r = out - up * (HANG_IN - 0.3 * m.reach);
    const lying = s * 0.3;
    const hanging =
      (lifts?.to ?? 0) +
      0.07 * Math.sin(m.pulse * 0.6 + i * 2.1) +
      // Higher as the attune draws it all together.
      0.35 * Math.abs(m.reach);
    at.set(Math.sin(a) * r, lying + (hanging - lying) * up, Math.cos(a) * r);
    turned.setFromEuler(euler.set(0.5 * up, yaw, 0.35 * up));
    mesh.setMatrixAt(i, place.compose(at, turned, size.setScalar(s)));
  }
  mesh.instanceMatrix.needsUpdate = true;
}

/** Puts the diamonds round the crystal's middle: circling it, drawn in and
 * thrown out. */
function placeDiamonds(mesh: THREE.InstancedMesh, m: CrystalMotion): void {
  for (let i = 0; i < DIAMONDS.length; i++) {
    const d = DIAMONDS[i];
    const a = d.a + m.orbit * d.turns;
    const r = d.out + m.reach * d.gives;
    at.set(
      Math.sin(a) * r,
      d.y + 0.1 * Math.sin(m.pulse * 0.5 + i * 1.7) * m.awake,
      Math.cos(a) * r,
    );
    turned.setFromEuler(euler.set(0, a, d.tilt));
    mesh.setMatrixAt(i, place.compose(at, turned, size.setScalar(d.scale)));
  }
  mesh.instanceMatrix.needsUpdate = true;
}

function OneCrystal({
  spot,
  marked,
}: {
  spot: CrystalSpot;
  /** It has something for you (the tutorial's first attune): a "!" over
   * it, as over a visitor's head. */
  marked: boolean;
}) {
  const casts = useCastsShadows();
  const float = useRef<THREE.Group>(null);
  const crystal = useRef<THREE.Mesh>(null);
  const diamonds = useRef<THREE.InstancedMesh>(null);
  const rocks = useRef<THREE.InstancedMesh>(null);
  const shaft = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const marker = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const color = new THREE.Color();
    for (const [i, rock] of ROCKS.entries())
      rocks.current?.setColorAt(i, color.set(rock.color));
  }, []);
  useFrame(({ camera }) => {
    // The "!" goes with the world on the way Home, as a visitor's does.
    if (marker.current)
      marker.current.style.opacity = String(1 - homeMode.worldFade);
    if (homeMode.full) return;
    const m = motion;
    if (float.current)
      float.current.position.y =
        CRYSTAL_Y +
        Math.sin(m.pulse * 0.7) * 0.08 * m.awake -
        DORMANT_SINK * (1 - m.awake) +
        // Down a little as it gathers itself, and up as it goes off.
        m.reach * 0.12;
    if (crystal.current) {
      at.setFromMatrixPosition(crystal.current.matrixWorld);
      at.applyMatrix4(camera.matrixWorldInverse);
      crystal.current.renderOrder = crystalOrder(
        at.z > ambient.uPlayerView.value.z,
      );
      crystal.current.rotation.y = m.turn;
      const squeeze = GROWN * (1 + m.reach * 0.055);
      crystal.current.scale.set(squeeze, GROWN * (1 + m.reach * 0.03), squeeze);
    }
    if (diamonds.current) placeDiamonds(diamonds.current, m);
    if (rocks.current) placeRocks(rocks.current, m);
    if (shaft.current) shaft.current.visible = crystalNow.uBurst.value > 0;
    if (ring.current) ring.current.visible = ringShows(m.since);
  });
  return (
    <group position={[spot.x, spot.y, spot.z]} scale={spot.size}>
      <mesh
        geometry={PLINTH_GEOMETRY}
        material={stoneMaterial}
        castShadow={casts}
        receiveShadow
      />
      {/* Instanced things are culled by where they first stood: never here. */}
      <instancedMesh
        ref={rocks}
        args={[ROCK_GEOMETRY, stoneMaterial, ROCKS.length]}
        castShadow={casts}
        receiveShadow
        frustumCulled={false}
      />
      <group ref={float} position-y={CRYSTAL_Y}>
        <mesh
          ref={crystal}
          geometry={CRYSTAL_GEOMETRY}
          material={clearGlassMaterial}
          castShadow={casts}
          customDepthMaterial={glassShadow}
          customDistanceMaterial={glassLampShadow}
        />
        <instancedMesh
          ref={diamonds}
          args={[SHARD_GEOMETRY, diamondMaterial, DIAMONDS.length]}
          frustumCulled={false}
        />
        {/* Turned to the camera and spread by its shader. */}
        <mesh
          geometry={HALO_GEOMETRY}
          material={haloMaterial}
          frustumCulled={false}
        />
        <mesh
          ref={shaft}
          geometry={SHAFT_GEOMETRY}
          material={shaftMaterial}
          frustumCulled={false}
          visible={false}
        />
      </group>
      <points
        geometry={MOTE_GEOMETRY}
        material={motesMaterial}
        frustumCulled={false}
      />
      <mesh
        ref={ring}
        geometry={RING_GEOMETRY}
        material={ringMaterial}
        position-y={0.08}
        visible={false}
      />
      {marked && (
        <Html
          position={[0, CRYSTAL_Y + CRYSTAL_HALF + MARKER_UP / spot.size, 0]}
          center
          zIndexRange={[20, 0]}
        >
          <div
            ref={marker}
            role="img"
            aria-label="The Crystal is waiting for you"
            className="town-new-marker pointer-events-none font-bold leading-none"
          >
            !
          </div>
        </Html>
      )}
    </group>
  );
}

/**
 * Every Crystal on the map. Until the server turns the Crystal on it stands
 * dormant: no light in it, sunk down into its plinth, and nothing to press
 * E for (see TownCanvas). It's the middle of Town, so it's never not there.
 */
export function Crystals({ map }: { map: TownMap }) {
  const spots = useMemo(() => crystalsOf(map), [map]);
  const awake = useCrystal()?.enabled === true || crystalAlwaysShown;
  const attuning = useAttuning();
  const marked = useTutorial().step === "attune" && awake;
  useFrame((_, dt) => {
    if (homeMode.full || spots.length === 0) return;
    const now = performance.now();
    cue.charge = crystalLive.charge;
    cue.awake = awake;
    cue.burstAt = crystalLive.burstAt;
    cue.now = now / 1000;
    // Held drawn in from the cast's end till the server's answered.
    cue.cast = attuning
      ? Math.min(1, Math.max(0, (now - crystalCast.from) / ATTUNE_CAST_MS))
      : null;
    stepCrystal(motion, cue, dt);
    crystalNow.uCharge.value = motion.charge * motion.awake;
    crystalNow.uAwake.value = motion.awake;
    crystalNow.uPulse.value = motion.pulse;
    crystalNow.uRise.value = motion.rise;
    crystalNow.uReach.value = motion.reach;
    const afterglow = crystalAfterglow(motion.since);
    const strong = reducedMotion() ? GENTLE_BURST : 1;
    crystalNow.uGlass.value = Math.max(crystalNow.uCharge.value, afterglow);
    crystalNow.uFlash.value = crystalFlash(motion.since) * strong;
    crystalNow.uBurst.value = afterglow * strong;
    crystalNow.uSince.value = Math.min(motion.since, 1e3);
  });
  return (
    <>
      {spots.map((s) => (
        <OneCrystal key={`crystal${s.x},${s.z}`} spot={s} marked={marked} />
      ))}
    </>
  );
}

/** The plinth is solid; you attune from beside it. */
export function CrystalColliders({ map }: { map: TownMap }) {
  const spots = useMemo(() => crystalsOf(map), [map]);
  return (
    <>
      {spots.map((s) => (
        <CylinderCollider
          key={`crystal${s.x},${s.z}`}
          args={[1, s.foot]}
          position={[s.x, s.y + 1, s.z]}
        />
      ))}
    </>
  );
}
