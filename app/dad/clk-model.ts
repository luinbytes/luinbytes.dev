import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  CLK_DIMENSIONS, CLK_FRONT, CLK_GREENHOUSE, CLK_MATERIALS, CLK_PAINTS, CLK_PLAN, CLK_REAR, CLK_SECTION,
  CLK_SIDE, CLK_WHEELS, archCut, curve, silhouettePolygon, verticalExtent, type PaintId, type Point2,
} from "./clk-spec";

// Builds the CLK in spec coordinates (x aft from the bumper tip, y up, z to the car's left).
// The body is one loft: each station's cross-section comes from the silhouette extent, the plan width,
// the tumblehome table and the arch cut. Lamps, openings and trim are projected onto that skin.

type Kind = "paint" | "glass" | "dark";
const SILHOUETTE = silhouettePolygon();
// Interpolating width squared rounds the bow and tail in plan (w ~ sqrt(x) at the tips) instead of a V.
const planHalfSquared = curve(CLK_PLAN.map(([x, w]) => [x, w * w] as Point2));
const planHalf = (x: number) => Math.sqrt(Math.max(planHalfSquared(x), 0));
const beltline = curve(CLK_GREENHOUSE.beltline);
const shoulderLine = curve([...CLK_GREENHOUSE.shoulderFront, ...CLK_GREENHOUSE.beltline, ...CLK_GREENHOUSE.shoulderRear]);
const glassHalf = curve(CLK_GREENHOUSE.tumblehome.map(([x, glass]) => [x, glass] as Point2));
const railHalf = curve(CLK_GREENHOUSE.tumblehome.map(([x, , rail]) => [x, rail] as Point2));
const { cowlX, backlightFootX, windscreenTopX, backlightTopX, crown: CROWN } = CLK_GREENHOUSE;
const crownAt = curve([
  [cowlX, 0.025], [1.6, CROWN.windscreen], [2.15, CROWN.windscreen], [2.4, CROWN.roof], [3.0, CROWN.roof],
  [3.2, CROWN.backlight], [3.9, CROWN.backlight], [backlightFootX, CROWN.boot],
]);
const CROWN_STEPS = 4;
const FLANK_Y = Math.max(...CLK_WHEELS.axles.map((axle) => CLK_WHEELS.hubY + axle.arch.ry)) + 0.03;
const SHOULDER_INSET = 0.115;

type Section = { points: Point2[]; kinds: Kind[] };

/** Right-hand half (z >= 0) of the body cross-section at x, from the top centre to the bottom centre. */
function section(x: number): Section {
  const [bottom, top] = verticalExtent(SILHOUETTE, x);
  const width = Math.max(planHalf(x), 0);
  const cabin = x > cowlX && x < backlightFootX;
  const glass = cabin ? glassHalf(x) : Math.min(width * 0.86, Math.max(width - SHOULDER_INSET, 0));
  const rail = cabin ? railHalf(x) : glass;
  const belt = Math.min(shoulderLine(x), top - 0.004);
  const railY = cabin ? Math.min(Math.max(top - crownAt(x), belt), top) : belt;

  const points: Point2[] = [];
  const crease = CLK_SECTION.bonnetCrease;
  const creaseFade = x < crease.xStart || x > cowlX ? 0
    : Math.min(1, (x - crease.xStart) / 0.15, (cowlX - x) / 0.12);
  for (let k = 0; k <= CROWN_STEPS; k += 1) {
    let z = (rail * k) / CROWN_STEPS;
    let bump = 0;
    if (k === 3 && creaseFade > 0) {
      const creaseZ = crease.zFront + ((crease.zCowl - crease.zFront) * (x - crease.xStart)) / (cowlX - crease.xStart);
      z = Math.min(creaseZ, rail * 0.9);
      bump = crease.relief * creaseFade;
    }
    const t = rail > 0 ? z / rail : 0;
    points.push([z, top - (top - railY) * t * t + bump]);
  }
  const shoulderY = belt - 0.012;
  const wideY = Math.max(belt - CLK_SECTION.shoulderDrop, bottom + 0.2);
  const ledgeY = bottom + CLK_SECTION.sillLedge;
  points.push(
    [glass, belt],
    [glass + (width - glass) * 0.6, shoulderY],
    [width, Math.min(wideY, shoulderY)],
    // Fixed lower-flank vertex above every arch crown, so the arch cut never tilts the upper flank's normals.
    [width - 0.002, Math.min(FLANK_Y, wideY - 0.01)],
    [width - 0.004, Math.min(ledgeY + 0.05, wideY)],
    [width - CLK_SECTION.sillChannel, Math.min(ledgeY + 0.022, wideY)],
    [width - 0.002, Math.min(ledgeY, wideY)],
    [Math.max(width - CLK_SECTION.tuckUnder, 0), bottom + 0.012],
    [Math.max(width - CLK_SECTION.tuckUnder - 0.03, 0), bottom],
    [Math.max(width - CLK_SECTION.wellDepth, 0), bottom],
    [0, bottom],
  );

  const arch = archCut(x);
  if (arch !== null) {
    for (let i = CROWN_STEPS + 4; i < points.length - 1; i += 1) {
      const [z, y] = points[i];
      if (y >= arch) continue;
      // Narrow body-colour rolled edge, then straight into the dark wheelhouse.
      const rolled = i <= CROWN_STEPS + 9 ? width - 0.012 : z;
      points[i] = [rolled, arch];
    }
  }

  // The side glass band (rail to sill) is classified per face in buildBody against the DLO outline.
  const kinds: Kind[] = points.slice(0, -1).map((_, i) => {
    if (i >= points.length - 3) return "dark";
    if (i < CROWN_STEPS) {
      const screen = x > cowlX && x < windscreenTopX;
      const backlight = x > backlightTopX && x < backlightFootX;
      return (screen || backlight) && i < CROWN_STEPS - 1 ? "glass" : "paint";
    }
    return "paint";
  });
  return { points, kinds };
}

