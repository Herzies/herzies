"use client";

import { useEffect, useRef, useState } from "react";
import type { ShowcaseChampions } from "@/lib/town-champion";

/** Built by `pnpm showcase` (the desktop app's Town, see
 * packages/desktop/src/showcase). */
const SHOWCASE_URL = "/town/showcase.js";

type ShowcaseModule = {
  mountTownShowcase: (
    el: HTMLElement,
    opts: {
      server?: string;
      /** The statue's herzies, by the award each won. */
      champions?: ShowcaseChampions;
      /** Building it waits for this; the download starts at once. */
      start?: Promise<unknown>;
      /** How far along it is, 0 to 1. */
      onProgress?: (done: number) => void;
      onReady?: () => void;
    },
  ) => Promise<() => void>;
};

/** The progress bar's segments, and how far apart they start in px: 3px
 * each and 2px between (see .town-progress-bar in globals.css). */
const SEGMENTS = 40;
const SEGMENT_PX = 5;

/** The longest building the Town waits for the browser to be idle once
 * the page has loaded. */
const IDLE_WAIT_MS = 1000;

/**
 * The live Town behind the front page: the home island, the camera
 * circling its statue, and whoever is in Town right now walking about. A
 * still of it shows first (and stays, without WebGL or the build). The
 * Town downloads straight away, at low priority, and is built once the
 * page has loaded, a progress bar showing how far it's got; it fades in
 * over the still once it has drawn.
 */
export function TownBackdrop({
  server,
  champions,
}: {
  /** The Town server to watch (wss://…). */
  server: string;
  /** The statue's herzies, by the award each won (stand-ins for the rest). */
  champions: ShowcaseChampions;
}) {
  const host = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"still" | "loading" | "ready">("still");

  useEffect(() => {
    const el = host.current;
    if (!el || !hasWebGL2()) return;
    let unmount: (() => void) | null = null;
    let cancelled = false;
    const loaded = pageLoaded();
    setState("loading");
    import(/* webpackIgnore: true */ SHOWCASE_URL)
      .then((m: ShowcaseModule) =>
        m.mountTownShowcase(el, {
          server,
          champions,
          start: loaded.promise,
          // Straight to the bar, not through React: it moves with every
          // piece of the download.
          onProgress: (done) => {
            if (fill.current) {
              fill.current.style.width = `${Math.round(done * SEGMENTS) * SEGMENT_PX}px`;
            }
          },
          onReady: () => {
            if (!cancelled) setState("ready");
          },
        }),
      )
      .then((u) => {
        if (cancelled) u();
        else unmount = u;
      })
      .catch(() => {
        // Not built (local dev) or failed to load: the still stays.
        if (!cancelled) setState("still");
      });
    return () => {
      cancelled = true;
      loaded.cancel();
      unmount?.();
    };
  }, [server, champions]);

  // iOS Safari tints its bars from fixed elements at the screen's edges
  // (it ignores theme-color): the backdrop itself has no colour of its own
  // for it to read (its sky is a child's), and a black strip at the bottom
  // edge is what it reads there. The top takes the page's sky background.
  return (
    <>
      <div
        aria-hidden="true"
        className="town-backdrop fixed inset-x-0 top-0 -z-10"
      >
        <div className="absolute inset-0 bg-sky" />
        <div
          className="absolute inset-0 bg-cover bg-center [image-rendering:pixelated]"
          style={{ backgroundImage: "url(/town-poster.webp)" }}
        />
        <div
          ref={host}
          className={`absolute inset-0 transition-opacity duration-1000 ${state === "ready" ? "opacity-100" : "opacity-0"}`}
        />
        {/* The world fades into sky blue at the top and black at the
            bottom, the colours Safari paints behind its bars here. */}
        <div className="town-fade-top absolute inset-x-0 top-0" />
        <div className="town-fade-bottom absolute inset-x-0 bottom-0" />
      </div>
      <div aria-hidden="true" className="town-ground-edge" />
      {/* How far the Town has got, over the still, until it's drawn. */}
      <div
        aria-hidden="true"
        className={`town-progress pointer-events-none fixed inset-x-0 flex flex-col items-center gap-1.5 text-[11px] text-white/85 transition-opacity duration-500 [text-shadow:0_1px_3px_rgb(0_0_0/0.55)] ${state === "loading" ? "opacity-100" : "opacity-0"}`}
      >
        <p>Loading the Town</p>
        <div className="drop-shadow-[0_1px_2px_rgb(0_0_0/0.45)]">
          <div className="town-progress-bar">
            <div ref={fill} className="h-full w-0 bg-white" />
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * Settles once the page has loaded (its own images and fonts first) and
 * the browser has a moment to spare: building the Town holds the page up
 * while it runs. Can be called off.
 */
function pageLoaded(): { promise: Promise<void>; cancel: () => void } {
  let cancel = () => {};
  const promise = new Promise<void>((resolve) => {
    const idle = () => {
      if (typeof requestIdleCallback === "function") {
        const id = requestIdleCallback(() => resolve(), {
          timeout: IDLE_WAIT_MS,
        });
        cancel = () => cancelIdleCallback(id);
      } else {
        const id = setTimeout(resolve);
        cancel = () => clearTimeout(id);
      }
    };
    if (document.readyState === "complete") {
      idle();
    } else {
      window.addEventListener("load", idle, { once: true });
      cancel = () => window.removeEventListener("load", idle);
    }
  });
  return { promise, cancel };
}

function hasWebGL2(): boolean {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}
