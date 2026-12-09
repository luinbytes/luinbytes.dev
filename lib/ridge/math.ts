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
  stars: boolean;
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
  stars: true,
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
  stars: false,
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

/** Viewport position of the biggest week's peak. */
export function summitOf(shape: RidgeShape, cam: number, rise = RIDGE_RISE) {
  const u = shape.count > 1 ? shape.peak / (shape.count - 1) : 0;
  return { x: u * 0.9 + 0.05 - (cam - 1), y: ridgeTop(shape.level(u), rise), week: shape.peak };
}

/** The rise that keeps the summit at or below viewport fraction `minY` (never above the default, never flatter than MIN_RISE). */
export const MIN_RISE = 0.12;
export function riseForSummitBelow(shape: RidgeShape, minY: number) {
  const level = shape.level(shape.count > 1 ? shape.peak / (shape.count - 1) : 0);
  if (!level || RIDGE_BASELINE - RIDGE_RISE * level >= minY) return RIDGE_RISE;
  return Math.max(MIN_RISE, (RIDGE_BASELINE - minY) / level);
}

/** Dithered channel snapped to steps of 20 (both schemes). */
export const quantise = (v: number, th: number) => {
  const q = Math.round((v + th * 34) / 20) * 20;
  return q < 0 ? 0 : q > 255 ? 255 : q;
};
