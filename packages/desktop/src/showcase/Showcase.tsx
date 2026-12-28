import {
  BOBOKU_KEY,
  LIL_PRINCE_KEY,
  MADAS_KEY,
  MARKET_KEY,
  MEDEA_KEY,
  NAKATA_KEY,
  PEPPER_KEY,
  PIP_KEY,
  SKIPPER_KEY,
  TOUCH_GRASS_KEY,
  TOWER_GUARD_KEY,
  touchGrassName,
  VOID_KEY,
} from "@herzies/shared";
import { Canvas, useFrame } from "@react-three/fiber";
import { Physics } from "@react-three/rapier";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ambient } from "../components/town/ambient";
import { crystalsOf } from "../components/town/Crystal";
import type { Champions } from "../components/town/champion";
import { showCrystalAlways } from "../components/town/crystalState";
import { driftClouds } from "../components/town/depth";
import { groundY, SPOT_NAMES, type TownMap } from "../components/town/map";
import { Post } from "../components/town/Post";
import { SUPERSAMPLE, wholePixelDpr } from "../components/town/pixelSize";
import {
  HOME_MAP,
  spotsOf,
  type TownRuntime,
  TownRuntimeContext,
  type TownSpot,
} from "../components/town/runtime";
import { dayOfYear, groundOn } from "../components/town/Seasons";
import { Supersample } from "../components/town/Supersample";
import "../components/town/shadows";
import { useSteadyClock } from "../components/town/steadyClock";
import { Visitor } from "../components/town/Visitor";
import { World } from "../components/town/World";
import type { WatchConnection } from "./WatchConnection";
import { WatchedHerzies } from "./WatchedHerzies";

export type ShowcaseProps = {
  net: WatchConnection | null;
  champions?: Champions;
  /** Hold the camera still (prefers-reduced-motion). */
  still?: boolean;
  /** Skip ambient occlusion (small or slow screens). */
  lite?: boolean;
  /** Called once the world's built, before it's drawn. */
  onBuilt?: () => void;
  /** Called once the first frame is on screen. */
  onReady?: () => void;
};

/** A phone's screen is small: drawn at the app's scale its pixels come out
 * too coarse to make the herzies out, so it gets twice the resolution
 * (cheap there: no ambient occlusion). */
const PHONE_PIXEL_SCALE = 0.8;

// Nobody's listening here: the Crystal's lit all the same.
showCrystalAlways();

/** One lap around the Crystal, in seconds. */
const LAP_S = 120;
/** How far out the camera circles, how high, and how far above the
 * Crystal's foot it looks. */
const ORBIT_RADIUS = 30;
const ORBIT_HEIGHT = 24;
const LOOK_HEIGHT = 2.5;
/** How far past its foot the Crystal goes, its diamonds and all: what's
 * nearer the camera than that is in its way. */
const CRYSTAL_ROOM = 0.3;

/**
 * The home island for the website: the camera circling the Crystal for
 * ever, and whoever is in Town right now walking about. Nothing to steer,
 * nothing to bump into (see rapier-stub.ts).
 */
export function Showcase({
  net,
  champions,
  still,
  lite,
  onBuilt,
  onReady,
}: ShowcaseProps) {
  const runtime = useMemo<TownRuntime>(
    () => ({
      input: { current: null } as unknown as TownRuntime["input"],
      playerBody: null,
      playerSpeed: 0,
      playerFootSpread: 0,
      playerHerzie: null,
      playerRigidBody: null,
      cameraAzimuth: 0,
    }),
    [],
  );
  const hidden = usePageHidden();
  // Built, then drawn: a paint between, so the page can show the step
  // before the first frame (its shaders) holds everything up again.
  const [built, setBuilt] = useState(false);
  const build = useCallback(() => {
    onBuilt?.();
    return afterPaint(() => setBuilt(true));
  }, [onBuilt]);
  // The residents come once the first frame's on screen: they're a good
  // part of building it, and the Town is still fading in.
  const [drawn, setDrawn] = useState(false);
  const ready = useCallback(() => {
    setDrawn(true);
    onReady?.();
  }, [onReady]);
  // Supersampled (see pixelSize.ts): the orbiting camera never stops, so
  // distant things would flicker the whole time. Not on a phone, already
  // drawn at twice the resolution.
  const supersample = !lite;
  return (
    <Canvas
      dpr={
        wholePixelDpr(lite ? PHONE_PIXEL_SCALE : undefined) *
        (supersample ? SUPERSAMPLE : 1)
      }
      gl={{ antialias: false, powerPreference: "low-power" }}
      shadows="percentage"
      style={{ imageRendering: "pixelated" }}
      camera={{ fov: 50, near: 0.1, far: 400 }}
      frameloop={hidden || !built ? "never" : "always"}
    >
      <TownRuntimeContext.Provider value={runtime}>
        {/* The map's colliders want a physics world: in the website's build
            it's a stand-in that holds nothing (see rapier-stub.tsx). */}
        <Suspense fallback={null}>
          <Physics paused>
            {/* The other islands are only ever seen far off here; this one
                whole, with nobody on it for lamps to cast shadows round. */}
            <World
              map={HOME_MAP}
              champions={champions}
              coarseSky
              lampShadows={false}
              inTown={IN_TOWN}
            />
            <Built onBuilt={build} />
            {drawn &&
              residentSpots(HOME_MAP).map((s) => (
                <Visitor
                  key={s.key}
                  spot={s}
                  ground={groundY(HOME_MAP, s.at.x, s.at.z)}
                  map={HOME_MAP}
                  onOpen={noop}
                  bare
                />
              ))}
          </Physics>
        </Suspense>
        {net && <WatchedHerzies map={HOME_MAP} net={net} />}
        <Orbit still={still} />
        <Uniforms />
        <FirstFrame onReady={ready} />
        <Post ao={!lite} distort={false} />
        {supersample && <Supersample />}
      </TownRuntimeContext.Provider>
    </Canvas>
  );
}

