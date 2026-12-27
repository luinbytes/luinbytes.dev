import assert from "node:assert/strict";
import test from "node:test";
import {
  BAYER,
  DAWN,
  DUSK,
  MIN_RISE,
  RIDGE_BASELINE,
  createRidgeShape,
  easeTowards,
  hexToRgb,
  noise,
  quantise,
  ridgeTop,
  ridgeU,
  smoothDamp,
  sunHeight,
  weekX,
  yearX,
  type Rgb,
} from "../lib/ridge/math.ts";
import { createRidgeRenderer, type RidgeFrame } from "../lib/ridge/index.ts";
import { pack } from "../lib/ridge/renderer.ts";

// 53 weeks with a single biggest week at index 40.
const WEEKS = Array.from({ length: 53 }, (_, i) => (i === 40 ? 500 : Math.round(40 + 30 * Math.sin(i * 0.7))));

function stubCanvas() {
  const state = { puts: 0, last: null as null | { width: number; height: number; data: Uint8ClampedArray } };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: (img: { width: number; height: number; data: Uint8ClampedArray }) => {
        state.puts++;
        state.last = img;
      },
    }),
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, state };
}

/** Not deepEqual: on a frame's worth of differing pixels its diff runs the machine out of memory. */
const samePixels = (a: Uint8ClampedArray, b: Uint8ClampedArray) => Buffer.from(a).equals(Buffer.from(b));

test("ridgeU maps the Ridge stop's screen span onto 0..1", () => {
  assert.ok(Math.abs(ridgeU(0.05, 1)) < 1e-12);
  assert.ok(Math.abs(ridgeU(0.95, 1) - 1) < 1e-12);
  assert.ok(Math.abs(ridgeU(0.5, 1) - 0.5) < 1e-12);
  // Panning one stop right moves the range one screen left.
  assert.ok(ridgeU(0.05, 2) > 1);
  assert.ok(ridgeU(0.95, 0) < 0);
});

test("smoothing is normalised so its highest sample is exactly 1", () => {
  const shape = createRidgeShape(WEEKS);
  let max = 0;
  for (let i = 0; i < 300; i++) {
    const v = shape.level(i / 299);
    assert.ok(v >= 0 && v <= 1, `level ${v} at ${i}`);
    max = Math.max(max, v);
  }
  assert.equal(max, 1);
  // Degenerate input stays finite.
  assert.equal(createRidgeShape([0, 0, 0]).level(0.5), 0);
  assert.equal(createRidgeShape([]).level(0.5), 0);
});

test("summit is the biggest week, above the baseline, and pans with the camera", () => {
  const shape = createRidgeShape(WEEKS);
  const { canvas } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  const s = r.summit(1);
  assert.equal(s.week, 40);
  assert.ok(s.y < RIDGE_BASELINE, `y ${s.y}`);
  assert.ok(s.y >= RIDGE_BASELINE - 0.52 - 1e-12);
  assert.ok(Math.abs(ridgeU(s.x, 1) - 40 / 52) < 1e-12, "summit x lies on its week");
  assert.ok(Math.abs(r.summit(2).x - (s.x - 1)) < 1e-12);
  // Mid-year the weekly curve replaces the procedural range entirely.
  assert.ok(Math.abs(s.y - ridgeTop(shape.level(40 / 52))) < 1e-12);
  assert.deepEqual(r.crestAt(40 / 52, 1, true), { x: s.x, y: s.y });
});

// The drawn front-range top in column `x`, computed the prototype's way (see prototypeRender below).
function prototypeFrontTop(weeks: number[], cssW: number, cssH: number, x: number, cam: number, t: number) {
  const sm = (u: number) => { const f = u * (weeks.length - 1); let s = 0, n = 0; for (let i = 0; i < weeks.length; i++) { const g = Math.exp(-(((f - i) / 1.5) ** 2)); s += weeks[i] * g; n += g; } return s / n; };
  const SMAX = Math.max(...Array.from({ length: 300 }, (_, i) => sm(i / 299)));
  const W = Math.ceil(cssW / 4), VW = 1000 * (cssW / cssH) / 1.6, fx = x / W;
  let top = .7 - noise((fx + cam) * VW + 6000 + t * 6) * .055;
  const u = ridgeU(fx, cam);
  if (u > -.08 && u < 1.08) { const e = Math.min(1, Math.min(u + .08, 1.08 - u) / .12); const r = .92 - .52 * sm(Math.max(0, Math.min(1, u))) / SMAX; top = top + (r - top) * e; }
  return top;
}

