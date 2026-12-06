import * as THREE from "three";
import { CLK_GREENHOUSE, CLK_GUIDES, CLK_WHEELS, fair, type Point2 } from "./clk-spec";

// Surface maths for the CLK body. Spec coordinates: x aft from the front bumper tip, y up, z to the car's left.
// The body is two analytic sheets evaluated from C2 guide splines: a side sheet z = side(x, y) and, per station,
// a top section through the bonnet, roof and deck rows that rolls into the side sheet. Meshes sample these
// functions on structured grids; cut-outs snap grid vertices onto their outlines instead of clipping.

export type Vec3 = [number, number, number];
export type Chart = (p: Vec3) => [number, number];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.min(Math.max(t, 0), 1);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * t * (t * (t * 6 - 15) + 10); // C2 smootherstep
};
const table = (points: readonly Point2[], smoothing = 1e-10) => fair(points, smoothing);
/** Smooth max / min (C-infinity, within k/2 of the true value where a and b meet). */
export const smax = (a: number, b: number, k = 0.01) => (a + b + Math.sqrt((a - b) * (a - b) + k * k)) / 2;
export const smin = (a: number, b: number, k = 0.01) => (a + b - Math.sqrt((a - b) * (a - b) + k * k)) / 2;

// ---------------------------------------------------------------------------------------------------------------
// Crease curves: a C2 natural spline whose tangents can be split at chosen knots. Strength 0 keeps the knot C2;
// strength 1 gives each side its own one-sided tangent, which reads as a pressed crease on gloss paint.

export type Curve = { at(t: number): number; d(t: number): number };

/** Knot slopes of the natural cubic spline through (ts, values) (tridiagonal solve, no allocation of closures). */
const scratch = { m: new Float64Array(64), diagonal: new Float64Array(64), rhs: new Float64Array(64) };
function naturalSlopes(ts: readonly number[], values: readonly number[]): number[] {
  const n = ts.length;
  if (n > scratch.m.length) for (const key of ["m", "diagonal", "rhs"] as const) scratch[key] = new Float64Array(n * 2);
  const { m, diagonal, rhs } = scratch;
  m.fill(0, 0, n); // second derivatives, zero at the ends
  if (n > 2) {
    for (let i = 1; i < n - 1; i += 1) {
      const h0 = ts[i] - ts[i - 1];
      const h1 = ts[i + 1] - ts[i];
      diagonal[i] = (h0 + h1) / 3;
      rhs[i] = (values[i + 1] - values[i]) / h1 - (values[i] - values[i - 1]) / h0;
      if (i > 1) {
        const factor = h0 / 6 / diagonal[i - 1];
        diagonal[i] -= factor * h0 / 6;
        rhs[i] -= factor * rhs[i - 1];
      }
    }
    for (let i = n - 2; i >= 1; i -= 1) m[i] = (rhs[i] - (i < n - 2 ? ((ts[i + 1] - ts[i]) / 6) * m[i + 1] : 0)) / diagonal[i];
  }
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const j = Math.min(i, n - 2);
    const h = ts[j + 1] - ts[j];
    const slope = (values[j + 1] - values[j]) / h;
    out.push(i < n - 1 ? slope - (h * (2 * m[j] + m[j + 1])) / 6 : slope + (h * (m[j] + 2 * m[j + 1])) / 6);
  }
  return out;
}

/**
 * `splits` optionally cut the curve into independent natural splines at knots `at` (each mixed in by its `weight`),
 * so knots on one side of a crease cannot move the curve on the other: a natural spline is solved globally.
 */
