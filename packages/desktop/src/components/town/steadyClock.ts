import { useFrame } from "@react-three/fiber";
import { useRef } from "react";

/** A frame this long isn't one: the canvas wasn't drawing meanwhile. */
const GAP = 0.5;

/**
 * Keeps a canvas's clock (`clock.elapsedTime`, and `ambient.uTime` set from
 * it) the time it has spent drawing: stopped while it's paused, running on
 * from there once it's back. Left to itself it does neither. R3F starts it
 * again from 0 whenever `frameloop` changes, and a page that was only
 * suspended gets the whole gap in its first frame back: either way
 * everything moving on it (trees, bunting, water, clouds) would jump.
 * Ahead of every other frame callback, which all read it.
 */
export function useSteadyClock() {
  const time = useRef(0);
  useFrame((state, delta) => {
    if (delta <= GAP) time.current += delta;
    state.clock.elapsedTime = time.current;
  }, -1000);
}