function insidePolygon(polygon: readonly Point2[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function stations() {
  const { length } = CLK_DIMENSIONS;
  const xs = new Set<number>();
  for (let x = 0; x <= length; x += 0.02) xs.add(+x.toFixed(4));
  for (let x = 0; x <= 0.12; x += 0.005) xs.add(+x.toFixed(4));
  for (let x = length - 0.12; x <= length; x += 0.005) xs.add(+x.toFixed(4));
  for (const axle of CLK_WHEELS.axles) {
    for (const edge of [axle.x - axle.arch.rx, axle.x + axle.arch.rx]) {
      xs.add(+(edge - 0.0005).toFixed(5));
      xs.add(+(edge + 0.0005).toFixed(5));
      for (let d = 0.002; d < 0.06; d += 0.008) {
        xs.add(+(edge - Math.sign(edge - axle.x) * d).toFixed(5));
      }
    }
  }
  for (const x of [cowlX, backlightFootX, windscreenTopX, backlightTopX, length]) xs.add(x);
  return [...xs].filter((x) => x >= 0 && x <= length).sort((a, b) => a - b);
}

function buildBody() {
  const xs = stations();
  const glassPolygon = CLK_GREENHOUSE.sideGlass;
  const [jointLow, jointHigh] = CLK_GREENHOUSE.glassJoint;
  const positions: number[] = [];
  const indices: Record<Kind, number[]> = { paint: [], glass: [], dark: [] };
  let ringSize = 0;
  const ringKinds: Kind[][] = [];

  for (const x of xs) {
    const { points, kinds } = section(x);
    const ring: Point2[] = [...points, ...points.slice(1, -1).reverse().map(([z, y]) => [-z, y] as Point2)];
    ringSize = ring.length;
    for (const [z, y] of ring) positions.push(x, y, z);
    ringKinds.push([...kinds, ...[...kinds].reverse()]);
  }

  for (let s = 0; s < xs.length - 1; s += 1) {
    for (let j = 0; j < ringSize; j += 1) {
      const a = s * ringSize + j;
      const b = s * ringSize + ((j + 1) % ringSize);
      const c = (s + 1) * ringSize + j;
      const d = (s + 1) * ringSize + ((j + 1) % ringSize);
      let kind = ringKinds[s][j] ?? "paint";
      if (j === CROWN_STEPS || j === ringSize - CROWN_STEPS - 1) {
        // Side glass band: glass inside the DLO, painted pillars outside it, dark seal at the glass joint.
        const cx = (xs[s] + xs[s + 1]) / 2;
        const cy = (positions[a * 3 + 1] + positions[b * 3 + 1] + positions[c * 3 + 1] + positions[d * 3 + 1]) / 4;
        if (insidePolygon(glassPolygon, cx, cy)) {
          const t = (cy - 1.0) / 0.34;
          const joint = jointLow + (jointHigh - jointLow) * Math.min(Math.max(t, 0), 1);
          kind = Math.abs(cx - joint) < 0.006 ? "dark" : "glass";
        }
      }
      indices[kind].push(a, b, c, b, d, c); // outward-facing winding
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const all = [...indices.paint, ...indices.glass, ...indices.dark];
  geometry.setIndex(all);
  geometry.addGroup(0, indices.paint.length, 0);
  geometry.addGroup(indices.paint.length, indices.glass.length, 1);
  geometry.addGroup(indices.paint.length + indices.glass.length, indices.dark.length, 2);
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(gridNormals(positions, xs.length, ringSize, smoothNormals(positions, all)), 3));
  return geometry;
}

/** Area-weighted vertex normals that ignore the 1 mm arch-leg faces, so they don't streak up the flank. */
function smoothNormals(positions: number[], index: number[]) {
  const normals = new Float32Array(positions.length);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < index.length; i += 3) {
    const [ia, ib, ic] = [index[i], index[i + 1], index[i + 2]];
    a.fromArray(positions, ia * 3);
    b.fromArray(positions, ib * 3);
    c.fromArray(positions, ic * 3);
    const span = Math.max(a.x, b.x, c.x) - Math.min(a.x, b.x, c.x);
    if (span < 0.0012) continue;
    const normal = c.clone().sub(b).cross(a.clone().sub(b));
    for (const vertex of [ia, ib, ic]) {
      normals[vertex * 3] += normal.x;
      normals[vertex * 3 + 1] += normal.y;
      normals[vertex * 3 + 2] += normal.z;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }
  return normals;
}

/**
 * Normals from the loft grid itself: unit tangents along the ring and along the car, each averaged over both
 * neighbours so uneven station spacing doesn't wobble the reflections. Collapsed vertices keep the face normal.
 */
function gridNormals(positions: number[], stationCount: number, ringSize: number, fallback: Float32Array) {
  const normals = new Float32Array(fallback);
  const at = (s: number, j: number) => new THREE.Vector3().fromArray(positions, (s * ringSize + ((j + ringSize) % ringSize)) * 3);
  const unitDelta = (from: THREE.Vector3, to: THREE.Vector3) => {
    const delta = to.clone().sub(from);
    const length = delta.length();
    return length > 1e-5 ? delta.divideScalar(length) : delta.set(0, 0, 0);
  };
  for (let s = 0; s < stationCount; s += 1) {
    for (let j = 0; j < ringSize; j += 1) {
      const here = at(s, j);
      const around = unitDelta(at(s, j - 1), here).add(unitDelta(here, at(s, j + 1)));
      const along = new THREE.Vector3();
      if (s > 0) along.add(unitDelta(at(s - 1, j), here));
      if (s < stationCount - 1) along.add(unitDelta(here, at(s + 1, j)));
      const normal = along.cross(around);
      const i = (s * ringSize + j) * 3;
      const face = new THREE.Vector3(fallback[i], fallback[i + 1], fallback[i + 2]);
      if (normal.lengthSq() < 1e-8 || face.lengthSq() < 0.5) continue;
      normal.normalize();
      if (normal.dot(face) < 0) normal.negate();
      // Keep the face normal where the grid normal disagrees sharply (creases, arch lips).
      if (normal.dot(face) < 0.6) continue;
      normals[i] = normal.x;
      normals[i + 1] = normal.y;
      normals[i + 2] = normal.z;
    }
  }
  return normals;
}

// ---------- surface projection ----------

function sectionContains(x: number, z: number, y: number) {
  const { points } = section(x);
  const polygon: Point2[] = [...points, [0, points[0][1]]];
  return insidePolygon(polygon, Math.abs(z), y);
}

function projectAlongX(z: number, y: number, from: "front" | "rear"): number | null {
  const { length } = CLK_DIMENSIONS;
  // Search only between the bumper tip and the nearest wheel arch, where the skin is a single surface.
  const [frontAxle, rearAxle] = CLK_WHEELS.axles;
  let outside = from === "front" ? 0 : length;
  let inside = from === "front" ? frontAxle.x - frontAxle.arch.rx - 0.01 : rearAxle.x + rearAxle.arch.rx + 0.01;
  if (!sectionContains(inside, z, y)) return null;
  for (let i = 0; i < 26; i += 1) {
    const mid = (outside + inside) / 2;
    if (sectionContains(mid, z, y)) inside = mid;
    else outside = mid;
  }
  return inside;
}

function sideZ(x: number, y: number): number {
  const { points } = section(x);
  let best = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const [z0, y0] = points[i];
    const [z1, y1] = points[i + 1];
    if ((y0 - y) * (y1 - y) > 0 || y0 === y1) continue;
    best = Math.max(best, z0 + ((y - y0) / (y1 - y0)) * (z1 - z0));
  }
  return best;
}

type Projector = (u: number, v: number) => THREE.Vector3 | null;

/** Projects (z, y) points onto the nose or tail, pushed off the skin by `offset`. */
const endProjector = (from: "front" | "rear", offset: number): Projector => (z, y) => {
  const x = projectAlongX(z, y, from);
  if (x === null) return null;
  return new THREE.Vector3(from === "front" ? x - offset : x + offset, y, z);
};

/** Projects (x, y) points onto the car's left flank (mirror for the right). */
const sideProjector = (offset: number, side: 1 | -1): Projector => (x, y) =>
  new THREE.Vector3(x, y, side * (sideZ(x, y) + offset));

function ellipse(cu: number, cv: number, ru: number, rv: number, steps = 28, exponent = 2): Point2[] {
  return Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const p = 2 / exponent;
    return [cu + ru * Math.sign(c) * Math.abs(c) ** p, cv + rv * Math.sign(s) * Math.abs(s) ** p] as Point2;
  });
}

