// Pure maths for the Ridge landscape, ported from the reference prototype.
// No canvas or DOM here, so every function is testable in Node.

export type Rgb = readonly [number, number, number];
export type RidgeScheme = "dark" | "light";

/** Screen pixels per low-res canvas pixel. */
export const PIXEL = 4;

/** Front-range geometry: the curve sits between BASELINE (no contributions) and BASELINE - RISE (the tallest week). */
export const RIDGE_BASELINE = 0.92;
export const RIDGE_RISE = 0.52;

const BAYER_8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

/** 8x8 ordered-dither thresholds in -0.5..0.5, indexed `(y & 7) * 8 + (x & 7)`. */
export const BAYER = Float64Array.from(BAYER_8, (v) => v / 64 - 0.5);

export const hexToRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;

export const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

export interface RidgePalette {
  /** Vertical gradient stops, top (0) to bottom (1). */
  sky: ReadonlyArray<readonly [number, Rgb]>;
  /** Mountain ranges, back to front. */
  layers: readonly [Rgb, Rgb, Rgb];
  /** Glow around the sun and the haze on each range's crest. */
  haze: Rgb;
  sun: Rgb;
  /** What the ranges fade into at the foot of the screen. */
  bg: Rgb;
  /** How strongly the stars show, 0..1. */
  stars: number;
}

/** Dusk (dark scheme): the prototype's colours. */
export const DUSK: RidgePalette = {
  sky: [
    [0, hexToRgb("#251a55")],
    [0.3, hexToRgb("#3E2461")],
    [0.5, hexToRgb("#7a3172")],
    [0.58, hexToRgb("#4a1d4e")],
    [1, hexToRgb("#090122")],
  ],
  layers: [hexToRgb("#43307a"), hexToRgb("#2b1f60"), hexToRgb("#170c3a")],
  haze: hexToRgb("#8a3a80"),
  sun: hexToRgb("#e59ad0"),
  bg: hexToRgb("#090122"),
  stars: 1,
};

/** Dawn (light scheme): the same scene in the morning. Lavender to peach sky, lilac ranges deepening to a dusty plum front, valley mist. */
export const DAWN: RidgePalette = {
  sky: [
    [0, hexToRgb("#c8bfe6")],
    [0.3, hexToRgb("#dcd0ee")],
    [0.5, hexToRgb("#f8d8c8")],
    [0.58, hexToRgb("#f0d2d8")],
    [1, hexToRgb("#eadcea")],
  ],
  layers: [hexToRgb("#c4aad2"), hexToRgb("#a07eb3"), hexToRgb("#6c4a7c")],
  haze: hexToRgb("#f1bcb8"),
  sun: hexToRgb("#fff0c8"),
  bg: hexToRgb("#eadcea"),
  stars: 0,
};

export const PALETTES: Record<RidgeScheme, RidgePalette> = { dark: DUSK, light: DAWN };