test("summit sits on the drawn crest when the biggest week is at the year's edge", () => {
  // Biggest week last: the renderer blends the curve with the procedural range there.
  const weeks = WEEKS.map((v, i) => (i === 52 ? 900 : v));
  const { canvas } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks });
  r.resize(1024, 640);
  const W = Math.ceil(1024 / 4);
  for (const [cam, t] of [[1, 7], [1, 31.2], [1.1, 0]] as const) {
    r.draw({ cam, t, scheme: "dark" });
    const s = r.summit(cam);
    assert.equal(s.week, 52);
    // The exact week position (unsnapped, so the label glides with the camera), on the drawn range's own height there.
    assert.ok(Math.abs(s.x - weekX(createRidgeShape(weeks), 52, cam)) < 1e-12, "summit x is its week");
    const drawn = prototypeFrontTop(weeks, 1024, 640, s.x * W, cam, t);
    assert.ok(Math.abs(s.y - drawn) < 1e-12, `cam ${cam} t ${t}: summit ${s.y} vs drawn ${drawn}`);
    // The leader (1 CSS px either side of x, as the label flips) reaches the first front-range row drawn in the very column it crosses.
    for (const px of [s.x * 1024 + 0.5, s.x * 1024 - 0.5]) {
      const row = Math.floor(prototypeFrontTop(weeks, 1024, 640, Math.floor(px / 4), cam, t) * 160) + 1;
      assert.equal(r.frontRow(px / 1024), row / 160, `cam ${cam} t ${t}: leader at ${px}px`);
    }
    // The unblended curve would have put the leader elsewhere.
    assert.ok(Math.abs(ridgeTop(createRidgeShape(weeks).level(1)) - drawn) > 1e-3);
  }
  assert.equal(r.frontRow(-0.001), null);
  assert.equal(r.frontRow(1), null);
  // Fitting below a line uses the same blended height.
  r.draw({ cam: 1, t: 31.2, scheme: "dark" });
  r.fitSummitBelow(0.6);
  assert.ok(Math.abs(r.summit(1).y - 0.6) < 1e-9, `fitted summit ${r.summit(1).y}`);
});

const luminance = ([r, g, b]: readonly number[]) => r * 0.2126 + g * 0.7152 + b * 0.0722;

test("light scheme stays within Dawn's posterised colours", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(800, 500);
  // Every Dawn pixel is a blend of Dawn's colours, then dithered by at most one 20-step either side.
  const all: Rgb[] = [...DAWN.sky.map(([, c]) => c), ...DAWN.layers, DAWN.haze, DAWN.sun, DAWN.bg];
  const lo = [0, 1, 2].map((k) => Math.min(...all.map((c) => c[k])) - 30);
  for (const cam of [0, 1, 1.5, 3]) {
    r.draw({ cam, t: 7, scheme: "light" });
    const d = state.last!.data;
    for (let i = 0; i < d.length; i += 4) {
      assert.equal(d[i + 3], 255);
      for (let k = 0; k < 3; k++) {
        const v = d[i + k];
        assert.ok(v === 255 || v % 20 === 0, `cam ${cam}: channel ${v} is not posterised`);
        assert.ok(v >= lo[k], `cam ${cam}: channel ${k} = ${v} is darker than Dawn's darkest ${lo[k]}`);
      }
    }
  }
  // Dusk's night colours are outside that range, so the check can tell the schemes apart.
  assert.ok(DUSK.bg.some((v, k) => v < lo[k]));
});

