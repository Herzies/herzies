import {
  BOBOKU_NAME,
  type CrystalState,
  type Equipped,
  getItem,
  getItemType,
  type ItemType,
  type ItemUnit,
  LIL_PRINCE_NAME,
} from "@herzies/shared";
import { useSyncExternalStore } from "react";
import {
  getCrystal,
  onCrystal,
  setCrystal,
} from "../components/town/crystalState";
import { sfxCrystalLevel, sfxCrystalTick } from "../components/town/sfx";
import { herzies, windowVisibleNow } from "../tauri-bridge";
import { notify } from "./notices";

/**
 * The tutorial: a new herzie's first trip round the game's loop, once, in
 * a couple of minutes, talked through by a spirit at its side (the guide:
 * the Greedy Spirit, drawn there while there's a step; see withGuide). Play
 * music; watch the resonance fill (in seconds, this once); hand it to the
 * Crystal in the World for exp and a few finds; pick them up; see what's
 * to wear in the bag.
 *
 * The server says who's in it (`crystal.tutorial`, set at hatching, and for
 * herzies hatched before it that were still at level 1; cleared by the
 * first attune or a skip) and the Crystal's own state says how far:
 * so it picks up where it was after a restart. What's left after the
 * attune (the finds, the bag) is the app's own to see through, kept in
 * localStorage for the same reason. Until the bag's been seen the app is
 * cut down to what the step needs (`locked`): no menu, no chat, no events,
 * and no World before the resonance is full.
 *
 * The first fill-up is the one thing staged here: the bar fills over
 * TUTORIAL_FILL_MS of music played with the window up, so it's seen
 * filling, and the server is then asked to make it so (`charge`).
 *
 * A herzie hatched here (town/hatch) is alone for a moment first: its guide
 * comes a little after, by a little black hole (town/GuideEntrance), and
 * the tutorial waits for it (`arriving`).
 *
 * The guide's first line is who it is (`intro`): up a line's while, with the
 * app there to be seen, before anything's asked. At the Crystal too: a
 * herzie from before the tutorial may come to it with its resonance long
 * full, and has never met its guide.
 *
 * The guide is back when a class can be chosen (`classDue`), to send the
 * herzie to who teaches them, and gone again once they've talked. Unless a
 * class was chosen with nothing to play it on: then it sends the herzie on
 * to who sells instruments (kept across a restart), who wears a "!" for it
 * (EventsView), and goes once his stall has been seen. Each time it goes,
 * it goes by a hole too (town/GuideExit).
 *
 * Its lines: keys are written `[E]`, and `*words*` are stressed (the
 * guide's bubble draws them so: HeadBubble). Stressed is what the game
 * calls things (the Crystal, the World, resonance, loot, a class, who to
 * find), where a line is about them.
 *
 * Fed by main.tsx (who's logged in, whether music plays, what's owned and
 * open) and by the Crystal as the app last heard it (crystalState).
 */

/** Where the tutorial is. */
export type TutorialStep =
  /** The guide says who it is: nothing's asked yet. */
  | "intro"
  /** Nothing's playing yet. */
  | "play"
  /** Music's been heard: the resonance fills while it plays. */
  | "listen"
  /** The resonance is full: out to the World, to the Crystal. */
  | "attune"
  /** Attuned: what it paid lies on the ground, to be walked over. */
  | "loot"
  /** Something to wear is in the bag: open it and see. */
  | "bag"
  /** The bag's been seen. The app's open again; a goodbye. */
  | "bye"
  /** Later: old enough for a class. Off to who teaches them. */
  | "class"
  /** They've talked: a goodbye. */
  | "classBye"
  /** A class chosen, nothing to play it on: off to who sells instruments. */
  | "instrument"
  /** His stall's been seen: a goodbye. */
  | "instrumentBye";

