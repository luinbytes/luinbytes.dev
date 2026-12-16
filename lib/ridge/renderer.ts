import {
  BAYER,
  PALETTES,
  PIXEL,
  RIDGE_RISE,
  clamp01,
  createRidgeShape,
  frontTop,
  noise,
  riseForSummitBelow,
  ridgeBlend,
  ridgeTop,
  ridgeU,
  skyAt,
  sunHeight,
  yearX,
  type RidgePalette,
  type RidgeScheme,
} from "./math.ts";

export interface RidgeFrame {
  /** Stop index 0..3, fractional while the camera pans. */
  cam: number;
  /** Idle drift clock, in the prototype's units (it adds 1.2 per ~50 ms frame). */
  t: number;
  scheme: RidgeScheme;
  /** The hover marker: year position `u` (fractional between weeks) and how much of it shows, 0..1 (a dithered dissolve). */
  marker?: { u: number; alpha: number } | null;
}

export interface RidgeRenderer {
  resize(cssWidth: number, cssHeight: number): void;
  draw(frame: RidgeFrame): void;
  ridgeU(fx: number, cam: number): number;
  /** The biggest week's peak, as last drawn, at its exact (unsnapped) x so DOM placed from it glides with the camera. */
  summit(cam: number): { x: number; y: number; week: number };
  /** Any week's peak, as last drawn. */
  crest(week: number, cam: number): { x: number; y: number };
  /** The crest at year position `u`: snapped to its drawn column, or `exact` at `u` itself (smooth for DOM that follows it). */
  crestAt(u: number, cam: number, exact?: boolean): { x: number; y: number };
  /** Lowers the front range so the summit sits at or below viewport fraction `minY` (0 restores the full height). */
  fitSummitBelow(minY: number): void;
  /** The top (viewport fraction) of the first front-range pixel row in the column at screen fraction `fx`, as last drawn; null off the canvas. */
  frontRow(fx: number): number | null;
}

// Per range, back to front: parallax factor, base height, noise amplitude, haze strength.
const PARALLAX = [0.25, 0.55, 1];
const BASE = [0.52, 0.6, 0.7];
const AMP = [0.035, 0.045, 0.055];
const HAZE = [0.5, 0.5, 0.32];
const SUN_R = 0.09;
const SUN_REACH = SUN_R * 2.4;
/** BAYER scaled to the dither's channel spread. */
const DITHER = BAYER.map((th) => th * 34);

/** Opaque little-endian RGBA word for one dithered pixel; `quantise` with the 34-wide spread folded into `d`. */
export function pack(r: number, g: number, b: number, d: number) {
  return 0xff000000 | (step(b + d) << 16) | (step(g + d) << 8) | step(r + d);
}
const step = (v: number) => {
  const q = Math.round(v / 20) * 20;
  return q < 0 ? 0 : q > 255 ? 255 : q;
};

