import {
  type Ground,
  LIL_PRINCE_KEY,
  TOUCH_GRASS_KEY,
  touchGrassName,
  VOID_KEY,
} from "@herzies/shared";
import { HerzieModel, turnToward } from "@herzies/shared/gl";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import {
  CylinderCollider,
  type RapierRigidBody,
  RigidBody,
} from "@react-three/rapier";
import { useEffect, useMemo, useRef } from "react";
import {
  type Group,
  MathUtils,
  type Mesh,
  type MeshBasicMaterial,
  MeshLambertMaterial,
} from "three";
import { cn } from "../../lib/utils";
import { lookOf } from "../TownScene";
import { VISITOR_THEMES } from "../VisitorRowTheme";
import { ambient, inSeason, swayInWind } from "./ambient";
import { clothDetailAt } from "./clothDetail";
import { homeMode } from "./homeMode";
import { groundY, type TownMap } from "./map";
import { markMet, RESIDENTS, useMet } from "./met";
import { NAME_SHADOW, nameOpacity } from "./nameFade";
import {
  ROAMERS,
  type RoamState,
  roamHeading,
  standable,
  startRoam,
  stepRoam,
} from "./roam";
import { roseGeometry, roseSpot } from "./rose";
import { NOTICE_RANGE, type TownSpot, townSave } from "./runtime";
import { TheVoid, VOID_TOP } from "./TheVoid";
import { TOUCH_GRASS_FIGURES } from "./touchGrassModel";

/** The boss looms: drawn this much bigger than it's built (a stage-3
 * herzie is about its height otherwise). */
const BOSS_SCALE = 2.2;

/** How quickly a visitor turns to look at you, and back. */
const TURN_RATE = 6;
const MAX_TURN_SPEED = 5;

/** Their ring: how solid it is when shown, how quickly it fades in and out
 * (per second, eased), and how much smaller it starts as it comes. */
const RING_OPACITY = 0.85;
const RING_FADE = 8;
const RING_GROW_FROM = 0.85;

/** The Lil Prince's rose (rose.ts), and how it nods: how far (radians) and
 * how fast. */
const ROSE = roseGeometry();
const roseMaterial = new MeshLambertMaterial({
  vertexColors: true,
  flatShading: true,
});
const ROSE_NOD = 0.06;
const ROSE_NOD_RATE = 1.3;

/** Grass sways and parts round you as the lawn's tufts do, and takes the
 * season's tint; Snow is only snowed on. */
const TOUCH_GRASS_MATERIALS: Record<Ground, MeshLambertMaterial> = {
  grass: inSeason(
    swayInWind(
      new MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      { amount: 0.25, from: 0, bend: 1 },
    ),
    "grass",
  ),
  snow: inSeason(
    new MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  ),
};

/** Where each visitor stands now (a roamer moves), by spot key: what its
 * body (VisitorBody) follows. */
const standingAt = new Map<string, { x: number; y: number; z: number }>();

/**
 * A visitor's spot: while they're in town, the visitor themselves,
 * breathing, with their name over their head (which opens them). As you
 * come near they turn to look at you, and a ring in their colour fades in
 * round their feet at the same moment; it fades away as you go. Away,
 * there's nothing. A few residents (ROAMERS) wander round their spot and
 * dance now and then, the ring and name going with them. `bare` (the
 * website's Town, or seen from a sky ship) leaves out the ring, the name
 * and the "!". Two aren't herzies: Grass, and the Void (TheVoid), which
 * hangs over its spot with its name over it.
 *
 * What's seen is drawn outside the physics, so it's there from a ship
 * before you step ashore and stays put as you do; what you bump into is
 * VisitorBody, in the island's physics.
 */
