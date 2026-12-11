import { useEffect, useSyncExternalStore } from "react";
import type * as THREE from "three";
import { startupTook } from "../../lib/startup";
import { useWorldSettled } from "./homeMode";
import type { TownMap } from "./map";

/** A geometry on its way: each `next()` builds another piece of it (a cell
 * of the map, a row of them), the last one returning it whole. */
export type Build = Generator<void, THREE.BufferGeometry>;

/** How much of a frame (ms) goes to building ahead: little enough to pass
 * unnoticed beside the world's own frame. */
const SLICE_MS = 3;

type Ahead = { build: Build; done: (geometry: THREE.BufferGeometry) => void };
/** What's being built ahead, first asked first. */
const queue: Ahead[] = [];
let pumping = false;

/** Told whenever something built ahead is done. */
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};
const tell = () => {
  for (const l of listeners) l();
};

/** A slice of what's queued, and another next frame while there's more. */
function pump(): void {
  const until = performance.now() + SLICE_MS;
  while (queue.length > 0 && performance.now() < until) {
    const { build, done } = queue[0];
    const piece = build.next();
    if (piece.done) {
      queue.shift();
      done(piece.value);
    }
  }
  if (queue.length > 0) requestAnimationFrame(pump);
  else pumping = false;
}

export type MapGeometry = {
  /** `map`'s, fine or coarse: built now if it isn't yet (one being built
   * ahead is finished, not started over). */
  of(map: TownMap, coarse: boolean): THREE.BufferGeometry;
  /** Whether `map`'s fine one is built. */
  hasFine(map: TownMap): boolean;
  /** Builds `map`'s fine one ahead of its being asked for: a little each
   * frame (SLICE_MS), kept when it's done. */
  ahead(map: TownMap): void;
};

/**
 * A kind of geometry made from a map (its ground, its water), fine or
 * coarse: built once and kept, the same every time its island is mounted
 * (the Town reopened, back out of the cave or the Tower). Disposing one on
 * unmount frees only what's on the GPU; it's uploaded again when next
 * drawn.
 *
 * `build` makes one, a piece per `next()`. `name` is what the launch's
 * timeline calls it (lib/startup): building these is most of loading the
 * Town.
 */
export function mapGeometry(
  name: string,
  build: (map: TownMap, coarse: boolean) => Build,
): MapGeometry {
  const built = new WeakMap<
    TownMap,
    { fine?: THREE.BufferGeometry; coarse?: THREE.BufferGeometry }
  >();
  /** The fine ones being built ahead. */
  const ahead = new Map<TownMap, Ahead>();
  const keep = (
    map: TownMap,
    coarse: boolean,
    geometry: THREE.BufferGeometry,
  ) => {
    const kept = built.get(map) ?? {};
    kept[coarse ? "coarse" : "fine"] = geometry;
    built.set(map, kept);
  };
  return {
    of(map, coarse) {
      const kept = built.get(map)?.[coarse ? "coarse" : "fine"];
      if (kept) return kept;
      const began = performance.now();
      const under = coarse ? undefined : ahead.get(map);
      const pieces = under?.build ?? build(map, coarse);
      let piece = pieces.next();
      while (!piece.done) piece = pieces.next();
      if (under) {
        ahead.delete(map);
        queue.splice(queue.indexOf(under), 1);
        // After the render that asked for it, not inside it.
        queueMicrotask(tell);
      }
      keep(map, coarse, piece.value);
      startupTook(
        `${name} ${map.id}${coarse ? " (coarse)" : ""}`,
        performance.now() - began,
      );
      return piece.value;
    },
    hasFine: (map) => built.get(map)?.fine !== undefined,
    ahead(map) {
      if (built.get(map)?.fine || ahead.has(map)) return;
      const job: Ahead = {
        build: build(map, false),
        done: (geometry) => {
          ahead.delete(map);
          keep(map, false, geometry);
          tell();
        },
      };
      ahead.set(map, job);
      queue.push(job);
      if (pumping) return;
      pumping = true;
      requestAnimationFrame(pump);
    },
  };
}

/**
 * Whether `map`'s is drawn coarse: when it's only ever seen from far off
 * (`coarse`), or while it's across the sky (`far`) and its fine one isn't
 * built. That one is built ahead once the world's up and its loading
 * screen gone (a launch doesn't wait on an island you're not on, the
 * Wilds' at over twice the building of the Town's), and this turns false
 * when it's done.
 */
export function useCoarse(
  geometry: MapGeometry,
  map: TownMap,
  coarse: boolean,
  far: boolean,
): boolean {
  const fine = useSyncExternalStore(subscribe, () => geometry.hasFine(map));
  const settled = useWorldSettled();
  const waiting = far && !coarse && !fine;
  useEffect(() => {
    if (waiting && settled) geometry.ahead(map);
  }, [geometry, map, waiting, settled]);
  return coarse || waiting;
}
