import { SpeechBubble } from "@herzies/shared";
import { type RefObject, useCallback, useEffect, useState } from "react";
import type { ChatBubble } from "./chatBubbles";

/** Chat bubbles' layer: over every name tag (theirs are zIndexRange
 * [19, 0]), so a nearer herzie's name never covers a farther one's bubble,
 * and still under the app's own overlays (the hotbar's z-30 and up). Among
 * themselves, nearer over farther. */
export const BUBBLE_Z: [number, number] = [29, 20];

/** A chat line over a herzie's head, shown whole at once. It has an
 * `<Html>` of its own (BUBBLE_Z) at its name tag's anchor, lifted by the
 * tag's height (useTagHeight). */
export function HeadBubble({ bubble }: { bubble: ChatBubble }) {
  return (
    <div className="mb-1 w-max max-w-[160px] whitespace-normal">
      <SpeechBubble line={bubble.text} typed={bubble.text.length} tail="down" />
    </div>
  );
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
