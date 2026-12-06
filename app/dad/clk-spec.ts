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
  [4.28, 1.022], [4.46, 0.992], [4.535, 0.996], [4.555, 0.965],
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
    [3.15, 0.76, 0.565], [3.45, 0.745, 0.635], [4.07, 0.72, 0.72],
  ] as readonly (readonly [number, number, number])[],
  /** Beltline (glass sill) height along x: rises about 5.5 cm, from 0.95 at the mirror to 1.005 at the quarter tip. */
  beltline: [
    [1.34, 0.95], [1.565, 0.948], [1.97, 0.958], [2.35, 0.97], [2.7, 0.981], [2.98, 0.99],
    [3.33, 0.998], [3.565, 1.005], [4.07, 1.005],
  ] satisfies Point2[],
  /**
   * Shoulder line for the whole car: front wing, the beltline above, then the rear quarter. Kept separate from
   * the silhouette so its tangent breaks (cowl, backlight foot) stay on the centreline. ESTIMATE outside the cabin.
   */
  shoulderFront: [[0.15, 0.66], [0.42, 0.77], [0.7, 0.83], [1.02, 0.88]] satisfies Point2[],
  shoulderRear: [[4.3, 0.99], [4.5, 0.965]] satisfies Point2[],
  /** Side glass edge (DLO), forward lower corner, along the roof, back along the sill. */
  sideGlass: [
    [1.565, 0.948], [1.675, 1.03], [1.865, 1.145], [2.065, 1.255], [2.25, 1.305], [2.465, 1.335],
    [2.71, 1.34], [2.95, 1.325], [3.14, 1.29], [3.32, 1.225], [3.47, 1.135], [3.565, 1.055],
    [3.575, 1.005], [3.33, 0.998], [2.98, 0.99], [2.7, 0.981], [2.35, 0.97], [1.97, 0.958],
  ] satisfies Point2[],
  /** Door glass to quarter glass joint (no B-pillar): x at the sill and at the roof. */
  glassJoint: [2.72, 2.77],
  /** Roof crown above the roof rails, by region. ESTIMATE */
  crown: { bonnet: 0.03, windscreen: 0.07, roof: 0.045, backlight: 0.06, boot: 0.025 },
} as const;

export const CLK_WHEELS = {
  hubY: 0.31,
  axles: [
    { axle: "front", x: 0.84, halfTrack: 0.7485, tyreWidth: 0.225, outerDiameter: 0.6372, rimWidth: 0.1905, arch: { rx: 0.352, ry: 0.352 }, disc: 0.34, caliperPistons: 6 },
    { axle: "rear", x: 3.555, halfTrack: 0.739, tyreWidth: 0.255, outerDiameter: 0.6357, rimWidth: 0.2159, arch: { rx: 0.352, ry: 0.35 }, disc: 0.33, caliperPistons: 4 },
  ],
  beadSeatDiameter: 0.4572,
  /** Polished AMG five double-spoke: five pairs every 72 degrees with a narrow dark slot in each pair. */
  spokePairs: 5,
  slotWidth: 0.026, // ESTIMATE: 20 to 24 mm bars with a slot about as wide between them
} as const;

/**
 * Dad's car sits on lowered springs: the body (and its arches) drops this far relative to the wheels, evenly front
 * to rear, so the tyre tops tuck just behind the arch lips in the side view. Every body coordinate in this file is
 * the factory ride height; the model lowers the body as a whole. (ESTIMATE, matched to the side photo)
 */
export const CLK_STANCE = { drop: 0.045 } as const;