export type Tutorial = {
  /** The app's cut down to what the tutorial needs. */
  locked: boolean;
  /** Null: no step, and no guide (or the Crystal hasn't been heard from
   * yet). */
  step: TutorialStep | null;
  /** Just hatched, in the tutorial, its guide still on the way: the app's
   * cut down already, with nothing asked yet (no step). town/GuideEntrance
   * brings the guide, and says when it's there (guideArrived). */
  arriving: boolean;
  /** Music is playing. */
  music: boolean;
  /** The resonance bar while the tutorial fills it, 0 to 1; null: the
   * Crystal's own. */
  fill: number | null;
  /** Nothing's played for a while: the line says more. */
  nudge: boolean;
  /** Music was playing before it could be asked for: the line says so. */
  early: boolean;
  /** The wearable just picked up (its item id), lit in the bag; null
   * before there's one. */
  item: string | null;
  /** The bag is open. */
  bagOpen: boolean;
  /** A class can be chosen, and hasn't been. */
  classDue: boolean;
  /** Who teaches the classes is being talked to. */
  talking: boolean;
  /** Its class's instrument is still to buy. */
  instrumentDue: boolean;
  /** Who sells them has his stall open. */
  shopping: boolean;
  /** Which line of a goodbye it's on (0: its first). */
  part: number;
  /** The goodbye's said and the guide is going: town/GuideExit draws it
   * off, and says when it's gone (guideLeft). */
  leaving: boolean;
};

/** A copy of something to wear. */
export type Wearable = Pick<ItemUnit, "id" | "itemId">;

/** How long the first resonance takes to fill: music played with the
 * window on screen. */
export const TUTORIAL_FILL_MS = 15_000;
/** How long the guide's hello, and each line of a goodbye, stays up. */
export const TUTORIAL_LINE_MS = 5_000;
/** How long the guide has to leave by its hole before it's simply gone
 * (no world up to draw it leaving). */
export const TUTORIAL_LEAVE_MS = 3_000;
/** How long the guide has to come by its hole before it's simply there
 * (no world up to draw it coming). */
export const TUTORIAL_ARRIVE_MS = 15_000;
/** Music that starts this soon after it's first asked for was on its way
 * already: nobody reads a line and finds a song that fast. */
export const TUTORIAL_EARLY_MS = 2_500;
/** How long nothing playing takes to get a second line. */
export const TUTORIAL_NUDGE_MS = 20_000;
/** How long a failed `charge` waits to be asked again. */
export const TUTORIAL_RETRY_MS = 3_000;

const TICK_MS = 100;
/** The most one tick counts: a throttled timer (the page in the
 * background) or a nap doesn't fill the bar unseen. */
const TICK_MOST_MS = 250;
/** Ticks sounded over the fill-up: about one a square of the bar. */
const TICK_SOUNDS = 20;
/** The herzie that skipped, until the server's heard: a skip asked for
 * offline still opens the app up, on this machine. */
const SKIPPED_KEY = "herzies:tutorial-skipped";
/** What's left after the attune (see Epilogue), across a restart. */
const EPILOGUE_KEY = "herzies:tutorial-epilogue";
/** The herzie the guide is sending for its first instrument, across a
 * restart. */
const INSTRUMENT_KEY = "herzies:tutorial-instrument";
/** The spirit the guide is drawn as: the Greedy Spirit. */
export const GUIDE_SPIRIT = "spirit-orb";
/** The guide's hello. */
const HELLO = "Hi! I'm your *greedy spirit*, and here to help you grow";
/** The tutorial's goodbye, a line at a time. */
const GOODBYE = [
  "Looks good! Come back every now and then for new *items*",
  "Now, explore the *World* or just relax and listen to music",
  "I'll be back when you need me again",
];
/** Said as an errand's put off: a class to choose, an instrument to buy. */
const NO_HURRY = "No hurry. He'll be there when you're ready";
/** How many lines each goodbye has. */
const GOODBYE_LINES = { tutorial: GOODBYE.length, class: 1, instrument: 1 };
/** What the bag files under Wearables (InventoryView): head to feet. */
const WORN: ReadonlySet<ItemType> = new Set([
  "equipable",
  "accessory",
  "cloak",
  "shoes",
]);

/** The tutorial after its attune, which is where the server's part ends. */
type Epilogue = {
  /** Whose (their friend code). */
  code: string;
  /** The wearable copies owned as the Crystal paid out: one that isn't
   * among them has been picked up since. */
  base: string[];
  /** That one's item, once there is one. */
  item: string | null;
};