/** Draws the dithered landscape (Dusk or Dawn) into `canvas` at 1/PIXEL resolution; CSS should scale it with `image-rendering: pixelated`. */
export function createRidgeRenderer(canvas: HTMLCanvasElement, { weeks }: { weeks: readonly number[] }): RidgeRenderer {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Ridge renderer needs a 2D canvas context");
  const shape = createRidgeShape(weeks);
  let rise = RIDGE_RISE;
  let lastT = 0;

  let W = 0;
  let H = 0;
  let aspect = 1;
  let img: ImageData | null = null;
  let px = new Uint32Array(0); // img.data as one little-endian RGBA word per pixel
  let tops = new Float64Array(0); // 3 rows of W range tops
  // The weekly curve's top and blend weight per column (as `frontTop` computes them), kept while the camera and rise hold.
  let curve = new Float64Array(0);
  let blend = new Float64Array(0);
  let curveCam = NaN;
  let curveRise = NaN;
  const sky = { dark: new Float64Array(0), light: new Float64Array(0) }; // H rows of rgb per scheme
  // The bare gradient packed per row and dither column (x & 7), 8 per row: every sky pixel away from the sun and stars.
  const flatSky = { dark: new Uint32Array(0), light: new Uint32Array(0) };
  // The sky only moves with the camera, and away from the sun's box only through the stars' step (floor(cam * W / 4)):
  // a cache keyed on that step serves a settled camera whole, and the slow tail of a pan everywhere but near the sun.
  let skyCache = new Uint32Array(0);
  let cacheKey = "";
  let cacheCam = NaN;
  let prevKey = "";
  let prevCam = NaN;
  let streak = 0; // draws in a row with the same key, after the first

  function resize(cssWidth: number, cssHeight: number) {
    const w = Math.max(1, Math.ceil(cssWidth / PIXEL));
    const h = Math.max(1, Math.ceil(cssHeight / PIXEL));
    aspect = cssWidth > 0 && cssHeight > 0 ? cssWidth / cssHeight : 1;
    cacheKey = prevKey = ""; // the sun's shape follows the aspect
    curveCam = NaN;
    if (w === W && h === H && img) return;
    W = w;
    H = h;
    canvas.width = W;
    canvas.height = H;
    img = ctx!.createImageData(W, H);
    px = new Uint32Array(img.data.buffer, img.data.byteOffset, W * H);
    tops = new Float64Array(3 * W);
    curve = new Float64Array(W);
    blend = new Float64Array(W);
    skyCache = new Uint32Array(W * H);
    for (const scheme of ["dark", "light"] as const) {
      const rows = (sky[scheme] = new Float64Array(3 * H));
      const flat = (flatSky[scheme] = new Uint32Array(8 * H));
      for (let y = 0; y < H; y++) {
        skyAt(y / H, rows, y * 3, PALETTES[scheme].sky);
        for (let i = 0; i < 8; i++) flat[y * 8 + i] = pack(rows[y * 3], rows[y * 3 + 1], rows[y * 3 + 2], DITHER[((y & 7) << 3) + i]);
      }
    }
  }

  const vwide = () => (1000 * aspect) / 1.6;
  const rough = (j: number, fx: number, cam: number, t: number) =>
    BASE[j] - noise((fx + cam * PARALLAX[j]) * vwide() + j * 3000 + t * PARALLAX[j] * 6) * AMP[j];

  function crestAt(u: number, cam: number, exact = false) {
    const fx = yearX(u, cam);
    // Snap to the column draw() computes, so the point sits exactly on the drawn crest.
    const x = W && !exact ? Math.floor(fx * W) / W : fx;
    return { x, y: frontTop(shape, x, cam, rough(2, x, cam, lastT), rise) };
  }
  const crest = (week: number, cam: number) => crestAt(shape.count > 1 ? week / (shape.count - 1) : 0, cam);
  const peakU = shape.count > 1 ? shape.peak / (shape.count - 1) : 0;

  /** One sky pixel (gradient, sun glow, stars), dithered and packed. `flat` is the scheme's `flatSky`. */
  function skyPixel(x: number, y: number, cam: number, palette: RidgePalette, skyRows: Float64Array, flat: Uint32Array) {
    const { haze, sun } = palette;
    const ty = y / H;
    const sunX = 0.7 - cam * 0.08;
    const dy = ty - sunHeight(aspect);
    const dx = (x / W - sunX) * aspect;
    // Outside this box the glow cannot reach; with no star possible either, the pixel is the bare gradient.
    const glow = dx < SUN_REACH && dx > -SUN_REACH && dy < SUN_REACH && dy > -SUN_REACH;
    if (!glow && !(palette.stars && ty < 0.35)) return flat[y * 8 + (x & 7)];
    let r = skyRows[y * 3];
    let g = skyRows[y * 3 + 1];
    let b = skyRows[y * 3 + 2];
    if (glow) {
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < SUN_R) {
        const m = clamp01((dist / SUN_R) * 0.6);
        r = sun[0] + (haze[0] - sun[0]) * m;
        g = sun[1] + (haze[1] - sun[1]) * m;
        b = sun[2] + (haze[2] - sun[2]) * m;
      } else if (dist < SUN_REACH) {
        const m = clamp01((1 - (dist - SUN_R) / (SUN_R * 1.4)) * 0.35);
        r += (haze[0] - r) * m;
        g += (haze[1] - g) * m;
        b += (haze[2] - b) * m;
      }
    }
    if (palette.stars && ty < 0.35) {
      const h = Math.sin(x * 12.9898 + y * 78.233 + Math.floor(cam * W * 0.25) * 12.9898) * 43758.5;
      if (h - Math.floor(h) > 0.996) {
        r += (255 - r) * 0.7;
        g += (255 - g) * 0.7;
        b += (255 - b) * 0.7;
      }
    }
    return pack(r, g, b, DITHER[((y & 7) << 3) + (x & 7)]);
  }

  // The hover marker: a 5 x 5 pixel diamond centred on the first front-range row of its column,
  // a `sun` core ringed in the front range's own colour. Exact palette colours, never dithered, so it reads as one object.
  // Drawn into the frame after the ranges, never into the sky cache.
  function drawMarker(u: number, alpha: number, cam: number, scheme: RidgeScheme) {
    const cx = Math.floor(yearX(u, cam) * W);
    if (alpha <= 0 || cx < 0 || cx >= W) return;
    const cy = Math.floor(tops[2 * W + cx] * H) + 1;
    const { sun, layers } = PALETTES[scheme];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ring = Math.abs(dx) + Math.abs(dy);
        const x = cx + dx;
        const y = cy + dy;
        // Fading dissolves the marker pixel by pixel through the same Bayer matrix as the sky.
        if (ring > 2 || x < 0 || x >= W || y < 0 || y >= H || alpha <= BAYER[(y & 7) * 8 + (x & 7)] + 0.5) continue;
        const c = ring === 2 ? layers[2] : sun;
        px[y * W + x] = 0xff000000 | (c[2] << 16) | (c[1] << 8) | c[0];
      }
    }
  }

  function draw({ cam, t, scheme, marker }: RidgeFrame) {
    if (!img) return;
    lastT = t;
    const palette = PALETTES[scheme];
    const { layers, haze, bg } = palette;
    const skyRows = sky[scheme];
    const flat = flatSky[scheme];
    // Locals: the closure's buffers and sizes change only on resize.
    const w = W;
    const h = H;
    const out = px;
    const top = tops;
    const cache = skyCache;

    if (cam !== curveCam || rise !== curveRise) {
      for (let x = 0; x < w; x++) {
        const u = ridgeU(x / w, cam);
        const e = (blend[x] = ridgeBlend(u));
        curve[x] = e ? ridgeTop(shape.level(clamp01(u)), rise) : 0;
      }
      curveCam = cam;
      curveRise = rise;
    }
    let highest = Infinity; // the highest crest: rows at or above it are all sky
    for (let x = 0; x < w; x++) {
      const fx = x / w;
      top[x] = rough(0, fx, cam, t);
      top[w + x] = rough(1, fx, cam, t);
      // The front range blends into the weekly curve across the Ridge stop: `frontTop`, with the curve cached.
      const r = rough(2, fx, cam, t);
      const e = blend[x];
      top[2 * w + x] = e ? r + (curve[x] - r) * e : r;
      highest = Math.min(highest, top[x], top[w + x], top[2 * w + x]);
    }

    // Three draws in a row with the same sky key (a slow pan), or two at the same camera (settled): cache the whole sky
    // and reuse it from then on. A camera that settles off the cached one caches again there, so drift copies the sky whole.
    const key = `${scheme} ${Math.floor(cam * w * 0.25)}`;
    streak = key === prevKey ? streak + 1 : 0;
    if ((streak > 1 && key !== cacheKey) || (streak && cam === prevCam && cam !== cacheCam)) {
      for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) cache[p] = skyPixel(x, y, cam, palette, skyRows, flat);
      cacheKey = key;
      cacheCam = cam;
    }
    prevKey = key;
    prevCam = cam;
    const cached = key === cacheKey;
    // Once the camera has moved off the cached one, pixels near the sun (where it was or is now) are drawn fresh.
    // The box holds the glow's reach at both cameras, a pixel wider on every side so rounding can never leave a glow pixel out.
    let boxTop = h;
    let boxBottom = -1;
    let boxLeft = w;
    let boxRight = -1;
    if (cached && cam !== cacheCam) {
      const sh = sunHeight(aspect);
      const reachX = SUN_REACH / aspect;
      boxTop = Math.floor((sh - SUN_REACH) * h) - 1;
      boxBottom = Math.ceil((sh + SUN_REACH) * h) + 1;
      boxLeft = Math.floor((0.7 - Math.max(cam, cacheCam) * 0.08 - reachX) * w) - 1;
      boxRight = Math.ceil((0.7 - Math.min(cam, cacheCam) * 0.08 + reachX) * w) + 1;
    }

    for (let y = 0, p = 0; y < h; y++) {
      const ty = y / h;
      const bgMix = clamp01((ty - 0.74) * 2);
      const row = (y & 7) << 3;
      const boxRow = y >= boxTop && y <= boxBottom;
      if (ty <= highest && cached && !boxRow) {
        out.set(cache.subarray(p, p + w), p);
        p += w;
        continue;
      }
      for (let x = 0; x < w; x++, p++) {
        // The nearest range the pixel is below wins; each range fully overwrites what is behind it.
        let j = 2;
        while (j >= 0 && ty <= top[j * w + x]) j--;
        if (j < 0) {
          out[p] = cached && !(boxRow && x >= boxLeft && x <= boxRight) ? cache[p] : skyPixel(x, y, cam, palette, skyRows, flat);
          continue;
        }
        const k = (ty - top[j * w + x]) * 4;
        const a = clamp01(HAZE[j] * (1 - k));
        const l = layers[j];
        const lr = l[0] + (haze[0] - l[0]) * a;
        const lg = l[1] + (haze[1] - l[1]) * a;
        const lb = l[2] + (haze[2] - l[2]) * a;
        out[p] = pack(lr + (bg[0] - lr) * bgMix, lg + (bg[1] - lg) * bgMix, lb + (bg[2] - lb) * bgMix, DITHER[row + (x & 7)]);
      }
    }
    if (marker) drawMarker(marker.u, marker.alpha, cam, scheme);
    ctx!.putImageData(img, 0, 0);
  }

  return {
    resize,
    draw,
    ridgeU,
    summit: (cam: number) => ({ ...crestAt(peakU, cam, true), week: shape.peak }),
    crest,
    crestAt,
    fitSummitBelow: (minY: number) => {
      const x = yearX(peakU, 1);
      rise = riseForSummitBelow(shape, minY, peakU, rough(2, x, 1, lastT), ridgeBlend(peakU));
    },
    frontRow: (fx: number) => {
      const c = Math.floor(fx * W);
      // draw() paints the front range where y / H > top: from the row after the top's.
      return img && c >= 0 && c < W ? (Math.floor(tops[2 * W + c] * H) + 1) / H : null;
    },
  };
}