export function creaseCurve(
  ts: readonly number[], values: readonly number[], strengths: readonly number[] = [], splits: { at: number; weight: number }[] = [],
): Curve {
  const n = ts.length;
  const left = naturalSlopes(ts, values);
  const right = [...left];
  const cuts = splits.filter((split) => split.weight > 0).sort((a, b) => a.at - b.at);
  cuts.forEach(({ at: k, weight }, c) => {
    // Each piece runs to the neighbouring cut (or the curve's end), so the pieces between two cuts agree.
    const lo = c > 0 ? cuts[c - 1].at : 0;
    const hi = c < cuts.length - 1 ? cuts[c + 1].at : n - 1;
    const lower = naturalSlopes(ts.slice(lo, k + 1), values.slice(lo, k + 1));
    const upper = naturalSlopes(ts.slice(k, hi + 1), values.slice(k, hi + 1));
    for (let i = lo + 1; i < hi; i += 1) {
      if (i === k) continue;
      left[i] = right[i] = lerp(left[i], i < k ? lower[i - lo] : upper[i - k], weight);
    }
    right[k] = lerp(right[k], upper[0], weight);
    left[k] = lerp(left[k], lower[k - lo], weight);
  });
  const oneSided = (i: number, j: number, k: number) => {
    // Derivative at ts[i] of the parabola through knots i, j, k.
    const [t0, t1, t2] = [ts[i], ts[j], ts[k]];
    const [v0, v1, v2] = [values[i], values[j], values[k]];
    const d1 = (v1 - v0) / (t1 - t0);
    const d2 = (v2 - v0) / (t2 - t0);
    return d1 + d2 - (v2 - v1) / (t2 - t1);
  };
  strengths.forEach((strength, i) => {
    if (!strength || i === 0 || i === n - 1 || cuts.some((cut) => cut.at === i)) return;
    const fromLeft = i >= 2 ? oneSided(i, i - 1, i - 2) : (values[i] - values[i - 1]) / (ts[i] - ts[i - 1]);
    const fromRight = i <= n - 3 ? oneSided(i, i + 1, i + 2) : (values[i + 1] - values[i]) / (ts[i + 1] - ts[i]);
    left[i] = lerp(left[i], fromLeft, strength);
    right[i] = lerp(right[i], fromRight, strength);
  });
  const span = (t: number) => {
    let low = 0;
    let high = n - 2;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (ts[mid] <= t) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  return {
    at(t) {
      if (t < ts[0]) return values[0] + right[0] * (t - ts[0]);
      if (t > ts[n - 1]) return values[n - 1] + left[n - 1] * (t - ts[n - 1]);
      const i = span(t);
      const h = ts[i + 1] - ts[i];
      const s = (t - ts[i]) / h;
      const s2 = s * s;
      const s3 = s2 * s;
      return (2 * s3 - 3 * s2 + 1) * values[i] + (s3 - 2 * s2 + s) * h * right[i]
        + (-2 * s3 + 3 * s2) * values[i + 1] + (s3 - s2) * h * left[i + 1];
    },
    d(t) {
      if (t < ts[0]) return right[0];
      if (t > ts[n - 1]) return left[n - 1];
      const i = span(t);
      const h = ts[i + 1] - ts[i];
      const s = (t - ts[i]) / h;
      return ((6 * s * s - 6 * s) * values[i] + (3 * s * s - 4 * s + 1) * h * right[i]
        + (-6 * s * s + 6 * s) * values[i + 1] + (3 * s * s - 2 * s) * h * left[i + 1]) / h;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Guides

const G = CLK_GUIDES;
export const Wp = table(G.halfWidth);
const capF2 = table(G.capFront);
const CAP_REAR_DEPTH = G.capRearDepth;
export const xF = table(G.frontProfile);
/** Faired in pieces split at `breaks` (each piece through the shared knot), so the profile keeps tangent breaks there. */
function piecewise(points: readonly Point2[], breaks: readonly number[]) {
  const cuts = [-Infinity, ...breaks, Infinity];
  const parts = cuts.slice(0, -1).map((lo, i) => fair(points.filter(([y]) => y >= lo - 1e-9 && y <= cuts[i + 1] + 1e-9)));
  return (y: number) => {
    let i = 0;
    while (y > cuts[i + 1]) i += 1;
    return parts[i](y);
  };
}
export const xR = piecewise(G.rearProfile, [G.rearBumperCrease, G.rearBumperEdge]);
// Plan-rounding sharpness against height: the tail goes square above the bumper so the deck and lip stay wide.
const Y_JOINT_REAR_SPEC = G.joints.rear;
const kF = (y: number) => 1 + G.capFrontSharpness * smooth(0.565, 0.85, y);
// The bumper corners are tight enough that the bumper stays the rearmost body line at every width: rounder corners
// would let the squarer lamps and lid above hang out past it in plan and in side view.
export const kR = (y: number) => lerp(G.capRearBumperSharpness, 1 + G.capRearSharpness, smooth(Y_JOINT_REAR_SPEC - 0.03, Y_JOINT_REAR_SPEC + 0.15, y));
const Ysh = table(G.shoulder, 1e-6);
// Faired hard: the sill line under the side glass must not wander, or the band below it ripples.
const glassHalf = table(CLK_GREENHOUSE.tumblehome.map(([x, glass]) => [x, glass] as Point2), 1e-4);
/** Glass sill height along x; the side glass outline samples it too, so glass and paint share one sill. */
export const beltline = table(CLK_GREENHOUSE.beltline, 1e-6);

/**
 * Bonnet, cabin and deck guides are separate fairs joined at the windscreen base and the backlight foot, where
 * the real panels meet at an angle (under the cowl strip and the glass seal). One curve through all three would
 * bend the bonnet and deck to anticipate the glass.
 */
const COWL = [CLK_GREENHOUSE.cowlX, CLK_GREENHOUSE.cowlX + 0.04] as const;
const FOOT = [CLK_GREENHOUSE.backlightFootX - 0.045, CLK_GREENHOUSE.backlightFootX - 0.005] as const;
function regions(points: readonly Point2[], smoothing: number, roofSmoothing = smoothing, foot: readonly [number, number] | null = FOOT) {
  const part = (from: number, to: number, amount: number) => {
    const inside = points.filter(([x]) => x >= from - 1e-9 && x <= to + 1e-9);
    return inside.length >= 2 ? fair(inside, amount) : null;
  };
  const whole = fair(points, smoothing);
  const bonnet = part(-Infinity, CLK_GREENHOUSE.cowlX, smoothing) ?? whole;
  // No foot: one fair runs from the cowl over the roof into the deck (no fold to hide).
  const roof = part(CLK_GREENHOUSE.cowlX, foot ? CLK_GREENHOUSE.backlightFootX : Infinity, roofSmoothing) ?? whole;
  const deck = foot ? (part(CLK_GREENHOUSE.backlightFootX, Infinity, smoothing) ?? whole) : roof;
  return (x: number) => {
    const a = smooth(COWL[0], COWL[1], x);
    const b = foot ? smooth(foot[0], foot[1], x) : 0;
    return lerp(lerp(bonnet(x), roof(x), a), deck(x), b);
  };
}
/**
 * The wing ridge / cant rail / deck edge row (j4) runs outside the backlight, where the C-pillar flows into the
 * deck edge with a fillet, not a fold: its guides blend across a wide foot. The inner rows keep the sharp foot
 * (they lie under the backlight, whose seal hides the angle).
 */
const RIDGE_FOOT = [3.85, 4.3] as const;
// The ridge row's plan and drop run as one fair from the cowl into the deck: two fairs cross-faded over the foot
// bend in and out again there, which shows as swirls on the haunch.
const rowZ = G.topRows.map((row, j) => regions(row.z, 1e-4, 3e-3, j === 3 ? null : FOOT));
const rowDrop = G.topRows.map((row, j) => regions(row.drop, 1e-4, 3e-3, j === 3 ? null : FOOT));
export const T = regions(G.top, 1e-9, 1e-6);
const ridgeTop = regions(G.top, 1e-9, 1e-6, RIDGE_FOOT);
const tailTaper = table(G.tailTaper);
// The crease fades in over the front wing (an abrupt start reads as an S-wave above the arch) and fades out over
// the whole rear quarter: a fade packed into the haunch, or one ending at the lamp, crumpled the surface there
// (checked by plan curvature at constant height, which must stay convex).
const shoulderStrength = (x: number) => smooth(0.55, 1.45, x) * (1 - smooth(3.3, 4.6, x));
/** 1 inside the cabin (cant rail and side glass), 0 over the bonnet and boot. */
// Both end at the backlight foot: blends running on over the haunch overlapped the deck-edge crease and warped it.
export const cabin = (x: number) => smooth(1.3, 1.62, x) * (1 - smooth(3.55, 4.1, x));
/** 1 along the side glass (its sill is the belt row), 0 ahead of it and behind its rear corner. */
const glassSpan = (x: number) => smooth(1.3, 1.62, x) * (1 - smooth(3.45, 4.1, x));
const ridgeGap = table(G.sideTopGap, 1e-6);

export const capF = (d: number) => (d > 0 ? Math.sqrt(Math.max(capF2(Math.min(d, 6)), 0)) : 0);
// A superellipse, not a faired table: the table's curvature bunched at its knots and knuckled the tail corner.
export const capR = (d: number) => (d <= 0 ? 0 : d >= CAP_REAR_DEPTH ? 1 : (1 - (1 - d / CAP_REAR_DEPTH) ** 2.5) ** (1 / 2.5));
/**
 * Tail profile the plan rounding is measured from: above lamp mid-height it holds the tail panel's x, so the raked
 * top of the tail does not turn the body (and the deck over it) in early. On the bumper (below the rear joint) it is
 * the profile itself: the bumper's centre column lies on the profile, and capR is near vertical at zero, so any
 * offset there tore the bumper open at the centreline.
 */
export const xRplan = (y: number) => lerp(xR(y), xR(smin(y, 0.8, 0.04)), smooth(G.joints.rear, G.joints.rear + 0.05, y));
/** Plan-view rounding of the nose and tail at height y, as a factor on the half-width. */
export const capAt = (x: number, y: number) => capF((x - xF(y)) * kF(y)) * capR((xRplan(y) - x) * kR(y));

export const ARCHES = CLK_WHEELS.axles.map((axle) => ({ x: axle.x, rx: axle.arch.rx, ry: axle.arch.ry, y: CLK_WHEELS.hubY }));
/** Arch opening height at x (upper half-ellipse with vertical legs), or null outside both arches. */
export function archY(x: number): number | null {
  for (const arch of ARCHES) {
    const dx = (x - arch.x) / arch.rx;
    if (Math.abs(dx) < 1) return arch.y + arch.ry * Math.sqrt(1 - dx * dx);
  }
  return null;
}

export const Y_JOINT_FRONT = G.joints.front;
export const Y_JOINT_REAR = G.joints.rear;
/** Rear bumper joint line on the quarter: flat at the back, then a shallow arc (tangent to the flat) down to the arch. */
export function rearJointY(x: number) {
  const [x0] = G.joints.rearDescentStart;
  const [x1, y1] = G.joints.rearDescentEnd;
  const t = clamp01((x0 - x) / (x0 - x1));
  return Y_JOINT_REAR - (Y_JOINT_REAR - y1) * t * t;
}
/** Inverse of rearJointY on the arc: x of the joint at height y, or -Infinity below its end on the arch. */
export function rearJointX(y: number) {
  const [x0] = G.joints.rearDescentStart;
  const [x1, y1] = G.joints.rearDescentEnd;
  if (y <= y1) return -Infinity;
  return x0 - (x0 - x1) * Math.sqrt(clamp01((Y_JOINT_REAR - y) / (Y_JOINT_REAR - y1)));
}

// ---------------------------------------------------------------------------------------------------------------
// Side sheet

type SideRows = { ys: number[]; zs: number[]; curve: Curve; crease: number; top: number };
const rowsCache = new Map<number, SideRows>();

export function sideRowsAt(x: number): SideRows {
  const hit = rowsCache.get(x);
  if (hit) return hit;
  const w = Wp(x);
  const wu = w * tailTaper(x);
  const c = cabin(x);
  // Uncapped ridge row: side() applies the plan rounding itself.
  const ridge: Point2 = [rowZ[3](x), ridgeTop(x) - rowDrop[3](x)];
  const ysRing = ridge[1] - ridgeGap(x);
  // The sheet's own top knot stays above the waist (the nose ring may start lower, on the same curve).
  const ys0 = smax(ysRing, 0.74);
  // Over the bonnet and boot the side sheet's top sits just outboard of the ridge; in the cabin it is the glass.
  const glassAt = (y: number) => {
    const belt = beltline(x);
    const railY = ridge[1];
    // Smooth clamps: over the haunch the sheet top drops through the belt height, and a hard clamp there kinks it.
    const t = smin(smax((y - belt) / smax(railY - belt, 0.05, 0.08), 0, 0.3), 1, 0.1);
    return lerp(glassHalf(x) + 0.004, ridge[0] + 0.012, t);
  };
  const zTop = lerp(ridge[0] + G.sideTopOutboard, glassAt(ys0), c);
  const strength = shoulderStrength(x);
  // The shoulder keeps its section (knot position, roll-over above it) all the way to the tail; only the tangent
  // split fades over the quarter. Fading the section too left the haunch concave in plan behind the backlight foot.
  const form = smooth(0.55, 1.45, x);
  // Rows sit on a plain waist-to-top roll unless a feature (shoulder crease, glass belt) pulls them off it, so
  // switching a feature on or off along x never leaves a bump.
  const roll = (y: number) => wu - (wu - zTop) * clamp01((y - 0.66) / Math.max(ys0 - 0.66, 0.02)) ** 1.8;
  // The crease knot stays on the shoulder line wherever it fades: a knot sliding across the panel as its strength
  // changes drags the highlight with it (the wave over the front arch, the hollows on the haunch).
  const creaseY = smin(Ysh(x), ys0 - 0.02);
  // The glass sill only exists under the side glass. Behind it the belt row is a plain knot halfway up the roll
  // (no crease), so the C-pillar's descent into the deck never drags a crease across the rear quarter.
  const g = glassSpan(x);
  const beltY = smin(lerp(lerp(creaseY, ys0, 0.5), beltline(x), g), ys0 - 0.008, 0.004);
  // Behind the backlight foot the shoulder pulls in toward the lamps (cubic, so the plan stays convex): the body at
  // lamp height is about 6% narrower than the bumper in the rear photo.
  const haunch = 0.28 * Math.max(x - 3.95, 0) ** 3;
  const zCrease = lerp(roll(creaseY), wu - 0.004 - haunch, form);
  let zs6 = zTop;
  // Behind the side glass the band above the crease is a convex roll (a quarter ellipse from the crease to the
  // sheet top), so the haunch turns over into the deck edge instead of stepping in to a shelf.
  // The ellipse ends on the ridge row (deck edge), so the sheet top lies on it too.
  const rollOver = (y: number) => {
    const t = clamp01((y - creaseY) / Math.max(ridge[1] - creaseY, 0.01));
    return ridge[0] + (zCrease - ridge[0]) * Math.sqrt(Math.max(1 - t * t, 0));
  };
  const behind = form * (1 - c);
  const zBelt = lerp(lerp(roll(beltY), rollOver(beltY), form), glassHalf(x) + 0.004, g);
  zs6 = lerp(zTop, rollOver(ys0), behind);
  const ys = [0.178, 0.265, 0.305, 0.5, 0.66, creaseY, beltY, ys0];
  // Behind the rear arch the bumper's lower corners roll under (round in the rear view), not straight slab sides.
  // A power curve (convex all the way), not a smootherstep whose second half went concave.
  const archEnd = ARCHES[1].x + ARCHES[1].rx;
  const tuck = clamp01((x - archEnd) / (4.643 - archEnd)) ** 2.5 * 1.25;
  // Between the arches the door barrels: widest at the shoulder crease and tucking in faster the lower it goes
  // (convex, never hollow), down to a door-bottom crease with the AMG skirt standing about 14 mm proud below it.
  // Behind the rear arch the door-bottom row rides on the bumper's roll-under (tuck) with no crease.
  // Long fades, so the barrel never switches on abruptly; full width at the arches keeps the tyres inside the lips.
  const door = smooth(0.95, 1.5, x) * (1 - smooth(2.85, 3.35, x));
  const zs = [
    w - 0.045 - 0.075 * tuck, w - 0.004 - 0.04 * tuck - 0.012 * door, w - 0.003 - 0.026 * door - 0.033 * tuck, w - 0.003 - 0.007 * door,
    wu - 0.006 * door - 0.4 * haunch, zCrease, zBelt, zs6,
  ];
  // Keep rows strictly increasing in y.
  for (let i = 1; i < ys.length; i += 1) ys[i] = smax(ys[i], ys[i - 1] + 0.004, 0.004);
  // The door-bottom crease is a cut, not just a tangent split, so the proud skirt below it cannot ripple the door.
  const curve = creaseCurve(ys, zs, [0, G.sillCrease, 0, 0, 0, strength * G.shoulderCrease, g, 0], [{ at: 2, weight: smooth(0, 0.25, door) }, { at: 5, weight: strength }]);
  const rows = { ys, zs, curve, crease: strength, top: ysRing };
  if (rowsCache.size > 64) rowsCache.clear();
  rowsCache.set(x, rows);
  return rows;
}

/** Body half-width at (x, y) before cut-outs. */
export function side(x: number, y: number) {
  return sideRowsAt(x).curve.at(y) * capAt(x, y);
}

/** Rows of the side sheet at x: sill bottom, AMG skirt crease, door bottom, strip, waist, shoulder crease, belt, top. */
export function sideRows(x: number) {
  return sideRowsAt(x).ys;
}

// ---------------------------------------------------------------------------------------------------------------
// Top section: centreline j0, then rows j1 to j4 (bonnet crease, valley, wing ridge / roof rail / deck edge).

const topCache = new Map<number, [number, number][]>();
/**
 * Over the nose the top rows blend into a dome from the centreline down to the front bumper joint. The blend bends
 * one way only (a smootherstep bends both ways, which scooped and then humped every section through the wing) and
 * starts at the shell's first station, so it has no kink there.
 */
export const noseDome = (x: number) => (1 - clamp01((x - G.noseDome[0]) / (G.noseDome[1] - G.noseDome[0]))) ** 3;

export function topRowsAt(x: number): Point2[] {
  const hit = topCache.get(x);
  if (hit) return hit;
  const t = T(x);
  const rows: [number, number][] = [[0, t]];
  const w = noseDome(x);
  const hem = shellHem(x);
  const zHem = w > 0 ? side(x, hem) : 0;
  for (let j = 0; j < rowZ.length; j += 1) {
    const y = (j === 3 ? ridgeTop(x) : t) - rowDrop[j](x);
    // The deck rows round in plan with the body under them, so the lid's tail corners never hang out as ears.
    const cap = capF((x - xF(y)) * kF(y)) * capR((xRplan(y) - x) * kR(y));
    const f = G.domeRows[j];
    const dome: Point2 = [f * zHem, hem + (t - hem) * (1 - f ** G.domePower)];
    rows.push([lerp(rowZ[j](x) * cap, dome[0], w), lerp(y, dome[1], w)]);
  }
  for (let j = 1; j < rows.length; j += 1) rows[j][0] = smax(rows[j][0], rows[j - 1][0] + 0.004, 0.004);
  if (topCache.size > 64) topCache.clear();
  topCache.set(x, rows);
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------
// Shell station ring: v in [0, 5] runs j0..j4 then down to the side sheet top; v in [5, 10] runs the side sheet
// spans (top, belt, shoulder crease, door-bottom crease, skirt crease, hem).

export const TOP_SPANS = 5;
export const SIDE_SPANS = 5;

/** Lowest shell row at x: the front bumper joint at the nose, the rear joint at the tail, else the sill. */
export function shellHem(x: number) {
  const gap = 0.0015;
  const front = Y_JOINT_FRONT + gap;
  // Behind the front joint and ahead of the rear joint the steps fall inside the arch openings.
  if (x < ARCHES[0].x) return front;
  // The rear bumper meets the quarter and tail with no visible line under the lamps (only the descent to the arch
  // keeps a gap), so the hem closes onto the bumper's top row there.
  // Over the arch crown, ahead of the joint's end, the hem follows the arch edge just inside it, so the arch cut
  // never has to trim a thin band of folded hem rows (that left teeth above the arch).
  if (x > ARCHES[1].x) return Math.max(rearJointY(Math.max(x, G.joints.rearDescentEnd[0])), (archY(x) ?? 0) - 0.004) + gap * (1 - smooth(4.16, 4.22, x));
  return 0.178;
}

type Ring = { x: number; at(v: number): [number, number]; sideYs: number[]; topLengths: number[] };
const ringCache = new Map<number, Ring>();

export function ringAt(x: number): Ring {
  const hit = ringCache.get(x);
  if (hit) return hit;
  const top = topRowsAt(x);
  const rows = sideRowsAt(x);
  const hem = shellHem(x);
  const ys0 = smax(lerp(rows.top, hem + 0.003, noseDome(x)), hem + 0.003, 0.004);
  const s = [ys0, ys0 - 0.02, ys0 - 0.04].map((y) => [side(x, y), y] as Point2);
  const ghosts = [top[3], top[2], top[1]].map(([z, y]) => [-z, y] as Point2);
  const points = [...ghosts, ...top, ...s];
  const ts = [0];
  for (let i = 1; i < points.length; i += 1) {
    ts.push(ts[i - 1] + Math.max(Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]), 0.002));
  }
  const vStrength = smooth(0.2, 0.42, x) * (1 - smooth(1.05, 1.34, x)) * G.bonnetCreaseStrength;
  // The deck-edge crease starts only behind the backlight foot, clear of the cabin and glass blends.
  const ridgeStrength = (1 - cabin(x)) * lerp(G.ridgeStrength, G.deckEdgeStrength, smooth(4.1, 4.45, x)) * (1 - smooth(3.5, 4.0, x) * (1 - smooth(4.1, 4.45, x)));
  const strengths = [0, vStrength, 0, 0, 0, vStrength, 0, ridgeStrength, 0, 0, 0];
  const zc = creaseCurve(ts, points.map((p) => p[0]), strengths);
  const yc = creaseCurve(ts, points.map((p) => p[1]), strengths);
  // Side rows clamped into [hem, top] so every station has the same number of spans.
  // Side rows keep absolute heights (clamped at the hem only when sampled), so neighbouring stations line up even
  // where the hem steps at the bumper joints.
  const clampY = (y: number) => Math.min(y, ys0);
  const sideYs = [ys0, clampY(rows.ys[6]), clampY(rows.ys[5]), clampY(rows.ys[2]), clampY(rows.ys[1]), Math.min(0.178, hem)];
  for (let i = 1; i < sideYs.length; i += 1) sideYs[i] = Math.min(sideYs[i], sideYs[i - 1]);
  const topLengths = [3, 4, 5, 6, 7].map((i) => ts[i + 1] - ts[i]);
  const ring: Ring = {
    x,
    sideYs,
    topLengths,
    at(v) {
      if (v <= TOP_SPANS) {
        const k = Math.min(Math.floor(Math.max(v, 0)), TOP_SPANS - 1);
        const t = lerp(ts[3 + k], ts[4 + k], v - k);
        return [zc.at(t), yc.at(t)];
      }
      const w = v - TOP_SPANS;
      const k = Math.min(Math.floor(w), SIDE_SPANS - 1);
      const linear = lerp(sideYs[k], sideYs[k + 1], w - k);
      // Rows below the hem fold into a 1.2 mm band under it (never zero length, so normals stay defined).
      const y = linear >= hem ? linear : hem - 0.0012 * (1 - (linear - 0.178) / Math.max(hem - 0.178, 1e-3));
      return [side(x, y), y];
    },
  };
  if (ringCache.size > 512) ringCache.clear();
  ringCache.set(x, ring);
  return ring;
}

export function shellPoint(x: number, v: number): Vec3 {
  const [z, y] = ringAt(x).at(v);
  return [x, y, z];
}

/** Ring sample parameters at station x, with 3 mm satellite rows either side of each crease. */
export function shellRingParams(x: number): number[] {
  const ring = ringAt(x);
  const counts = G.ringCounts;
  const out: number[] = [];
  const satellite = (v: number, metres: number) => {
    out.push(v - metres, v, v + metres);
  };
  for (let k = 0; k < TOP_SPANS; k += 1) {
    for (let i = 0; i < counts.top[k]; i += 1) {
      const v = k + i / counts.top[k];
      if (i === 0 && (k === 2 || k === 4)) satellite(v, 0.003 / Math.max(ring.topLengths[k], 0.01));
      else out.push(v);
    }
  }
  for (let k = 0; k < SIDE_SPANS; k += 1) {
    const length = Math.max(ring.sideYs[k] - ring.sideYs[k + 1], 0.01);
    for (let i = 0; i < counts.side[k]; i += 1) {
      const v = TOP_SPANS + k + i / counts.side[k];
      if (i === 0 && k >= 1) satellite(v, 0.003 / length);
      else out.push(v);
    }
  }
  out.push(TOP_SPANS + SIDE_SPANS);
  return out;
}

/** Shell stations: 16 mm at the nose, 36 mm along the body, closing up quadratically over the last 80 mm. */
export function shellStations(): number[] {
  const xs: number[] = [];
  const end = G.shellEnd;
  for (let x = G.shellStart; x < 0.5; x += 0.016) xs.push(x);
  for (let x = 0.5; x < end - 0.08; x += 0.036) xs.push(x);
  for (let i = 0; i <= 8; i += 1) {
    const t = i / 8;
    xs.push(end - 0.08 * (1 - t) * (1 - t));
  }
  // Stations on the glass edges that run across the car, so the snap never has to reach half a cell, and on the
  // arch legs, which run down through the coarse sill rows (snapped there, they left a sawtooth edge).
  const legs = ARCHES.flatMap((arch) => [arch.x - arch.rx, arch.x + arch.rx]);
  const edges = [1.376, 2.204, 3.121, 4.037, ...legs];
  return [...xs.filter((x) => edges.every((e) => Math.abs(x - e) > 0.01)), ...edges]
    .sort((a, b) => a - b).filter((x, i, all) => i === 0 || x - all[i - 1] > 0.002);
}

// ---------------------------------------------------------------------------------------------------------------
// Waterline lofts (bumpers, tail face): rows of constant y, columns at distance d from the centreline profile.

export function frontWaterline(s: number, y: number, dEnd: (y: number) => number): Vec3 {
  const d = dEnd(y) * (0.75 * s * s + 0.25 * s);
  const x = xF(y) + d;
  return [x, y, side(x, y)];
}

/**
 * Wide scoop across the rear bumper face between the valance and the face crease (rear photos): about 14 mm deep
 * (8 mm did not read on black) over 75% of the width, with short rounded ends faded out before the corners.
 * Pushes the face forward at (y, |z|).
 */
export function rearScoop(y: number, z: number) {
  const band = smooth(0.35, 0.385, y) * (1 - smooth(0.44, 0.475, y));
  return 0.014 * band * (1 - smooth(0.52, 0.6, Math.abs(z)));
}

export function rearWaterline(s: number, y: number, dEnd: (y: number) => number): Vec3 {
  const d = dEnd(y) * (0.75 * s * s + 0.25 * s);
  const x = xR(y) - d;
  const z = side(x, y);
  return [x - rearScoop(y, z), y, z];
}

// ---------------------------------------------------------------------------------------------------------------
// Grids

export type Surface = (u: number, v: number) => Vec3;

export type Grid = {
  surface: Surface;
  nu: number;
  nv: number;
  pos: Float64Array;
  uv: Float64Array;
  nor: Float64Array;
  /** Outward normal is (dP/dv x dP/du) * sign. */
  sign: number;
  step: [number, number];
  /** Chart coordinates of every vertex (NaN where the facing test fails), per chart; reset when the grid moves. */
  cache?: Map<Chart, { coords: Float64Array; buckets: Map<number, number[]> }>;
};

export function buildGrid(surface: Surface, us: readonly number[], vsAt: (u: number, i: number) => readonly number[], sign = 1): Grid {
  const nu = us.length;
  const nv = vsAt(us[0], 0).length;
  const pos = new Float64Array(nu * nv * 3);
  const uv = new Float64Array(nu * nv * 2);
  us.forEach((u, i) => {
    const vs = vsAt(u, i);
    if (vs.length !== nv) throw new Error("ragged grid");
    vs.forEach((v, k) => {
      const index = i * nv + k;
      uv[index * 2] = u;
      uv[index * 2 + 1] = v;
      pos.set(surface(u, v), index * 3);
    });
  });
  const span = (values: ArrayLike<number>) => (values[values.length - 1] - values[0]) / Math.max(values.length - 1, 1);
  const grid: Grid = { surface, nu, nv, pos, uv, nor: new Float64Array(nu * nv * 3), sign, step: [span(us), span(vsAt(us[0], 0))] };
  for (let i = 0; i < nu * nv; i += 1) setNormal(grid, i);
  return grid;
}

export function normalAt(grid: Grid, u: number, v: number): Vec3 {
  for (const scale of [1e-4, 1e-3, 1e-2]) {
    const hu = Math.abs(grid.step[0]) * scale + 1e-7;
    const hv = Math.abs(grid.step[1]) * scale + 1e-7;
    // Forward difference along u: on the shell every new u is a new station to build, and (u, v) itself is
    // usually built already. The step is ~1e-6 m, so the one-sided error is far below anything visible.
    const a = grid.surface(u + hu, v);
    const b = grid.surface(u, v);
    const c = grid.surface(u, v + hv);
    const d = grid.surface(u, v - hv);
    const du = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const dv = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
    const n: Vec3 = [dv[1] * du[2] - dv[2] * du[1], dv[2] * du[0] - dv[0] * du[2], dv[0] * du[1] - dv[1] * du[0]];
    const length = Math.hypot(...n);
    if (length > 1e-14) return [(n[0] / length) * grid.sign, (n[1] / length) * grid.sign, (n[2] / length) * grid.sign];
  }
  return [0, 1, 0];
}

function setNormal(grid: Grid, index: number) {
  grid.nor.set(normalAt(grid, grid.uv[index * 2], grid.uv[index * 2 + 1]), index * 3);
}

export const vertex = (grid: Grid, index: number): Vec3 => [grid.pos[index * 3], grid.pos[index * 3 + 1], grid.pos[index * 3 + 2]];
export const normal = (grid: Grid, index: number): Vec3 => [grid.nor[index * 3], grid.nor[index * 3 + 1], grid.nor[index * 3 + 2]];

// ---------------------------------------------------------------------------------------------------------------
// Charts and outlines

export const charts = {
  side: ((p) => [p[0], p[1]]) as Chart,
  top: ((p) => [p[0], p[2]]) as Chart,
  front: ((p) => [p[2], p[1]]) as Chart,
  rear: ((p) => [p[2], p[1]]) as Chart,
  /** Arc-like coordinate round the tail at height y: lateral offset plus distance forward of the tail profile. */
  tail: ((p) => [p[2] + (xR(p[1]) - p[0]), p[1]]) as Chart,
};

/** Facing test per chart so a loop only acts on the surface it was drawn for. */
export const chartFacing: Record<keyof typeof charts, (n: Vec3, p: Vec3) => boolean> = {
  side: (n, p) => n[2] > 0.12 && p[2] > 0.05,
  top: (n) => n[1] > 0.15,
  front: (n) => n[0] < -0.12,
  rear: (n) => n[0] > 0.12,
  tail: (n, p) => p[2] >= 0 && (n[0] > 0.05 || n[2] > 0.05),
};

export function ellipse(cu: number, cv: number, ru: number, rv: number, steps = 64, tilt = 0, exponent = 2): Point2[] {
  const out: Point2[] = [];
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  for (let i = 0; i < steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const u = ru * Math.sign(ca) * Math.abs(ca) ** (2 / exponent);
    const v = rv * Math.sign(sa) * Math.abs(sa) ** (2 / exponent);
    out.push([cu + u * c - v * s, cv + u * s + v * c]);
  }
  return out;
}

/** Rounded polygon: each corner replaced by an arc of the given radius. */
export function roundedPolygon(corners: readonly Point2[], radii: number | readonly number[], arcSteps = 8): Point2[] {
  const out: Point2[] = [];
  const n = corners.length;
  for (let i = 0; i < n; i += 1) {
    const prev = corners[(i - 1 + n) % n];
    const p = corners[i];
    const next = corners[(i + 1) % n];
    const r = typeof radii === "number" ? radii : radii[i];
    const a = [prev[0] - p[0], prev[1] - p[1]];
    const b = [next[0] - p[0], next[1] - p[1]];
    const la = Math.hypot(a[0], a[1]);
    const lb = Math.hypot(b[0], b[1]);
    const ua = [a[0] / la, a[1] / la];
    const ub = [b[0] / lb, b[1] / lb];
    const angle = Math.acos(THREE.MathUtils.clamp(ua[0] * ub[0] + ua[1] * ub[1], -1, 1));
    const cut = Math.min(r / Math.tan(angle / 2), la * 0.45, lb * 0.45);
    if (!r || cut < 1e-5) {
      out.push(p);
      continue;
    }
    const start: Point2 = [p[0] + ua[0] * cut, p[1] + ua[1] * cut];
    const end: Point2 = [p[0] + ub[0] * cut, p[1] + ub[1] * cut];
    // Quadratic Bezier with the corner as control point: close to a circular fillet and always tangent.
    for (let k = 0; k <= arcSteps; k += 1) {
      const t = k / arcSteps;
      out.push([
        (1 - t) * (1 - t) * start[0] + 2 * (1 - t) * t * p[0] + t * t * end[0],
        (1 - t) * (1 - t) * start[1] + 2 * (1 - t) * t * p[1] + t * t * end[1],
      ]);
    }
  }
  return out;
}

/** Resample a closed polyline so no segment exceeds maxStep. */
export function densify(loop: readonly Point2[], maxStep = 0.003, closed = true): Point2[] {
  const out: Point2[] = [];
  for (let i = 0; i < (closed ? loop.length : loop.length - 1); i += 1) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxStep));
    for (let k = 0; k < steps; k += 1) out.push([lerp(a[0], b[0], k / steps), lerp(a[1], b[1], k / steps)]);
  }
  if (!closed) out.push(loop[loop.length - 1]);
  return out;
}

