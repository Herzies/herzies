/**
 * A launch's timeline, for the log: when each step of loading was reached
 * (ms since the page began to load), what its heavy parts took, and where
 * the page froze (each frame longer than STALL_MS, as start+length), as
 * one line:
 *
 *   startup: js=92 hydrated=118 town-code=131 canvas=390 rapier=420
 *   world=455 shaders=700 first-frame=910 settled=1010 shown=1010
 *   events=1340 previous-hunt=2100 | ground home 110ms, water home 71ms
 *   | stalls 140+250 700+110
 *
 * Written once the loading screen's gone and the server's events are in
 * (they don't hold it up, but how long they take is worth knowing), or
 * after GIVE_UP_MS with whatever there is: a launch that never gets that
 * far (logged out, offline).
 *
 * No React and nothing of the app's, so whatever loads can mark its step.
 * The loading screen's bar goes by the same steps.
 */

/** A step of a launch, in the order they're usually reached. */
export type StartupStep =
  /** The app's code has run. */
  | "js"
  /** The first state is in from the backend. */
  | "hydrated"
  /** The Town's chunk (three's scene, the world) is loaded. */
  | "town-code"
  /** The Town's canvas is up: its WebGL context made. */
  | "canvas"
  /** Rapier's WASM is in. */
  | "rapier"
  /** The world's built and in the scene. */
  | "world"
  /** Its shaders are compiled: only now is it drawn (see TownCanvas). */
  | "shaders"
  /** Its first frame is on screen. */
  | "first-frame"
  /** It's been drawn enough to run smoothly (homeMode's markWorldSettled). */
  | "settled"
  /** The last loading screen's gone. */
  | "shown"
  /** The events as the last launch left them are up (see EventsView). */
  | "events-cached"
  /** The events are in from the server. */
  | "events"
  /** And the previous hunt (the same moment as the events when it isn't
   * asked for). */
  | "previous-hunt";

/** The steps the line waits for. */
const AWAITED: readonly StartupStep[] = ["shown", "events", "previous-hunt"];
/** How long it waits for them, from the first step. */
const GIVE_UP_MS = 30_000;
/** A frame longer than this (ms) is listed as a stall. */
const STALL_MS = 100;

const marks = new Map<StartupStep, number>();
const costs: string[] = [];
const stalls: string[] = [];
let write: ((line: string) => void) | null = null;
let written = false;
const listeners = new Set<() => void>();

/** `step` is reached: the first time counts. (On after the line's
 * written, too: the loading screen's bar still goes by them.) */
export function startupMark(step: StartupStep): void {
  if (marks.has(step)) return;
  if (marks.size === 0) {
    setTimeout(writeLine, GIVE_UP_MS);
    watchStalls();
  }
  marks.set(step, Math.round(performance.now()));
  for (const l of listeners) l();
  if (AWAITED.every((s) => marks.has(s))) writeLine();
}

/** Whether `step` has been reached. */
export function startupReached(step: StartupStep): boolean {
  return marks.has(step);
}

/** Calls `cb` as each step is reached; returns its undoing. */
export function onStartupMark(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Something heavy in the launch (building an island's ground) took `ms`. */
export function startupTook(what: string, ms: number): void {
  if (!written) costs.push(`${what} ${Math.round(ms)}ms`);
}

/** Lists the frames the page froze for, until the line's written (where
 * there are frames at all: not in a test). */
function watchStalls(): void {
  if (typeof requestAnimationFrame !== "function") return;
  let last = performance.now();
  const frame = (now: number) => {
    if (written) return;
    if (now - last > STALL_MS) {
      stalls.push(`${Math.round(last)}+${Math.round(now - last)}`);
    }
    last = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** Where the line goes: the app's log (main.tsx). Without one (the
 * website, a dev page) it's dropped. */
export function startupLineTo(to: (line: string) => void): void {
  write = to;
}

function writeLine(): void {
  if (written) return;
  written = true;
  const steps = [...marks].map(([step, at]) => `${step}=${at}`).join(" ");
  const more = [
    costs.join(", "),
    stalls.length > 0 ? `stalls ${stalls.join(" ")}` : "",
  ]
    .filter((part) => part !== "")
    .map((part) => ` | ${part}`)
    .join("");
  write?.(`startup: ${steps}${more}`);
}
