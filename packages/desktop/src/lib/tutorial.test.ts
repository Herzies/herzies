import {
  type CrystalState,
  type ItemUnit,
  LIL_PRINCE_NAME,
} from "@herzies/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({
  tutorial: vi.fn(),
  visible: true,
}));
vi.mock("../tauri-bridge", () => ({
  herzies: { tutorial: bridge.tutorial },
  windowVisibleNow: () => bridge.visible,
}));
vi.mock("../components/town/sfx", () => ({
  sfxCrystalLevel: () => {},
  sfxCrystalTick: () => {},
}));

import { setCrystal } from "../components/town/crystalState";
import {
  awaitGuide,
  feedTutorial,
  getTutorial,
  guideArrived,
  guideLeft,
  resetTutorial,
  skipTutorial,
  TUTORIAL_ARRIVE_MS,
  TUTORIAL_EARLY_MS,
  TUTORIAL_FILL_MS,
  TUTORIAL_LEAVE_MS,
  TUTORIAL_LINE_MS,
  TUTORIAL_RETRY_MS,
  type Tutorial,
  tutorialLine,
  type Wearable,
  wearableUnits,
  withGuide,
} from "./tutorial";

const crystal = (over: Partial<CrystalState> = {}): CrystalState => ({
  fill: 0,
  capacity: 180,
  xp: 0,
  dropsWaiting: 0,
  tier: 0,
  attunes: 0,
  shards: 0,
  enabled: true,
  tutorial: true,
  ...over,
});
const FULL = crystal({ fill: 180, xp: 400 });
const ATTUNED = crystal({ attunes: 1, tutorial: false });

/** What main.tsx last said, so a test changes one thing at a time. */
let fed: Parameters<typeof feedTutorial>[0];
const feed = (over: Partial<typeof fed>) => {
  fed = { ...fed, ...over };
  feedTutorial(fed);
};

/** A new herzie, just hatched, with nothing playing. */
function hatch() {
  feed({});
  setCrystal(crystal());
}
const music = (on: boolean) => feed({ music: on });
/** The guide's hello, said through: what's next is asked for. */
const hello = () => vi.advanceTimersByTime(TUTORIAL_LINE_MS);
const HAT: Wearable = { id: "unit-hat", itemId: "headphones" };
/** Through the Crystal's first payout: its finds are on the ground. */
function attune() {
  hatch();
  setCrystal(FULL);
  setCrystal(ATTUNED);
}

beforeEach(() => {
  vi.useFakeTimers();
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => stored.set(k, v),
    removeItem: (k: string) => stored.delete(k),
  });
  bridge.tutorial.mockReset();
  bridge.tutorial.mockReturnValue(new Promise(() => {}));
  bridge.visible = true;
  fed = {
    code: "HERZ-NEW1",
    music: false,
    wearables: [],
    guideWorn: false,
    bagOpen: false,
    classDue: false,
    talking: false,
    instrumentDue: null,
    shopping: false,
    seen: true,
  };
  setCrystal(null);
  resetTutorial();
});

/** A goodbye of `lines` lines said through, and the guide gone by its
 * hole. */
function seeOff(lines: number) {
  vi.advanceTimersByTime(TUTORIAL_LINE_MS * lines);
  expect(getTutorial().leaving).toBe(true);
  guideLeft();
}

