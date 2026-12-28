import { RARITIES, RARITY_COLORS } from "@herzies/shared";
import * as THREE from "three";

/**
 * The Void (shared/void.ts): the black hole that hangs in Town, and the
 * same one in its window. The dark in the middle, a thin bright line round
 * it where light circles before it falls in, matter spiralling in round
 * that (the little holes drops fall from, vfx/Rifts, drawn large) — and,
 * what the little ones don't do, the light of everything behind it bent
 * round it: the nearer you come, the further it reaches.
 *
 * The bending is a gravitational lens, done the cheap way games do it: not
 * by following light through curved space, but with the thin-lens equation
 * astronomers use for a point mass. A ray that passes the hole at distance
 * θ from its middle (as seen) left the scene at β = θ − θE²/θ: the nearer
 * the hole it passes, the further it was pulled. θE is the Einstein radius:
 * what sits exactly behind the hole is smeared into a ring that size, what
 * shows inside the ring is the far side turned inside out, and far from it
 * nothing moves. One line of maths a pixel, on the finished frame (the
 * distortion pass, vfx/distortion.ts); the hole's own light is drawn over
 * it there too, so the scene behind the hole never has the hole in it.
 *
 * Without that pass (the website's Town) it's drawn as a disc that faces
 * you, with the same light and nothing bent: see TheVoid.
 */

/** Every knob in one place, so the feel can be tuned without hunting. */
export const VOID = {
  /** The dark itself: its radius, world units. Everything else is in
   * these. */
  radius: 0.8,
  /** How high its middle hangs over the ground, and how it bobs. */
  height: 2.8,
  bob: 0.1,
  bobRate: 0.55,
  /** How far its own light reaches (the disc's outer edge and a little
   * glow past it), in radii: the size of the disc it's drawn on. */
  extent: 2.6,
  /** It wakes as you come near: asleep past `far`, wide awake within
   * `near` (world units), and how quickly it follows (per second). */
  near: 4.5,
  far: 24,
  wakeRate: 2.2,
  /** The Einstein radius, in radii: asleep (inside the dark, so only a
   * faint pull shows round it) and awake (well outside it: the ring shows,
   * and the far side inside out within it). */
  einstein: [0.5, 1.6],
  /** ...and how much more while it's working on something. */
  einsteinWork: 0.3,
  /** Where the bending has faded to nothing, in radii: near enough that
   * what stands beside it stands straight. */
  reach: 5.5,
  /** How far in front of it (world units) something has to stand to be
   * out of the bending altogether: light from in front never passes it.
   * Eased, so the ground doesn't tear where it crosses under the hole. */
  soft: 1.1,
  /** How far the colours part along the bend, as a share of it. */
  chroma: 0.035,

  /** Fed: it works, its rim running through the rarities, quicker and
   * quicker (as the little holes do while they decide). */
  workInMs: 140,
  /** Its rim settles on what it's giving this long before it lets go. */
  settleMs: 240,
  /** Letting go: the kick, the flash, and how long till its rim is its
   * own colour again. */
  kickMs: 220,
  kick: 0.2,
  flashMs: 300,
  calmMs: 900,
  /** Refusing: a shudder, drawing in. */
  refuseMs: 320,
  refuse: 0.12,
} as const;

/** Its own colour: the amber of matter heated on its way in. */
export const VOID_TINT = "#ff9d4a";
/** ...and what it goes when it won't take what's offered. */
const REFUSE_TINT = new THREE.Color("#7a4a58");
const OWN = new THREE.Color(VOID_TINT);
/** The rarities its rim runs through while it works. */
const FLICKER = RARITIES.map((r) => new THREE.Color(RARITY_COLORS[r]));

/** How awake it is with you `d` away: 0 asleep, 1 wide awake. */
export function voidWake(d: number): number {
  const t = Math.min(1, Math.max(0, (VOID.far - d) / (VOID.far - VOID.near)));
  return t * t * (3 - 2 * t);
}

/** Its Einstein radius (world units) at that `wake`, working that hard. */
export function voidEinstein(wake: number, work: number): number {
  const [asleep, awake] = VOID.einstein;
  return (
    VOID.radius * (asleep + (awake - asleep) * wake + VOID.einsteinWork * work)
  );
}

/** How fast the matter round it turns (radians a second): quicker the
 * wider awake it is, and much quicker while it works. Summed up over time
 * by whoever draws it (`uSpin`), so a change of pace never jumps. */
