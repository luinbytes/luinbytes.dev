import * as THREE from "three";
import { addMirrored, type Groups } from "./clk-body";
import { CLK_WHEELS } from "./clk-spec";

// 18 inch AMG five double-spoke wheels in gloss black, same face on both axles; tyres, discs and calipers.
// Built in a local frame with the axle along z and the outer face toward +z, then placed on the car's left side
// and mirrored to the right (so calipers stay behind the axle on both sides).

const BEAD = CLK_WHEELS.beadSeatDiameter / 2; // 0.2286
const FLANGE = 0.2461;
const FACE_R = 0.2106;
const deg = THREE.MathUtils.degToRad;

/** Lathe around local z from (radius, offset along the axle) pairs. */
function lathe(profile: readonly [number, number][], segments = 48) {
  const geometry = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), segments);
  geometry.rotateX(Math.PI / 2); // lathe axis y -> z
  geometry.deleteAttribute("uv");
  return geometry;
}

function tyre(width: number, outer: number) {
  const hw = width / 2;
  const ro = outer / 2;
  const mid = (0.258 + ro - 0.022) / 2;
  // Half profile from the inner bead over the tread to the outer bead; listed outer side last.
  const half: [number, number][] = [
    [0.24, 0.86 * hw], [0.258, hw + 0.004], [mid, hw + 0.007], [ro - 0.022, hw + 0.002], [ro - 0.006, hw - 0.014], [ro, hw - 0.035],
  ];
  const profile = [...half.map(([r, h]) => [r, -h] as [number, number]), [ro, 0] as [number, number], ...[...half].reverse()];
  return lathe(profile);
}

function rim(rimWidth: number, faceZ: number) {
  const outer = faceZ;
  const profile: [number, number][] = [
    [0.2, -rimWidth / 2], [0.2, outer - 0.035], [0.2066, outer - 0.035], [BEAD, outer - 0.004], [FLANGE - 0.004, outer + 0.001],
    [FLANGE, outer + 0.005], [FLANGE - 0.006, outer + 0.009], [BEAD + 0.004, outer + 0.007],
  ];
  return lathe(profile, 56);
}

/** Polar point helper. */
const polar = (r: number, a: number) => new THREE.Vector2(r * Math.cos(a), r * Math.sin(a));

function face(faceZ: number) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, FACE_R, 0, Math.PI * 2, false);
  // Bars about as wide as the slot between them (front 3/4 photo), the slot open from just outside the bolt circle
  // to the rim, with big clean windows between pairs: each pair reads as one double spoke, not a fat paddle.
  const halfWidthAt = (r: number) => THREE.MathUtils.lerp(0.010, 0.012, (r - 0.078) / 0.12);
  const gapAt = (r: number) => THREE.MathUtils.lerp(-0.004, CLK_WHEELS.slotWidth, THREE.MathUtils.clamp((r - 0.07) / 0.02, 0, 1));
  const offsetAt = (r: number) => (halfWidthAt(r) + gapAt(r) / 2) / r; // bar centre from the pair bisector, radians
  // Spoke edges are near straight lines: a few points each keep the bevelled walls cheap.
  const steps = 5;
  for (let p = 0; p < 5; p += 1) {
    const bisector = (p / 5) * Math.PI * 2 + Math.PI / 2;
    // Slot between the two bars of a pair: starts where their inner edges are 4 mm apart.
    let rStart = 0.075;
    for (; rStart < 0.15; rStart += 0.001) {
      if (2 * (offsetAt(rStart) * rStart - halfWidthAt(rStart)) >= 0.004) break;
    }
    const slot = new THREE.Path();
    const slotEdge = (r: number, s: number) => polar(r, bisector + s * (offsetAt(r) - halfWidthAt(r) / r));
    const slotPoints: THREE.Vector2[] = [];
    for (let i = 0; i <= steps; i += 1) slotPoints.push(slotEdge(rStart + ((0.196 - rStart) * i) / steps, 1));
    for (let i = steps; i >= 0; i -= 1) slotPoints.push(slotEdge(rStart + ((0.196 - rStart) * i) / steps, -1));
    slot.setFromPoints(slotPoints);
    shape.holes.push(slot);
    // Window between this pair and the next.
    const next = bisector + (Math.PI * 2) / 5;
    const windowEdge = (r: number, from: number, s: number) => from + s * (offsetAt(r) + halfWidthAt(r) / r + 0.006 / r);
    const windowPoints: THREE.Vector2[] = [];
    const r0 = 0.078;
    const r1 = 0.198;
    for (let i = 0; i <= steps; i += 1) {
      const r = r0 + ((r1 - r0) * i) / steps;
      windowPoints.push(polar(r, windowEdge(r, bisector, 1)));
    }
    const a0 = windowEdge(r1, bisector, 1);
    const a1 = windowEdge(r1, next, -1);
    for (let i = 1; i < 6; i += 1) windowPoints.push(polar(r1, a0 + ((a1 - a0) * i) / 6));
    for (let i = steps; i >= 0; i -= 1) {
      const r = r0 + ((r1 - r0) * i) / steps;
      windowPoints.push(polar(r, windowEdge(r, next, -1)));
    }
    const b0 = windowEdge(r0, next, -1);
    const b1 = windowEdge(r0, bisector, 1);
    for (let i = 1; i < 3; i += 1) windowPoints.push(polar(r0, b0 + ((b1 - b0) * i) / 3));
    const window = new THREE.Path();
    window.setFromPoints(windowPoints);
    shape.holes.push(window);
  }
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.018, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.006, bevelSegments: 3, curveSegments: 12,
  });
  geometry.deleteAttribute("uv");
  // Extrusion runs +z from 0 to depth; put its front at the face plane and dish the centre 12 mm inboard.
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const r = Math.hypot(x, y);
    const dish = 0.012 * (1 - THREE.MathUtils.smoothstep(r, 0.06, 0.2));
    position.setZ(i, position.getZ(i) - 0.023 + faceZ - dish);
    // Cap faces take the dish's own normal: the extrusion is non-indexed, so recomputed normals gave every large
    // cap triangle its own flat facet (shards). Walls and bevels keep their extruded normals.
    const nz = normal.getZ(i);
    if (Math.abs(nz) > 0.9 && r > 1e-6) {
      const t = THREE.MathUtils.clamp((r - 0.06) / 0.14, 0, 1);
      const slope = (0.012 * 6 * t * (1 - t)) / 0.14; // dz/dr of the dished face
      const n = new THREE.Vector3((-slope * x) / r, (-slope * y) / r, 1).normalize();
      normal.setXYZ(i, n.x * Math.sign(nz), n.y * Math.sign(nz), n.z * Math.sign(nz));
    }
  }
  return geometry;
}

