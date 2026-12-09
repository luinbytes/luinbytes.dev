import {
  BAYER,
  DUSK,
  PAPER,
  PIXEL,
  clamp01,
  createRidgeShape,
  noise,
  paperInk,
  quantiseDark,
  ridgeTop,
  ridgeU,
  skyAt,
  summitOf,
  type RidgeScheme,
} from "./math.ts";

export interface RidgeFrame {
  /** Stop index 0..3, fractional while the camera pans. */
  cam: number;
  /** Idle drift clock, in the prototype's units (it adds 1.2 per ~50 ms frame). */
  t: number;
  scheme: RidgeScheme;
}

export interface RidgeRenderer {
  resize(cssWidth: number, cssHeight: number): void;
  draw(frame: RidgeFrame): void;
  ridgeU(fx: number, cam: number): number;
  summit(cam: number): { x: number; y: number; week: number };
}

// Per range, back to front: parallax factor, base height, noise amplitude, haze strength.
const PARALLAX = [0.25, 0.55, 1];
const BASE = [0.52, 0.6, 0.7];
const AMP = [0.035, 0.045, 0.055];
const HAZE = [0.5, 0.5, 0.32];

/** Draws the dithered dusk landscape into `canvas` at 1/PIXEL resolution; CSS should scale it with `image-rendering: pixelated`. */
export function createRidgeRenderer(canvas: HTMLCanvasElement, { weeks }: { weeks: readonly number[] }): RidgeRenderer {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Ridge renderer needs a 2D canvas context");
  const shape = createRidgeShape(weeks);
  const [lay0, lay1, lay2] = DUSK.layers;
  const layers = [lay0, lay1, lay2];
  const { haze, sun, bg } = DUSK;

  let W = 0;
  let H = 0;
  let aspect = 1;
  let img: ImageData | null = null;
  let tops = new Float64Array(0); // 3 rows of W range tops
  let sky = new Float64Array(0); // H rows of rgb

  function resize(cssWidth: number, cssHeight: number) {
    const w = Math.max(1, Math.ceil(cssWidth / PIXEL));
    const h = Math.max(1, Math.ceil(cssHeight / PIXEL));
    aspect = cssWidth > 0 && cssHeight > 0 ? cssWidth / cssHeight : 1;
    if (w === W && h === H && img) return;
    W = w;
    H = h;
    canvas.width = W;
    canvas.height = H;
    img = ctx!.createImageData(W, H);
    tops = new Float64Array(3 * W);
    sky = new Float64Array(3 * H);
    for (let y = 0; y < H; y++) skyAt(y / H, sky, y * 3);
  }

  function draw({ cam, t, scheme }: RidgeFrame) {
    if (!img) return;
    const light = scheme === "light";
    const vw = (1000 * aspect) / 1.6;

    for (let x = 0; x < W; x++) {
      const fx = x / W;
      for (let j = 0; j < 3; j++) {
        const p = PARALLAX[j];
        let top = BASE[j] - noise((fx + cam * p) * vw + j * 3000 + t * p * 6) * AMP[j];
        if (j === 2) {
          // Blend the front range into the weekly curve across the Ridge stop.
          const u = ridgeU(fx, cam);
          if (u > -0.08 && u < 1.08) {
            const e = Math.min(1, Math.min(u + 0.08, 1.08 - u) / 0.12);
            top += (ridgeTop(shape.level(clamp01(u))) - top) * e;
          }
        }
        tops[j * W + x] = top;
      }
    }

    const d = img.data;
    const sunX = 0.7 - cam * 0.08;
    const sunY = 0.44;
    const sunR = 0.09;
    const starShift = Math.floor(cam * W * 0.25) * 12.9898;
    const [pr, pg, pb] = PAPER[0];
    const [ir, ig, ib] = PAPER[1];

    for (let y = 0; y < H; y++) {
      const ty = y / H;
      const dy = ty - sunY;
      const bgMix = clamp01((ty - 0.74) * 2);
      const row = (y & 7) * 8;
      for (let x = 0; x < W; x++) {
        let r: number;
        let g: number;
        let b: number;
        // The nearest range the pixel is below wins; each range fully overwrites what is behind it.
        let j = 2;
        while (j >= 0 && ty <= tops[j * W + x]) j--;
        if (j >= 0) {
          const k = (ty - tops[j * W + x]) * 4;
          const a = clamp01(HAZE[j] * (1 - k));
          const l = layers[j];
          const lr = l[0] + (haze[0] - l[0]) * a;
          const lg = l[1] + (haze[1] - l[1]) * a;
          const lb = l[2] + (haze[2] - l[2]) * a;
          r = lr + (bg[0] - lr) * bgMix;
          g = lg + (bg[1] - lg) * bgMix;
          b = lb + (bg[2] - lb) * bgMix;
        } else {
          r = sky[y * 3];
          g = sky[y * 3 + 1];
          b = sky[y * 3 + 2];
          const dx = (x / W - sunX) * aspect;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < sunR) {
            const m = clamp01((dist / sunR) * 0.6);
            r = sun[0] + (haze[0] - sun[0]) * m;
            g = sun[1] + (haze[1] - sun[1]) * m;
            b = sun[2] + (haze[2] - sun[2]) * m;
          } else if (dist < sunR * 2.4) {
            const m = clamp01((1 - (dist - sunR) / (sunR * 1.4)) * 0.35);
            r += (haze[0] - r) * m;
            g += (haze[1] - g) * m;
            b += (haze[2] - b) * m;
          }
          if (!light && ty < 0.35) {
            const h = Math.sin(x * 12.9898 + y * 78.233 + starShift) * 43758.5;
            if (h - Math.floor(h) > 0.996) {
              r += (255 - r) * 0.7;
              g += (255 - g) * 0.7;
              b += (255 - b) * 0.7;
            }
          }
        }

        const th = BAYER[row + (x & 7)];
        const i = (y * W + x) * 4;
        if (light) {
          const ink = paperInk(r, g, b, th);
          d[i] = ink ? ir : pr;
          d[i + 1] = ink ? ig : pg;
          d[i + 2] = ink ? ib : pb;
        } else {
          d[i] = quantiseDark(r, th);
          d[i + 1] = quantiseDark(g, th);
          d[i + 2] = quantiseDark(b, th);
        }
        d[i + 3] = 255;
      }
    }
    ctx!.putImageData(img, 0, 0);
  }

  return {
    resize,
    draw,
    ridgeU,
    summit: (cam: number) => summitOf(shape, cam),
  };
}