const IDLE: Tutorial = {
  locked: false,
  step: null,
  arriving: false,
  music: false,
  fill: null,
  nudge: false,
  early: false,
  item: null,
  bagOpen: false,
  classDue: false,
  talking: false,
  instrumentDue: false,
  shopping: false,
  part: 0,
  leaving: false,
};

/** The copies of `units` that are worn things (a hat, a cloak, shoes), not
 * instruments, skins or spirits. */
export function wearableUnits(units: readonly ItemUnit[]): Wearable[] {
  return units.filter((u) => {
    const def = getItem(u.itemId);
    return !!def && WORN.has(getItemType(def));
  });
}

/** `equipped` as it's drawn with the guide at the herzie's side (`guided`:
 * while the tutorial has a step): in the spirit's place, whatever's there.
 * Only drawn: nothing's worn, and it fetches nothing (LootDrops). */
export function withGuide<E extends Equipped | null | undefined>(
  equipped: E,
  guided: boolean,
): E | Equipped {
  return guided ? { ...equipped, spirit: GUIDE_SPIRIT } : equipped;
}

/** The step a tutorial Crystal is at: `listened` is the music heard since
 * it started (ms). Null out of the tutorial. */
export function tutorialStepOf(
  crystal: CrystalState | null,
  music: boolean,
  listened: number,
): "play" | "listen" | "attune" | null {
  if (!crystal?.enabled || !crystal.tutorial) return null;
  if (crystal.capacity > 0 && crystal.fill >= crystal.capacity) return "attune";
  return music || listened > 0 ? "listen" : "play";
}

/**
 * What the guide says at this step. `home`: on Home, not out in the World;
 * `crystalHere`: the island you're on has the Crystal; `nearCrystal`: it's
 * in reach; `attuning`: it's being attuned to now; `wearing`: the wearable
 * it points at is on; `teacherHere` and `nearTeacher`: the same two of who
 * teaches the classes; `shopHere` and `nearShop`: of who sells instruments.
 */
export function tutorialLine(
  tutorial: Tutorial,
  where: {
    home: boolean;
    crystalHere: boolean;
    nearCrystal: boolean;
    attuning: boolean;
    wearing: boolean;
    teacherHere: boolean;
    nearTeacher: boolean;
    shopHere: boolean;
    nearShop: boolean;
  },
): string | null {
  // Going: it's said what it had to.
  if (tutorial.leaving) return null;
  switch (tutorial.step) {
    case "intro":
      return HELLO;
    case "play":
      return tutorial.nudge
        ? "Any *music app* works. Press play and I'll hear it"
        : "Start playing *music* from your favorite app";
    case "listen":
      if (!tutorial.music)
        return "Keep the *music* playing to fill your *resonance*";
      return tutorial.early
        ? "Nice! You're already listening to music. Keep going to fill up your *resonance*"
        : "Nice! Now keep listening to grow your *resonance*";
    case "attune":
      if (where.home)
        return "Your resonance is full! Go see the *Crystal* in the *World*";
      if (where.attuning) return null;
      if (where.nearCrystal) return "Press [E] to *attune*";
      // The keys stay on one line (no-break spaces).
      return where.crystalHere
        ? "Walk up to the *Crystal* with [W]\u00a0[A]\u00a0[S]\u00a0[D]"
        : "The *Crystal* is back in *Town*";
    case "loot":
      // One line: the finds land either side of it, with their names.
      return "Walk over your *loot* to grab it";
    case "bag":
      if (!tutorial.bagOpen) return "Nice loot! Press [B] to open your *bag*";
      // On: nothing more to say until the bag's shut.
      return where.wearing ? null : "Click it to put it on";
    case "bye":
      return GOODBYE[tutorial.part] ?? null;
    case "class":
      if (tutorial.talking) return null;
      if (where.home)
        return `You can choose a *class* now! Find *${LIL_PRINCE_NAME}* in the *World*`;
      if (where.nearTeacher) return "Press [E] to talk";
      return where.teacherHere
        ? `Go and talk to *${LIL_PRINCE_NAME}* about your *class*`
        : `*${LIL_PRINCE_NAME}* is back in *Town*`;
    case "classBye":
      return tutorial.classDue
        ? NO_HURRY
        : "A fine choice! I'll be back when you need me";
    case "instrument":
      if (tutorial.shopping) return null;
      if (where.home)
        return `Find *${BOBOKU_NAME}* in the *World* to buy your first *instrument*`;
      if (where.nearShop) return "Press [E] to talk";
      return where.shopHere
        ? `Check *${BOBOKU_NAME}*'s shop to buy your first *instrument*`
        : `*${BOBOKU_NAME}* is back in *Town*`;
    case "instrumentBye":
      return tutorial.instrumentDue
        ? NO_HURRY
        : "Now you're ready to play! I'll be back when you need me";
    default:
      return null;
  }
}