// Front details, front projection (y up, |z| from centreline), mirrored across z = 0.
export const CLK_FRONT = {
  /** Joined asymmetric double-oval cover; upper edge dips between the lobes. ESTIMATE outline. */
  headlampOutline: [
    [0.44, 0.6], [0.45, 0.66], [0.49, 0.69], [0.54, 0.69], [0.585, 0.675], [0.62, 0.715], [0.68, 0.76],
    [0.74, 0.755], [0.78, 0.72], [0.79, 0.66], [0.765, 0.59], [0.7, 0.555], [0.6, 0.555], [0.52, 0.56], [0.465, 0.575],
  ] satisfies Point2[],
  headlampOuterLobe: { z: 0.685, y: 0.668, rz: 0.105, ry: 0.098, tilt: 12 },
  headlampInnerLobe: { z: 0.53, y: 0.64, rz: 0.078, ry: 0.076, tilt: 0 },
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
  /**
   * Tail lamp in the tail chart (a = distance round the tail at constant height, y): a slim lens pointed inboard
   * at the bottom, wrapping round the quarter to a forward tip; the top edge arcs down toward the tip, so the lens
   * reads as a slim horizontal wedge under the deck edge. Overlaid on the rear and rear 3/4 photographs.
   */
  tailLampOutline: [
    [0.425, 0.685], [0.85, 0.684], [1.06, 0.698], [1.155, 0.77], [1.06, 0.84], [0.9, 0.925], [0.68, 0.96], [0.55, 0.935],
  ] satisfies Point2[],
  /**
   * Clear band: one hairpin, an arched upper bar and a straight lower bar joined at the outboard end, open inboard,
   * with red lens between the bars.
   */
  tailLampBand: [
    [0.536, 0.822], [0.55, 0.858], [0.75, 0.858], [0.9, 0.845], [0.99, 0.819], [1.02, 0.785], [0.98, 0.745], [0.49, 0.745],
    [0.503, 0.772], [0.93, 0.772], [0.955, 0.783], [0.9, 0.81], [0.75, 0.822],
  ] satisfies Point2[],
  plateRecess: { y: 0.775, halfHeight: 0.075, halfWidthTop: 0.3, halfWidthBottom: 0.26 }, // ESTIMATE
  // Star centred above the plate, badges level with it, third brake lamp on the lip face (rear photo).
  star: { y: 0.9, diameter: 0.085 },
  badgeLeft: { text: "CLK 55", z: 0.41, y: 0.882 },
  badgeRight: { text: "AMG", z: -0.41, y: 0.882 },
  stopLamp: { y: 0.972, halfWidth: 0.15, halfHeight: 0.006 }, // ESTIMATE
  /** Strip just under the bumper's crisp upper edge. */
  rubbingStrip: { y: 0.562, halfHeight: 0.008, halfWidth: 0.82 },
  /** Dark recessed diffuser band across the bottom of the bumper that holds the tips, and its depth. */
  valance: { top: 0.34, halfWidth: 0.7, depth: 0.025 },
  // Quad polished oval tips: one pair each side, mirrored; tucked up under the bumper face inside the valance,
  // ending about flush with the face.
  exhaust: { pairZ: 0.45, y: 0.278, rz: 0.056, ry: 0.032, spacing: 0.124, length: 0.16, endX: 4.585 },
} as const;

export const CLK_SIDE = {
  mirror: { x: 1.67, y: 0.99, length: 0.21, lateral: 0.18, height: 0.105 },
  doorHandle: { x: 2.65, y: 0.89, length: 0.15 },
  /** Door shut lines: x at the belt, x at the sill (measured on the side photo). */
  doorShut: { front: [1.46, 1.49], rear: [2.77, 2.8] },
  rubbingStrip: { y: 0.5, from: 1.2, to: 3.2 },
} as const;

export type PaintId = "gloss-black";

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
];

export const DEFAULT_PAINT: PaintId = "gloss-black";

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

export type Spline = ((x: number) => number) & { d(x: number): number };

/**
 * Guide tables for the analytic body (ESTIMATE seeds, tuned against the reference photos). Each table is a list of
 * (x, value) pairs faired with fair(). See clk-surface.ts for how the sheets use them.
 */
