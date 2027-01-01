import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { TENT_W, FIRE_W, pitchCamp } from "../lib/ridge/camp.ts";
import { createRidgeRenderer, type RidgeFrame } from "../lib/ridge/index.ts";
import { DAWN, DUSK, discHeight, hexToRgb, type Rgb } from "../lib/ridge/math.ts";
import { moonLit, moonPhase, skyAtTime } from "../lib/ridge/sky.ts";

const WEEKS = Array.from({ length: 53 }, (_, i) => (i === 40 ? 500 : Math.round(40 + 30 * Math.sin(i * 0.7))));
const at = (hour: number, minute = 0) => new Date(2026, 11, 23, hour, minute);
const FIRE_LOGS = [0x3a, 0x22, 0x30]; // only a fire has them; its core colour also lights the doorway

function scene(width: number, height: number) {
  let data: Uint8ClampedArray = new Uint8ClampedArray();
  const canvas = {
    getContext: () => ({
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { data: Uint8ClampedArray }) => { data = img.data; },
    }),
  } as unknown as HTMLCanvasElement;
  const r = createRidgeRenderer(canvas, { weeks: WEEKS });
  r.resize(width, height);
  return { r, draw: (frame: RidgeFrame) => { r.draw(frame); return data.slice(); } };
}
const count = (data: Uint8ClampedArray, [r, g, b]: number[]) => {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] === r && data[i + 1] === g && data[i + 2] === b) n++;
  return n;
};

/** Not deepEqual: on a frame's worth of differing pixels its diff runs the machine out of memory. */
const samePixels = (a: Uint8ClampedArray, b: Uint8ClampedArray) => Buffer.from(a).equals(Buffer.from(b));

test("the sky is Dusk at sunset and Dawn at sunrise", () => {
  assert.equal(skyAtTime(at(18, 30), "dark").palette, DUSK);
  assert.equal(skyAtTime(at(6, 15), "light").palette, DAWN);
});

test("the sun is highest around noon, the moon has the night, and each sets behind the ranges", () => {
  assert.equal(skyAtTime(at(12, 30), "dark").disc.climb, 1);
  assert.equal(skyAtTime(at(12, 30), "dark").disc.phase, null);
  assert.notEqual(skyAtTime(at(0, 30), "dark").disc.phase, null);
  for (const [hour, minute] of [[5, 30], [19, 30]]) assert.ok(Math.abs(skyAtTime(at(hour, minute), "dark").disc.climb + 1) < 1e-9);
});

test("the moon is found where it shows, and not once it is behind the ranges", () => {
  const { r, draw } = scene(1440, 900);
  const night = skyAtTime(at(0, 30), "dark");
  draw({ cam: 0, t: 0, scheme: "dark", sky: night });
  const y = discHeight(1.6, night.disc.climb, 0);
  assert.ok(r.onDisc(night.disc.x, y, 0));
  assert.ok(!r.onDisc(night.disc.x + 0.08, y, 0));
  const dawn = skyAtTime(at(5, 29), "dark");
  draw({ cam: 0, t: 0, scheme: "dark", sky: dawn });
  assert.ok(!r.onDisc(dawn.disc.x, discHeight(1.6, dawn.disc.climb, 0), 0));
});

