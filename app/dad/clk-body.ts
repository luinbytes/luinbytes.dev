import * as THREE from "three";
import { CLK_DIMENSIONS, CLK_GREENHOUSE, CLK_GUIDES, CLK_PLAN, CLK_SIDE, CLK_STANCE, type Point2 } from "./clk-spec";
import {
  ARCHES, Y_JOINT_FRONT, Y_JOINT_REAR, buildGrid, chaikin, charts, chartFacing, densify, gridGeometry, insideLoop,
  locate, normal, ribbon, ringAt, roundedPolygon, shellPoint, SIDE_SPANS, TOP_SPANS, capR, kR, rearJointX, beltline, side, shellRingParams, shellStations, trimGrid, vertex, xF, xR, xRplan,
  frontWaterline, rearWaterline, finish, type Grid, type Region, type Trim, type Vec3,
} from "./clk-surface";

export type MaterialKey =
  | "paint" | "glass" | "glossBlack" | "wheel" | "chrome" | "reflector" | "matte" | "lensClear" | "tailRed" | "tailClear" | "bulb"
  | "fog" | "tyre" | "disc" | "caliper" | "satin" | "insert";
export type Groups = Partial<Record<MaterialKey, THREE.BufferGeometry[]>>;
export type Placed = { p: Vec3; n: Vec3 };

export function addTo(groups: Groups, key: MaterialKey, geometry: THREE.BufferGeometry | null | undefined) {
  if (!geometry) return;
  (groups[key] ??= []).push(geometry);
}

const SHELL_END = CLK_GUIDES.shellEnd;

// ---------------------------------------------------------------------------------------------------------------
// Outlines

function archLoop(arch: (typeof ARCHES)[number]): Point2[] {
  const points: Point2[] = [[arch.x - arch.rx, 0.05]];
  for (let i = 0; i <= 48; i += 1) {
    const a = Math.PI - (i / 48) * Math.PI;
    points.push([arch.x + arch.rx * Math.cos(a), arch.y + arch.ry * Math.sin(a)]);
  }
  points.push([arch.x + arch.rx, 0.05]);
  return densify(points, 0.008);
}

/** Closed loop in the top chart (x, z), mirrored across the centreline. */
function mirroredTopLoop(half: readonly Point2[], radius: number): Point2[] {
  const full: Point2[] = [...half, ...[...half].reverse().map(([x, z]) => [x, -z] as Point2)];
  return densify(roundedPolygon(full, radius), 0.008);
}

/**
 * Side glass edge: the rounded outline, with its sill run laid exactly on the body's belt row (beltline): a sill a
 * few millimetres off the belt flipped grid cells between glass and paint and left stepped tabs along it.
 */
function sideGlassLoop(): Point2[] {
  const loop = densify(chaikin(CLK_GREENHOUSE.sideGlass, 2), 0.008);
  return loop.map(([x, y]) => (x > 1.6 && x < 3.54 && Math.abs(y - beltline(x)) < 0.012 ? [x, beltline(x)] as Point2 : [x, y] as Point2));
}

export const OUTLINES = {
  arches: ARCHES.map(archLoop),
  sideGlass: sideGlassLoop(),
  windscreen: mirroredTopLoop([[1.375, 0], [1.4, 0.4], [1.445, 0.64], [1.62, 0.66], [2.17, 0.545], [2.2, 0.3], [2.205, 0]], 0.03),
  backlight: mirroredTopLoop([[3.12, 0], [3.125, 0.46], [3.2, 0.535], [3.6, 0.6], [4.02, 0.66], [4.035, 0.3], [4.04, 0]], 0.04),
};

// ---------------------------------------------------------------------------------------------------------------
// Surfaces

export function shellGrid(): Grid {
  const xs = shellStations();
  return buildGrid((u, v) => shellPoint(u, v), xs, (x) => shellRingParams(x), 1);
}

/**
 * x of the rear cap at height y and fraction r of the end ring's half-width. Down the sides the cap continues the
 * shell's own plan law (capR), so the seam at SHELL_END is tangent-continuous and the tail corner turns as one
 * surface; across the deck rows (`deck` = 1, not plan-capped) it keeps a plain bulge aft to the tail profile.
 */