describe("the tutorial", () => {
  it("is only for a herzie the server says is in it", () => {
    feed({ code: "HERZ-OLD1", music: true });
    setCrystal(crystal({ tutorial: false, fill: 30 }));
    expect(getTutorial()).toMatchObject({ locked: false, step: null });
    // A server from before the tutorial says nothing of it.
    setCrystal(crystal({ tutorial: undefined, fill: 31 }));
    expect(getTutorial().locked).toBe(false);
  });

  it("opens with its guide saying who it is, before anything's asked", () => {
    hatch();
    expect(getTutorial()).toMatchObject({ locked: true, step: "intro" });
    // Music meanwhile fills nothing.
    music(true);
    vi.advanceTimersByTime(TUTORIAL_LINE_MS - 100);
    expect(getTutorial()).toMatchObject({ step: "intro", fill: null });
    vi.advanceTimersByTime(100);
    expect(getTutorial()).toMatchObject({ step: "listen", fill: 0 });
  });

  it("keeps its hello for when the app's on screen to see it", () => {
    feed({ seen: false });
    hatch();
    vi.advanceTimersByTime(TUTORIAL_LINE_MS * 2);
    expect(getTutorial().step).toBe("intro");
    feed({ seen: true });
    hello();
    expect(getTutorial().step).toBe("play");
  });

  it("waits for music, and fills the resonance only while it plays", () => {
    hatch();
    hello();
    expect(getTutorial()).toMatchObject({ locked: true, step: "play" });

    music(true);
    expect(getTutorial()).toMatchObject({ step: "listen", fill: 0 });
    vi.advanceTimersByTime(TUTORIAL_FILL_MS / 2);
    expect(getTutorial().fill).toBeCloseTo(0.5, 1);

    // Paused: it holds where it was, and the step doesn't go back.
    music(false);
    const held = getTutorial().fill;
    vi.advanceTimersByTime(TUTORIAL_FILL_MS);
    expect(getTutorial()).toMatchObject({ step: "listen", fill: held });
    expect(bridge.tutorial).not.toHaveBeenCalled();

    music(true);
    vi.advanceTimersByTime(TUTORIAL_FILL_MS / 2 + 200);
    expect(getTutorial().fill).toBe(1);
  });

  it("says so when the music was on before it could be asked for", () => {
    // Already playing as the app opens.
    feed({ music: true });
    setCrystal(crystal());
    hello();
    expect(getTutorial()).toMatchObject({ step: "listen", early: true });
    // A pause and on again: it's been told to keep it playing by now.
    vi.advanceTimersByTime(1_000);
    music(false);
    music(true);
    expect(getTutorial()).toMatchObject({ step: "listen", early: false });
  });

  it("waits for its guide when the herzie's hatched here: cut down, nothing asked", () => {
    awaitGuide();
    // Not in it until the server says so.
    expect(getTutorial()).toMatchObject({ locked: false, arriving: false });
    hatch();
    expect(getTutorial()).toMatchObject({
      locked: true,
      arriving: true,
      step: null,
    });
    // Music meanwhile fills nothing: nobody's asked for it yet.
    music(true);
    vi.advanceTimersByTime(TUTORIAL_ARRIVE_MS / 2);
    expect(getTutorial()).toMatchObject({ step: null, fill: null });

    guideArrived();
    expect(getTutorial()).toMatchObject({ arriving: false, step: "intro" });
    hello();
    expect(getTutorial()).toMatchObject({
      step: "listen",
      early: true,
      fill: 0,
    });
  });

  it("starts without its guide's entrance after a while (no world up to draw it)", () => {
    awaitGuide();
    hatch();
    vi.advanceTimersByTime(TUTORIAL_ARRIVE_MS);
    expect(getTutorial()).toMatchObject({
      locked: true,
      arriving: false,
      step: "intro",
    });
  });

  it("takes music started well after it was asked for as an answer to it", () => {
    hatch();
    hello();
    vi.advanceTimersByTime(TUTORIAL_EARLY_MS + 100);
    music(true);
    expect(getTutorial()).toMatchObject({ step: "listen", early: false });
  });

  it("doesn't fill with the window off screen: it's there to be seen", () => {
    hatch();
    bridge.visible = false;
    music(true);
    vi.advanceTimersByTime(TUTORIAL_FILL_MS * 2);
    expect(getTutorial().fill).toBe(0);
  });

  it("has the server fill the Crystal once the bar's full, asking again if it can't be reached", async () => {
    hatch();
    hello();
    bridge.tutorial.mockRejectedValueOnce("Network error");
    music(true);
    await vi.advanceTimersByTimeAsync(TUTORIAL_FILL_MS + 200);
    expect(bridge.tutorial.mock.calls).toEqual([["charge"]]);
    expect(getTutorial().step).toBe("listen");

    bridge.tutorial.mockResolvedValueOnce({ crystal: FULL });
    await vi.advanceTimersByTimeAsync(TUTORIAL_RETRY_MS + 200);
    expect(bridge.tutorial.mock.calls).toEqual([["charge"], ["charge"]]);
    // Full: the World opens, the rest stays shut.
    expect(getTutorial()).toMatchObject({
      locked: true,
      step: "attune",
      fill: null,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(bridge.tutorial).toHaveBeenCalledTimes(2);
  });

  it("greets a herzie that comes to it with its resonance already full, then sends it to the Crystal", () => {
    feed({});
    setCrystal(FULL);
    expect(getTutorial()).toMatchObject({ locked: true, step: "intro" });
    hello();
    expect(getTutorial()).toMatchObject({ locked: true, step: "attune" });
  });

  it("is left at once by a skip, with no last line", async () => {
    hatch();
    bridge.tutorial.mockResolvedValueOnce({
      crystal: crystal({ tutorial: false }),
    });
    skipTutorial();
    expect(getTutorial()).toMatchObject({ locked: false, step: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(bridge.tutorial.mock.calls).toEqual([["skip"]]);
    expect(getTutorial()).toMatchObject({ locked: false, step: null });
  });

  it("stays skipped when the server couldn't be told, and tells it later", async () => {
    hatch();
    bridge.tutorial.mockRejectedValueOnce("Network error");
    skipTutorial();
    await vi.advanceTimersByTimeAsync(0);
    expect(getTutorial().locked).toBe(false);

    // The next the app hears of the Crystal, it's still the tutorial's.
    bridge.tutorial.mockResolvedValueOnce({
      crystal: crystal({ tutorial: false, fill: 2 }),
    });
    setCrystal(crystal({ fill: 1 }));
    expect(getTutorial().locked).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(bridge.tutorial.mock.calls).toEqual([["skip"], ["skip"]]);
    // Told: nothing's remembered, so a tutorial started over would run.
    setCrystal(crystal());
    expect(getTutorial().locked).toBe(true);
  });
});

describe("after the first attune", () => {
  it("waits for a wearable to be picked up, the app still cut down", () => {
    // Owned before the Crystal paid out: not what it's waiting for.
    const old: Wearable = { id: "unit-old", itemId: "bowtie" };
    feed({ wearables: [old] });
    attune();
    expect(getTutorial()).toMatchObject({
      locked: true,
      step: "loot",
      item: null,
    });

    feed({ wearables: [old, HAT] });
    expect(getTutorial()).toMatchObject({
      locked: true,
      step: "bag",
      item: "headphones",
    });
  });

  it("ends once the bag's been opened and closed: a goodbye, and the app opens", () => {
    attune();
    feed({ wearables: [HAT] });
    // Shut all along: it hasn't been looked in yet.
    feed({ bagOpen: false });
    expect(getTutorial().step).toBe("bag");

    feed({ bagOpen: true });
    expect(getTutorial()).toMatchObject({ locked: true, step: "bag" });
    feed({ bagOpen: false });
    expect(getTutorial()).toMatchObject({
      locked: false,
      step: "bye",
      item: null,
      part: 0,
    });
  });

  it("says its goodbye a line at a time, then leaves by its hole", () => {
    attune();
    feed({ wearables: [HAT] });
    feed({ bagOpen: true });
    feed({ bagOpen: false });
    for (const part of [0, 1, 2]) {
      expect(getTutorial()).toMatchObject({
        step: "bye",
        part,
        leaving: false,
      });
      vi.advanceTimersByTime(TUTORIAL_LINE_MS);
    }
    // Said: it's there until it's been seen off.
    expect(getTutorial()).toMatchObject({ step: "bye", leaving: true });
    guideLeft();
    expect(getTutorial()).toMatchObject({ step: null, leaving: false });
  });

  it("is gone after a while with no world up to see it off", () => {
    attune();
    feed({ wearables: [HAT] });
    feed({ bagOpen: true });
    feed({ bagOpen: false });
    vi.advanceTimersByTime(TUTORIAL_LINE_MS * 3 + TUTORIAL_LEAVE_MS);
    expect(getTutorial()).toMatchObject({ step: null, leaving: false });
  });

  it("goes nowhere when the spirit at its side is the herzie's own", () => {
    feed({ guideWorn: true });
    attune();
    feed({ wearables: [HAT] });
    feed({ bagOpen: true });
    feed({ bagOpen: false });
    vi.advanceTimersByTime(TUTORIAL_LINE_MS * 3);
    expect(getTutorial()).toMatchObject({ step: null, leaving: false });
  });

  it("carries on where it was after the app's restarted", () => {
    attune();
    // A restart: nothing's left in memory, and the server's part is over.
    resetTutorial();
    feed({});
    setCrystal(ATTUNED);
    expect(getTutorial()).toMatchObject({ locked: true, step: "loot" });

    feed({ wearables: [HAT] });
    resetTutorial();
    feed({});
    expect(getTutorial()).toMatchObject({ step: "bag", item: "headphones" });

    // ...but not for another herzie on this machine.
    feed({ code: "HERZ-OTHER" });
    expect(getTutorial().step).toBeNull();
  });

  it("is left by a skip, and stays left", () => {
    attune();
    skipTutorial();
    expect(getTutorial()).toMatchObject({ locked: false, step: null });
    expect(bridge.tutorial).not.toHaveBeenCalled();
    resetTutorial();
    feed({ wearables: [HAT] });
    expect(getTutorial().step).toBeNull();
  });

  it("starts over when the server puts the herzie back at the start", () => {
    attune();
    setCrystal(crystal({ attunes: 1 }));
    expect(getTutorial()).toMatchObject({ locked: true, step: "intro" });
    // The old finds aren't waited for again once this one's attuned.
    setCrystal(crystal({ attunes: 1, tutorial: false }));
    expect(getTutorial().step).toBeNull();
  });
});

describe("a class to choose", () => {
  it("brings the guide back until the teacher's been talked to", () => {
    feed({ classDue: true });
    setCrystal(crystal({ tutorial: false }));
    expect(getTutorial()).toMatchObject({ locked: false, step: "class" });

    feed({ talking: true });
    expect(getTutorial().step).toBe("class");
    // A class chosen while they talk: the goodbye still follows.
    feed({ classDue: false });
    feed({ talking: false });
    expect(getTutorial()).toMatchObject({ step: "classBye", classDue: false });
    seeOff(1);
    expect(getTutorial().step).toBeNull();
  });

  it("isn't brought up again this run once they've talked, chosen or not", () => {
    feed({ classDue: true });
    feed({ talking: true });
    feed({ talking: false });
    expect(getTutorial()).toMatchObject({ step: "classBye", classDue: true });
    seeOff(1);
    expect(getTutorial().step).toBeNull();
    // The next run, it is.
    resetTutorial();
    feed({});
    expect(getTutorial().step).toBe("class");
  });

  it("is nothing to the guide while there isn't one, whoever's talked to", () => {
    feed({ talking: true });
    feed({ talking: false });
    expect(getTutorial().step).toBeNull();
    feed({ classDue: true });
    expect(getTutorial().step).toBe("class");
  });

  it("waits for the tutorial to be over", () => {
    feed({ classDue: true });
    attune();
    expect(getTutorial().step).toBe("loot");
    feed({ wearables: [HAT] });
    feed({ bagOpen: true });
    feed({ bagOpen: false });
    expect(getTutorial().step).toBe("bye");
    seeOff(3);
    expect(getTutorial().step).toBe("class");
  });
});

describe("an instrument to buy", () => {
  /** A class chosen in a talk with the teacher, with nothing to play it on. */
  function choose() {
    feed({ classDue: true });
    feed({ talking: true });
    feed({ classDue: false, instrumentDue: true });
    feed({ talking: false });
  }

  it("sends them on from the teacher to who sells one, until his stall's been seen", () => {
    choose();
    // No goodbye: the guide's still got somewhere to send them.
    expect(getTutorial()).toMatchObject({ locked: false, step: "instrument" });

    feed({ shopping: true });
    expect(getTutorial().step).toBe("instrument");
    // Nothing bought: a goodbye all the same, and it isn't sent again.
    feed({ shopping: false });
    expect(getTutorial()).toMatchObject({
      step: "instrumentBye",
      instrumentDue: true,
    });
    seeOff(1);
    expect(getTutorial().step).toBeNull();
    resetTutorial();
    feed({});
    expect(getTutorial().step).toBeNull();
  });

  it("stays through the buying, and parts once the stall's shut", () => {
    choose();
    feed({ shopping: true });
    feed({ instrumentDue: false });
    expect(getTutorial().step).toBe("instrument");
    feed({ shopping: false });
    expect(getTutorial()).toMatchObject({
      step: "instrumentBye",
      instrumentDue: false,
    });
  });

  it("picks up after a restart once the bag's known, and is dropped quietly if there's one by then", () => {
    choose();
    resetTutorial();
    // The bag's not been heard from yet: nothing's said either way.
    feed({ instrumentDue: null });
    expect(getTutorial().step).toBeNull();
    feed({ instrumentDue: true });
    expect(getTutorial().step).toBe("instrument");

    resetTutorial();
    feed({ instrumentDue: null });
    feed({ instrumentDue: false });
    expect(getTutorial().step).toBeNull();
    // ...and it's forgotten: not owning one later doesn't bring it back.
    feed({ instrumentDue: true });
    expect(getTutorial().step).toBeNull();
  });

  it("is nothing to the guide when the class chosen already has its instrument", () => {
    feed({ classDue: true });
    feed({ talking: true });
    feed({ classDue: false, instrumentDue: false });
    feed({ talking: false });
    expect(getTutorial().step).toBe("classBye");
  });
});

describe("the guide", () => {
  it("is drawn in the spirit's place only while there's a step", () => {
    expect(withGuide({ head: "bowtie", spirit: "ghost" }, true)).toEqual({
      head: "bowtie",
      spirit: "spirit-orb",
    });
    expect(withGuide(null, true)).toEqual({ spirit: "spirit-orb" });
    const worn = { spirit: "ghost" };
    expect(withGuide(worn, false)).toBe(worn);
  });

  it("counts as wearables what's worn head to feet, not instruments or spirits", () => {
    const unit = (itemId: string): ItemUnit => ({
      id: `unit-${itemId}`,
      itemId,
      upgradeLevel: 0,
      equippedSlot: null,
    });
    const owned = ["headphones", "camo-cloak", "lute", "spirit-orb", "cd"];
    expect(wearableUnits(owned.map(unit)).map((u) => u.itemId)).toEqual([
      "headphones",
      "camo-cloak",
    ]);
  });
});

describe("tutorialLine", () => {
  const at = (
    step: Tutorial["step"],
    where: Partial<Parameters<typeof tutorialLine>[1]> = {},
    more: Partial<Tutorial> = {},
  ) =>
    tutorialLine(
      {
        locked: true,
        step,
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
        ...more,
      },
      {
        home: false,
        crystalHere: true,
        nearCrystal: false,
        attuning: false,
        wearing: false,
        teacherHere: true,
        nearTeacher: false,
        shopHere: true,
        nearShop: false,
        ...where,
      },
    );

  it("says something else when the music stops mid fill-up", () => {
    expect(at("listen", {}, { music: true })).not.toBe(at("listen"));
  });

  it("greets music that was already playing differently", () => {
    const early = at("listen", {}, { music: true, early: true });
    expect(early).not.toBe(at("listen", {}, { music: true }));
    expect(early).toContain("already");
  });

  it("stresses where to go once the resonance is full", () => {
    const line = at("attune", { home: true });
    expect(line).toContain("*Crystal*");
    expect(line).toContain("*World*");
  });

  it("walks you to the Crystal: out of Home, up to it, then E", () => {
    const lines = [
      at("attune", { home: true }),
      at("attune"),
      at("attune", { nearCrystal: true }),
      at("attune", { crystalHere: false }),
    ];
    expect(new Set(lines).size).toBe(4);
    expect(lines[2]).toContain("[E]");
  });

  it("says nothing over the cast", () => {
    expect(at("attune", { nearCrystal: true, attuning: true })).toBeNull();
  });

  it("points at the bag by its key, then at what's in it until it's on", () => {
    expect(at("bag")).toContain("[B]");
    const open = at("bag", {}, { bagOpen: true });
    expect(open).not.toBeNull();
    expect(open).not.toBe(at("bag"));
    expect(at("bag", { wearing: true }, { bagOpen: true })).toBeNull();
  });

  it("writes every key it names the same way: a capital, in brackets", () => {
    const lines = [
      at("attune"),
      at("attune", { nearCrystal: true }),
      at("bag"),
      at("class", { nearTeacher: true }),
    ];
    for (const line of lines) {
      expect(line).toMatch(/\[[A-Z]\]/);
      // None bare (" E "), none small ("[b]").
      expect(line).not.toMatch(/(?<![[\w])[EWASDB](?![\]\w])|\[[a-z]\]/);
    }
  });

  it("says the tutorial's goodbye in three, and nothing once it's going", () => {
    const said = [0, 1, 2].map((part) => at("bye", {}, { part }));
    expect(new Set(said).size).toBe(3);
    for (const line of said) expect(line).not.toBeNull();
    expect(at("bye", {}, { part: 2, leaving: true })).toBeNull();
  });

  it("sends you to the classes' teacher by name, then E, and keeps quiet while they talk", () => {
    const lines = [
      at("class", { home: true }),
      at("class"),
      at("class", { teacherHere: false }),
    ];
    expect(new Set(lines).size).toBe(3);
    for (const line of lines) expect(line).toContain(LIL_PRINCE_NAME);
    expect(at("class", { nearTeacher: true })).toContain("[E]");
    expect(at("class", { nearTeacher: true }, { talking: true })).toBeNull();
  });

  it("parts differently with a class chosen than with one put off", () => {
    expect(at("classBye", {}, { classDue: true })).not.toBe(at("classBye"));
  });
});