export const CLK_GUIDES = {
  /** Centreline top, nose to boot lip. */
  top: [
    // Bonnet: one convex curve from the nose to the screen base (slope falling steadily from 0.235 to 0.115, no
    // inflection), so the bonnet line in the side view rises without a sag.
    [0.04, 0.565], [0.075, 0.622], [0.115, 0.682], [0.16, 0.728], [0.21, 0.752], [0.3, 0.7775], [0.42, 0.8034],
    [0.55, 0.8312], [0.7, 0.8608], [0.85, 0.8878], [1.02, 0.9153], [1.18, 0.9381], [1.34, 0.958], [1.47, 1.02], [1.69, 1.15], [1.92, 1.27], [2.12, 1.35], [2.32, 1.39], [2.51, 1.405],
    [2.7, 1.408], [2.96, 1.4], [3.18, 1.37], [3.41, 1.31], [3.64, 1.225], [3.86, 1.125], [4.07, 1.056],
    // Boot lid: the deck falls about 6 cm from the backlight foot to the lip spoiler, a blade of about 0.10 m chord
    // whose trailing edge stands about 2 cm above the deck (side and rear photos).
    [4.2, 1.036], [4.3, 1.018], [4.4, 1.0], [4.425, 0.995], [4.47, 0.999], [4.52, 1.012],
  ] as Point2[],
  /** Body half-width at bumper and sill level (before the nose and tail plan rounding). */
  halfWidth: [[0, 0.862], [0.84, 0.872], [1.5, 0.86], [2.35, 0.857], [3.1, 0.862], [3.55, 0.872], [3.9, 0.868], [4.643, 0.862]] as Point2[],
  /** Upper body (waist and above) taper into the tail, as a factor on halfWidth. */
  tailTaper: [[3.0, 1], [3.5, 1], [4.0, 1], [4.2, 0.997], [4.35, 0.985], [4.45, 0.965], [4.54, 0.94], [4.6, 0.92]] as Point2[],
  /** Front plan rounding: (distance behind the profile, half-width squared as a fraction of the body). */
  capFront: [[0, 0], [0.025, 0.0761], [0.08, 0.2443], [0.155, 0.4916], [0.245, 0.7234], [0.42, 0.8884], [0.65, 0.977], [0.84, 1], [1.2, 1], [2, 1], [6, 1]] as Point2[],
  /** Rear plan rounding at bumper level: a superellipse (exponent 2.5) reaching full width this far ahead of the tail. */
  capRearDepth: 0.33,
  /** Sharpness of the plan rounding against height (larger = squarer corners). */
  /** Extra sharpness of the plan rounding above the bumpers (0 = as capFront / capRearDepth). */
  capFrontSharpness: 0.1,
  capRearSharpness: 1.5,
  /** Plan rounding sharpness of the rear bumper (1 = capRearDepth as given). */
  capRearBumperSharpness: 1.3,
  /** Centreline profile x against y: front bumper and the upper face (lamp and grille rake). */
  frontProfile: [[0.2, 0.09], [0.235, 0.05], [0.28, 0.03], [0.34, 0.018], [0.4, 0.006], [0.46, 0], [0.51, 0.01], [0.565, 0.04], [0.62, 0.058], [0.7, 0.078], [0.8, 0.12], [0.9, 0.2]] as Point2[],
  /**
   * Centreline profile x against y at the tail: valance, lower bumper face, crease, upper face band, shelf under the
   * boot, tail panel, lip face. Faired in pieces split at the bumper crease and upper edge (tangent breaks there).
   * Read off the rear photo relative to the rubbing strip: crease 5 cm under it, valance top 18 cm under it.
   */
  rearProfile: [
    [0.22, 4.505], [0.25, 4.546], [0.28, 4.571], [0.31, 4.587], [0.35, 4.601], [0.386, 4.611], [0.43, 4.622], [0.47, 4.631], [0.509, 4.639],
    [0.535, 4.643], [0.56, 4.643], [0.585, 4.641],
    // Shelf from the bumper edge up to the lamps: a convex roll (steepening steadily), not a flat ledge.
    [0.6, 4.622], [0.62, 4.603], [0.64, 4.588], [0.665, 4.575], [0.7, 4.563], [0.75, 4.557], [0.8, 4.552],
    // Tail panel raked about 9 cm ahead of the bumper tip at lamp mid-height (side photo).
    [0.9, 4.545], [0.94, 4.538], [0.97, 4.53], [0.995, 4.524], [1.015, 4.521],
  ] as Point2[],
  /** Rear bumper: the crisp upper edge where the sloping shelf under the boot turns down into the face, and the
   * crease across the face below which the lower face tucks under toward the valance. */
  rearBumperEdge: 0.585,
  rearBumperCrease: 0.509,
  /** Shoulder crease height Ysh(x), front wing to tail lamp. */
  shoulder: [[0.3, 0.7], [0.6, 0.745], [0.84, 0.775], [1.0, 0.8], [1.13, 0.81], [2.64, 0.862], [3.55, 0.895], [4.2, 0.86], [4.5, 0.8]] as Point2[],
  /** Top rows j1..j4: uncapped half-width z(x) and drop below the centreline (x, metres). */
  topRows: [
    { // j1: inner bonnet / roof
      z: [[0.06, 0.15], [0.3, 0.24], [0.84, 0.285], [1.34, 0.3], [1.6, 0.2], [2.1, 0.168], [2.7, 0.154], [3.15, 0.158], [3.45, 0.178], [4.07, 0.25], [4.3, 0.27], [4.54, 0.28]],
      drop: [[0.06, 0.004], [0.3, 0.0035], [1.34, 0.0035], [1.6, 0.0045], [2.6, 0.0037], [3.6, 0.0032], [4.07, 0.002], [4.54, 0.002]],
    },
    { // j2: bonnet V-crease, then mid roof, then boot shut
      z: [[0.06, 0.3], [0.2, 0.42], [0.3, 0.47], [0.45, 0.51], [0.84, 0.57], [1.34, 0.62], [1.6, 0.39], [2.1, 0.33], [2.7, 0.3], [3.15, 0.31], [3.45, 0.35], [3.8, 0.45], [4.07, 0.494], [4.1, 0.497], [4.54, 0.5]],
      drop: [[0.06, 0.016], [0.2, 0.012], [0.3, 0.015], [0.84, 0.017], [1.34, 0.019], [1.6, 0.016], [2.15, 0.015], [2.6, 0.013], [3.1, 0.0125], [3.6, 0.0115], [4.07, 0.006], [4.54, 0.006]],
    },
    { // j3: bonnet valley, outer roof
      z: [[0.06, 0.4], [0.2, 0.55], [0.3, 0.6], [0.45, 0.655], [0.84, 0.7], [1.34, 0.72], [1.6, 0.58], [2.1, 0.48], [2.7, 0.44], [3.15, 0.45], [3.45, 0.51], [3.8, 0.58], [4.07, 0.603], [4.1, 0.605], [4.54, 0.59]],
      drop: [[0.06, 0.045], [0.2, 0.04], [0.3, 0.034], [0.84, 0.03], [1.34, 0.03], [1.6, 0.036], [2.15, 0.034], [2.6, 0.03], [3.1, 0.028], [3.6, 0.026], [4.07, 0.014], [4.54, 0.014]],
    },
    { // j4: wing ridge, cant rail, deck edge
      z: [[0.06, 0.52], [0.2, 0.66], [0.3, 0.73], [0.45, 0.79], [0.84, 0.8], [1.34, 0.785], [1.6, 0.71], [2.1, 0.59], [2.7, 0.54], [3.15, 0.555], [3.45, 0.625], [3.8, 0.685], [4.07, 0.705], [4.3, 0.697], [4.54, 0.68]],
      // In the cabin the roof crown falls steadily from the screen to the backlight (rows j1 to j3 drop 7%, 25% and
      // 56% of it): a crown that rises and falls again along the roof reads as dents in the reflections.
      drop: [[0.06, 0.065], [0.2, 0.056], [0.3, 0.05], [0.45, 0.046], [0.84, 0.046], [1.34, 0.046], [1.6, 0.065], [2.15, 0.06], [2.6, 0.053], [3.1, 0.05], [3.6, 0.046], [4.1, 0.035], [4.42, 0.036], [4.52, 0.055]],
    },
  ].map((row) => ({ z: row.z as unknown as Point2[], drop: row.drop as unknown as Point2[] })),
  /** Side sheet top: how far below the ridge row it starts, and how far outboard of it. */
  sideTopGap: [[0.06, 0.03], [1.34, 0.03], [1.6, 0.035], [3.8, 0.035], [4.54, 0.02]] as Point2[],
  sideTopOutboard: 0.035,
  sillCrease: 1,
  shoulderCrease: 1,
  bonnetCreaseStrength: 0.4,
  ridgeStrength: 0.25,
  /** The deck edge over the boot is a crisper fold than the wing ridge. */
  deckEdgeStrength: 0.45,
  joints: { front: 0.565, rear: 0.665, rearDescentStart: [4.22, 0.665] as Point2, rearDescentEnd: [3.72, 0.615] as Point2 },
  ringCounts: { top: [5, 5, 6, 7, 8], side: [8, 4, 10, 2, 3] },
  /** Nose dome blend (x where it is full, x where it is gone), row fractions of the hem width, and its power. */
  noseDome: [0.06, 0.6],
  domeRows: [0.3, 0.55, 0.78, 0.93],
  domePower: 2,
  shellStart: 0.06,
  shellEnd: 4.52,
} as const;

