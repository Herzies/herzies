"use client";

import { useEffect, useState } from "react";

/** Each platform's installer (the latest release's, see /api/download). */
const MAC = "/api/download";
const WINDOWS = "/api/download?platform=windows";

/** The download button, straight to the installer for the visitor's system
 * (macOS unless it's Windows), and each platform's own link underneath. */
export function DownloadCta() {
  const [windows, setWindows] = useState(false);
  useEffect(() => setWindows(/Windows/i.test(navigator.userAgent)), []);
  return (
    <>
      <a href={windows ? WINDOWS : MAC} className="cta mt-5">
        Download Herzies
        <svg
          className="cta-arrow"
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M7 1.5v7.5M3.75 5.75 7 9l3.25-3.25" />
          <path d="M1.75 9.5v1.75c0 .55.45 1 1 1h8.5c.55 0 1-.45 1-1V9.5" />
        </svg>
      </a>
      <p className="mt-2 text-[11px] opacity-80">
        for{" "}
        <a href={MAC} className="text-inherit underline-offset-2">
          macOS
        </a>{" "}
        and{" "}
        <a href={WINDOWS} className="text-inherit underline-offset-2">
          Windows
        </a>
      </p>
    </>
  );
}
