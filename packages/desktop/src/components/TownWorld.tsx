import {
  type ActiveMultiplier,
  BOBOKU_KEY,
  type Equipped,
  type HerzieStats,
  hasPickupSpiritEquipped,
  type ItemUnit,
  isTownMapId,
  LIL_PRINCE_KEY,
  MADAS_KEY,
  TOWER_GUARD_KEY,
  VOID_KEY,
} from "@herzies/shared";
import {
  Component,
  type ErrorInfo,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { beatRecorder } from "../lib/beatRecorder";
import { type BeatStatus, musicBeat } from "../lib/musicBeat";
import { startupMark } from "../lib/startup";
import {
  skipTutorial,
  tutorialLine,
  useTutorial,
  withGuide,
} from "../lib/tutorial";
import { cn } from "../lib/utils";
import type { AppState, ChatMessage } from "../tauri-bridge";
import { NowPlayingBox } from "./NowPlayingBox";
import {
  observePlayerCard,
  PLAYER_CARD,
  PLAYER_CARD_TOWN,
  PLAYER_CARD_WIDTH,
  PLAYER_CARD_WIDTH_BIG,
  PlayerBars,
} from "./PlayerBars";
import { type EventCard, formatIn, isDown } from "./TownScene";
import { TownVitals } from "./TownVitals";
import { useAboardNear } from "./town/airship/frames";
import { SkyDockHud } from "./town/airship/SkyDockHud";
import { useAttuning } from "./town/attune";
import { BossHud, MusicBonus } from "./town/BossHud";
import { BossResults } from "./town/BossResults";
import { setCave } from "./town/cave";
import { useChatBubbles } from "./town/chatBubbles";
import { leaveCombat } from "./town/combat/Combat";
import { bossFight, resetBossFight, useBossFight } from "./town/combat/fight";
import { onLootLog, setSpiritIdle } from "./town/combat/lootFeed";
import { useBossResultsShown } from "./town/combat/results";
import { useCombat } from "./town/combat/state";
import { DuelHud } from "./town/duel/DuelHud";
import { drawn, useBpmShown, useFpsShown } from "./town/fps";
import { Hotbar } from "./town/Hotbar";
import { useHatch } from "./town/hatch";
import { homeMode, markWorldSettled } from "./town/homeMode";
import { useHotbarDrag } from "./town/hotbarDrop";
import { Key } from "./town/Key";
import { LocationTitle } from "./town/LocationTitle";
import type { TownMap } from "./town/map";
import { markMet } from "./town/met";
import { useTownNet, useTownNetVersion } from "./town/net/townNet";
import {
  mapById,
  spotsOf,
  type TownSpot,
  townLive,
  townSave,
  useTownMap,
} from "./town/runtime";
import { CastBar, SkillHud } from "./town/SkillHud";
import type { BenchPrompt } from "./town/TownCanvas";
import { useTuneSender } from "./town/tune";
import { WildsHud } from "./town/wilds/WildsHud";

// three.js, Rapier's WASM and friends: loaded the first time someone opens
// the Town, not at app start.
const TownCanvas = lazy(() =>
  import("./town/TownCanvas").then((town) => {
    startupMark("town-code");
    return town;
  }),
);

const spotKey = (card: EventCard) =>
  `${card.type}-${card.eventId ?? card.status}`;

/** Who stands only where a map gives them a spot of their own (never on a
 * spare one), and doesn't bring the visitors along with them. The Void
 * too: a hole in the sky isn't something to turn up wherever there's
 * room. */
const PINNED: ReadonlySet<string> = new Set([
  TOWER_GUARD_KEY,
  MADAS_KEY,
  VOID_KEY,
]);

/**
 * The Town as a place you walk around in third person: your own herzie on
 * a plaza, with each visitor standing at their spot. Walk up to someone in
 * town and press E (or click their name) to open their screen.
 */
export function TownWorld({
  chatMessages,
  cards,
  paused,
  hudHidden = paused,
  windowOpen = false,
  visitorOpen = false,
  onOpen,
  onOpenProfile,
  player,
  chatOverlay = false,
  expanded = false,
  musicPlaying = false,
  onLog,
  stats,
  profile,
  units = [],
  home = false,
  unhatched = false,
}: {
  /** Nobody's hatched yet (town/hatch): `player` is a stand-in nobody
   * sees, and nobody else is told it's here. */
  unhatched?: boolean;
  /** At Home: the world's seen from in front of your herzie, faded away
   * round it (see town/homeMode); its labels go with it. */
  home?: boolean;
  /** The bank's copies: how many of each hotbar item are left. */
  units?: readonly ItemUnit[];
  /** The player's herzie's stats: how hard its waves hit. */
  stats?: HerzieStats;
  /** Name, level and progress to the next level, for the card top left. */
  profile?: {
    friendCode?: string;
    name: string;
    level: number;
    progress: number;
    /** Total XP, for the exp bar's tooltip. */
    xp?: number;
    /** Active XP modifiers, by the exp bar (null: logged out). */
    multipliers?: ActiveMultiplier[] | null;
    /** The class's name ("Bard"), after the level. */
    classLabel?: string;
    /** The title it wears (titles.ts), over your herzie's name and on the
     * duel's cards (not on this card). */
    title?: string | null;
    /** What's playing, under the card. */
    nowPlaying?: AppState["nowPlaying"];
  };
  /** The chat, for lines over the speakers' heads. */
  chatMessages?: ChatMessage[];
  /** The chat floats over the bottom of the world: keep the prompt above
   * it. */
  chatOverlay?: boolean;
  /** The big window: a wider player card. */
  expanded?: boolean;
  cards: EventCard[];
  paused: boolean;
  /** The HUD (player card, hotbar, vitals, ...) is hidden. Defaults to
   * `paused`; the Town passes it apart so a world paused only because the
   * app lost focus keeps its HUD, as Home does. */
  hudHidden?: boolean;
  /** An overlay window (Herzie, Social, ...) is open over the Town. The
   * world keeps going, walking included; only the boss's end screen stops
   * taking every key, so typing reaches the window. */
  windowOpen?: boolean;
  /** A visitor's panel is open (EventsView): no E prompts under it. */
  visitorOpen?: boolean;
  onOpen: (openKey: string) => void;
  /** Another player's name was clicked: open their profile. */
  onOpenProfile?: (friendCode: string) => void;
  /** The player's own herzie. */
  player: { seed: string; stage: number; equipped?: Equipped | null };
  /** Music is playing: the herzie dances when it stands still. */
  musicPlaying?: boolean;
  /** A line for the activity log (loot picked up). */
  onLog?: (message: string) => void;
}) {
  useEffect(() => {
    townLive.music = musicPlaying;
  }, [musicPlaying]);
  // In the cave, music is a weapon: tell the room whether it's playing.
  useTuneSender(!!musicPlaying);
  // The cave's loot writes to the log like any other pickup.
  useEffect(() => onLootLog((message) => onLog?.(message)), [onLog]);
  const [near, setNear] = useState<TownSpot | null>(null);
  const endScreen = useBossResultsShown() !== null;
  const [bench, setBench] = useState<BenchPrompt | null>(null);
  const [portalTo, setPortalTo] = useState<TownMap | null>(null);
  const fighting = useCombat();
  const hotbarDrag = useHotbarDrag();
  const fpsShown = useFpsShown();
  const bpmShown = useBpmShown();
  // Everyone else with the Town open, on the same island.
  const net = useTownNet(!paused && !unhatched);
  useTownNetVersion(net);
  const bubbles = useChatBubbles(chatMessages, !paused);
  // The tutorial: a spirit at your herzie's side talks you through it.
  const tutorial = useTutorial();
  // There (unseen) from its herzie's hatching on, until its hole lets it
  // out (GuideEntrance): its shaders are compiled with the world's.
  const hatch = useHatch();
  const guided =
    tutorial.step !== null ||
    tutorial.arriving ||
    (hatch.phase !== "none" && !hatch.preview && !hatch.another);
  const attuning = useAttuning();
  // The Town tab is mounted (hidden) for the app's whole life, so wait for
  // it to be opened before loading the 3D world and starting a WebGL
  // context — then keep them.
  const [opened, setOpened] = useState(!paused);
  useEffect(() => {
    if (!paused) setOpened(true);
  }, [paused]);
  // The world's first frame is up.
  const onReady = useCallback(() => {
    startupMark("first-frame");
    // Home can now be shown in the world, rather than the app's stand-in.
    homeMode.setReady(true);
  }, []);

  // The visitors stand on islands with spots for them (home), not out in
  // the Tower or the cave.
  const map = useTownMap();
  // Everyone else on the island you're on (aboard a sky ship: that ship's
  // room, its shard the ship).
  useEffect(() => {
    if (isTownMapId(map.id))
      net.setMap(map.id, map.ship ? townSave.ship : undefined);
  }, [map.id, map.ship, net]);
  // Out of the boss room (or the Tower), the fight is forgotten.
  useEffect(() => {
    if (map.id !== "bossroom" && map.id !== "tower") resetBossFight();
  }, [map.id]);
  // No Home on an island you fight on.
  useEffect(() => {
    homeMode.setCombatMap(!!map.combat);
  }, [map.combat]);
  // The cave's door and sign follow the boss in the events.
  const bossCard = cards.find((c) => c.type === "boss_fight");

  const bossStatus = bossCard?.status;
  const bossAt = bossCard?.at;
  const bossDown = bossCard ? isDown(bossCard) : false;
  useEffect(() => {
    const at = bossAt ? new Date(bossAt).getTime() : Number.NaN;
    if (bossStatus === "live" && bossDown) setCave({ kind: "defeated" });
    else if (bossStatus === "live" && Number.isFinite(at))
      setCave({ kind: "open", endsAt: at });
    else if (bossStatus === "scheduled" && Number.isFinite(at))
      setCave({ kind: "soon", startsAt: at });
    else setCave({ kind: "sealed" });
  }, [bossStatus, bossAt, bossDown]);
  // Aboard a sky ship, the island it's nearest is the one drawn (see
  // TownCanvas), and its visitors with it: they're there before you step
  // ashore, not made the moment you do.
  const aboardNear = useAboardNear();
  const island = map.ship ? mapById(aboardNear) : map;
  const spots = useMemo<TownSpot[]>(() => {
    if (Object.keys(island.spots).length === 0) return [];
    const { spots: SPOTS, spare: SPARE_SPOTS } = spotsOf(island);
    // A map with visitors on it has a spot for one of them; the Tower
    // Guard's or Madas's alone (the Tower's door, the Wilds' camp) brings
    // only them.
    const visitorMap = Object.keys(island.spots).some((k) => !PINNED.has(k));
    let spare = 0;
    return (
      cards
        // The boss isn't in town: it's in its cave (see CaveTimer).
        .filter((c) => c.type !== "boss_fight")
        .filter((c) => c.type !== "treat_trader" || c.status !== "idle")
        // The Tower Guard and Madas stand only where a map gives them a
        // spot (the map editor): never on a spare one. Everyone else only
        // on a visitor map, and only with somewhere to stand.
        .filter((c) =>
          PINNED.has(c.type)
            ? !!SPOTS[c.type]
            : visitorMap && (!!SPOTS[c.type] || SPARE_SPOTS.length > 0),
        )
        .map((card) => {
          const live = card.status === "live";
          return {
            key: spotKey(card),
            card,
            at: SPOTS[card.type] ?? SPARE_SPOTS[spare++ % SPARE_SPOTS.length],
            standing: live && !isDown(card),
            status: live
              ? card.type === "boss_fight" && card.detail
                ? card.detail
                : card.at
                  ? `${formatIn(card.at)} left`
                  : "in town"
              : card.at
                ? `in ${formatIn(card.at)}`
                : "away",
          };
        })
    );
  }, [cards, island]);

  const coachLine = tutorialLine(tutorial, {
    home,
    crystalHere: map.id === "home",
    nearCrystal: bench === "attune",
    attuning,
    wearing:
      tutorial.item !== null &&
      Object.values(player.equipped ?? {}).includes(tutorial.item),
    teacherHere: LIL_PRINCE_KEY in map.spots,
    nearTeacher: near?.card.type === LIL_PRINCE_KEY,
    shopHere: BOBOKU_KEY in map.spots,
    nearShop: near?.card.type === BOBOKU_KEY,
  });
  const coach = useMemo(
    () => (coachLine ? { key: coachLine, text: coachLine, coach: true } : null),
    [coachLine],
  );

  const equippedKey = JSON.stringify(player.equipped ?? null);
  // Ground accessories (the boombox) belong to the herzie's Home, not to a
  // herzie out walking: they're in its model, but only shown at Home (see
  // HerzieModel.setAccessories). Everyone else sees it as the town ticket
  // has it, without them.
  // The guide is drawn at its side while it has something to say: only
  // here, so nobody else sees it and nothing's worn.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the look's content
  const look = useMemo(
    () => ({
      seed: player.seed,
      stage: player.stage,
      equipped: withGuide(player.equipped, guided) ?? undefined,
    }),
    [player.seed, player.stage, equippedKey, guided],
  );
  // ...and fetches nothing, unless there's a spirit worn under it that does.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the look's content
  useEffect(() => {
    setSpiritIdle(guided && !hasPickupSpiritEquipped(player.equipped));
    return () => setSpiritIdle(false);
  }, [guided, equippedKey]);
  // A new outfit: a fresh ticket carries it to everyone else (after a beat,
  // so the server has the change saved).
  // Stats too (stat points, an upgrade): the server rolls casts from them.
  const statsKey = stats ? JSON.stringify(stats) : "";
  const lookKey = `${player.seed}|${player.stage}|${equippedKey}|${statsKey}`;
  const firstLook = useRef(lookKey);
  useEffect(() => {
    if (firstLook.current === lookKey) return;
    firstLook.current = lookKey;
    const t = setTimeout(() => net.refreshLook(), 1_500);
    return () => clearTimeout(t);
  }, [lookKey, net]);

  const talkTo = near?.card.openKey;
  // Where the E prompts (talk, portal, bench) sit: as far above the hotbar
  // as the hotbar is above the chat (6px; the slots are 36px tall), or just
  // over the chat without the HUD.
  const promptAt = hudHidden
    ? chatOverlay
      ? "bottom-[calc(var(--dock-height,0px)+6px)]"
      : "bottom-3"
    : chatOverlay
      ? profile
        ? "bottom-[calc(var(--dock-height,0px)+48px)]"
        : "bottom-[calc(var(--dock-height,0px)+4.5rem+42px)]"
      : "bottom-[54px]";
  // The key for aim mode (anywhere in the Town): sat right on top of the
  // bars (or in the corner, without them), left of the hotbar — or over its
  // left end where the window's too narrow for both side by side (the
  // hotbar's 36px tall, 6px under it).
  const combatHint = !hudHidden ? (
    <div
      className={cn(
        // No box: the key chip, and the word over the world with a shadow.
        "pointer-events-none absolute z-30 flex items-center gap-2 text-[10px] text-white/80 max-[32rem]:mb-[42px]",
        profile
          ? "bottom-full left-0"
          : chatOverlay
            ? "bottom-[calc(var(--dock-height,0px)+4.5rem)] left-2"
            : "bottom-3 left-2",
      )}
    >
      <span>
        <Key>Tab</Key>{" "}
        <span className="[text-shadow:0_1px_2px_#000]">
          {fighting ? "roam" : "aim"}
        </span>
      </span>
    </div>
  ) : null;

  const hudFade = cn(
    "transition-opacity duration-300",
    endScreen && "pointer-events-none opacity-0",
  );

  return (
    <div
      className={cn(
        "town-world relative min-h-0 flex-1 overflow-hidden",
        // At Home the world's labels (names, chat over heads) fade with it;
        // only what's dropped around you keeps its name (globals.css).
        home && "town-home",
      )}
    >
      {net.status === "outdated" && hatch.phase === "none" ? (
        <div className="pointer-events-none absolute top-[calc(var(--hud-top,0px)+0.75rem)] right-3 z-30 rounded bg-black/50 px-1.5 py-0.5 text-[10px] text-white/70">
          Update Herzies to see other players
        </div>
      ) : null}
      {/* The HUD fades away while the boss's end screen is up, and back. */}
      <div className={hudFade}>
        {profile && !hudHidden ? (
          <>
            {/* Top left, a frosted card: name and level, then health and
                experience — as on Home, so nothing shifts between the two.
                Under it, 8px down and as wide, what's playing. The big
                window hangs its windows under both (observePlayerCard). */}
            <div
              ref={observePlayerCard}
              className={cn(
                "absolute top-[calc(var(--hud-top,0px)+0.75rem)] left-3 z-30 flex flex-col gap-2",
                expanded ? PLAYER_CARD_WIDTH_BIG : PLAYER_CARD_WIDTH,
              )}
            >
              <div className={cn(PLAYER_CARD, PLAYER_CARD_TOWN, "w-full")}>
                <div className="flex h-5 items-center">
                  <span className="block min-w-0 truncate text-ui-lg font-bold text-white">
                    {profile.name}
                  </span>
                </div>
                {/* The level (and class) on its own line, as on Home. */}
                <div className="my-0.5 text-[10px] leading-3 whitespace-nowrap text-white/70">
                  Lv. {profile.level}
                  {profile.classLabel && ` · ${profile.classLabel}`}
                </div>
                <PlayerBars
                  herzie={profile.friendCode}
                  level={profile.level}
                  progress={profile.progress}
                  xp={profile.xp}
                  className="mt-1.5 text-white/70"
                />
              </div>
              <NowPlayingBox
                nowPlaying={profile.nowPlaying ?? null}
                multipliers={profile.multipliers ?? null}
                tint={cn(PLAYER_CARD_TOWN, "backdrop-blur-md")}
              />
              {/* One stacked list under it: where you stand on the Wilds
                  and the Sky Dock's board first (they stay), then the
                  music bonus and your buffs (they come and go). */}
              <div className="pointer-events-none flex flex-col self-start">
                <WildsHud />
                <SkyDockHud />
                <MusicBonus />
                {!hudHidden ? <SkillHud stacked className="" /> : null}
              </div>
            </div>
            <div
              className={cn(
                // A zero-height line 6px above the chat (as far as the chat
                // is from the nav), or 12px above the window's bottom, 12px
                // in from each side, as the chat is: the aim
                // hint, the hotbar and the skills stand on it, flush with
                // its ends and centred.
                "pointer-events-none absolute inset-x-3 h-0",
                // Over open windows while something's carried to the
                // hotbar (hotbarDrop).
                hotbarDrag ? "z-[61]" : "z-30",
                chatOverlay
                  ? "bottom-[calc(var(--dock-height,0px)+6px)]"
                  : "bottom-3",
              )}
            >
              {combatHint}
              {!hudHidden ? (
                <Hotbar
                  units={units}
                  className="bottom-full left-1/2 -translate-x-1/2"
                />
              ) : null}
              {/* A skill being played: over the hotbar's middle, a gap
                  above it (the hotbar is 36px tall). */}
              {!hudHidden ? (
                <CastBar className="bottom-full left-1/2 mb-12 -translate-x-1/2" />
              ) : null}
            </div>
          </>
        ) : null}
        {profile ? null : combatHint}
        {profile || hudHidden ? null : (
          <Hotbar
            units={units}
            className={cn(
              "left-1/2 -translate-x-1/2",
              chatOverlay
                ? "bottom-[calc(var(--dock-height,0px)+4.5rem)]"
                : "bottom-3",
            )}
          />
        )}
        {profile || hudHidden ? null : (
          <CastBar
            className={cn(
              "left-1/2 -translate-x-1/2",
              chatOverlay
                ? "bottom-[calc(var(--dock-height,0px)+7.5rem)]"
                : "bottom-[3.75rem]",
            )}
          />
        )}
        {profile || hudHidden ? null : (
          <SkillHud
            className={
              chatOverlay
                ? "bottom-[calc(var(--dock-height,0px)+4.5rem)] right-2"
                : "bottom-3 right-2"
            }
          />
        )}
      </div>
      {(fpsShown || bpmShown) && opened && !hudHidden ? (
        <Meters fps={fpsShown} bpm={bpmShown} />
      ) : null}
      {opened && (
        <TownBoundary>
          <Suspense fallback={null}>
            <TownCanvas
              spots={spots}
              net={net}
              bubbles={bubbles}
              coach={coach}
              player={look}
              playerName={profile?.name}
              playerTitle={profile?.title}
              paused={paused}
              onOpen={onOpen}
              onOpenProfile={onOpenProfile}
              onNearChange={setNear}
              onBenchChange={setBench}
              onPortalChange={setPortalTo}
              onReady={onReady}
              stats={stats}
              homeDrops
            />
          </Suspense>
        </TownBoundary>
      )}
      {!hudHidden ? (
        <>
          <div className={hudFade}>
            <TownVitals inFight={!!map.combat} chatOverlay={chatOverlay} />
            <BossHud name={bossCard?.title ?? "The boss"} />
            {profile ? (
              <DuelHud me={{ name: profile.name, title: profile.title }} />
            ) : null}
            <LocationTitle />
          </div>
          <BossResults interactive={!windowOpen} />
        </>
      ) : null}

      {/* At Home nothing's in reach: the world's faded away round you. Nor
          with a visitor's panel open: you're already talking. */}
      {home || visitorOpen ? null : talkTo && near ? (
        <button
          type="button"
          onClick={() => {
            leaveCombat();
            markMet(near.card);
            onOpen(talkTo);
          }}
          className={cn(
            "absolute left-1/2 z-30 -translate-x-1/2 cursor-pointer whitespace-nowrap rounded border-0 bg-black/35 px-2.5 py-1 text-ui text-white backdrop-blur-md hover:bg-black/50",
            promptAt,
          )}
        >
          {near.card.prompt ?? `Talk to ${near.card.title}`}{" "}
          <span className="text-text-dim">[E]</span>
        </button>
      ) : portalTo ? (
        <button
          type="button"
          onClick={() => {
            // E's job, from the prompt (see Systems).
            townLive.benchPressed = true;
          }}
          className={cn(
            "absolute left-1/2 z-30 -translate-x-1/2 cursor-pointer whitespace-nowrap rounded border-0 bg-black/35 px-2.5 py-1 text-ui text-white backdrop-blur-md hover:bg-black/50",
            promptAt,
          )}
        >
          {portalTo.id === map.id
            ? "On to the next floor"
            : `${
                portalTo.id === "home"
                  ? "Back to "
                  : portalTo.room === "dark"
                    ? "Enter "
                    : "Enter the "
              }${portalTo.name}`}{" "}
          <span className="text-text-dim">[E]</span>
        </button>
      ) : bench ? (
        <button
          type="button"
          onClick={() => {
            townLive.benchPressed = true;
          }}
          className={cn(
            "absolute left-1/2 z-30 -translate-x-1/2 cursor-pointer whitespace-nowrap rounded border-0 bg-black/35 px-2.5 py-1 text-ui text-white backdrop-blur-md hover:bg-black/50",
            promptAt,
          )}
        >
          {typeof bench === "object"
            ? "herzie" in bench
              ? `Interact with ${bench.name}`
              : `Pick up ${bench.name}`
            : bench === "sit"
              ? "Sit down"
              : bench === "read"
                ? "Read the bulletin board"
                : bench === "attune"
                  ? "Attune to the Crystal"
                  : bench === "upgrade"
                    ? "Upgrade crystal"
                    : bench === "warehouse"
                      ? "Open warehouse"
                      : bench === "hunt"
                        ? "Talk to the Hunt Crystal"
                        : bench === "chest"
                          ? "Open the chest"
                          : "Stand up"}{" "}
          <span className="text-text-dim">[E]</span>
        </button>
      ) : null}
    </div>
  );
}

/**
 * The 3D world failing (no WebGL, Rapier's WASM not loading) takes only
 * itself down: Home keeps its own stand-in herzie (homeMode never turns
 * ready), and the Town says it couldn't load.
 */
class TownBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(
      "[town] the world failed to load",
      error,
      info.componentStack,
    );
    homeMode.setReady(false);
    // No world to finish the tutorial in (nor to say its lines).
    skipTutorial();
    // Nothing more to wait for: don't hold the loading screen.
    markWorldSettled();
  }
  render() {
    if (this.state.failed)
      return (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-ui text-text-dim">
          The Town couldn't load on this machine.
        </div>
      );
    return this.props.children;
  }
}