function scaleOutline(outline: readonly Point2[], factor: number): Point2[] {
  const cu = outline.reduce((sum, [u]) => sum + u, 0) / outline.length;
  const cv = outline.reduce((sum, [, v]) => sum + v, 0) / outline.length;
  return outline.map(([u, v]) => [cu + (u - cu) * factor, cv + (v - cv) * factor] as Point2);
}

/** Fan patch over a star-shaped outline, with concentric rings so it follows the curved skin. */
function patch(outline: readonly Point2[], project: Projector, rings = 4): THREE.BufferGeometry | null {
  const cu = outline.reduce((sum, [u]) => sum + u, 0) / outline.length;
  const cv = outline.reduce((sum, [, v]) => sum + v, 0) / outline.length;
  const positions: number[] = [];
  const centre = project(cu, cv);
  if (!centre) return null;
  positions.push(centre.x, centre.y, centre.z);
  const previous = outline.map(() => centre);
  for (let r = 1; r <= rings; r += 1) {
    outline.forEach(([u, v], i) => {
      const t = r / rings;
      // Off the skin: reuse the inner ring's point rather than spiking back to the centre.
      const point = project(cu + (u - cu) * t, cv + (v - cv) * t) ?? previous[i];
      previous[i] = point;
      positions.push(point.x, point.y, point.z);
    });
  }
  const n = outline.length;
  const index: number[] = [];
  for (let i = 0; i < n; i += 1) index.push(0, 1 + i, 1 + ((i + 1) % n));
  for (let r = 1; r < rings; r += 1) {
    const inner = 1 + (r - 1) * n;
    const outer = 1 + r * n;
    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      index.push(inner + i, outer + i, outer + j, inner + i, outer + j, inner + j);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Grid patch for long thin strips (rubbing strips, shut lines), so it bends round corners. */
function strip(u0: number, u1: number, v0: number, v1: number, project: Projector, steps = 40): THREE.BufferGeometry | null {
  const positions: number[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const u = u0 + ((u1 - u0) * i) / steps;
    for (const v of [v0, v1]) {
      const point = project(u, v);
      if (!point) return null;
      positions.push(point.x, point.y, point.z);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < steps; i += 1) {
    const a = i * 2;
    index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Position and outward normal on the nose or tail at (z, y). */
function endFrame(z: number, y: number, from: "front" | "rear") {
  const project = endProjector(from, 0);
  const at = project(z, y)!;
  const du = project(z + 0.02, y) ?? at;
  const dv = project(z, y + 0.02) ?? at;
  const normal = new THREE.Vector3().crossVectors(du.clone().sub(at), dv.clone().sub(at)).normalize();
  if ((from === "front" && normal.x > 0) || (from === "rear" && normal.x < 0)) normal.negate();
  return { at, normal };
}

function orientTo(object: THREE.Object3D, normal: THREE.Vector3) {
  object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
}

// ---------- parts ----------

function starGeometry(radius: number, depth: number) {
  const parts: THREE.BufferGeometry[] = [];
  const ring = new THREE.TorusGeometry(radius, radius * 0.085, 8, 48);
  parts.push(ring);
  for (let i = 0; i < 3; i += 1) {
    const shape = new THREE.Shape();
    const w = radius * 0.13;
    shape.moveTo(-w, 0);
    shape.lineTo(0, radius * 0.97);
    shape.lineTo(w, 0);
    shape.lineTo(0, -w * 0.6);
    shape.closePath();
    const blade = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: depth * 0.4, bevelSize: w * 0.25, bevelSegments: 1 });
    blade.rotateZ((i * Math.PI * 2) / 3);
    parts.push(blade);
  }
  return mergeParts(parts);
}

function mergeParts(parts: THREE.BufferGeometry[]) {
  const prepared = parts.map((part) => {
    const flat = part.index ? part.toNonIndexed() : part;
    for (const name of Object.keys(flat.attributes)) if (name !== "position" && name !== "normal") flat.deleteAttribute(name);
    if (!flat.attributes.normal) flat.computeVertexNormals();
    if (flat !== part) part.dispose();
    return flat;
  });
  const merged = mergeGeometries(prepared, false);
  prepared.forEach((part) => part.dispose());
  return merged;
}

function wheelParts(axle: (typeof CLK_WHEELS.axles)[number]) {
  const outer = axle.outerDiameter / 2;
  const bead = CLK_WHEELS.beadSeatDiameter / 2;
  const half = axle.tyreWidth / 2;
  const tyreProfile = [
    [bead, -half * 0.86], [bead + 0.018, -half], [outer - 0.03, -half * 1.02], [outer - 0.008, -half * 0.86],
    [outer, -half * 0.6], [outer, half * 0.6], [outer - 0.008, half * 0.86], [outer - 0.03, half * 1.02],
    [bead + 0.018, half], [bead, half * 0.86],
  ].map(([r, h]) => new THREE.Vector2(r, h));
  const tyre = new THREE.LatheGeometry(tyreProfile, 56);

  const face = half * 0.86;
  const rimProfile = [
    [bead - 0.02, -half * 0.8], [bead - 0.012, face - 0.02], [bead + 0.006, face - 0.004], [bead + 0.01, face],
    [bead - 0.006, face + 0.004], [bead - 0.016, face - 0.006],
  ].map(([r, h]) => new THREE.Vector2(r, h));
  const rimLip = new THREE.LatheGeometry(rimProfile, 56);

  // Five double spokes: two arms per pair with a narrow dark slot between them.
  const arms: THREE.BufferGeometry[] = [];
  const root = 0.06;
  const tip = bead - 0.014;
  const slot = CLK_WHEELS.slotWidth;
  for (let pair = 0; pair < CLK_WHEELS.spokePairs; pair += 1) {
    for (const side of [-1, 1]) {
      const shape = new THREE.Shape();
      const rootW = 0.017;
      const tipW = 0.027;
      const offsetRoot = side * (slot / 2 + rootW / 2);
      const offsetTip = side * (slot / 2 + tipW / 2) * 1.25;
      shape.moveTo(offsetRoot - rootW / 2, root);
      shape.lineTo(offsetTip - tipW / 2, tip);
      shape.lineTo(offsetTip + tipW / 2, tip);
      shape.lineTo(offsetRoot + rootW / 2, root);
      shape.closePath();
      const arm = new THREE.ExtrudeGeometry(shape, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.004, bevelSegments: 2 });
      arm.rotateZ((pair * Math.PI * 2) / CLK_WHEELS.spokePairs);
      arm.translate(0, 0, face - 0.045);
      arms.push(arm);
    }
  }
  const hub = new THREE.CylinderGeometry(0.072, 0.078, 0.03, 40);
  hub.rotateX(Math.PI / 2);
  hub.translate(0, 0, face - 0.026);
  arms.push(hub);
  const spokes = mergeParts(arms);

  const barrel = new THREE.CylinderGeometry(bead - 0.02, bead - 0.02, axle.tyreWidth * 0.9, 40, 1, true);
  barrel.rotateX(Math.PI / 2);
  const cap = new THREE.CircleGeometry(0.042, 32);
  cap.translate(0, 0, face - 0.003);
  const capStar = starGeometry(0.03, 0.002);
  capStar.translate(0, 0, face);

  const disc = new THREE.CylinderGeometry(axle.disc / 2, axle.disc / 2, 0.028, 48);
  disc.rotateX(Math.PI / 2);
  disc.translate(0, 0, face - 0.1);

  const caliperShape = new THREE.Shape();
  const r0 = axle.disc / 2 - 0.055;
  const r1 = axle.disc / 2 + 0.016;
  const span = axle.caliperPistons === 6 ? 0.75 : 0.6;
  caliperShape.absarc(0, 0, r1, Math.PI / 2 - span / 2, Math.PI / 2 + span / 2, false);
  caliperShape.absarc(0, 0, r0, Math.PI / 2 + span / 2, Math.PI / 2 - span / 2, true);
  const caliper = new THREE.ExtrudeGeometry(caliperShape, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 12 });
  caliper.translate(0, 0, face - 0.14);
  // Caliper sits behind the axle, towards the top (spec +x is aft).
  caliper.rotateZ(-0.55);

  tyre.rotateX(Math.PI / 2);
  rimLip.rotateX(Math.PI / 2);
  return {
    tyre,
    face: mergeParts([rimLip, spokes]),
    capStar,
    dark: mergeParts([barrel, cap]),
    disc,
    caliper,
  };
}

// ---------- materials and assembly ----------

export type ClkModel = {
  root: THREE.Group;
  body: THREE.Group;
  headlampAnchors: THREE.Vector3[];
  setPaint(id: PaintId): void;
  setLights(on: boolean): void;
};

export function buildClk(): ClkModel {
  const paint = new THREE.MeshPhysicalMaterial({ clearcoat: 1 });
  const glass = new THREE.MeshPhysicalMaterial({ color: "#0d1316", roughness: 0.035, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02 });
  const dark = new THREE.MeshStandardMaterial({ color: "#0a0a0b", roughness: 0.75, side: THREE.DoubleSide });
  const trim = new THREE.MeshStandardMaterial({ color: "#141517", roughness: 0.45, side: THREE.DoubleSide });
  // Chrome survives only on the stars, boot lettering, headlamp reflectors and exhaust lips; the rest is blacked out.
  const chrome = new THREE.MeshStandardMaterial({ ...CLK_MATERIALS.chrome, side: THREE.DoubleSide });
  const glossTrim = new THREE.MeshPhysicalMaterial({ ...CLK_MATERIALS.glossBlackTrim, clearcoat: 1, clearcoatRoughness: 0.03, side: THREE.DoubleSide });
  const wheelFinish = new THREE.MeshPhysicalMaterial({ ...CLK_MATERIALS.glossBlackTrim, clearcoat: 1, clearcoatRoughness: 0.04 });
  const indicatorLens = new THREE.MeshPhysicalMaterial({ color: "#cfd6da", roughness: 0.05, metalness: 0.2, clearcoat: 1 });
  const reflector = new THREE.MeshStandardMaterial({ color: "#c9cdd1", metalness: 1, roughness: 0.18, side: THREE.DoubleSide, emissive: "#fff3dc", emissiveIntensity: 0 });
  // Transmission is too expensive for phones; a thin transparent clearcoat layer gives the lens glint instead.
  const lens = new THREE.MeshPhysicalMaterial({ color: CLK_MATERIALS.headlightLens.color, roughness: CLK_MATERIALS.headlightLens.roughness, transparent: true, opacity: 0.14, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false });
  const bulb = new THREE.MeshStandardMaterial({ color: "#f4f1ea", emissive: "#fff6e2", emissiveIntensity: 0, roughness: 0.2, side: THREE.DoubleSide });
  const fog = new THREE.MeshStandardMaterial({ color: "#d9dde0", emissive: "#fff2cf", emissiveIntensity: 0, roughness: 0.1, metalness: 0.4, side: THREE.DoubleSide });
  const tail = new THREE.MeshPhysicalMaterial({ color: CLK_MATERIALS.tailRed.color, roughness: CLK_MATERIALS.tailRed.roughness, clearcoat: 1, emissive: "#ff1a1a", emissiveIntensity: 0, side: THREE.DoubleSide });
  const tailBand = new THREE.MeshStandardMaterial({ color: "#d9b9b4", roughness: 0.2, emissive: "#ff6b5c", emissiveIntensity: 0, side: THREE.DoubleSide });
  const tyre = new THREE.MeshStandardMaterial({ ...CLK_MATERIALS.tyre });
  const disc = new THREE.MeshStandardMaterial({ color: "#5a5d61", metalness: 0.85, roughness: 0.42 });
  const caliper = new THREE.MeshStandardMaterial({ color: "#9a9fa5", metalness: 0.6, roughness: 0.35 });

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const bodyMesh = new THREE.Mesh(buildBody(), [paint, glass, dark]);
  body.add(bodyMesh);

  // Collect projected details per material, then merge to keep draw calls low.
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const add = (material: THREE.Material, geometry: THREE.BufferGeometry | null) => {
    if (!geometry) return;
    if (!buckets.has(material)) buckets.set(material, []);
    buckets.get(material)!.push(geometry);
  };
  const front = (offset: number) => endProjector("front", offset);
  const rear = (offset: number) => endProjector("rear", offset);
  const mirrorZ = (outline: readonly Point2[]) => outline.map(([z, y]) => [-z, y] as Point2);

  // Front: headlamps, grille, apron, fogs, rubbing strip.
  const headlampAnchors: THREE.Vector3[] = [];
  for (const side of [1, -1]) {
    const sz = (outline: readonly Point2[]) => (side === 1 ? [...outline] : mirrorZ(outline));
    add(trim, patch(sz(CLK_FRONT.headlampOutline), front(0.003)));
    for (const lobe of [CLK_FRONT.headlampOuterLobe, CLK_FRONT.headlampInnerLobe]) {
      add(reflector, patch(sz(ellipse(lobe.z, lobe.y, lobe.rz * 0.86, lobe.ry * 0.86)), front(0.006)));
      add(trim, patch(sz(ellipse(lobe.z, lobe.y, lobe.rz * 0.42, lobe.ry * 0.42)), front(0.008)));
      add(bulb, patch(sz(ellipse(lobe.z, lobe.y, lobe.rz * 0.3, lobe.ry * 0.3)), front(0.01)));
    }
    add(lens, patch(sz(CLK_FRONT.headlampOutline), front(0.014)));
    const outer = CLK_FRONT.headlampOuterLobe;
    headlampAnchors.push(endFrame(side * outer.z, outer.y, "front").at);

    const pocket = CLK_FRONT.apronSide;
    add(dark, patch(sz(ellipse(pocket.z, pocket.y, pocket.halfWidth, pocket.halfHeight, 32, 5)), front(0.004)));
    const fogSpec = CLK_FRONT.fog;
    add(glossTrim, patch(sz(ellipse(fogSpec.z, fogSpec.y, fogSpec.rz, fogSpec.ry)), front(0.007)));
    add(fog, patch(sz(ellipse(fogSpec.z, fogSpec.y, fogSpec.rz * 0.82, fogSpec.ry * 0.78)), front(0.009)));
  }
  const grille = CLK_FRONT.grille;
  // Soft upper corners: superellipse; gloss black surround behind a slightly smaller matt recess.
  add(glossTrim, patch(ellipse(0, grille.y, grille.halfWidth + 0.012, grille.halfHeight + 0.012, 48, 6), front(0.003)));
  add(dark, patch(ellipse(0, grille.y, grille.halfWidth, grille.halfHeight, 48, 6), front(0.005)));
  const ringRadius = CLK_FRONT.starRing.diameter / 2;
  for (let rib = 0; rib < grille.ribs; rib += 1) {
    const y = grille.y - grille.halfHeight * 0.72 + (rib * grille.halfHeight * 1.44) / (grille.ribs - 1);
    for (const side of [1, -1]) {
      const z0 = side * (ringRadius + 0.012);
      const z1 = side * (grille.halfWidth - 0.03);
      add(glossTrim, strip(Math.min(z0, z1), Math.max(z0, z1), y - 0.0075, y + 0.0075, front(0.009), 24));
    }
  }
  const apron = CLK_FRONT.apronCentre;
  add(dark, patch(ellipse(0, apron.y, apron.halfWidth, apron.halfHeight, 48, 5), front(0.004)));
  const rub = CLK_FRONT.rubbingStrip;
  add(glossTrim, strip(-rub.halfWidth, rub.halfWidth, rub.y - rub.halfHeight, rub.y + rub.halfHeight, front(0.004), 60));

  const frontStar = endFrame(0, CLK_FRONT.starRing.y, "front");
  const star = new THREE.Mesh(starGeometry(ringRadius, 0.006), chrome);
  star.position.copy(frontStar.at).addScaledVector(frontStar.normal, 0.012);
  orientTo(star, frontStar.normal);
  body.add(star);

  const roundelX = CLK_FRONT.bonnetRoundel.x;
  const [, roundelY] = verticalExtent(SILHOUETTE, roundelX);
  const roundel = new THREE.Mesh(starGeometry(CLK_FRONT.bonnetRoundel.diameter / 2, 0.002), chrome);
  const [, aheadY] = verticalExtent(SILHOUETTE, roundelX - 0.02);
  const roundelNormal = new THREE.Vector3(-(roundelY - aheadY), 0.02, 0).normalize();
  roundel.position.set(roundelX, roundelY + 0.003, 0);
  orientTo(roundel, roundelNormal);
  body.add(roundel);

  // Rear: tail lamps, bands, plate recess, star, badges, stop lamp, strip, valance, exhausts.
  for (const side of [1, -1]) {
    const sz = (outline: readonly Point2[]) => (side === 1 ? [...outline] : mirrorZ(outline));
    add(trim, patch(sz(scaleOutline(CLK_REAR.tailLampOutline, 1.04)), rear(0.003)));
    add(tail, patch(sz(CLK_REAR.tailLampOutline), rear(0.006)));
    for (const bandY of CLK_REAR.tailLampBands) {
      const z0 = side * 0.56;
      const z1 = side * 0.8;
      add(tailBand, strip(Math.min(z0, z1), Math.max(z0, z1), bandY - 0.007, bandY + 0.007, rear(0.008), 20));
    }
    const exhaust = CLK_REAR.exhaust;
    // Quad tips: one pair each side, fed from a dark silencer box tucked under the bumper.
    const silencer = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, exhaust.spacing + 0.12), dark);
    silencer.position.set(CLK_DIMENSIONS.length - 0.2 - exhaust.length - 0.21, exhaust.y + 0.03, side * exhaust.pairZ);
    body.add(silencer);
    for (const offset of [-exhaust.spacing / 2, exhaust.spacing / 2]) {
      const z = side * (exhaust.pairZ + offset);
      const tube = new THREE.Group();
      const outerTube = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, exhaust.length, 28, 1, true), chrome);
      const bore = new THREE.Mesh(new THREE.CircleGeometry(0.88, 24), dark);
      const lip = new THREE.Mesh(new THREE.TorusGeometry(1, 0.08, 6, 28), chrome);
      outerTube.rotation.z = Math.PI / 2;
      bore.rotation.y = Math.PI / 2;
      bore.position.x = exhaust.length / 2 - 0.03;
      lip.rotation.y = Math.PI / 2;
      lip.position.x = exhaust.length / 2;
      tube.add(outerTube, bore, lip);
      tube.scale.set(1, exhaust.ry, exhaust.rz);
      // Tips end just past the bumper; the tube runs forward under the valance so they read as attached.
      tube.position.set(CLK_DIMENSIONS.length - 0.06 - exhaust.length / 2, exhaust.y, z);
      body.add(tube);
    }
  }
  const plateSpec = CLK_REAR.plateRecess;
  const recess: Point2[] = [
    [-plateSpec.halfWidthTop, plateSpec.y + plateSpec.halfHeight], [plateSpec.halfWidthTop, plateSpec.y + plateSpec.halfHeight],
    [plateSpec.halfWidthBottom, plateSpec.y - plateSpec.halfHeight], [-plateSpec.halfWidthBottom, plateSpec.y - plateSpec.halfHeight],
  ];
  add(trim, patch(recess, rear(0.003)));
  const stop = CLK_REAR.stopLamp;
  add(tail, strip(-stop.halfWidth, stop.halfWidth, stop.y - stop.halfHeight, stop.y + stop.halfHeight, rear(0.004), 12));
  const rearRub = CLK_REAR.rubbingStrip;
  add(glossTrim, strip(-rearRub.halfWidth, rearRub.halfWidth, rearRub.y - rearRub.halfHeight, rearRub.y + rearRub.halfHeight, rear(0.004), 60));
  const valance = CLK_REAR.valance;
  add(dark, patch(ellipse(0, valance.y, valance.halfWidth, valance.halfHeight, 48, 6), rear(0.003)));

  const rearStarFrame = endFrame(0, CLK_REAR.star.y, "rear");
  const rearStar = new THREE.Mesh(starGeometry(CLK_REAR.star.diameter / 2, 0.004), chrome);
  rearStar.position.copy(rearStarFrame.at).addScaledVector(rearStarFrame.normal, 0.008);
  orientTo(rearStar, rearStarFrame.normal);
  body.add(rearStar);

  const badgeTextures: THREE.Texture[] = [];
  for (const badge of [CLK_REAR.badgeLeft, CLK_REAR.badgeRight]) {
    const texture = badgeTexture(badge.text);
    badgeTextures.push(texture);
    const width = 0.022 * badge.text.length;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(width, 0.028),
      new THREE.MeshStandardMaterial({ map: texture, transparent: true, metalness: 0.9, roughness: 0.2, color: "#e6e9ec" }),
    );
    const frame = endFrame(badge.z, badge.y, "rear");
    plane.position.copy(frame.at).addScaledVector(frame.normal, 0.005);
    orientTo(plane, frame.normal);
    body.add(plane);
  }

  // Sides: shut lines, rubbing strips, door handles, mirrors.
  for (const side of [1, -1] as const) {
    const sideProject = sideProjector(0.002, side);
    for (const x of [CLK_SIDE.doorShut.front, CLK_SIDE.doorShut.rear]) {
      add(dark, verticalStrip(x, 0.3, beltline(x) - 0.004, sideProject));
    }
    const rubbing = CLK_SIDE.rubbingStrip;
    add(glossTrim, strip(rubbing.from, rubbing.to, rubbing.y - 0.008, rubbing.y + 0.008, sideProjector(0.004, side), 40));

    const handle = CLK_SIDE.doorHandle;
    const handleMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, handle.length - 0.028, 4, 12), paint);
    handleMesh.rotation.z = Math.PI / 2;
    handleMesh.scale.set(1, 1, 0.6);
    handleMesh.position.set(handle.x, handle.y, side * (sideZ(handle.x, handle.y) + 0.006));
    body.add(handleMesh);
    add(glossTrim, strip(handle.x - handle.length / 2 + 0.01, handle.x + handle.length / 2 - 0.01, handle.y + 0.011, handle.y + 0.014, sideProjector(0.013, side), 6));

    const mirrorSpec = CLK_SIDE.mirror;
    const outerZ = CLK_DIMENSIONS.widthWithMirrors / 2;
    const pod = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 16), paint);
    pod.scale.set(mirrorSpec.length / 2, mirrorSpec.height / 2, mirrorSpec.lateral / 2);
    pod.position.set(mirrorSpec.x + 0.02, mirrorSpec.y, side * (outerZ - mirrorSpec.lateral / 2));
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.05, 1), trim);
    const baseInner = sideZ(mirrorSpec.x, mirrorSpec.y - 0.04);
    const baseOuter = outerZ - mirrorSpec.lateral * 0.7;
    base.scale.z = Math.max(baseOuter - baseInner, 0.02);
    base.position.set(mirrorSpec.x, mirrorSpec.y - 0.035, side * (baseInner + base.scale.z / 2));
    const indicator = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 4, -Math.PI * 0.42, Math.PI * 0.84, Math.PI * 0.47, Math.PI * 0.05), indicatorLens);
    indicator.scale.copy(pod.scale).multiplyScalar(1.01);
    indicator.position.copy(pod.position);
    body.add(pod, base, indicator);
  }

  for (const [material, geometries] of buckets) {
    body.add(new THREE.Mesh(mergeParts(geometries), material));
  }

  // Wheels: fixed calipers, wheel and disc share a group so they could rotate together.
  for (const axle of CLK_WHEELS.axles) {
    const parts = wheelParts(axle);
    for (const side of [1, -1]) {
      const wheel = new THREE.Group();
      wheel.add(
        new THREE.Mesh(parts.tyre, tyre),
        new THREE.Mesh(parts.face, wheelFinish),
        new THREE.Mesh(parts.capStar, chrome),
        new THREE.Mesh(parts.dark, dark),
        new THREE.Mesh(parts.disc, disc),
        new THREE.Mesh(parts.caliper, caliper),
      );
      wheel.position.set(axle.x, CLK_WHEELS.hubY, side * axle.halfTrack);
      // Mirror (not rotate) the right-hand wheels so calipers stay behind the axle on both sides.
      wheel.scale.z = side;
      root.add(wheel);
    }
  }

  // Spec x runs aft and z to the left; turn the car so its nose points down +X with the wheelbase centred.
  const centreX = CLK_DIMENSIONS.overhangFront + CLK_DIMENSIONS.wheelbase / 2;
  root.rotation.y = Math.PI;
  root.position.x = centreX;

  function setPaint(id: PaintId) {
    const spec = CLK_PAINTS.find((option) => option.id === id) ?? CLK_PAINTS[0];
    paint.color.set(spec.color);
    paint.metalness = spec.metalness;
    paint.roughness = spec.roughness;
    paint.clearcoatRoughness = spec.clearcoatRoughness;
  }

  function setLights(on: boolean) {
    bulb.emissiveIntensity = on ? 6 : 0;
    reflector.emissiveIntensity = on ? 0.6 : 0;
    fog.emissiveIntensity = on ? 2.5 : 0;
    tail.emissiveIntensity = on ? 1.4 : 0;
    tailBand.emissiveIntensity = on ? 0.6 : 0;
  }

  root.userData.textures = badgeTextures;
  return { root, body, headlampAnchors, setPaint, setLights };
}

function verticalStrip(x: number, y0: number, y1: number, project: Projector, steps = 20) {
  const positions: number[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const y = y0 + ((y1 - y0) * i) / steps;
    for (const dx of [-0.002, 0.002]) {
      const point = project(x + dx, y)!;
      positions.push(point.x, point.y, point.z);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < steps; i += 1) {
    const a = i * 2;
    index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function badgeTexture(text: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 64 * text.length;
  canvas.height = 80;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.font = "600 64px system-ui, sans-serif";
  context.textBaseline = "middle";
  // Individually spaced letters, as on the boot badges.
  const step = canvas.width / text.length;
  [...text].forEach((letter, i) => context.fillText(letter, i * step + step * 0.12, canvas.height / 2));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
