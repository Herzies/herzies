import { SpeechBubble, unstressed, useTypewriter } from "@herzies/shared";
import { useFrame } from "@react-three/fiber";
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { cn } from "../../lib/utils";
import type { ChatBubble } from "./chatBubbles";

/** Chat bubbles' layer: over every name tag (theirs are zIndexRange
 * [19, 0]), so a nearer herzie's name never covers a farther one's bubble,
 * and still under the app's own overlays (the hotbar's z-30 and up). Among
 * themselves, nearer over farther. */
export const BUBBLE_Z: [number, number] = [29, 20];

/** A chat line over a herzie's head, shown whole at once (the tutorial's
 * lines, over the guide at your side, are typed out, their `*stressed*`
 * words drawn so: `bubble.coach`). It has an `<Html>` of its own (BUBBLE_Z)
 * at its name tag's anchor, lifted by the tag's height (useTagHeight). */
export function HeadBubble({ bubble }: { bubble: ChatBubble }) {
  const { typed } = useTypewriter(
    bubble.coach ? unstressed(bubble.text) : null,
  );
  return (
    <div
      // Home hides the world's labels, all but those marked (globals.css).
      data-home-keep={bubble.coach ? "" : undefined}
      className={cn(
        "mb-1 w-max whitespace-normal",
        bubble.coach ? "tutorial-bubble max-w-[200px]" : "max-w-[160px]",
      )}
    >
      <SpeechBubble
        line={bubble.text}
        typed={bubble.coach ? typed : bubble.text.length}
        tail="down"
        stressed={bubble.coach}
      />
    </div>
  );
}

/** How near the picture's edge a bubble kept in view may come, and how far
 * in from its box's end its tail stays (px). */
const EDGE = 8;
const TAIL = 10;
const point = new THREE.Vector3();

/**
 * Keeps a bubble in the picture: give the returned ref to what holds it,
 * centred over `anchor` (the point `at`, in its space). Where its box would
 * stick out of the picture's side it's slid back in (`--bubble-shift`, see
 * SpeechBubble), its tail staying on who's talking.
 */
export function useBubbleInView(
  anchor: THREE.Object3D | null,
  at: readonly [number, number, number],
): (el: HTMLDivElement | null) => void {
  const [held, setHeld] = useState<HTMLDivElement | null>(null);
  const width = useRef(0);
  const shift = useRef(0);
  useEffect(() => {
    if (!held) return;
    width.current = held.offsetWidth;
    shift.current = 0;
    const seen = new ResizeObserver(() => {
      width.current = held.offsetWidth;
    });
    seen.observe(held);
    return () => seen.disconnect();
  }, [held]);
  useFrame(({ camera, size }) => {
    const half = width.current / 2;
    if (!held || !anchor || half === 0) return;
    const x =
      (anchor.localToWorld(point.set(at[0], at[1], at[2])).project(camera).x /
        2 +
        0.5) *
      size.width;
    // Back in by what sticks out, left or right; no further than its tail
    // reaches.
    const out = Math.max(
      EDGE + half - x,
      Math.min(0, size.width - EDGE - half - x),
    );
    const reach = Math.max(0, half - TAIL);
    const next = Math.round(Math.max(-reach, Math.min(reach, out)));
    if (next === shift.current) return;
    shift.current = next;
    held.style.setProperty("--bubble-shift", `${next}px`);
  });
  return setHeld;
}

/**
 * How tall a name tag is (its layout, before any scale), for its bubble to
 * stand on: give the returned ref to the tag. `also` is filled with the tag
 * too, for a host that styles it.
 */
export function useTagHeight(
  also?: RefObject<HTMLDivElement | null>,
): [(el: HTMLDivElement | null) => void, number] {
  const [tag, setTag] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(0);
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      if (also) also.current = el;
      setTag(el);
    },
    [also],
  );
  useEffect(() => {
    if (!tag) return;
    const seen = new ResizeObserver(() => setHeight(tag.offsetHeight));
    seen.observe(tag);
    return () => seen.disconnect();
  }, [tag]);
  return [ref, height];
}