function capX(y: number, r: number, deck: number) {
  const back = xR(y) - SHELL_END;
  const a = Math.min(Math.abs(r), 1);
  const bulge = SHELL_END + back * (1 - a ** 4);
  const planBack = xRplan(y) - SHELL_END;
  if (deck >= 1 || planBack <= 0) return bulge;
  const k = kR(y);
  // Measured from the same plan profile as the shell (xRplan), so the seam at SHELL_END stays continuous; the
  // centreline keeps the raked tail profile, blending to the plan profile outboard late (a^4), so the section stays
  // convex in plan (an earlier blend put the centre ahead of its neighbours: a hollow across the tail panel).
  const dEnd = planBack * k;
  const goal = a * capR(dEnd);
  let lo = 0;
  let hi = dEnd;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (capR(mid) < goal) lo = mid;
    else hi = mid;
  }
  const ref = xR(y) + (xRplan(y) - xR(y)) * a ** 4;
  return lerp(ref - (lo + hi) / 2 / k, bulge, deck);
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Deck weight of an end-ring parameter: the top rows (v <= 5) bulge, the side rows follow the plan law. */
const deckWeight = (v: number) => 1 - Math.min(Math.max((v - 4.6) / 0.8, 0), 1) ** 2 * (3 - 2 * Math.min(Math.max((v - 4.6) / 0.8, 0), 1));

/** Rear cap: fills the shell's last station ring, out to the tail profile. */
export function capGrid(): Grid {
  const ring = ringAt(SHELL_END);
  const vs = shellRingParams(SHELL_END);
  const rs = Array.from({ length: 30 }, (_, i) => 0.5 * (i / 29 + Math.sin((i / 29) * Math.PI / 2)));
  const surface = (r: number, v: number): Vec3 => {
    const [z, y] = ring.at(v);
    return [capX(y, r, deckWeight(v)), y, r * z];
  };
  return buildGrid(surface, rs, () => vs, -1);
}

const frontEnd = (y: number) => {
  const arch = ARCHES[0];
  const t = (y - arch.y) / arch.ry;
  const xArch = arch.x - arch.rx * (t > 0 ? Math.sqrt(Math.max(1 - t * t, 0)) : 1);
  return xArch - xF(y);
};

const rearEnd = (y: number) => {
  const arch = ARCHES[1];
  const t = (y - arch.y) / arch.ry;
  const xArch = arch.x + arch.rx * (t > 0 ? Math.sqrt(Math.max(1 - t * t, 0)) : 1);
  return xR(y) - Math.max(xArch, rearJointX(y));
};

function rows(from: number, to: number, count: number) {
  // Denser at both ends, where the lip and the joint roll.
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    return from + (to - from) * (0.5 - 0.5 * Math.cos(Math.PI * t));
  });
}
const columns = (count: number) => Array.from({ length: count }, (_, i) => i / (count - 1));

export function frontBumperGrid(): Grid {
  const ys = rows(0.235, Y_JOINT_FRONT - 0.0015, 30);
  return buildGrid((s, y) => frontWaterline(s, y, frontEnd), columns(64), () => ys, -1);
}

export function rearBumperGrid(): Grid {
  // Rows close up on both sides of the crisp upper edge, so it reads as an edge, not a roll.
  const { rearBumperEdge: edge, rearBumperCrease: crease } = CLK_GUIDES;
  const ys = [...rows(0.225, crease, 14), ...rows(crease, edge, 10).slice(1), ...rows(edge, Y_JOINT_REAR, 11).slice(1)];
  return buildGrid((s, y) => rearWaterline(s, y, rearEnd), columns(64), () => ys, 1);
}

// ---------------------------------------------------------------------------------------------------------------
// Placement helpers on a trimmed surface