export function Visitor({
  spot,
  ground = 0,
  map,
  onOpen,
  bare,
}: {
  spot: TownSpot;
  /** How high the ground is where they stand. */
  ground?: number;
  /** The island they're on: what a roamer walks over. */
  map?: TownMap;
  onOpen: (openKey: string) => void;
  /** Just the herzie: no ring, name or "!" (the website's Town). */
  bare?: boolean;
}) {
  const { card, at, standing, status } = spot;
  const live = card.status === "live";
  const theme = live ? VISITOR_THEMES[card.type] : undefined;
  const plaza = Math.atan2(-at.x, -at.z);
  const size = card.type === "boss_fight" ? BOSS_SCALE : 1;

  // Grass (or Snow) isn't a herzie: a clump of grass (a heap of snow)
  // stands there instead, not turning to look at anyone.
  const patch: Ground | null =
    standing && card.type === TOUCH_GRASS_KEY
      ? card.title === touchGrassName("snow")
        ? "snow"
        : "grass"
      : null;
  // Nor is the Void: a black hole hangs there.
  const isVoid = standing && card.type === VOID_KEY;
  // Keyed on who, not on the card object, which is rebuilt every render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  const herzie = useMemo(() => {
    if (!standing || card.type === TOUCH_GRASS_KEY || card.type === VOID_KEY)
      return null;
    const look = lookOf(card);
    const s = new HerzieModel(look, {
      seed: at.x * 7 + at.z * 3,
      lighting: ambient,
      armed: look.armed,
    });
    s.heading = plaza;
    s.root.position.set(at.x, ground, at.z);
    s.root.scale.setScalar(size);
    return s;
  }, [standing, card.type, card.eventId, ground]);
  useEffect(() => () => herzie?.dispose(), [herzie]);
  const shown = !!herzie || !!patch || isVoid;
  const height =
    herzie?.height ??
    (patch ? TOUCH_GRASS_FIGURES[patch].height : isVoid ? VOID_TOP : 0);
  useEffect(
    () => () => {
      standingAt.delete(spot.key);
    },
    [spot.key],
  );

  const roamer = map ? ROAMERS[card.type] : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh walk per herzie
  const roam = useMemo<RoamState | null>(
    () => (roamer && herzie ? startRoam(at) : null),
    [herzie, roamer, at.x, at.z],
  );
  const ok = useMemo(
    () => (map ? (x: number, z: number) => standable(map, x, z) : () => false),
    [map],
  );
  // The Lil Prince's rose grows beside him, wherever that is.
  const rose = useRef<Mesh>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on where he stands
  const roseAt = useMemo<[number, number, number] | null>(() => {
    if (card.type !== LIL_PRINCE_KEY) return null;
    const { x, z } = roseSpot(at, map);
    return [x, map ? groundY(map, x, z) : ground, z];
  }, [card.type, at.x, at.z, map, ground]);
  // What goes with them: the ring, the name, the "!".
  const follow = useRef<Group>(null);
  const ring = useRef<Mesh>(null);
  const ringShown = useRef(0);

  // The name fades in as you come near.
  const name = useRef<HTMLDivElement>(null);
  // The "!" goes with the world on the way Home, as names do.
  const marker = useRef<HTMLButtonElement>(null);
  useFrame(({ clock, camera }, dt) => {
    if (!shown) return;
    if (rose.current)
      rose.current.rotation.z =
        Math.sin(clock.elapsedTime * ROSE_NOD_RATE) * ROSE_NOD;
    let speed = 0;
    let y = ground;
    if (herzie && roam && roamer && map) {
      speed = stepRoam(roam, {
        home: at,
        radius: roamer.radius,
        player: townSave,
        ok,
        dt,
      });
      y = groundY(map, roam.at.x, roam.at.z);
      herzie.root.position.set(roam.at.x, y, roam.at.z);
      herzie.dancing = roam.dancing;
    }
    const here = roam?.at ?? at;
    const was = standingAt.get(spot.key);
    if (was) {
      was.x = here.x;
      was.y = y;
      was.z = here.z;
    } else standingAt.set(spot.key, { x: here.x, y, z: here.z });
    follow.current?.position.set(here.x, y, here.z);
    const dx = townSave.x - here.x;
    const dz = townSave.z - here.z;
    if (name.current) {
      const o = nameOpacity(Math.hypot(dx, dz));
      name.current.style.opacity = String(o);
      // Not there, so not clickable either.
      name.current.style.pointerEvents = o < 0.1 ? "none" : "";
    }
    if (marker.current) {
      const o = 1 - homeMode.worldFade;
      marker.current.style.opacity = String(o);
      marker.current.style.pointerEvents = o < 0.1 ? "none" : "";
    }
    // Walking: where they're going. Otherwise you, when you're near; a
    // roamer left alone stays facing however they ended up.
    const walking = roam ? roamHeading(roam) : null;
    const looking = walking === null && Math.hypot(dx, dz) < NOTICE_RANGE;
    // The ring comes as they look at you, and goes as you leave.
    if (ring.current) {
      const shown = MathUtils.damp(
        ringShown.current,
        looking ? 1 : 0,
        RING_FADE,
        dt,
      );
      ringShown.current = shown;
      const material = ring.current.material as MeshBasicMaterial;
      material.opacity = RING_OPACITY * shown;
      ring.current.visible = shown > 0.005;
      ring.current.scale.setScalar(
        RING_GROW_FROM + (1 - RING_GROW_FROM) * shown,
      );
    }
    if (!herzie) return;
    const target =
      walking ?? (looking ? Math.atan2(dx, dz) : roam ? herzie.heading : plaza);
    herzie.heading = turnToward(
      herzie.heading,
      target,
      TURN_RATE,
      MAX_TURN_SPEED,
      dt,
    );
    herzie.clothDetail = clothDetailAt(
      camera.position.distanceTo(herzie.root.position),
    );
    herzie.update(dt, speed);
  });

  const open = card.openKey;
  const Tag = open ? "button" : "div";
  // A visitor who's arrived and you haven't talked to yet: a "!" over their
  // head. The residents live here, so they never arrive — unless they have
  // something for you (card.notice: the Tower Guard owes you a reward).
  const met = useMet(card);
  const fresh =
    shown &&
    live &&
    !!open &&
    (card.notice ?? (!met && !RESIDENTS.has(card.type)));
  const talk = () => {
    if (!open) return;
    markMet(card);
    onOpen(open);
  };
  return (
    <>
      {herzie && <primitive object={herzie.root} />}
      {patch && (
        <mesh
          geometry={TOUCH_GRASS_FIGURES[patch].geometry}
          material={TOUCH_GRASS_MATERIALS[patch]}
          position={[at.x, ground, at.z]}
          castShadow
          receiveShadow
        />
      )}
      {isVoid && <TheVoid at={at} ground={ground} />}
      {herzie && roseAt && (
        <mesh
          ref={rose}
          geometry={ROSE}
          material={roseMaterial}
          position={roseAt}
        />
      )}
      <group ref={follow} position={[at.x, ground, at.z]}>
        {shown && !bare && (
          <mesh
            ref={ring}
            rotation-x={-Math.PI / 2}
            position={[0, 0.03, 0]}
            visible={false}
          >
            <ringGeometry args={[1.05 * size, 1.05 * size + 0.2, 40]} />
            <meshBasicMaterial
              color={theme?.accent ?? "#ffffff"}
              transparent
              opacity={0}
              depthWrite={false}
            />
          </mesh>
        )}
        {shown && !bare && (
          <Html
            position={[0, height * size + 0.5, 0]}
            center
            // Under the app's own overlays (chat, menus), not drei's default
            // of nearly the top of the stack.
            zIndexRange={[20, 0]}
          >
            <div ref={name} style={{ opacity: 0 }}>
              <Tag
                {...(open ? { type: "button" as const, onClick: talk } : {})}
                aria-label={`${card.title}: ${status}`}
                className={cn(
                  "whitespace-nowrap border-none bg-transparent p-0 text-[11px] font-medium leading-tight text-white",
                  open && "cursor-pointer hover:underline",
                )}
                style={{ textShadow: NAME_SHADOW }}
              >
                {card.title}
              </Tag>
            </div>
          </Html>
        )}
        {fresh && !bare && (
          <Html
            position={[0, height * size + 1.4, 0]}
            center
            zIndexRange={[20, 0]}
          >
            <button
              ref={marker}
              type="button"
              onClick={talk}
              aria-label={
                card.notice
                  ? `${card.title} has something for you`
                  : `${card.title} is new in town`
              }
              className="town-new-marker cursor-pointer border-none bg-transparent p-0 font-bold leading-none"
            >
              !
            </button>
          </Html>
        )}
      </group>
    </>
  );
}

/** A visitor you can bump into: a post where they stand (following a
 * roamer about), in the island's physics. Only while they're there. */
export function VisitorBody({
  spot,
  ground = 0,
}: {
  spot: TownSpot;
  ground?: number;
}) {
  const { card, at, standing } = spot;
  const roams = !!ROAMERS[card.type];
  const size = card.type === "boss_fight" ? BOSS_SCALE : 1;
  const body = useRef<RapierRigidBody>(null);
  useFrame(() => {
    const p = roams ? standingAt.get(spot.key) : undefined;
    if (p) body.current?.setNextKinematicTranslation(p);
  });
  if (!standing) return null;
  return (
    <RigidBody
      ref={body}
      type={roams ? "kinematicPosition" : "fixed"}
      colliders={false}
      position={[at.x, ground, at.z]}
    >
      <CylinderCollider args={[1, 0.9 * size]} position={[0, 1, 0]} />
    </RigidBody>
  );
}
