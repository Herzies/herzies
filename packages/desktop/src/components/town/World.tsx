import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { Dock } from "./airship/Dock";
import { Birds } from "./Birds";
import { Bunting } from "./Bunting";
import { Clouds } from "./Clouds";
import { CastsShadows } from "./castsShadows";
import { type Champions, useChampions } from "./champion";
import type { Hour } from "./DayCycle";
import { DayLight, type ShadowFocus } from "./DayLight";
import { HAZE_START } from "./depth";
import { Ground } from "./Ground";
import { DistantIslands, HomeIsland, SKY, Sky } from "./Islands";
import { NightLights } from "./Lamps";
import { islandRadius, islandReach, type TownMap } from "./map";
import { Particles } from "./Particles";
import { Props } from "./Props";
import { Weather } from "./Rain";
import { Room } from "./Room";
import { HOME_MAP, TOWN_MAPS_LOCAL } from "./runtime";
import type { Season } from "./Seasons";
import { TowerHall } from "./TowerHall";
import { TownHall } from "./TownHall";
import { compileUnseen } from "./vfx/warmup";
import { WEATHER_ON } from "./weather";

/** A room's air until DayLight sets it (the cave's: nearly black, a touch
 * of violet). */
const DARK_ROOM = "#09070e";

/** A fresh id per map object, so its colliders are rebuilt as a whole when
 * the map editor's preview changes the map. */
const mapIds = new WeakMap<TownMap, number>();
let nextMapId = 0;
export function mapId(map: TownMap): number {
  let id = mapIds.get(map);
  if (id === undefined) {
    id = nextMapId++;
    mapIds.set(map, id);
  }
  return id;
}

/**
 * The town as it looks: a floating island under an open sky, the other
 * islands you can visit floating where they are, made-up ones drifting in
 * the distance, light, and the island's top as the map paints it —
 * ground, water, bridges, plants, buildings and statues. (What you bump
 * into is MapColliders', in the physics.)
 *
 * The island you're on (`map`) is drawn at the origin; everything else in
 * the sky is moved by its `origin`. Aboard a sky ship, `map` is the island
 * the ship is nearest: drawn in full, the others as they look from afar.
 * Every island keeps its place in the tree (keyed by id) whichever is
 * nearest, so changing which costs a few small things, not a rebuild —
 * and no shaders: as many lamps cast shadows on every island (see
 * castersOn), and everything in the sky was compiled as it came up (see
 * Precompile).
 */
export function World({
  map = HOME_MAP,
  others,
  champions: given,
  hour,
  season,
  shadows,
  inTown,
  coarseSky = false,
  lampShadows = true,
  onCompiled,
}: {
  /** Show the world at this hour of the day (default: the local clock). */
  hour?: Hour;
  /** Show the world at this time of year (default: the calendar). */
  season?: Season;
  map?: TownMap;
  /** The other islands in the sky (default: every map there is; the map
   * editor passes its own). */
  others?: TownMap[];
  /** Who the statues show (default: each award's last winner, as the
   * server last said; see champion.ts). */
  champions?: Champions;
  /** Where the sun's shadows fall, frame by frame (default: all of the
   * island; see DayLight). Given, the light isn't remounted per island. */
  shadows?: ShadowFocus;
  /** Who's in town, as the map's `spots` calls them: a visitor's chimney
   * only smokes while they are (default: everyone is). */
  inTown?: ReadonlySet<string>;
  /** The other islands' ground built coarse: for a sky that's only ever
   * seen from far off (the website's), where it's a fraction of the
   * building and looks the same. */
  coarseSky?: boolean;
  /** The lamps nearest the player cast shadows at night. Not for a town
   * looked at whole, with nobody walking it (the website's): each is the
   * world drawn over again. */
  lampShadows?: boolean;
  /** Told once what's here has its shaders compiled, and can be drawn
   * without stopping for them (see Precompile). */
  onCompiled?: () => void;
}) {
  const live = useChampions();
  const champions = given ?? live;
  // Rooms (the boss's cave, the Tower's hall) aren't islands in anyone's
  // sky, nor are decks.
  const islands = useMemo(() => {
    if (map.room) return [map];
    const rest = (others ?? [...TOWN_MAPS_LOCAL.values()]).filter(
      (m) => m.id !== map.id && !m.room && !m.ship,
    );
    return [map, ...rest].sort((a, b) => (a.id < b.id ? -1 : 1));
  }, [map, others]);
  const [ox, oy, oz] = map.origin;
  if (map.room) {
    return (
      <>
        <color attach="background" args={[DARK_ROOM]} />
        <fog attach="fog" args={[DARK_ROOM, HAZE_START, 0]} />
        <DayLight
          key={map.id}
          hour={hour}
          season={season}
          room={map.room}
          radius={islandRadius(map)}
        />
        {/* The hall lays its own floor; the cave's is the map's gravel. */}
        {map.room === "tower" ? (
          <TowerHall map={map} />
        ) : (
          <>
            <Room map={map} />
            <Ground map={map} />
          </>
        )}
        <Props map={map} champions={champions} />
        <NightLights map={map} islands={islands} />
        <Particles map={map} />
        {/* (Not the light's key: they're side by side.) */}
        <Precompile key={`shaders:${map.id}`} onCompiled={onCompiled} />
      </>
    );
  }
  return (
    <>
      <color attach="background" args={[SKY.horizon]} />
      {/* The haze (see fog.ts): `far` is its thickness, set by DayLight. */}
      <fog attach="fog" args={[SKY.horizon, HAZE_START, 0]} />
      <Sky />
      {/* Keyed, unless told where to shadow: the sun's shadow box is fitted
          to the island once. */}
      <DayLight
        key={shadows ? "focused" : `${map.id}:${map.size}`}
        hour={hour}
        season={season}
        radius={islandReach(map)}
        focus={shadows}
      />
      <NightLights map={map} islands={islands} shadows={lampShadows} />
      <group position={[-ox, -oy, -oz]}>
        <DistantIslands
          avoid={islands.map((m) => ({
            at: m.origin,
            radius: islandRadius(m),
          }))}
        />
        <Clouds />
        {islands.map((m) => (
          <Island
            key={m.id}
            map={m}
            full={m.id === map.id}
            champions={champions}
            coarse={coarseSky}
            hour={hour}
            inTown={inTown}
          />
        ))}
      </group>
      <Precompile
        key={islands.map((m) => m.id).join()}
        onCompiled={onCompiled}
      />
    </>
  );
}

