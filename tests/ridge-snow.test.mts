import assert from "node:assert/strict";
import test from "node:test";

import { COLLAPSE_R, createSnow, type Snow } from "../lib/ridge/snow.ts";
import { DUSK } from "../lib/ridge/math.ts";

// 800 x 400 px: 200 x 100 cells, with the ledge's lowest snow row at 60.
const W = 200;
const H = 100;
const BASE = 60;
const FRAME = 1 / 60;

function seeded() {
  let s = 7;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
const stacks = (snow: Snow) => snow.ledges()[0].stacks;
const depth = (snow: Snow) => snow.ledges()[0].depth;
function world(snowing = true) {
  const snow = createSnow(seeded());
  snow.resize(W * 4, H * 4);
  snow.setLedges([{ key: "bar", stop: 0, x: 0.1, y: BASE / H, w: 0.8 }]);
  if (snowing) {
    snow.turn();
    snow.step(0, 0, true); // Reduced motion: all at once.
  }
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
    const s = stacks(snow)[i];
    assert.ok(snow.press(s.x / W, middle(s) / H, now), "nothing to pick up");
    return s;
  };
  return { snow, run, drag, roll, pick, release: () => snow.release(now) };
}
const total = (snow: Snow) => depth(snow).reduce((a, b) => a + b, 0);

test("falling snow builds up on the ledge", () => {
  const { snow, run } = world();
  const before = total(snow);
  run(60, false);
  assert.ok(total(snow) > before * 1.15, `${before} to ${total(snow)}`);
  assert.ok(Math.max(...depth(snow)) <= 4);
});

/** Steps with motion until `done`, checking that nothing jumps on the way. */
function weather(snow: Snow, done: () => boolean) {
  for (let t = 0; t < 40; t += FRAME) {
    if (done()) return t;
    const before = { cover: snow.cover(), depth: depth(snow) };
    snow.step(FRAME, 0, false);
    assert.ok(Math.abs(snow.cover() - before.cover) < 0.01);
    // A flake settles at most 2 in a column twice over.
    depth(snow).forEach((d, i) => assert.ok(Math.abs(d - before.depth[i]) <= 4.1, `column ${i}: ${before.depth[i]} to ${d}`));
  }
  return assert.fail("the weather never finished changing");
}
const flakes = (snow: Snow) => {
  let n = 0;
  snow.paint({ put: (_x, y) => { if (y >= 0 && y < BASE - 20) n++; }, palette: DUSK, cam: 0 });
  return n;
};

test("snow starts with a few flakes, thickens, then settles", () => {
  const { snow, run } = world(false);
  assert.ok(snow.gone());
  snow.turn();
  run(1.5, false);
  const first = flakes(snow);
  assert.ok(first > 0);
  assert.equal(snow.cover(), 0);
  assert.equal(total(snow), 0);
  weather(snow, () => !snow.busy());
  assert.ok(flakes(snow) > first);
  assert.equal(snow.cover(), 1);
  assert.ok(total(snow) > 160);
});

test("stopping thins the fall, then melts the snow and a snowman with it", () => {
  const { snow, roll, pick, drag, release, run } = world();
  roll(40, 75);
  roll(165, 130);
  const [, right] = stacks(snow);
  pick(0);
  drag([[60, 30], [right.x, 30]], 2);
  run(0.3);
  release();
  run(3);
  assert.equal(stacks(snow).length, 1);
  snow.turn();
  run(1, false);
  assert.equal(snow.cover(), 1); // Still falling: nothing melts yet.
  weather(snow, () => snow.gone());
  assert.equal(total(snow), 0);
  assert.deepEqual(stacks(snow), []);
  assert.ok(!snow.busy());
  let drawn = 0;
  snow.paint({ put: () => drawn++, palette: DUSK, cam: 0 });
  assert.equal(drawn, 0);
});

test("turned around partway, the weather carries on from where it is", () => {
  const { snow } = world(false);
  snow.turn();
  weather(snow, () => snow.cover() > 0.5);
  snow.turn();
  weather(snow, () => snow.cover() < 0.25);
  assert.ok(total(snow) > 0);
  snow.turn();
  weather(snow, () => !snow.busy());
  assert.equal(snow.cover(), 1);
  snow.turn();
  weather(snow, () => snow.gone());
});

test("a rolled ball takes the snow it crosses and coasts on past the pointer", () => {
  const { snow, drag, run } = world();
  drag([[40, BASE], [70, BASE]]);
  const [ball] = stacks(snow);
  assert.ok(ball.v > 0);
  run(4);
  const [rested] = stacks(snow);
  assert.equal(rested.v, 0);
  assert.ok(rested.x > ball.x + 5, `${ball.x} to ${rested.x}`);
  assert.ok(rested.r[0] > ball.r[0]);
  assert.ok(depth(snow)[60 - 21] < 1);
});