/** Sky gradient colour at vertical fraction `ty`, written into `out`. */
export function skyAt(ty: number, out: Float64Array | number[], offset = 0, stops = DUSK.sky) {
  let c: Rgb = stops[stops.length - 1][1];
  let a: Rgb = c;
  let t = 0;
  for (let i = 1; i < stops.length; i++) {
    if (ty <= stops[i][0]) {
      a = stops[i - 1][1];
      c = stops[i][1];
      t = clamp01((ty - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
      break;
    }
  }
  for (let k = 0; k < 3; k++) out[offset + k] = a[k] + (c[k] - a[k]) * t;
}

/** Sun centre height (viewport fraction). Portrait screens set it lower, mostly behind the far range, so it never sits under the copy. */
export const sunHeight = (aspect: number) => 0.44 + 0.4 * Math.max(0, 1 - aspect);

/**
 * The sun or moon's centre height on its arc: `climb` 0 rests at `sunHeight`, -1 is behind the ranges, 1 is its highest.
 * Contact's title and links reach across the sky, so the disc sinks back to rest on the way there.
 */
export function discHeight(aspect: number, climb: number, cam: number) {
  const lift = climb < 0 ? climb * 0.2 : climb * 0.29 * (1 - clamp01(cam - 2));
  return sunHeight(aspect) - lift;
}

/** The disc's screen fraction across: it trails the camera. Portrait screens swing it left at Activity, where the summit label takes the right. */
export const discX = (aspect: number, x: number, cam: number) => x - cam * 0.08 - (aspect < 1 ? 0.4 * clamp01(1 - Math.abs(cam - 1)) : 0);

/** The disc's size against its landscape size: smaller on phones, to fit between the copy and the summit label. */
export const discScale = (aspect: number) => Math.min(1, Math.max(0.66, aspect / 0.75));

/** Layered sines: the procedural ridge line. */
export function noise(x: number) {
  let y = 0;
  for (let k = 1; k < 7; k++) y += Math.sin(x * 0.0021 * k * 1.9 + k * k * 1.3) / k + Math.sin(x * 0.0093 * k + k * 5.1) / (k * 4);
  return y;
}

/** Gaussian-smoothed weekly curve. `level(u)` maps 0..1 along the year to 0..1 height (max sample is exactly 1). */
export function createRidgeShape(weeks: readonly number[]) {
  const n = weeks.length;
  const raw = (u: number) => {
    const f = u * (n - 1);
    let s = 0;
    let w = 0;
    for (let i = 0; i < n; i++) {
      const g = Math.exp(-(((f - i) / 1.5) ** 2));
      s += weeks[i] * g;
      w += g;
    }
    return w ? s / w : 0;
  };
  let max = 0;
  for (let i = 0; i < 300; i++) max = Math.max(max, raw(i / 299));
  let peak = 0;
  for (let i = 1; i < n; i++) if (weeks[i] > weeks[peak]) peak = i;
  return {
    level: (u: number) => (max ? raw(u) / max : 0),
    /** Index of the biggest week (first one on ties). */
    peak,
    count: n,
  };
}
export type RidgeShape = ReturnType<typeof createRidgeShape>;

/** Front-range top (viewport fraction) for a 0..1 level. */
export const ridgeTop = (level: number, rise = RIDGE_RISE) => RIDGE_BASELINE - rise * level;

/** Where along the year (0..1) the screen fraction `fx` falls; the Ridge stop (cam 1) spans fx 0.05..0.95. */
export const ridgeU = (fx: number, cam: number) => (fx + cam - 1 - 0.05) / 0.9;

/** Screen fraction of year position `u` (0..1, fractional between weeks); the inverse of `ridgeU`. */
export const yearX = (u: number, cam: number) => u * 0.9 + 0.05 - (cam - 1);

/** Screen fraction of week `week`'s column on the front range. */
export const weekX = (shape: RidgeShape, week: number, cam: number) => yearX(shape.count > 1 ? week / (shape.count - 1) : 0, cam);

/** How much the weekly curve replaces the procedural range at year position `u`: 1 across the year, easing to 0 just past either end. */
export const ridgeBlend = (u: number) => (u > -0.08 && u < 1.08 ? Math.min(1, Math.min(u + 0.08, 1.08 - u) / 0.12) : 0);

/** The drawn front-range top at screen fraction `fx`: the procedural top `rough` blended into the weekly curve. */
export function frontTop(shape: RidgeShape, fx: number, cam: number, rough: number, rise = RIDGE_RISE) {
  const u = ridgeU(fx, cam);
  const e = ridgeBlend(u);
  return e ? rough + (ridgeTop(shape.level(clamp01(u)), rise) - rough) * e : rough;
}

/**
 * The rise that keeps the summit at or below viewport fraction `minY` (never above the default, never flatter than MIN_RISE).
 * `u`, `rough` and `blend` are the year position, procedural top and blend weight in the summit's column, as `frontTop` draws them.
 */
export const MIN_RISE = 0.12;
export function riseForSummitBelow(shape: RidgeShape, minY: number, u = shape.count > 1 ? shape.peak / (shape.count - 1) : 0, rough = RIDGE_BASELINE, blend = 1) {
  const level = shape.level(clamp01(u));
  const top = (rise: number) => rough + (ridgeTop(level, rise) - rough) * blend;
  if (!level || !blend || top(RIDGE_RISE) >= minY) return RIDGE_RISE;
  return Math.max(MIN_RISE, (RIDGE_BASELINE - rough - (minY - rough) / blend) / level);
}

/** Dithered channel snapped to steps of 20 (both schemes). */
export const quantise = (v: number, th: number) => {
  const q = Math.round((v + th * 34) / 20) * 20;
  return q < 0 ? 0 : q > 255 ? 255 : q;
};

/**
 * One step of a critically damped spring (Game Programming Gems 4, 8.1) from `current` towards `target`.
 * `smoothTime` is roughly the time to arrive, in the same unit as `dt`. It never passes the target, so it cannot
 * overshoot or oscillate, and settles on it once within `settle`. Returns the new value and velocity.
 */
export function smoothDamp(current: number, target: number, velocity: number, smoothTime: number, dt: number, settle = 0): [number, number] {
  if (current === target || smoothTime <= 0) return [target, 0];
  if (dt <= 0) return [current, velocity];
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velocity + omega * change) * dt;
  const next = target + (change + temp) * decay;
  // Arriving past the target would overshoot: stop on it instead.
  if ((target - current) * (next - target) >= 0 || Math.abs(next - target) < settle) return [target, 0];
  return [next, (velocity - omega * temp) * decay];
}

/** Exponential ease of `current` towards `target` with time constant `tau` (same unit as `dt`): monotonic, never overshoots. */
export const easeTowards = (current: number, target: number, tau: number, dt: number) =>
  tau <= 0 ? target : current + (target - current) * (1 - Math.exp(-dt / tau));
