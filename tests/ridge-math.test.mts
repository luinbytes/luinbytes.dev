import assert from "node:assert/strict";
import test from "node:test";
import {
  BAYER,
  DUSK,
  PAPER,
  RIDGE_BASELINE,
  createRidgeShape,
  hexToRgb,
  noise,
  ridgeU,
  summitOf,
} from "../lib/ridge/math.ts";
import { createRidgeRenderer } from "../lib/ridge/index.ts";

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
  const s = summitOf(shape, 1);
  assert.equal(s.week, 40);
  assert.ok(s.y < RIDGE_BASELINE, `y ${s.y}`);
  assert.ok(s.y >= RIDGE_BASELINE - 0.52 - 1e-12);
  assert.ok(Math.abs(ridgeU(s.x, 1) - 40 / 52) < 1e-12, "summit x lies on its week");
  assert.ok(Math.abs(summitOf(shape, 2).x - (s.x - 1)) < 1e-12);
  // The renderer exposes the same summit.
  const { canvas } = stubCanvas();
  assert.deepEqual(createRidgeRenderer(canvas, { weeks: WEEKS }).summit(1), s);
});

test("light scheme draws only the two Paper colours", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(800, 500);
  for (const cam of [0, 1, 1.5, 3]) {
    r.draw({ cam, t: 7, scheme: "light" });
    const d = state.last!.data;
    const seen = new Set<string>();
    for (let i = 0; i < d.length; i += 4) {
      assert.equal(d[i + 3], 255);
      seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
    }
    assert.deepEqual([...seen].sort(), PAPER.map((c) => c.join(",")).sort(), `cam ${cam}`);
  }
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

// Verbatim port of the prototype's render() (Pan motion, Dusk and Paper), used as the reference image.
function prototypeRender(weeks: number[], cssW: number, cssH: number, cam: number, t: number, paper: boolean) {
  const sky = DUSK.sky;
  const c = { skyC: sky, layC: DUSK.layers, hazeC: DUSK.haze, sunC: DUSK.sun, bgC: DUSK.bg };
  const bitC = PAPER;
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
      if (!paper && ty < .35) { const h = Math.sin((x * 12.9898 + y * 78.233) + Math.floor(cam * W * .25) * 12.9898) * 43758.5; if (h - Math.floor(h) > .996) col = mix(col, [255, 255, 255], .7); }
      for (let j = 0; j < 3; j++) { const tp = tops[j][x]; if (ty > tp) { const k = (ty - tp) * 4; col = mix(mix(c.layC[j], c.hazeC, (j === 2 ? .32 : .5) * (1 - k)), c.bgC, (ty - .74) * 2); } }
      const th = B[y & 7][x & 7] / 64 - .5, i = (y * W + x) * 4;
      if (paper) { let L = (col[0] * .3 + col[1] * .55 + col[2] * .15) / 255; L = Math.min(1, L * 1.9); L = 1 - L * .85; const o = bitC[L + th * .9 > .5 ? 1 : 0]; d[i] = o[0]; d[i + 1] = o[1]; d[i + 2] = o[2]; }
      else for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, Math.round((col[k] + th * 34) / 20) * 20));
      d[i + 3] = 255;
    }
  }
  return d;
}

test("matches the prototype's render pixel for pixel", () => {
  const { canvas, state } = stubCanvas();
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(1024, 640);
  for (const [cam, t, scheme] of [[0, 0, "dark"], [1, 12, "dark"], [1.6, 30, "light"], [3, 4.8, "dark"]] as const) {
    r.draw({ cam, t, scheme });
    const want = prototypeRender(WEEKS, 1024, 640, cam, t, scheme === "light");
    const got = state.last!.data;
    let diff = 0;
    for (let i = 0; i < want.length; i++) if (want[i] !== got[i]) diff++;
    assert.equal(diff, 0, `cam ${cam} ${scheme}: ${diff} channels differ`);
  }
});

test("hexToRgb and Bayer thresholds", () => {
  assert.deepEqual(hexToRgb("#090122"), [9, 1, 34]);
  assert.equal(BAYER.length, 64);
  assert.ok(Math.min(...BAYER) === -0.5 && Math.max(...BAYER) < 0.5);
});