let code: string | null = null;
let crystal: CrystalState | null = null;
let music = false;
/** Music heard this tutorial, ms: what the fill-up shows. */
let listened = 0;
let nudge = false;
/** When music was first asked for (performance.now() ms); null: not yet. */
let askedAt: number | null = null;
let early = false;
/** The guide's said who it is, this tutorial. */
let greeted = false;
/** The app's on screen, past its loading splash. */
let seen = false;
let wearables: readonly Wearable[] = [];
let bagOpen = false;
let classDue = false;
let talking = false;
/** Its class's instrument: still to buy, owned, or (null) not known (no
 * class, the bag not heard from yet). */
let instrumentDue: boolean | null = null;
let shopping = false;
let epilogue: Epilogue | null = null;
/** The bag's been opened since there was something in it to see. */
let bagSeen = false;
/** A goodbye's up: the tutorial's, or the one after the classes' teacher or
 * the instruments' seller; the line of it that's being said; and whether
 * it's been said through. */
let bye: keyof typeof GOODBYE_LINES | null = null;
let part = 0;
let leaving = false;
/** A herzie's hatching, or just has: its guide's yet to come. */
let awaited = false;
/** The Greedy Spirit is really worn: the guide is theirs, and stays. */
let guideWorn = false;
/** The teacher's being talked to about a class to choose... */
let met = false;
/** ...and has been: the guide's done with it until the app's next start. */
let talked = false;
/** A class was chosen with nothing to play it on: the guide's sending the
 * herzie to who sells instruments (kept: INSTRUMENT_KEY)... */
let errand = false;
/** ...whose stall has been open since. */
let shopped = false;
let snapshot = IDLE;
let tickAt = 0;
let ticker: ReturnType<typeof setInterval> | undefined;
let byeTimer: ReturnType<typeof setTimeout> | undefined;
let helloTimer: ReturnType<typeof setTimeout> | undefined;
let arriveTimer: ReturnType<typeof setTimeout> | undefined;
let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let charging = false;
let skipping = false;
const listeners = new Set<() => void>();

const skipped = () =>
  code !== null && localStorage.getItem(SKIPPED_KEY) === code;

const inTutorial = () =>
  code !== null &&
  crystal?.enabled === true &&
  crystal.tutorial === true &&
  !skipped();

/** The epilogue kept for whoever's logged in, if there is one. */
function savedEpilogue(): Epilogue | null {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(EPILOGUE_KEY) ?? "null",
    );
    if (typeof saved !== "object" || saved === null) return null;
    const { code: whose, base, item } = saved as Partial<Epilogue>;
    if (whose !== code || !Array.isArray(base)) return null;
    return {
      code: whose,
      base: base.filter((id) => typeof id === "string"),
      item: typeof item === "string" ? item : null,
    };
  } catch {
    return null;
  }
}

function setEpilogue(next: Epilogue | null): void {
  epilogue = next;
  bagSeen = false;
  if (next) localStorage.setItem(EPILOGUE_KEY, JSON.stringify(next));
  else localStorage.removeItem(EPILOGUE_KEY);
}

/** A tutorial from its start: nothing of an earlier one is left over. */
function begin(): void {
  listened = 0;
  askedAt = null;
  early = false;
  greeted = false;
  clearTimeout(helloTimer);
  helloTimer = undefined;
  endFarewell();
  if (epilogue) setEpilogue(null);
}

function endFarewell(): void {
  clearTimeout(byeTimer);
  byeTimer = undefined;
  bye = null;
  part = 0;
  leaving = false;
}