test("at the Ridge stop, Dawn's front range is darker than the sky above it", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(1440, 900);
  r.draw({ cam: 1, t: 0, scheme: "light" });
  const { width: W, height: H, data } = state.last!;
  const s = r.summit(1);
  // Mean luminance of a 9 x 9 pixel window centred `dy` viewport fractions below the summit (negative: above).
  const meanAt = (dy: number) => {
    const cx = Math.round(s.x * W);
    const cy = Math.round((s.y + dy) * H);
    let sum = 0;
    let n = 0;
    for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) {
      const i = (y * W + x) * 4;
      sum += luminance([data[i], data[i + 1], data[i + 2]]);
      n++;
    }
    return sum / n;
  };
  const sky = meanAt(-0.06);
  const range = meanAt(0.06);
  assert.ok(range < sky * 0.75, `front range ${range.toFixed(1)} vs sky ${sky.toFixed(1)}`);
  // Dawn has no stars: clear of the sun's glow, each row of the upper sky only repeats its 8-pixel dither.
  let specks = 0;
  for (let y = 0; y < Math.floor(H * 0.35); y++) for (let x = 0; x < W * 0.3; x++) {
    const i = (y * W + x) * 4;
    for (let k = 0; k < 3; k++) if (data[i + k] !== data[i + k + 32]) specks++;
  }
  assert.equal(specks, 0);
});

test("fitSummitBelow lowers the summit without flattening the range entirely", () => {
  const { canvas } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  const natural = r.summit(1);
  r.fitSummitBelow(natural.y - 0.1); // already below: unchanged
  assert.deepEqual(r.summit(1), natural);
  r.fitSummitBelow(0.6);
  assert.ok(Math.abs(r.summit(1).y - 0.6) < 1e-9, `summit ${r.summit(1).y}`);
  assert.equal(r.summit(1).x, natural.x);
  r.fitSummitBelow(5); // no room: keep the minimum rise
  const level = createRidgeShape(WEEKS).level(40 / 52);
  assert.ok(Math.abs(r.summit(1).y - (RIDGE_BASELINE - MIN_RISE * level)) < 1e-9);
  r.fitSummitBelow(0);
  assert.deepEqual(r.summit(1), natural);
});

test("the sun sits lower on portrait screens", () => {
  assert.equal(sunHeight(1.6), 0.44);
  assert.equal(sunHeight(1), 0.44);
  assert.ok(sunHeight(390 / 844) > 0.64);
});

test("dark scheme draws only the 20-step dithered palette", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(800, 500);
  r.draw({ cam: 1, t: 0, scheme: "dark" });
  const d = state.last!.data;
  for (let i = 0; i < d.length; i++) {
    const v = d[i];
    assert.ok(i % 4 === 3 ? v === 255 : v === 255 || v % 20 === 0, `channel ${v} at ${i}`);
  }
});

test("resize sizes the canvas at 4px per pixel and reuses the buffer across frames", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.draw({ cam: 0, t: 0, scheme: "dark" }); // before resize: no-op
  assert.equal(state.puts, 0);
  r.resize(1441, 900);
  assert.equal(canvas.width, 361);
  assert.equal(canvas.height, 225);
  r.draw({ cam: 0, t: 0, scheme: "dark" });
  const first = state.last;
  r.draw({ cam: 0.5, t: 1, scheme: "light" });
  assert.equal(state.last, first);
});

