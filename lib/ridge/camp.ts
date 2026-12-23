// The campsite on the Projects stop: one tent per repo on level ground, in the renderer's low-res pixels. No canvas or DOM here.

import { clamp01, type Rgb } from "./math.ts";

export interface CampTent {
  /** The repo language's colour, or null for plain canvas. */
  colour: Rgb | null;
  /** A campfire burns beside the tent. */
  lit: boolean;
}

/** Sprite legend: `l` lit face, `s` shaded side, `d` doorway, `p` pole. */
export const TENT = [
  "......p......",
  ".....lls.....",
  "....lllss....",
  "...llllsss...",
  "..llldlssss..",
  ".llldddlssss.",
  "llllddddlssss",
];
export const TENT_W = TENT[0].length;
export const TENT_H = TENT.length;

/** `r` outer flame, `y` core, `w` logs. The frames loop while the scene drifts. */
export const FIRE = [
  ["..r..", ".rr..", ".ryr.", "ryyyr", "wwwww"],
  [".r...", ".rr..", "rryr.", "ryyyr", "wwwww"],
  ["..r..", "..rr.", ".ryr.", "ryyyr", "wwwww"],
  ["...r.", "..rr.", ".ryrr", "ryyyr", "wwwww"],
];
export const FIRE_W = FIRE[0][0].length;
export const FIRE_H = FIRE[0].length;

/** A tent, the gap to its fire, the fire and the gap to the next tent. */
const MIN_PITCH = TENT_W + 1 + FIRE_W + 1;
const LEFT = 0.05;
const RIGHT = 0.95;
/** How far each pitch steps down the slope, so the camp reads as scattered, not ruled. */
const STEPS = [1, 3, 2, 4];

/** The camp's x on screen: 0..1 spans the Projects stop (cam 2). */
export const campU = (fx: number, cam: number) => fx + cam - 2;

/** How much the camp's ground replaces the procedural range: 1 across the stop, easing out past the tents. */
export const campBlend = (u: number) => clamp01(Math.min(u - 0.03, 1.05 - u) / 0.1);

/** The ground's top (viewport fraction): gentle swells below `top`, the highest it reaches. */
export const campGround = (u: number, top: number) => top + 0.012 * (1 + Math.sin(u * 9 + 1));

export interface Pitch {
  /** Left column of the tent when the camera rests on Projects. */
  x: number;
  /** Rows below the crest that the tent's foot stands. */
  step: number;
}

/** Spreads up to `count` tents over a `width`-pixel canvas. Narrow screens hold fewer. */
export function pitchCamp(count: number, width: number): Pitch[] {
  const span = (RIGHT - LEFT) * width;
  const n = Math.min(count, Math.floor(span / MIN_PITCH));
  return Array.from({ length: n }, (_, i) => ({
    x: Math.round(LEFT * width + (span * (i + 0.5)) / n - (TENT_W + 1 + FIRE_W) / 2),
    step: STEPS[i % STEPS.length],
  }));
}
