// Mercedes-Benz CLK 55 AMG Coupé, C209 pre-facelift (early European car), as Dad's car is specified:
// solid gloss black paint, gloss black AMG wheels, blacked-out chrome trim, quad exhaust tips.
// Every shape the 3D model and the SVG fallback draw comes from this file.
//
// Sources: Mercedes-Benz CLK Coupé technical data (06/2008, factory orthographic drawings and dimension table);
// period AMG specifications for wheels, brakes and the M113 V8; side, front, rear and 3/4 press photographs.
// Values marked ESTIMATE were read off photographs or drawings rather than published as numbers.
//
// Coordinates: metres. x runs aft from the front bumper tip, y runs up from the road, z runs to the vehicle's
// left. Origin is on the road under the centre of the front bumper. The car is symmetric about z = 0 unless noted.

export type Point2 = readonly [number, number];

export const CLK_DIMENSIONS = {
  length: 4.643,
  width: 1.74, // body, mirrors excluded
  widthWithMirrors: 1.991,
  height: 1.408,
  wheelbase: 2.715,
  trackFront: 1.497,
  trackRear: 1.478,
  overhangFront: 0.84,
  overhangRear: 1.088,
  groundClearance: 0.123,
} as const;

/**
 * Side silhouette at the centreline, clockwise from the front bumper, uncut skin (arches are cut later).
 * Points listed in BREAKS keep a hard tangent break; the chains between them are smoothed. (ESTIMATE)
 */
export const CLK_SILHOUETTE: readonly Point2[] = [
  // front bumper
  [0, 0.46], [0.025, 0.54], [0.085, 0.6], [0.15, 0.7],
  // bonnet
  [0.235, 0.76], [0.42, 0.8], [0.7, 0.86], [1.02, 0.91], [1.34, 0.96],
  // windscreen / A-post
  [1.47, 1.02], [1.69, 1.15], [1.92, 1.27], [2.12, 1.35],
  // roof
  [2.32, 1.39], [2.51, 1.405], [2.7, 1.408], [2.96, 1.4],
  // rear roof and backlight
  [3.18, 1.37], [3.41, 1.31], [3.64, 1.225], [3.86, 1.125], [4.07, 1.055],
  // boot and lip spoiler
  [4.28, 1.035], [4.46, 1.018], [4.535, 1.034], [4.555, 0.995],
  // tail and bumper
  [4.575, 0.9], [4.575, 0.73], [4.625, 0.66], [4.643, 0.6],
  // lower return
  [4.62, 0.39], [4.55, 0.32], [4.275, 0.265], [3.95, 0.215],
  // rocker / sill
  [3.15, 0.178], [2.25, 0.173], [1.23, 0.18], [0.47, 0.195],
  // front lip
  [0.15, 0.205], [0.05, 0.235], [0.02, 0.34],
];

/** Indices into CLK_SILHOUETTE that keep a tangent break (bumper folds, cowl, boot lip, tail). */
export const CLK_SILHOUETTE_BREAKS: readonly number[] = [0, 3, 8, 21, 23, 24, 25, 26, 27, 29, 31, 40];

/** Plan-view half-width of the outer body footprint against x. */
export const CLK_PLAN: readonly Point2[] = [
  [0, 0], [0.025, 0.24], [0.08, 0.43], [0.155, 0.61], [0.245, 0.74], [0.42, 0.82], [0.65, 0.86],
  [0.84, 0.87], [1.5, 0.858], [2.35, 0.855], [3.1, 0.86], [3.55, 0.87], [3.9, 0.852], [4.2, 0.82],
  [4.43, 0.76], [4.55, 0.65], [4.61, 0.43], [4.643, 0],
];

