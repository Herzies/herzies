import type {
  ActiveMultiplier,
  BossFightView,
  Equipped,
  GameEvent,
  ItemUnit,
} from "@herzies/shared";
import {
  BOBOKU_KEY,
  BOBOKU_NAME,
  CRYSTAL_KEY,
  getHerzieStats,
  getHerzieStatsFromUnits,
  getItem,
  type HerzieClass,
  RARITY_COLORS as ITEM_RARITY_COLORS,
  ItemTypeIcon,
  isVisitorType,
  LIL_PRINCE_KEY,
  LIL_PRINCE_NAME,
  MADAS_KEY,
  MADAS_NAME,
  MARKET_KEY,
  MARKET_NAME,
  type MarketStall,
  MEDEA_KEY,
  MEDEA_NAME,
  MERCHANT_NAME,
  NAKATA_KEY,
  NAKATA_NAME,
  needsClassChoice,
  PIP_KEY,
  PIP_NAME,
  SKIPPER_KEY,
  SKIPPER_NAME,
  type StatPoints,
  TOUCH_GRASS_KEY,
  TOWER_GUARD_KEY,
  TOWER_GUARD_NAME,
  TREAT_TRADER_NAME,
  touchGrassName,
  touchGrassPrompt,
  VISITORS,
  visitorName,
  withStatPoints,
} from "@herzies/shared";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { version as APP_VERSION } from "../../package.json";
import { usePoll } from "../hooks/usePoll";
import { useEscape } from "../lib/escapeStack";
import { HerzieStageContext, visitorHerzieStage } from "../lib/overlayStage";
import { useQuestBoard } from "../lib/quests";
import { startupMark } from "../lib/startup";
import { useTutorial } from "../lib/tutorial";
import { cn } from "../lib/utils";
import {
  type AppState,
  type ChatMessage,
  herzies,
  type TowerGuard,
  useWindowFocused,
  useWindowVisible,
} from "../tauri-bridge";
import { BackButton } from "./BackButton";
import { BossFightHelp, BossFightPanel, makeDebugBoss } from "./BossFightPanel";
import { BulletinPanel } from "./BulletinPanel";
import { CraftingPanel } from "./CraftingPanel";
import { CrystalPanel } from "./CrystalPanel";
import { HuntCrystalPanel } from "./HuntCrystalPanel";
import ItemInspectOverlay, {
  INSPECT_ORIGIN_ATTR,
  inspectOrigin,
} from "./ItemInspectOverlay";
import { LilPrincePanel } from "./LilPrincePanel";
import { List } from "./List";
import { LoadingSplash } from "./LoadingSplash";
import { MadasPanel } from "./MadasPanel";
import { MarketPanel } from "./MarketPanel";
import { MerchantPanel } from "./MerchantPanel";
import { NakataPanel } from "./NakataPanel";
import { OrphiezStage } from "./OrphiezStage";
import { PIP, QuestGiverPanel } from "./QuestGiverPanel";
import { SkipperPanel } from "./SkipperPanel";
import { TabButton } from "./TabButton";
import { TouchGrassPanel, useGround } from "./TouchGrassPanel";
import { TowerGuardPanel } from "./TowerGuardPanel";
import type { EventCard } from "./TownScene";
import { TownWorld } from "./TownWorld";
import { setWildsService, setWildsUpcoming } from "./town/airship/service";
import { BULLETIN_KEY } from "./town/Boards";
import { setTowerOpen } from "./town/gates";
import { CRAFTING_KEY } from "./town/wilds/craftingSpot";
import { HUNT_CRYSTAL_KEY } from "./town/wilds/huntCrystalSpot";
import { wildsFeed } from "./town/wildsFeed";
import { View } from "./View";
import { VisitorHelp } from "./VisitorHelp";
import { VISITOR_THEMES } from "./VisitorRowTheme";

function formatCountdown(endsAt: string): string {
  const ms = new Date(endsAt).getTime() - Date.now();
  if (ms <= 0) return "ended";
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  const h = hours % 24;
  if (days > 0) return `${days}d ${h}h left`;
  if (hours > 0) return `${hours}h left`;
  return "< 1h left";
}

