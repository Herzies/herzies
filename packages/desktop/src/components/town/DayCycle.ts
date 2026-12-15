import * as THREE from "three";

/** How the world looks at one moment of the day. */
export type DayLook = {
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  skyBottom: THREE.Color;
  /** The hemisphere light: sky colour, ground (bounce) colour, strength. */
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  sun: THREE.Color;
  sunIntensity: number;
  /** How herzies are tinted (their shader ignores the scene's lights):
   * the keyframes' colour, as bright as the scene's own light (see
   * sceneLight), so they never stand out lit against a dark world. */
  herzieLight: THREE.Color;
  /** 0 by day, 1 at night: fireflies, butterflies. */
  night: number;
  /** How brightly lit windows glow, 0–1. */
  windows: number;
  /** How thick the daytime haze is, 0–1 (see fog.ts): what makes the
   * far side of the island read as far off by day. */
  haze: number;
};

type Key = {
  hour: number;
  sky: [string, string, string];
  hemi: [string, string, number];
  sun: [string, number];
  herzie: string;
  night: number;
  windows: number;
  haze: number;
};

/** The day, keyframed by the hour (and wrapping round midnight), on the
 * day's own clock (solarHours: the sun up from SUNRISE to SUNSET). The
 * night is moonlit, but dark: a faint cool moon, enough that the world
 * still reads after dark, dim enough that the lamps and lit windows carry
 * it. By day the sky's fill stays well under the sun, cool against its
 * warmth, so the shaded sides of things read as shaded: the shapes, not
 * just the colours. */
const KEYS: Key[] = [
  {
    hour: 0,
    sky: ["#040817", "#111b3a", "#050a19"],
    hemi: ["#7486c4", "#262c4c", 0.42],
    sun: ["#b8c6f0", 0.55],
    herzie: "#6a78a8",
    night: 1,
    windows: 1,
    haze: 0,
  },
  {
    hour: 5,
    sky: ["#070d1f", "#1a2749", "#090f1e"],
    hemi: ["#7a8ac0", "#2a304e", 0.46],
    sun: ["#bccaf2", 0.6],
    herzie: "#707ca8",
    night: 1,
    windows: 0.8,
    haze: 0,
  },
  {
    hour: 6.5,
    sky: ["#2b3f78", "#f2a97a", "#5a4a6a"],
    hemi: ["#ffd9c2", "#6a5a6a", 1.4],
    sun: ["#ffc28a", 1.2],
    herzie: "#f0d8cc",
    night: 0.4,
    windows: 0.4,
    haze: 0.6,
  },
  {
    hour: 8.5,
    sky: ["#3f7fd6", "#a9d4f5", "#6d93c4"],
    hemi: ["#d6e6ff", "#5f6e4c", 1.25],
    sun: ["#fff0d6", 2.45],
    herzie: "#ffffff",
    night: 0,
    windows: 0,
    haze: 1,
  },
  {
    hour: 16.5,
    sky: ["#3a76cc", "#b4d6f0", "#6a8ec0"],
    hemi: ["#d6e6ff", "#5f6e4c", 1.2],
    sun: ["#ffe9cc", 2.35],
    herzie: "#ffffff",
    night: 0,
    windows: 0,
    haze: 1,
  },
  {
    hour: 18.5,
    sky: ["#1d2550", "#e0806a", "#3a2f55"],
    hemi: ["#f0b8a8", "#5a5070", 1.15],
    sun: ["#ff9a6a", 1.0],
    herzie: "#f4d6cc",
    night: 0.45,
    windows: 0.7,
    haze: 0.6,
  },
  {
    hour: 20,
    sky: ["#0a1128", "#263c5e", "#101830"],
    hemi: ["#a9c2ee", "#4c5674", 0.95],
    sun: ["#e8eeff", 0.8],
    herzie: "#e6ecff",
    night: 0.75,
    windows: 1,
    haze: 0.2,
  },
  {
    hour: 22,
    sky: ["#040817", "#111b3a", "#050a19"],
    hemi: ["#7486c4", "#262c4c", 0.42],
    sun: ["#b8c6f0", 0.55],
    herzie: "#6a78a8",
    night: 1,
    windows: 1,
    haze: 0,
  },
];