// Verbatim port of the prototype's render() (Pan motion, Dusk), used as the reference image.
function prototypeRender(weeks: number[], cssW: number, cssH: number, cam: number, t: number) {
  const sky = DUSK.sky;
  const c = { skyC: sky, layC: DUSK.layers, hazeC: DUSK.haze, sunC: DUSK.sun, bgC: DUSK.bg };
  const B = [[0,32,8,40,2,34,10,42],[48,16,56,24,50,18,58,26],[12,44,4,36,14,46,6,38],[60,28,52,20,62,30,54,22],[3,35,11,43,1,33,9,41],[51,19,59,27,49,17,57,25],[15,47,7,39,13,45,5,37],[63,31,55,23,61,29,53,21]];
  const mix = (a: readonly number[], b: readonly number[], t: number) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
  const sm = (u: number) => { const f = u * (weeks.length - 1); let s = 0, n = 0; for (let i = 0; i < weeks.length; i++) { const g = Math.exp(-(((f - i) / 1.5) ** 2)); s += weeks[i] * g; n += g; } return s / n; };
  const SMAX = Math.max(...Array.from({ length: 300 }, (_, i) => sm(i / 299)));
  const W = Math.ceil(cssW / 4), H = Math.ceil(cssH / 4), aspect = cssW / cssH, VW = 1000 * aspect / 1.6;
  const sunX = .7 - cam * .08, sunY = .44, sunR = .09;
  const tops: number[][] = [[], [], []];
  for (let x = 0; x < W; x++) {
    const fx = x / W;
    for (let j = 0; j < 3; j++) {
      const p = [.25, .55, 1][j], base = [.52, .6, .7][j], amp = [.035, .045, .055][j];
      let top = base - noise((fx + cam * p) * VW + j * 3000 + t * p * 6) * amp;
      if (j === 2) { const u = ridgeU(fx, cam); if (u > -.08 && u < 1.08) { const e = Math.min(1, Math.min(u + .08, 1.08 - u) / .12); const r = .92 - .52 * sm(Math.max(0, Math.min(1, u))) / SMAX; top = top + (r - top) * e; } }
      tops[j][x] = top;
    }
  }
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const ty = y / H;
    let base: readonly number[] = c.skyC[c.skyC.length - 1][1];
    for (let i = 1; i < c.skyC.length; i++) if (ty <= c.skyC[i][0]) { const [a, ca] = c.skyC[i - 1], [b, cb] = c.skyC[i]; base = mix(ca, cb, (ty - a) / (b - a)); break; }
    for (let x = 0; x < W; x++) {
      const fx = x / W; let col = base;
      const dx = (fx - sunX) * aspect, dy = ty - sunY, r = Math.sqrt(dx * dx + dy * dy);
      if (r < sunR) col = mix(c.sunC, c.hazeC, r / sunR * .6); else if (r < sunR * 2.4) col = mix(col, c.hazeC, (1 - (r - sunR) / (sunR * 1.4)) * .35);
      if (ty < .35) { const h = Math.sin((x * 12.9898 + y * 78.233) + Math.floor(cam * W * .25) * 12.9898) * 43758.5; if (h - Math.floor(h) > .996) col = mix(col, [255, 255, 255], .7); }
      for (let j = 0; j < 3; j++) { const tp = tops[j][x]; if (ty > tp) { const k = (ty - tp) * 4; col = mix(mix(c.layC[j], c.hazeC, (j === 2 ? .32 : .5) * (1 - k)), c.bgC, (ty - .74) * 2); } }
      const th = B[y & 7][x & 7] / 64 - .5, i = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, Math.round((col[k] + th * 34) / 20) * 20));
      d[i + 3] = 255;
    }
  }
  return d;
}

test("Dusk matches the prototype's render pixel for pixel", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(1024, 640);
  for (const [cam, t] of [[0, 0], [1, 12], [1.6, 30], [3, 4.8]] as const) {
    r.draw({ cam, t, scheme: "dark" });
    const want = prototypeRender(WEEKS, 1024, 640, cam, t);
    const got = state.last!.data;
    let diff = 0;
    for (let i = 0; i < want.length; i++) if (want[i] !== got[i]) diff++;
    assert.equal(diff, 0, `cam ${cam}: ${diff} channels differ`);
  }
});

test("a settled camera's cached sky draws the same pixels as a fresh render", () => {
  for (const scheme of ["dark", "light"] as const) {
    const cached = stubCanvas();
    const r = createRidgeRenderer(cached.canvas, { weeks: WEEKS });
    r.resize(390, 844);
    r.draw({ cam: 0.4, t: 0, scheme });
    r.draw({ cam: 0, t: 0, scheme });
    r.draw({ cam: 0, t: 1.2, scheme }); // builds the cache
    r.draw({ cam: 0, t: 2.4, scheme }); // reuses it
    const fresh = stubCanvas();
    const f = createRidgeRenderer(fresh.canvas, { weeks: WEEKS });
    f.resize(390, 844);
    f.draw({ cam: 0, t: 2.4, scheme });
    assert.ok(samePixels(cached.state.last!.data, fresh.state.last!.data), scheme);
  }
});