/** The meters switched on in Settings → Graphics, side by side: frames
 * drawn per second, and the music's tempo. Top right; in a raid the boss's
 * card has that corner, so they sit just left of it (the card's width,
 * BossHud's BOSS_CARD). A dev build has the beat recorder's buttons after
 * them: the row is held by its right edge, so there they stay put while
 * the meters change width. */
function Meters({ fps, bpm }: { fps: boolean; bpm: boolean }) {
  useBossFight();
  const bossCard = bossFight.on && !bossFight.tower;
  return (
    <div
      className={cn(
        "pointer-events-none absolute top-[calc(var(--hud-top,0px)+0.75rem)] z-30 flex gap-1.5 text-[10px] text-white/70 tabular-nums",
        bossCard
          ? "right-[calc(1.25rem+min(15rem,100%-174px-2.25rem))]"
          : "right-3",
      )}
    >
      {bpm && <Tempo />}
      {fps && <FrameRate />}
      {bpm && import.meta.env.DEV && <BeatRecording />}
    </div>
  );
}

const METER = "rounded bg-black/50 px-1.5 py-0.5";

/** Frames drawn per second, counted over each half second from the Town
 * canvas's own draws. */
function FrameRate() {
  const [fps, setFps] = useState<number | null>(null);
  useEffect(() => {
    let last = drawn.frames;
    let since = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      setFps(Math.round(((drawn.frames - last) * 1000) / (now - since)));
      last = drawn.frames;
      since = now;
    }, 500);
    return () => clearInterval(id);
  }, []);
  return fps === null ? null : <div className={METER}>{fps} fps</div>;
}