export function place(grid: Grid, chart: keyof typeof charts, points: readonly Point2[]): Placed[] {
  const out: Placed[] = [];
  for (const q of points) {
    const hit = locate(grid, charts[chart], q, chartFacing[chart]);
    if (!hit) continue;
    // Newton can stop off target where the chart folds (corners); a stray point would spike a ribbon off the body.
    const c = charts[chart](hit.p);
    if (Math.hypot(c[0] - q[0], c[1] - q[1]) < 0.003) out.push(hit);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Exact sections: chart (a, y) -> body point, by walking the body's horizontal section at height y. Used for lenses,
// badges and recesses so their outlines are drawn from the outline itself, not from snapped grid cells.

/** Ring parameter v at which a station ring reaches height y (y falls monotonically with v). */
function ringV(ring: ReturnType<typeof ringAt>, y: number) {
  let lo = 0;
  let hi = TOP_SPANS + SIDE_SPANS;
  for (let i = 0; i < 22; i += 1) {
    const mid = (lo + hi) / 2;
    if (ring.at(mid)[1] > y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export type SectionMap = (a: number, y: number) => Vec3;

/**
 * Body point from chart coordinates. "front": a = z on the nose (shell only). "tail": a = z + (xR(y) - x), the
 * distance round the tail at constant height, across the rear cap and on along the quarter.
 */
export function sectionMap(kind: "front" | "tail"): SectionMap {
  const xs = kind === "front" ? shellStations().filter((x) => x <= 1.1) : shellStations().filter((x) => x >= 3.75).reverse();
  const end = ringAt(SHELL_END);
  const sections = new Map<number, { a: number[]; p: Vec3[] }>();
  const section = (y: number) => {
    const hit = sections.get(y);
    if (hit) return hit;
    const a: number[] = [];
    const p: Vec3[] = [];
    const push = (point: Vec3) => {
      const value = kind === "front" ? point[2] : point[2] + xR(y) - point[0];
      if (a.length && value <= a[a.length - 1]) return; // keep the walk monotone in a
      a.push(value);
      p.push(point);
    };
    if (kind === "tail") {
      const v = ringV(end, y);
      const zEnd = end.at(v)[0];
      for (let i = 0; i <= 28; i += 1) {
        const r = 1 - (1 - i / 28) ** 1.6;
        push([capX(y, r, deckWeight(v)), y, r * zEnd]);
      }
    }
    for (const x of xs) {
      if (kind === "tail" && x >= SHELL_END) continue;
      const ring = ringAt(x);
      push([x, y, ring.at(ringV(ring, y))[0]]);
    }
    const out = { a, p };
    sections.set(y, out);
    return out;
  };
  return (a, y) => {
    const { a: as, p } = section(y);
    let lo = 0;
    let hi = as.length - 1;
    if (a <= as[0]) hi = 1;
    else if (a >= as[hi]) lo = hi - 1;
    else {
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (as[mid] <= a) lo = mid;
        else hi = mid;
      }
    }
    const t = (a - as[lo]) / (as[hi] - as[lo]);
    return [p[lo][0] + (p[hi][0] - p[lo][0]) * t, y, p[lo][2] + (p[hi][2] - p[lo][2]) * t];
  };
}

/** Horizontal extent of a horizontally convex loop at height b, or null above / below it. */
export function loopSpan(loop: readonly Point2[], b: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < loop.length; i += 1) {
    const [a0, b0] = loop[i];
    const [a1, b1] = loop[(i + 1) % loop.length];
    if ((b0 > b) === (b1 > b)) continue;
    const a = a0 + ((a1 - a0) * (b - b0)) / (b1 - b0);
    lo = Math.min(lo, a);
    hi = Math.max(hi, a);
  }
  return lo < hi ? [lo, hi] : null;
}

export type Patch = {
  rows: Placed[][];
  /** Closed outline of the patch (left edge up, top row, right edge down, bottom row). */
  boundary: Placed[];
  geometry: THREE.BufferGeometry;
};

/**
 * Structured mesh over a horizontally convex chart region, mapped onto the body and lifted along its normal.
 * Rows run at constant b (cosine-spaced so the top and bottom edges are dense); each spans span(b).
 */
export function chartPatch(
  map: SectionMap, range: [number, number], span: (b: number) => [number, number] | null,
  rowCount: number, columnCount: number, lift: (a: number, b: number, s: number) => number = () => 0, mirror = true,
  smoothNormals = 0,
): Patch | null {
  const grid: { a: number; b: number; p: Vec3 }[][] = [];
  for (let i = 0; i < rowCount; i += 1) {
    const b = range[0] + (range[1] - range[0]) * (0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / rowCount));
    const extent = span(b);
    if (!extent) continue;
    const row = [];
    for (let j = 0; j < columnCount; j += 1) {
      const a = extent[0] + ((extent[1] - extent[0]) * j) / (columnCount - 1);
      row.push({ a, b, p: map(a, b) });
    }
    grid.push(row);
  }
  if (grid.length < 2) return null;
  const n = grid.length;
  const m = columnCount;
  let field: Vec3[][] = grid.map((row, i) => row.map((cell, j) => {
    const up = grid[Math.min(i + 1, n - 1)][j].p;
    const down = grid[Math.max(i - 1, 0)][j].p;
    const right = row[Math.min(j + 1, m - 1)].p;
    const left = row[Math.max(j - 1, 0)].p;
    const du = new THREE.Vector3(up[0] - down[0], up[1] - down[1], up[2] - down[2]);
    const dv = new THREE.Vector3(right[0] - left[0], right[1] - left[1], right[2] - left[2]);
    const normalVector = du.cross(dv).normalize();
    // Outward: away from the middle of the car.
    if (normalVector.dot(new THREE.Vector3(cell.p[0] - 2.3, cell.p[1] - 0.55, cell.p[2])) < 0) normalVector.negate();
    return [normalVector.x, normalVector.y, normalVector.z] as Vec3;
  }));
  // Optional relaxation: a lens that wraps a hard body corner should shade as if the corner were rounded.
  for (let pass = 0; pass < smoothNormals; pass += 1) {
    field = field.map((row, i) => row.map((nv, j) => {
      const sum = [0, 1, 2].map((k) => nv[k] * 2 + field[Math.max(i - 1, 0)][j][k] + field[Math.min(i + 1, n - 1)][j][k]
        + row[Math.max(j - 1, 0)][k] + row[Math.min(j + 1, m - 1)][k]);
      const length = Math.hypot(sum[0], sum[1], sum[2]) || 1;
      return [sum[0] / length, sum[1] / length, sum[2] / length] as Vec3;
    }));
  }
  const rows: Placed[][] = grid.map((row, i) => row.map((cell, j) => {
    const nv = field[i][j];
    const h = lift(cell.a, cell.b, j / (m - 1));
    return { p: [cell.p[0] + nv[0] * h, cell.p[1] + nv[1] * h, cell.p[2] + nv[2] * h] as Vec3, n: nv };
  }));
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  rows.flat().forEach(({ p, n: nv }) => {
    positions.push(...p);
    normals.push(...nv);
  });
  for (let i = 0; i + 1 < n; i += 1) {
    for (let j = 0; j + 1 < m; j += 1) {
      const a = i * m + j;
      const tri = (x: number, y: number, z: number) => {
        // Wind each triangle to face its first vertex's normal.
        const P = (k: number) => new THREE.Vector3(positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]);
        const face = P(y).sub(P(x)).cross(P(z).sub(P(x)));
        const facing = face.dot(new THREE.Vector3(normals[x * 3], normals[x * 3 + 1], normals[x * 3 + 2])) >= 0;
        index.push(...(facing ? [x, y, z] : [x, z, y]));
      };
      tri(a, a + 1, a + m);
      tri(a + 1, a + m + 1, a + m);
    }
  }
  const boundary = [
    ...rows.map((row) => row[0]),
    ...rows[n - 1].slice(1, -1),
    ...[...rows].reverse().map((row) => row[m - 1]),
    ...[...rows[0]].reverse().slice(1, -1),
  ];
  return { rows, boundary, geometry: finish(positions, normals, index, mirror) };
}

/** Wall strip round a closed boundary, from `from` to `to` along each point's normal (mirrored). */
export function rim(boundary: readonly Placed[], from: number, to: number, closed = true) {
  const rows = [from, to].map((h) => boundary.map(({ p, n }) => [p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h] as Vec3));
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  const count = boundary.length;
  for (let i = 0; i < count; i += 1) {
    const next = boundary[(i + 1) % count].p;
    const prev = boundary[(i - 1 + count) % count].p;
    const t = new THREE.Vector3(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]);
    const out = t.cross(new THREE.Vector3(...boundary[i].n)).normalize();
    for (const row of rows) {
      positions.push(...row[i]);
      normals.push(out.x, out.y, out.z);
    }
  }
  for (let i = 0; i < (closed ? count : count - 1); i += 1) {
    const a = i * 2;
    const b = ((i + 1) % count) * 2;
    index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  return finish(positions, normals, index, true);
}

// ---------------------------------------------------------------------------------------------------------------
// Body

export type BodyParts = {
  groups: Groups;
  shell: Grid;
  cap: Grid;
  front: Grid;
  rear: Grid;
  trims: Record<"shell" | "cap" | "front" | "rear", Trim>;
};

/** Extra regions other modules cut into the surfaces (lamps, grille, intakes, plate recess...). */
export type Cuts = { shell: Region[]; cap: Region[]; front: Region[]; rear: Region[] };

export function buildBody(cuts: Cuts): BodyParts {
  const groups: Groups = {};
  const shell = shellGrid();
  const cap = capGrid();
  const front = frontBumperGrid();
  const rear = rearBumperGrid();

  const shellRegions: Region[] = [
    ...cuts.shell,
    ...OUTLINES.arches.map((loop) => ({ key: "hole", loop, chart: "side" as const })),
    { key: "glass", loop: OUTLINES.sideGlass, chart: "side" },
    { key: "glass", loop: OUTLINES.windscreen, chart: "top" },
    { key: "glass", loop: OUTLINES.backlight, chart: "top" },
  ];
  const trims = {
    shell: trimGrid(shell, shellRegions),
    cap: trimGrid(cap, cuts.cap),
    front: trimGrid(front, [...cuts.front]),
    rear: trimGrid(rear, [...cuts.rear]),
  };
  for (const trim of Object.values(trims)) {
    addTo(groups, "paint", gridGeometry(trim, "paint"));
    addTo(groups, "glass", gridGeometry(trim, "glass"));
  }

  // Window seals: an 18 mm matte seal round the side glass; gloss black seals on the screens, each with a black frit
  // band printed just inside the edge, so the glass reads as glass rather than more paint.
  for (const [loop, chart] of [[OUTLINES.sideGlass, "side"], [OUTLINES.windscreen, "top"], [OUTLINES.backlight, "top"]] as const) {
    const points = place(shell, chart, chart === "top" ? loop.filter(([, z]) => z >= -0.001) : loop);
    if (chart === "side") {
      addMirrored(groups, "matte", ribbon(points, 0.018, 0.002, true));
      continue;
    }
    addMirrored(groups, "glossBlack", ribbon(points, 0.008, 0.0024));
    // Positive offset is inboard on these loops (toward the middle of the glass).
    addMirrored(groups, "matte", ribbon(points, 0.045, 0.0018, false, 0.026));
  }
  const [jointLow, jointHigh] = CLK_GREENHOUSE.glassJoint;
  const joint = place(shell, "side", Array.from({ length: 12 }, (_, i) => [jointLow + ((jointHigh - jointLow) * i) / 11, 0.99 + (0.345 * i) / 11] as Point2)
    .filter(([x, y]) => insideLoop(OUTLINES.sideGlass, x, y)));
  addMirrored(groups, "glossBlack", ribbon(joint, 0.007, 0.0015));
  // Cowl strip at the screen base.
  const cowl = place(shell, "top", Array.from({ length: 24 }, (_, i) => [1.36 + 0.07 * (i / 23) ** 2 + 0.012, (0.64 * i) / 23] as Point2));
  addMirrored(groups, "matte", ribbon(cowl, 0.025, 0.002));

  // Shut lines: doors, bumper joints, bonnet, boot.
  const shut = (points: Placed[], width = 0.0035) => addMirrored(groups, "matte", ribbon(points, width, 0.002));
  for (const [top, bottom] of [CLK_SIDE.doorShut.front, CLK_SIDE.doorShut.rear]) {
    const belt = 0.93 + (top - 1.46) * 0.04;
    shut(place(shell, "side", Array.from({ length: 26 }, (_, i) => [top + ((bottom - top) * i) / 25, belt - ((belt - 0.2) * i) / 25] as Point2)));
  }
  // Joint lines sit in the 3 mm gaps; dark backing strips stop light leaking through them.
  addMirrored(groups, "matte", jointBacking(front, front.nv - 1, 0.012));
  addMirrored(groups, "matte", jointBacking(rear, rear.nv - 1, 0.012));
  // The rear bumper is its own moulding: a visible shut line along its top edge, round the tail and down the quarter.
  // It runs along the crisp upper edge (grid row 22: 14 rows to the crease, 9 more to the edge), not the hidden joint above.
  const rearTop = Array.from({ length: rear.nu }, (_, i) => ({ p: vertex(rear, i * rear.nv + 22), n: normal(rear, i * rear.nv + 22) }));
  addMirrored(groups, "matte", ribbon(rearTop.filter(({ p }) => p[2] >= 0), 0.005, 0.003));

  // Arch liners, floor.
  for (const arch of ARCHES) addMirrored(groups, "matte", archLiner(arch));
  addTo(groups, "matte", floor());
  return { groups, shell, cap, front, rear, trims };
}

export function addMirrored(groups: Groups, key: MaterialKey, geometry: THREE.BufferGeometry | null) {
  if (!geometry) return;
  addTo(groups, key, geometry);
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const positions = Array.from(position.array as ArrayLike<number>);
  const normals = Array.from(normal.array as ArrayLike<number>);
  for (let i = 2; i < positions.length; i += 3) {
    positions[i] = -positions[i];
    normals[i] = -normals[i];
  }
  const source = geometry.index ? Array.from(geometry.index.array) : positions.slice(0, positions.length / 3).map((_, i) => i);
  const index: number[] = [];
  for (let i = 0; i < source.length; i += 3) index.push(source[i], source[i + 2], source[i + 1]);
  addTo(groups, key, finish(positions, normals, index, false));
}

/** A dark strip just inside a bumper's top row, so the joint gap reads as a shadow, not a slot of light. */
function jointBacking(grid: Grid, k: number, depth: number) {
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < grid.nu; i += 1) {
    const at = (i * grid.nv + k) * 3;
    const p = [grid.pos[at], grid.pos[at + 1], grid.pos[at + 2]];
    const n = [grid.nor[at], grid.nor[at + 1], grid.nor[at + 2]];
    positions.push(p[0] - n[0] * 0.001, p[1] - 0.001, p[2] - n[2] * 0.001, p[0] - n[0] * depth, p[1] + 0.006, p[2] - n[2] * depth);
    normals.push(0, 1, 0, 0, 1, 0);
    if (i) {
      const a = (i - 1) * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = finish(positions, normals, index, false);
  return geometry;
}

/**
 * Wheelhouse liner behind each arch, centred on the wheel (the body is lowered round it later): a half-cylinder
 * with straight legs down to the sill bottom, so no floor shows beside the tyre inside the lowered opening.
 */
function archLiner(opening: (typeof ARCHES)[number]) {
  const arch = { ...opening, y: opening.y + CLK_STANCE.drop };
  const r = arch.rx + 0.01;
  const ry = arch.ry + 0.01;
  // Each leg stops 10 mm above the body bottom beside it (body frame; the body drops CLK_STANCE.drop later): the sill
  // hem (0.178) between the arches, the bumpers' lower edges (0.235 front, 0.225 rear) outside them. Run down to the
  // sill height everywhere, the legs showed as grey tabs under the bumpers.
  const legAt = (x: number) => (x < ARCHES[0].x ? 0.245 : x > ARCHES[1].x ? 0.235 : 0.188);
  const legBottom = Math.min(legAt(arch.x - r), legAt(arch.x + r));
  // Section round the wheel: (x, y, inward normal x, inward normal y).
  const section: [number, number, number, number][] = [[arch.x + r, legAt(arch.x + r), -1, 0]];
  const steps = 32;
  for (let i = 0; i <= steps; i += 1) {
    const a = (i / steps) * Math.PI;
    section.push([arch.x + r * Math.cos(a), arch.y + ry * Math.sin(a), -Math.cos(a), -Math.sin(a)]);
  }
  section.push([arch.x - r, legAt(arch.x - r), 1, 0]);
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  const inner = 0.5;
  section.forEach(([x, y, nx, ny], i) => {
    // Outer edge 5 mm inside the body side at that point: inside it, so the legs never show as mud flaps past the
    // arch edge, and close to it, so no light shows between liner and skin (both are lowered together later).
    const outer = side(x, y) - 0.005;
    for (const z of [inner, outer]) {
      positions.push(x, y, z);
      normals.push(nx, ny, 0);
    }
    if (i) {
      const b = (i - 1) * 2;
      index.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  });
  // Inner wall closing the wheelhouse.
  const base = positions.length / 3;
  positions.push(arch.x, legBottom, inner);
  normals.push(0, 0, 1);
  section.forEach(([x, y], i) => {
    positions.push(x, y, inner);
    normals.push(0, 0, 1);
    if (i) index.push(base, base + i + 1, base + i);
  });
  return finish(positions, normals, index, false);
}

/** Flat dark underside along the plan outline, so nothing shows through from below. */
function floor() {
  const shape = new THREE.Shape();
  // Kept inside the bumpers and sills so it never shows as a ledge.
  const half = CLK_PLAN.filter(([x]) => x > 0.2 && x < 4.2).map(([x, w]) => [x, w * 0.84] as Point2);
  const ring = [...half, ...[...half].reverse().map(([x, w]) => [x, -w] as Point2)];
  ring.forEach(([x, z], i) => (i ? shape.lineTo(x, z) : shape.moveTo(x, z)));
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(Math.PI / 2); // shape (x, y) -> (x, 0, y): face down
  geometry.translate(0, 0.24, 0);
  geometry.deleteAttribute("uv");
  return geometry;
}

export const BODY_LENGTH = CLK_DIMENSIONS.length;