/** How long (ms) `onCompiled` waits on the compiling, at most. */
const COMPILE_MAX_MS = 5000;

/** Every material in the sky (or the room) compiled when it comes up — in
 * the background, where the GPU allows (compileAsync) — rather than each
 * the first time it's in view: everything's in the scene, but what's off
 * screen isn't drawn, so isn't compiled, until it's on screen. From a sky
 * ship, that was the other island's things, one stall after another on
 * the way over. On the second frame, once the first has set the lights
 * as they'll be (the lamps' shadows, at night: part of every shader);
 * again (keyed) for another sky. `onCompiled`: told, once, when they're
 * ready to draw with — or after COMPILE_MAX_MS, should one never say it
 * is: a launch draws nothing till then (see TownCanvas). */
function Precompile({ onCompiled }: { onCompiled?: () => void }) {
  const frames = useRef(0);
  useFrame(({ gl, scene, camera }) => {
    if (++frames.current !== 2) return;
    const was = gl.getRenderTarget();
    gl.setRenderTarget(OFFSCREEN);
    const compiled = gl.compileAsync(scene, camera);
    // And what isn't in the scene yet: effects, telegraphs, loot pillars.
    compileUnseen(gl, scene, camera);
    gl.setRenderTarget(was);
    if (!onCompiled) return;
    let told = false;
    const tell = () => {
      if (told) return;
      told = true;
      onCompiled();
    };
    compiled.then(tell);
    setTimeout(tell, COMPILE_MAX_MS);
  });
  return null;
}

/** Where Precompile draws, as it were: in the sky the scene's drawn into
 * Post's buffer, never straight to the screen, and a shader for a buffer
 * isn't the one for the screen (its colour space, its tone mapping). */
const OFFSCREEN = new THREE.WebGLRenderTarget(1, 1);

/** An island where it floats. `full`: the one you're on (or nearest),
 * with its life; else as seen across the sky — its rock, ground and what
 * stands on it, the little things left out, and its ground coarse until
 * the fine one's been built ahead (see Ground's `far`). */
function Island({
  map,
  full,
  champions,
  coarse,
  hour,
  inTown,
}: {
  map: TownMap;
  full: boolean;
  champions: Champions;
  /** Its ground built coarse when it's across the sky (see World). */
  coarse: boolean;
  /** The hour the World shows (see World): the Town Hall's clock tells it. */
  hour?: Hour;
  /** Who's in town (see World). */
  inTown?: ReadonlySet<string>;
}) {
  return (
    <CastsShadows.Provider value={full}>
      <group position={map.origin}>
        <HomeIsland radius={islandRadius(map)} headlands={map.headlands} />
        <Ground map={map} coarse={coarse && !full} far={!full} />
        <Props map={map} champions={champions} backdrop={!full} />
        <Dock map={map} />
        <Bunting map={map} far={!full} />
        {full && (
          <>
            <TownHall map={map} hour={hour} />
            <Birds map={map} />
            {WEATHER_ON && <Weather map={map} />}
            <Particles map={map} inTown={inTown} />
          </>
        )}
      </group>
    </CastsShadows.Provider>
  );
}
