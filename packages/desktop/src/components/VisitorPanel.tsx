import { useEffect, useMemo, useRef, useState } from "react";
import { useEscape } from "../lib/escapeStack";
import { HerzieStageContext, visitorHerzieStage } from "../lib/overlayStage";
import { cn } from "../lib/utils";

/**
 * A visitor, on a frosted panel over the world. In the big window it's in
 * the middle, the world beside it still played in; its x, Esc or walking
 * (EventsView's `leaving`) leaves the visitor. In the small window (`full`)
 * it fills the window down to the nav's row, the world and its HUD under the
 * glass — or, for someone who only talks (`fit`), is centred in it, only as
 * tall as what's in it. A visitor opened from the board has the screen's
 * own Back instead of the x, in either window.
 *
 * Built like OverlayWindow: the blur is a sibling layer, not a wrapper, so
 * the screen's own `position: fixed` popups aren't trapped in it; the
 * visitor's herzie draws on a canvas hosted inside the panel, its sky in
 * the panel's sky slot.
 */
export function VisitorPanel({
  full = false,
  fit = false,
  closeButton,
  onClose,
  children,
}: {
  full?: boolean;
  /** Only as tall as what's in it: someone who only talks. */
  fit?: boolean;
  /** Its x, top right (off when the screen has Back). */
  closeButton: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  // Esc closes it. A click outside doesn't: in the big window the world
  // beside it is played in (as with the windows there).
  useEscape(onClose);

  const host = useRef<HTMLDivElement>(null);
  // The visitor's herzie draws out to the panel's edges (HerzieView's
  // `bleed`), not just its own box: their pipe smoke isn't cut off.
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    visitorHerzieStage.setHost(host.current);
    visitorHerzieStage.setBleed(panel.current);
    return () => visitorHerzieStage.setBleed(null);
  }, []);
  const [skySlot, setSkySlot] = useState<HTMLDivElement | null>(null);
  const stageContext = useMemo(
    () => ({ stage: visitorHerzieStage, inOverlay: true, skySlot }),
    [skySlot],
  );

  return (
    // Centred in the window; around the panel, the world takes its own
    // clicks.
    <div
      className={cn(
        "pointer-events-none fixed z-55 flex items-center justify-center",
        // Full: 12px in at the top and sides, as the windows are, down to
        // just over the nav's row (main.tsx).
        // 2px bigger than the app's content all round, so its edges don't
        // line up with the cards under the glass (see OverlayWindow).
        full ? "inset-x-2.5 top-2.5 bottom-[36px]" : "inset-0 px-3 py-3",
      )}
    >
      <div
        ref={panel}
        data-tauri-drag-region="false"
        className={cn(
          "overlay-in pointer-events-auto relative flex flex-col overflow-hidden rounded-2xl border border-white/12 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.7)]",
          full
            ? fit
              ? "max-h-full w-full"
              : "size-full"
            : fit
              ? "max-h-full w-[356px]"
              : "h-[min(480px,100%)] w-[356px]",
        )}
      >
        {/* The blur reaches past the panel, which clips it (see
            OverlayWindow): no smeared edges. */}
        <div
          aria-hidden="true"
          className="overlay-fade-in pointer-events-none absolute -inset-6 backdrop-blur-xl backdrop-saturate-150"
        />
        <div
          aria-hidden="true"
          className="overlay-fade-in pointer-events-none absolute inset-0 rounded-2xl bg-bg-panel/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
        />
        {/* A herzie's sky (HerzieWithSky), over the glass, under the herzie. */}
        <div
          ref={setSkySlot}
          aria-hidden="true"
          className="overlay-fade-in pointer-events-none absolute inset-0"
        />
        <HerzieStageContext.Provider value={stageContext}>
          <div ref={host} className="pointer-events-none absolute inset-0" />
          {/* z-[2]: its own layer over the herzie canvas (z-index 1) at all
              times. The fade makes it one anyway while it plays, and without
              this the canvas would cover the speech bubble until it ends. */}
          <div className="overlay-fade-in relative z-[2] flex min-h-0 flex-1 flex-col px-2.5 pt-2 pb-2">
            {children}
          </div>
          {/* Close, top right: 6px from the top and the right edge, as on
              the windows (OverlayWindow). Over the screen (z-50, as its
              header). */}
          {closeButton && (
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="overlay-fade-in absolute top-1.5 right-1.5 z-50 flex size-5 cursor-pointer items-center justify-center rounded-full border-none bg-transparent p-0 text-text-dim hover:bg-white/10 hover:text-text"
            >
              <svg
                viewBox="0 0 10 10"
                className="size-2.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M2 2l6 6M8 2l-6 6" />
              </svg>
            </button>
          )}
        </HerzieStageContext.Provider>
      </div>
    </div>
  );
}