/** The tempo of the music playing, as the beat tracker hears it (see
 * lib/musicBeat), and how far its beat has been moved about over the last
 * 10 s ("±12 ms": the dance slides with it, the tempo reading right all the
 * while), with "off-beat" while it holds its beats against music heard on
 * the off-beats; until it has locked on, why not. Read each half second. */
function Tempo() {
  const [text, setText] = useState("");
  useEffect(() => {
    const read = () => {
      const beat = musicBeat.current;
      setText(
        beat && beat !== "none"
          ? `${Math.round(60000 / beat.ms)} bpm ±${Math.round(musicBeat.wanderMs)} ms${musicBeat.offbeat ? " · off-beat" : ""}`
          : (BEAT_STATUS[musicBeat.status] ?? "– bpm"),
      );
    };
    read();
    const id = setInterval(read, 500);
    return () => clearInterval(id);
  }, []);
  return <div className={METER}>{text}</div>;
}

/** Dev only: records what the beat tracker hears as a fixture for its tests
 * (lib/beatRecorder). ● starts, in a part with a beat to it; "beat ✓" is
 * clicked to "beat ✗" where the beat drops out to your ear, and back where
 * it returns; ■ stops and saves, and the ● then says under what name (or
 * why not). */
function BeatRecording() {
  /** Whether the beat's marked as there; null when not recording. */
  const [beat, setBeat] = useState<boolean | null>(null);
  const [said, setSaid] = useState("rec");
  const button = cn(METER, "pointer-events-auto cursor-pointer");
  if (beat === null)
    return (
      <button
        type="button"
        className={button}
        onClick={() => {
          beatRecorder.start();
          setBeat(true);
        }}
      >
        ● {said}
      </button>
    );
  return (
    <>
      <button
        type="button"
        className={button}
        onClick={() => {
          beatRecorder.mark(!beat);
          setBeat(!beat);
        }}
      >
        beat {beat ? "✓" : "✗"}
      </button>
      <button
        type="button"
        className={button}
        onClick={() => {
          setBeat(null);
          beatRecorder.stop().then(
            (name) => setSaid(`saved ${name}`),
            (e) => setSaid(e instanceof Error ? e.message : String(e)),
          );
        }}
      >
        ■
      </button>
    </>
  );
}

/** What the meter says without a beat. */
const BEAT_STATUS: Partial<Record<BeatStatus, string>> = {
  off: "bpm off",
  starting: "bpm …",
  silent: "bpm: silence",
  listening: "bpm: listening",
};