export const CLK_GREENHOUSE = {
  /** Cabin span: windscreen base (cowl) to backlight foot. */
  cowlX: 1.34,
  backlightFootX: 4.07,
  windscreenTopX: 2.22, // ESTIMATE
  backlightTopX: 3.12, // ESTIMATE
  /** Tumblehome: x, glass |z| at the sill, roof-rail |z|. Ends are ESTIMATE extrapolations. */
  tumblehome: [
    [1.34, 0.745, 0.745], [1.65, 0.755, 0.72], [2.1, 0.765, 0.6], [2.7, 0.765, 0.55],
    [3.15, 0.75, 0.565], [3.45, 0.72, 0.635], [4.07, 0.72, 0.72],
  ] as readonly (readonly [number, number, number])[],
  /** Beltline (glass sill) height along x: rises from 0.92 at the mirror to 1.04 at the quarter tip. */
  beltline: [
    [1.34, 0.93], [1.565, 0.92], [1.97, 0.946], [2.35, 0.97], [2.7, 0.99], [2.98, 1.01],
    [3.33, 1.025], [3.565, 1.035], [4.07, 1.03],
  ] satisfies Point2[],
  /**
   * Shoulder line for the whole car: front wing, the beltline above, then the rear quarter. Kept separate from
   * the silhouette so its tangent breaks (cowl, backlight foot) stay on the centreline. ESTIMATE outside the cabin.
   */
  shoulderFront: [[0.15, 0.66], [0.42, 0.77], [0.7, 0.83], [1.02, 0.88]] satisfies Point2[],
  shoulderRear: [[4.3, 1.01], [4.5, 0.99]] satisfies Point2[],
  /** Side glass edge (DLO), forward lower corner, along the roof, back along the sill. */
  sideGlass: [
    [1.565, 0.92], [1.675, 1.015], [1.865, 1.145], [2.065, 1.255], [2.25, 1.305], [2.465, 1.335],
    [2.71, 1.34], [2.95, 1.325], [3.14, 1.29], [3.32, 1.225], [3.47, 1.135], [3.565, 1.055],
    [3.565, 1.035], [3.33, 1.025], [2.98, 1.01], [2.7, 0.99], [2.35, 0.97], [1.97, 0.946],
  ] satisfies Point2[],
  /** Door glass to quarter glass joint (no B-pillar): x at the sill and at the roof. */
  glassJoint: [2.72, 2.77],
  /** Roof crown above the roof rails, by region. ESTIMATE */
  crown: { bonnet: 0.03, windscreen: 0.07, roof: 0.045, backlight: 0.06, boot: 0.025 },
} as const;

// Cross-section shaping in metres. ESTIMATE
export const CLK_SECTION = {
  shoulderDrop: 0.13, // widest point sits this far below the beltline
  sillLedge: 0.085, // AMG sill ledge height above the sill bottom
  sillChannel: 0.018, // depth of the shadow channel above the ledge
  tuckUnder: 0.05,
  wellDepth: 0.29, // wheelhouse reach inward from the body side
  bonnetCrease: { relief: 0.012, zFront: 0.44, zCowl: 0.62, xStart: 0.2 },
} as const;

export const CLK_WHEELS = {
  hubY: 0.31,
  axles: [
    { axle: "front", x: 0.84, halfTrack: 0.7485, tyreWidth: 0.225, outerDiameter: 0.6372, rimWidth: 0.1905, arch: { rx: 0.386, ry: 0.382 }, disc: 0.34, caliperPistons: 6 },
    { axle: "rear", x: 3.555, halfTrack: 0.739, tyreWidth: 0.255, outerDiameter: 0.6357, rimWidth: 0.2159, arch: { rx: 0.39, ry: 0.375 }, disc: 0.33, caliperPistons: 4 },
  ],
  beadSeatDiameter: 0.4572,
  /** Polished AMG five double-spoke: five pairs every 72 degrees with a narrow dark slot in each pair. */
  spokePairs: 5,
  slotWidth: 0.008, // ESTIMATE
} as const;