const color = (a: string, b: string, t: number) =>
  new THREE.Color(a).lerp(new THREE.Color(b), t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const luminance = (c: THREE.Color) =>
  0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** A colour at full strength: just its hue. */
function tint(c: THREE.Color): THREE.Color {
  const top = Math.max(c.r, c.g, c.b, 1e-6);
  return c.multiplyScalar(1 / top);
}

/** How much light the scene's lights give at an hour: the sky's (the
 * hemisphere) and the sun's or moon's, as far as it's up. */
function sceneLight(
  hours: number,
  hemi: number,
  hemiSky: THREE.Color,
  sun: number,
  sunColor: THREE.Color,
): number {
  return (
    hemi * luminance(hemiSky) +
    sun * skyLights(hours).strength * luminance(sunColor)
  );
}

/** The scene's light at noon: herzies at full brightness. (Worked out
 * on first use: skyLights' constants come later in the file.) */
let noonLight = 0;
function atNoon(): number {
  if (!noonLight) {
    const noon = KEYS.find((k) => k.hour === 8.5) as Key;
    noonLight = sceneLight(
      12,
      noon.hemi[2],
      new THREE.Color(noon.hemi[0]),
      noon.sun[1],
      new THREE.Color(noon.sun[0]),
    );
  }
  return noonLight;
}

/** The world's look at `hours` past midnight (any number; wraps). */
export function dayLook(hours: number): DayLook {
  const h = ((hours % 24) + 24) % 24;
  let i = KEYS.length - 1;
  while (i > 0 && KEYS[i].hour > h) i--;
  const a = KEYS[i];
  const b = KEYS[(i + 1) % KEYS.length];
  const span = (b.hour - a.hour + 24) % 24 || 24;
  // Eased, so the sky doesn't change at a steady crawl.
  const raw = ((h - a.hour + 24) % 24) / span;
  const t = raw * raw * (3 - 2 * raw);
  return {
    skyTop: color(a.sky[0], b.sky[0], t),
    skyHorizon: color(a.sky[1], b.sky[1], t),
    skyBottom: color(a.sky[2], b.sky[2], t),
    hemiSky: color(a.hemi[0], b.hemi[0], t),
    hemiGround: color(a.hemi[1], b.hemi[1], t),
    hemiIntensity: mix(a.hemi[2], b.hemi[2], t),
    sun: color(a.sun[0], b.sun[0], t),
    sunIntensity: mix(a.sun[1], b.sun[1], t),
    herzieLight: tint(color(a.herzie, b.herzie, t)).multiplyScalar(
      Math.min(
        1,
        sceneLight(
          h,
          mix(a.hemi[2], b.hemi[2], t),
          color(a.hemi[0], b.hemi[0], t),
          mix(a.sun[1], b.sun[1], t),
          color(a.sun[0], b.sun[0], t),
        ) / atNoon(),
      ),
    ),
    night: mix(a.night, b.night, t),
    windows: mix(a.windows, b.windows, t),
    haze: mix(a.haze, b.haze, t),
  };
}

/** Which time of day to show: a fixed hour, one read every frame (the
 * map editor's fast-forward), or null for the local clock. */
export type Hour = number | (() => number) | null;

/** Hours past midnight, here, now. */
export function localHours(now = new Date()): number {
  return now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
}

/** When the sun crosses the horizon on the day's own clock (the dawn and
 * dusk keys above): at the equinoxes, the clock's hours too. */
export const SUNRISE = 6.5;
export const SUNSET = 18.5;
/** How much longer the day is at midsummer, and shorter at midwinter, than
 * at the equinoxes, either side of noon (hours): the sun sets about 16:45
 * at midwinter, and about 20:15 at midsummer. */
const DAY_SWING = 1.75;
/** Midsummer, in days past the start of the year (21 June). */
const MIDSUMMER = 171.5;

/** When the sun rises and sets on a day of the year, in hours past
 * midnight. */
export function sunTimes(dayOfYear: number): { rise: number; set: number } {
  const noon = (SUNRISE + SUNSET) / 2;
  const half =
    (SUNSET - SUNRISE) / 2 +
    DAY_SWING * Math.cos((2 * Math.PI * (dayOfYear - MIDSUMMER)) / 365);
  return { rise: noon - half, set: noon + half };
}

/**
 * The clock's `hours` on the day's own clock, which the day's look and the
 * sky's lights are keyed by: the day (sunrise to sunset on `dayOfYear`)
 * stretched or squeezed onto SUNRISE to SUNSET, and the night onto the
 * rest. A winter's day is short and its evening comes early and lasts.
 */
export function solarHours(hours: number, dayOfYear: number): number {
  const h = ((hours % 24) + 24) % 24;
  const { rise, set } = sunTimes(dayOfYear);
  const day = SUNSET - SUNRISE;
  if (h >= rise && h <= set) return SUNRISE + ((h - rise) / (set - rise)) * day;
  const sinceSunset = (h - set + 24) % 24;
  return SUNSET + (sinceSunset / (24 - (set - rise))) * (24 - day);
}
/** How high the sun gets at noon. */
const NOON_ELEVATION = (55 * Math.PI) / 180;
/** How high the moon gets at midnight: low, so it's in view under the
 * Town's camera, which never looks far above the horizon. (Its light still
 * comes from the sun's opposite, higher up, so shadows stay short.) */
const MOON_ELEVATION = (13 * Math.PI) / 180;
/** The light never comes in lower than this: grazing light stretches
 * shadows across the whole island. */
const MIN_LIGHT_ELEVATION = (12 * Math.PI) / 180;
/** The herzies' own light stays between these, so they neither wash out
 * at noon nor go dark at dusk (their bands were tuned for a mid sun). */
const HERZIE_ELEVATION = [(25 * Math.PI) / 180, (60 * Math.PI) / 180];

/** Where the sun and moon are, and where the light comes from. */
export type SkyLights = {
  /** Towards the sun (unit; below the horizon at night). */
  sun: THREE.Vector3;
  /** Towards the moon: opposite the sun's bearing, on a lower arc. */
  moon: THREE.Vector3;
  /** Towards whichever is up, never lower than MIN_LIGHT_ELEVATION. */
  light: THREE.Vector3;
  /** How much of the directional light, and its shadows, to use (0–1):
   * none with the sun or moon on the horizon, where the light switches
   * from one to the other. */
  strength: number;
  /** The herzies' light: `light`, held to a mid height. */
  herzie: THREE.Vector3;
};

/** Turns `dir` (unit) to the given elevation, keeping its bearing. */
function atElevation(dir: THREE.Vector3, elevation: number): THREE.Vector3 {
  const flat = Math.hypot(dir.x, dir.z) || 1;
  const c = Math.cos(elevation);
  return new THREE.Vector3(
    (dir.x / flat) * c,
    Math.sin(elevation),
    (dir.z / flat) * c,
  );
}

/**
 * The sky's lights at `hours` past midnight: the sun rises in the east
 * (+x) at SUNRISE, climbs to NOON_ELEVATION over the south (+z) and sets
 * in the west at SUNSET — one circle a day, so the moon (opposite) does
 * the same by night.
 */
export function skyLights(hours: number): SkyLights {
  const h = ((hours % 24) + 24) % 24;
  const a = (Math.PI * (h - SUNRISE)) / (SUNSET - SUNRISE);
  const sun = new THREE.Vector3(
    Math.cos(a),
    Math.sin(a) * Math.sin(NOON_ELEVATION),
    Math.sin(a) * Math.cos(NOON_ELEVATION),
  );
  const opposite = sun.clone().negate();
  const moon = atElevation(
    opposite,
    Math.asin(THREE.MathUtils.clamp(opposite.y, -1, 1)) *
      (MOON_ELEVATION / NOON_ELEVATION),
  );
  const up = sun.y >= 0 ? sun : opposite;
  const elevation = Math.asin(THREE.MathUtils.clamp(up.y, -1, 1));
  const light = atElevation(up, Math.max(elevation, MIN_LIGHT_ELEVATION));
  const herzie = atElevation(
    up,
    THREE.MathUtils.clamp(elevation, HERZIE_ELEVATION[0], HERZIE_ELEVATION[1]),
  );
  const strength = THREE.MathUtils.smoothstep(up.y, 0.02, 0.2);
  return { sun, moon, light, strength, herzie };
}
