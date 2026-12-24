// The Christmas snow: flakes that fall over the scene and settle on a ledge (the search bar), and the snowballs rolled out of it.
// Everything is in the renderer's low-res pixels ("cells") and seconds. No canvas or DOM here.

import { BAYER, PIXEL, clamp01, hexToRgb, type Rgb, type RidgePalette } from "./math.ts";

/** The theme runs from 1 December to 6 January on the visitor's clock. */
export const isChristmas = (at: Date) => at.getMonth() === 11 || (at.getMonth() === 0 && at.getDate() <= 6);

/** Snow settles this deep and no deeper; it starts at START. A crumbled ball heaps higher until it slides flat and packs down. */
const MAX_DEPTH = 4;
const START_DEPTH = 2.4;
/** The steepest step between columns that holds without sliding. */
const REPOSE = 0.6;
/** What a rolling ball leaves behind it. */
const RESIDUE = 0.6;
/** Rolled snow packs loosely: a ball's area grows by more than it lifts. */
const PACKING = 1.3;
const SEED_R = 1.3;
/** A ball this big can't hold itself up. */
export const COLLAPSE_R = 7.5;
/** Balls below this left alone melt back into the snow after CRUMB_LIFE. */
const CRUMB_R = 2.2;
const CRUMB_LIFE = 3;
const MAX_STACK = 3;
const MAX_STACKS = 9;
/** Balls in a snowman sink into each other a little. */
const NEST = 0.8;
const GRAVITY = 170;
/** How quickly a rolling ball loses speed, per second. */
const FRICTION = 2.2;
const MAX_SPEED = 260;
/** A flung ball breaks on the ledge above BREAK_SPEED, and knocks a snowman apart above TOPPLE_SPEED. */
const BREAK_SPEED = 150;
const TOPPLE_SPEED = 45;
/** How far above the ledge a finger still reaches the snow. */
const FINGER = 10;
/** A pointer that stopped this long (seconds) before letting go drops the ball instead of flinging it. */
const FLING_WINDOW = 0.08;

const WHITE: Rgb = [255, 255, 255];
const COAL = hexToRgb("#1d1330");
const CARROT = hexToRgb("#f0703c");
const SCARF = hexToRgb("#d8434e");
const SCARF_SHADE = hexToRgb("#a32c40");
const TWIG = hexToRgb("#6b4636");

interface Flake { x: number; y: number; speed: number; phase: number; near: boolean }
interface Puff { x: number; y: number; vx: number; vy: number; life: number }
/** A ball in the air. One knocked off a snowman is `tumbling`: it lands beside the others, not back on top. */
interface Loose { x: number; y: number; vx: number; vy: number; r: number; spin: number; tumbling?: boolean }
/** Balls standing on the ledge, radii from the bottom up: one is a snowball and can roll, more are a snowman. */
export interface Stack { x: number; v: number; spin: number; rest: number; r: number[] }
interface Ledge { x: number; w: number; base: number }

