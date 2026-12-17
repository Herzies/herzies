import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/utils";

const CURSOR_GAP_X = 10;
const CURSOR_GAP_Y = 6;
const EDGE_PADDING = 8;

/** `value` kept within `min`–`max`; `min` wins when they cross (a bubble
 * wider than the window starts at its left edge). */
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

/**
 * Hover tooltip that tracks the cursor rather than anchoring to the
 * trigger's own position. Content portals to `document.body`, so it's
 * immune to ancestor stacking contexts (no z-index fights) and ancestor
 * containing-block sizing quirks (no width collapse).
 *
 * Sits with its bottom edge just above the cursor tip, to its right — or
 * flipped below and/or to the left where there's no room, then kept inside
 * the window. Placed from the bubble's own measured size, before it's
 * painted, so a long label near an edge isn't cut off.
 * Meant for a short `nowrap` text label; for content too big to comfortably
 * chase the cursor (e.g. a full item preview card), use `HoverPreview`
 * instead, which anchors to the trigger itself rather than the cursor.
 *
 * The trigger is always our own wrapping `<span>`, not the caller's child
 * directly: a `disabled` native `<button>` doesn't reliably fire the mouse
 * events we listen for, so hovering it would otherwise never open the
 * tooltip. Listening on the wrapping span sidesteps that.
 */
export function Tooltip({
  label,
  children,
  className,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const frame = useRef<number | null>(null);
  const bubble = useRef<HTMLDivElement>(null);

  const cancelFrame = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };

  /** Every path that hides the bubble has to cancel the pending frame too:
   * a move schedules the `setPos` for the *next* frame, so a mouseleave (or
   * drag start) in the same frame would set null first and then be undone by
   * that queued callback — leaving a bubble on screen for a trigger the
   * cursor has already left, with no further event coming to clear it. */
  const close = () => {
    cancelFrame();
    setPos(null);
  };

  useEffect(() => cancelFrame, []);

  const handleMove = (e: React.MouseEvent) => {
    cancelFrame();
    // A held button means a drag (native or click-drag) is in progress —
    // dragging over several triggers in a row can leave a stale element
    // without its mouseleave (e.g. a native drag hijacking the event
    // stream), so don't track the cursor while any button is down.
    if (e.buttons !== 0) {
      close();
      return;
    }
    const { clientX: x, clientY: y } = e;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      setPos({ x, y });
    });
  };

  // Placed once it's laid out (its real size known) and before it's
  // painted, after every render (a label can change while it's up, a
  // cooldown counting down): set on the element, so a re-render doesn't
  // undo it.
  useLayoutEffect(() => {
    const el = bubble.current;
    if (!pos || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const right = pos.x + CURSOR_GAP_X;
    const left =
      right + w <= window.innerWidth - EDGE_PADDING
        ? right
        : pos.x - CURSOR_GAP_X - w;
    const above = pos.y - CURSOR_GAP_Y - h;
    const top = above >= EDGE_PADDING ? above : pos.y + CURSOR_GAP_Y;
    el.style.left = `${clamp(left, EDGE_PADDING, window.innerWidth - EDGE_PADDING - w)}px`;
    el.style.top = `${clamp(top, EDGE_PADDING, window.innerHeight - EDGE_PADDING - h)}px`;
  });

  return (
    <span
      className={cn("inline-flex", className)}
      onMouseEnter={handleMove}
      onMouseMove={handleMove}
      onMouseLeave={close}
    >
      {children}
      {pos &&
        createPortal(
          <div
            ref={bubble}
            className="pointer-events-none fixed top-0 left-0 z-100 rounded border border-white/15 bg-bg-panel px-1.5 py-0.5 text-left text-ui-sm whitespace-nowrap text-text"
          >
            {label}
          </div>,
          document.body,
        )}
    </span>
  );
}

const TRIGGER_GAP = 8;

/** How long the cursor has to rest on an item before its first preview opens,
 * so sweeping across the grid on the way somewhere else doesn't flash cards. */
const PREVIEW_OPEN_DELAY_MS = 350;
/** Once a preview has been shown, moving on to the next item within this long
 * opens its preview straight away — browsing item to item stays instant. */