test("copy keeps its contrast against the sky at every hour", () => {
  const luminance = (c: Rgb) => c.reduce((sum, v, i) => {
    const s = v / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
  }, 0);
  // --dim, the fainter copy colour: Dusk's comes first in the stylesheet, then Dawn's.
  const dims = [...readFileSync("app/globals.css", "utf8").matchAll(/--dim: (#[0-9a-f]{6});/g)].map(([, hex]) => hexToRgb(hex));
  assert.equal(dims.length, 2);
  for (const [scheme, dim] of [["dark", dims[0]], ["light", dims[1]]] as const) {
    for (let m = 0; m < 24 * 60; m += 15) {
      for (const [stop, colour] of skyAtTime(at(0, m), scheme).palette.sky) {
        const [a, b] = [luminance(dim), luminance(colour)].sort((x, y) => y - x);
        const ratio = (a + 0.05) / (b + 0.05);
        assert.ok(ratio >= 4.5, `${scheme} ${Math.floor(m / 60)}:${m % 60} at ${stop}: ${ratio.toFixed(2)}`);
      }
    }
  }
});

test("the moon's phase matches known new and full moons", () => {
  const off = (iso: string, phase: number) => Math.abs(((moonPhase(new Date(iso)) - phase + 1.5) % 1) - 0.5);
  assert.ok(off("2024-04-08T18:21:00Z", 0) < 0.04); // the solar eclipse
  assert.ok(off("2025-03-14T06:55:00Z", 0.5) < 0.04); // the lunar eclipse
});

test("the lit side waxes from the right, fills, and wanes to the left", () => {
  const lit = (phase: number) => [moonLit(-0.5, 0, phase), moonLit(0.5, 0, phase)];
  assert.deepEqual(lit(0.01), [false, false]);
  assert.deepEqual(lit(0.25), [false, true]);
  assert.deepEqual(lit(0.5), [true, true]);
  assert.deepEqual(lit(0.75), [true, false]);
});

test("a panning camera redraws the moving sun over the cached sky as a fresh render would", () => {
  for (const [width, height] of [[1024, 640], [400, 800]]) {
    const sky = skyAtTime(at(12, 30), "dark");
    for (const start of [0.5, 2.5]) {
      const cached = scene(width, height);
      for (let i = 0; i < 4; i++) cached.draw({ cam: start, t: 0, scheme: "dark", sky });
      for (const cam of [start + 0.001, start + 0.0012, start + 0.002]) assert.ok(samePixels(cached.draw({ cam, t: 0, scheme: "dark", sky }), scene(width, height).draw({ cam, t: 0, scheme: "dark", sky })), `${width}x${height} cam ${cam}`);
    }
  }
});

test("a new sky replaces the cached one", () => {
  const s = scene(400, 240);
  const noon = { cam: 0, t: 0, scheme: "dark", sky: skyAtTime(at(12), "dark") } as const;
  for (let i = 0; i < 4; i++) s.draw(noon);
  const night = { ...noon, sky: skyAtTime(at(23), "dark") };
  assert.ok(samePixels(s.draw(night), scene(400, 240).draw(night)));
});

test("tents never overlap or leave the screen, and narrow screens pitch fewer", () => {
  for (const [width, count] of [[80, 3], [98, 4], [256, 11], [360, 14], [640, 14]]) {
    const pitches = pitchCamp(14, width);
    assert.equal(pitches.length, count, `${width}`);
    const size = TENT_W + 1 + FIRE_W;
    pitches.forEach(({ x }, i) => {
      assert.ok(x >= 0 && x + size <= width, `${width}: tent ${i} at ${x}`);
      if (i) assert.ok(x >= pitches[i - 1].x + size, `${width}: tent ${i} overlaps`);
    });
  }
  assert.deepEqual(pitchCamp(0, 360), []);
});

test("only recently pushed repos burn a fire, and only on Projects", () => {
  const s = scene(1440, 900);
  const fires = (cam: number) => count(s.draw({ cam, t: 0, scheme: "dark" }), FIRE_LOGS);
  s.r.setCamp([{ colour: null, lit: false }, { colour: null, lit: false }], 0.78);
  assert.equal(fires(2), 0);
  s.r.setCamp([{ colour: null, lit: true }, { colour: null, lit: false }], 0.78);
  const one = fires(2);
  assert.ok(one > 0);
  s.r.setCamp([{ colour: null, lit: true }, { colour: null, lit: true }], 0.78);
  assert.ok(fires(2) > one);
  for (const cam of [0, 1, 3]) assert.equal(fires(cam), 0);
  s.r.setCamp([{ colour: null, lit: true }], null);
  assert.equal(fires(2), 0);
  assert.deepEqual(s.r.tents(2), []);
});

test("a lit span changes only its own columns", () => {
  const s = scene(1024, 640);
  const plain = s.draw({ cam: 1, t: 0, scheme: "dark" });
  const lit = s.draw({ cam: 1, t: 0, scheme: "dark", span: { from: 0.4, to: 0.5, alpha: 1 } });
  const columns = new Set<number>();
  for (let i = 0; i < plain.length; i++) if (plain[i] !== lit[i]) columns.add((i >> 2) % 256);
  // The span lies between screen fractions 0.41 and 0.5, so it lights every column from 104 to 128.
  assert.deepEqual([Math.min(...columns), Math.max(...columns), columns.size], [104, 128, 25]);
});

test("no star shows through the sun", () => {
  const [width, height] = [1920, 1080];
  const W = width / 4;
  for (const [hour, minute] of [[8, 0], [17, 0], [17, 15]]) {
    const sky = skyAtTime(at(hour, minute), "dark");
    const draw = (stars: number) => scene(width, height).draw({ cam: 0, t: 0, scheme: "dark", sky: { ...sky, palette: { ...sky.palette, stars } } });
    const [night, bare] = [draw(sky.palette.stars), draw(0)];
    const stars = [...Array(night.length / 4).keys()].filter((i) => [0, 1, 2].some((c) => night[i * 4 + c] !== bare[i * 4 + c]));
    assert.ok(stars.length > 0);
    // The sun's radius is .09 of the screen's height.
    const onSun = stars.filter((i) => Math.hypot(((i % W) / W - sky.disc.x) * (width / height), Math.floor(i / W) / (height / 4) - discHeight(width / height, sky.disc.climb, 0)) < 0.09);
    assert.deepEqual(onSun, [], `${hour}:${minute}`);
  }
});