/**
 * Faired C2 curve through (x, y) points sorted by x: a uniform cubic B-spline whose coefficients minimise the
 * squared misfit plus `smoothing` times the squared third differences (a P-spline). Curvature then varies
 * smoothly through the knots, so gloss highlights do not kink where a natural spline's would. Linear beyond the ends.
 */
export function fair(points: readonly Point2[], smoothing = 1e-10): Spline {
  const x0 = points[0][0];
  const x1 = points[points.length - 1][0];
  const steps = Math.min(Math.max(96, Math.ceil((x1 - x0) / 0.01)), 480);
  const h = (x1 - x0) / steps;
  const m = steps + 3;
  const w = new Float64Array(4);
  /** Knot span of x; fills `w` with the four cubic B-spline weights (or their x-derivatives). */
  const basis = (x: number, derivative = false) => {
    const t = Math.min(Math.max((x - x0) / h, 0), steps - 1e-9);
    const i = Math.floor(t);
    const f = t - i;
    const g = 1 - f;
    if (derivative) {
      w[0] = (-g * g) / 2 / h;
      w[1] = ((9 * f * f - 12 * f) / 6) / h;
      w[2] = ((-9 * f * f + 6 * f + 3) / 6) / h;
      w[3] = (f * f) / 2 / h;
    } else {
      w[0] = (g * g * g) / 6;
      w[1] = (3 * f * f * f - 6 * f * f + 4) / 6;
      w[2] = (-3 * f * f * f + 3 * f * f + 3 * f + 1) / 6;
      w[3] = (f * f * f) / 6;
    }
    return i;
  };
  // Normal equations, symmetric banded (half-bandwidth 3): entry (r, c) lives at A[r * 7 + c - r + 3].
  const band = 3;
  const A = new Float64Array(m * 7);
  const at = (r: number, c: number) => r * 7 + c - r + 3;
  const b = new Float64Array(m);
  const addData = (x: number, y: number, weight: number) => {
    const i = basis(x);
    for (let r = 0; r < 4; r += 1) {
      b[i + r] += weight * w[r] * y;
      for (let c = 0; c < 4; c += 1) A[at(i + r, i + c)] += weight * w[r] * w[c];
    }
  };
  for (const [x, y] of points) addData(x, y, 1);
  // Weak samples of the polyline through the points keep long gaps from swinging (a third-difference penalty
  // alone would continue the end curvature across them).
  for (let k = 0, j = 0; k < steps; k += 1) {
    const x = x0 + (k + 0.5) * h;
    while (points[j + 1][0] < x) j += 1;
    const [ax, ay] = points[j];
    const [bx, by] = points[j + 1];
    addData(x, ay + ((by - ay) * (x - ax)) / (bx - ax), 1e-4);
  }
  // Scaled so `smoothing` weighs the misfit against the integral of f'''^2, independent of the knot count.
  const lambda = (smoothing * points.length * steps ** 5) / (x1 - x0) ** 6;
  const d3 = [-1, 3, -3, 1];
  for (let k = 0; k + 3 < m; k += 1) {
    for (let r = 0; r < 4; r += 1) for (let c = 0; c < 4; c += 1) A[at(k + r, k + c)] += lambda * d3[r] * d3[c];
  }
  // Gaussian elimination within the band (the matrix is symmetric positive definite).
  for (let k = 0; k < m; k += 1) {
    for (let r = k + 1; r <= Math.min(k + band, m - 1); r += 1) {
      const factor = A[at(r, k)] / A[at(k, k)];
      if (!factor) continue;
      for (let c = k; c <= Math.min(k + band, m - 1); c += 1) A[at(r, c)] -= factor * A[at(k, c)];
      b[r] -= factor * b[k];
    }
  }
  const coef = new Float64Array(m);
  for (let k = m - 1; k >= 0; k -= 1) {
    let sum = b[k];
    for (let c = k + 1; c <= Math.min(k + band, m - 1); c += 1) sum -= A[at(k, c)] * coef[c];
    coef[k] = sum / A[at(k, k)];
  }
  const inner = (x: number) => {
    const i = basis(x);
    return w[0] * coef[i] + w[1] * coef[i + 1] + w[2] * coef[i + 2] + w[3] * coef[i + 3];
  };
  const slope = (x: number) => {
    const i = basis(x, true);
    return w[0] * coef[i] + w[1] * coef[i + 1] + w[2] * coef[i + 2] + w[3] * coef[i + 3];
  };
  const s0 = slope(x0);
  const s1 = slope(x1);
  const y0 = inner(x0);
  const y1 = inner(x1);
  const f = ((x: number) => (x <= x0 ? y0 + s0 * (x - x0) : x >= x1 ? y1 + s1 * (x - x1) : inner(x))) as Spline;
  f.d = (x: number) => (x <= x0 ? s0 : x >= x1 ? s1 : slope(x));
  return f;
}