export function voidSpinRate(wake: number, work: number): number {
  return 0.55 + 0.6 * wake + 3.2 * work;
}

/** How much of its light the haze has taken, `depth` from the camera
 * (0–1): pale from across the island, as everything out there is (the
 * fog's own curve, depth.ts, near enough for a glow). Its light only: the
 * dark in the middle is black from any distance. */
export function voidHaze(depth: number): number {
  return 0.7 * (1 - Math.exp(-Math.max(0, depth - 14) / 70));
}

/**
 * Where the light seen `r` from the hole's middle left the scene, as a
 * distance from the middle on the same line through it (negative: the far
 * side), for an Einstein radius `e`, the bending faded out by `reach`. All
 * in the same units. The lens the distortion pass draws (VOID_LENS_GLSL);
 * here for the tests, and for anything that wants to know.
 */
export function voidLensSource(r: number, e: number, reach: number): number {
  return r - ((e * e) / r) * lensWindow(r, reach);
}

/** How much of the bending is left `r` out: all of it over the inner part
 * of its reach (so the ring sits exactly at the Einstein radius), easing
 * to none at its edge (VOID_LENS_GLSL has the same). */
function lensWindow(r: number, reach: number): number {
  const t = Math.min(1, Math.max(0, (r / reach - 0.45) / 0.55));
  return 1 - t * t * (3 - 2 * t);
}

// --- What it's doing -----------------------------------------------------------

/**
 * What the Void is doing, as moments (performance.now() ms): fed, then
 * either giving something back or refusing. One of it, so the hole in Town
 * and the one in its window do the same thing at the same time. Its window
 * (VoidPanel) says when; everything drawn reads `voidMood`.
 */
const act = {
  /** Not yet, at rest. */
  fedAt: Number.POSITIVE_INFINITY,
  /** When it lets go of what it made (known a little ahead, so its rim
   * can settle first), or when it refused. */
  doneAt: Number.POSITIVE_INFINITY,
  refused: false,
  /** What it's giving: the rarity's colour. */
  color: new THREE.Color(VOID_TINT),
};

/** Something's gone in: it starts working. */
export function voidFeed(now: number): void {
  act.fedAt = now;
  act.doneAt = Number.POSITIVE_INFINITY;
  act.refused = false;
}

/** It gives something back at `at` (not before its rim has had time to
 * settle on `color`, the colour of what's coming). */
export function voidGive(at: number, color: THREE.ColorRepresentation): void {
  act.doneAt = at;
  act.refused = false;
  act.color.set(color);
}

/** It won't: what went in comes back as it was. */
export function voidRefuse(now: number): void {
  act.doneAt = now;
  act.refused = true;
}

/** Nothing: as it was before it was fed (its window shut mid-work). */
export function voidRest(): void {
  act.fedAt = Number.POSITIVE_INFINITY;
  act.doneAt = Number.POSITIVE_INFINITY;
  act.refused = false;
}

export type VoidMood = {
  /** How hard it's working, 0–1. */
  work: number;
  /** The white of it letting go, 0–1. */
  flash: number;
  /** Its size against its own, about 1. */
  size: number;
  tint: THREE.Color;
};

export function newVoidMood(): VoidMood {
  return { work: 0, flash: 0, size: 1, tint: new THREE.Color(VOID_TINT) };
}

/** Its rim's colour while it works, `ms` in: stepping through the
 * rarities, quickening (the phase grows with t²). */
function flickerAt(ms: number): THREE.Color {
  const t = Math.max(0, ms) / 1000;
  return FLICKER[Math.floor(t * 4 + t * t * 9) % FLICKER.length];
}

const smooth = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

