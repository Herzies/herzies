"use client";

import { useEffect, useState } from "react";

/** Whether the viewport is at least Tailwind's `md` (768px). HerzieView takes
 * its cell size in px rather than from CSS, so sections use this to draw
 * their herzies smaller on phones. Null (not known) during server render and
 * the first client render, so the two match; it's set straight after. */
export function useWide(): boolean | null {
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}