test("a ball rolled too big collapses back into a heap", () => {
  const { snow, drag } = world();
  let biggest = 0;
  drag([[30, 30], [30, BASE]], 200);
  for (let x = 30; x < 170 && (x < 40 || stacks(snow).length); x++) {
    drag([[x, BASE], [x + 1, BASE]]);
    biggest = Math.max(biggest, ...stacks(snow).map((s) => s.r[0]));
  }
  assert.ok(biggest > COLLAPSE_R * 0.8 && biggest < COLLAPSE_R, String(biggest));
  assert.equal(stacks(snow).length, 0);
  assert.ok(Math.max(...depth(snow)) > 4);
});

/** A small ball on the left and a big one on the right, then ball `from` dropped onto the other. */
function dropOnto(from: 0 | 1) {
  const w = world();
  w.roll(30, 34);
  w.roll(160, 130);
  assert.equal(stacks(w.snow).length, 2);
  const [small, big] = stacks(w.snow);
  assert.ok(big.r[0] > small.r[0] * 1.2, `${small.r[0]} and ${big.r[0]}`);
  const dropped = w.pick(from);
  const target = stacks(w.snow)[0];
  w.drag([[dropped.x, BASE - dropped.r[0]], [dropped.x, 30], [target.x, 30]]);
  w.run(0.2);
  w.release();
  return { ...w, small, big, target };
}

test("a big ball dropped on a smaller one squashes it into the snow", () => {
  const { snow, run, big, target } = dropOnto(1);
  const before = total(snow);
  run(2);
  const [left, ...rest] = stacks(snow);
  assert.equal(rest.length, 0);
  assert.deepEqual(left.r, big.r);
  assert.ok(Math.abs(left.x - target.x) < 1);
  assert.ok(total(snow) > before, "the small ball's snow is gone");
});

test("dropping a ball on a bigger one makes a snowman, and its head lifts off again", () => {
  const { snow, run, pick } = dropOnto(0);
  run(2);
  const [man, ...rest] = stacks(snow);
  assert.equal(rest.length, 0);
  assert.equal(man.r.length, 2);
  assert.ok(man.r[0] > man.r[1]);
  pick(0);
  assert.deepEqual(stacks(snow)[0].r, [man.r[0]]);
});

test("a ball let go of at rest drops where it is; a flung one flies on and knocks a snowman apart", () => {
  const { snow, roll, pick, drag, release, run } = world();
  roll(25, 35);
  roll(90, 100);
  roll(175, 165);
  assert.equal(stacks(snow).length, 3);
  const head = pick(0);
  const body = stacks(snow)[0];
  drag([[head.x, 30], [30, 40]]);
  run(0.2);
  release();
  run(2);
  assert.ok(Math.abs(stacks(snow)[0].x - 30) < 1, "the ball did not drop straight down");

  pick(0);
  drag([[30, 30], [body.x, 30]]);
  run(0.2);
  release();
  run(2);
  assert.deepEqual(stacks(snow).map((s) => s.r.length), [2, 1]);

  pick(1);
  drag([[body.x + 45, 46], [body.x + 15, 46]], 2);
  release();
  run(3);
  assert.deepEqual(stacks(snow).map((s) => s.r.length), [1, 1], "the snowman is not two loose balls");
});

test("everything comes to rest, so the page goes back to its idle frame rate", () => {
  const { snow, drag, run } = world();
  drag([[40, BASE], [60, BASE]]);
  assert.equal(snow.busy(), true, "a coasting ball needs frames");
  run(7);
  assert.equal(snow.busy(), false);
});

test("every ledge at rest on screen collects snow, and one in another section waits for the camera", () => {
  const snow = createSnow(seeded());
  snow.resize(W * 4, H * 4);
  const boxes = [{ key: "home", stop: 0, x: 0, y: 0.4, w: 1 }, { key: "list", stop: 2, x: 0, y: 0.4, w: 1 }, { key: "line", stop: null, x: 0, y: 0.9, w: 1 }];
  snow.setLedges(boxes);
  snow.turn();
  snow.step(0, 0, true);
  const depths = () => snow.ledges().map(({ depth }) => depth.reduce((a, b) => a + b, 0));
  const start = depths();
  for (let t = 0; t < 40; t += FRAME) snow.step(FRAME, 2, false);
  const [home, list, line] = depths();
  assert.equal(home, start[0]);
  assert.ok(list > start[1] && line > start[2]);
  // Laying the same ledges out again keeps their snow.
  snow.setLedges(boxes);
  assert.deepEqual(depths(), [home, list, line]);
});

test("a ball its neighbour nudges past the end of the ledge does not hang there", () => {
  const { snow, roll, pick, drag, run, release } = world();
  const end = 179; // the ledge runs from 21 for 158 cells
  roll(25, 35);
  roll(175, 165);
  const drop = (i: number, x: number) => {
    const { x: from } = pick(i);
    drag([[from, 30], [x, 30]]);
    run(0.2);
    release();
    run(2);
  };
  drop(1, end - 6);
  drop(0, end - 1);
  assert.ok(stacks(snow).every(({ x }) => x <= end), "a ball rests past the end");
});
