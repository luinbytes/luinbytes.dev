import assert from "node:assert/strict";
import test from "node:test";

import { COLLAPSE_R, createSnow, isChristmas, type Snow } from "../lib/ridge/snow.ts";

// 800 x 400 px: 200 x 100 cells, with the ledge's lowest snow row at 60.
const W = 200;
const H = 100;
const BASE = 60;
const FRAME = 1 / 60;

function seeded() {
  let s = 7;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
function world() {
  const snow = createSnow(seeded());
  snow.resize(W * 4, H * 4);
  snow.setLedge({ x: 0.1, y: BASE / H, w: 0.8 });
  let now = 0;
  const run = (seconds: number, still = true) => {
    for (let t = 0; t < seconds; t += FRAME) snow.step(FRAME, 0, still);
    now += seconds * 1000;
  };
  /** Drags the pointer along the points, `cells` a frame. */
  const drag = (points: [number, number][], cells = 1) => {
    let [x, y] = points[0];
    snow.move(x / W, y / H, now);
    for (const [tx, ty] of points.slice(1)) {
      const n = Math.max(1, Math.ceil(Math.hypot(tx - x, ty - y) / cells));
      for (let k = 1; k <= n; k++) {
        now += FRAME * 1000;
        snow.move((x + ((tx - x) * k) / n) / W, (y + ((ty - y) * k) / n) / H, now);
        snow.step(FRAME, 0, true);
      }
      [x, y] = [tx, ty];
    }
  };
  /** Rolls a ball and lets it come to rest. */
  const roll = (from: number, to: number) => {
    drag([[from, 30], [from, BASE]], 200);
    drag([[from, BASE], [to, BASE]]);
    drag([[to, BASE], [to, 20]], 200);
    run(4);
  };
  const middle = (s: { r: number[] }) => BASE - s.r[0];
  const pick = (i: number) => {
    const s = snow.stacks()[i];
    assert.ok(snow.press(s.x / W, middle(s) / H, now), "nothing to pick up");
    return s;
  };
  return { snow, run, drag, roll, pick, release: () => snow.release(now) };
}
const total = (snow: Snow) => snow.depth().reduce((a, b) => a + b, 0);

test("the theme runs from 1 December to 6 January", () => {
  const on = (month: number, day: number) => isChristmas(new Date(2026, month, day, 12));
  assert.deepEqual([on(10, 30), on(11, 1), on(11, 31), on(0, 1), on(0, 6), on(0, 7)], [false, true, true, true, true, false]);
});

test("falling snow builds up on the ledge", () => {
  const { snow, run } = world();
  const before = total(snow);
  run(60, false);
  assert.ok(total(snow) > before * 1.15, `${before} to ${total(snow)}`);
  assert.ok(Math.max(...snow.depth()) <= 4);
});

test("a rolled ball takes the snow it crosses and coasts on past the pointer", () => {
  const { snow, drag, run } = world();
  drag([[40, BASE], [70, BASE]]);
  const [ball] = snow.stacks();
  assert.ok(ball.v > 0);
  run(4);
  const [rested] = snow.stacks();
  assert.equal(rested.v, 0);
  assert.ok(rested.x > ball.x + 5, `${ball.x} to ${rested.x}`);
  assert.ok(rested.r[0] > ball.r[0]);
  assert.ok(snow.depth()[60 - 21] < 1);
});

test("a ball rolled too big collapses back into a heap", () => {
  const { snow, drag } = world();
  let biggest = 0;
  drag([[30, 30], [30, BASE]], 200);
  for (let x = 30; x < 170 && (x < 40 || snow.stacks().length); x++) {
    drag([[x, BASE], [x + 1, BASE]]);
    biggest = Math.max(biggest, ...snow.stacks().map((s) => s.r[0]));
  }
  assert.ok(biggest > COLLAPSE_R * 0.8 && biggest < COLLAPSE_R, String(biggest));
  assert.equal(snow.stacks().length, 0);
  assert.ok(Math.max(...snow.depth()) > 4);
});

test("dropping one ball on another makes a snowman with the bigger ball below, and its head lifts off again", () => {
  const { snow, roll, pick, drag, release, run } = world();
  roll(30, 45);
  roll(160, 130);
  assert.equal(snow.stacks().length, 2);
  const big = pick(1);
  const small = snow.stacks()[0];
  drag([[big.x, BASE - big.r[0]], [big.x, 30], [small.x, 30]]);
  run(0.2);
  release();
  run(2);
  const [man, ...rest] = snow.stacks();
  assert.equal(rest.length, 0);
  assert.equal(man.r.length, 2);
  assert.ok(man.r[0] > man.r[1]);
  pick(0);
  assert.deepEqual(snow.stacks()[0].r, [man.r[0]]);
});

test("a ball let go of at rest drops where it is; a flung one flies on and knocks a snowman apart", () => {
  const { snow, roll, pick, drag, release, run } = world();
  roll(25, 35);
  roll(90, 100);
  roll(175, 165);
  assert.equal(snow.stacks().length, 3);
  const head = pick(0);
  const body = snow.stacks()[0];
  drag([[head.x, 30], [30, 40]]);
  run(0.2);
  release();
  run(2);
  assert.ok(Math.abs(snow.stacks()[0].x - 30) < 1, "the ball did not drop straight down");

  pick(0);
  drag([[30, 30], [body.x, 30]]);
  run(0.2);
  release();
  run(2);
  assert.deepEqual(snow.stacks().map((s) => s.r.length), [2, 1]);

  pick(1);
  drag([[body.x + 45, 46], [body.x + 15, 46]], 2);
  release();
  run(3);
  assert.ok(snow.stacks().every((s) => s.r.length === 1), "the snowman still stands");
});

test("everything comes to rest, so the page goes back to its idle frame rate", () => {
  const { snow, roll, run } = world();
  roll(40, 60);
  run(3);
  assert.equal(snow.busy(), false);
});
