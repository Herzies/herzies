import * as THREE from "three";
import "./smoothShadows.js";
import { SUPERSAMPLE, SupersamplePass } from "./supersample.js";

/** Something drawn on the stage: a scene seen through a camera, inside an
 * element's box on the page. */
export type StageView = {
  element: HTMLElement;
  scene: THREE.Scene;
  camera: THREE.Camera;
  /** Called once a frame before drawing, with the time since the last frame
   * (seconds), the element's size in CSS px, and how opaque the page draws
   * it (its own and its ancestors' opacity, multiplied). */
  update(dt: number, width: number, height: number, alpha: number): void;
  /** Nothing about it is moving (paused, settled): if every view is idle
   * and none moved on the page, the stage skips drawing the frame. */
  idle(): boolean;
  /** Draw past its own box, out to the stage's bleed box (see setBleed),
   * when it's inside that: what reaches out of the frame (smoke, wings)
   * isn't cut off at its edge. Framed just the same. Read every frame. */
  readonly bleed?: boolean;
  /** Drawn over the views below this (default 0) where their boxes
   * overlap; views on the same layer go in the order they were added.
   * Read every frame. */
  readonly layer?: number;
};

/** The longest frame step animations are allowed to take: coming back to a
 * hidden page shouldn't fast-forward everything. */
const MAX_DT = 0.1;
/** How often (ms) to look again for the elements that clip a view. */
const CLIP_REFRESH_MS = 1000;

type Entry = {
  view: StageView;
  clips: HTMLElement[];
  /** The element `clips` were found for: the view's, or the bleed box. */
  clipsOf: HTMLElement | null;
  /** When `clips` were last looked for (performance.now()). */
  clipsAt: number;
};

/**
 * One WebGL canvas for every herzie on the page.
 *
 * Browsers allow only a handful of WebGL contexts (about 16), and a page
 * full of herzies (the website's landing page) has more than that. So there
 * is one transparent canvas, fixed over the whole window and ignoring the
 * pointer, and each view is drawn into its own element's box with a scissor:
 * the three.js "multiple elements" pattern. A view follows its element as
 * the page scrolls or animates it, is clipped to any scrolling or
 * overflow-hidden box it's inside, and fades with its ancestors' opacity,
 * as the element itself would. Boxes may overlap: each view is drawn over
 * what's there (the canvas is cleared once a frame, not per view), by
 * layer (StageView.layer).
 *
 * Drawn at a fraction of the screen's resolution (`pixelScale`) and scaled
 * up without smoothing: the chunky pixels herzies have everywhere.
 * Supersampled (`supersample`), drawn at twice that and each 2 × 2 block
 * averaged (see SupersamplePass): the same pixels, steadier edges.
 */
export class HerzieStage {
  /** Drawn pixels per CSS pixel. */
  pixelScale = 1 / 4;
  private supersampled = false;
  private pass: SupersamplePass | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private host: HTMLElement | null = null;
  /** What bleeding views draw out to (see setBleed). */
  private bleedBox: HTMLElement | null = null;
  /** The canvas fills `host`'s box, in the page (see setHost). */
  private fills = false;
  private entries = new Set<Entry>();
  private raf = 0;
  private last = 0;
  /** Where everything was last drawn, to tell whether anything moved. */
  private lastLayout = "";
  /** Draw every frame until then (performance.now() ms), moving or not. */
  private forceUntil = 0;

  /**
   * Put the canvas inside `host` (first, under the rest of it) instead of
   * straight in the page's body, or back in the body with null. An app that
   * stacks overlays or applies filters on its own root passes that root:
   * the herzies then sit inside its stacking order, under its overlays, and
   * take its filters.
   */
  setHost(host: HTMLElement | null, { fill = false } = {}) {
    this.host = host;
    this.fills = !!host && fill;
    const c = this.renderer?.domElement;
    if (c) {
      this.place(c);
      (host ?? document.body).prepend(c);
    }
    this.lastLayout = "";
  }

