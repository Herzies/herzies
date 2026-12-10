"use client";

import { useRef } from "react";
import { DownloadPitch } from "./DownloadPitch";
import { SectionFrame } from "./SectionText";
import { useReveal } from "./useReveal";

/** The last screen of the about page: the front page's logo, pitch and
 * download button again. It's shorter than a screen by the footer's room
 * (--footer-space, set by CSS so it's right before any script runs), so
 * that it and the footer together fill exactly one screen, and its content
 * sits centred above the footer once you've scrolled to the bottom. */
export function DownloadSection() {
  const ref = useRef<HTMLElement>(null);
  useReveal(ref);

  return (
    <SectionFrame
      ref={ref}
      id="download"
      style={{ minHeight: "calc(100dvh - var(--footer-space))" }}
    >
      <div data-reveal="up">
        <DownloadPitch className="text-text" />
      </div>
    </SectionFrame>
  );
}