// Front details, front projection (y up, |z| from centreline), mirrored across z = 0.
export const CLK_FRONT = {
  /** Joined asymmetric double-oval cover; upper edge dips between the lobes. ESTIMATE outline. */
  headlampOutline: [
    [0.44, 0.6], [0.45, 0.66], [0.49, 0.69], [0.54, 0.69], [0.585, 0.675], [0.62, 0.715], [0.68, 0.76],
    [0.74, 0.755], [0.78, 0.72], [0.79, 0.66], [0.765, 0.59], [0.7, 0.555], [0.6, 0.555], [0.52, 0.56], [0.465, 0.575],
  ] satisfies Point2[],
  headlampOuterLobe: { z: 0.685, y: 0.66, rz: 0.1075, ry: 0.1025 },
  headlampInnerLobe: { z: 0.505, y: 0.62, rz: 0.075, ry: 0.075 },
  grille: { y: 0.645, halfWidth: 0.43, halfHeight: 0.0975, ribs: 4 },
  starRing: { y: 0.645, diameter: 0.155 },
  bonnetRoundel: { x: 0.27, diameter: 0.045 }, // ESTIMATE
  apronCentre: { y: 0.325, halfWidth: 0.39, halfHeight: 0.0725 },
  apronSide: { z: 0.615, y: 0.325, halfWidth: 0.1325, halfHeight: 0.0575 },
  fog: { z: 0.615, y: 0.325, rz: 0.0575, ry: 0.0325 },
  rubbingStrip: { y: 0.43, halfHeight: 0.009, halfWidth: 0.8 }, // ESTIMATE height
} as const;

// Rear details, rear projection.
export const CLK_REAR = {
  /** Tail lamp on the fixed rear quarter, rear-projected outline (ESTIMATE from photos). */
  tailLampOutline: [
    [0.52, 0.645], [0.8, 0.645], [0.83, 0.69], [0.83, 0.75], [0.8, 0.81], [0.72, 0.85], [0.62, 0.87], [0.585, 0.86],
  ] satisfies Point2[],
  tailLampBands: [0.705, 0.765], // pale horizontal bands, y centres
  plateRecess: { y: 0.775, halfHeight: 0.075, halfWidthTop: 0.19, halfWidthBottom: 0.165 }, // ESTIMATE
  star: { y: 0.865, diameter: 0.075 },
  badgeLeft: { text: "CLK 55", z: 0.415, y: 0.855 },
  badgeRight: { text: "AMG", z: -0.415, y: 0.855 },
  stopLamp: { y: 0.985, halfWidth: 0.11, halfHeight: 0.006 }, // ESTIMATE
  rubbingStrip: { y: 0.61, halfHeight: 0.008, halfWidth: 0.82 }, // ESTIMATE
  valance: { y: 0.36, halfHeight: 0.04, halfWidth: 0.62 }, // ESTIMATE
  // Quad polished oval tips: one pair each side, mirrored.
  exhaust: { pairZ: 0.57, y: 0.235, rz: 0.0485, ry: 0.032, spacing: 0.108, length: 0.16 },
} as const;

export const CLK_SIDE = {
  mirror: { x: 1.67, y: 0.99, length: 0.21, lateral: 0.18, height: 0.105 },
  doorHandle: { x: 2.65, y: 0.89, length: 0.15 },
  doorShut: { front: 1.585, rear: 2.985 }, // ESTIMATE
  rubbingStrip: { y: 0.42, from: 1.32, to: 3.05 }, // ESTIMATE
} as const;

export type PaintId = "gloss-black" | "silver" | "yellow";

export type PaintSpec = {
  id: PaintId;
  label: string;
  color: string;
  metalness: number;
  roughness: number;
  clearcoatRoughness: number;
};

export const CLK_PAINTS: readonly PaintSpec[] = [
  // Dad's car: solid piano black, not the metallic Obsidian Black 197.
  { id: "gloss-black", label: "Gloss black (Dad's)", color: "#0B0C0E", metalness: 0.05, roughness: 0.15, clearcoatRoughness: 0.03 },
  { id: "silver", label: "Brilliant Silver", color: "#B9BEC2", metalness: 0.78, roughness: 0.3, clearcoatRoughness: 0.09 },
  { id: "yellow", label: "Yellow", color: "#F1BF19", metalness: 0.03, roughness: 0.32, clearcoatRoughness: 0.1 },
];