  /**
   * The box a view that bleeds (StageView.bleed) draws out to, instead of
   * stopping at its own: an NPC window's edges, say. Only views inside it
   * bleed; null, none do.
   */
  setBleed(box: HTMLElement | null) {
    this.bleedBox = box;
    this.lastLayout = "";
  }

  /**
   * Fixed over the window; or, with `fill`, laid in `host`'s own box (the
   * host positioned: a scene's box, holding its one view). A canvas in the
   * page scrolls with it as any picture does, where a fixed one has to be
   * redrawn to follow, and on a phone (which scrolls ahead of the page's
   * script) trails a frame behind.
   */
  private place(c: HTMLCanvasElement) {
    Object.assign(c.style, {
      position: this.fills ? "absolute" : "fixed",
      inset: "0",
      width: this.fills ? "100%" : "100vw",
      height: this.fills ? "100%" : "100vh",
      // Fixed: above the page's own backdrops (a sky), like the herzie
      // canvases it replaces, but under anything stacked up after it. In a
      // box: under the rest of the box (a speech bubble).
      zIndex: this.fills ? "0" : "1",
    });
  }

  get supersample(): boolean {
    return this.supersampled;
  }

  set supersample(on: boolean) {
    if (on === this.supersampled) return;
    this.supersampled = on;
    // Drawn again, even if nothing's moving.
    this.lastLayout = "";
  }

  /**
   * Draw everything again next frame, even if nothing moved. For when the
   * page around the canvas changes in a way the stage can't see: a web view
   * rebuilding its layers (another window with a backdrop blur opening
   * over or beside it) can drop what a canvas showed, and an idle stage
   * wouldn't redraw it.
   */
  redraw(forMs = 0) {
    this.lastLayout = "";
    // The layers can be rebuilt a while after the cause (the blur settling,
    // the compositor catching up), not at one known moment: keep drawing
    // every frame for a spell instead of once.
    if (forMs > 0) this.forceUntil = performance.now() + forMs;
  }

  /** Draw `view` from now on; returns the function that stops it. */
  add(view: StageView): () => void {
    const entry: Entry = {
      view,
      clips: [],
      clipsOf: null,
      clipsAt: Number.NEGATIVE_INFINITY,
    };
    this.entries.add(entry);
    this.lastLayout = "";
    this.start();
    return () => {
      this.entries.delete(entry);
      this.lastLayout = "";
      if (this.entries.size === 0) this.stop();
    };
  }

  private ensureRenderer(): THREE.WebGLRenderer {
    if (this.renderer) return this.renderer;
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
    renderer.setClearColor(0x000000, 0);
    renderer.setScissorTest(true);
    // Each frame clears the whole canvas once (see frame): a view clearing
    // its own box would cut a hole in one it overlaps. Depth still clears
    // per view, so each is drawn whole over what's under it.
    renderer.autoClearColor = false;
    // A view's own sun can cast shadows (see HerzieView), as in the Town.
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const c = renderer.domElement;
    c.setAttribute("aria-hidden", "true");
    this.place(c);
    Object.assign(c.style, {
      pointerEvents: "none",
      imageRendering: "pixelated",
    });
    (this.host ?? document.body).prepend(c);
    this.renderer = renderer;
    return renderer;
  }

  /** Done with it for good (a stage of its own, not the page's): its
   * canvas comes off the page and its WebGL context is freed. */
  dispose() {
    this.entries.clear();
    this.stop();
    this.pass?.dispose();
    this.pass = null;
    if (this.renderer) {
      this.renderer.domElement.remove();
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      this.renderer = null;
    }
  }

