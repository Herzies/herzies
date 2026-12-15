import { useSyncExternalStore } from "react";

/**
 * Whether the Town shows its frame rate, and the tempo of the music your
 * herzie dances to. Switches in Settings, remembered; on to begin with in
 * dev builds, off otherwise.
 */
function remembered(key: string) {
  let on = (() => {
    try {
      const v = localStorage.getItem(key);
      if (v !== null) return v === "1";
    } catch {
      // Default, then.
    }
    return import.meta.env.DEV;
  })();
  const listeners = new Set<() => void>();
  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };
  const read = () => on;
  return {
    set(next: boolean): void {
      on = next;
      try {
        localStorage.setItem(key, next ? "1" : "0");
      } catch {
        // Not remembered, then.
      }
      for (const l of listeners) l();
    },
    use: (): boolean => useSyncExternalStore(subscribe, read),
  };
}

const fps = remembered("town.fps.shown");
const bpm = remembered("town.bpm.shown");

export const setFpsShown = fps.set;
export const useFpsShown = fps.use;
export const setBpmShown = bpm.set;
export const useBpmShown = bpm.use;

/** Frames the Town canvas has drawn (counted in its frame loop). The meter
 * reads this, not the browser's frame rate: unfocused, the canvas draws
 * less often than the page repaints. */
export const drawn = { frames: 0 };
