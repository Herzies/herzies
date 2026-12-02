"use client";

import { useEffect, useRef, useState } from "react";
import { DownloadPitch } from "./DownloadPitch";
import { SectionFrame } from "./SectionText";
import { useReveal } from "./useReveal";

/** The room the site footer takes below the page, margin included. */
function useFooterHeight() {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const footer = document.querySelector("body > footer");
    if (!(footer instanceof HTMLElement)) return;
    const measure = () =>
      setHeight(
        footer.offsetHeight +
          Number.parseFloat(getComputedStyle(footer).marginTop || "0"),
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    // The margin changes at a breakpoint without resizing the footer.
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return height;
}

/** The last screen of the about page: the front page's logo, pitch and
 * download button again. It's shorter than a screen by the footer's
 * height, so that it and the footer together fill exactly one screen, and
 * its content sits centred above the footer once you've scrolled to the
 * bottom. */
export function DownloadSection() {
  const ref = useRef<HTMLElement>(null);
  useReveal(ref);
  const footerHeight = useFooterHeight();

  return (
    <SectionFrame
      ref={ref}
      id="download"
      style={{ minHeight: `calc(100dvh - ${footerHeight}px)` }}
    >
      <div data-reveal="up">
        <DownloadPitch className="text-text" />
      </div>
    </SectionFrame>
  );
}