/** What it looks like at `now`, into `out`. */
export function voidMood(now: number, out: VoidMood): VoidMood {
  const fed = now - act.fedAt;
  const done = now - act.doneAt;
  out.flash = 0;
  out.size = 1;
  if (!(fed >= 0)) {
    out.work = 0;
    out.tint.copy(OWN);
    return out;
  }
  if (done < 0) {
    // Working: breathing quicker as it goes, its rim running the rarities,
    // then easing onto what it's about to give.
    out.work = smooth(fed / VOID.workInMs);
    out.size = 1 + 0.035 * Math.sin((fed / 1000) * Math.PI * 2 * 3.2);
    out.tint.copy(flickerAt(fed));
    if (-done <= VOID.settleMs && !act.refused)
      out.tint
        .copy(flickerAt(act.doneAt - VOID.settleMs - act.fedAt))
        .lerp(act.color, smooth(1 + done / VOID.settleMs));
    return out;
  }
  if (act.refused) {
    // A shudder, drawing in, and back to itself.
    const k = Math.min(1, done / VOID.refuseMs);
    out.work = 1 - smooth(k);
    out.size = 1 - VOID.refuse * Math.sin(k * Math.PI) * (1 - k * 0.5);
    out.tint.copy(REFUSE_TINT).lerp(OWN, smooth(k));
    return out;
  }
  // Letting go: out and back, a flash, then its own colour again.
  out.work = 1 - smooth(done / VOID.kickMs);
  if (done < VOID.kickMs)
    out.size = 1 + VOID.kick * Math.sin((done / VOID.kickMs) * Math.PI);
  if (done < VOID.flashMs) out.flash = (1 - done / VOID.flashMs) ** 2;
  out.tint.copy(act.color).lerp(OWN, smooth(done / VOID.calmMs));
  return out;
}

// --- Its light -------------------------------------------------------------------

/**
 * The Void's own light at `p` (in radii from its middle): what it adds
 * (rgb) and how much of what's behind it it hides (a). `t` seconds, `spin`
 * how far the matter round it has turned (voidSpinRate, summed), `wake`
 * and `work` 0–1, `tint` its colour now, `flash` the white of letting go.
 * One function for the distortion pass and the disc, so they can't drift.
 */
export const VOID_LIGHT_GLSL = /* glsl */ `
  float voidHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float voidNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(voidHash(i), voidHash(i + vec2(1, 0)), f.x),
               mix(voidHash(i + vec2(0, 1)), voidHash(i + vec2(1, 1)), f.x), f.y);
  }
  // The dark itself, edged soft: how much of it there is r radii out.
  float voidCore(float r) { return 1.0 - smoothstep(0.93, 1.0, r); }
  vec4 voidLight(vec2 p, float t, float spin, float wake, float work, vec3 tint, float flash) {
    float r = length(p);
    // Matter spiralling in, wound tighter toward the dark. Round a circle,
    // so there's no seam where the angle wraps.
    float swirl = atan(p.y, p.x) + 3.4 / (r + 0.35) - spin;
    vec2 q = vec2(cos(swirl), sin(swirl));
    float bands = voidNoise(q * 1.8 + vec2(r * 3.0 - t * 0.7, 3.7));
    bands += 0.5 * voidNoise(q * 4.1 + vec2(r * 6.5 + t * 1.1, 11.3));
    float body = smoothstep(1.02, 1.3, r) * (1.0 - smoothstep(1.35, 2.4, r));
    // Streaks with dark between them, so what's behind shows through.
    float streaks = smoothstep(0.45, 1.15, bands);
    float disc = body * (0.06 + 0.94 * streaks * streaks);
    // Hotter toward the dark: embers out at the edge, its own colour
    // through the middle, near white where it's about to fall in.
    vec3 hot = mix(tint, vec3(1.0, 0.96, 0.88), 0.7);
    vec3 ember = tint * vec3(0.95, 0.5, 0.35);
    float heat = 1.0 - smoothstep(1.05, 1.75, r);
    float lit = 1.0 + 0.5 * wake + 1.0 * work;
    vec3 glowing = mix(mix(ember, tint, 1.0 - smoothstep(1.5, 2.3, r)), hot, heat * heat);
    vec3 light = glowing * disc * lit;
    // The thin bright line where light circles the dark.
    float ring = exp(-pow((r - 1.045) / 0.05, 2.0));
    light += hot * ring * (1.25 + 0.5 * wake + work);
    // A faint glow past the disc, so it sits in its own light (gone by
    // the edge of the square it's drawn on, VOID.extent).
    light += tint * 0.07 * (0.35 + 0.65 * wake) * exp(-pow(max(r - 1.0, 0.0) / 1.3, 2.0))
      * (1.0 - smoothstep(1.6, 2.55, r));
    float core = voidCore(r);
    light *= 1.0 - core;
    // What's behind is hidden by the dark, the bright line and the thick
    // of the disc; its thin outer reaches only glow over it.
    float cover = clamp(core + disc * 0.7 * (1.0 - smoothstep(1.3, 2.1, r)) + ring, 0.0, 1.0);
    // Letting go: white, out from the middle, the dark lit for a moment.
    float burst = flash * (1.0 - smoothstep(0.0, 2.5, r));
    light += vec3(1.0) * burst;
    return vec4(light, max(cover, burst));
  }
`;