/** A goodbye goes up, a line at a time, and then the guide goes. */
function farewell(which: keyof typeof GOODBYE_LINES): void {
  endFarewell();
  bye = which;
  byeTimer = setTimeout(sayOn, TUTORIAL_LINE_MS);
}

/** The goodbye's next line; after its last, the guide leaves (GuideExit
 * says when it has: guideLeft), or after a while is taken to have. */
function sayOn(): void {
  byeTimer = undefined;
  if (bye === null) return;
  if (part + 1 < GOODBYE_LINES[bye]) {
    part++;
    byeTimer = setTimeout(sayOn, TUTORIAL_LINE_MS);
  } else if (leaving || guideWorn) {
    // Their own spirit has nowhere to go: it's only done talking.
    endFarewell();
  } else {
    leaving = true;
    byeTimer = setTimeout(sayOn, TUTORIAL_LEAVE_MS);
  }
  refresh();
}

function tick(): void {
  const now = performance.now();
  const dt = Math.min(TICK_MOST_MS, now - tickAt);
  tickAt = now;
  if (!windowVisibleNow()) return;
  const sounded = Math.floor((listened / TUTORIAL_FILL_MS) * TICK_SOUNDS);
  listened = Math.min(TUTORIAL_FILL_MS, listened + dt);
  const sounds = Math.floor((listened / TUTORIAL_FILL_MS) * TICK_SOUNDS);
  if (sounds > sounded) sfxCrystalTick(sounds / TICK_SOUNDS);
  refresh();
}

/** The bar's full: has the server fill the Crystal, again after a moment
 * if it couldn't be reached. */
function charge(): void {
  if (charging || retryTimer !== undefined) return;
  charging = true;
  herzies.tutorial("charge").then(
    (reply) => {
      charging = false;
      setCrystal(reply.crystal);
    },
    () => {
      charging = false;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        refresh();
      }, TUTORIAL_RETRY_MS);
    },
  );
}

function sendSkip(): void {
  if (skipping) return;
  skipping = true;
  herzies.tutorial("skip").then(
    (reply) => {
      skipping = false;
      setCrystal(reply.crystal);
    },
    () => {
      skipping = false;
    },
  );
}

/** The epilogue moves on by what's seen: a wearable that wasn't owned at
 * the attune, then the bag opened, then closed. */
function followEpilogue(): void {
  if (!epilogue) return;
  if (epilogue.item === null) {
    const { base } = epilogue;
    const found = wearables.find((w) => !base.includes(w.id));
    if (found) setEpilogue({ ...epilogue, item: found.itemId });
    return;
  }
  if (bagOpen) bagSeen = true;
  else if (bagSeen) {
    setEpilogue(null);
    notify("Tutorial complete", { kind: "success" });
    farewell("tutorial");
  }
}

/** The guide's errand to the classes' teacher is over once they've talked,
 * whether or not a class was chosen: it isn't sent again this run. */
function followClass(): void {
  if (talked) return;
  if (talking) met = met || classDue;
  else if (met) {
    met = false;
    talked = true;
    // With a class chosen and nothing to play it on, it isn't off yet.
    if (!errand) farewell("class");
  }
}

function setErrand(on: boolean): void {
  errand = on;
  shopped = false;
  if (code === null) return;
  if (on) localStorage.setItem(INSTRUMENT_KEY, code);
  else if (localStorage.getItem(INSTRUMENT_KEY) === code)
    localStorage.removeItem(INSTRUMENT_KEY);
}

/** The guide's errand to who sells instruments is over once his stall's
 * been seen, whether or not one was bought; or once there's one, however it
 * was come by. A goodbye, if the guide was out on it. */
function followInstrument(): void {
  if (!errand) return;
  if (shopping) {
    shopped = true;
    return;
  }
  if (!shopped && instrumentDue !== false) return;
  const out = snapshot.step === "instrument";
  setErrand(false);
  if (out) farewell("instrument");
}