export interface SnowPaint {
  put(x: number, y: number, c: Rgb): void;
  width: number;
  height: number;
  palette: RidgePalette;
  cam: number;
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const speedLimit = (v: number) => Math.max(-MAX_SPEED, Math.min(MAX_SPEED, v));
/** The deepest settled snow at column `i` of `n`: it rounds off at the ledge's ends. */
const depthCap = (i: number, n: number) => Math.min(MAX_DEPTH, 1 + Math.min(i, n - 1 - i) * 0.6);

export function createSnow(random: () => number = Math.random) {
  let W = 0;
  let H = 0;
  let flakes: Flake[] = [];
  let puffs: Puff[] = [];
  let ledge: Ledge | null = null;
  let depth = new Float64Array(0);
  let stacks: Stack[] = [];
  let loose: Loose[] = [];
  let held: Loose | null = null;
  let pointer: { x: number; y: number; at: number; vx: number; vy: number } | null = null;
  let touched = false; // the pointer changed something since the last step

  function resize(cssWidth: number, cssHeight: number) {
    const w = Math.max(1, Math.ceil(cssWidth / PIXEL));
    const h = Math.max(1, Math.ceil(cssHeight / PIXEL));
    if (w === W && h === H) return;
    W = w;
    H = h;
    const count = Math.round(Math.max(36, Math.min(220, (W * H) / 800)));
    flakes = Array.from({ length: count }, () => {
      const near = random() < 0.4;
      return { x: random() * W, y: random() * H, speed: near ? 9 + random() * 5 : 5 + random() * 3, phase: random() * 7, near };
    });
  }

  /** Lays the ledge as viewport fractions (null takes it away). Snow and snowmen on it stay through a resize. */
  function setLedge(box: { x: number; y: number; w: number } | null) {
    if (!box) {
      ledge = null;
      stacks = [];
      loose = [];
      puffs = [];
      held = null;
      return;
    }
    const x = Math.ceil(box.x * W) + 1;
    const next = { x, w: Math.max(1, Math.floor((box.x + box.w) * W) - 1 - x), base: Math.floor(box.y * H) };
    const old = ledge;
    if (old && old.x === next.x && old.w === next.w && old.base === next.base) return;
    ledge = next;
    if (old?.w !== next.w) {
      const wave = random() * 7;
      depth = Float64Array.from({ length: next.w }, (_, i) =>
        Math.min(depthCap(i, next.w), START_DEPTH + 0.7 * Math.sin(i * 0.11 + wave) + 0.4 * Math.sin(i * 0.31 + wave * 2)));
    }
    if (!old) return;
    for (const s of stacks) s.x = next.x + ((s.x - old.x) / old.w) * next.w;
    for (const b of loose) {
      b.x += next.x - old.x;
      b.y += next.base - old.base;
    }
  }

  /** The ledge's surface: the bottom edge of its lowest snow row. */
  const floor = () => ledge!.base + 1;
  const centreY = (s: Stack, i: number) => {
    let y = floor() - RESIDUE - s.r[0];
    for (let k = 1; k <= i; k++) y -= (s.r[k - 1] + s.r[k]) * NEST;
    return y;
  };
  const topOf = (s: Stack) => s.r.length - 1;

  function burst(x: number, y: number, r: number) {
    for (let i = 0; i < Math.round(r * 4); i++) {
      const angle = random() * Math.PI * 2;
      const force = 10 + random() * 30;
      puffs.push({ x: x + Math.cos(angle) * r * 0.6, y: y + Math.sin(angle) * r * 0.6, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force - 18, life: 0.4 + random() * 0.5 });
    }
  }

  /** A ball comes apart: its snow heaps back onto the ledge under it. */
  function crumble(x: number, y: number, r: number, showy = true) {
    if (showy) burst(x, y, r);
    if (!ledge) return;
    const reach = Math.max(2, r * 1.4);
    const area = (Math.PI * r * r) / PACKING;
    for (let i = Math.max(0, Math.ceil(x - reach - ledge.x)); i < ledge.w && i <= x + reach - ledge.x; i++) {
      depth[i] += (area * (1 - Math.abs(ledge.x + i - x) / reach)) / reach;
    }
  }

  const remove = <T>(list: T[], item: T) => {
    const i = list.indexOf(item);
    if (i >= 0) list.splice(i, 1);
  };

  /** Rolls a lone ball to `to`: it takes up the snow it crosses, stops at a neighbour, falls off the ends and collapses when too big. */
  function roll(s: Stack, to: number) {
    if (!ledge) return;
    const from = s.x;
    const dir = Math.sign(to - from);
    if (!dir) return;
    for (const o of stacks) {
      if (o === s || Math.sign(o.x - from) !== dir) continue;
      const stop = o.x - dir * (o.r[0] + s.r[0]) * 0.95;
      if ((to - stop) * dir <= 0) continue;
      to = (stop - from) * dir > 0 ? stop : from;
      if (o.r.length === 1) o.v = s.v * 0.8; // One ball knocks the next along.
      s.v = o.r.length === 1 ? s.v * 0.2 : -s.v * 0.25;
    }
    let area = Math.PI * s.r[0] ** 2;
    for (let c = Math.round(from); c !== Math.round(to); ) {
      c += dir;
      const i = c - ledge.x;
      if (i < 0 || i >= ledge.w || depth[i] <= RESIDUE) continue;
      area += (depth[i] - RESIDUE) * PACKING;
      depth[i] = RESIDUE;
    }
    s.r[0] = Math.sqrt(area / Math.PI);
    s.spin += (to - from) / s.r[0];
    s.x = to;
    s.rest = 0;
    if (s.r[0] >= COLLAPSE_R) {
      remove(stacks, s);
      crumble(s.x, centreY(s, 0), s.r[0]);
    } else if (to < ledge.x || to > ledge.x + ledge.w) {
      remove(stacks, s);
      loose.push({ x: to, y: centreY(s, 0), vx: s.v || dir * 12, vy: 0, r: s.r[0], spin: s.spin });
    }
  }

  /** Stands a landed ball on the ledge, beside whatever is already there. */
  function settle(b: Loose) {
    const s: Stack = { x: b.x, v: b.vx * 0.6, spin: b.spin, rest: 0, r: [b.r] };
    for (const o of stacks) {
      const room = (o.r[0] + b.r) * 0.95;
      if (Math.abs(o.x - s.x) < room) s.x = o.x + (s.x < o.x ? -room : room);
    }
    const crowded = stacks.some((o) => Math.abs(o.x - s.x) < (o.r[0] + b.r) * 0.9);
    if (crowded) return crumble(b.x, b.y, b.r);
    stacks.push(s);
  }

  function topple(s: Stack, vx: number) {
    remove(stacks, s);
    s.r.forEach((r, i) => loose.push({ x: s.x, y: centreY(s, i), vx: vx * (0.35 + 0.25 * i), vy: -14 - 12 * i, r, spin: 0, tumbling: true }));
  }

  /** Moves an airborne ball; false once it has landed, broken or left. */
  function fly(b: Loose, dt: number): boolean {
    // Small steps, so a fast ball can't pass through the ledge or a snowman.
    const steps = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vy) * dt) / 2));
    const h = dt / steps;
    for (let n = 0; n < steps; n++) {
      b.vy += GRAVITY * h;
      b.x += b.vx * h;
      b.y += b.vy * h;
      b.spin += (b.vx * h) / b.r;
      if (!ledge) return b.y < H + b.r;
      for (const s of stacks) {
        const top = topOf(s);
        const topY = centreY(s, top);
        // Coming down onto the top ball: it joins the snowman, the biggest ball settling lowest.
        if (!b.tumbling && b.vy > 0 && b.y < topY && Math.abs(b.x - s.x) < Math.max(b.r, s.r[top]) && topY - b.y < (b.r + s.r[top]) * NEST + 1 && s.r.length < MAX_STACK && Math.abs(b.vx) < TOPPLE_SPEED * 2) {
          s.r.push(b.r);
          s.r.sort((p, q) => q - p);
          s.v = 0;
          return false;
        }
        const hit = s.r.some((r, i) => Math.hypot(b.x - s.x, b.y - centreY(s, i)) < (r + b.r) * 0.8);
        if (hit && Math.abs(b.vx) > TOPPLE_SPEED) {
          topple(s, b.vx);
          crumble(b.x, b.y, b.r);
          return false;
        }
      }
      if (b.vy > 0 && b.x >= ledge.x && b.x <= ledge.x + ledge.w && b.y + b.r >= floor() - RESIDUE && b.y < floor() + b.r) {
        if (Math.hypot(b.vx, b.vy) > BREAK_SPEED) crumble(b.x, b.y, b.r);
        else settle(b);
        return false;
      }
      if (b.y > H + b.r || b.x < -b.r - 40 || b.x > W + b.r + 40) return false;
    }
    return true;
  }

  function land(x: number, amount: number) {
    if (!ledge) return;
    const i = Math.floor(x) - ledge.x;
    // A flake tumbles to the lowest spot beside it.
    let low = -1;
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < ledge.w && (low < 0 || depth[k] < depth[low])) low = k;
    if (low >= 0) depth[low] = Math.max(depth[low], Math.min(depthCap(low, ledge.w), depth[low] + amount));
  }

  /** Advances by `dt` seconds. `still` (reduced motion) holds the flakes; a ball someone moved still finishes its roll. */
  function step(dt: number, cam: number, still: boolean) {
    touched = false;
    const home = Math.abs(cam) < 0.01;
    if (!still) {
      for (const f of flakes) {
        const before = f.y;
        f.phase += dt;
        f.x += Math.sin(f.phase * 1.3) * dt * 3;
        f.y += f.speed * dt;
        const sx = flakeX(f, cam);
        const i = ledge && home ? Math.floor(sx) - ledge.x : -1;
        const landed = ledge && i >= 0 && i < ledge.w && f.near && before <= floor() - depth[i] && f.y >= floor() - depth[i];
        if (landed) land(sx, 2);
        if (landed || f.y > H) {
          f.y = -1;
          f.x = random() * W;
        }
      }
    }
    if (!ledge) return;
    // Steep snow slides until it lies flat enough, and off the ends.
    for (let i = 0; i <= ledge.w; i++) {
      const a = i ? depth[i - 1] : 0;
      const b = i < ledge.w ? depth[i] : 0;
      const spill = Math.sign(a - b) * Math.max(0, Math.abs(a - b) - REPOSE) * Math.min(0.4, dt * 6);
      if (i) depth[i - 1] -= spill;
      if (i < ledge.w) depth[i] += spill;
    }
    const sink = dt * 0.4;
    for (let i = 0; i < ledge.w; i++) if (depth[i] > MAX_DEPTH) depth[i] = Math.max(MAX_DEPTH, depth[i] - sink);
    for (const s of [...stacks]) {
      if (s.r.length === 1 && s.v) {
        s.v *= Math.exp(-FRICTION * dt);
        if (Math.abs(s.v) < 1.5) s.v = 0;
        else roll(s, s.x + s.v * dt);
      } else if (!still && s.r.length === 1 && s.r[0] < CRUMB_R) {
        s.rest += dt;
        if (s.rest > CRUMB_LIFE) {
          remove(stacks, s);
          crumble(s.x, centreY(s, 0), s.r[0], false);
        }
      }
    }
    const flying = loose;
    loose = []; // a toppled snowman adds to it while the others fly
    loose.push(...flying.filter((b) => fly(b, dt)));
    puffs = puffs.filter((p) => {
      p.life -= dt;
      p.vy += GRAVITY * 0.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      return p.life > 0;
    });
  }

  /** The stack whose balls are under the point, if any. */
  const stackAt = (x: number, y: number) =>
    ledge ? stacks.find((s) => s.r.some((r, i) => Math.hypot(x - s.x, y - centreY(s, i)) <= r + 1.5)) : undefined;

  const track = (x: number, y: number, at: number) => {
    const dt = pointer ? (at - pointer.at) / 1000 : 0;
    // Smoothed, so one jittery event doesn't decide a fling.
    const ease = dt > 0 ? Math.min(1, dt / 0.03) : 0;
    const vx = pointer ? pointer.vx + ((dt > 0 ? (x - pointer.x) / dt : 0) - pointer.vx) * ease : 0;
    const vy = pointer ? pointer.vy + ((dt > 0 ? (y - pointer.y) / dt : 0) - pointer.vy) * ease : 0;
    pointer = { x, y, at, vx: speedLimit(vx), vy: speedLimit(vy) };
  };

  /** Pushes the pointer sideways through the snow: it rolls the ball ahead of it, or starts one.
   *  Only a ball's lower half rolls: a pointer on the upper half is there to pick it up. */
  function sweep(x0: number, y0: number, x1: number, y1: number, speed: number) {
    if (!ledge) return;
    const dir = Math.sign(x1 - x0);
    const n = Math.ceil(Math.abs(x1 - x0));
    let pushed: Stack | null = null;
    for (let k = 1; k <= n; k++) {
      const x = x0 + ((x1 - x0) * k) / n;
      const y = y0 + ((y1 - y0) * k) / n;
      if (!pushed || !stacks.includes(pushed)) {
        pushed = stacks.find((s) => s.r.length === 1 && y >= centreY(s, 0) - 0.5 && y <= floor() + 1 && Math.abs(x - s.x) <= s.r[0] + 1 && (s.x - x) * dir > -s.r[0] * 0.3) ?? null;
      }
      const i = Math.round(x) - ledge.x;
      if (!pushed && i >= 0 && i < ledge.w && depth[i] > 1 && y > floor() - depth[i] - 2 && y <= floor() + 1 && Math.abs(x1 - x0) >= Math.abs(y1 - y0)
        && stacks.length < MAX_STACKS && !stacks.some((s) => Math.abs(s.x - x) < s.r[0] + SEED_R + 1)) {
        pushed = { x, v: 0, spin: 0, rest: 0, r: [SEED_R] };
        stacks.push(pushed);
      }
      if (!pushed) continue;
      const ahead = x + dir * pushed.r[0] * 0.5;
      if ((ahead - pushed.x) * dir > 0) {
        // The push outlasts the hand: the ball keeps the pointer's speed and coasts on.
        pushed.v = speed;
        roll(pushed, ahead);
        touched = true;
      }
    }
  }

  /** The pointer moved to (`x`, `y`) viewport fractions at `at` ms. With `free` false something else is under it: only a held ball follows. */
  function move(fx: number, fy: number, at: number, free = true) {
    const last = pointer;
    track(fx * W, fy * H, at);
    const { x, y, vx } = pointer!;
    if (held) {
      held.spin += (x - held.x) / held.r / 2;
      held.x = x;
      held.y = y;
      touched = true;
    } else if (last && free && at - last.at < 200) sweep(last.x, last.y, x, y, vx);
  }

  /** Picks up the ball (or a snowman's top ball) under the pointer; true if there was one. */
  function press(fx: number, fy: number, at: number): boolean {
    pointer = null;
    track(fx * W, fy * H, at);
    const { x, y } = pointer!;
    const s = stackAt(x, y);
    if (!s) return false;
    held = { x, y, vx: 0, vy: 0, r: s.r.pop()!, spin: s.spin };
    if (!s.r.length) remove(stacks, s);
    return (touched = true);
  }

  /** Lets go: the ball drops, or flies on at the pointer's speed. */
  function release(at: number) {
    if (!held) return;
    const flung = pointer && at - pointer.at < FLING_WINDOW * 1000;
    loose.push({ ...held, vx: flung ? pointer!.vx : 0, vy: flung ? pointer!.vy : 0 });
    held = null;
    touched = true;
  }

  const flakeX = (f: Flake, cam: number) => {
    const x = (f.x - cam * W * (f.near ? 0.5 : 0.25)) % W;
    return x < 0 ? x + W : x;
  };

  function paint({ put, width, height, palette, cam }: SnowPaint) {
    const lit = mix(WHITE, palette.haze, 0.05);
    const far = mix(lit, palette.sky[1][1], 0.45);
    const shade = mix(WHITE, palette.layers[1], 0.45);
    if (width !== W || height !== H) return;
    for (const f of flakes) put(Math.floor(flakeX(f, cam)), Math.floor(f.y), f.near ? lit : far);
    // Against a daytime sky, white balls need a rim to stand out.
    const rim = Math.min(...palette.sky[2][1]) > 150;
    const alpha = clamp01(1 - Math.abs(cam) * 1.8);
    if (!ledge || !alpha) return;

    // The ledge rides its stop's copy, which moves 38% of the screen per stop and fades as it goes.
    const ox = Math.round(-cam * 0.38 * W);
    const dot = (x: number, y: number, c: Rgb) => {
      if (alpha === 1 || alpha > BAYER[((y & 7) << 3) + (x & 7)] + 0.5) put(x + ox, y, c);
    };
    for (let i = 0; i < ledge.w; i++) {
      const n = Math.round(depth[i]);
      for (let k = 0; k < n; k++) dot(ledge.x + i, ledge.base - k, k === 0 && n > 2 ? shade : lit);
    }
    const ball = (cx: number, cy: number, r: number, spin: number) => {
      const tilt = r * 0.55;
      const specks = [0, 2.4].map((a) => [Math.round(cx + Math.cos(spin + a) * tilt), Math.round(cy + Math.sin(spin + a) * tilt)]);
      for (let y = Math.floor(cy - r); y <= cy + r; y++) {
        for (let x = Math.floor(cx - r); x <= cx + r; x++) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          const out = Math.hypot(dx, dy);
          if (out > r) continue;
          // Lit from the upper left, dithered into the shaded side.
          const dark = (rim && out > r - 1) || (dx * 0.5 + dy * 0.85) / r - 0.45 + BAYER[((y & 7) << 3) + (x & 7)] * 0.5 > 0;
          dot(x, y, dark || (r > 2.5 && specks.some(([sx, sy]) => sx === x && sy === y)) ? shade : lit);
        }
      }
    };
    for (const s of stacks) {
      const made = s.r.length > 1;
      s.r.forEach((r, i) => ball(s.x, centreY(s, i), r, made ? 0 : s.spin));
      if (made) dress(s, dot);
    }
    for (const b of loose) ball(b.x, b.y, b.r, b.spin);
    if (held) ball(held.x, held.y, held.r, held.spin);
    for (const p of puffs) dot(Math.floor(p.x), Math.floor(p.y), lit);
  }

  /** Two balls or more make a snowman: face, carrot, buttons, twig arms, and a scarf once it's big enough. */
  function dress(s: Stack, dot: (x: number, y: number, c: Rgb) => void) {
    const head = topOf(s);
    const cx = Math.floor(s.x);
    const cy = Math.floor(centreY(s, head));
    const r = s.r[head];
    const body = s.r[head - 1];
    const bodyY = Math.floor(centreY(s, head - 1));
    // It looks towards the middle of the bar.
    const face = ledge && s.x > ledge.x + ledge.w / 2 ? -1 : 1;
    const eye = r >= 3 ? 1 : 0;
    dot(cx - 1, cy - eye, COAL);
    dot(cx + 1, cy - eye, COAL);
    dot(cx, cy + 1 - eye, CARROT);
    dot(cx + face, cy + 1 - eye, CARROT);
    if (r >= 3) dot(cx + face * 2, cy + 1 - eye, CARROT);
    for (let k = 0; k < (body >= 4 ? 2 : 1); k++) dot(cx, bodyY + k * 2, COAL);
    for (const side of [-1, 1]) {
      const reach = Math.ceil(body);
      const lift = side === face ? 1 : 0;
      for (let k = 0; k < 3; k++) dot(cx + side * (reach + k), bodyY - Math.floor(k * (0.5 + lift * 0.5)), TWIG);
      dot(cx + side * (reach + 2), bodyY - 2 - lift, TWIG);
    }
    if (r + body < 6) return;
    const neck = Math.round((cy + r * 0.8 + bodyY - body * 0.8) / 2);
    const half = Math.max(2, Math.round(Math.min(r, body) * 0.75));
    for (let x = -half; x <= half; x++) dot(cx + x, neck, x === half ? SCARF_SHADE : SCARF);
    for (let k = 1; k <= 3; k++) {
      dot(cx - face * (half - 1), neck + k, k === 3 ? SCARF_SHADE : SCARF);
      dot(cx - face * (half - 2), neck + k, k === 3 ? SCARF_SHADE : SCARF);
    }
  }

  return {
    resize,
    setLedge,
    step,
    move,
    press,
    release,
    paint,
    /** A ball is under the point (viewport fractions). */
    over: (fx: number, fy: number) => !!stackAt(fx * W, fy * H),
    holding: () => !!held,
    /** For a finger just above the snow: the height to roll at, or null when it is out of reach. */
    rollLine: (fx: number, fy: number) => {
      if (!ledge) return null;
      const y = fy * H;
      const within = fx * W >= ledge.x && fx * W <= ledge.x + ledge.w && y <= floor() + 1 && y > floor() - FINGER;
      return within ? (floor() - 1.5) / H : null;
    },
    /** Something is moving that needs every frame, not just the drift's. */
    busy: () => touched || loose.length > 0 || puffs.length > 0 || stacks.some((s) => s.v !== 0),
    /** The balls on the ledge, left to right. */
    stacks: (): Stack[] => stacks.map((s) => ({ ...s, r: [...s.r] })).sort((a, b) => a.x - b.x),
    /** The settled snow's depth per column. */
    depth: () => depth.slice(),
  };
}
export type Snow = ReturnType<typeof createSnow>;
