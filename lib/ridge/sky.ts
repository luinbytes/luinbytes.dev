// The sky at the visitor's local time: a palette blended between the day's four looks, and the sun or moon on its arc.
// The colour scheme still picks light or dark, so the copy stays readable at every hour. No canvas or DOM here.

import { DAWN, DUSK, clamp01, hexToRgb, type Rgb, type RidgePalette, type RidgeScheme } from "./math.ts";

export interface RidgeSky {
  palette: RidgePalette;
  /** The sun or moon: `x` is its screen fraction at Home, `climb` its height from -1 (set) through 0 (resting) to 1 (highest). */
  disc: { x: number; climb: number; phase: number | null };
}

/** The look without a clock: Dusk or Dawn with the sun at rest. */
export const STILL_SKIES: Record<RidgeScheme, RidgeSky> = {
  dark: { palette: DUSK, disc: { x: 0.7, climb: 0, phase: null } },
  light: { palette: DAWN, disc: { x: 0.7, climb: 0, phase: null } },
};

/** Same gradient positions and page background as `base`, so any two looks blend stop by stop. */
function look(base: RidgePalette, sky: string[], layers: [string, string, string], haze: string, sun: string, stars: number): RidgePalette {
  return {
    sky: base.sky.map(([at, colour], i) => [at, sky[i] ? hexToRgb(sky[i]) : colour] as const),
    layers: [hexToRgb(layers[0]), hexToRgb(layers[1]), hexToRgb(layers[2])],
    haze: hexToRgb(haze),
    sun: hexToRgb(sun),
    bg: base.bg,
    stars,
  };
}

const NIGHT = {
  dark: look(DUSK, ["#0c0b30", "#15133f", "#2a2060", "#1d1548"], ["#2e2866", "#1e194e", "#100a30"], "#40397e", "#e8e4ff", 1),
  light: look(DAWN, ["#bbbce4", "#c1c2e8", "#d2d0ee", "#cdcaea"], ["#b4afda", "#8783b8", "#58548a"], "#dad8f4", "#fffbea", 0.7),
};
const SUNRISE = {
  dark: look(DUSK, ["#26235a", "#46306c", "#7e3a5c", "#50244c"], ["#4a3a7c", "#30245f", "#190e3b"], "#9a4c68", "#ffc49a", 0.4),
  light: DAWN,
};
const DAY = {
  dark: look(DUSK, ["#18306a", "#22447c", "#2c517e", "#244374"], ["#2f4680", "#223468", "#111741"], "#3f6594", "#ffe6a8", 0),
  light: look(DAWN, ["#a6cbf0", "#c0dcf5", "#e4eef6", "#d9e4f2"], ["#a8bcdc", "#7f95c0", "#546894"], "#dce6f4", "#fff4c4", 0),
};
const SUNSET = {
  dark: DUSK,
  light: look(DAWN, ["#d0b8e2", "#eac2d0", "#fbc6a0", "#f3c0b0"], ["#d6aac2", "#a8749c", "#704466"], "#f6b290", "#ffe2a4", 0),
};

/** Local hour to look; between two entries the palette blends. */
const DAY_PLAN = [
  [0, NIGHT], [4.5, NIGHT], [6.25, SUNRISE], [8.5, DAY], [16.5, DAY], [18.5, SUNSET], [20.5, NIGHT], [24, NIGHT],
] as const;

/** The sun is up between these hours and the moon the rest of the day, each crossing the same arc. */
const SUN_UP = 5.5;
const SUN_DOWN = 19.5;

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function blendPalettes(a: RidgePalette, b: RidgePalette, t: number): RidgePalette {
  if (a === b || t <= 0) return a;
  if (t >= 1) return b;
  return {
    sky: a.sky.map(([at, colour], i) => [at, mix(colour, b.sky[i][1], t)] as const),
    layers: [mix(a.layers[0], b.layers[0], t), mix(a.layers[1], b.layers[1], t), mix(a.layers[2], b.layers[2], t)],
    haze: mix(a.haze, b.haze, t),
    sun: mix(a.sun, b.sun, t),
    bg: a.bg,
    stars: a.stars + (b.stars - a.stars) * t,
  };
}

const SYNODIC_MONTH_MS = 29.530588853 * 86_400_000;
const KNOWN_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);

/** The moon's age as a fraction of its cycle: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. Within a day of the true phase. */
export function moonPhase(at: Date): number {
  const cycles = (at.getTime() - KNOWN_NEW_MOON) / SYNODIC_MONTH_MS;
  return cycles - Math.floor(cycles);
}

/** Whether the moon's face is lit at (`dx`, `dy`), in moon radii from its centre, as the northern hemisphere sees it. */
export function moonLit(dx: number, dy: number, phase: number): boolean {
  const terminator = Math.cos(2 * Math.PI * phase) * Math.sqrt(Math.max(0, 1 - dy * dy));
  return phase < 0.5 ? dx > terminator : dx < -terminator;
}

export function skyAtTime(at: Date, scheme: RidgeScheme): RidgeSky {
  const hour = at.getHours() + at.getMinutes() / 60;
  let i = 1;
  while (hour > DAY_PLAN[i][0]) i++;
  const [from, a] = DAY_PLAN[i - 1];
  const [to, b] = DAY_PLAN[i];
  const palette = blendPalettes(a[scheme], b[scheme], clamp01((hour - from) / (to - from)));

  const sunUp = hour >= SUN_UP && hour < SUN_DOWN;
  const across = sunUp
    ? (hour - SUN_UP) / (SUN_DOWN - SUN_UP)
    : ((hour - SUN_DOWN + 24) % 24) / (24 - SUN_DOWN + SUN_UP);
  const height = Math.sin(Math.PI * across);
  return {
    palette,
    disc: {
      // The arc keeps to the right of the copy.
      x: 0.64 + 0.2 * across,
      climb: height < 0.4 ? height / 0.4 - 1 : (height - 0.4) / 0.6,
      phase: sunUp ? null : moonPhase(at),
    },
  };
}

/** The sky for now, as the same object until the minute or the scheme changes. */
export function createSkyClock(): (scheme: RidgeScheme) => RidgeSky {
  let minute = NaN;
  let shown: RidgeScheme | null = null;
  let sky = STILL_SKIES.dark;
  return (scheme) => {
    const now = new Date();
    const m = Math.floor(now.getTime() / 60_000);
    if (m !== minute || scheme !== shown) {
      minute = m;
      shown = scheme;
      sky = skyAtTime(now, scheme);
    }
    return sky;
  };
}