function stepNow(): TutorialStep | null {
  if (inTutorial()) {
    // Nothing's asked before the guide's there to ask it...
    if (awaited) return null;
    const step = tutorialStepOf(crystal, music, listened);
    // ...and has said who it is.
    return !greeted && step !== null ? "intro" : step;
  }
  if (epilogue) return epilogue.item === null ? "loot" : "bag";
  if (bye)
    return bye === "tutorial"
      ? "bye"
      : bye === "class"
        ? "classBye"
        : "instrumentBye";
  // There through the talk, even once a class is chosen in it.
  if ((classDue || met) && !talked) return "class";
  // There while his stall's open, even once one's bought in it.
  return errand && (instrumentDue === true || shopped) ? "instrument" : null;
}

function refresh(): void {
  if (!inTutorial()) {
    followEpilogue();
    if (!epilogue) {
      followClass();
      followInstrument();
    }
  }
  const step = stepNow();
  // The guide's on its way; or, after a while, taken to have come.
  const arriving = awaited && inTutorial();
  if (!arriving) {
    clearTimeout(arriveTimer);
    arriveTimer = undefined;
  } else if (arriveTimer === undefined)
    arriveTimer = setTimeout(guideArrived, TUTORIAL_ARRIVE_MS);
  // The hello's up for a line's while of being seen; then the guide asks.
  if (step !== "intro" || !seen) {
    clearTimeout(helloTimer);
    helloTimer = undefined;
  } else if (helloTimer === undefined)
    helloTimer = setTimeout(() => {
      helloTimer = undefined;
      greeted = true;
      refresh();
    }, TUTORIAL_LINE_MS);
  // Whether the music beat the asking for it: said once, as it's first
  // heard, and not again after a pause.
  if (step === "play") askedAt ??= performance.now();
  if (step === "listen" && snapshot.step !== "listen")
    early =
      music &&
      (askedAt === null || performance.now() - askedAt < TUTORIAL_EARLY_MS);
  else if (step !== "listen" || !music) early = false;
  // The fill-up runs while the music does.
  if (step === "listen" && music) {
    if (ticker === undefined) {
      tickAt = performance.now();
      ticker = setInterval(tick, TICK_MS);
    }
  } else if (ticker !== undefined) {
    clearInterval(ticker);
    ticker = undefined;
  }
  if (step === "listen" && listened >= TUTORIAL_FILL_MS) charge();
  if (step !== "play") {
    clearTimeout(nudgeTimer);
    nudgeTimer = undefined;
    nudge = false;
  } else if (!nudge && nudgeTimer === undefined) {
    nudgeTimer = setTimeout(() => {
      nudgeTimer = undefined;
      nudge = true;
      refresh();
    }, TUTORIAL_NUDGE_MS);
  }
  const next: Tutorial = {
    locked:
      arriving ||
      step === "intro" ||
      step === "play" ||
      step === "listen" ||
      step === "attune" ||
      step === "loot" ||
      step === "bag",
    step,
    arriving,
    music,
    fill: step === "listen" ? listened / TUTORIAL_FILL_MS : null,
    nudge,
    early,
    item: epilogue?.item ?? null,
    bagOpen,
    classDue,
    talking,
    instrumentDue: instrumentDue === true,
    shopping,
    part,
    leaving,
  };
  if (
    next.locked === snapshot.locked &&
    next.step === snapshot.step &&
    next.arriving === snapshot.arriving &&
    next.music === snapshot.music &&
    next.fill === snapshot.fill &&
    next.nudge === snapshot.nudge &&
    next.early === snapshot.early &&
    next.item === snapshot.item &&
    next.bagOpen === snapshot.bagOpen &&
    next.classDue === snapshot.classDue &&
    next.talking === snapshot.talking &&
    next.instrumentDue === snapshot.instrumentDue &&
    next.shopping === snapshot.shopping &&
    next.part === snapshot.part &&
    next.leaving === snapshot.leaving
  )
    return;
  if (next.step === "attune" && snapshot.step === "listen") sfxCrystalLevel();
  snapshot = next;
  for (const l of listeners) l();
}

onCrystal(() => {
  const before = crystal;
  const was = inTutorial();
  crystal = getCrystal();
  if (skipped()) {
    // A skip the server hasn't heard (asked for offline) goes again; once
    // it has, there's nothing left to remember.
    if (crystal?.tutorial) sendSkip();
    else if (crystal) localStorage.removeItem(SKIPPED_KEY);
  }
  const now = inTutorial();
  if (now && !was) begin();
  // Out of it by attuning (not a skip): the finds are next.
  if (
    was &&
    !now &&
    code !== null &&
    before &&
    crystal &&
    crystal.attunes > before.attunes
  )
    setEpilogue({ code, base: wearables.map((w) => w.id), item: null });
  refresh();
});

