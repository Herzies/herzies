import "./globals.css";
import {
  BOBOKU_KEY,
  bankCapacity,
  bankSlotsUsed,
  basicAttack,
  CLASS_DEFS,
  getHerzieStatsFromUnits,
  type HerzieClass,
  type HerzieProfile,
  hasInstrument,
  hasRoomFor,
  instrumentOf,
  instrumentsOf,
  isBankFull,
  LIL_PRINCE_KEY,
  levelProgress,
  needsClassChoice,
  SH,
  statPoints,
} from "@herzies/shared";
import { herzieStage } from "@herzies/shared/gl";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { attachConsole, info } from "@tauri-apps/plugin-log";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import type { Update } from "@tauri-apps/plugin-updater";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { BandView } from "./components/BandView";
import { ChatPanel } from "./components/ChatPanel";
import {
  ClassChoiceOverlay,
  withClassGear,
} from "./components/ClassChoiceOverlay";
import { EventsView } from "./components/EventsView";
import { FriendsView } from "./components/FriendsView";
import { HatchForm, HatchSky } from "./components/HatchForm";
import {
  HERZIE_STAGE_HEIGHT,
  HerzieWithSky,
  HomeSky,
  STAGE_FLOOR_INSET,
} from "./components/HerzieWithSky";
import { HomeView } from "./components/HomeView";
import { IncomingBandInviteOverlay } from "./components/IncomingBandInviteOverlay";
import { IncomingFriendOverlay } from "./components/IncomingFriendOverlay";
import { IncomingTradeOverlay } from "./components/IncomingTradeOverlay";
import { InventoryView } from "./components/InventoryView";
import { LeaderboardView } from "./components/LeaderboardView";
import { LoadingSplash, useSplashShowing } from "./components/LoadingSplash";
import { Notices } from "./components/Notices";
import { OverlayWindow } from "./components/OverlayWindow";
import { ProfileView } from "./components/ProfileView";
import { PromptOverlay } from "./components/PromptOverlay";
import { QuestsView } from "./components/QuestsView";
import { SelectHerzieView } from "./components/SelectHerzieView";
import { SettingsView } from "./components/SettingsView";
import { SkillsPanel } from "./components/SkillsPanel";
import { SplashScreen } from "./components/SplashScreen";
import { StatsWindow, type StatsWindowTab } from "./components/StatsWindow";
import { StoreView } from "./components/StoreView";
import { type MenuLanding, TabBar, type View } from "./components/TabBar";
import { TitleBar } from "./components/TitleBar";
import { TitleToasts } from "./components/TitleToast";
import { TradeView } from "./components/TradeView";
import { TutorialBar } from "./components/TutorialBar";
import { BULLETIN_KEY } from "./components/town/Boards";
import { setBagOpen, setLootRoom } from "./components/town/combat/lootFeed";
import { useBossResultsShown } from "./components/town/combat/results";
import { setArmed, setMySkills } from "./components/town/combat/skills";
import { combat } from "./components/town/combat/state";
import { setCrystal } from "./components/town/crystalState";
import { homeDropFeed } from "./components/town/dropSpots";
import { setOwnedEmotes } from "./components/town/emotes";
import {
  failSwap,
  feedHatch,
  getHatch,
  hatchAnother,
  previewHatch,
  swapOut,
  useHatch,
} from "./components/town/hatch";
import {
  homeMode,
  useHomeMode,
  useWorldSettled,
} from "./components/town/homeMode";
import { setHotbarOwner } from "./components/town/hotbarSlots";
import { savePlace, setPlaceOwner } from "./components/town/lastPlace";
import { townHerzieChanged, townNet } from "./components/town/net/townNet";
import { UpdateAvailableOverlay } from "./components/UpdateAvailableOverlay";
import { WhatsNewOverlay } from "./components/WhatsNewOverlay";
import { useOptimisticUnits } from "./hooks/useOptimisticUnits";
import { useHomeStageOffset } from "./hooks/useStageAlignment";
import { useTradeRequests } from "./hooks/useTradeRequests";
import { onLogActivity } from "./lib/activity";
import { answerBandInvite, useBandNotices } from "./lib/band";
import {
  canResizeWindow,
  toggleBigWindow,
  useBigWindow,
} from "./lib/bigWindow";
import { setLoadouts } from "./lib/loadoutState";
import { currentMusicBeat, useMusicBeat } from "./lib/musicBeat";
import { notify } from "./lib/notices";
import { announcePickup } from "./lib/pickups";
import { IS_MAC } from "./lib/platform";
import { stableMerge } from "./lib/stableMerge";
import { startupLineTo, startupMark } from "./lib/startup";
import {
  feedTutorial,
  GUIDE_SPIRIT,
  getTutorial,
  useTutorial,
  wearableUnits,
} from "./lib/tutorial";
import { cn } from "./lib/utils";
import { RELEASE_NOTES } from "./release-notes";
import {
  type AppState,
  checkForUpdate,
  downloadUpdate,
  herzies,
  installUpdate,
  isUpdateInstallBlocked,
  refreshFullscreen,
  type UpdateInstallEvent,
  useFullscreen,
  useGhostMode,
  useWindowVisible,
  useWindowWaking,
} from "./tauri-bridge";

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1h

const WHATS_NEW_SEEN_KEY = "herzies:whats-new-seen-version";

/** The screens the app sits on: Home and the Town. Everything else opens as
 * an overlay window over one of them. */
type Base = "home" | "events";
type OverlayId = Exclude<View, Base>;
/** Deck and Bag are one window's tabs: switching between them isn't
 * leaving it. */
const isInventory = (v: View | null): v is HerzieTab =>
  v === "deck" || v === "bag";
/** The camera on Home with the deck or the bag open: pulled back, so the
 * herzie fits above the window. */
const HOME_INVENTORY_ZOOM = 0.8;
/** ...eased there slowly enough to see it, about as long as the raise
 * (HOME_INVENTORY_RAISE_MS). */
const HOME_INVENTORY_ZOOM_EASE = 0.1;
const HOME_INVENTORY_RAISE_MS = 340;
/** How tall Home's own herzie view is drawn (HerzieView's box at size 5):
 * the Town frames Home's herzie the same size (see town/homeCamera). */
const HOME_VIEW_HEIGHT = Math.ceil(SH * 5 * 1.35);
/** The small window's height (tauri.conf.json, with the 28px top bar):
 * Home's herzie is drawn as
 * big for a bigger window as it is for this one. */
const SMALL_WINDOW_HEIGHT = 548;
/** In the big window: where the herzie's feet stand (a fraction of the
 * window's height down), and the most it's drawn bigger. */
const HOME_BIG_FEET = 0.72;
const HOME_BIG_MAX_ZOOM = 1.6;
/** How long Home's stand-in herzie takes to give way to the world's. */
const HOME_STAND_IN_FADE_MS = 450;
/** The longest the loading screen waits for the world at launch. */
const WORLD_LOAD_MAX_MS = 20_000;
/** How long Home's sky stays after leaving, under the world fading back
 * in over it. */
const HOME_SKY_LINGER_MS = 900;
/** How long a hatching's night sky takes to go (HatchSky's fade). */
const HATCH_SKY_FADE_MS = 1_000;