export const DEFAULT_PAINT: PaintId = "gloss-black";

export const CLK_MATERIALS = {
  chrome: { color: "#DFE3E6", metalness: 1, roughness: 0.12 }, // stars, boot lettering, reflectors, exhaust lips only
  glossBlackTrim: { color: "#0E0F11", metalness: 0.3, roughness: 0.2 }, // blacked-out trim and wheels
  tailRed: { color: "#A41019", roughness: 0.14 },
  headlightLens: { color: "#F5FAFC", roughness: 0.035 },
  tyre: { color: "#242426", roughness: 0.87 },
  sideGlass: { color: "#E2EFF0", roughness: 0.035, attenuationColor: "#688C91" },
} as const;

/** M113 5.4 V8, naturally aspirated, cross-plane crank. */
export const CLK_ENGINE = {
  firingOrder: [1, 5, 4, 2, 6, 3, 7, 8],
  /** Cylinders 1-4 on one bank, 5-8 on the other. */
  bankOf: (cylinder: number) => (cylinder <= 4 ? 0 : 1),
  idleRpm: 650,
  revPeakRpm: 3500,
} as const;

/** Smoothed silhouette as a dense closed polygon, keeping hard breaks at CLK_SILHOUETTE_BREAKS. */
export function silhouettePolygon(samplesPerSpan = 6): Point2[] {
  const points = CLK_SILHOUETTE;
  const n = points.length;
  const breaks = new Set(CLK_SILHOUETTE_BREAKS);
  const out: Point2[] = [];
  for (let i = 0; i < n; i += 1) {
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    // Catmull-Rom with the neighbour replaced by a reflection at breaks, so breaks stay sharp.
    const p0 = breaks.has(i) ? [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]] : points[(i - 1 + n) % n];
    const p3 = breaks.has((i + 1) % n) ? [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]] : points[(i + 2) % n];
    for (let s = 0; s < samplesPerSpan; s += 1) {
      const t = s / samplesPerSpan;
      const t2 = t * t;
      const t3 = t2 * t;
      const at = (k: 0 | 1) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t
        + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
      out.push([at(0), at(1)]);
    }
  }
  return out;
}

/** Lowest and highest silhouette y where a vertical line at x crosses the polygon. */
export function verticalExtent(polygon: readonly Point2[], x: number): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const [ax, ay] = polygon[i];
    const [bx, by] = polygon[(i + 1) % polygon.length];
    if ((x < Math.min(ax, bx)) || (x > Math.max(ax, bx))) continue;
    const y = ax === bx ? Math.max(ay, by) : ay + ((x - ax) / (bx - ax)) * (by - ay);
    const y2 = ax === bx ? Math.min(ay, by) : y;
    low = Math.min(low, y, y2);
    high = Math.max(high, y, y2);
  }
  return [low, high];
}

/** Monotone cubic interpolation through (x, y) points sorted by x, clamped at the ends. */
export function curve(points: readonly Point2[]) {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const n = points.length;
  const slopes = xs.slice(0, -1).map((x, i) => (ys[i + 1] - ys[i]) / (xs[i + 1] - x));
  const tangents = xs.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === n - 1) return slopes[n - 2];
    const a = slopes[i - 1];
    const b = slopes[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b); // harmonic mean keeps the curve monotone
  });
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i += 1;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * tangents[i]
      + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * tangents[i + 1];
  };
}

/** Wheel arch cut height at x (upper half-ellipse with vertical legs), or null outside the arches. */
export function archCut(x: number): number | null {
  for (const axle of CLK_WHEELS.axles) {
    const dx = (x - axle.x) / axle.arch.rx;
    if (Math.abs(dx) <= 1) return CLK_WHEELS.hubY + axle.arch.ry * Math.sqrt(1 - dx * dx);
  }
  return null;
}
