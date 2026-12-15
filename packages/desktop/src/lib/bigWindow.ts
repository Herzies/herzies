import { isTauri } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { herzies } from "../tauri-bridge";

/** Whether there's a window to resize (not in a plain browser). */
export const canResizeWindow = isTauri();

/** Kept from when only the Town had a big window: a player's pick then
 * still stands. */
const KEY = "town.window.expanded";

/**
 * Whether the player wants the big window (toggled with its button or Z),
 * the same at Home and in the Town's world. Only while the world's on
 * screen: main.tsx shrinks the window everywhere else, and grows it again on
 * the way back. Small until the player picks big; their pick is remembered
 * across launches, here and (to open at that size) in the app's settings.
 */
let big = (() => {
  if (!canResizeWindow) return false;
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
})();
const listeners = new Set<() => void>();

// The app opens at the settings' size: theirs to match this one (a pick
// made before the settings kept it).
if (canResizeWindow) herzies.saveBigWindow(big).catch(() => {});

export function toggleBigWindow(): void {
  if (!canResizeWindow) return;
  big = !big;
  try {
    localStorage.setItem(KEY, big ? "1" : "0");
  } catch {
    // Not remembered here, then.
  }
  herzies.saveBigWindow(big).catch(() => {});
  for (const l of listeners) l();
}

export function useBigWindow(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => big,
  );
}
