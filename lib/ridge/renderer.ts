import {
  BAYER,
  PIXEL,
  RIDGE_RISE,
  WHITE,
  clamp01,
  hexToRgb,
  createRidgeShape,
  discHeight,
  discScale,
  discX,
  frontTop,
  mix,
  noise,
  riseForSummitBelow,
  ridgeBlend,
  ridgeTop,
  ridgeU,
  skyAt,
  yearX,
  type Rgb,
  type RidgeScheme,
} from "./math.ts";
import { FIRE, FIRE_H, FIRE_W, TENT, TENT_H, TENT_W, campBlend, campGround, campU, pitchCamp, type CampTent, type Pitch } from "./camp.ts";
import { STILL_SKIES, moonLit, type RidgeSky } from "./sky.ts";
import type { Snow } from "./snow.ts";

export interface RidgeFrame {
  /** Stop index 0..3, fractional while the camera pans. */
  cam: number;
  /** Idle drift clock, in the prototype's units (it adds 1.2 per ~50 ms frame). */
  t: number;
  scheme: RidgeScheme;
  /** The sky to draw (a new object for each change); without one, the scheme's still Dusk or Dawn. */
  sky?: RidgeSky;
  /** A stretch of the year to light up on the front range, as year positions. */
  span?: { from: number; to: number; alpha: number } | null;
  /** The tent to outline, as an index into the camp. */
  tent?: number;
  /** The hover marker: year position `u` (fractional between weeks) and how much of it shows, 0..1 (a dithered dissolve). */
  marker?: { u: number; alpha: number } | null;
  /** The snowy scene: this snow falls in front, and as it settles the ranges and tents wear it and the camp's lights go up. */
  snow?: Snow | null;
}

export interface RidgeRenderer {
  resize(cssWidth: number, cssHeight: number): void;
  draw(frame: RidgeFrame): void;
  /** The biggest week's peak, as last drawn, at its exact (unsnapped) x so DOM placed from it glides with the camera. */
  summit(cam: number): { x: number; y: number; week: number };
  /** The crest at year position `u`: snapped to its drawn column, or `exact` at `u` itself (smooth for DOM that follows it). */
  crestAt(u: number, cam: number, exact?: boolean): { x: number; y: number };
  /** Lowers the front range so the summit sits at or below viewport fraction `minY` (0 restores the full height). */
  fitSummitBelow(minY: number): void;
  /** The top (viewport fraction) of the first front-range pixel row in the column at screen fraction `fx`, as last drawn; null off the canvas. */
  frontRow(fx: number): number | null;
  /** Pitches the camp on Projects with its ground no higher than viewport fraction `top`; null strikes it. */
  setCamp(tents: readonly CampTent[], top: number | null): void;
  /** Whether the sun or moon shows at the point (viewport fractions), as last drawn: on its face and not behind a range. */
  onDisc(fx: number, fy: number, cam: number): boolean;
  /** Each pitched tent and its fire as a viewport-fraction box, in the order given to `setCamp`. Narrow screens pitch fewer. */
  tents(cam: number): { x: number; y: number; w: number; h: number }[];
}

// Per range, back to front: parallax factor, base height, noise amplitude, haze strength.
const PARALLAX = [0.25, 0.55, 1];
const BASE = [0.52, 0.6, 0.7];
const AMP = [0.035, 0.045, 0.055];
const HAZE = [0.5, 0.5, 0.32];
const SUN_R = 0.09;
const MOON_R = 0.065;
/** The glow ends at this many disc radii. */
const REACH = 2.4;
/** The moon's darker patches, in moon radii: centre and size. */
const MARIA = [[-0.35, -0.3, 0.26], [0.25, 0.1, 0.32], [-0.2, 0.5, 0.18]];
const FLAME = { r: hexToRgb("#f0703c"), y: hexToRgb("#ffd98a"), w: hexToRgb("#3a2230") };
/** How white each range's snow is, back to front: faint on the far two, where small copy crosses them. */
const SNOW_CAP = [0.2, 0.28, 0.62];
/** The camp's string lights. */
const BULBS = ["#ff5a5f", "#ffd166", "#4fd18b", "#5ab8ff", "#ff8ad8"].map(hexToRgb);
/** Canvas pixels a campfire's light carries. */
const FIRELIGHT = 13;
/** BAYER scaled to the dither's channel spread. */
const DITHER = BAYER.map((th) => th * 34);