  private start() {
    if (this.raf) return;
    if (this.renderer) {
      // Shown again (see stop), empty until the first frame draws.
      this.renderer.setScissorTest(false);
      this.renderer.clear();
      this.renderer.setScissorTest(true);
      this.renderer.domElement.style.visibility = "";
    }
    this.last = performance.now();
    const tick = (now: number) => {
      this.raf = requestAnimationFrame(tick);
      this.frame(Math.min(MAX_DT, (now - this.last) / 1000));
      this.last = now;
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.renderer) {
      // Nothing to draw: leave the canvas empty rather than frozen. Hidden
      // as well: a clear made while the canvas is off the page (its host
      // just removed, as a closing panel's is) may never show, and it would
      // carry its last frame into the next host.
      this.renderer.setScissorTest(false);
      this.renderer.clear();
      this.renderer.setScissorTest(true);
      this.renderer.domElement.style.visibility = "hidden";
    }
  }

  private frame(dt: number) {
    const renderer = this.ensureRenderer();
    // Filling its host, the canvas is the host's box: everything is placed
    // relative to it, so scrolling the page moves nothing on it.
    const box =
      this.fills && this.host ? this.host.getBoundingClientRect() : null;
    const width = box ? this.host?.clientWidth || box.width : window.innerWidth;
    const height = box
      ? this.host?.clientHeight || box.height
      : window.innerHeight;
    const ox = box ? box.left : 0;
    const oy = box ? box.top : 0;

    // Where each view lands this frame, and whether it shows at all.
    const drawn: {
      view: StageView;
      rect: DOMRect;
      /** Where it's drawn: its own box, or the bleed box it reaches to. */
      area: DOMRect;
      clip: [number, number, number, number];
      alpha: number;
      layer: number;
    }[] = [];
    let layout = `${width}x${height}`;
    let idle = true;
    const bleedBox = this.bleedBox?.isConnected ? this.bleedBox : null;
    const now = performance.now();
    for (const entry of this.entries) {
      const { view } = entry;
      const el = view.element;
      // Not laid out (display: none somewhere up the tree): nothing to draw.
      if (!el.isConnected || el.getClientRects().length === 0) continue;
      const page = el.getBoundingClientRect();
      if (page.width <= 0 || page.height <= 0) continue;
      const rect = new DOMRect(
        page.left - ox,
        page.top - oy,
        page.width,
        page.height,
      );
      // Bleeding: the bleed box stands in for its own, and what clips it is
      // what clips the bleed box (not the boxes in between).
      const bleeds =
        !!view.bleed &&
        bleedBox !== null &&
        bleedBox.contains(el) &&
        canOffset(view.camera);
      const from = bleeds ? bleedBox : el;
      let area = rect;
      if (bleeds) {
        const b = bleedBox.getBoundingClientRect();
        area = new DOMRect(b.left - ox, b.top - oy, b.width, b.height);
      }
      if (now - entry.clipsAt >= CLIP_REFRESH_MS || entry.clipsOf !== from) {
        entry.clipsAt = now;
        entry.clips = clippingAncestors(from);
        entry.clipsOf = from;
      }
      let left = Math.max(0, area.left);
      let top = Math.max(0, area.top);
      let right = Math.min(width, area.right);
      let bottom = Math.min(height, area.bottom);
      // In its host's box, the box itself is the only edge.
      if (!box)
        for (const clip of entry.clips) {
          const c = clip.getBoundingClientRect();
          left = Math.max(left, c.left);
          top = Math.max(top, c.top);
          right = Math.min(right, c.right);
          bottom = Math.min(bottom, c.bottom);
        }
      if (right <= left || bottom <= top) continue;
      const alpha = pageOpacity(el);
      if (alpha <= 0.001) continue;
      drawn.push({
        view,
        rect,
        area,
        clip: [left, top, right, bottom],
        alpha,
        layer: view.layer ?? 0,
      });
      layout += `|${rect.left},${rect.top},${rect.width},${rect.height},${area.left},${area.top},${area.width},${area.height},${left},${top},${right},${bottom},${alpha},${view.layer ?? 0}`;
      if (!view.idle()) idle = false;
    }
    // Nothing animating and nothing moved: what's on the canvas is still
    // right, so leave it (an app left open all day shouldn't redraw a paused
    // herzie sixty times a second).
    if (
      idle &&
      layout === this.lastLayout &&
      performance.now() > this.forceUntil
    )
      return;
    this.lastLayout = layout;

    const ratio = this.pixelScale * (this.supersampled ? SUPERSAMPLE : 1);
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    const size = renderer.getSize(new THREE.Vector2());
    if (size.x !== width || size.y !== height)
      renderer.setSize(width, height, false);
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    // Lower layers first, so higher ones land over them (a stable sort:
    // the same layer keeps the order views were added in).
    drawn.sort((a, b) => a.layer - b.layer);
    for (const { view, rect, area, clip, alpha } of drawn) {
      view.update(dt, rect.width, rect.height, alpha);
      const [left, top, right, bottom] = clip;
      // GL's origin is the bottom left.
      renderer.setViewport(
        area.left,
        height - area.bottom,
        area.width,
        area.height,
      );
      renderer.setScissor(left, height - bottom, right - left, bottom - top);
      if (area === rect) {
        renderer.render(view.scene, view.camera);
        continue;
      }
      // Bleeding: the camera sees as much more round its own frame as the
      // bleed box is bigger than its box, so it's framed just as it was.
      const cam = view.camera as
        | THREE.PerspectiveCamera
        | THREE.OrthographicCamera;
      const own = cam.view?.enabled ? { ...cam.view } : null;
      const fullW = own ? own.fullWidth : rect.width;
      const fullH = own ? own.fullHeight : rect.height;
      const kx = own ? own.width / rect.width : 1;
      const ky = own ? own.height / rect.height : 1;
      cam.setViewOffset(
        fullW,
        fullH,
        (own?.offsetX ?? 0) + (area.left - rect.left) * kx,
        (own?.offsetY ?? 0) + (area.top - rect.top) * ky,
        area.width * kx,
        area.height * ky,
      );
      renderer.render(view.scene, cam);
      if (own)
        cam.setViewOffset(
          own.fullWidth,
          own.fullHeight,
          own.offsetX,
          own.offsetY,
          own.width,
          own.height,
        );
      else cam.clearViewOffset();
    }
    if (this.supersampled && drawn.length > 0) {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      this.pass ??= new SupersamplePass();
      this.pass.apply(renderer);
      renderer.setScissorTest(true);
    }
  }
}