/**
 * The lens, for the distortion pass: how far (in uv) to move where this
 * pixel's light is read from, toward the hole's middle and past it. `p` is
 * this pixel in the hole's plane, in world units from its middle; `scale`
 * turns those into uv; `e` the Einstein radius and `reach` where it fades
 * out, world units (voidLensSource, above, is the same thing).
 */
export const VOID_LENS_GLSL = /* glsl */ `
  vec2 voidBend(vec2 p, float r, float e, float reach, vec2 scale) {
    float window = 1.0 - smoothstep(reach * 0.45, reach, r);
    return -p / r * (e * e / r) * window * scale;
  }
`;

/** The uniforms the disc and the motes share with whoever sets them. */
export type VoidUniforms = {
  uTime: { value: number };
  uSpin: { value: number };
  uWake: { value: number };
  uWork: { value: number };
  uFlash: { value: number };
  uTint: { value: THREE.Color };
};

export function newVoidUniforms(): VoidUniforms {
  return {
    uTime: { value: 0 },
    uSpin: { value: 0 },
    uWake: { value: 0 },
    uWork: { value: 0 },
    uFlash: { value: 0 },
    uTint: { value: new THREE.Color(VOID_TINT) },
  };
}

/** The Void as a disc: a square VOID.extent radii across each way (a
 * plane 2 wide, scaled by the radius times that), always facing you. */
export function voidDiscMaterial(uniforms: VoidUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpin;
      uniform float uWake;
      uniform float uWork;
      uniform float uFlash;
      uniform vec3 uTint;
      varying vec2 vUv;
      ${VOID_LIGHT_GLSL}
      void main() {
        vec2 p = (vUv * 2.0 - 1.0) * ${VOID.extent.toFixed(2)};
        vec4 l = voidLight(p, uTime, uSpin, uWake, uWork, uTint, uFlash);
        if (l.a < 0.004 && max(l.r, max(l.g, l.b)) < 0.004) discard;
        gl_FragColor = l;
        #include <colorspace_fragment>
      }
    `,
    // Its light is added, the dark laid over: premultiplied.
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
}

/** How far out, in radii, Town's motes are first drawn in from. */
const MOTE_REACH = 6.2;

/** Motes drawn in from round it, spiralling into the dark: worked out on
 * the GPU from the time, in the disc's own plane (as the little holes'
 * are, from further out and more of them the wider awake it is). `reach`
 * is how far out, in radii, they're first drawn in from. */
export function voidMotesMaterial(
  uniforms: VoidUniforms,
  reach = MOTE_REACH,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWake;
      uniform float uWork;
      attribute float aSeed;
      varying float vAlpha;
      void main() {
        float strength = 0.25 + 0.5 * uWake + 0.6 * uWork;
        float t = fract(uTime * 0.2 + aSeed);
        float a = aSeed * 71.0 + t * (5.0 + 3.0 * fract(aSeed * 13.0));
        float r = mix(${reach.toFixed(2)}, 0.95, t * t);
        vec3 p = vec3(cos(a) * r, sin(a) * r, 0.0);
        // Fewer while it sleeps: the later seeds only come as it wakes.
        float here = step(fract(aSeed * 7.0), 0.3 + 0.7 * max(uWake, uWork));
        vAlpha = here * strength * smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.85, 1.0, t));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = max(1.0, 0.07 * 220.0 / -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float a = (1.0 - smoothstep(0.15, 0.5, length(c))) * vAlpha;
        gl_FragColor = vec4(mix(uTint, vec3(1.0), 0.5), a);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
}

const MOTES = 72;
export const voidMoteGeometry = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(MOTES * 3), 3),
  );
  const seeds = new Float32Array(MOTES);
  for (let i = 0; i < MOTES; i++) seeds[i] = i / MOTES + Math.random() * 0.01;
  g.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
  return g;
})();
export const voidDiscGeometry = new THREE.PlaneGeometry(2, 2);

// --- Where it is, for the pass that bends the light --------------------------------

/**
 * The Void in the scene, as the distortion pass needs it (Post reads this
 * each frame; TheVoid writes it). `on`: there's one, here. `drawn`: the
 * pass is there to draw it (and bend the scene round it), so TheVoid
 * leaves its own disc out.
 */
export const voidInScene = {
  on: false,
  drawn: false,
  center: new THREE.Vector3(),
  /** The Town's clock (seconds), how awake it is, how far it's spun. */
  time: 0,
  wake: 0,
  spin: 0,
  mood: newVoidMood(),
};