test("a gliding camera reusing the cached sky, and the per-camera curve, draw the same pixels as fresh renders", () => {
  // A fresh renderer per frame has no caches: the reference for every frame below.
  const fresh = (w: number, h: number, frame: RidgeFrame, fit = 0) => {
    const f = stubCanvas();
    const r = createRidgeRenderer(f.canvas, { weeks: WEEKS });
    r.resize(w, h);
    if (fit) {
      r.draw({ ...frame, marker: null }); // fitSummitBelow reads the last drawn drift clock
      r.fitSummitBelow(fit);
    }
    r.draw(frame);
    return f.state.last!.data;
  };
  for (const [w, h] of [[1024, 640], [390, 844]] as const) {
    for (const scheme of ["dark", "light"] as const) {
      const { canvas, state } = stubCanvas();
      const r = createRidgeRenderer(canvas, { weeks: WEEKS });
      r.resize(w, h);
      // The page's ease to the Ridge stop and part way back: 7% a frame, so each tail holds the stars' step for many frames
      // while the sun moves, in both directions.
      const frames: RidgeFrame[] = [];
      for (const [from, to] of [[0, 1], [1, 0.7]]) {
        for (let cam = from, i = 0; Math.abs(to - cam) * w > 0.25; i++) {
          cam += (to - cam) * 0.07;
          frames.push({ cam, t: Math.floor(i / 3) * 1.2, scheme, marker: i % 4 ? null : { u: 0.6, alpha: 1 } });
        }
        frames.push({ cam: to, t: 99, scheme }, { cam: to, t: 100, scheme });
      }
      frames.push({ cam: 1, t: 100, scheme }, { cam: 1, t: 101, scheme });
      for (const [i, frame] of frames.entries()) {
        r.draw(frame);
        if (i % 3 === 0 || i > frames.length - 5) assert.ok(samePixels(state.last!.data, fresh(w, h, frame)), `${w}x${h} ${scheme} frame ${i} cam ${frame.cam}`);
      }
      // Lowering the summit at a settled camera redraws the front range from the new rise.
      r.fitSummitBelow(0.6);
      r.draw({ cam: 1, t: 101, scheme });
      assert.ok(samePixels(state.last!.data, fresh(w, h, { cam: 1, t: 101, scheme }, 0.6)), `${w}x${h} ${scheme} after fitSummitBelow`);
      // A resize to a new shape at the same camera rebuilds the sky and curve for it.
      r.resize(h, w);
      r.draw({ cam: 1, t: 102, scheme });
      r.draw({ cam: 1, t: 103, scheme });
      assert.ok(samePixels(state.last!.data, fresh(h, w, { cam: 1, t: 103, scheme }, 0.6)), `${h}x${w} ${scheme} after resize`);
    }
  }
});

test("pack matches quantise channel by channel", () => {
  for (const v of [0, 9.99, 10, 117.3, 245, 255]) {
    for (const th of [-0.5, 0, 0.484375]) {
      const word = pack(v, v / 2, 255 - v, th * 34);
      assert.deepEqual([word & 255, (word >>> 8) & 255, (word >>> 16) & 255, word >>> 24], [quantise(v, th), quantise(v / 2, th), quantise(255 - v, th), 255].map(Math.abs)); // quantise can give -0
    }
  }
});

test("hexToRgb and Bayer thresholds", () => {
  assert.deepEqual(hexToRgb("#090122"), [9, 1, 34]);
  assert.equal(BAYER.length, 64);
  assert.ok(Math.min(...BAYER) === -0.5 && Math.max(...BAYER) < 0.5);
});