/** Whether a camera can be shown more round its frame (a view offset). */
function canOffset(camera: THREE.Camera): boolean {
  return (
    camera instanceof THREE.PerspectiveCamera ||
    camera instanceof THREE.OrthographicCamera
  );
}

/** The boxes that cut off an element's overflow, nearest first. */
function clippingAncestors(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (
    let p = el.parentElement;
    p && p !== document.body;
    p = p.parentElement
  ) {
    const s = getComputedStyle(p);
    if (s.overflowX !== "visible" || s.overflowY !== "visible") out.push(p);
  }
  return out;
}

/** How opaque the page draws `el`: 0 when it's hidden (visibility), else its
 * own and every ancestor's opacity multiplied — what a fade on a wrapper
 * does to it. */
function pageOpacity(el: HTMLElement): number {
  // Visibility is inherited, so the element's own says it all.
  if (getComputedStyle(el).visibility !== "visible") return 0;
  let alpha = 1;
  for (
    let p: HTMLElement | null = el;
    p && p !== document.body;
    p = p.parentElement
  ) {
    const o = Number.parseFloat(getComputedStyle(p).opacity);
    if (!Number.isNaN(o)) alpha *= o;
    if (alpha <= 0) return 0;
  }
  return alpha;
}

/** The page's one stage. */
export const herzieStage = new HerzieStage();