function star(radius: number, depth: number) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i += 1) {
    const a = Math.PI / 2 + (i * Math.PI) / 3;
    const r = i % 2 === 0 ? radius : radius * 0.2;
    const point = polar(r, a);
    if (i === 0) shape.moveTo(point.x, point.y);
    else shape.lineTo(point.x, point.y);
  }
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geometry.deleteAttribute("uv");
  return geometry;
}

export function buildWheels(): { groups: Groups } {
  const groups: Groups = {};
  for (const axle of CLK_WHEELS.axles) {
    const hw = axle.tyreWidth / 2;
    const faceZ = hw - 0.008 - 0.012;
    const place = (geometry: THREE.BufferGeometry) => geometry.translate(axle.x, CLK_WHEELS.hubY, axle.halfTrack);
    addMirrored(groups, "tyre", place(tyre(axle.tyreWidth, axle.outerDiameter)));
    addMirrored(groups, "wheel", place(rim(axle.rimWidth, faceZ)));
    addMirrored(groups, "wheel", place(face(faceZ)));
    // Hub cap with a chrome star, five dark bolts.
    const cap = new THREE.CylinderGeometry(0.035, 0.037, 0.012, 32);
    cap.rotateX(Math.PI / 2);
    addMirrored(groups, "wheel", place(cap.translate(0, 0, faceZ - 0.006)));
    addMirrored(groups, "chrome", place(star(0.026, 0.002).translate(0, 0, faceZ + 0.0005)));
    for (let b = 0; b < 5; b += 1) {
      const bolt = new THREE.CylinderGeometry(0.009, 0.009, 0.012, 10);
      bolt.rotateX(Math.PI / 2);
      const p = polar(0.056, (b / 5) * Math.PI * 2 + Math.PI / 2 + Math.PI / 5);
      addMirrored(groups, "matte", place(bolt.translate(p.x, p.y, faceZ - 0.012)));
    }
    // Brakes: disc and hat behind the face, caliper behind the axle.
    const front = axle.axle === "front";
    const discRadius = front ? 0.17 : 0.165;
    const disc = new THREE.CylinderGeometry(discRadius, discRadius, 0.032, 48, 1, true);
    disc.rotateX(Math.PI / 2);
    addMirrored(groups, "disc", place(disc.translate(0, 0, faceZ - 0.075)));
    const discFace = new THREE.RingGeometry(0.085, discRadius, 48, 1);
    addMirrored(groups, "disc", place(discFace.translate(0, 0, faceZ - 0.059)));
    const hat = new THREE.CylinderGeometry(0.085, 0.085, 0.05, 32);
    hat.rotateX(Math.PI / 2);
    addMirrored(groups, "matte", place(hat.translate(0, 0, faceZ - 0.07)));
    const span = deg(front ? 62 : 48);
    const caliperShape = new THREE.Shape();
    caliperShape.absarc(0, 0, discRadius + 0.018, -span / 2, span / 2, false);
    caliperShape.absarc(0, 0, discRadius - 0.055, span / 2, -span / 2, true);
    const caliper = new THREE.ExtrudeGeometry(caliperShape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 10 });
    caliper.deleteAttribute("uv");
    caliper.rotateZ(deg(12)); // centred just above the aft (+x) direction
    addMirrored(groups, "caliper", place(caliper.translate(0, 0, faceZ - 0.105)));
  }
  return { groups };
}