test("smoothDamp glides to the target without overshoot or reversal at any frame rate", () => {
  for (const dt of [4, 16.7, 34]) {
    let [x, v] = [0, 0];
    let prev = x;
    let frames = 0;
    while (x !== 1 && frames < 1000) {
      [x, v] = smoothDamp(x, 1, v, 100, dt, 1e-4);
      assert.ok(x >= prev, `dt ${dt}: reversed from ${prev} to ${x}`);
      assert.ok(x <= 1, `dt ${dt}: overshot to ${x}`);
      prev = x;
      frames++;
    }
    assert.equal(x, 1, `dt ${dt}: arrived`);
    assert.ok(frames * dt < 1000, `dt ${dt}: took ${frames * dt} ms`);
  }
  // It eases in: the first step is a small part of the way, not a jump.
  assert.ok(smoothDamp(0, 1, 0, 100, 16.7)[0] < 0.1);
  // A retarget mid-glide in the same direction carries on without passing the new target.
  let [x, v] = [0, 0];
  for (let i = 0; i < 5; i++) [x, v] = smoothDamp(x, 1, v, 100, 16.7);
  const near = x + 0.01;
  [x, v] = smoothDamp(x, near, v, 100, 16.7);
  assert.ok(x <= near);
  // Degenerate inputs stay put or settle.
  assert.deepEqual(smoothDamp(0.5, 0.5, 3, 100, 16.7), [0.5, 0]);
  assert.deepEqual(smoothDamp(0.2, 0.5, 0, 0, 16.7), [0.5, 0]);
  assert.deepEqual(smoothDamp(0.2, 0.5, 1, 100, 0), [0.2, 1]);
  assert.deepEqual(smoothDamp(0.49995, 0.5, 0.01, 100, 16.7, 1e-4), [0.5, 0]);
});

test("easeTowards approaches monotonically and never passes the target", () => {
  let x = 0;
  for (let i = 0; i < 60; i++) {
    const next = easeTowards(x, 1, 50, 16.7);
    assert.ok(next > x && next < 1);
    x = next;
  }
  assert.ok(1 - x < 1e-6);
  assert.ok(Math.abs(easeTowards(1, 0, 50, 16.7) - Math.exp(-16.7 / 50)) < 1e-12);
  assert.equal(easeTowards(0.3, 1, 0, 16.7), 1);
});

test("yearX is ridgeU's inverse and weekX is yearX at a week", () => {
  const shape = createRidgeShape(WEEKS);
  for (const cam of [0.8, 1, 1.3]) {
    for (const u of [0, 0.37, 1]) assert.ok(Math.abs(ridgeU(yearX(u, cam), cam) - u) < 1e-12);
    assert.equal(weekX(shape, 26, cam), yearX(26 / 52, cam));
  }
});

// Year positions and cameras covering mid-year, the blended edges, a pan and a glide between weeks.
const MARKER_CASES = [[40 / 52, 1, 7], [12.37 / 52, 1, 0], [0.003, 1, 31.2], [51.5 / 52, 1.06, 3], [30.6 / 52, 0.9, 12]] as const;
const MARKER_COLOURS = { dark: [DUSK.sun, DUSK.layers[2]], light: [DAWN.sun, DAWN.layers[2]] } as const;

// The marker's pixels: those in its two exact (undithered) colours. Dawn's sun colour can also come out of the quantiser,
// so the bounding box comes from the ring colour, which never can.
function markerPixels(data: Uint8ClampedArray, W: number, H: number, ring: Rgb) {
  const at: [number, number][] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (data[i] === ring[0] && data[i + 1] === ring[1] && data[i + 2] === ring[2]) at.push([x, y]);
  }
  if (!at.length) return null;
  const xs = at.map((p) => p[0]);
  const ys = at.map((p) => p[1]);
  return { count: at.length, cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

test("the hover marker is a pixel diamond centred on the drawn crest, in either scheme", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(1024, 640);
  const W = 256;
  const H = 160;
  for (const scheme of ["dark", "light"] as const) {
    const [sun, ring] = MARKER_COLOURS[scheme];
    for (const [u, cam, t] of MARKER_CASES) {
      r.draw({ cam, t, scheme, marker: { u, alpha: 1 } });
      const m = markerPixels(state.last!.data, W, H, ring);
      assert.ok(m, `${scheme} u ${u}: no marker`);
      assert.equal(m.count, 8, "ring of the 5 x 5 diamond");
      const column = Math.floor(yearX(u, cam) * W);
      assert.equal(m.cx, column);
      // Centred on the first front-range row of that column, as the prototype draws it.
      assert.equal(m.cy, Math.floor(prototypeFrontTop(WEEKS, 1024, 640, column, cam, t) * H) + 1, `${scheme} u ${u} cam ${cam}`);
      const centre = (m.cy * W + m.cx) * 4;
      assert.deepEqual([...state.last!.data.slice(centre, centre + 3)], [...sun]);
      // crestAt names the same point.
      const c = r.crestAt(u, cam);
      assert.equal(c.x, column / W);
      assert.equal(Math.floor(c.y * H) + 1, m.cy);
    }
  }
});