/** The townsfolk who are always in Town (visitors come with events the site
 * doesn't know about). */
const RESIDENTS = [
  BOBOKU_KEY,
  MEDEA_KEY,
  MARKET_KEY,
  PIP_KEY,
  PEPPER_KEY,
  NAKATA_KEY,
  SKIPPER_KEY,
  MADAS_KEY,
  LIL_PRINCE_KEY,
  TOWER_GUARD_KEY,
  TOUCH_GRASS_KEY,
  VOID_KEY,
];

const IN_TOWN: ReadonlySet<string> = new Set(RESIDENTS);

const noop = () => {};

/** The residents, each at their spot on the map (any without one stays
 * away). */
function residentSpots(map: TownMap): TownSpot[] {
  const { spots } = spotsOf(map);
  return RESIDENTS.flatMap((type) => {
    const at = spots[type];
    if (!at) return [];
    return [
      {
        key: type,
        card: {
          type,
          // Grass goes by what's underfoot today: Snow in winter.
          title:
            type === TOUCH_GRASS_KEY
              ? touchGrassName(groundOn(dayOfYear()))
              : (SPOT_NAMES[type] ?? type),
          description: null,
          status: "live",
          at: null,
          openKey: null,
          eventId: `showcase-${type}`,
        },
        at,
        standing: true,
        status: "in town",
      },
    ];
  });
}

/** The middle of the orbit: the Crystal (the middle of town if there's
 * none), and how much room it takes up. */
function orbitCentre(): { x: number; y: number; z: number; room: number } {
  const [crystal] = crystalsOf(HOME_MAP);
  if (!crystal) return { x: 0, y: 0, z: 0, room: 0 };
  const { x, y, z, foot } = crystal;
  return { x, y, z, room: foot + CRYSTAL_ROOM };
}

function Orbit({ still }: { still?: boolean }) {
  const centre = useMemo(orbitCentre, []);
  const angle = useRef(Math.random() * Math.PI * 2);
  useFrame(({ camera, size }, dt) => {
    if (!still) angle.current += (Math.min(dt, 0.1) * Math.PI * 2) / LAP_S;
    const { x, y, z, room } = centre;
    // A tall, narrow screen (a phone) sees less across: back off a little,
    // but stay close enough for the herzies to read.
    const back = Math.min(1.1, Math.max(1, 1.3 / (size.width / size.height)));
    camera.position.set(
      x + Math.sin(angle.current) * ORBIT_RADIUS * back,
      y + ORBIT_HEIGHT * back,
      z + Math.cos(angle.current) * ORBIT_RADIUS * back,
    );
    camera.lookAt(x, y + LOOK_HEIGHT, z);
    camera.updateMatrixWorld();
    // Whatever stands between the camera and the Crystal turns see-through,
    // as it does in front of the player in the app (see `seeThrough`).
    const view = ambient.uPlayerView.value
      .set(x, y + LOOK_HEIGHT, z)
      .applyMatrix4(camera.matrixWorldInverse);
    view.setLength(view.length() - room);
  });
  return null;
}

/** The shared uniforms the wind, water and sky read (see ambient.ts), as
 * the Town's own frame loop sets them, on a clock that keeps on from where
 * it stopped when the tab's back in sight (see useSteadyClock). Nobody is
 * walking the grass aside. */
function Uniforms() {
  useSteadyClock();
  useFrame(({ clock }) => {
    ambient.uTime.value = clock.elapsedTime;
    ambient.uPlayer.value.set(1e4, 0, 1e4);
    driftClouds(clock.elapsedTime, ambient.uWindDir.value);
  }, -4);
  return null;
}

function FirstFrame({ onReady }: { onReady: () => void }) {
  const done = useRef(false);
  useFrame(() => {
    if (done.current) return;
    done.current = true;
    requestAnimationFrame(() => onReady());
  });
  return null;
}

/** Tells, once what comes before it is built, then hands on to whatever
 * `onBuilt` returns as its cancel. */
function Built({ onBuilt }: { onBuilt: () => () => void }) {
  useEffect(() => onBuilt(), [onBuilt]);
  return null;
}

/** Runs `fn` after the next paint (a frame, then a task after it), so what
 * was just shown is on screen before more work holds it up. Returns a
 * cancel. */
function afterPaint(fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(fn);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

/** Whether the tab is out of sight: no drawing then. */
function usePageHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return hidden;
}