/** `on`, held on for `ms` after it goes off. */
function useLinger(on: boolean, ms: number): boolean {
  const [held, setHeld] = useState(on);
  useEffect(() => {
    if (on) {
      setHeld(true);
      return;
    }
    const t = setTimeout(() => setHeld(false), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on || held;
}

/** The app window's height, kept current. */
function useWindowHeight() {
  const [height, setHeight] = useState(() => window.innerHeight);
  useEffect(() => {
    const update = () => setHeight(window.innerHeight);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return height;
}

/** The Herzie window's tabs (one view in the big window). */
type HerzieTab = "deck" | "bag";
/** A class's name, for the player card ("Bard"); none without a class. */
const classLabelOf = (c: HerzieClass | null | undefined) =>
  c ? CLASS_DEFS[c].name : undefined;
const isBase = (v: View): v is Base => v === "home" || v === "events";

type UpdateInstallStatus =
  | { kind: "idle" }
  | { kind: "installing"; downloaded: number; total: number | undefined }
  | { kind: "error"; message: string };

/** Every herzie is drawn on one shared canvas (see herzieStage); it goes
 * inside the app's root, so it stacks under the app's overlays and takes
 * its filters (ghost mode's grey). */
function hostHerzies(el: HTMLDivElement | null) {
  herzieStage.setHost(el);
}

/** Publishes the dock's (the chat's) height as `--dock-height`, for
 * whatever floats above it over the Town (the "Talk to" prompt). */
const dockObserver = new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty(
    "--dock-height",
    `${(entry.target as HTMLElement).offsetHeight}px`,
  );
});
function observeDock(el: HTMLDivElement | null) {
  dockObserver.disconnect();
  // The border box: going into the Town only changes the dock's padding,
  // which the default (content box) wouldn't notice.
  if (el) dockObserver.observe(el, { box: "border-box" });
}

function App() {
  const endScreenUp = useBossResultsShown() !== null;
  const [rawState, setState] = useState<AppState>({
    herzie: null,
    nowPlaying: null,
    multipliers: null,
    isOnline: false,
    isConnected: true,
    version: "",
    equipped: {},
    chatMessages: [],
    inventory: null,
    inventoryCurrency: 0,
    itemUpgrades: {},
    units: [],
    bankExpansions: 0,
    emotes: [],
    skills: [],
    friends: {},
    pendingTradeRequest: null,
    pendingFriendRequest: null,
    incomingFriendRequests: [],
    outgoingFriendRequests: [],
    pendingDrops: [],
    loggingIn: false,
  });
  /** False until the first state arrives from the backend; the placeholder
   * above would otherwise flash the logged-out splash on every launch. */
  const [hydrated, setHydrated] = useState(false);
  // Equipping, selling and dice upgrades are predicted locally so they land
  // instantly (see useOptimisticUnits). Overlaying the result onto `state` here,
  // rather than threading it to each consumer, is what keeps the 3D herzie, the
  // deck row, the bank grid and the "inventory full" check from disagreeing for
  // a frame.
  const {
    equipped: effectiveEquipped,
    units: effectiveUnits,
    predictedInventory,
    toggleEquip,
    predict,
  } = useOptimisticUnits(
    rawState.equipped,
    rawState.units,
    rawState.herzie?.stage ?? 1,
    rawState.herzie?.class ?? null,
    bankCapacity(rawState.bankExpansions),
  );
  // Memoized on its inputs, each of which is itself identity-stable while its
  // content is unchanged (`rawState` via stableMerge, field by field) — so this
  // object only changes when something really did, and an unrelated App
  // re-render (a view switch, a local toggle) doesn't hand every view a new
  // `state` and re-render the lot.
  //
  // `inventory` (the counts) follows the predicted copies only while something
  // is predicted: otherwise it stays the server's own, which is all there is to
  // show before copies have arrived (e.g. a cache from before they existed).
  const state = useMemo(
    () => ({
      ...rawState,
      equipped: effectiveEquipped,
      units: effectiveUnits,
      inventory: predictedInventory ?? rawState.inventory,
    }),
    [rawState, effectiveEquipped, effectiveUnits, predictedInventory],
  );
  // Mounted here, at the root, rather than inside a view: trade invites have to
  // keep arriving while the window is hidden, and every view below is unmounted
  // or hidden at some point. See the hook for why the Rust-side fallback poll
  // stays.
  useTradeRequests(rawState.isOnline);
  // What happens to the band on its own (lib/band.ts), said as it does.
  useBandNotices(rawState.band);
  // Home is where the app opens (at the player's window size, see
  // lib/bigWindow); the Town is the other screen. Herzie, Social, Premium,
  // Settings and a trade open over either as a window.
  const [base, setBase] = useState<Base>("home");
  const [overlay, setOverlay] = useState<OverlayId | null>(null);
  /** What the nav shows as selected. */
  const view: View = overlay ?? base;
  // Home is a way of looking at the Town (town/homeMode): the world, once
  // it's up, is what Home shows; until then (or without it) Home's own
  // stand-in does.
  const { ready: homeInWorld, combatMap } = useHomeMode();
  // The app opens on Home, which is the 3D Town seen from your herzie: it
  // loads behind a loading screen, until the world's been warmed and stopped
  // growing (useWorldSettled), rather than showing a stand-in that freezes
  // while the world compiles and uploads. Once only; a long load gives up
  // after WORLD_LOAD_MAX_MS and shows the app anyway — of the window being
  // up, that is: closed to the menu bar (as it launches at login) nothing
  // loads, and the loading screen is for when it's first opened.
  const worldSettled = useWorldSettled();
  const visible = useWindowVisible();
  // A new herzie's first minute (lib/tutorial): the app is cut down to what
  // its step needs, and opens up as it goes.
  const tutorial = useTutorial();
  const tutorialLocked = tutorial.locked;
  /** The tutorial's got as far as the World. */
  const tutorialWorld =
    tutorial.step === "attune" ||
    tutorial.step === "loot" ||
    tutorial.step === "bag";
  /** ...and as far as the bag. */
  const tutorialBag = tutorial.step === "bag";
  // Hearing the music's beat, for your herzie to dance on: while it plays
  // and the window's up.
  const playing = state.nowPlaying;
  useMusicBeat(
    !!playing && !!state.herzie,
    visible,
    playing ? `${playing.artist}\n${playing.title}` : null,
  );
  const [loadGaveUp, setLoadGaveUp] = useState(false);
  // Counted from when somebody's logged in, as the world only loads then:
  // with a herzie or without (one hatches in it, see town/hatch).
  const loggedIn = rawState.isOnline;
  useEffect(() => {
    if (!visible || !loggedIn) return;
    const t = setTimeout(() => setLoadGaveUp(true), WORLD_LOAD_MAX_MS);
    return () => clearTimeout(t);
  }, [visible, loggedIn]);
  const worldLoading = !worldSettled && !loadGaveUp;
  // ...and until who's in town is known (EventsView tells), so nobody
  // arrives there after the loading screen's lifted.
  const [eventsIn, setEventsIn] = useState(false);
  const onEventsIn = useCallback(() => setEventsIn(true), []);
  const launching = worldLoading || (!eventsIn && !loadGaveUp);
  // The update and what's-new notices wait out any loading splash.
  const splashShowing = useSplashShowing();
  useEffect(() => {
    homeMode.set(base === "home");
  }, [base]);
  // A window over Home has the keys: nobody walks off. Nor in the tutorial,
  // until it's time for the World.
  // Nor while a herzie's hatching there (town/hatch): nobody yet, or one
  // on its way out of its hole. Home's own UI waits for it too: its stage,
  // which a herzie swapped in for another does without (the UI stays up).
  const hatch = useHatch();
  const hatching = hatch.phase !== "none";
  const hatchStage = hatching && !hatch.swap;
  /** The Select herzie window's up, or the herzie selected in it is on its
   * way through the hole (town/hatch: the swap's over once it's landed):
   * they have Home to themselves, round the herzie. The rest of the UI
   * fades out until then. */
  const choosingHerzie = overlay === "herzies" || (hatching && hatch.swap);
  useEffect(() => {
    homeMode.setLocked(
      overlay !== null || hatching || (tutorialLocked && !tutorialWorld),
    );
  }, [overlay, hatching, tutorialLocked, tutorialWorld]);
  /** The night it hatches under, a moment longer: it fades as Home's UI
   * comes up. */
  const hatchSkyShown = useLinger(hatchStage, HATCH_SKY_FADE_MS);
  /** Real OS full screen (the menu's toggle, or the OS's own way in and
   * out): the world's screens take the big window's layout, and the
   * window's size is left alone until it's back out. */
  const fullscreen = useFullscreen();
  /** The player's window size: the same at Home and in the Town's world
   * (its button, or Z; remembered). */
  const bigWanted = useBigWindow();
  /** Home in the big window: only once Home's in the world. */
  const homeBig = base === "home" && homeInWorld && (bigWanted || fullscreen);
  /** Whether the window's big right now, for switchView (set where it's
   * worked out, below). */
  const bigWindowRef = useRef(false);
  /** No Home to go to from an island you fight on. */
  const homeBlocked = base === "events" && combatMap;
  /** Home's own herzie, standing in until the world's is up (and fading
   * out from under it after). */
  const standInShown = useLinger(!homeInWorld, HOME_STAND_IN_FADE_MS);
  /** Home's sky, once Home's in the world: at Home, and a moment after. */
  const homeSkyShown = useLinger(
    homeInWorld && base === "home",
    HOME_SKY_LINGER_MS,
  );
  // The window that was just closed (or swapped for another) stays "shown"
  // until its exit has played: its content keeps still under the fade.
  const [leavingOverlay, setLeavingOverlay] = useState<OverlayId | null>(null);
  const [prevOverlay, setPrevOverlay] = useState<OverlayId | null>(overlay);
  if (prevOverlay !== overlay) {
    setPrevOverlay(overlay);
    if (prevOverlay && !(isInventory(prevOverlay) && isInventory(overlay))) {
      setLeavingOverlay(prevOverlay);
    }
  }
  /** Stats open beside the Herzie window: the big window only, where the
   * two stand on opposite sides, so you can watch your stats while you
   * change gear. Either opens without closing the other; close one and the
   * other stays. */
  const [statsBeside, setStatsBeside] = useState(false);
  /** The Stats window's tab: Stats or Titles. */
  const [statsTab, setStatsTab] = useState<StatsWindowTab>("stats");
  /** The deck-and-bag window's tab: the one asked for last. */
  const [inventoryPanel, setInventoryPanel] = useState<HerzieTab>("deck");
  if (isInventory(overlay) && overlay !== inventoryPanel) {
    setInventoryPanel(overlay);
  }
  /** A window is on screen: open, or still fading out. */
  const windowShown = (id: OverlayId) =>
    overlay === id || leavingOverlay === id;
  const windowClosed = (id: OverlayId) => () =>
    setLeavingOverlay((l) => (l === id ? null : l));
  /** Go straight to `v`: a base closes any window; a window opens over the
   * current base. (switchView is the guarded, toggling version.) */
  const setView = useCallback(
    (v: View) => {
      if (isBase(v)) {
        setBase(v);
        setOverlay(null);
        return;
      }
      // A herzie's swapped in at Home, so its screen takes you there: where
      // there's a Home to go to (not from an island you fight on).
      if (v === "herzies" && !homeBlocked) setBase("home");
      setOverlay(v);
    },
    [homeBlocked],
  );
  // Bumped when the player re-selects the tab they're already on (click or
  // shortcut), so a view that's drilled into a sub-screen — Town → George,
  // Social → a profile — goes back to its top level.
  const [rootKeys, setRootKeys] = useState<Partial<Record<View, number>>>({});
  /** The Menu tab's tray of windows (TabBar). */
  const [menuOpen, setMenuOpen] = useState(false);
  /** A card flew to the menu's Deck or Bag (see InventoryView). */
  const [menuLanding, setMenuLanding] = useState<MenuLanding | null>(null);
  const onTabLanded = useCallback(
    (panel: "deck" | "bag") =>
      setMenuLanding((l) => ({ panel, n: (l?.n ?? 0) + 1 })),
    [],
  );
  // The deck and bag draw into their window (InventoryView portals them).
  const [inventorySlot, setInventorySlot] = useState<HTMLDivElement | null>(
    null,
  );
  const [tradeTarget, setTradeTarget] = useState<string | null>(null);
  const [incomingTradeId, setIncomingTradeId] = useState<string | null>(null);
  const [activityLog, setActivityLog] = useState<
    { time: string; message: string }[]
  >([]);
  const [deepLinkItem, setDeepLinkItem] = useState<string | null>(null);
  const [stageOverride, setStageOverride] = useState<number | null>(null);
  /** Debug: hold the loading splash up until Escape. */
  const [previewLoading, setPreviewLoading] = useState(false);
  useEffect(() => {
    if (!previewLoading) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewLoading(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewLoading]);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  /** The app can't replace itself where it runs (DMG / translocated), so the
   * update UI asks the user to move it to Applications instead. */
  const [updateBlocked, setUpdateBlocked] = useState(false);
  /** Version the user dismissed the update overlay for; suppresses re-showing it. */
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<
    string | null
  >(null);
  /** Dev-only: shows the update overlay with a fake version (Settings → Debug). */
  const [testUpdateOverlay, setTestUpdateOverlay] = useState(false);
  /** Version to show the "What's new" overlay for; null means hidden. */
  const [whatsNewVersion, setWhatsNewVersion] = useState<string | null>(null);
  /** Dev-only: shows the "What's new" overlay with sample notes (Settings → Debug). */
  const [testWhatsNewOverlay, setTestWhatsNewOverlay] = useState(false);
  /** Dev-only: draws the herzie holding a class's gear (Settings → Debug). */
  const [classOverride, setClassOverride] = useState<HerzieClass | null>(null);
  /** The class choice is open: The Lil Prince's doing (EventsView), or
   * Settings → Debug's, whatever the herzie's state. */
  const [classChoice, setClassChoice] = useState(false);
  const openClassChoice = useCallback(() => setClassChoice(true), []);
  // The Town's skill bar follows the class skills the app knows about —
  // or, under a Class Preview, that class's skills at Lv. 1 (practice on
  // Town's dummies works; the cave's server refuses them).
  useEffect(() => {
    const cls = classOverride ?? rawState.herzie?.class;
    setMySkills(
      classOverride
        ? CLASS_DEFS[classOverride].skills.map((skillId) => ({
            skillId,
            level: 1,
          }))
        : rawState.skills,
      cls ? CLASS_DEFS[cls].skills : [],
    );
  }, [rawState.skills, rawState.herzie?.class, classOverride]);
  // The Town's Alt bar follows the emotes owned, and a new one goes into a
  // fresh ticket at once: the room only plays the emotes its ticket lists.
  useEffect(() => {
    if (setOwnedEmotes(rawState.emotes)) void townNet().refreshLook();
  }, [rawState.emotes]);
  // How the Town's basic attack goes: by class and the instrument in hand
  // (a Record Slinger throws its discs; without them, a punch or a body
  // slam). A Class Preview draws its class's gear, so it plays it.
  const mainHand = classOverride
    ? instrumentOf(classOverride)
    : (effectiveEquipped.main_hand ?? null);
  const attackCls = classOverride ?? rawState.herzie?.class ?? null;
  const attackStage = stageOverride ?? rawState.herzie?.stage ?? 1;
  useEffect(() => {
    const a = basicAttack({ cls: attackCls, stage: attackStage, mainHand });
    combat.attack = a.style;
    combat.blow = a.blow;
    setArmed(hasInstrument(attackCls, mainHand), instrumentOf(attackCls));
  }, [attackCls, attackStage, mainHand]);
  // A new class, level, instrument, title or band: the Town server judges
  // casts from the ticket (a class's attack, the instrument it needs; the
  // Tower's level gap) and shows the title worn and the band's tag from
  // it, so it gets a fresh one. After a beat, so the server has the change
  // saved.
  const ticketBand = rawState.band?.membership;
  const ticketKey = `${rawState.herzie?.class ?? ""}|${rawState.herzie?.level ?? 0}|${rawState.equipped.main_hand ?? ""}|${rawState.herzie?.title ?? ""}|${ticketBand ? `${ticketBand.id}:${ticketBand.tag}:${ticketBand.founded}` : ""}`;
  const firstTicketKey = useRef(ticketKey);
  useEffect(() => {
    if (firstTicketKey.current === ticketKey) return;
    firstTicketKey.current = ticketKey;
    const t = setTimeout(() => void townNet().refreshLook(), 1_500);
    return () => clearTimeout(t);
  }, [ticketKey]);
  /** Captured the first time `state.isOnline` is true this session: was this
   * device mid-onboarding (no herzie yet)? A fresh install or reinstall
   * shouldn't be told what's new in the version it just installed — only an
   * existing user upgrading into a version with curated notes should. */
  const isFreshInstallRef = useRef<boolean | null>(null);
  const [updateInstallStatus, setUpdateInstallStatus] =
    useState<UpdateInstallStatus>({ kind: "idle" });
  /** Set by the "c" shortcut: focus/expand the chat once the home view shows it. */
  const [openChatRequested, setOpenChatRequested] = useState(false);
  /** "c" pressed mid-trade: open chat after the user confirms leaving the trade. */
  const openChatAfterLeaveRef = useRef(false);
  /** Events on right now — the nav's Events button sparkles and counts
   * them. */
  const [eventsRunning, setEventsRunning] = useState(0);
  /** A screen for EventsView to open, or null to close it: see its
   * openRequest. */
  const [townOpen, setTownOpen] = useState<{
    key: string | null;
    n: number;
  } | null>(null);
  const requestScreen = useCallback(
    (key: string | null) => setTownOpen((r) => ({ key, n: (r?.n ?? 0) + 1 })),
    [],
  );
  // The tutorial starts on Home, with nothing open over it.
  useEffect(() => {
    if (!tutorialLocked) return;
    setBase("home");
    setOverlay(null);
    setMenuOpen(false);
    requestScreen(null);
  }, [tutorialLocked, requestScreen]);
  // A hatching has Home to itself (town/hatch). Hatching another herzie,
  // the one that was there is only out of sight: what was open over it is
  // shut, and nothing of its opens (switchView) or shows (popups) until
  // it's back, or the new one's there.
  useEffect(() => {
    if (!hatching) return;
    setOverlay(null);
    setMenuOpen(false);
    requestScreen(null);
  }, [hatching, requestScreen]);
  // Select herzie has Home to itself, round the herzie: a visitor's panel
  // (Plutus's board, George, ...) open over it shuts.
  useEffect(() => {
    if (overlay === "herzies") requestScreen(null);
  }, [overlay, requestScreen]);
  /** Whether what comes for the herzie may show over the app: a trade or a
   * friend asking, an update, what's new, a class to choose, a title, a
   * notice. */
  const popups = !hatching;
  /** The screen EventsView has open (the bulletin board, a visitor), over
   * Home or the Town. */
  const [eventsPanel, setEventsPanel] = useState<string | null>(null);
  /** Where that panel goes: in the app's root, outside the Town's view. */
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null);
  const [hasActiveEventOverride, setHasActiveEventOverride] = useState(false);
  const [debugBossOverride, setDebugBossOverride] = useState(false);
  const [debugMerchantOverride, setDebugMerchantOverride] = useState(false);
  const [debugTreatTraderOverride, setDebugTreatTraderOverride] =
    useState(false);
  /** Which full-screen event view the Events tab has open, if any. */
  const [eventsScreen, setEventsScreen] = useState<
    "boss" | "merchant" | "world" | null
  >(null);
  const [chatProfileCode, setChatProfileCode] = useState<string | null>(null);
  /** Where Back on an opened profile goes, if not just the Social tab: set
   * when a profile is opened from the Town. */
  const [profileReturn, setProfileReturn] = useState<View | null>(null);
  const [selfProfile, setSelfProfile] = useState<HerzieProfile | null>(null);
  const [ignoredIncomingTradeId, setIgnoredIncomingTradeId] = useState<
    string | null
  >(null);
  const [incomingTradeDeclineBusy, setIncomingTradeDeclineBusy] =
    useState(false);
  const [ignoredFriendRequestId, setIgnoredFriendRequestId] = useState<
    string | null
  >(null);
  const [friendOverlayBusy, setFriendOverlayBusy] = useState<
    "accept" | "decline" | null
  >(null);
  /** Band invites whose prompt was closed without an answer: they wait in
   * Social. For this session, as the friend prompt's. */
  const [dismissedBandInvites, setDismissedBandInvites] = useState<
    ReadonlySet<string>
  >(new Set());
  const [bandInviteBusy, setBandInviteBusy] = useState<
    "join" | "decline" | null
  >(null);
  /** Why the server refused an answer, and to which invite. */
  const [bandInviteRefused, setBandInviteRefused] = useState<{
    id: string;
    error: string;
  } | null>(null);
  /** In a band, or on a charter: the Band window is there to open. */
  const hasBand = !!state.band?.membership;
  const [friendsTab, setFriendsTab] = useState<
    "friends" | "requests" | "add" | "trades"
  >("friends");
  /** Bumps when a trade session ends or a new one starts so TradeView remounts (clears stale tradeId). */
  const [tradeViewGeneration, setTradeViewGeneration] = useState(0);
  /** True while TradeView has a live (non-terminal) trade open. */
  const [tradeActive, setTradeActive] = useState(false);
  /** Set when the user tries to navigate away mid-trade; holds the destination until confirmed. */
  const [pendingLeaveView, setPendingLeaveView] = useState<View | null>(null);
  /** Where to return when the trade session ends — the view the user was on before entering it. */
  const tradeReturnViewRef = useRef<OverlayId | null>(null);
  /** The open window, readable from effect closures (deep-link handler). */
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;

  /** Snapshot the open window (Social, say) so closing the trade can return
   * to it; none, and closing it shows the screen underneath. */
  const rememberTradeReturnView = useCallback(() => {
    if (overlayRef.current !== "trade") {
      tradeReturnViewRef.current = overlayRef.current;
    }
  }, []);
  const notifiedVersionRef = useRef<string | null>(null);
  /** Version whose bytes a background downloadUpdate() call has finished for. */
  const downloadedVersionRef = useRef<string | null>(null);
  /** In-flight background download, so installUpdate can await it instead of
   * racing a second download of the same Update instance. */
  const pendingDownloadRef = useRef<{
    version: string;
    promise: Promise<void>;
  } | null>(null);
  const ghostMode = useGhostMode();
  // Who the tutorial is for, and what it goes by: whether it hears music
  // (untracked in ghost mode), what there is to wear, whether the spirit
  // worn is the one its guide is drawn as, whether the bag's open, and
  // whether there's a class to choose and its teacher's being talked to.
  const friendCode = rawState.herzie?.friendCode ?? null;
  // Who's there to hatch, once that's known: logged in, their herzie (if
  // any) heard from.
  const herzieKnown = hydrated && rawState.isOnline;
  useEffect(() => {
    feedHatch(herzieKnown ? friendCode : undefined);
  }, [herzieKnown, friendCode]);
  // Each herzie has a hotbar of its own.
  useEffect(() => {
    if (friendCode) setHotbarOwner(friendCode);
  }, [friendCode]);
  // Another herzie is the one being played: switched to (here, or on another
  // device, which a sync brings) or hatched beside the one before. The Town
  // still has the last one in it, on its ticket, and whatever's open is the
  // last one's: out, and back in as this one, where it was left, at Home
  // with nothing over it.
  const herzieId = rawState.herzie?.id ?? null;
  const playedHerzie = useRef(herzieId);
  useEffect(() => {
    const before = playedHerzie.current;
    playedHerzie.current = herzieId;
    if (before === null || herzieId === null || before === herzieId) return;
    setPlaceOwner(herzieId);
    townHerzieChanged();
    setBase("home");
    setOverlay(null);
    setMenuOpen(false);
    requestScreen(null);
    setTradeActive(false);
    setIncomingTradeId(null);
    setTradeTarget(null);
    setChatProfileCode(null);
    setSelfProfile(null);
    setDeepLinkItem(null);
  }, [herzieId, requestScreen]);
  const musicHeard = !!rawState.nowPlaying && !ghostMode;
  const wearables = useMemo(() => wearableUnits(state.units), [state.units]);
  const guideWorn = state.equipped.spirit === GUIDE_SPIRIT;
  const bagShown = overlay === "bag";
  const classDue = !!state.herzie && needsClassChoice(state.herzie);
  const talkingClasses = eventsPanel === LIL_PRINCE_KEY;
  // Whether its class's instrument is still to buy (from Boboku): not known
  // with no class, or before the bag's been heard from.
  const herzieClass = state.herzie?.class;
  const instrumentDue = useMemo(() => {
    if (!herzieClass || state.inventory === null) return null;
    const plays = instrumentsOf(herzieClass);
    return !state.units.some((u) => plays.includes(u.itemId));
  }, [herzieClass, state.inventory, state.units]);
  const shopping = eventsPanel === BOBOKU_KEY;
  useEffect(() => {
    feedTutorial({
      code: friendCode,
      music: musicHeard,
      wearables,
      guideWorn,
      bagOpen: bagShown,
      classDue,
      talking: talkingClasses,
      instrumentDue,
      shopping,
      seen: visible && !splashShowing,
    });
  }, [
    friendCode,
    musicHeard,
    wearables,
    guideWorn,
    bagShown,
    classDue,
    talkingClasses,
    instrumentDue,
    shopping,
    visible,
    splashShowing,
  ]);

  // The cave's loot asks the bank before picking up, as Home's drops do.
  useEffect(() => {
    const capacity = bankCapacity(state.bankExpansions);
    setLootRoom((itemId, alsoTaking) => {
      let inventory = state.inventory;
      if (alsoTaking.length > 0) {
        const next: Record<string, number> = { ...(inventory ?? {}) };
        for (const id of alsoTaking) next[id] = (next[id] ?? 0) + 1;
        inventory = next;
      }
      return hasRoomFor(inventory, state.equipped, itemId, capacity);
    }, capacity - bankSlotsUsed(state.inventory, state.equipped));
  }, [state.inventory, state.equipped, state.bankExpansions]);
  // With the bag open you can see it's full: no "Bag full" warnings then.
  useEffect(() => setBagOpen(overlay === "bag"), [overlay]);
  // What's lying on the ground, for the world to put round your herzie
  // (town/HomeDrops).
  useEffect(() => {
    homeDropFeed.set(state.pendingDrops ?? []);
  }, [state.pendingDrops]);
  // The Crystal, for the Town's HUD and the 3D Crystal's glow.
  useEffect(() => {
    setCrystal(state.crystal);
  }, [state.crystal]);
  // The loadouts, for the Deck's tabs and their hover card.
  useEffect(() => {
    setLoadouts(state.loadouts);
  }, [state.loadouts]);

  const addLog = useCallback((message: string) => {
    const time = new Date().toISOString();
    setActivityLog((prev) => [...prev.slice(-49), { time, message }]);
  }, []);

  useEffect(() => {
    // Merged rather than replaced: see stableMerge for why identity matters.
    const applyState = (next: AppState) => {
      // The first herzie to come (the app's start, a login): put where it
      // was left before there's a world to see it in. Another after it is
      // the switch's (above), once it's the one drawn.
      if (playedHerzie.current === null && next.herzie)
        setPlaceOwner(next.herzie.id);
      setState((prev) => stableMerge(prev, next));
    };
    herzies.getState().then((next) => {
      applyState(next);
      setHydrated(true);
      startupMark("hydrated");
    });
    const unlistenState = herzies.onStateUpdate(applyState);
    // Pushes are skipped while the page is hidden: catch up once on return.
    const onVisible = () => {
      if (!document.hidden) herzies.getState().then(applyState);
    };
    document.addEventListener("visibilitychange", onVisible);
    // What the backend says happened (a pickup, a friend, a visitor, a level
    // up): into the log, and over the screen for a moment.
    const unlistenActivity = herzies.onActivity((message) => {
      // A spirit's server-side sweep: on the one pickup line with the rest
      // (it logs it too), not a line per find.
      const picked = /^Picked up "(.+)"$/.exec(message);
      if (picked) {
        announcePickup(picked[1]).confirm();
        return;
      }
      addLog(message);
      // Nothing over a hatching ("… has hatched!", before it's out).
      if (getHatch().phase === "none") notify(message, { kind: "info" });
    });
    const unlistenLog = onLogActivity(addLog);
    const unlistenDeepLink = herzies.onDeepLink((payload) => {
      // Nothing opens over the tutorial, nor over a hatching.
      if (getTutorial().locked || getHatch().phase !== "none") return;
      if (payload.startsWith("trade:")) {
        const tradeId = payload.slice("trade:".length);
        rememberTradeReturnView();
        setTradeViewGeneration((g) => g + 1);
        setIncomingTradeId(tradeId);
        setTradeTarget(null);
        setView("trade");
      } else if (payload === "friends:requests") {
        setFriendsTab("requests");
        setView("friends");
      } else if (payload === "events") {
        setView("events");
      } else {
        setDeepLinkItem(payload);
        setView("bag");
      }
    });
    return () => {
      unlistenState();
      document.removeEventListener("visibilitychange", onVisible);
      unlistenActivity();
      unlistenLog();
      unlistenDeepLink();
    };
  }, [addLog, rememberTradeReturnView, setView]);

  useEffect(() => {
    if (!state.pendingTradeRequest) {
      setIgnoredIncomingTradeId(null);
      setIncomingTradeDeclineBusy(false);
    }
  }, [state.pendingTradeRequest]);

  useEffect(() => {
    if (!state.pendingFriendRequest) {
      setIgnoredFriendRequestId(null);
      setFriendOverlayBusy(null);
    }
  }, [state.pendingFriendRequest]);

  const inventoryFull = isBankFull(
    state.inventory,
    state.equipped,
    bankCapacity(state.bankExpansions),
  );
  // Said once as it fills up (a line, not a prompt), unless the bag's open
  // and you can see it. Freeing a slot lets it say so again next time.
  const bagShownRef = useRef(bagShown);
  bagShownRef.current = bagShown;
  useEffect(() => {
    if (inventoryFull && !bagShownRef.current) notify("Bag full");
  }, [inventoryFull]);

  // Recolour the window while a live boss (blackout) or George (deep gold) is
  // open. The class goes on <html> rather than a React element because the
  // app's root div is transparent — body's bg-bg-panel is what you actually
  // see, and it also covers the window's corners and any area the root
  // doesn't paint. CSS owns the fade so both directions are symmetric.
  useEffect(() => {
    const onEvents = base === "events";
    const root = document.documentElement.classList;
    root.toggle("boss-mode", onEvents && eventsScreen === "boss");
    root.toggle("merchant-mode", onEvents && eventsScreen === "merchant");
    return () => root.remove("boss-mode", "merchant-mode");
  }, [base, eventsScreen]);

  // CSS keyframe loops (marquees, floating drops) can't read the hook, so
  // flag the root and let globals.css pause them while the window is off
  // screen. Unfocused but visible, they keep going.
  const waking = useWindowWaking();
  useEffect(() => {
    document.documentElement.toggleAttribute("data-window-hidden", !visible);
  }, [visible]);

  // Home is where the app opens: at launch, and when logging back in.
  const prevOnline = useRef(state.isOnline);
  useEffect(() => {
    if (state.isOnline && !prevOnline.current) {
      setView("home");
    }
    prevOnline.current = state.isOnline;
  }, [state.isOnline, setView]);

  // Check for updates on launch and every hour. Fires a system notification
  // once per detected version so the user knows even if the window is hidden;
  // an in-app overlay (same style as trade prompts) shows when it's visible.
  // Also silently downloads the update's bytes in the background so that
  // clicking "Update now" later can skip straight to install.
  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      const update = await checkForUpdate();
      if (cancelled) return;
      if (!update) {
        setAvailableUpdate(null);
        downloadedVersionRef.current = null;
        pendingDownloadRef.current = null;
        return;
      }

      // Once a version is being tracked (downloaded or downloading), ignore
      // this tick's fresh Update instance — swapping it in would orphan the
      // original instance's downloaded bytes, since install() only works on
      // the exact instance download() was called on.
      if (
        downloadedVersionRef.current === update.version ||
        pendingDownloadRef.current?.version === update.version
      ) {
        return;
      }

      setAvailableUpdate(update);
      const blocked = await isUpdateInstallBlocked();
      if (cancelled) return;
      setUpdateBlocked(blocked);
      // Installing can't succeed, so skip the download and the "ready to
      // install" notification; the overlay explains how to fix it.
      if (blocked) return;
      const version = update.version;
      const promise = downloadUpdate(update)
        .then(() => {
          downloadedVersionRef.current = version;
        })
        .catch((err) => {
          console.warn("Background update download failed:", err);
        })
        .finally(() => {
          if (pendingDownloadRef.current?.version === version) {
            pendingDownloadRef.current = null;
          }
        });
      pendingDownloadRef.current = { version, promise };

      if (notifiedVersionRef.current === update.version) return;
      notifiedVersionRef.current = update.version;

      const granted =
        (await isPermissionGranted()) ||
        (await requestPermission()) === "granted";
      if (granted) {
        sendNotification({
          title: "Herzies update available",
          body: `Version ${update.version} is ready to install. Open Settings to update.`,
        });
      }
    };

    run();
    const id = setInterval(run, UPDATE_CHECK_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  /** Shared by the update overlay and Settings so either entry point downloads,
   * installs, and relaunches without extra clicks. */
  const handleInstallUpdate = useCallback(async () => {
    if (!availableUpdate) return;
    setUpdateInstallStatus({
      kind: "installing",
      downloaded: 0,
      total: undefined,
    });
    try {
      // If a background download for this version is still in flight, ride
      // it instead of kicking off a second, racing download.
      if (pendingDownloadRef.current?.version === availableUpdate.version) {
        await pendingDownloadRef.current.promise;
      }
      const predownloaded =
        downloadedVersionRef.current === availableUpdate.version;
      // The relaunch gives the page no goodbye to save it in.
      savePlace();
      await installUpdate(
        availableUpdate,
        (e: UpdateInstallEvent) => {
          if (e.kind === "started") {
            setUpdateInstallStatus({
              kind: "installing",
              downloaded: 0,
              total: e.contentLength,
            });
          } else if (e.kind === "progress") {
            setUpdateInstallStatus({
              kind: "installing",
              downloaded: e.downloaded,
              total: e.total,
            });
          }
        },
        predownloaded,
      );
      // Normally unreachable: installUpdate relaunches the app on success.
      setUpdateInstallStatus({ kind: "idle" });
      setAvailableUpdate(null);
    } catch (err) {
      setUpdateInstallStatus({
        kind: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }, [availableUpdate]);

  const { herzie } = state;

  // Surface curated release notes once per version, but only to a device that
  // was already onboarded the first time we saw it this session — a fresh
  // install shouldn't be told what's new in the version it just installed.
  // The seen-version is only persisted from the overlay's own close handler
  // (below), not here: this app can launch hidden, and detecting a version
  // isn't the same as the overlay having actually been shown.
  useEffect(() => {
    if (!state.isOnline) return;
    if (isFreshInstallRef.current === null) {
      isFreshInstallRef.current = !herzie;
    }
    if (isFreshInstallRef.current) {
      if (herzie && localStorage.getItem(WHATS_NEW_SEEN_KEY) === null) {
        localStorage.setItem(WHATS_NEW_SEEN_KEY, state.version);
      }
      return;
    }
    if (!herzie || !state.version) return;
    if (localStorage.getItem(WHATS_NEW_SEEN_KEY) === state.version) return;
    if (RELEASE_NOTES.some((entry) => entry.version === state.version)) {
      setWhatsNewVersion(state.version);
    }
  }, [state.isOnline, state.version, herzie]);

  const switchView = useCallback(
    (v: View, toggle = false): boolean => {
      // Its window again, from its tab or shortcut (`toggle`): close it.
      const closing = toggle && !isBase(v) && v === overlay;
      // Nothing opens over a hatching: it has Home to itself.
      if (hatching && v !== "home" && !closing) return false;
      // Leaving an in-progress trade needs confirmation. The trade itself stays
      // open server-side and can be rejoined from Social → Trades.
      if (overlay === "trade" && (v !== "trade" || closing) && tradeActive) {
        setPendingLeaveView(closing ? base : v);
        return false;
      }
      setMenuOpen(false);
      if (v !== "bag") setDeepLinkItem(null);
      if (v !== "trade") {
        setIncomingTradeId(null);
        setTradeTarget(null);
      }
      // Moving on from the profile: Back no longer goes anywhere special.
      if (v !== "friends") setProfileReturn(null);
      // The big window: Stats and the Herzie window side by side.
      const big = bigWindowRef.current;
      if (big && v === "stats" && isInventory(overlay)) {
        setStatsBeside((beside) => (toggle ? !beside : true));
        return true;
      }
      if (closing && isInventory(v) && big && statsBeside) {
        // The Herzie window closes; Stats stays, on its own.
        setStatsBeside(false);
        setOverlay("stats");
        return true;
      }
      if (big && isInventory(v) && overlay === "stats") setStatsBeside(true);
      if (closing) {
        setOverlay(null);
        return true;
      }
      if (isBase(v) ? v === base && !overlay : v === overlay) {
        setRootKeys((keys) => ({ ...keys, [v]: (keys[v] ?? 0) + 1 }));
      }
      setView(v);
      return true;
    },
    [base, overlay, tradeActive, setView, statsBeside, hatching],
  );

  // Walking off at Home: out into the Town.
  useEffect(
    () => homeMode.onExitRequest(() => switchView("events")),
    [switchView],
  );

  // Stable, so the always-mounted InventoryView (memo) doesn't re-render on
  // every App render.
  const onInventoryPanel = useCallback(
    (p: string) => switchView(p as HerzieTab),
    [switchView],
  );

  /** "c" shortcut: go home and focus the chat. Mid-trade this routes through
   * the leave-trade confirmation like every other view switch. */
  /** The Town's 3D world is on screen: it fills the window, and the chat
   * floats over it. */
  const townWorld = base === "events" && eventsScreen === "world";
  // The big window (bigWanted): only while the world is on screen, the
  // Town's or Home's — another tab gets the small window back, and coming
  // back to the world grows it again.
  const bigWindow = (townWorld && (bigWanted || fullscreen)) || homeBig;
  bigWindowRef.current = bigWindow;
  // Stats only stands beside the Herzie window in the big window.
  if (statsBeside && (!bigWindow || !isInventory(overlay))) {
    setStatsBeside(false);
  }
  const statsBesideOpen = statsBeside && bigWindow && isInventory(overlay);
  // The window button (or Z): not in full screen, there's no window size
  // to pick there.
  const canToggleWindow =
    canResizeWindow &&
    !fullscreen &&
    (townWorld || (base === "home" && homeInWorld));
  // Not while the world loads at launch: the window opens at the player's
  // size (tray.rs open_big_window) and stays so until there's a screen to
  // size it for.
  // Nor before the first state arrives (a reload): its placeholder has no
  // herzie, which would read as logged out and shrink the window for a beat.
  // Nor in full screen: the OS has the window's frame, and hands back the
  // one from before on the way out, which this then sizes for the screen.
  useEffect(() => {
    if (!hydrated || fullscreen) return;
    // Logged out there's no world coming: the small window at once.
    if (worldLoading && rawState.isOnline) return;
    herzies.setWindowBig(bigWindow).catch(() => {});
  }, [bigWindow, worldLoading, rawState.isOnline, hydrated, fullscreen]);
  // The menu says Full screen or Exit full screen: ask the window afresh as
  // it opens, in case a resize went by unheard.
  useEffect(() => {
    if (menuOpen) refreshFullscreen();
  }, [menuOpen]);
  // The boss's end screen is up over the Town: the chat steps aside.
  const endScreen = endScreenUp && townWorld;

  /** Where the chat is shown (see chatPanel). */
  const chatOnScreen = base === "home" || townWorld;
  /** ...and not under a window: its keys (Enter, c) are the window's. Nor
   * in the tutorial, which has no chat. */
  const chatReachable = chatOnScreen && !overlay && !tutorialLocked;

  const requestOpenChat = useCallback(() => {
    // The Town carries its own chat, so open that one where it is (closing
    // any window over it).
    if (townWorld) {
      if (!overlay || switchView(overlay, true)) setOpenChatRequested(true);
    } else if (switchView("home")) {
      setOpenChatRequested(true);
    } else {
      openChatAfterLeaveRef.current = true;
    }
  }, [switchView, townWorld, overlay]);

  /** Escape, a click outside, ...: close the open window, the way
   * re-selecting its tab does (a live trade asks first). */
  const closeWindow = useCallback(() => {
    if (overlay) switchView(overlay, true);
  }, [overlay, switchView]);

  // Keyboard shortcuts (advertised in the nav and menu). Skipped
  // while typing in an input so chat/search fields don't switch views.
  useEffect(() => {
    if (!state.isOnline || !herzie || hatching) return;

    const shortcuts: Record<string, View> = {
      h: "home",
      o: "profile",
      i: "deck",
      b: "bag",
      j: "stats",
      k: "skills",
      t: "events",
      f: "friends",
      g: "band",
      l: "leaderboard",
      u: "quests",
      p: "store",
    };

    const handler = (event: KeyboardEvent) => {
      // Cmd+W (macOS): close the window, as the red button does. Herzies
      // keeps running in the menu bar (tray.rs).
      if (
        IS_MAC &&
        event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "w"
      ) {
        event.preventDefault();
        if (isTauri())
          getCurrentWindow()
            .close()
            .catch(() => {});
        return;
      }
      // The tutorial: only the window's size, the World once it's time for
      // it (and back), and then the bag.
      if (tutorialLocked) {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === "z" && canToggleWindow) toggleBigWindow();
        else if (tutorialWorld && (key === "t" || key === "h"))
          switchView(key === "t" ? "events" : "home");
        else if (tutorialBag && key === "b") switchView("bag", true);
        return;
      }
      // Settings: macOS's conventional Cmd+, (Ctrl+, on Windows/Linux) —
      // works from any view/focus.
      if (
        (event.metaKey || event.ctrlKey) &&
        !(event.metaKey && event.ctrlKey) &&
        !event.altKey &&
        event.key === ","
      ) {
        event.preventDefault();
        switchView("settings", true);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      )
        return;
      // Enter opens the chat where it's on screen (Home, the Town), like
      // a game's chat key — but not off a focused button or link, which
      // Enter presses.
      if (
        event.key === "Enter" &&
        chatReachable &&
        target?.tagName !== "BUTTON" &&
        target?.tagName !== "A" &&
        target?.tagName !== "SELECT"
      ) {
        event.preventDefault();
        setOpenChatRequested(true);
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z" && canToggleWindow) {
        toggleBigWindow();
        return;
      }
      if (key === "c") {
        // Without this the same keydown types a "c" into the freshly focused
        // chat input.
        event.preventDefault();
        requestOpenChat();
        return;
      }
      if (key === "m") {
        setMenuOpen((open) => !open);
        return;
      }
      const v = shortcuts[key];
      if (!v) return;
      if (v === "home" && homeBlocked) return;
      // Skills once there's a class.
      if (v === "skills" && !herzie.class) return;
      // The Band window once there's a band; until then, where to get one.
      if (v === "band" && !hasBand) {
        notify("You're not in a band. Pepper at the Town Hall can help.", {
          kind: "info",
        });
        return;
      }
      switchView(v, true);
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    state.isOnline,
    herzie,
    hatching,
    switchView,
    requestOpenChat,
    chatReachable,
    homeBlocked,
    hasBand,
    canToggleWindow,
    tutorialLocked,
    tutorialWorld,
    tutorialBag,
  ]);

  // The band's gone (left, kicked, disbanded): so is its window.
  useEffect(() => {
    if (overlay === "band" && !hasBand) switchView("band", true);
  }, [overlay, hasBand, switchView]);

  // The Profile window: show the cached profile at once, then the fresh one.
  const selfCode = herzie?.friendCode;
  const cachedSelf = selfCode ? state.friends[selfCode] : undefined;
  const profileOpen = overlay === "profile";
  // biome-ignore lint/correctness/useExhaustiveDependencies: fetched each time the window opens, not on every friends push
  useEffect(() => {
    if (!profileOpen || !selfCode) return;
    if (cachedSelf) setSelfProfile(cachedSelf);
    let live = true;
    herzies
      .friendLookup([selfCode])
      .then((result) => {
        if (live && result[selfCode]) setSelfProfile(result[selfCode]);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [profileOpen, selfCode]);

  // Where Home's stage sits (see useStageAlignment).
  const herzieStageTop = useHomeStageOffset();
  // The deck or the bag over Home: the herzie steps back and up, above it.
  // (In the big window the windows hang in their own column, clear of it.)
  const inventoryOnHome = base === "home" && !homeBig && isInventory(overlay);
  const windowHeight = useWindowHeight();
  /** The stage's top as drawn: raised over the deck or the bag. */
  const homeStageTop =
    herzieStageTop === null
      ? null
      : inventoryOnHome
        ? Math.min(
            herzieStageTop,
            Math.round(windowHeight / 2) - 12 - HERZIE_STAGE_HEIGHT,
          )
        : herzieStageTop;
  // Home's framing, for the world's camera when Home's shown in it: the
  // feet where the stand-in's stand (the view starts 12px down, under the
  // app's padding), as big, as far back.
  // In the big window Home's cards hang top left, as the Town's do there:
  // the herzie stands in the middle of the window, as big for the window
  // as it is in the small one.
  useEffect(() => {
    homeMode.setFrame(
      homeBig
        ? {
            feetY: Math.round(windowHeight * HOME_BIG_FEET),
            viewHeight: HOME_VIEW_HEIGHT,
            zoom: Math.min(
              HOME_BIG_MAX_ZOOM,
              Math.max(1, windowHeight / SMALL_WINDOW_HEIGHT),
            ),
            big: true,
          }
        : homeStageTop === null
          ? null
          : {
              feetY:
                12 + homeStageTop + HERZIE_STAGE_HEIGHT - STAGE_FLOOR_INSET,
              viewHeight: HOME_VIEW_HEIGHT,
              zoom: inventoryOnHome ? HOME_INVENTORY_ZOOM : 1,
            },
    );
  }, [homeStageTop, inventoryOnHome, homeBig, windowHeight]);

  if (!hydrated) {
    return <LoadingSplash />;
  }

  if (state.loggingIn) {
    return <LoadingSplash label="loading your herzie" />;
  }

  if (previewLoading) {
    return <LoadingSplash label="loading your herzie" hint="esc to close" />;
  }

  if (!state.isOnline) {
    return <SplashScreen />;
  }

  const handleConfirmLeaveTrade = () => {
    const v = pendingLeaveView;
    const openChat = openChatAfterLeaveRef.current;
    openChatAfterLeaveRef.current = false;
    setPendingLeaveView(null);
    if (!v) return;
    // Remount TradeView so it stops polling; the trade stays alive server-side
    // and is rejoinable from the Trades tab.
    setTradeTarget(null);
    setIncomingTradeId(null);
    setTradeViewGeneration((g) => g + 1);
    setTradeActive(false);
    if (v !== "bag") setDeepLinkItem(null);
    setView(v);
    if (openChat && v === "home") setOpenChatRequested(true);
  };

  const handleStayInTrade = () => {
    openChatAfterLeaveRef.current = false;
    setPendingLeaveView(null);
  };

  const handleSpawnDebugDrop = (diceOnly = false) => {
    herzies.spawnDebugDrop(diceOnly).catch(() => {});
  };

  const handleStartTrade = (code: string) => {
    rememberTradeReturnView();
    setTradeTarget(code);
    setTradeViewGeneration((g) => g + 1);
    switchView("trade");
  };

  /** Re-enter an ongoing trade from the Social → Trades tab. */
  const handleResumeTrade = (tradeId: string) => {
    rememberTradeReturnView();
    setIncomingTradeId(tradeId);
    setTradeTarget(null);
    setTradeViewGeneration((g) => g + 1);
    switchView("trade");
  };

  const pendingIncoming = state.pendingTradeRequest ?? null;
  // Requests wait out the tutorial, as the update notice does.
  const showIncomingTradeOverlay =
    !tutorialLocked &&
    pendingIncoming &&
    pendingIncoming.tradeId !== ignoredIncomingTradeId &&
    !(
      overlay === "trade" &&
      incomingTradeId != null &&
      incomingTradeId === pendingIncoming.tradeId
    );

  const handleJoinIncomingTrade = () => {
    if (!pendingIncoming) return;
    rememberTradeReturnView();
    setIncomingTradeId(pendingIncoming.tradeId);
    setTradeTarget(null);
    setTradeViewGeneration((g) => g + 1);
    switchView("trade");
  };

  const handleIgnoreIncomingTrade = async () => {
    if (!pendingIncoming || incomingTradeDeclineBusy) return;
    setIncomingTradeDeclineBusy(true);
    try {
      const ok = await herzies.tradeCancel(pendingIncoming.tradeId);
      if (ok) {
        setIgnoredIncomingTradeId(pendingIncoming.tradeId);
        addLog(`Declined trade from ${pendingIncoming.fromName}`);
      } else {
        addLog("Couldn't decline trade — try again");
      }
    } finally {
      setIncomingTradeDeclineBusy(false);
    }
  };

  const pendingFriend = state.pendingFriendRequest ?? null;
  const showIncomingFriendOverlay =
    !tutorialLocked &&
    pendingFriend &&
    pendingFriend.requestId !== ignoredFriendRequestId &&
    !(overlay === "friends" && friendsTab === "requests");

  const handleAcceptFriendRequest = async () => {
    if (!pendingFriend || friendOverlayBusy) return;
    setFriendOverlayBusy("accept");
    try {
      const result = await herzies.friendRequestAccept(pendingFriend.requestId);
      // Success is logged by the backend ("Added friend …"), with their name.
      if (result.success) setIgnoredFriendRequestId(pendingFriend.requestId);
      else addLog(result.message);
    } finally {
      setFriendOverlayBusy(null);
    }
  };

  const handleDeclineFriendRequest = async () => {
    if (!pendingFriend || friendOverlayBusy) return;
    setFriendOverlayBusy("decline");
    try {
      const result = await herzies.friendRequestDecline(
        pendingFriend.requestId,
      );
      if (result.success) {
        setIgnoredFriendRequestId(pendingFriend.requestId);
        addLog(`Declined friend request from ${pendingFriend.fromName}`);
      } else {
        addLog(result.message);
      }
    } finally {
      setFriendOverlayBusy(null);
    }
  };

  const handleDismissFriendRequest = () => {
    if (!pendingFriend || friendOverlayBusy) return;
    setIgnoredFriendRequestId(pendingFriend.requestId);
  };

  // The newest band invite not yet answered or dismissed, once the friend
  // prompt is out of the way: one prompt at a time.
  const pendingBandInvite =
    state.band?.invites.find((i) => !dismissedBandInvites.has(i.id)) ?? null;
  const showBandInviteOverlay =
    pendingBandInvite &&
    !showIncomingFriendOverlay &&
    !(overlay === "friends" && friendsTab === "requests");

  const handleDismissBandInvite = () => {
    if (!pendingBandInvite || bandInviteBusy) return;
    setDismissedBandInvites((seen) => new Set(seen).add(pendingBandInvite.id));
  };

  const handleAnswerBandInvite = async (accept: boolean) => {
    if (!pendingBandInvite || bandInviteBusy) return;
    setBandInviteBusy(accept ? "join" : "decline");
    setBandInviteRefused(null);
    try {
      // Joining is said by the answer itself (lib/band.ts); an answered
      // invite leaves the state with the reply.
      const error = await answerBandInvite(pendingBandInvite, accept);
      if (error) setBandInviteRefused({ id: pendingBandInvite.id, error });
    } finally {
      setBandInviteBusy(null);
    }
  };

  // The chat docks under Home, and floats over the Town's world. Not in
  // the tutorial.
  const chatPanel =
    herzie && chatOnScreen && !tutorialLocked ? (
      <ChatPanel
        activityLog={activityLog}
        isOnline={state.isOnline}
        messages={state.chatMessages}
        inventory={state.inventory}
        friends={state.friends}
        herzie={herzie}
        nowPlaying={state.nowPlaying}
        pendingFriendCodes={[
          ...state.incomingFriendRequests.map((r) => r.friendCode),
          ...state.outgoingFriendRequests.map((r) => r.friendCode),
        ]}
        openRequested={openChatRequested}
        onOpenHandled={() => setOpenChatRequested(false)}
        onOpenProfile={(code) => {
          setChatProfileCode(code);
          switchView("friends");
        }}
        onStartTrade={handleStartTrade}
        onActivity={addLog}
        frosted={townWorld}
        big={bigWindow}
      />
    ) : null;

  return (
    <div
      data-tauri-drag-region
      ref={hostHerzies}
      className={cn(
        "relative flex h-screen flex-col p-3",
        ghostMode && "grayscale",
      )}
    >
      {(launching || waking) && (
        <LoadingSplash overlay label="loading world" launch={launching} />
      )}
      {/* Across the top, past the padding: a strip to drag the window by. */}
      <TitleBar className="absolute inset-x-0 top-0" />
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          // The Town's 3D world fills the whole window, out past the app's
          // padding. The chat floats over it (the dock).
          townWorld && "-m-3",
          // Home supplies its own bottom breathing room (HomeView's now-playing
          // bar) so its artist-image background can reach the chat's top
          // border instead of stopping short of an outer margin.
          base !== "home" && !townWorld && "mb-2",
        )}
      >
        {/* The night a herzie hatches under, where Home's sky goes. */}
        {hatchSkyShown ? <HatchSky fading={!hatchStage} /> : null}
        {/* Home's sky (an equipped scenery item's), under the world: it
            shows as the world fades away round the herzie at Home. */}
        {homeSkyShown && herzie && !hatchStage ? (
          <HomeSky
            userId={herzie.friendCode}
            isPlaying={!!state.nowPlaying}
            equipped={state.equipped}
            paused={base !== "home"}
          />
        ) : null}
        <div
          className={cn(
            "min-h-0 flex-1 flex-col",
            // Under Home too: Home is the world, seen from in front of your
            // herzie (town/homeMode), filling the window behind Home's own
            // cards.
            base === "events" ? "flex" : "fixed inset-0 z-0 flex",
          )}
        >
          <EventsView
            band={state.band}
            eventsTabVisible={base === "events"}
            homeShown={base === "home"}
            windowOpen={!!overlay}
            // A visitor on the big window's panel wherever the window's big
            // (its own size, or full screen); in the small window, it fills
            // the window.
            expanded={
              ((bigWanted || fullscreen) && base === "events") || homeBig
            }
            onSelectedChange={setEventsPanel}
            onChooseClass={openClassChoice}
            panelHost={panelHost}
            chatOverlay
            chatMessages={state.chatMessages}
            rootKey={rootKeys.events ?? 0}
            openRequest={townOpen}
            debugForceActive={hasActiveEventOverride}
            debugForceBoss={debugBossOverride}
            debugForceMerchant={debugMerchantOverride}
            debugForceTreatTrader={debugTreatTraderOverride}
            onScreenChange={setEventsScreen}
            onEventsRunning={setEventsRunning}
            onLoaded={onEventsIn}
            equipped={
              classOverride
                ? withClassGear(state.equipped, classOverride)
                : state.equipped
            }
            units={state.units}
            currency={state.inventoryCurrency}
            onLog={addLog}
            playerSeed={herzie?.friendCode}
            playerStage={stageOverride ?? herzie?.stage}
            playerStatPoints={herzie?.statPoints}
            playerClass={classOverride ?? herzie?.class ?? null}
            playerProfile={
              herzie
                ? {
                    friendCode: herzie.friendCode,
                    name: herzie.name,
                    level: herzie.level,
                    progress: levelProgress(herzie),
                    xp: herzie.xp,
                    multipliers: state.multipliers,
                    classLabel: classLabelOf(classOverride ?? herzie.class),
                    title: herzie.title ?? null,
                    nowPlaying: state.nowPlaying,
                  }
                : undefined
            }
            musicPlaying={!!state.nowPlaying}
            onOpenProfile={(code) => {
              // Back from this profile returns to the Town.
              setChatProfileCode(code);
              if (switchView("friends")) setProfileReturn("events");
            }}
          />
        </div>
        {/* Home's herzie, over Home's stage (see useStageAlignment). Hidden,
            never unmounted, elsewhere, so coming back keeps its rotation and
            animation. A zero-height row, so it positions against the view's
            top edge without being a containing block for anything else. */}
        <div
          className={cn(
            "relative h-0 shrink-0 transition-opacity ease-out",
            // Kept under a window: Home's windows sit low on clearer glass,
            // so the herzie stays in view.
            (base !== "home" ||
              herzieStageTop === null ||
              !standInShown ||
              hatchStage) &&
              "hidden",
            // The world's herzie has taken over: this one fades out from
            // under it, standing in the same spot.
            homeInWorld && "pointer-events-none opacity-0",
          )}
          style={{ transitionDuration: `${HOME_STAND_IN_FADE_MS}ms` }}
        >
          {/* data-window-safe: grabbing the herzie to spin it leaves the
              deck or the bag open. */}
          <div
            data-window-safe
            className="absolute inset-x-0 flex items-center justify-center transition-[top] ease-out"
            style={{
              // With the deck or the bag open (the bottom half), raised so
              // its floor meets the window's top (the view starts 12px
              // down, under the app's padding), never lowered. Moved by
              // `top`, not a transform: that would trap the sky's
              // position: fixed. In plain px, so the change animates.
              top: homeStageTop ?? 0,
              height: HERZIE_STAGE_HEIGHT,
              transitionDuration: `${HOME_INVENTORY_RAISE_MS}ms`,
            }}
          >
            {herzie && (
              <HerzieWithSky
                userId={herzie.friendCode}
                stage={stageOverride ?? herzie.stage}
                isPlaying={!!state.nowPlaying}
                musicBeat={currentMusicBeat}
                equipped={
                  classOverride
                    ? withClassGear(state.equipped, classOverride)
                    : state.equipped
                }
                paused={base !== "home" || homeInWorld}
                // Once Home's in the world, its sky is HomeSky's.
                showSky={!homeInWorld}
                grounded
                zoom={inventoryOnHome ? HOME_INVENTORY_ZOOM : 1}
                zoomEase={HOME_INVENTORY_ZOOM_EASE}
              />
            )}
          </div>
        </div>
        <div
          className={cn(
            // Over the world, which lies under it at Home (positioned, after
            // it: no z-index, so the player card's own z-50 still lifts it
            // over the herzie canvas).
            "relative min-h-0 flex-1 flex-col transition-opacity duration-500",
            base === "home" ? "flex" : "hidden",
            homeInWorld && "pointer-events-none",
            // Laid out all the same (Home's stage is measured from it).
            hatchStage && "invisible opacity-0",
            choosingHerzie && "opacity-0",
          )}
          inert={choosingHerzie}
        >
          <HomeView
            state={state}
            active={base === "home"}
            inWorld={homeInWorld}
            big={homeBig}
            onOpenProfile={
              tutorialLocked ? undefined : () => switchView("profile")
            }
            onActivity={addLog}
          />
        </div>
      </div>

      {/* The dock: the chat, at the bottom. Over the Town it floats on the
          world; elsewhere it sits under the view. A zero-height row over the
          Town: the world keeps its full height underneath. In the big window
          it keeps the small window's width, bottom left. */}
      <div
        className={cn(
          "relative -mx-3 transition-opacity duration-500",
          townWorld && "h-0",
          hatchStage && "invisible opacity-0",
          choosingHerzie && "opacity-0",
        )}
        inert={choosingHerzie}
      >
        <div
          ref={observeDock}
          className={cn(
            // Room under the chat for the nav's row (20px, 6px apart; the
            // nav itself is fixed, below), then 12px as at the sides: over
            // the Town, flush with the window's bottom (-mb-3 undoes the
            // app's pb-3) and its own 12px; elsewhere the app's pb-3.
            "px-3",
            // In the big window the nav's at the bottom right, so the chat
            // comes down to the window's bottom margin.
            townWorld
              ? cn(
                  "absolute inset-x-0 bottom-0 z-40 -mb-3",
                  bigWindow ? "pb-3" : "pb-[38px]",
                )
              : // Its own layer, over the screens but under the overlay
                // windows (z-60): the expanded chat stays inside it.
                cn("relative z-55", bigWindow ? "pb-0" : "pb-[26px]"),
          )}
        >
          <div className={cn(bigWindow && "w-[356px]")}>
            {/* The boss's end screen covers the Town: the chat folds away
                under it (fading, and its space closing), and back after. */}
            <div
              className={cn(
                "grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-300",
                endScreen && "pointer-events-none grid-rows-[0fr] opacity-0",
              )}
            >
              <div className={cn("min-h-0", endScreen && "overflow-hidden")}>
                {chatPanel}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* The visitor panel's host (EventsView): fixed, it covers Home or the
          Town, under the nav and the windows. */}
      <div ref={setPanelHost} className="contents" />

      {/* The nav, under the chat: Home/World, Events, Menu. Fixed on its own
          row at the window's bottom (the dock and the windows keep clear of
          it), over the windows, so it's always in reach. Folds away with the
          chat under the boss's end screen. data-window-safe: a press here
          isn't "outside" an open window (the nav switches or closes windows
          itself). */}
      {herzie && (
        <div
          className={cn(
            "pointer-events-none fixed bottom-3 z-65 flex transition-opacity duration-300",
            // The big window: the nav at the bottom right, together.
            bigWindow ? "right-3" : "inset-x-3",
            (endScreen || hatchStage || choosingHerzie) && "opacity-0",
          )}
          inert={choosingHerzie}
        >
          <div
            data-window-safe
            // The chat's width; only the buttons take the mouse, so the gap
            // between them leaves the Town clickable.
            className={cn(
              "w-full",
              !endScreen &&
                !hatchStage &&
                !choosingHerzie &&
                "[&_button]:pointer-events-auto",
            )}
          >
            {/* Just hatched: nothing to press until its guide's there. */}
            {tutorial.arriving ? null : tutorialLocked && tutorial.step ? (
              <TutorialBar
                step={tutorial.step}
                base={base}
                onGo={switchView}
                bagOpen={bagShown}
                onBag={() => switchView("bag", true)}
              />
            ) : (
              <TabBar
                view={view}
                base={base}
                homeBlocked={homeBlocked}
                setView={(v) => switchView(v, true)}
                menuOpen={menuOpen}
                setMenuOpen={setMenuOpen}
                hasSkills={!!herzie.class}
                hasBand={hasBand}
                landing={menuLanding}
                windowSize={
                  canToggleWindow
                    ? { expanded: bigWindow, onToggle: toggleBigWindow }
                    : null
                }
                fullscreen={
                  isTauri()
                    ? {
                        on: fullscreen,
                        onToggle: () => {
                          herzies.setFullscreen(!fullscreen).catch(() => {});
                        },
                      }
                    : null
                }
                // Only once the server knows stat points: before that,
                // every herzie would show its whole back pay unspendable.
                unspentPoints={
                  herzie.statPoints
                    ? statPoints(herzie.level, herzie.statPoints).unspent
                    : 0
                }
                // The bulletin board's panel, over Home or the Town alike
                // (closing any window over them); again, and it closes.
                eventsOpen={eventsPanel === BULLETIN_KEY}
                onEvents={() => {
                  if (eventsPanel === BULLETIN_KEY) requestScreen(null);
                  else if (!overlay || switchView(overlay, true)) {
                    requestScreen(BULLETIN_KEY);
                  }
                }}
                eventsRunning={
                  eventsRunning +
                  Number(hasActiveEventOverride) +
                  Number(debugBossOverride) +
                  Number(debugMerchantOverride) +
                  Number(debugTreatTraderOverride)
                }
              />
            )}
          </div>
        </div>
      )}

      {/* The windows over Home or the Town (OverlayWindow). Mounted all
          along, like the screens, so each keeps its state between visits.
          The herzie's own are keyed by it, so they're made anew for
          another herzie: what each had open or picked was the last one's.
          They're siblings, so each key names its window too. */}
      {herzie && (
        <OverlayWindow
          key={`profile:${herzie.id}`}
          open={overlay === "profile"}
          onClosed={windowClosed("profile")}
          onClose={closeWindow}
          // The player's own profile is part of Social.
          title="Social"
          narrow={bigWindow}
          side="right"
          onHome={base === "home"}
          inTown={townWorld}
        >
          {selfProfile ? (
            <ProfileView
              profile={{
                // The synced profile's nowPlaying.albumArtUrl only ever holds
                // the Cover Art Archive's art (see sync_tick in lib.rs — the local system
                // artwork data: URL is never synced). Prefer the live local
                // value here, which does include it, whenever it's still the
                // same track — avoids a stale mismatch right after a track
                // change, before the next sync tick catches up.
                ...(selfProfile.nowPlaying &&
                state.nowPlaying &&
                state.nowPlaying.title === selfProfile.nowPlaying.title &&
                state.nowPlaying.artist === selfProfile.nowPlaying.artist &&
                state.nowPlaying.albumArtUrl
                  ? {
                      ...selfProfile,
                      nowPlaying: {
                        ...selfProfile.nowPlaying,
                        albumArtUrl: state.nowPlaying.albumArtUrl,
                      },
                    }
                  : selfProfile),
                // The title just put on, before the profile's next fetch.
                title: herzie.title ?? null,
              }}
              isSelf
              myBand={state.band?.membership}
              isFriend
              stageOverride={stageOverride}
              active={windowShown("profile")}
              onTrade={() => {}}
              onAdd={() => {}}
              onRemove={() => {}}
            />
          ) : (
            <div className="pt-5 text-center text-ui text-text-dim">
              Loading...
            </div>
          )}
        </OverlayWindow>
      )}

      {/* The deck and the bag: one window, a tab each (the menu has an item
          for each too). InventoryView portals into it. */}
      {herzie && (
        <Fragment key={`inventory:${herzie.id}`}>
          <OverlayWindow
            open={isInventory(overlay)}
            onClosed={() =>
              setLeavingOverlay((l) => (isInventory(l) ? null : l))
            }
            onClose={closeWindow}
            title="Herzie"
            narrow={bigWindow}
            // The big window: the character screen, on the right.
            side="right"
            wide={bigWindow}
            onHome={base === "home"}
            inTown={townWorld}
            half
            fit
          >
            <div
              ref={setInventorySlot}
              className="flex min-h-0 flex-1 flex-col"
            />
          </OverlayWindow>
          <InventoryView
            herzie={herzie}
            initialItem={deepLinkItem}
            // An inventory with items but no copies is a cache from before
            // copies existed: laying out an empty bank from it would show the
            // player nothing until the first sync (and indefinitely offline),
            // so it counts as not loaded yet.
            loaded={
              state.inventory != null &&
              (state.units.length > 0 ||
                Object.keys(state.inventory).length === 0)
            }
            units={state.units}
            currency={state.inventoryCurrency}
            equipped={state.equipped}
            onToggleEquip={toggleEquip}
            onPredictUnits={predict}
            bankExpansions={state.bankExpansions}
            onLog={addLog}
            slot={inventorySlot}
            open={isInventory(overlay)}
            panel={inventoryPanel}
            onPanelChange={onInventoryPanel}
            onTabLanded={onTabLanded}
            wide={bigWindow}
          />
        </Fragment>
      )}

      {herzie && (
        <OverlayWindow
          key={`stats:${herzie.id}`}
          open={overlay === "stats" || statsBesideOpen}
          onClosed={windowClosed("stats")}
          onClose={statsBesideOpen ? () => setStatsBeside(false) : closeWindow}
          title="Stats"
          noStage
          narrow={bigWindow}
          onHome={base === "home"}
          inTown={townWorld}
          fit
        >
          <StatsWindow
            herzie={herzie}
            // Read off the copies, so each worn one counts at its own
            // upgrade level.
            stats={getHerzieStatsFromUnits(state.units)}
            open={overlay === "stats" || statsBesideOpen}
            tab={statsTab}
            onTabChange={setStatsTab}
            refreshKey={(rawState.newTitles ?? []).join()}
            onLog={addLog}
          />
        </OverlayWindow>
      )}

      {herzie?.class && (
        <OverlayWindow
          key={`skills:${herzie.id}`}
          open={overlay === "skills"}
          onClosed={windowClosed("skills")}
          onClose={closeWindow}
          title="Skills"
          narrow={bigWindow}
          onHome={base === "home"}
          inTown={townWorld}
          fit
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <SkillsPanel herzieClass={herzie.class} skills={state.skills} />
          </div>
        </OverlayWindow>
      )}

      {herzie && (
        <OverlayWindow
          key={`friends:${herzie.id}`}
          open={overlay === "friends"}
          onClosed={windowClosed("friends")}
          onClose={closeWindow}
          title="Social"
          narrow={bigWindow}
          side="right"
          onHome={base === "home"}
          inTown={townWorld}
        >
          <FriendsView
            herzie={herzie}
            friends={state.friends}
            incomingRequests={state.incomingFriendRequests}
            band={state.band}
            outgoingRequests={state.outgoingFriendRequests}
            onStartTrade={handleStartTrade}
            onResumeTrade={handleResumeTrade}
            stageOverride={stageOverride}
            openProfileCode={chatProfileCode}
            onProfileOpened={() => setChatProfileCode(null)}
            onProfileBack={() => {
              if (profileReturn) switchView(profileReturn);
            }}
            openedFromTown={profileReturn === "events"}
            tab={friendsTab}
            onTabChange={setFriendsTab}
            onActivity={addLog}
            active={windowShown("friends")}
            rootKey={rootKeys.friends ?? 0}
          />
        </OverlayWindow>
      )}

      {herzie && (
        <OverlayWindow
          key={`band:${herzie.id}`}
          open={overlay === "band"}
          onClosed={windowClosed("band")}
          onClose={closeWindow}
          title="Band"
          narrow={bigWindow}
          onHome={base === "home"}
          inTown={townWorld}
        >
          <BandView
            band={state.band}
            myCode={herzie.friendCode}
            active={windowShown("band")}
            onOpenProfile={(code) => {
              if (code === herzie.friendCode) {
                switchView("profile");
                return;
              }
              setChatProfileCode(code);
              switchView("friends");
            }}
          />
        </OverlayWindow>
      )}

      {herzie && (
        <OverlayWindow
          key={`quests:${herzie.id}`}
          open={overlay === "quests"}
          onClosed={windowClosed("quests")}
          onClose={closeWindow}
          title="Quests"
          narrow={bigWindow}
          onHome={base === "home"}
          inTown={townWorld}
        >
          <QuestsView active={windowShown("quests")} band={state.band} />
        </OverlayWindow>
      )}

      {herzie && (
        <OverlayWindow
          key={`leaderboard:${herzie.id}`}
          open={overlay === "leaderboard"}
          onClosed={windowClosed("leaderboard")}
          onClose={closeWindow}
          title="Leaderboard"
          narrow={bigWindow}
          side="right"
          onHome={base === "home"}
          inTown={townWorld}
        >
          <LeaderboardView
            herzieName={herzie.name}
            bandTag={
              state.band?.membership?.founded
                ? state.band.membership.tag
                : undefined
            }
            active={windowShown("leaderboard")}
          />
        </OverlayWindow>
      )}

      {herzie && (
        <OverlayWindow
          key={`trade:${herzie.id}`}
          open={overlay === "trade"}
          onClosed={windowClosed("trade")}
          onClose={closeWindow}
          title="Trade"
          titleClassName="text-purple"
          narrow={bigWindow}
          onHome={base === "home"}
          inTown={townWorld}
        >
          <TradeView
            key={tradeViewGeneration}
            herzie={herzie}
            initialTarget={tradeTarget}
            initialTradeId={incomingTradeId}
            units={state.units}
            currency={state.inventoryCurrency}
            onActiveChange={setTradeActive}
            onClose={() => {
              setTradeTarget(null);
              setIncomingTradeId(null);
              setTradeViewGeneration((g) => g + 1);
              setTradeActive(false);
              // Back to the window the trade started from (Social, say), or
              // to the screen underneath.
              setOverlay(tradeReturnViewRef.current);
            }}
          />
        </OverlayWindow>
      )}

      {herzie && (
        <OverlayWindow
          open={overlay === "herzies"}
          onClosed={windowClosed("herzies")}
          onClose={closeWindow}
          title="Select herzie"
          centered
          inTown={townWorld}
          noStage
          className="overflow-y-auto"
        >
          <SelectHerzieView
            active={windowShown("herzies")}
            herzieId={herzie.id}
            // Opening it goes Home (setView); out where there's no Home to
            // go to, it opens where you are.
            blocked={
              tradeActive
                ? "Finish or leave your trade first."
                : base !== "home"
                  ? "You can't swap herzies out here. Head back to Town first."
                  : null
            }
            swapping={hatch.swap}
            onSwap={async (ask) => {
              // The hole opens at Home, and this window shuts with every
              // other (a hatching has Home to itself): the swap's seen.
              if (!(await swapOut())) return;
              try {
                await ask();
              } catch (e) {
                // The hole gives the herzie back, and the window says why.
                failSwap();
                setOverlay("herzies");
                throw e;
              }
            }}
            onHatch={() => {
              if (switchView("home")) hatchAnother();
            }}
          />
        </OverlayWindow>
      )}

      <OverlayWindow
        open={overlay === "store"}
        onClosed={windowClosed("store")}
        onClose={closeWindow}
        title="Premium"
        titleClassName="text-yellow"
        narrow={bigWindow}
        onHome={base === "home"}
        inTown={townWorld}
      >
        <StoreView
          inventory={state.inventory}
          currency={state.inventoryCurrency}
          equipped={state.equipped}
          bankExpansions={state.bankExpansions}
          emotes={state.emotes}
          active={windowShown("store")}
        />
      </OverlayWindow>

      <OverlayWindow
        open={overlay === "settings"}
        onClosed={windowClosed("settings")}
        onClose={closeWindow}
        title="Settings"
        narrow={bigWindow}
        onHome={base === "home"}
        inTown={townWorld}
      >
        <SettingsView
          state={state}
          stageOverride={stageOverride}
          onStageOverride={setStageOverride}
          classOverride={classOverride}
          onClassOverride={setClassOverride}
          onTestClassChoice={openClassChoice}
          onPreviewOnboarding={() => {
            if (switchView("home")) previewHatch();
          }}
          onPreviewLoading={() => setPreviewLoading(true)}
          onTestUpdateAlert={() => setTestUpdateOverlay(true)}
          onTestWhatsNew={() => setTestWhatsNewOverlay(true)}
          hasActiveEventOverride={hasActiveEventOverride}
          onToggleActiveEventOverride={() =>
            setHasActiveEventOverride((v) => !v)
          }
          debugBossOverride={debugBossOverride}
          onToggleDebugBoss={() => setDebugBossOverride((v) => !v)}
          debugMerchantOverride={debugMerchantOverride}
          onToggleDebugMerchant={() => setDebugMerchantOverride((v) => !v)}
          debugTreatTraderOverride={debugTreatTraderOverride}
          onToggleDebugTreatTrader={() =>
            setDebugTreatTraderOverride((v) => !v)
          }
          onSpawnDebugDrop={handleSpawnDebugDrop}
          availableUpdate={availableUpdate}
          installStatus={updateInstallStatus}
          updateBlocked={updateBlocked}
          onInstallUpdate={handleInstallUpdate}
        />
      </OverlayWindow>

      {pendingLeaveView && (
        <PromptOverlay
          title="Leave trade?"
          titleId="leave-trade-title"
          onEscape={handleStayInTrade}
          actions={[
            {
              label: "Stay",
              colour: "text-text-dim",
              onClick: handleStayInTrade,
            },
            {
              label: "Leave",
              colour: "text-purple",
              onClick: handleConfirmLeaveTrade,
            },
          ]}
        >
          Are you sure you want to leave? The trade stays open — you can rejoin
          it from Social → Trades.
        </PromptOverlay>
      )}

      {herzie && popups && showIncomingTradeOverlay && pendingIncoming && (
        <IncomingTradeOverlay
          request={pendingIncoming}
          busy={incomingTradeDeclineBusy ? "ignore" : null}
          onJoin={handleJoinIncomingTrade}
          onIgnore={handleIgnoreIncomingTrade}
        />
      )}

      {herzie && popups && showIncomingFriendOverlay && pendingFriend && (
        <IncomingFriendOverlay
          request={pendingFriend}
          busy={friendOverlayBusy}
          onAccept={handleAcceptFriendRequest}
          onDecline={handleDeclineFriendRequest}
          onDismiss={handleDismissFriendRequest}
        />
      )}

      {herzie && showBandInviteOverlay && pendingBandInvite && (
        <IncomingBandInviteOverlay
          invite={pendingBandInvite}
          busy={bandInviteBusy}
          error={
            bandInviteRefused?.id === pendingBandInvite.id
              ? bandInviteRefused.error
              : null
          }
          onJoin={() => handleAnswerBandInvite(true)}
          onDecline={() => handleAnswerBandInvite(false)}
          onDismiss={handleDismissBandInvite}
        />
      )}

      {herzie &&
        popups &&
        !splashShowing &&
        !tutorialLocked &&
        availableUpdate &&
        availableUpdate.version !== dismissedUpdateVersion &&
        overlay !== "settings" && (
          <UpdateAvailableOverlay
            version={availableUpdate.version}
            blocked={updateBlocked}
            onUpdate={handleInstallUpdate}
            onLater={() => setDismissedUpdateVersion(availableUpdate.version)}
            installing={updateInstallStatus.kind === "installing"}
            progress={
              updateInstallStatus.kind === "installing"
                ? {
                    downloaded: updateInstallStatus.downloaded,
                    total: updateInstallStatus.total,
                  }
                : undefined
            }
            error={
              updateInstallStatus.kind === "error"
                ? updateInstallStatus.message
                : undefined
            }
          />
        )}

      {testUpdateOverlay && (
        <UpdateAvailableOverlay
          version="9.9.9-test"
          onUpdate={() => setTestUpdateOverlay(false)}
          onLater={() => setTestUpdateOverlay(false)}
          installing={false}
        />
      )}

      {herzie && popups && classChoice && (
        <ClassChoiceOverlay
          onChoose={async (c) => {
            await herzies.chooseClass(c);
            setClassChoice(false);
          }}
          onLater={() => setClassChoice(false)}
        />
      )}

      {herzie && popups && !splashShowing && whatsNewVersion && (
        <WhatsNewOverlay
          version={whatsNewVersion}
          highlights={
            RELEASE_NOTES.find((entry) => entry.version === whatsNewVersion)
              ?.highlights ?? []
          }
          onClose={() => {
            localStorage.setItem(WHATS_NEW_SEEN_KEY, whatsNewVersion);
            setWhatsNewVersion(null);
          }}
        />
      )}

      {testWhatsNewOverlay && (
        <WhatsNewOverlay
          version="9.9.9-test"
          highlights={[
            "Added a curated 'What's new' modal",
            "Fixed a sample bug for the debug preview",
          ]}
          onClose={() => setTestWhatsNewOverlay(false)}
        />
      )}

      {/* Transparent tint over the whole app; pointer-events-none so the ghost
          toggle and everything else stay interactive. The "music is not
          tracked" copy lives in the now-playing card in HomeView. */}
      {ghostMode && (
        <div className="pointer-events-none fixed inset-0 z-200 bg-black/30" />
      )}

      {/* Nobody yet: a name to give, and nothing else (town/hatch). */}
      {hatchStage && <HatchForm />}

      {/* Short messages that matter now (lib/notices.ts). */}
      {popups && <Notices />}
      {/* New titles, announced (TitleToast). */}
      {herzie && popups && (
        <TitleToasts
          newTitles={rawState.newTitles ?? []}
          onOpenTitles={() => {
            setStatsTab("titles");
            if (overlay !== "stats" && !statsBesideOpen) switchView("stats");
          }}
        />
      )}
    </div>
  );
}

// Pipes the Rust side's `log` output into this webview's console, so backend
// and frontend lines interleave in devtools instead of only reaching the
// terminal running `tauri dev`. The plugin's Webview target emits events; this
// is the subscriber that turns them into console output. Dev builds only, as
// is that target (lib.rs `log_targets`).
if (import.meta.env.DEV) {
  attachConsole().catch(() => {
    // Logging is a debugging aid, never a reason to fail startup.
  });
}

// The launch's timeline (lib/startup), into the app's log beside the
// backend's lines. Not for a launch into the menu bar (at login): with no
// window, nothing loads that's worth timing.
if (isTauri() && !document.hidden) {
  startupLineTo((line) => {
    info(line).catch(() => {});
  });
}
startupMark("js");

const root = createRoot(document?.getElementById("root") ?? document.body);
root.render(<App />);