test("crestAt snaps to the drawn column, or follows u exactly, and crest is crestAt at a week", () => {
  const { canvas } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(1024, 640);
  r.draw({ cam: 1, t: 0, scheme: "dark" });
  assert.deepEqual(r.crest(17, 1.02), r.crestAt(17 / 52, 1.02));
  const exact = r.crestAt(0.4321, 1, true);
  assert.equal(exact.x, yearX(0.4321, 1));
  assert.ok(Math.abs(exact.y - ridgeTop(createRidgeShape(WEEKS).level(0.4321))) < 1e-12);
});

test("the marker gliding between weeks stays on the ridge and never steps back", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(1024, 640);
  let [u, v] = [10 / 52, 0];
  const target = 30 / 52;
  const start = Math.floor(yearX(u, 1) * 256);
  const end = Math.floor(yearX(target, 1) * 256);
  let lastColumn = start;
  let frames = 0;
  for (let frame = 0; frame < 120 && u !== target; frame++) {
    [u, v] = smoothDamp(u, target, v, 100, 16.7, 1e-4);
    r.draw({ cam: 1, t: 0, scheme: "dark", marker: { u, alpha: 1 } });
    const m = markerPixels(state.last!.data, 256, 160, DUSK.layers[2])!;
    assert.ok(m.cx >= lastColumn, `stepped back from ${lastColumn} to ${m.cx}`);
    // No frame jumps more than a seventh of the way.
    assert.ok(m.cx - lastColumn <= (end - start) / 7, `jumped ${m.cx - lastColumn} of ${end - start} columns`);
    assert.equal(m.cy, Math.floor(prototypeFrontTop(WEEKS, 1024, 640, m.cx, 1, 0) * 160) + 1, `frame ${frame} off the ridge`);
    lastColumn = m.cx;
    frames++;
  }
  assert.equal(u, target);
  assert.equal(lastColumn, end);
  assert.ok(frames >= 10 && frames * 16.7 < 1000, `${frames} frames`);
});

test("the marker dissolves through the Bayer matrix as it fades and leaves no trace when hidden", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(1024, 640);
  r.draw({ cam: 1, t: 0, scheme: "dark" });
  const plain = state.last!.data.slice();
  r.draw({ cam: 1, t: 0, scheme: "dark", marker: { u: 0.5, alpha: 0 } });
  assert.ok(samePixels(state.last!.data, plain));
  const changed = (alpha: number) => {
    r.draw({ cam: 1, t: 0, scheme: "dark", marker: { u: 0.5, alpha } });
    let n = 0;
    for (let i = 0; i < plain.length; i += 4) if (state.last!.data[i] !== plain[i] || state.last!.data[i + 1] !== plain[i + 1] || state.last!.data[i + 2] !== plain[i + 2]) n++;
    return n;
  };
  const counts = [0.2, 0.5, 0.8, 1].map(changed);
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] > counts[i - 1], `dissolve ${counts}`);
  assert.equal(counts[3], 13, `dissolve ${counts}`);
});

test("the marker never lands in the cached sky", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(1024, 640);
  r.draw({ cam: 1, t: 0, scheme: "dark" });
  const plain = state.last!.data.slice();
  // The second and third draws at this camera build and then reuse the sky cache, both with the marker showing.
  // It stands on the summit, a crest high enough for the marker to overlap the sky.
  r.draw({ cam: 1, t: 0, scheme: "dark", marker: { u: 40 / 52, alpha: 1 } });
  r.draw({ cam: 1, t: 0, scheme: "dark", marker: { u: 40 / 52, alpha: 1 } });
  assert.ok(!samePixels(state.last!.data, plain));
  r.draw({ cam: 1, t: 0, scheme: "dark" });
  assert.ok(samePixels(state.last!.data, plain));
});
