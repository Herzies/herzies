/**
 * The website's live Town, built by `pnpm build:showcase` into the web
 * package's public/town. This entry keeps one name (/town/showcase.js) so
 * the page always knows where to find it; the Town itself is a hashed chunk
 * it loads, cached for good.
 *
 *   const { mountTownShowcase } = await import("/town/showcase.js");
 *   const unmount = await mountTownShowcase(el, {
 *     server, champions, start, onProgress, onReady,
 *   });
 */
import type { ShowcaseOptions } from "./mount";

export type { ShowcaseOptions } from "./mount";

export type ShowcaseLoadOptions = ShowcaseOptions & {
  /** Building it waits for this (the page loaded, say): it holds the page
   * up while it runs. The download starts at once, at low priority. */
  start?: Promise<unknown>;
  /** How far along it is, 0 to 1, as it goes: the download by the bytes
   * in, then each step of building it. 1 as onReady is called. */
  onProgress?: (done: number) => void;
};

/** Where the progress is once each step is done. Downloading is most of
 * the wait on a slow line, building on a fast one (on a laptop about
 * 0.3 s against 0.8 s, of which the world 0.5 s and its first frame
 * 0.25 s): these split it down the middle. */
const AT = { downloaded: 0.5, evaluated: 0.55, built: 0.85 };

/** The Town's chunks and the size of each ("name:bytes;…"), written in by
 * the build (vite.showcase.config.ts). */
const FILES = "__SHOWCASE_FILES__";

export async function mountTownShowcase(
  el: HTMLElement,
  opts: ShowcaseLoadOptions = {},
): Promise<() => void> {
  const { start, onProgress, onReady, ...rest } = opts;
  await Promise.all([
    download((done) => onProgress?.(done * AT.downloaded)),
    start,
  ]);
  const { mountTownShowcase: mount } = await import("./mount");
  onProgress?.(AT.evaluated);
  await afterPaint();
  return mount(el, {
    ...rest,
    onBuilt: () => onProgress?.(AT.built),
    onReady: () => {
      onProgress?.(1);
      onReady?.();
    },
  });
}

/**
 * Fetches the Town's chunks at low priority (the page's own loading comes
 * first), telling how much of them is in (0 to 1). They're cached for good
 * (see the web's next.config), so the import after takes them from there.
 * The sizes are the files' own, as the stream counts them, unpacked: a
 * packed download's Content-Length (when it has one) is smaller. A chunk
 * that fails is left to the import.
 */
async function download(progress: (done: number) => void): Promise<void> {
  const chunks = FILES.split(";").flatMap((entry) => {
    const [name, size] = entry.split(":");
    const bytes = Number(size);
    return bytes > 0 ? [{ url: new URL(name, import.meta.url), bytes }] : [];
  });
  const total = chunks.reduce((sum, c) => sum + c.bytes, 0);
  let got = 0;
  await Promise.all(
    chunks.map(async ({ url }) => {
      try {
        const res = await fetch(url, { priority: "low" });
        const reader = res.ok ? res.body?.getReader() : undefined;
        if (!reader) return;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          got += value.byteLength;
          progress(Math.min(1, got / total));
        }
      } catch {
        // Left to the import, which loads it again or fails in its own right.
      }
    }),
  );
}

/** After the next paint (a frame, then a task after it). */
function afterPaint(): Promise<void> {
  return new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
}