function formatDuration(ms: number): string {
  if (ms <= 0) return "0m";
  const totalMinutes = Math.floor(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

function timeAgo(dateStr: string): string {
  const ms = Date.now() - new Date(dateStr).getTime();
  if (ms < 1000) return `${ms}ms ago`;
  const secs = Math.floor(ms / 1000);
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ${secs % 60}s ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h ago`;
}

type SongHuntConfig = {
  trackTitle: string;
  trackArtist: string;
  rewardItemId: string;
  maxClaims: number;
  hints: Array<{
    text: string;
    unlocksAt: string;
    unlocked: boolean;
    hasAudio?: boolean;
    playsRemaining?: number;
  }>;
  firstFinders: Array<{
    name: string;
    claimedAt: string;
  }>;
};

/** Where the events poll's last answer is kept between launches. */
const EVENTS_KEY = "herzies:events-active";

type ActiveEvents = Awaited<ReturnType<typeof herzies.fetchActiveEvents>>;

/**
 * The events poll's last answer, from the launch before: the Town opens
 * on who was in it then instead of waiting for the server (a cold
 * function, often behind a token refresh), and the poll's first answer
 * replaces it a moment later.
 *
 * Kept for one herzie (part of what an event holds is the player's own:
 * their finds, what they've bought) and one version of the app (what's
 * saved is whatever that version was sent). Events that have ended since
 * aren't brought back, nor those that were still to start and should have
 * by now: the poll says what became of them.
 */
function restoreEvents(who: string | undefined): ActiveEvents | null {
  try {
    const saved = JSON.parse(localStorage.getItem(EVENTS_KEY) ?? "null");
    if (!saved || saved.who !== who || saved.version !== APP_VERSION) {
      return null;
    }
    const { events, upcoming, week }: ActiveEvents = saved.active;
    const now = Date.now();
    return {
      events: events.filter((e) => new Date(e.endsAt).getTime() > now),
      upcoming: upcoming?.filter((e) => new Date(e.startsAt).getTime() > now),
      week,
    };
  } catch {
    return null;
  }
}

function saveEvents(who: string | undefined, active: ActiveEvents): void {
  try {
    localStorage.setItem(
      EVENTS_KEY,
      JSON.stringify({ who, version: APP_VERSION, active }),
    );
  } catch {
    // Storage full or switched off: the next launch waits for the server.
  }
}

const EVENTS_POLL_MS = 10_000;
/** ...and at Home, where the world's faded away and nobody's seen: just
 * often enough that the visitors are where they should be when you walk
 * out. */
const HOME_EVENTS_POLL_MS = 60_000;

/** How often Plutus's board is checked for sales while the Town's up: a sale
 * only lights his "!", so there's no hurry. */
const MARKET_POLL_MS = 5 * 60_000;

/** Fixture George for the Settings debug toggle. Not a real event, so any
 * buy is refused server-side — this is for looking, not shopping. */
const DEBUG_MERCHANT: GameEvent = {
  id: "debug-merchant",
  type: "merchant",
  title: MERCHANT_NAME,
  description: "He's got stuff. Good stuff.",
  active: true,
  startsAt: new Date(Date.now() - 3_600_000).toISOString(),
  endsAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  config: {
    stock: [
      {
        itemId: "cd",
        price: 25,
        perPlayerLimit: 3,
        totalStock: 40,
        remaining: 31,
        yourBought: 1,
      },
      {
        itemId: "spirit-orb",
        price: 900,
        perPlayerLimit: 1,
        totalStock: null,
        remaining: null,
        yourBought: 0,
      },
      {
        itemId: "headphones",
        price: 400,
        perPlayerLimit: null,
        totalStock: 5,
        remaining: 0,
        yourBought: 0,
      },
    ],
  },
};

/** Fixture Orphiez hunt for the Settings debug toggle, for when there is no
 * past hunt to replay (the server's "previous" is just the latest finished
 * event of any kind, so a recently beaten boss leaves no hunt). Not a real
 * event: nothing can be claimed from it. */
const DEBUG_HUNT: GameEvent = {
  id: "debug-song-hunt",
  type: "song_hunt",
  title: "Song Hunt",
  description: "Find the song.",
  active: true,
  startsAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  endsAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  config: {
    trackTitle: "Debug Track",
    trackArtist: "Debug Artist",
    rewardItemId: "cd",
    maxClaims: 10,
    hints: [
      {
        text: "It starts quietly.",
        unlocksAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      },
      {
        text: "You've heard it somewhere warm.",
        unlocksAt: new Date(Date.now() - 86_400_000).toISOString(),
      },
    ],
  },
};

/** Fixture Nandor for the Settings debug toggle, like DEBUG_MERCHANT. */
const DEBUG_TREAT_TRADER: GameEvent = {
  id: "debug-treat-trader",
  type: "treat_trader",
  title: TREAT_TRADER_NAME,
  description: "He wants your treats.",
  active: true,
  startsAt: new Date(Date.now() - 3_600_000).toISOString(),
  endsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
  config: {
    stock: [
      {
        itemId: "fangs",
        price: 20,
        perPlayerLimit: null,
        totalStock: null,
        remaining: null,
        yourBought: 0,
      },
      {
        itemId: "witch-hat",
        price: 50,
        perPlayerLimit: 1,
        totalStock: null,
        remaining: null,
        yourBought: 0,
      },
      {
        itemId: "blood-moon",
        price: 50,
        perPlayerLimit: 1,
        totalStock: 100,
        remaining: 0,
        yourBought: 0,
      },
    ],
  },
};

/** Limited visitors: only in Town while visiting or on the way, never as an
 * idle card. */
const LIMITED_TYPES = ["treat_trader"];

/** Who only talks (their name, themselves and what they say, nothing
 * else but the Lil Prince's one button): their panel in the big window
 * is only as tall as that. */
const TALK_ONLY = new Set<string>([
  NAKATA_KEY,
  MADAS_KEY,
  SKIPPER_KEY,
  LIL_PRINCE_KEY,
  HUNT_CRYSTAL_KEY,
  TOUCH_GRASS_KEY,
]);

/** List order of the visitors that always get a card in Town. */
const EVENT_TYPES: { type: string }[] = [
  { type: "boss_fight" },
  { type: "song_hunt" },
  { type: "merchant" },
];
/** "<name> <tagline>" reads as a sentence; the card shows the tagline under
 * the name, so it's capitalised there. */
const taglineOf = (type: string) => {
  const t = isVisitorType(type) ? VISITORS[type].tagline : "";
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : undefined;
};
const typeRank = (type: string) => {
  const i = EVENT_TYPES.findIndex((t) => t.type === type);
  return i === -1 ? EVENT_TYPES.length : i;
};

function EventsViewImpl({
  eventsTabVisible,
  homeShown = false,
  debugForceActive = false,
  debugForceBoss = false,
  debugForceMerchant = false,
  debugForceTreatTrader = false,
  onScreenChange,
  onEventsRunning,
  onLoaded,
  equipped,
  units = [],
  currency = 0,
  onLog,
  onChooseClass,
  rootKey = 0,
  openRequest = null,
  onSelectedChange,
  panelHost = null,
  playerSeed,
  playerStage,
  playerStatPoints,
  playerClass = null,
  playerProfile,
  musicPlaying = false,
  onOpenProfile,
  chatOverlay = false,
  chatMessages,
  windowOpen = false,
  expanded = false,
}: {
  /** An overlay window is open over the Town (see TownWorld). */
  windowOpen?: boolean;
  /** The Town's big window: a visitor opens in a panel top left, over the
   * world (still on screen and running), rather than in its place, so the
   * window stays big. */
  expanded?: boolean;
  /** Music is playing: the player's herzie dances in the Town, standing
   * still. */
  musicPlaying?: boolean;
  /** Another player in the Town was clicked: open their profile. */
  onOpenProfile?: (friendCode: string) => void;
  /** The app floats its chat over the bottom of the Town's world. */
  chatOverlay?: boolean;
  /** The chat, for lines over the speakers' heads in the Town. */
  chatMessages?: ChatMessage[];
  /** The player's herzie, walking around the Town. */
  playerSeed?: string;
  playerStage?: number;
  /** Its stat points, added to what its cards give. */
  playerStatPoints?: StatPoints;
  /** Its class (the Crafting Station makes only its instruments). */
  playerClass?: HerzieClass | null;
  /** Opens the class picker: the Lil Prince's "Choose your class". */
  onChooseClass: () => void;
  /** Name, level and progress to the next level, shown top left in the Town. */
  playerProfile?: {
    friendCode?: string;
    name: string;
    level: number;
    progress: number;
    xp?: number;
    multipliers?: ActiveMultiplier[] | null;
    classLabel?: string;
    title?: string | null;
    nowPlaying?: AppState["nowPlaying"];
  };
  /** Tab stays mounted but hidden; only poll while user is on Events. */
  eventsTabVisible: boolean;
  /** Home is on screen, shown in the Town's world (see town/homeMode): the
   * world runs under it, its HUD hidden. */
  homeShown?: boolean;
  /** Bumped when the Town tab is re-selected while already on it: back to
   * the visitor list. */
  rootKey?: number;
  /** Open this screen (the bulletin board, a visitor); `n` counts requests,
   * so asking again opens it again. */
  openRequest?: { key: string | null; n: number } | null;
  /** The open screen's key (the bulletin board, a visitor), or null. */
  onSelectedChange?: (key: string | null) => void;
  /** Where the visitor panel goes: outside the Town's view, so a visitor
   * (or the bulletin board) opens over Home as well. */
  panelHost?: HTMLElement | null;
  /** Debug: render the previous hunt as if it were live, to preview the active-event UI. */
  debugForceActive?: boolean;
  /** Debug: render a fixture boss, so the panel can be reviewed without a live one. */
  debugForceBoss?: boolean;
  /** Debug: a fixture Good ol' George visit (buying from it will fail). */
  debugForceMerchant?: boolean;
  /** Debug: a fixture Nandor the Treatless visit (buying from it will fail). */
  debugForceTreatTrader?: boolean;
  /** Which full-screen event view is open, so the app can recolour the
   * window (a live boss or Nandor blacks it out, George turns it gold) or,
   * for the 3D world, let it fill the window. */
  onScreenChange?: (screen: "boss" | "merchant" | "world" | null) => void;
  /** How many events are on (not the monthly Tower), for the app's Events
   * button: from this view's own poll, so the app needn't fetch them too. */
  onEventsRunning?: (running: number) => void;
  /** Told once who's in town is known: as the last launch left it, or as
   * the server answers (or fails to). The app's loading screen waits for
   * it, so nobody arrives in town after it's lifted. */
  onLoaded?: () => void;
  /** Current deck, used to show set progress in the reward preview. */
  equipped?: Equipped | null;
  /** Every owned copy, for George's "N owned" counts. */
  units?: readonly ItemUnit[];
  /** Player's coins, for George's buy buttons. */
  currency?: number;
  onLog?: (msg: string) => void;
}) {
  // The events as the last launch left them (restoreEvents): what the Town
  // opens on, until the poll's first answer.
  const [restored] = useState(() => restoreEvents(playerSeed));
  useEffect(() => {
    if (restored) startupMark("events-cached");
  }, [restored]);
  const [events, setEvents] = useState<GameEvent[]>(restored?.events ?? []);
  const [upcoming, setUpcoming] = useState<GameEvent[]>(
    restored?.upcoming ?? [],
  );
  const [week, setWeek] = useState<GameEvent[]>(restored?.week ?? []);
  // The Tower's door in Town is open while its event is on.
  const towerEnds = events.find((e) => e.type === "tower")?.endsAt;
  useEffect(() => {
    const at = towerEnds ? new Date(towerEnds).getTime() : Number.NaN;
    setTowerOpen(Number.isFinite(at) ? { endsAt: at } : null);
  }, [towerEnds]);
  /** Open card (see EventCard.key); null shows the list. */
  const [selected, setSelectedRaw] = useState<string | null>(null);
  /** Where Back goes from the open visitor: the bulletin board, when they
   * were opened from it. */
  const [returnTo, setReturnTo] = useState<string | null>(null);
  /** Open a screen (or none) outright: nothing to go back to. */
  const setSelected = useCallback((key: string | null) => {
    setSelectedRaw(key);
    setReturnTo(null);
  }, []);
  /** Open a visitor from the bulletin board: Back comes back to it. */
  const openFromBoard = useCallback((key: string) => {
    setSelectedRaw(key);
    setReturnTo(BULLETIN_KEY);
  }, []);
  /** Back (and Esc): to the board if they came from it, else out. */
  const goBack = () => {
    if (returnTo && selected !== returnTo) {
      setSelectedRaw(returnTo);
      setReturnTo(null);
    } else setSelected(null);
  };
  useEffect(() => {
    onSelectedChange?.(selected);
  }, [selected, onSelectedChange]);
  /** The Town on screen (as itself, or as Home), or a panel open over
   * Home: load and run. */
  const active = eventsTabVisible || homeShown || selected !== null;
  const [reloadKey, setReloadKey] = useState(0);

  const [previousEvent, setPreviousEvent] = useState<GameEvent | null>(null);
  const [nextHunt, setNextHunt] = useState<GameEvent | null>(null);
  const [activeLoaded, setActiveLoaded] = useState(false);
  const [previousLoaded, setPreviousLoaded] = useState(false);
  const [previousKey, setPreviousKey] = useState(0);
  const eventsIn = activeLoaded || restored !== null;
  useEffect(() => {
    if (eventsIn) onLoaded?.();
  }, [eventsIn, onLoaded]);
  const liveIdsRef = useRef<string | null>(null);
  // The sky ship runs while a Wilds event is on. Re-fed on every poll (each
  // brings fresh arrays), which is also what lets an ended service's last
  // run finish and the ship then lay up (see setWildsService) — but not
  // before the first answer: till then "none" is only not knowing.
  useEffect(() => {
    if (!activeLoaded) return;
    const { service, upcomingAt } = wildsFeed(events, upcoming);
    setWildsService(service);
    setWildsUpcoming(upcomingAt);
  }, [events, upcoming, activeLoaded]);

  const [inspectOverlay, setInspectOverlay] = useState<"item" | null>(null);

  // Re-selecting Town closes whichever visitor is open. Compared against the
  // last key rather than run on mount, so it only ever fires on a bump.
  const rootKeyRef = useRef(rootKey);
  useEffect(() => {
    if (rootKeyRef.current === rootKey) return;
    rootKeyRef.current = rootKey;
    setSelected(null);
    setInspectOverlay(null);
  }, [rootKey, setSelected]);
  useEffect(() => {
    if (!openRequest) return;
    setSelected(openRequest.key);
    setInspectOverlay(null);
  }, [openRequest, setSelected]);
  const [huntTab, setHuntTab] = useState<"clues" | "finders">("clues");
  const focused = useWindowFocused();
  const visible = useWindowVisible();

  // Leaving an NPC: Esc, or any key that would walk the herzie (WASD, the
  // arrows), takes you back out to the Town. Keys typed into a field (a
  // quantity, say) are left alone, and so are shortcuts.
  const leaving = selected !== null && eventsTabVisible && focused;
  useEffect(() => {
    if (!leaving) return;
    const LEAVE_KEYS = new Set([
      "Escape",
      "KeyW",
      "KeyA",
      "KeyS",
      "KeyD",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
    ]);
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || !LEAVE_KEYS.has(e.code)) return;
      // Escape already closed something on top (lib/escapeStack). Only
      // Escape: the walking keys come here already handled by the Town's
      // own input (it stops them scrolling), still running under the panel.
      if (e.code === "Escape" && e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable)
      )
        return;
      setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leaving, setSelected]);

  // Optimistic override of playsRemaining, keyed by hint index — updated
  // immediately from a play response so the button reflects the new count
  // without waiting for the next poll cycle.
  const [audioOverrides, setAudioOverrides] = useState<Record<number, number>>(
    {},
  );
  const [playingHint, setPlayingHint] = useState<number | null>(null);
  // Spans the actual playback, not just the fetch — set once audio starts,
  // cleared on end/pause/error, so the button stays disabled for as long as
  // the clip is audibly playing (not just while the request is in flight).
  const [activeAudioHint, setActiveAudioHint] = useState<number | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const playHintAudio = async (eventId: string, hintIndex: number) => {
    if (playingHint !== null || activeAudioHint !== null) return;
    setPlayingHint(hintIndex);
    setAudioError(null);
    try {
      const { url, playsRemaining } = await herzies.playHintAudio(
        eventId,
        hintIndex,
      );
      setAudioOverrides((prev) => ({ ...prev, [hintIndex]: playsRemaining }));
      if (audioRef.current) {
        audioRef.current.src = url;
        setActiveAudioHint(hintIndex);
        await audioRef.current.play();
      }
    } catch (e) {
      setAudioError(
        e instanceof Error ? e.message : "Couldn't play hint audio",
      );
      setActiveAudioHint(null);
    } finally {
      setPlayingHint(null);
    }
  };

  // Load when the tab is actually opened, and keep it fresh only while the
  // window is up. This view stays mounted when hidden, so it previously also
  // fetched once on mount — meaning every launch paid for these whether or
  // not the player ever opened Events, and opening the tab then immediately
  // re-fetched the same endpoints.
  /** The Town or a visitor on screen: kept fresh (not just Home). */
  const fastPoll = eventsTabVisible || selected !== null;
  // reloadKey is a trigger, not a value: George's stall bumps it after a buy.
  usePoll(
    (alive) =>
      herzies
        .fetchActiveEvents()
        .then((active) => {
          if (!alive()) return;
          // Fresh arrays every time, on purpose: each poll's re-render is
          // also what moves the cards' countdowns and the finders' "Ns ago".
          setEvents(active.events);
          setUpcoming(active.upcoming ?? []);
          setWeek(active.week ?? []);
          setActiveLoaded(true);
          startupMark("events");
          saveEvents(playerSeed, active);
          // A visit started or ended: the previous hunt / next hunt may have
          // moved too. The first load just records the set.
          const ids = active.events.map((e) => e.id).join(",");
          if (liveIdsRef.current !== null && liveIdsRef.current !== ids) {
            setPreviousKey((k) => k + 1);
          }
          liveIdsRef.current = ids;
        })
        .catch(() => {
          if (alive()) setActiveLoaded(true);
        }),
    {
      enabled: active,
      focused,
      everyMs: fastPoll ? EVENTS_POLL_MS : HOME_EVENTS_POLL_MS,
      key: String(reloadKey),
    },
  );

  // Not the monthly Tower: it's always on, so it would keep the button
  // sparkling all month. The Wilds do count: they're only on of an evening,
  // and the ships are worth a look while they fly.
  const running = events.filter((e) => e.type !== "tower").length;
  useEffect(() => {
    onEventsRunning?.(running);
  }, [running, onEventsRunning]);

  // /events/previous-hunt returns the last ended hunt *or* boss, whichever is
  // newer. While Orphiez is in town his card is live and never shows the last
  // hunt, so the call is only needed for the boss card's results — and not
  // even that while a boss is live too.
  const huntIsLive = events.some((e) => e.type === "song_hunt");
  const bossIsLive = events.some((e) => e.type === "boss_fight");
  const previousNeeded = !(huntIsLive && bossIsLive);

  // /events/previous-hunt (a slow Vercel route) only changes when a visit
  // ends or starts, so it isn't polled with the active events: it's fetched
  // when the tab opens and again when the poll sees the live set change.
  // Waits for the active events, which decide whether it's needed at all.
  // previousKey is a trigger, not a value.
  // biome-ignore lint/correctness/useExhaustiveDependencies: previousKey re-runs the fetch
  useEffect(() => {
    if (!active || !activeLoaded) return;
    if (!previousNeeded) {
      setPreviousLoaded(true);
      startupMark("previous-hunt");
      return;
    }
    let cancelled = false;
    herzies
      .fetchPreviousHunt()
      .then((previous) => {
        if (cancelled) return;
        setPreviousEvent(previous.events[0] ?? null);
        setNextHunt(previous.next);
        setPreviousLoaded(true);
        startupMark("previous-hunt");
      })
      .catch(() => {
        if (!cancelled) setPreviousLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [active, activeLoaded, previousNeeded, previousKey]);

  // The Tower Guard: who's climbing, and whether he owes you (his "!").
  // Fetched with the Town and again whenever his panel opens.
  const [towerGuard, setTowerGuard] = useState<TowerGuard | null>(null);
  const [guardKey, setGuardKey] = useState(0);
  const guardOpen = selected === TOWER_GUARD_KEY;
  // biome-ignore lint/correctness/useExhaustiveDependencies: guardKey and guardOpen re-run the fetch
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    herzies
      .fetchTowerGuard()
      .then((g) => {
        if (!cancelled) setTowerGuard(g);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active, guardKey, guardOpen]);

  // Pip's quests (and anyone else who gives them): one board, shared with
  // the Quests window. His "!" is a finished daily or weekly to turn in.
  const questBoard = useQuestBoard(active);
  const pipNotice = !!questBoard?.quests.some(
    (q) => q.giver === PIP_KEY && q.status === "complete",
  );

  // Boboku's "!" is up while the tutorial's guide is sending you to him
  // (lib/tutorial: a class picked, nothing to play it on yet), and gone as
  // you talk to him, bought from or not.
  const tutorial = useTutorial();
  const bobokuNotice = tutorial.step === "instrument" && !tutorial.shopping;

  // Grass, or Snow while there's snow on the ground.
  const ground = useGround();

  // Plutus's board: your listings, and what's waiting there (his "!").
  // Fetched with the Town, every few minutes while it's up, and whenever his
  // panel opens or closes.
  const [stall, setStall] = useState<MarketStall | null>(null);
  const [stallKey, setStallKey] = useState(0);
  const marketOpen = selected === MARKET_KEY;
  usePoll(
    (alive) =>
      herzies
        .marketMine()
        .then((m) => {
          if (alive()) setStall(m);
        })
        .catch(() => {}),
    {
      enabled: active,
      focused,
      everyMs: MARKET_POLL_MS,
      // A sale made or his panel opened or closed: fetch it again.
      key: `${stallKey}:${marketOpen}`,
    },
  );

  /** Someone who only talks: their panel's only as tall as what's in it. */
  const talkOnly = selected !== null && TALK_ONLY.has(selected);
  /** The player's herzie, as the Lil Prince sees it: what he says, and
   * whether he has a class to offer. */
  const herzie = {
    name: playerProfile?.name ?? "friend",
    level: playerProfile?.level ?? 1,
    stage: playerStage ?? 1,
    class: playerClass,
  };
  /** A visitor opened from the board: Back (not the panel's x) takes you
   * back to it, in either window. */
  const returning = returnTo !== null && selected !== returnTo;
  /** Closed with the panel's x, in either window: anyone but a visitor
   * opened from the board. */
  const screenClosable = selected !== null && !returning;

  // Tell the app what's on screen (see onScreenChange). Up here, above the
  // early returns, so the hook order never changes. The world, always: a
  // visitor opens on a panel over it, still played in, its HUD and the chat
  // up, in either window.
  useEffect(() => {
    onScreenChange?.("world");
  }, [onScreenChange]);

  const loading = !activeLoaded || !previousLoaded;

  const back = <BackButton colour="cyan" onClick={goBack} />;

  const previousHunt =
    previousEvent?.type === "song_hunt" ? previousEvent : null;
  const debugBoss = debugForceBoss ? makeDebugBoss() : undefined;
  const liveEvents = [
    ...events,
    ...(debugBoss ? [debugBoss] : []),
    ...(debugForceMerchant ? [DEBUG_MERCHANT] : []),
    ...(debugForceTreatTrader ? [DEBUG_TREAT_TRADER] : []),
  ];

  // The world stays mounted (hidden and paused) while a visitor's screen is
  // open: coming back is then instant, instead of rebuilding the whole 3D
  // Town (its WebGL context, physics, every herzie) behind a blank window.
  const world = (() => {
    const cards: EventCard[] = [];
    // Older servers don't send `upcoming`, so the hunt falls back to
    // /events/previous-hunt's `next`.
    const nextByType = new Map(upcoming.map((u) => [u.type, u]));
    if (nextHunt && !nextByType.has("song_hunt")) {
      nextByType.set("song_hunt", nextHunt);
    }
    const huntLive = debugForceActive ? (previousHunt ?? DEBUG_HUNT) : null;

    // Every known type always gets a card — live, scheduled, or idle — so the
    // list reads as "what the game has" rather than only what is on now.
    for (const { type } of EVENT_TYPES) {
      const live = liveEvents.filter((e) => e.type === type);
      if (type === "song_hunt" && live.length === 0 && huntLive) {
        live.push(huntLive);
      }
      for (const e of live) {
        const boss =
          e.type === "boss_fight"
            ? (e.config as unknown as BossFightView)
            : null;
        // In Town every event is a visitor, so the card is named for who's
        // here (the boss by its own name) with what they're up to under it.
        cards.push({
          type,
          title: visitorName(type, e.title),
          description: null,
          status: "live",
          at: e.endsAt,
          openKey: type === "song_hunt" ? "song_hunt" : e.id,
          eventId: e.id,
          detail: boss
            ? boss.killed
              ? "Defeated!"
              : `HP ${Math.round(boss.hp)} / ${Math.round(boss.maxHp)}`
            : taglineOf(type),
        });
      }
      if (live.length > 0) continue;

      const next = nextByType.get(type);
      // What the last one left behind: the hunt's answer, or a boss's results
      // for a few days after it went down (or got away).
      let previous: GameEvent | null = null;
      let previousDetail: string | undefined;
      if (type === "song_hunt" && previousHunt) {
        previous = previousHunt;
        previousDetail = "See the last song he was looking for";
      } else if (
        type === "boss_fight" &&
        previousEvent?.type === "boss_fight" &&
        Date.now() - new Date(previousEvent.endsAt).getTime() < 3 * 86_400_000
      ) {
        previous = previousEvent;
        const last = previousEvent.config as unknown as BossFightView;
        previousDetail = last.killed
          ? "Last boss was defeated — see results"
          : "Last boss got away";
      }

      cards.push({
        type,
        title: visitorName(type, next?.title ?? previous?.title),
        description: null,
        status: next ? "scheduled" : "idle",
        at: next?.startsAt ?? null,
        openKey: previous
          ? type === "song_hunt"
            ? "song_hunt"
            : previous.id
          : null,
        eventId: next?.id ?? previous?.id,
        detail:
          previousDetail ??
          (next
            ? "On the way to town"
            : type === "merchant"
              ? "Not in town. Keep an eye out!"
              : "No visit planned yet"),
      });
    }
    // Anything else live (e.g. a secret track) still gets a card. A limited
    // visitor (Nandor) opens his stall like George does.
    for (const e of liveEvents) {
      if (EVENT_TYPES.some((t) => t.type === e.type)) continue;
      // The Tower and the Wilds are places, not visitors: the Tower's door
      // opens and the sky ship flies instead, and the bulletin board lists
      // them.
      if (e.type === "tower" || e.type === "wilds") continue;
      const limited = LIMITED_TYPES.includes(e.type);
      cards.push({
        type: e.type,
        title: visitorName(e.type, e.title),
        description: limited
          ? null
          : (e.description ?? taglineOf(e.type) ?? null),
        status: "live",
        at: e.endsAt,
        openKey: limited ? e.id : null,
        eventId: e.id,
        detail: limited ? taglineOf(e.type) : undefined,
      });
    }
    // A limited visitor on the way, so players can save up for him.
    for (const type of LIMITED_TYPES) {
      const next = nextByType.get(type);
      if (!next || liveEvents.some((e) => e.type === type)) continue;
      cards.push({
        type,
        title: visitorName(type, next.title),
        description: null,
        status: "scheduled",
        at: next.startsAt,
        openKey: null,
        eventId: next.id,
        detail: "On the way to town",
      });
    }
    // Boboku is always in town: no event, no schedule.
    cards.push({
      type: BOBOKU_KEY,
      title: BOBOKU_NAME,
      description: null,
      status: "live",
      at: null,
      openKey: BOBOKU_KEY,
      detail: "Sells the basic instruments",
      notice: bobokuNotice,
    });
    // So is Medea.
    cards.push({
      type: MEDEA_KEY,
      title: MEDEA_NAME,
      description: null,
      status: "live",
      at: null,
      openKey: MEDEA_KEY,
      detail: "Sweets and potions",
    });
    // And Plutus, with his board. His "!" is for something to collect;
    // otherwise he wears the newcomer's one until you've talked to him.
    cards.push({
      type: MARKET_KEY,
      title: MARKET_NAME,
      description: null,
      status: "live",
      at: null,
      openKey: MARKET_KEY,
      detail: "Sells what players leave with her",
      notice:
        stall && (stall.coinsWaiting > 0 || stall.itemsWaiting > 0)
          ? true
          : undefined,
    });
    // And the Tower Guard, wherever a map gives him a spot.
    cards.push({
      type: TOWER_GUARD_KEY,
      title: TOWER_GUARD_NAME,
      description: null,
      status: "live",
      at: null,
      openKey: TOWER_GUARD_KEY,
      detail: "Doubts you",
      notice: !!towerGuard?.reward.eligible,
    });
    // And Pip, who hands out small daily quests.
    cards.push({
      type: PIP_KEY,
      title: PIP_NAME,
      description: null,
      status: "live",
      at: null,
      openKey: PIP_KEY,
      detail: "Wants to learn about music",
      notice: pipNotice || undefined,
    });
    // And Nakata, by the river, who talks to cats.
    cards.push({
      type: NAKATA_KEY,
      title: NAKATA_NAME,
      description: null,
      status: "live",
      at: null,
      openKey: NAKATA_KEY,
      detail: "Talks to cats",
    });
    // And Blåmann, on the pier by the Sky Dock, who skippers Sofia III.
    cards.push({
      type: SKIPPER_KEY,
      title: SKIPPER_NAME,
      description: null,
      status: "live",
      at: null,
      openKey: SKIPPER_KEY,
      detail: "Skippers Sofia III",
    });
    // And Madas, in the Wilds' safe camp, wherever a map gives him a spot.
    cards.push({
      type: MADAS_KEY,
      title: MADAS_NAME,
      description: null,
      status: "live",
      at: null,
      openKey: MADAS_KEY,
      detail: "Gone funny over gold",
    });
    // And the Lil Prince, on the plaza, who herzies pick their class
    // with: his "!" is up while there's one to pick.
    cards.push({
      type: LIL_PRINCE_KEY,
      title: LIL_PRINCE_NAME,
      description: null,
      status: "live",
      at: null,
      openKey: LIL_PRINCE_KEY,
      detail: "Has heard every instrument",
      notice: needsClassChoice(herzie),
    });
    // And Grass, on its lawn, named for what's underfoot: Snow in winter.
    // Each is its own arrival (eventId), so Snow wears the newcomer's "!"
    // the first winter, and the model is redrawn when the snow comes.
    cards.push({
      type: TOUCH_GRASS_KEY,
      title: touchGrassName(ground),
      description: null,
      status: "live",
      at: null,
      openKey: TOUCH_GRASS_KEY,
      eventId: ground,
      detail: "Thinks you should go outside",
      prompt: touchGrassPrompt(ground),
    });
    // Nearest in time first: what's on now, then what starts soonest, then
    // types with nothing on the calendar.
    const when = (c: EventCard) =>
      c.status === "live"
        ? 0
        : c.at
          ? new Date(c.at).getTime()
          : Number.POSITIVE_INFINITY;
    cards.sort(
      (a, b) => when(a) - when(b) || typeRank(a.type) - typeRank(b.type),
    );

    return (
      // No title: the world fills the window (see onScreenChange "world").
      <TownWorld
        onLog={onLog}
        chatMessages={chatMessages}
        chatOverlay={chatOverlay}
        expanded={expanded}
        cards={cards}
        musicPlaying={musicPlaying}
        paused={(!eventsTabVisible && !homeShown) || !visible}
        home={homeShown}
        // Losing focus freezes the world but leaves the HUD up.
        hudHidden={!eventsTabVisible}
        windowOpen={windowOpen || selected !== null}
        visitorOpen={selected !== null}
        onOpen={setSelected}
        onOpenProfile={onOpenProfile}
        player={{
          seed: playerSeed ?? "npc:townsfolk",
          stage: playerStage ?? 1,
          equipped,
        }}
        unhatched={playerSeed === undefined}
        profile={playerProfile}
        units={units}
        // Stat points on top: practice damage reads the full Sonic Power.
        stats={withStatPoints(
          units.length > 0
            ? getHerzieStatsFromUnits(units)
            : getHerzieStats(equipped),
          playerStatPoints,
          playerProfile?.level,
        )}
      />
    );
  })();

  const screen = (() => {
    if (selected === null) return null;
    // The board only needs the week: no waiting on the previous hunt.
    if (selected === BULLETIN_KEY && activeLoaded) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title="Bulletin board"
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
        >
          <BulletinPanel week={week} onOpen={openFromBoard} />
        </ScreenView>
      );
    }
    // A visitor's screen opened before its events are in. Over the Town it
    // reads as the app's loading screen does, so a launch straight into one
    // shows one label, not two; over Home there's no world to load, only
    // the events.
    if (loading)
      return (
        <LoadingSplash
          overlay
          label={eventsTabVisible ? "loading world" : "loading events"}
        />
      );

    const selectedEvent =
      liveEvents.find((e) => e.id === selected) ??
      (previousEvent?.id === selected ? previousEvent : undefined);

    if (selectedEvent?.type === "boss_fight") {
      return (
        <ScreenView
          closable={screenClosable}
          title="Boss Fight"
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
          action={<BossFightHelp event={selectedEvent} />}
        >
          <BossFightPanel
            event={selectedEvent}
            paused={!active || !visible}
            equipped={equipped}
          />
        </ScreenView>
      );
    }

    if (
      selectedEvent?.type === "merchant" ||
      selectedEvent?.type === "treat_trader"
    ) {
      const nandor = selectedEvent.type === "treat_trader";
      const colour = nandor ? "red" : "yellow";
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={nandor ? TREAT_TRADER_NAME : MERCHANT_NAME}
          colour={colour}
          childrenClassName="flex min-h-0 flex-col"
          backButton={<BackButton colour={colour} onClick={goBack} />}
          action={
            nandor ? (
              <span className="flex items-center gap-2">
                {formatCountdown(selectedEvent.endsAt)}
                <VisitorHelp
                  label={`What does ${TREAT_TRADER_NAME} want?`}
                  colour={VISITOR_THEMES.treat_trader.accent}
                  text="Collect treats by listening to music"
                />
              </span>
            ) : (
              formatCountdown(selectedEvent.endsAt)
            )
          }
        >
          <MerchantPanel
            event={selectedEvent}
            currency={currency}
            equipped={equipped}
            units={units}
            onBought={() => setReloadKey((k) => k + 1)}
            onLog={onLog}
            paused={!active || !visible}
          />
        </ScreenView>
      );
    }

    if (selected === TOWER_GUARD_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={TOWER_GUARD_NAME}
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <TowerGuardPanel
            guard={towerGuard}
            equipped={equipped}
            onClaimed={() => setGuardKey((k) => k + 1)}
            onLog={onLog}
            paused={!active || !visible}
          />
        </ScreenView>
      );
    }

    if (selected === NAKATA_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={NAKATA_NAME}
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <NakataPanel equipped={equipped} paused={!active || !visible} />
        </ScreenView>
      );
    }

    if (selected === TOUCH_GRASS_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={touchGrassName(ground)}
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <TouchGrassPanel ground={ground} paused={!active || !visible} />
        </ScreenView>
      );
    }

    if (selected === MADAS_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={MADAS_NAME}
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <MadasPanel paused={!active || !visible} />
        </ScreenView>
      );
    }

    if (selected === SKIPPER_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={SKIPPER_NAME}
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <SkipperPanel paused={!active || !visible} />
        </ScreenView>
      );
    }

    if (selected === LIL_PRINCE_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={LIL_PRINCE_NAME}
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <LilPrincePanel
            // A class just chosen: he starts over, with a word about it.
            key={herzie.class ?? ""}
            herzie={herzie}
            onChooseClass={onChooseClass}
            paused={!active || !visible}
          />
        </ScreenView>
      );
    }

    if (selected === CRYSTAL_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title="The Crystal"
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <CrystalPanel paused={!active || !visible} />
        </ScreenView>
      );
    }

    if (selected === CRAFTING_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title="The Crafting Station"
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <CraftingPanel
            units={units}
            herzieClass={playerClass}
            onLog={onLog}
          />
        </ScreenView>
      );
    }

    if (selected === HUNT_CRYSTAL_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title="The Hunt Crystal"
          colour="yellow"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <HuntCrystalPanel paused={!active || !visible} />
        </ScreenView>
      );
    }

    if (selected === PIP_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={PIP_NAME}
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <QuestGiverPanel
            giver={PIP}
            board={questBoard}
            onLog={onLog}
            paused={!active || !visible}
          />
        </ScreenView>
      );
    }

    if (selected === MARKET_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={MARKET_NAME}
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <MarketPanel
            stall={stall}
            currency={currency}
            equipped={equipped}
            units={units}
            onChanged={() => setStallKey((k) => k + 1)}
            onLog={onLog}
            paused={!active || !visible}
          />
        </ScreenView>
      );
    }

    if (selected === BOBOKU_KEY || selected === MEDEA_KEY) {
      return (
        <ScreenView
          closable={screenClosable}
          ownName
          title={selected === MEDEA_KEY ? MEDEA_NAME : BOBOKU_NAME}
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <MerchantPanel
            event={selected}
            currency={currency}
            equipped={equipped}
            units={units}
            onBought={() => {}}
            onLog={onLog}
            paused={!active || !visible}
          />
        </ScreenView>
      );
    }

    if (selected !== "song_hunt") {
      // The opened event ended between polls.
      return (
        <ScreenView
          closable={screenClosable}
          title="Town"
          colour="cyan"
          backButton={back}
        >
          <div className="flex h-full items-center justify-center text-center text-xs text-text-dim">
            They've left town.
          </div>
        </ScreenView>
      );
    }

    const hunt =
      events.find((e) => e.type === "song_hunt") ??
      (debugForceActive ? (previousHunt ?? DEBUG_HUNT) : undefined);
    const previousHuntConfig = previousHunt?.config as SongHuntConfig;
    const previousRewardItem = previousHuntConfig?.rewardItemId
      ? getItem(previousHuntConfig.rewardItemId)
      : undefined;
    const previousFinders = (previousHuntConfig?.firstFinders ?? [])
      .slice()
      .sort(
        (a, b) =>
          new Date(a.claimedAt).getTime() - new Date(b.claimedAt).getTime(),
      )
      .slice(0, 20);

    if (!hunt && (previousHunt || nextHunt)) {
      const nextStartsAt = nextHunt ? new Date(nextHunt.startsAt) : null;
      return (
        <ScreenView
          closable={screenClosable}
          title="Song Hunt"
          colour="cyan"
          childrenClassName="flex min-h-0 flex-col"
          backButton={back}
        >
          <div className="flex min-h-0 flex-1 flex-col">
            <div>
              <h2 className="text-ui-2xl mb-3 font-bold">
                {VISITORS.song_hunt.name}{" "}
                {nextStartsAt ? (
                  <span className="text-ui text-text-dim">
                    (
                    {Intl.DateTimeFormat("en-US", {
                      day: "numeric",
                      month: "short",
                    }).format(nextStartsAt)}
                    )
                  </span>
                ) : null}
              </h2>

              <div className="text-ui-lg">
                {nextStartsAt
                  ? `Arrives in town in ${formatStartsIn(nextStartsAt)}.`
                  : "Not in town, and no visit planned yet."}
              </div>
            </div>

            {previousHunt ? (
              <div className="mt-4 flex min-h-0 flex-1 flex-col border-t border-white/15 pt-4">
                <h2 className="text-ui-lg mb-3 font-bold">
                  Last visit{" "}
                  <span className="text-ui text-text-dim">
                    (
                    {Intl.DateTimeFormat("en-US", {
                      day: "numeric",
                      month: "short",
                    }).format(new Date(previousHunt.startsAt))}
                    )
                  </span>
                </h2>

                <div className="flex min-h-0 flex-1 flex-col gap-2">
                  <div className="flex min-h-0 flex-1 flex-col gap-2">
                    <div className="flex flex-col gap-1">
                      <h2 className="text-ui font-bold text-text-dim">
                        The song he was looking for:
                      </h2>
                      <div className="text-ui">
                        {previousHuntConfig?.trackArtist} -{" "}
                        {previousHuntConfig?.trackTitle}
                      </div>
                    </div>

                    {previousHuntConfig.rewardItemId && previousRewardItem ? (
                      <div className="flex flex-col gap-1">
                        <h2 className="text-ui font-bold text-text-dim">
                          Reward:
                        </h2>
                        <div
                          className="flex items-center gap-1 text-ui"
                          // Inspect grows the card out of this icon.
                          {...{ [INSPECT_ORIGIN_ATTR]: "hunt-reward" }}
                        >
                          <ItemTypeIcon
                            item={previousRewardItem}
                            className="h-6 w-6 shrink-0"
                          />
                          <button
                            className="cursor-pointer border-none bg-transparent text-ui underline"
                            style={{
                              color:
                                ITEM_RARITY_COLORS[previousRewardItem.rarity],
                            }}
                            type="button"
                            onClick={() => setInspectOverlay("item")}
                          >
                            {previousRewardItem.name}
                          </button>
                        </div>
                      </div>
                    ) : null}

                    <div className="flex min-h-0 flex-1 flex-col gap-1">
                      <h2 className="text-ui font-bold text-text-dim">
                        Finders ({previousFinders.length}):
                      </h2>

                      <List className="min-h-0 flex-1">
                        {previousFinders.length > 0 ? (
                          previousFinders.map((finder, i) => {
                            const elapsed = formatDuration(
                              new Date(finder.claimedAt).getTime() -
                                new Date(previousHunt.startsAt).getTime(),
                            );
                            return (
                              <div
                                key={`${finder.name}-${finder.claimedAt}`}
                                className="flex justify-between border-b border-white/15 py-0.5 text-ui last:border-b-0"
                              >
                                <span className="text-yellow">
                                  {i + 1}. {finder.name}
                                </span>
                                <span className="text-text-dim">{elapsed}</span>
                              </div>
                            );
                          })
                        ) : (
                          <div className="text-ui text-text-dim">
                            Nobody found it for him last time.
                          </div>
                        )}
                      </List>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {inspectOverlay === "item" && previousHuntConfig?.rewardItemId && (
            <ItemInspectOverlay
              itemId={previousHuntConfig.rewardItemId}
              origin={inspectOrigin("hunt-reward")}
              onClose={() => setInspectOverlay(null)}
              equipped={equipped}
            />
          )}
        </ScreenView>
      );
    }

    if (!hunt) {
      return (
        <ScreenView
          closable={screenClosable}
          title="Song Hunt"
          colour="cyan"
          backButton={back}
        >
          <div className="flex h-full items-center justify-center text-center text-xs text-text-dim">
            {VISITORS.song_hunt.name} isn't in town. Check back later!
          </div>
        </ScreenView>
      );
    }

    const config = hunt.config as {
      rewardItemId: string;
      maxClaims: number;
      hints: Array<{
        text: string;
        unlocksAt: string;
        unlocked: boolean;
        hasAudio?: boolean;
        playsRemaining?: number;
      }>;
      firstFinders: Array<{
        name: string;
        claimedAt: string;
      }>;
    };

    return (
      <ScreenView
        closable={screenClosable}
        ownName
        title="Song Hunt"
        colour="cyan"
        childrenClassName="flex flex-col h-full"
        backButton={back}
        action={
          <VisitorHelp
            label="What is a song hunt?"
            colour={VISITOR_THEMES.song_hunt.accent}
            text={`${VISITORS.song_hunt.name} is looking for a song. Work it out from the clues and play it — the first ${config.maxClaims} to find it get a reward.`}
            rewards={[
              {
                label: "Reward",
                itemId: config.rewardItemId,
                note: `${config.maxClaims - config.firstFinders.length} left`,
              },
            ]}
          />
        }
      >
        <OrphiezStage paused={!active || !visible} />
        {hunt.description ? (
          <div className="mt-1 shrink-0 text-center text-ui text-text-dim">
            {hunt.description}
          </div>
        ) : null}

        <div className="mt-2 flex shrink-0 gap-1 border-b border-white/15 pt-2 text-ui">
          <TabButton
            active={huntTab === "clues"}
            onClick={() => setHuntTab("clues")}
          >
            Clues
          </TabButton>
          <TabButton
            active={huntTab === "finders"}
            onClick={() => setHuntTab("finders")}
          >
            Finders ({config.firstFinders.length})
          </TabButton>
        </div>

        {/* The box fills the panel down to its bottom, and scrolls once the
          clues would push past it. The clues always lay out (just hidden on
          the Finders tab) and the finders sit over the box's whole height
          (the clues' if they run longer), scrolling if the list runs longer
          still. */}
        <div className="mt-2 flex min-h-0 flex-1 cursor-default flex-col overflow-y-auto">
          <div className="relative shrink-0 grow">
            <div className={huntTab === "clues" ? undefined : "invisible"}>
              {config.hints.map((hint, i) => (
                <div
                  key={hint.unlocksAt}
                  className={cn(
                    "py-1",
                    i < config.hints.length - 1 &&
                      "mb-1 border-b border-white/15",
                  )}
                >
                  {hint.unlocked ? (
                    <div className="text-ui text-text">
                      {i + 1}. {hint.text}
                      {hint.hasAudio ? (
                        <>
                          <button
                            type="button"
                            disabled={
                              playingHint !== null ||
                              activeAudioHint !== null ||
                              (audioOverrides[i] ?? hint.playsRemaining) === 0
                            }
                            onClick={() => playHintAudio(hunt.id, i)}
                            className="ml-4 inline-block cursor-pointer border-none bg-transparent p-0 align-middle leading-none text-cyan disabled:cursor-not-allowed disabled:text-text-dim"
                          >
                            {activeAudioHint === i
                              ? "▶ playing…"
                              : (audioOverrides[i] ??
                                    hint.playsRemaining ??
                                    0) > 0
                                ? "▶ play"
                                : "no plays left"}
                          </button>
                          {(audioOverrides[i] ?? hint.playsRemaining ?? 0) >
                          0 ? (
                            <span className="text-ui-sm text-text-dim">
                              {" "}
                              ({audioOverrides[i] ?? hint.playsRemaining}/3
                              left)
                            </span>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      <div className="font-mono text-ui text-text-dim">
                        {i + 1}.{" "}
                        <span className={hint.unlocked ? "" : "blur-[1px]"}>
                          {hint.text}
                        </span>
                      </div>
                      <div className="text-ui-sm text-text-dim">
                        unlocks{" "}
                        {formatCountdown(hint.unlocksAt).replace(" left", "")}
                      </div>
                    </>
                  )}
                </div>
              ))}
              {audioError ? (
                <div className="text-ui-sm text-red">{audioError}</div>
              ) : null}
            </div>
            {huntTab === "finders" && (
              <div className="absolute inset-0 flex flex-col">
                {config.firstFinders.length > 0 ? (
                  <List className="min-h-0 flex-1">
                    {config.firstFinders.map((finder, i) => (
                      <div
                        key={`${finder.name}-${finder.claimedAt}`}
                        className="mb-1 flex justify-between border-b border-white/15 py-1 text-ui last:mb-0 last:border-b-0"
                      >
                        <span className={i === 0 ? "text-yellow" : "text-text"}>
                          {i + 1}. {finder.name}
                        </span>
                        <span className="text-text-dim">
                          {timeAgo(finder.claimedAt)}
                        </span>
                      </div>
                    ))}
                  </List>
                ) : (
                  <div className="text-ui text-text-dim">
                    Nobody has found it for him yet...
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* biome-ignore lint/a11y/useMediaCaption: short game hint clips, no source track */}
        <audio
          ref={audioRef}
          hidden
          onEnded={() => setActiveAudioHint(null)}
          onPause={() => setActiveAudioHint(null)}
          onError={() => setActiveAudioHint(null)}
        />
      </ScreenView>
    );
  })();

  return (
    <>
      {/* The world stays on screen under a visitor, blurred behind the
          panel's glass. */}
      <div className="flex min-h-0 flex-1 flex-col">{world}</div>
      {screen !== null &&
        createPortal(
          <VisitorPanel
            full={!expanded}
            fit={talkOnly}
            closeButton={screenClosable}
            onClose={goBack}
          >
            {screen}
          </VisitorPanel>,
          panelHost ?? document.body,
        )}
    </>
  );
}

/**
 * A visitor's screen. Closed with the panel's x (`closable`) it has no Back,
 * and no title where the visitor shows their own name; its action keeps
 * clear of the x.
 */
function ScreenView({
  closable,
  ownName = false,
  title,
  backButton,
  action,
  ...props
}: React.ComponentProps<typeof View> & {
  closable: boolean;
  /** The screen names the visitor itself (George, Boboku, Orphiez). */
  ownName?: boolean;
}) {
  if (!closable)
    return (
      <View {...props} title={title} backButton={backButton} action={action} />
    );
  return (
    <View
      {...props}
      title={ownName ? undefined : title}
      action={action ? <div className="mr-6">{action}</div> : undefined}
    />
  );
}

/**
 * A visitor, on a frosted panel over the world. In the big window it's in
 * the middle, the world beside it still played in; its x, Esc or walking
 * (see `leaving` above) leaves the visitor. In the small window (`full`) it
 * fills the window down to the nav's row, the world and its HUD under the
 * glass — or, for someone who only talks (`fit`), is centred in it, only as
 * tall as what's in it. A visitor opened from the board has the screen's
 * own Back instead of the x, in either window.
 *
 * Built like OverlayWindow: the blur is a sibling layer, not a wrapper, so
 * the screen's own `position: fixed` popups aren't trapped in it; the
 * visitor's herzie draws on a canvas hosted inside the panel, its sky in
 * the panel's sky slot.
 */
function VisitorPanel({
  full = false,
  fit = false,
  closeButton,
  onClose,
  children,
}: {
  full?: boolean;
  /** Only as tall as what's in it: someone who only talks. */
  fit?: boolean;
  /** Its x, top right (off when the screen has Back). */
  closeButton: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  // Esc closes it. A click outside doesn't: in the big window the world
  // beside it is played in (as with the windows there).
  useEscape(onClose);

  const host = useRef<HTMLDivElement>(null);
  // The visitor's herzie draws out to the panel's edges (HerzieView's
  // `bleed`), not just its own box: their pipe smoke isn't cut off.
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    visitorHerzieStage.setHost(host.current);
    visitorHerzieStage.setBleed(panel.current);
    return () => visitorHerzieStage.setBleed(null);
  }, []);
  const [skySlot, setSkySlot] = useState<HTMLDivElement | null>(null);
  const stageContext = useMemo(
    () => ({ stage: visitorHerzieStage, inOverlay: true, skySlot }),
    [skySlot],
  );

  return (
    // Centred in the window; around the panel, the world takes its own
    // clicks.
    <div
      className={cn(
        "pointer-events-none fixed z-55 flex items-center justify-center",
        // Full: 12px in at the top and sides, as the windows are, down to
        // just over the nav's row (main.tsx).
        // 2px bigger than the app's content all round, so its edges don't
        // line up with the cards under the glass (see OverlayWindow).
        full ? "inset-x-2.5 top-2.5 bottom-[36px]" : "inset-0 px-3 py-3",
      )}
    >
      <div
        ref={panel}
        data-tauri-drag-region="false"
        className={cn(
          "overlay-in pointer-events-auto relative flex flex-col overflow-hidden rounded-2xl border border-white/12 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.7)]",
          full
            ? fit
              ? "max-h-full w-full"
              : "size-full"
            : fit
              ? "max-h-full w-[356px]"
              : "h-[min(480px,100%)] w-[356px]",
        )}
      >
        {/* The blur reaches past the panel, which clips it (see
            OverlayWindow): no smeared edges. */}
        <div
          aria-hidden="true"
          className="overlay-fade-in pointer-events-none absolute -inset-6 backdrop-blur-xl backdrop-saturate-150"
        />
        <div
          aria-hidden="true"
          className="overlay-fade-in pointer-events-none absolute inset-0 rounded-2xl bg-bg-panel/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
        />
        {/* A herzie's sky (HerzieWithSky), over the glass, under the herzie. */}
        <div
          ref={setSkySlot}
          aria-hidden="true"
          className="overlay-fade-in pointer-events-none absolute inset-0"
        />
        <HerzieStageContext.Provider value={stageContext}>
          <div ref={host} className="pointer-events-none absolute inset-0" />
          {/* z-[2]: its own layer over the herzie canvas (z-index 1) at all
              times. The fade makes it one anyway while it plays, and without
              this the canvas would cover the speech bubble until it ends. */}
          <div className="overlay-fade-in relative z-[2] flex min-h-0 flex-1 flex-col px-2.5 pt-2 pb-2">
            {children}
          </div>
          {/* Close, top right: 6px from the top and the right edge, as on
              the windows (OverlayWindow). Over the screen (z-50, as its
              header). */}
          {closeButton && (
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="overlay-fade-in absolute top-1.5 right-1.5 z-50 flex size-5 cursor-pointer items-center justify-center rounded-full border-none bg-transparent p-0 text-text-dim hover:bg-white/10 hover:text-text"
            >
              <svg
                viewBox="0 0 10 10"
                className="size-2.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M2 2l6 6M8 2l-6 6" />
              </svg>
            </button>
          )}
        </HerzieStageContext.Provider>
      </div>
    </div>
  );
}

function formatStartsIn(date: Date): string {
  const now = new Date();
  const diff = date.getTime() - now.getTime();
  if (diff <= 0) return "Today";
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const remainderMs = diff % (1000 * 60 * 60 * 24);
  const hours = Math.floor(remainderMs / (1000 * 60 * 60));

  if (days > 0) {
    return `${days}d${hours > 0 ? ` ${hours}h` : ""}`;
  }
  const onlyHours = Math.floor(diff / (1000 * 60 * 60));
  return `${onlyHours}h`;
}

/** "2d 4h", "5h", "12m" — for card countdowns. */

/** Memoized: mounted (hidden) for the app's whole life, so without this it
 * re-rendered on every App render, i.e. every state push. Its props are all
 * identity-stable while unchanged (see stableMerge in main.tsx). */
export const EventsView = memo(EventsViewImpl);
