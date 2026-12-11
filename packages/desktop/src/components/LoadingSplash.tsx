import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import {
  onStartupMark,
  type StartupStep,
  startupMark,
  startupReached,
} from "../lib/startup";
import { cn } from "../lib/utils";

/** How long each step of the dots ("", ".", "..", "...") shows. */
const DOT_MS = 400;

/** How many overlay splashes are up. Notices that would land on top of one
 * (an update, what's new) wait for it: see {@link useSplashShowing}. */
let splashes = 0;
const splashListeners = new Set<() => void>();
function setSplashes(delta: number) {
  splashes += delta;
  // The last one gone: the app's on screen (the launch's timeline).
  if (splashes === 0) startupMark("shown");
  for (const l of splashListeners) l();
}

/** Whether a loading overlay is covering the window right now. */
export function useSplashShowing(): boolean {
  return useSyncExternalStore(
    (cb) => {
      splashListeners.add(cb);
      return () => {
        splashListeners.delete(cb);
      };
    },
    () => splashes > 0,
  );
}

/** How many squares the launch's bar is. */
const SQUARES = 30;

/**
 * The launch's steps the bar goes by, in order: how many of its squares
 * are lit at each (by how long the wait's been measured to be), and how
 * long (ms) the ones up to the next step take lighting, one by one — a
 * good deal longer than that step usually takes to come, so they're still
 * lighting when it does. Not the shaders': right after them the page
 * freezes for the world's first frame, and squares set going then start
 * late; set going at `world`, they carry on through.
 */
const LAUNCH: readonly { step: StartupStep; squares: number; ms: number }[] = [
  { step: "hydrated", squares: 3, ms: 700 },
  { step: "town-code", squares: 8, ms: 1100 },
  { step: "canvas", squares: 14, ms: 400 },
  { step: "world", squares: 17, ms: 2200 },
  { step: "first-frame", squares: 28, ms: 300 },
];

/** The last of LAUNCH reached (-1: none yet). */
function launchStep(): number {
  let last = -1;
  LAUNCH.forEach((s, i) => {
    if (startupReached(s.step)) last = i;
  });
  return last;
}

/**
 * Full-screen cover while the app has nothing complete to show yet: before
 * the first state arrives at launch, while a login loads the herzie and
 * its items, and while the world loads. Showing the half-loaded UI instead
 * flashes the wrong screen (the logged-out splash, a herzie with no items,
 * a bag that reads as full).
 *
 * Just the label, centred, with dots counting up after it — or, for the
 * launch (`launch`), a bar under it that fills as the launch's steps are
 * reached. `overlay` covers the whole window from inside the app, rather
 * than standing in for it as a screen.
 */
export function LoadingSplash({
  label = "loading",
  hint,
  overlay = false,
  launch = false,
}: {
  label?: string;
  /** A smaller line under the label. */
  hint?: string;
  overlay?: boolean;
  launch?: boolean;
}) {
  // Layout effect: registered before the first paint, so what waits on it
  // is never drawn over the splash for a frame.
  useLayoutEffect(() => {
    if (!overlay) return;
    setSplashes(1);
    return () => setSplashes(-1);
  }, [overlay]);
  return (
    <div
      data-tauri-drag-region
      role="status"
      aria-live="polite"
      className={cn(
        "flex flex-col items-center justify-center gap-1 text-ui text-text-dim",
        // The overlay covers a view that is already drawn (the Town's UI),
        // so it can't wait out the fade-in delay: it would show through.
        overlay
          ? "fixed inset-0 z-1000 bg-bg-panel"
          : "loading-splash h-screen",
      )}
    >
      <div className="relative">
        {label}
        {/* Outside the label's box, so the label stays centred as the dots
            grow. */}
        {launch ? null : <LoadingDots className="absolute left-full" />}
      </div>
      {launch ? <LaunchBar /> : null}
      {hint ? <div className="text-[10px]">{hint}</div> : null}
    </div>
  );
}

function LoadingDots({ className }: { className?: string }) {
  const [count, setCount] = useState(3);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setCount(0);
    const id = setInterval(() => setCount((n) => (n + 1) % 4), DOT_MS);
    return () => clearInterval(id);
  }, []);
  return (
    <span aria-hidden="true" className={className}>
      {".".repeat(count)}
    </span>
  );
}

/**
 * How far the launch has got, as a bar of squares like the exp bar's (see
 * SquareBar), lit one at a time. Each square on the way to the next step
 * is given a wait of its own when the step before is reached, and the
 * webview lights it by itself when that's up — on through the moments the
 * page is frozen building or drawing the world, when nothing here could.
 */
function LaunchBar() {
  const step = useSyncExternalStore(onStartupMark, launchStep);
  // The first squares on their way are set going the frame after they're
  // drawn: a change needs something to change from.
  const [going, setGoing] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setGoing(true));
    return () => cancelAnimationFrame(id);
  }, []);
  // Lit as of the step reached, and lighting up to the next one.
  const lit = LAUNCH[step]?.squares ?? 0;
  const upTo = step < 0 ? 0 : (LAUNCH[step + 1]?.squares ?? SQUARES);
  const ms = LAUNCH[step]?.ms ?? 0;
  return (
    <div
      role="progressbar"
      aria-label="Loading"
      aria-valuemin={0}
      aria-valuemax={SQUARES}
      aria-valuenow={lit}
      className="mt-1 flex h-[5px] gap-px"
    >
      {Array.from({ length: SQUARES }, (_, k) => {
        const onItsWay = k >= lit && k < upTo;
        // Closer together to begin with: most are lit by when the next
        // step usually comes, the last few only if it's late.
        const wait = onItsWay
          ? ms * (1 - Math.sqrt(1 - (k - lit + 1) / (upTo - lit)))
          : 0;
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed row
            key={k}
            className="size-[5px] shrink-0 bg-[#333]"
          >
            <div
              className="size-full bg-text"
              style={{
                opacity: k < lit || (onItsWay && going) ? 1 : 0,
                transition: onItsWay
                  ? `opacity 1ms linear ${Math.round(wait)}ms`
                  : "none",
              }}
            />
          </div>
        );
      })}
    </div>
  );
}