/** Opaque little-endian RGBA word for one dithered pixel: each channel plus its DITHER value `d`, snapped to steps of 20. */
function pack(r: number, g: number, b: number, d: number) {
  return 0xff000000 | (step(b + d) << 16) | (step(g + d) << 8) | step(r + d);
}
const opaque = (c: Rgb) => (0xff000000 | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0;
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
  let sky = STILL_SKIES.dark;
  let skyRows = new Float64Array(0); // H rows of rgb
  // The bare gradient packed per row and dither column (x & 7), 8 per row: every sky pixel away from the sun and stars.
  let flat = new Uint32Array(0);
  let camp: readonly CampTent[] = [];
  let campTop: number | null = null;
  let pitches: Pitch[] = [];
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
    skyRows = new Float64Array(3 * H);
    flat = new Uint32Array(8 * H);
    pitches = pitchCamp(camp.length, W);
    setSky(sky);
  }

  function setSky(next: RidgeSky) {
    sky = next;
    cacheKey = prevKey = "";
    for (let y = 0; y < H; y++) {
      skyAt(y / H, skyRows, y * 3, sky.palette.sky);
      for (let i = 0; i < 8; i++) flat[y * 8 + i] = pack(skyRows[y * 3], skyRows[y * 3 + 1], skyRows[y * 3 + 2], DITHER[((y & 7) << 3) + i]);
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
  const peakU = shape.count > 1 ? shape.peak / (shape.count - 1) : 0;

  const discRadius = () => (sky.disc.phase === null ? SUN_R : MOON_R) * discScale(aspect);

  /** One sky pixel (gradient, sun or moon and its glow, stars), dithered and packed. */
  function skyPixel(x: number, y: number, cam: number) {
    const { palette, disc } = sky;
    const { haze, sun } = palette;
    const ty = y / H;
    const radius = discRadius();
    const reach = radius * REACH;
    const dy = ty - discHeight(aspect, disc.climb, cam);
    const dx = (x / W - discX(aspect, disc.x, cam)) * aspect;
    // Outside this box the glow cannot reach; with no star possible either, the pixel is the bare gradient.
    const glow = dx < reach && dx > -reach && dy < reach && dy > -reach;
    if (!glow && !(palette.stars && ty < 0.35)) return flat[y * 8 + (x & 7)];
    let r = skyRows[y * 3];
    let g = skyRows[y * 3 + 1];
    let b = skyRows[y * 3 + 2];
    let covered = false;
    if (glow) {
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < radius) {
        covered = true;
        // The sun deepens towards its rim. The moon shows its phase, its dark side barely lifted off the sky.
        let m = clamp01((dist / radius) * 0.6);
        let from: Rgb = sun;
        if (disc.phase !== null) {
          const mx = dx / radius;
          const my = dy / radius;
          if (moonLit(mx, my, disc.phase)) m = MARIA.some(([cx, cy, size]) => (mx - cx) ** 2 + (my - cy) ** 2 < size * size) ? 0.15 : 0;
          else {
            from = [r, g, b];
            m = 0.3;
          }
        }
        r = from[0] + (haze[0] - from[0]) * m;
        g = from[1] + (haze[1] - from[1]) * m;
        b = from[2] + (haze[2] - from[2]) * m;
      } else if (dist < reach) {
        const m = clamp01((1 - (dist - radius) / (radius * 1.4)) * 0.35);
        r += (haze[0] - r) * m;
        g += (haze[1] - g) * m;
        b += (haze[2] - b) * m;
      }
    }
    if (palette.stars && ty < 0.35 && !covered) {
      const h = Math.sin(x * 12.9898 + y * 78.233 + Math.floor(cam * W * 0.25) * 12.9898) * 43758.5;
      if (h - Math.floor(h) > 0.996) {
        r += (255 - r) * 0.7 * palette.stars;
        g += (255 - g) * 0.7 * palette.stars;
        b += (255 - b) * 0.7 * palette.stars;
      }
    }
    return pack(r, g, b, DITHER[((y & 7) << 3) + (x & 7)]);
  }

  // The hover marker: a 5 x 5 pixel diamond centred on the first front-range row of its column,
  // a `sun` core ringed in the front range's own colour. Exact palette colours, never dithered, so it reads as one object.
  // Drawn into the frame after the ranges, never into the sky cache.
  function drawMarker(u: number, alpha: number, cam: number) {
    const cx = Math.floor(yearX(u, cam) * W);
    if (alpha <= 0 || cx < 0 || cx >= W) return;
    const cy = Math.floor(tops[2 * W + cx] * H) + 1;
    const { sun, layers } = sky.palette;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ring = Math.abs(dx) + Math.abs(dy);
        const x = cx + dx;
        const y = cy + dy;
        // Fading dissolves the marker pixel by pixel through the same Bayer matrix as the sky.
        if (ring > 2 || alpha <= BAYER[(y & 7) * 8 + (x & 7)] + 0.5) continue;
        put(x, y, ring === 2 ? layers[2] : sun);
      }
    }
  }

  const put = (x: number, y: number, c: Rgb) => {
    if (x >= 0 && x < W && y >= 0 && y < H) px[y * W + x] = opaque(c);
  };

  /** Tent `i`'s left column and top row on the ground as laid for `cam`. */
  function tentAt(i: number, cam: number) {
    const { x, step } = pitches[i];
    const foot = campGround((x + TENT_W / 2) / W, campTop ?? 1);
    return { x: x - Math.round((cam - 2) * W), y: Math.floor(foot * H) + 1 + step - TENT_H };
  }

  // The camp: like the marker, exact colours over the finished frame. Only the firelight is dithered, into the ground around each fire.
  function drawCamp(cam: number, t: number, active: number, cover: number) {
    const { layers, haze, sun } = sky.palette;
    const dark = layers[2];
    for (let i = 0; i < pitches.length; i++) {
      const at = tentAt(i, cam);
      if (at.x >= W || at.x + TENT_W + 1 + FIRE_W <= 0) continue;
      const { colour, lit } = camp[i];
      const fireX = at.x + TENT_W + 1;
      const fireY = at.y + TENT_H - FIRE_H;
      if (lit) {
        const cx = fireX + 2;
        const cy = fireY + 3;
        for (let y = Math.max(0, cy - FIRELIGHT); y <= Math.min(H - 1, cy + FIRELIGHT); y++) {
          for (let x = Math.max(0, cx - FIRELIGHT); x <= Math.min(W - 1, cx + FIRELIGHT); x++) {
            // Light falls on the ground only, and wider than it is tall.
            if (y / H <= tops[2 * W + x]) continue;
            const near = 1 - Math.hypot(x - cx, (y - cy) * 1.8) / FIRELIGHT;
            if (near * 1.1 > BAYER[((y & 7) << 3) + (x & 7)] + 0.5) put(x, y, mix(dark, FLAME.r, 0.15 + near * 0.4));
          }
        }
      }
      const face = colour ? mix(colour, haze, 0.35) : mix(sun, haze, 0.4);
      const tones: Record<string, Rgb> = {
        l: face,
        s: mix(face, dark, 0.5),
        d: lit ? FLAME.y : mix(dark, [0, 0, 0], 0.3),
        p: mix(face, dark, 0.7),
      };
      if (i === active) {
        TENT.forEach((row, y) => [...row].forEach((c, x) => {
          if (c === ".") return;
          put(at.x + x - 1, at.y + y, sun);
          put(at.x + x + 1, at.y + y, sun);
          put(at.x + x, at.y + y - 1, sun);
        }));
      }
      TENT.forEach((row, y) => [...row].forEach((c, x) => c !== "." && put(at.x + x, at.y + y, tones[c])));
      if (cover) {
        // Snow lies along both slopes of the roof, thicker on the lit side.
        TENT.forEach((row, y) => [...row].forEach((c, x) => {
          if (cover <= BAYER[((y & 7) << 3) + (x & 7)] + 0.5) return;
          const above = TENT[y - 1]?.[x] ?? ".";
          if ((c === "l" || c === "s") && (above === "." || above === "p")) put(at.x + x, at.y + y, mix(WHITE, c === "l" ? haze : dark, c === "l" ? 0.08 : 0.3));
        }));
      }
      if (lit) {
        // Fires step every fifth drift beat (a quarter second), each on its own frame.
        const flame = FIRE[(Math.floor(t / 6) + i * 3) % FIRE.length];
        flame.forEach((row, y) => [...row].forEach((c, x) => c !== "." && put(fireX + x, fireY + y, FLAME[c as keyof typeof FLAME])));
      }
    }
    if (cover > 0.5) drawLights(cam, t, cover * 2 - 1);
  }

  /** String lights sag from each tent's pole to the next, every bulb twinkling on its own beat. `strung` is how much of each string is up. */
  function drawLights(cam: number, t: number, strung: number) {
    const wire = mix(sky.palette.layers[2], sky.palette.haze, 0.35);
    for (let i = 1; i < pitches.length; i++) {
      const a = tentAt(i - 1, cam);
      const b = tentAt(i, cam);
      const pole = TENT_W >> 1;
      const gap = b.x - a.x;
      for (let k = 1; k < gap * strung; k++) {
        const f = k / gap;
        const x = a.x + pole + k;
        const y = Math.round(a.y + (b.y - a.y) * f + 8 * f * (1 - f));
        put(x, y, wire);
        if (k % 4 !== 2) continue;
        const n = (k >> 2) + i * 3;
        const glow = (Math.floor(t / 14) + n * 2) % 5 ? 0 : 0.55;
        put(x, y + 1, mix(BULBS[n % BULBS.length], wire, glow));
      }
    }
  }

  function draw({ cam, t, scheme, sky: nextSky = STILL_SKIES[scheme], span, tent = -1, marker, snow }: RidgeFrame) {
    if (!img) return;
    lastT = t;
    if (nextSky !== sky) setSky(nextSky);
    const { palette, disc } = sky;
    const { layers, haze, sun, bg } = palette;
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
        if (e || campTop === null) continue;
        const c = campU(x / w, cam);
        blend[x] = campBlend(c);
        curve[x] = campGround(c, campTop);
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
    const key = String(Math.floor(cam * w * 0.25));
    streak = key === prevKey ? streak + 1 : 0;
    if ((streak > 1 && key !== cacheKey) || (streak && cam === prevCam && cam !== cacheCam)) {
      for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) cache[p] = skyPixel(x, y, cam);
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
      const now = discHeight(aspect, disc.climb, cam);
      const then = discHeight(aspect, disc.climb, cacheCam);
      const reach = discRadius() * REACH;
      const reachX = reach / aspect;
      const nowX = discX(aspect, disc.x, cam);
      const thenX = discX(aspect, disc.x, cacheCam);
      boxTop = Math.floor((Math.min(now, then) - reach) * h) - 1;
      boxBottom = Math.ceil((Math.max(now, then) + reach) * h) + 1;
      boxLeft = Math.floor((Math.min(nowX, thenX) - reachX) * w) - 1;
      boxRight = Math.ceil((Math.max(nowX, thenX) + reachX) * w) + 1;
    }

    // Columns of the lit span on the front range (none without one).
    const litFrom = span ? Math.floor(yearX(span.from, cam) * w) : 0;
    const litTo = span ? Math.ceil(yearX(span.to, cam) * w) : -1;
    const lit = span ? span.alpha * 0.75 : 0;

    const cover = snow?.cover() ?? 0;
    const snowTone = mix(WHITE, haze, 0.15);
    // Ragged lower edges for the snow line, fixed to each range so they pan with it.
    const capShift = PARALLAX.map((p) => Math.round(cam * p * w));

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
          out[p] = cached && !(boxRow && x >= boxLeft && x <= boxRight) ? cache[p] : skyPixel(x, y, cam);
          continue;
        }
        const k = (ty - top[j * w + x]) * 4;
        const a = clamp01(HAZE[j] * (1 - k));
        const l = layers[j];
        let lr = l[0] + (haze[0] - l[0]) * a;
        let lg = l[1] + (haze[1] - l[1]) * a;
        let lb = l[2] + (haze[2] - l[2]) * a;
        if (cover) {
          const wx = x + capShift[j];
          const reach = 3.5 + j + 1.3 * Math.sin(wx * 0.31 + j) + 1.1 * Math.sin(wx * 0.83 + j * 2) + 0.9 * Math.sin(wx * 1.9);
          // It whitens from the crest down.
          const m = SNOW_CAP[j] * cover * clamp01(1.5 - ((ty - top[j * w + x]) * h) / (reach * cover));
          lr += (snowTone[0] - lr) * m;
          lg += (snowTone[1] - lg) * m;
          lb += (snowTone[2] - lb) * m;
        }
        if (j === 2 && x >= litFrom && x <= litTo) {
          // Brightest at the crest, fading down the slope.
          const m = lit * clamp01(1 - k * 1.1);
          lr += (sun[0] - lr) * m;
          lg += (sun[1] - lg) * m;
          lb += (sun[2] - lb) * m;
        }
        out[p] = pack(lr + (bg[0] - lr) * bgMix, lg + (bg[1] - lg) * bgMix, lb + (bg[2] - lb) * bgMix, DITHER[row + (x & 7)]);
      }
    }
    if (campTop !== null) drawCamp(cam, t, tent, cover);
    snow?.paint({ put, palette, cam });
    if (marker) drawMarker(marker.u, marker.alpha, cam);
    ctx!.putImageData(img, 0, 0);
  }

  return {
    resize,
    draw,
    summit: (cam: number) => ({ ...crestAt(peakU, cam, true), week: shape.peak }),
    crestAt,
    fitSummitBelow: (minY: number) => {
      const x = yearX(peakU, 1);
      rise = riseForSummitBelow(shape, minY, peakU, rough(2, x, 1, lastT), ridgeBlend(peakU));
    },
    setCamp: (tents, top) => {
      camp = tents;
      campTop = top;
      pitches = pitchCamp(camp.length, W);
      curveCam = NaN;
    },
    onDisc: (fx, fy, cam) => {
      const { disc } = sky;
      const x = Math.floor(fx * W);
      if (x < 0 || x >= W || [0, 1, 2].some((j) => fy > tops[j * W + x])) return false;
      return Math.hypot((fx - discX(aspect, disc.x, cam)) * aspect, fy - discHeight(aspect, disc.climb, cam)) < discRadius();
    },
    tents: (cam: number) =>
      campTop === null ? [] : pitches.map((_, i) => {
        const { x, y } = tentAt(i, cam);
        return { x: x / W, y: y / H, w: (TENT_W + 1 + FIRE_W) / W, h: TENT_H / H };
      }),
    frontRow: (fx: number) => {
      const c = Math.floor(fx * W);
      // draw() paints the front range where y / H > top: from the row after the top's.
      return img && c >= 0 && c < W ? (Math.floor(tops[2 * W + c] * H) + 1) / H : null;
    },
  };
}