const PREVIEW_WARM_MS = 300;
/** When the last preview closed, and how many are open now. Module-wide, so
 * the warmth carries from one trigger to the next. */
let previewClosedAt = Number.NEGATIVE_INFINITY;
let previewsOpen = 0;
const previewWarm = () =>
  previewsOpen > 0 || performance.now() - previewClosedAt < PREVIEW_WARM_MS;

/**
 * Shows `content` anchored to the trigger element's own position, not the
 * cursor — unlike `Tooltip`, it's centred horizontally on the trigger, so it
 * stays put instead of drifting as the cursor moves around inside a large
 * trigger (e.g. a grid cell). Meant for content too big to comfortably chase
 * the cursor (a full item preview card, say); for a short text label, use
 * `Tooltip` instead. Portals to `document.body` for the same reasons as
 * `Tooltip`.
 *
 * Above the trigger where it fits, else below where it fits, else on the
 * side with more room; always kept inside the window. Placed from the
 * content's own measured size before it's painted, and again whenever that
 * size changes (Shift bringing in a comparison), so a card near an edge
 * isn't cut off.
 */
export function HoverPreview({
  content,
  children,
  className,
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Tracks this preview in the module-wide warmth (see previewWarm).
  useEffect(() => {
    if (!visible) return;
    previewsOpen++;
    return () => {
      previewsOpen--;
      previewClosedAt = performance.now();
    };
  }, [visible]);

  const cancelOpen = () => {
    if (openTimer.current !== null) clearTimeout(openTimer.current);
    openTimer.current = null;
  };
  // Unmounting mid-delay must not open a preview for a trigger that's gone.
  useEffect(
    () => () => {
      if (openTimer.current !== null) clearTimeout(openTimer.current);
    },
    [],
  );

  const open = () => {
    cancelOpen();
    if (previewWarm()) {
      setVisible(true);
      return;
    }
    openTimer.current = setTimeout(() => {
      openTimer.current = null;
      setVisible(true);
    }, PREVIEW_OPEN_DELAY_MS);
  };
  const hide = () => {
    cancelOpen();
    setVisible(false);
  };

  // The content can change size while it's up without this component
  // rendering again (Shift is the preview's own state), so it's watched:
  // a ResizeObserver reports after layout and before paint, as this does.
  useLayoutEffect(() => {
    const el = bubble.current;
    const trigger = ref.current;
    if (!visible || !el || !trigger) return;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const roomAbove = rect.top - TRIGGER_GAP - EDGE_PADDING;
      const roomBelow =
        window.innerHeight - EDGE_PADDING - rect.bottom - TRIGGER_GAP;
      const above = h <= roomAbove || (h > roomBelow && roomAbove > roomBelow);
      const top = above
        ? rect.top - TRIGGER_GAP - h
        : rect.bottom + TRIGGER_GAP;
      el.style.left = `${clamp(rect.left + rect.width / 2 - w / 2, EDGE_PADDING, window.innerWidth - EDGE_PADDING - w)}px`;
      el.style.top = `${clamp(top, EDGE_PADDING, window.innerHeight - EDGE_PADDING - h)}px`;
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(el);
    return () => resized.disconnect();
  }, [visible]);

  return (
    <span
      ref={ref}
      className={cn("inline-flex", className)}
      onMouseEnter={(e) => (e.buttons === 0 ? open() : hide())}
      // Same drag guard as `Tooltip` — see its handleMove.
      onMouseMove={(e) => {
        if (e.buttons !== 0) hide();
      }}
      onMouseLeave={hide}
      // A click is the player acting on the item — equipping it, opening
      // the dice window, inspecting it — and the preview has done its job.
      // It stays closed until the pointer leaves and comes back (only
      // mouseenter re-opens it).
      onPointerDown={hide}
    >
      {children}
      {visible &&
        createPortal(
          <div
            ref={bubble}
            className="pointer-events-none fixed top-0 left-0 z-100"
          >
            {content}
          </div>,
          document.body,
        )}
    </span>
  );
}