/** From main.tsx: who's logged in (their friend code; null: nobody),
 * whether music is playing, what there is to wear (wearableUnits), whether
 * the spirit worn is the guide's own kind, whether the bag is open, whether
 * a class is waiting to be chosen, whether who teaches them is being talked
 * to, whether its class's instrument is still to buy (null: not known, see
 * `instrumentDue`), whether who sells them has his stall open, and whether
 * the app's on screen with nothing loading over it. */
export function feedTutorial(next: {
  code: string | null;
  music: boolean;
  wearables: readonly Wearable[];
  guideWorn: boolean;
  bagOpen: boolean;
  classDue: boolean;
  talking: boolean;
  instrumentDue: boolean | null;
  shopping: boolean;
  seen: boolean;
}): void {
  // A class chosen, here and now, with nothing to play it on.
  const chosen =
    next.code === code &&
    classDue &&
    !next.classDue &&
    next.instrumentDue === true;
  if (next.code !== code) {
    code = next.code;
    // Whoever was logged in keeps theirs (it's only forgotten here).
    epilogue = null;
    begin();
    met = talked = bagSeen = shopped = false;
    epilogue = savedEpilogue();
    errand = code !== null && localStorage.getItem(INSTRUMENT_KEY) === code;
  }
  music = next.music;
  wearables = next.wearables;
  guideWorn = next.guideWorn;
  bagOpen = next.bagOpen;
  classDue = next.classDue;
  talking = next.talking;
  instrumentDue = next.instrumentDue;
  shopping = next.shopping;
  seen = next.seen;
  if (chosen) setErrand(true);
  refresh();
}

/** Out of the tutorial, now: the app opens up at once, and the server's
 * told (again later, if it can't be reached). */
export function skipTutorial(): void {
  if (code === null) return;
  if (inTutorial()) {
    localStorage.setItem(SKIPPED_KEY, code);
    refresh();
    sendSkip();
  } else if (epilogue) {
    setEpilogue(null);
    refresh();
  }
}

/** A herzie's about to hatch here (town/hatch): the tutorial waits for its
 * guide to come to it. `false`: nothing hatched after all, or there's
 * nothing to bring the guide. */
export function awaitGuide(on = true): void {
  if (awaited === on) return;
  awaited = on;
  refresh();
}

/** The guide's come, by its hole (town/GuideEntrance): the tutorial starts. */
export function guideArrived(): void {
  awaitGuide(false);
}

/** The guide's gone, by its hole (town/GuideExit). */
export function guideLeft(): void {
  if (!leaving) return;
  endFarewell();
  refresh();
}

/** Dev builds (Settings → Debug): the tutorial from its start. Rejects with
 * the server's reason when the account may not. */
export async function restartTutorial(): Promise<void> {
  if (skipped()) localStorage.removeItem(SKIPPED_KEY);
  const reply = await herzies.tutorial("restart");
  begin();
  setCrystal(reply.crystal);
  refresh();
}

/** The tutorial as it stands, for what isn't React. */
export function getTutorial(): Tutorial {
  return snapshot;
}

export function useTutorial(): Tutorial {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}

/** For tests: back to how the app starts. */
export function resetTutorial(): void {
  for (const t of [byeTimer, helloTimer, arriveTimer, nudgeTimer, retryTimer])
    clearTimeout(t);
  clearInterval(ticker);
  ticker = byeTimer = helloTimer = undefined;
  arriveTimer = nudgeTimer = retryTimer = undefined;
  code = null;
  crystal = getCrystal();
  music = charging = skipping = nudge = false;
  bagOpen = bagSeen = classDue = talking = met = talked = false;
  shopping = errand = shopped = false;
  instrumentDue = null;
  guideWorn = early = greeted = seen = leaving = awaited = false;
  wearables = [];
  epilogue = null;
  bye = null;
  askedAt = null;
  listened = part = 0;
  snapshot = IDLE;
}