/** Chaikin corner cutting on a closed loop, or on an open route (its end points kept). */
export function chaikin(loop: readonly Point2[], passes = 2, closed = true): Point2[] {
  let out = [...loop];
  for (let p = 0; p < passes; p += 1) {
    const next: Point2[] = closed ? [] : [out[0]];
    for (let i = 0; i < (closed ? out.length : out.length - 1); i += 1) {
      const a = out[i];
      const b = out[(i + 1) % out.length];
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    if (!closed) next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

function bounds(loop: readonly Point2[]): [number, number, number, number] {
  let [minA, minB, maxA, maxB] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [a, b] of loop) {
    minA = Math.min(minA, a); maxA = Math.max(maxA, a); minB = Math.min(minB, b); maxB = Math.max(maxB, b);
  }
  return [minA, minB, maxA, maxB];
}

// Segment indexes per outline (outlines are never mutated): horizontal strips for the crossing test and square
// cells for the nearest-point search. Both return exactly what a scan of every segment would.
type LoopIndex = { minB: number; strips: number[][]; cells: Map<number, number[]> };
const STRIP = 0.01;
const CELL = 0.06;
const cellKey = (ca: number, cb: number) => (ca + 4096) * 8192 + cb + 4096;
const loopIndexes = new WeakMap<readonly Point2[], LoopIndex>();

function indexLoop(loop: readonly Point2[]): LoopIndex {
  const hit = loopIndexes.get(loop);
  if (hit) return hit;
  const [, minB, , maxB] = bounds(loop);
  const strips: number[][] = Array.from({ length: Math.floor((maxB - minB) / STRIP) + 1 }, () => []);
  const cells = new Map<number, number[]>();
  for (let i = 0; i < loop.length; i += 1) {
    const p = loop[i];
    const q = loop[(i + 1) % loop.length];
    const s1 = Math.floor((Math.max(p[1], q[1]) - minB) / STRIP);
    for (let k = Math.floor((Math.min(p[1], q[1]) - minB) / STRIP); k <= s1; k += 1) strips[k].push(i);
    const a1 = Math.floor(Math.max(p[0], q[0]) / CELL);
    const b1 = Math.floor(Math.max(p[1], q[1]) / CELL);
    for (let ca = Math.floor(Math.min(p[0], q[0]) / CELL); ca <= a1; ca += 1) {
      for (let cb = Math.floor(Math.min(p[1], q[1]) / CELL); cb <= b1; cb += 1) {
        const key = cellKey(ca, cb);
        const list = cells.get(key);
        if (list) list.push(i);
        else cells.set(key, [i]);
      }
    }
  }
  const index = { minB, strips, cells };
  loopIndexes.set(loop, index);
  return index;
}

export function insideLoop(loop: readonly Point2[], a: number, b: number) {
  const { minB, strips } = indexLoop(loop);
  const strip = strips[Math.floor((b - minB) / STRIP)];
  if (!strip) return false;
  let inside = false;
  for (const s of strip) {
    const [ai, bi] = loop[(s + 1) % loop.length];
    const [aj, bj] = loop[s];
    if ((bi > b) !== (bj > b) && a < ((aj - ai) * (b - bi)) / (bj - bi) + ai) inside = !inside;
  }
  return inside;
}

/** Nearest point on the outline, searched only within `CELL` of (a, b); the distance is Infinity beyond that. */
function closestOnLoop(loop: readonly Point2[], a: number, b: number): [number, number, number] {
  const { cells } = indexLoop(loop);
  let best = Infinity;
  let qa = 0;
  let qb = 0;
  const ca0 = Math.floor(a / CELL);
  const cb0 = Math.floor(b / CELL);
  for (let ca = ca0 - 1; ca <= ca0 + 1; ca += 1) {
    for (let cb = cb0 - 1; cb <= cb0 + 1; cb += 1) {
      for (const i of cells.get(cellKey(ca, cb)) ?? []) {
        const p = loop[i];
        const q = loop[(i + 1) % loop.length];
        const da = q[0] - p[0];
        const db = q[1] - p[1];
        const length2 = da * da + db * db || 1e-12;
        const t = clamp01(((a - p[0]) * da + (b - p[1]) * db) / length2);
        const pa = p[0] + da * t;
        const pb = p[1] + db * t;
        const d2 = (a - pa) ** 2 + (b - pb) ** 2;
        if (d2 < best) {
          best = d2;
          qa = pa;
          qb = pb;
        }
      }
    }
  }
  return best <= CELL * CELL ? [qa, qb, Math.sqrt(best)] : [0, 0, Infinity];
}

// ---------------------------------------------------------------------------------------------------------------
// Snap trimming

export type Region = { key: string; loop: Point2[]; chart: keyof typeof charts; snap?: boolean };
export type Trim = { grid: Grid; groups: Map<string, number[]>; state: Int8Array[] };

/**
 * Snap grid vertices within half a cell of each outline onto it (re-evaluating the surface), then sort every
 * triangle into the first region that contains it. No vertices are added; the quad diagonal follows the outline.
 */
export function trimGrid(grid: Grid, regions: readonly Region[], baseKey = "paint"): Trim {
  const { nu, nv } = grid;
  const n = nu * nv;
  const snappedTo = new Int16Array(n).fill(-1);
  const coords = (r: Region, index: number) => charts[r.chart](vertex(grid, index));
  const valid = (r: Region, index: number) => chartFacing[r.chart](normal(grid, index), vertex(grid, index));

  // Candidates: vertex -> region with the smallest offset in index space.
  const best = new Float64Array(n).fill(Infinity);
  const target = new Float64Array(n * 2);
  regions.forEach((region, r) => {
    if (region.snap === false) return;
    const [minA, minB, maxA, maxB] = bounds(region.loop);
    for (let i = 1; i < nu - 1; i += 1) {
      for (let k = 1; k < nv - 1; k += 1) {
        const index = i * nv + k;
        const [a, b] = coords(region, index);
        if (a < minA - 0.08 || a > maxA + 0.08 || b < minB - 0.08 || b > maxB + 0.08) continue;
        if (!valid(region, index)) continue;
        const [qa, qb, distance] = closestOnLoop(region.loop, a, b);
        if (distance > 0.06) continue;
        const ca = coords(region, index + nv);
        const cb = coords(region, index - nv);
        const cc = coords(region, index + 1);
        const cd = coords(region, index - 1);
        const j00 = (ca[0] - cb[0]) / 2;
        const j10 = (ca[1] - cb[1]) / 2;
        const j01 = (cc[0] - cd[0]) / 2;
        const j11 = (cc[1] - cd[1]) / 2;
        const det = j00 * j11 - j01 * j10;
        if (Math.abs(det) < 1e-12) continue;
        const da = qa - a;
        const db = qb - b;
        const di = (j11 * da - j01 * db) / det;
        const dk = (-j10 * da + j00 * db) / det;
        const size = Math.max(Math.abs(di), Math.abs(dk));
        if (size < 0.45 && size < best[index]) {
          best[index] = size;
          snappedTo[index] = r;
          target[index * 2] = qa;
          target[index * 2 + 1] = qb;
        }
      }
    }
  });

  // Newton on (u, v) so the vertex lands on the outline in chart space.
  for (let index = 0; index < n; index += 1) {
    const r = snappedTo[index];
    if (r < 0) continue;
    const chart = charts[regions[r].chart];
    let u = grid.uv[index * 2];
    let v = grid.uv[index * 2 + 1];
    const [u0, v0] = [u, v];
    const hu = Math.abs(grid.step[0]) * 1e-3 + 1e-7;
    const hv = Math.abs(grid.step[1]) * 1e-3 + 1e-7;
    const goal = [target[index * 2], target[index * 2 + 1]];
    let ok = false;
    for (let iteration = 0; iteration < 8; iteration += 1) {
      const c = chart(grid.surface(u, v));
      const ra = goal[0] - c[0];
      const rb = goal[1] - c[1];
      if (Math.hypot(ra, rb) < 1e-4) {
        ok = true;
        break;
      }
      const cu = chart(grid.surface(u + hu, v));
      const cv = chart(grid.surface(u, v + hv));
      const j00 = (cu[0] - c[0]) / hu;
      const j10 = (cu[1] - c[1]) / hu;
      const j01 = (cv[0] - c[0]) / hv;
      const j11 = (cv[1] - c[1]) / hv;
      const det = j00 * j11 - j01 * j10;
      if (Math.abs(det) < 1e-14) break;
      u += (j11 * ra - j01 * rb) / det;
      v += (-j10 * ra + j00 * rb) / det;
    }
    if (!ok || Math.abs(u - u0) > Math.abs(grid.step[0]) * 2.5 || Math.abs(v - v0) > Math.abs(grid.step[1]) * 2.5) {
      snappedTo[index] = -1;
      continue;
    }
    grid.uv[index * 2] = u;
    grid.uv[index * 2 + 1] = v;
    grid.pos.set(grid.surface(u, v), index * 3);
    setNormal(grid, index);
  }

  // Per region: 1 inside, 0 on the outline, -1 outside.
  const state = regions.map((region, r) => {
    const out = new Int8Array(n);
    const [minA, minB, maxA, maxB] = bounds(region.loop);
    for (let index = 0; index < n; index += 1) {
      if (snappedTo[index] === r) continue;
      const [a, b] = coords(region, index);
      const inBox = a >= minA && a <= maxA && b >= minB && b <= maxB;
      out[index] = inBox && valid(region, index) && insideLoop(region.loop, a, b) ? 1 : -1;
    }
    return out;
  });
  grid.cache = undefined;

  const groups = new Map<string, number[]>();
  const push = (key: string, a: number, b: number, c: number) => {
    const pa = vertex(grid, a);
    const pb = vertex(grid, b);
    const pc = vertex(grid, c);
    const ab = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const ac = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const area = Math.hypot(ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]);
    if (area < 1e-9) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(a, b, c);
  };
  const classify = (tri: [number, number, number]) => {
    for (let r = 0; r < regions.length; r += 1) {
      const s = state[r];
      const values = tri.map((index) => s[index]);
      const hasIn = values.includes(1);
      const hasOut = values.includes(-1);
      if (hasIn && !hasOut) return regions[r].key;
      if (hasOut && !hasIn) continue;
      // All on the outline, or straddling it: decide by the centroid.
      const region = regions[r];
      const cs = tri.map((index) => coords(region, index));
      const a = (cs[0][0] + cs[1][0] + cs[2][0]) / 3;
      const b = (cs[0][1] + cs[1][1] + cs[2][1]) / 3;
      if (tri.every((index) => valid(region, index) || s[index] === 0) && insideLoop(region.loop, a, b)) return region.key;
    }
    return baseKey;
  };
  const onAny = (index: number) => state.some((s) => s[index] === 0);
  for (let i = 0; i < nu - 1; i += 1) {
    for (let k = 0; k < nv - 1; k += 1) {
      const a = i * nv + k;
      const b = a + nv;
      const c = b + 1;
      const d = a + 1;
      const flip = onAny(b) && onAny(d) && !(onAny(a) && onAny(c));
      const tris: [number, number, number][] = flip ? [[a, d, b], [b, d, c]] : [[a, c, b], [a, d, c]];
      for (const tri of tris) {
        // Winding gives outward faces for sign = 1 surfaces; reversed for sign = -1.
        const [p, q, r] = grid.sign > 0 ? tri : [tri[0], tri[2], tri[1]];
        push(classify(tri), p, q, r);
      }
    }
  }
  return { grid, groups, state };
}

export function untrimmed(grid: Grid, key = "paint"): Trim {
  return trimGrid(grid, [], key);
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry assembly

export type Displace = (p: Vec3, n: Vec3, index: number) => Vec3;

/** BufferGeometry for one group of a trimmed grid; optionally mirrored across z = 0 (winding reversed). */
export function gridGeometry(trim: Trim, key: string, mirror = true, displace?: Displace): THREE.BufferGeometry | null {
  const triangles = trim.groups.get(key);
  if (!triangles?.length) return null;
  const { grid } = trim;
  const remap = new Map<number, number>();
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  for (const source of triangles) {
    let target = remap.get(source);
    if (target === undefined) {
      target = remap.size;
      remap.set(source, target);
      const p = vertex(grid, source);
      const n = normal(grid, source);
      const q = displace ? displace(p, n, source) : p;
      positions.push(q[0], q[1], q[2]);
      normals.push(n[0], n[1], n[2]);
    }
    index.push(target);
  }
  return finish(positions, normals, index, mirror);
}

export function finish(positions: number[], normals: number[], index: number[], mirror: boolean) {
  if (mirror) {
    const count = positions.length / 3;
    for (let i = 0; i < count; i += 1) {
      positions.push(positions[i * 3], positions[i * 3 + 1], -positions[i * 3 + 2]);
      normals.push(normals[i * 3], normals[i * 3 + 1], -normals[i * 3 + 2]);
    }
    const triangles = index.length;
    for (let i = 0; i < triangles; i += 3) index.push(index[i] + count, index[i + 2] + count, index[i + 1] + count);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Mirror any geometry across z = 0 into a new geometry (winding reversed). */
export function mirrored(geometry: THREE.BufferGeometry) {
  const source = geometry.index ? geometry : geometry;
  const position = source.getAttribute("position");
  const normalAttribute = source.getAttribute("normal");
  const positions = Array.from(position.array as ArrayLike<number>);
  const normals = Array.from(normalAttribute.array as ArrayLike<number>);
  const index = source.index ? Array.from(source.index.array) : positions.map((_, i) => i).filter((i) => i < positions.length / 3);
  return finish(positions, normals, index, true);
}

// ---------------------------------------------------------------------------------------------------------------
// Placement on the surface

/** Locate the grid surface point whose chart coordinates are q, starting from the nearest grid vertex. */
export function locate(grid: Grid, chart: Chart, q: Point2, facing?: (n: Vec3, p: Vec3) => boolean): { p: Vec3; n: Vec3 } | null {
  // Nearest facing vertex in chart space, through a bucket grid of BUCKET-metre cells built once per chart.
  const BUCKET = 0.04;
  const key = (a: number, b: number) => Math.floor(a / BUCKET) * 4096 + Math.floor(b / BUCKET);
  grid.cache ??= new Map();
  let cached = grid.cache.get(chart);
  if (!cached) {
    const coords = new Float64Array(grid.nu * grid.nv * 2);
    const buckets = new Map<number, number[]>();
    for (let index = 0; index < grid.nu * grid.nv; index += 1) {
      const p = vertex(grid, index);
      if (facing && !facing(normal(grid, index), p)) {
        coords[index * 2] = coords[index * 2 + 1] = NaN;
        continue;
      }
      const c = chart(p);
      coords[index * 2] = c[0];
      coords[index * 2 + 1] = c[1];
      const k = key(c[0], c[1]);
      const list = buckets.get(k);
      if (list) list.push(index);
      else buckets.set(k, [index]);
    }
    cached = { coords, buckets };
    grid.cache.set(chart, cached);
  }
  const { coords, buckets } = cached;
  let bestIndex = -1;
  let bestDistance = Infinity;
  const ca = Math.floor(q[0] / BUCKET);
  const cb = Math.floor(q[1] / BUCKET);
  for (let ring = 0; ring < 64; ring += 1) {
    // Anything in ring r is at least (r - 1) cells away; stop once that cannot beat the best.
    if (bestIndex >= 0 && ((ring - 1) * BUCKET) ** 2 > bestDistance) break;
    for (let i = -ring; i <= ring; i += 1) {
      for (let j = -ring; j <= ring; j += 1) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        const list = buckets.get((ca + i) * 4096 + (cb + j));
        if (!list) continue;
        for (const index of list) {
          const da = coords[index * 2] - q[0];
          const db = coords[index * 2 + 1] - q[1];
          const d = da * da + db * db;
          if (d < bestDistance) {
            bestDistance = d;
            bestIndex = index;
          }
        }
      }
    }
  }
  if (bestIndex < 0) return null;
  let u = grid.uv[bestIndex * 2];
  let v = grid.uv[bestIndex * 2 + 1];
  const hu = Math.abs(grid.step[0]) * 1e-3 + 1e-7;
  const hv = Math.abs(grid.step[1]) * 1e-3 + 1e-7;
  for (let iteration = 0; iteration < 10; iteration += 1) {
    const c = chart(grid.surface(u, v));
    const ra = q[0] - c[0];
    const rb = q[1] - c[1];
    if (Math.hypot(ra, rb) < 5e-5) break;
    const cu = chart(grid.surface(u + hu, v));
    const cv = chart(grid.surface(u, v + hv));
    const j00 = (cu[0] - c[0]) / hu;
    const j10 = (cu[1] - c[1]) / hu;
    const j01 = (cv[0] - c[0]) / hv;
    const j11 = (cv[1] - c[1]) / hv;
    const det = j00 * j11 - j01 * j10;
    if (Math.abs(det) < 1e-14) break;
    u += (j11 * ra - j01 * rb) / det;
    v += (-j10 * ra + j00 * rb) / det;
  }
  return { p: grid.surface(u, v), n: normalAt(grid, u, v) };
}

/** A thin strip along a polyline of surface points, lifted along the normals (shut lines, seals, gaskets). */
export function ribbon(points: readonly { p: Vec3; n: Vec3 }[], width: number, lift: number, closed = false, offset = 0): THREE.BufferGeometry | null {
  if (points.length < 2) return null;
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  const count = points.length;
  for (let i = 0; i < count; i += 1) {
    const prev = points[closed ? (i - 1 + count) % count : Math.max(i - 1, 0)].p;
    const next = points[closed ? (i + 1) % count : Math.min(i + 1, count - 1)].p;
    const { p, n } = points[i];
    const t = [next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]];
    // Side direction = n x t, in the surface plane.
    const sideDir = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
    const length = Math.hypot(sideDir[0], sideDir[1], sideDir[2]) || 1;
    for (const s of [-1, 1]) {
      const w = (s * width) / 2 + offset;
      positions.push(
        p[0] + n[0] * lift + (sideDir[0] / length) * w,
        p[1] + n[1] * lift + (sideDir[1] / length) * w,
        p[2] + n[2] * lift + (sideDir[2] / length) * w,
      );
      normals.push(n[0], n[1], n[2]);
    }
  }
  const segments = closed ? count : count - 1;
  for (let i = 0; i < segments; i += 1) {
    const a = i * 2;
    const b = ((i + 1) % count) * 2;
    index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geometry = finish(positions, normals, index, false);
  return geometry;
}

/** Sweep a closed 2D profile (in the local side/normal plane) along a path of surface points. */
export function sweep(points: readonly { p: Vec3; n: Vec3 }[], profile: readonly Point2[], closed = false): THREE.BufferGeometry | null {
  if (points.length < 2) return null;
  const positions: number[] = [];
  const index: number[] = [];
  const count = points.length;
  const m = profile.length;
  for (let i = 0; i < count; i += 1) {
    const prev = points[closed ? (i - 1 + count) % count : Math.max(i - 1, 0)].p;
    const next = points[closed ? (i + 1) % count : Math.min(i + 1, count - 1)].p;
    const { p, n } = points[i];
    const t = [next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]];
    const s = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
    const length = Math.hypot(s[0], s[1], s[2]) || 1;
    for (const [a, b] of profile) {
      positions.push(p[0] + (s[0] / length) * a + n[0] * b, p[1] + (s[1] / length) * a + n[1] * b, p[2] + (s[2] / length) * a + n[2] * b);
    }
  }
  const segments = closed ? count : count - 1;
  for (let i = 0; i < segments; i += 1) {
    const next = (i + 1) % count;
    for (let k = 0; k < m; k += 1) {
      const a = i * m + k;
      const b = i * m + ((k + 1) % m);
      const c = next * m + k;
      const d = next * m + ((k + 1) % m);
      index.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
