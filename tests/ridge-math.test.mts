import assert from "node:assert/strict";
import test from "node:test";
import {
  BAYER,
  DAWN,
  DUSK,
  MIN_RISE,
  RIDGE_BASELINE,
  createRidgeShape,
  hexToRgb,
  noise,
  quantise,
  ridgeTop,
  ridgeU,
  sunHeight,
  weekX,
  type Rgb,
} from "../lib/ridge/math.ts";
import { createRidgeRenderer } from "../lib/ridge/index.ts";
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
  assert.deepEqual(r.crest(40, 1), { x: s.x, y: s.y });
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
    const column = Math.round(s.x * W);
    assert.equal(s.x, column / W, "summit x is a drawn column");
    assert.ok(Math.abs(column / W - weekX(createRidgeShape(weeks), 52, cam)) < 1 / W);
    const drawn = prototypeFrontTop(weeks, 1024, 640, column, cam, t);
    assert.ok(Math.abs(s.y - drawn) < 1e-12, `cam ${cam} t ${t}: summit ${s.y} vs drawn ${drawn}`);
    // The unblended curve would have put the leader elsewhere.
    assert.ok(Math.abs(ridgeTop(createRidgeShape(weeks).level(1)) - drawn) > 1e-3);
  }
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
  const hi = [0, 1, 2].map((k) => Math.max(...all.map((c) => c[k])) + 30);
  for (const cam of [0, 1, 1.5, 3]) {
    r.draw({ cam, t: 7, scheme: "light" });
    const d = state.last!.data;
    for (let i = 0; i < d.length; i += 4) {
      assert.equal(d[i + 3], 255);
      for (let k = 0; k < 3; k++) {
        const v = d[i + k];
        assert.ok(v === 255 || v % 20 === 0, `cam ${cam}: channel ${v} is not posterised`);
        assert.ok(v >= lo[k] && v <= hi[k], `cam ${cam}: channel ${k} = ${v} is outside Dawn's range ${lo[k]}..${hi[k]}`);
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
  // Dawn has no stars: the upper sky holds no near-white specks.
  let bright = 0;
  for (let y = 0; y < Math.floor(H * 0.35); y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255) bright++;
  }
  assert.equal(bright, 0);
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
    assert.deepEqual(cached.state.last!.data, fresh.state.last!.data, scheme);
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
