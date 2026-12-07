import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { addMirrored, addTo, chartPatch, loopSpan, place, rim, sectionMap, type BodyParts, type Cuts, type Groups, type MaterialKey, type Placed } from "./clk-body";
import { CLK_FRONT, CLK_GUIDES, CLK_REAR, CLK_SIDE, type Point2 } from "./clk-spec";
import {
  ARCHES, Y_JOINT_FRONT, Y_JOINT_REAR, chaikin, charts, chartFacing, densify, ellipse, finish, gridGeometry, insideLoop, locate, normal,
  normalAt, rearJointY, ribbon, roundedPolygon, smooth, sweep, vertex, type Grid, type Trim, type Vec3,
} from "./clk-surface";

// Lamps, grille, apron, trim and badges. Cut-outs go into the body as regions (snapped outlines); the parts that
// sit in them are built afterwards from the trimmed surfaces, so every lens, recess and insert fits its hole.
// Everything is drawn on the car's left (+z) and mirrored unless noted.

const deg = THREE.MathUtils.degToRad;
const add = (p: Vec3, n: Vec3, s: number): Vec3 => [p[0] + n[0] * s, p[1] + n[1] * s, p[2] + n[2] * s];
const lerp = THREE.MathUtils.lerp;

// ---------------------------------------------------------------------------------------------------------------
// Outlines (chart coordinates: front (z, y), tail (arc, y), rear (z, y))

const OUTER = CLK_FRONT.headlampOuterLobe;
const INNER = CLK_FRONT.headlampInnerLobe;
const lobes = [OUTER, INNER].map((lobe) => ({ ...lobe, tilt: deg(lobe.tilt) }));

/** Ellipse metric of (z, y) for a lobe scaled by k: < 1 inside. */
function lobeMetric(lobe: (typeof lobes)[number], z: number, y: number, k = 1) {
  const dz = z - lobe.z;
  const dy = y - lobe.y;
  const c = Math.cos(lobe.tilt);
  const s = Math.sin(lobe.tilt);
  const u = (dz * c + dy * s) / (lobe.rz * k);
  const v = (-dz * s + dy * c) / (lobe.ry * k);
  return u * u + v * v;
}

/** Union outline of two counter-clockwise ellipses, cusps filleted. */
function twinOval(a: Point2[], b: Point2[]) {
  const run = (points: Point2[], other: Point2[]) => {
    const keep = points.map(([u, v]) => !insideLoop(other, u, v));
    const n = points.length;
    const start = keep.findIndex((k, i) => k && !keep[(i - 1 + n) % n]);
    const out: Point2[] = [];
    for (let i = 0; i < n && keep[(start + i) % n]; i += 1) out.push(points[(start + i) % n]);
    return out.filter((_, i) => i % 2 === 0);
  };
  return densify(chaikin([...run(a, b), ...run(b, a)], 3), 0.008);
}

const LAMP = twinOval(
  ellipse(OUTER.z, OUTER.y, OUTER.rz, OUTER.ry, 64, deg(OUTER.tilt)),
  ellipse(INNER.z, INNER.y, INNER.rz, INNER.ry, 64, deg(INNER.tilt)),
);
// A 23 mm web between the two bowl cuts: narrower than a shell cell, the snapped cuts collided into black teeth.
const BOWL_SCALE = 0.72;
const BOWLS = lobes.map((lobe) => densify(ellipse(lobe.z, lobe.y, lobe.rz * BOWL_SCALE, lobe.ry * BOWL_SCALE, 48, lobe.tilt), 0.008));

// Opening sized off the front photo: wide enough that only a narrow web of paint separates it from the inner lamp.
const GRILLE_BOTTOM = 0.57;
const GRILLE_TOP = 0.74;
const GRILLE_HALF = [0.36, 0.42] as const; // bottom, top
const grilleHalfWidth = (y: number) => lerp(GRILLE_HALF[0], GRILLE_HALF[1], (y - GRILLE_BOTTOM) / (GRILLE_TOP - GRILLE_BOTTOM));
const GRILLE_CORNERS: Point2[] = [[-0.1, GRILLE_BOTTOM], [GRILLE_HALF[0], GRILLE_BOTTOM], [GRILLE_HALF[1], GRILLE_TOP], [-0.1, GRILLE_TOP]];
const GRILLE = densify(roundedPolygon(GRILLE_CORNERS, [0, 0.03, 0.03, 0]), 0.008);

const INTAKE_CENTRE = densify(roundedPolygon([[-0.1, 0.262], [0.3, 0.262], [0.37, 0.385], [-0.1, 0.385]], [0, 0.025, 0.025, 0]), 0.008);
const INTAKE_SIDE = densify(roundedPolygon([[0.5, 0.275], [0.745, 0.275], [0.745, 0.375], [0.455, 0.375]], [0.02, 0.05, 0.05, 0.02]), 0.008);
const FOG = CLK_FRONT.fog;
const FOG_LOOP = densify(ellipse(FOG.z, FOG.y, FOG.rz, FOG.ry, 40), 0.008);

// Sharp inboard point; the rest rounded.
const TAIL_BAND = densify(roundedPolygon(CLK_REAR.tailLampBand, [0.004, 0.006, 0.1, 0.15, 0.15, 0.02, 0.02, 0.004, 0.004, 0.02, 0.02, 0.12, 0.1]), 0.006);
const TAIL_LAMP = densify(roundedPolygon(CLK_REAR.tailLampOutline, [0.004, 0.1, 0.1, 0.025, 0.15, 0.2, 0.2, 0.015]), 0.008);
const PLATE = densify(roundedPolygon([[-0.1, 0.69], [0.26, 0.69], [0.3, 0.84], [-0.1, 0.84]], [0, 0.03, 0.03, 0]), 0.008);

/** Rear valance: a dark recessed band along the bottom of the bumper, open at the bottom, holding the tips. */
const TIPS = CLK_REAR.exhaust;
// Kept inside the bumper grid (bottom row 0.225): an outline below it cannot snap and leaves zigzags at the ends.
const VALANCE_BOTTOM = 0.238;
const VALANCE = densify(roundedPolygon(
  [[-0.1, VALANCE_BOTTOM], [CLK_REAR.valance.halfWidth, VALANCE_BOTTOM], [CLK_REAR.valance.halfWidth, CLK_REAR.valance.top], [-0.1, CLK_REAR.valance.top]],
  [0, 0.045, 0.045, 0],
), 0.008);

// ---------------------------------------------------------------------------------------------------------------
// Geometry helpers

function onGrid(grid: Grid, u: number, v: number): Placed {
  return { p: grid.surface(u, v), n: normalAt(grid, u, v) };
}

/** A copy of some trimmed groups pushed along the surface normal by depth(p) (negative = into the body). */
function layer(trim: Trim, keys: string[], depth: (p: Vec3) => number, smoothNormals = false) {
  return keys.map((key) => {
    const geometry = gridGeometry(trim, key, true, (p, n) => add(p, n, depth(p)));
    if (geometry && smoothNormals) geometry.computeVertexNormals();
    return geometry;
  });
}

/** Walls round the outer edge of some trimmed groups, from `from` to `to` along the normal. */
function walls(trim: Trim, keys: string[], from: number, to: number) {
  const triangles = keys.flatMap((key) => trim.groups.get(key) ?? []);
  const edges = new Map<string, [number, number, number]>();
  for (let t = 0; t < triangles.length; t += 3) {
    for (let e = 0; e < 3; e += 1) {
      const a = triangles[t + e];
      const b = triangles[t + ((e + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const hit = edges.get(key);
      if (hit) hit[2] += 1;
      else edges.set(key, [a, b, 1]);
    }
  }
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  for (const [a, b, count] of edges.values()) {
    if (count !== 1) continue;
    const pa = vertex(trim.grid, a);
    const pb = vertex(trim.grid, b);
    // Half grids end on the centreline; that edge is a mirror seam, not an opening edge.
    if (Math.abs(pa[2]) < 1e-4 && Math.abs(pb[2]) < 1e-4) continue;
    const na = normal(trim.grid, a);
    const nb = normal(trim.grid, b);
    const quad = [add(pa, na, from), add(pb, nb, from), add(pa, na, to), add(pb, nb, to)];
    const e = new THREE.Vector3(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
    const side = e.cross(new THREE.Vector3(...na)).normalize();
    const base = positions.length / 3;
    for (const q of quad) {
      positions.push(...q);
      normals.push(side.x, side.y, side.z);
    }
    index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  return index.length ? finish(positions, normals, index, true) : null;
}

/** Turn a part built facing +z in its own frame to face n at p. */
function orient(geometry: THREE.BufferGeometry, p: Vec3, n: Vec3, offset = 0) {
  // Local x stays horizontal (across the car on the nose and tail, along it on the flanks), local y up the surface.
  const z = new THREE.Vector3(...n).normalize();
  const x = new THREE.Vector3(0, 1, 0).cross(z);
  if (x.lengthSq() < 1e-4) x.set(1, 0, 0);
  x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  geometry.applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z));
  geometry.translate(...add(p, n, offset));
  return geometry;
}

/** Same part on the car's right only (fuel flap): mirror across z = 0 without keeping the original. */
function flipZ(geometry: THREE.BufferGeometry) {
  const mirrored = new THREE.BufferGeometry();
  const position = geometry.getAttribute("position").clone();
  const normalAttribute = geometry.getAttribute("normal").clone();
  for (let i = 0; i < position.count; i += 1) {
    position.setZ(i, -position.getZ(i));
    normalAttribute.setZ(i, -normalAttribute.getZ(i));
  }
  mirrored.setAttribute("position", position);
  mirrored.setAttribute("normal", normalAttribute);
  const index = Array.from(geometry.index!.array);
  for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  mirrored.setIndex(index);
  geometry.dispose();
  return mirrored;
}

/** Rows of points joined into a strip; every triangle is wound to face its row normals. */
function strip(rows: Vec3[][], rowNormals: Vec3[][]) {
  const positions = rows.flat().flat();
  const normals = rowNormals.flat().flat();
  const width = rows[0].length;
  const index: number[] = [];
  const facing = (a: number, b: number, c: number) => {
    const p = (i: number) => new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    const face = p(b).sub(p(a)).cross(p(c).sub(p(a)));
    return face.dot(new THREE.Vector3(normals[a * 3], normals[a * 3 + 1], normals[a * 3 + 2])) >= 0;
  };
  const push = (a: number, b: number, c: number) => (facing(a, b, c) ? index.push(a, b, c) : index.push(a, c, b));
  for (let r = 0; r + 1 < rows.length; r += 1) {
    for (let i = 0; i + 1 < width; i += 1) {
      const a = r * width + i;
      push(a, a + 1, a + width);
      push(a + 1, a + width + 1, a + width);
    }
  }
  return finish(positions, normals, index, false);
}

/** Mercedes star: ring plus three ridged blades, facing +z, centred on the origin. */
function star(radius: number, tube: number) {
  const parts: THREE.BufferGeometry[] = [new THREE.TorusGeometry(radius - tube, tube, 6, 40)];
  const positions: number[] = [];
  for (let b = 0; b < 3; b += 1) {
    const a = Math.PI / 2 + (b * Math.PI * 2) / 3;
    const tip = [Math.cos(a) * (radius - tube), Math.sin(a) * (radius - tube), 0];
    const w = radius * 0.2;
    const left = [-Math.sin(a) * w, Math.cos(a) * w, 0];
    const right = [Math.sin(a) * w, -Math.cos(a) * w, 0];
    const ridge = [0, 0, radius * 0.12];
    positions.push(...left, ...tip, ...ridge, ...tip, ...right, ...ridge);
  }
  const blades = new THREE.BufferGeometry();
  blades.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  blades.computeVertexNormals();
  parts.push(blades);
  return parts.map((part) => {
    part.deleteAttribute("uv");
    return part;
  });
}

// ---------------------------------------------------------------------------------------------------------------

export function buildDetails() {
  const cuts: Cuts = {
    shell: [
      { key: "lamp", loop: LAMP, chart: "front" },
      { key: "grille", loop: GRILLE, chart: "front" },
    ],
    cap: [{ key: "plate", loop: PLATE, chart: "tail" }],
    front: [
      { key: "fog", loop: FOG_LOOP, chart: "front" },
      { key: "intakeSide", loop: INTAKE_SIDE, chart: "front" },
      { key: "intakeCentre", loop: INTAKE_CENTRE, chart: "front" },
    ],
    rear: [{ key: "valance", loop: VALANCE, chart: "rear" }],
  };

  return {
    cuts,
    finish(body: BodyParts) {
      const groups: Groups = {};
      const put = (key: MaterialKey, list: (THREE.BufferGeometry | null)[]) => list.forEach((g) => addTo(groups, key, g));
      const { shell, cap, front, rear, trims } = body;
      const at = (grid: Grid, chart: keyof typeof charts, q: Point2) => locate(grid, charts[chart], q, chartFacing[chart]);

      // Headlamps: clear lens on the skin, chrome mask plate, two chrome reflector bowls, a lamp unit in each.
      const lensBulge = (p: Vec3) => 0.005 * Math.max(0, 1 - Math.min(...lobes.map((lobe) => lobeMetric(lobe, p[2], p[1]))));
      put("lensClear", layer(trims.shell, ["lamp"], lensBulge));
      // One reflector sheet under the lens: mask plate and both bowls in one welded, smooth-shaded mesh, so the plate
      // and bowls cannot crack apart and the shell's doubled rows over the nose cannot fold a bowl along a seam. Every
      // vertex moves along the lamp centre's normal, so coincident seam twins stay coincident and weld.
      const lampCentre = at(shell, "front", [(OUTER.z + INNER.z) / 2, (OUTER.y + INNER.y) / 2]);
      if (lampCentre) {
        const dish = (p: Vec3) => {
          const q = Math.min(Math.max(1 - Math.min(...lobes.map((lobe) => lobeMetric(lobe, p[2], p[1], BOWL_SCALE))), 0), 1);
          return -0.010 - 0.035 * q * q * (3 - 2 * q);
        };
        const sheet = gridGeometry(trims.shell, "lamp", true, (p) => add(p, lampCentre.n, dish(p)));
        if (sheet) {
          sheet.deleteAttribute("normal");
          const welded = mergeVertices(sheet, 1e-4);
          welded.computeVertexNormals();
          addTo(groups, "reflector", welded);
        }
      }
      addTo(groups, "matte", walls(trims.shell, ["lamp"], 0, -0.014));
      // A crisp chrome rim round each bowl: the bright ring is what makes the four eyes read.
      for (const loop of BOWLS) addMirrored(groups, "chrome", ribbon(place(shell, "front", loop), 0.006, -0.0085, true));
      // Gasket drawn on the exact outline covers the snapped (stepped) hole edge.
      addMirrored(groups, "glossBlack", ribbon(place(shell, "front", LAMP), 0.011, 0.0028, true));
      const headlampAnchors: THREE.Vector3[] = [];
      lobes.forEach((lobe, i) => {
        const hit = at(shell, "front", [lobe.z, lobe.y]);
        if (!hit) return;
        const r = i === 0 ? 0.03 : 0.018;
        // A projector lens: the sphere flattened along the lamp normal (orient maps local z onto the normal).
        const lensGeometry = new THREE.SphereGeometry(r, 16, 10).deleteAttribute("uv") as THREE.BufferGeometry;
        lensGeometry.scale(1, 1, 0.5);
        addMirrored(groups, "bulb", orient(lensGeometry, hit.p, hit.n, -0.05));
        addMirrored(groups, "reflector", orient(new THREE.TorusGeometry(r + 0.014, 0.003, 6, 24).deleteAttribute("uv") as THREE.BufferGeometry, hit.p, hit.n, -0.03));
        if (i === 0) {
          const lens = add(hit.p, hit.n, 0.006);
          headlampAnchors.push(new THREE.Vector3(...lens), new THREE.Vector3(lens[0], lens[1], -lens[2]));
        }
      });

      // Grille: dark backing, gloss black frame tube and four bars, chrome star; bonnet roundel.
      // Shallow gloss walls: a deep matte wall seen side-on read as a thick dark post at each end.
      put("matte", layer(trims.shell, ["grille"], () => -0.032));
      // Flat bezel flush on the skin round the opening (a swept tube read as a rail), drawn on the exact outline.
      // The top and bottom runs lie on the centre's normal (following the skin twisted them). The end posts, where the
      // skin faces about 35 degrees outboard, get a narrower trim on the post's own normal: the full bezel on the
      // centre's normal stood off the skin there as a proud slanted bar.
      const frameRoute = densify(roundedPolygon(GRILLE_CORNERS, [0, 0.03, 0.03, 0], 10).filter(([z]) => z >= 0), 0.01);
      // The opening's wall follows the exact outline (on the snapped cut edge the slanted posts shaded as ladder rungs).
      // Built from the back edge forward so its winding agrees with rim's normals (double-sided gloss shades the
      // other way round as a bright patch).
      addTo(groups, "glossBlack", rim(place(shell, "front", frameRoute), -0.032, 0, false));
      const onPost = ([z]: Point2) => z > GRILLE_HALF[0] - 0.03;
      const first = frameRoute.findIndex(onPost);
      const last = frameRoute.length - 1 - [...frameRoute].reverse().findIndex(onPost);
      const bezel = (run: Point2[], profile: Point2[], normalAt?: Vec3) => {
        const frame = place(shell, "front", run);
        const n = normalAt ?? frame[0]?.n;
        if (n && frame.length > 1) addMirrored(groups, "glossBlack", sweep(frame.map(({ p }) => ({ p, n })), profile, false));
      };
      const wide: Point2[] = [[-0.013, 0.0005], [0.013, 0.0005], [0.012, 0.003], [-0.012, 0.003]];
      bezel(frameRoute.slice(0, first + 1), wide);
      bezel(frameRoute.slice(last), wide);
      const postAt = at(shell, "front", [(GRILLE_HALF[0] + GRILLE_HALF[1]) / 2, (GRILLE_BOTTOM + GRILLE_TOP) / 2]);
      if (postAt) bezel(frameRoute.slice(first, last + 1), [[-0.010, 0.0005], [0.010, 0.0005], [0.009, 0.002], [-0.009, 0.002]], postAt.n);
      // Four blade louvres, straight across, each on one fixed normal (following the skin twisted their ends), stopping
      // inside the opening's wall (past it, the ends stood out over the paint where the post skin turns away).
      const blade: Point2[] = [[-0.008, -0.03], [-0.008, -0.002], [-0.006, 0.001], [0.006, 0.001], [0.008, -0.002], [0.008, -0.03]];
      for (const y of [0.606, 0.641, 0.676, 0.711]) {
        const half = grilleHalfWidth(y) - 0.016;
        const bar = place(shell, "front", Array.from({ length: 10 }, (_, i) => [(half * i) / 9, y] as Point2));
        const n = bar[0]?.n;
        if (n) addMirrored(groups, "glossBlack", sweep(bar.map(({ p }) => ({ p, n })), blade));
      }
      const starAt = at(shell, "front", [0, (GRILLE_TOP + GRILLE_BOTTOM) / 2]);
      // Star ring 0.15 m across, centred in the opening.
      if (starAt) for (const part of star(CLK_FRONT.starRing.diameter / 2, 0.005)) addTo(groups, "chrome", orient(part, starAt.p, starAt.n, 0.02));
      const roundel = at(shell, "top", [CLK_FRONT.bonnetRoundel.x, 0]);
      if (roundel) {
        const disc = new THREE.CylinderGeometry(CLK_FRONT.bonnetRoundel.diameter / 2, CLK_FRONT.bonnetRoundel.diameter / 2, 0.004, 24);
        disc.rotateX(Math.PI / 2);
        addTo(groups, "chrome", orient(disc, roundel.p, roundel.n, 0.001));
      }

      // AMG apron: three intakes with dark mesh inserts, fog lamps, a lower skirt, the plate plinth.
      put("matte", layer(trims.front, ["intakeSide", "intakeCentre"], () => -0.03));
      // Diagonal lattice of satin bars over the dark floor so the intakes read as mesh, not empty holes.
      for (const loop of [INTAKE_CENTRE, INTAKE_SIDE]) {
        for (const slope of [1, -1]) {
          for (let c = -0.4; c < 1.2; c += 0.04) {
            // Split where a bar crosses the fog lamp (grown by 8 mm), so the lens shows no cross-hatch.
            const lines: Point2[][] = [[]];
            for (let z = 0; z <= 0.76; z += 0.03) {
              const y = slope * (z - c) + 0.3;
              const onFog = ((z - FOG.z) / (FOG.rz + 0.008)) ** 2 + ((y - FOG.y) / (FOG.ry + 0.008)) ** 2 < 1;
              if (insideLoop(loop, z, y) && !onFog) lines[lines.length - 1].push([z, y]);
              else if (lines[lines.length - 1].length) lines.push([]);
            }
            for (const line of lines) if (line.length > 1) addMirrored(groups, "satin", ribbon(place(front, "front", line), 0.0035, -0.014));
          }
        }
      }
      addTo(groups, "matte", walls(trims.front, ["intakeSide", "intakeCentre"], -0.001, -0.03));
      // Fog lamps: a chrome bowl under a clear lens with a small bulb at its centre (a flat grey disc read as a cap).
      const fogDepth = (p: Vec3) => {
        const m = ((p[2] - FOG.z) / FOG.rz) ** 2 + ((p[1] - FOG.y) / FOG.ry) ** 2;
        return -0.006 - 0.018 * Math.max(0, 1 - m);
      };
      put("reflector", layer(trims.front, ["fog"], fogDepth, true));
      put("lensClear", layer(trims.front, ["fog"], () => 0.001));
      addTo(groups, "matte", walls(trims.front, ["fog"], 0.001, -0.006));
      const fogAt = at(front, "front", [FOG.z, FOG.y]);
      if (fogAt) addMirrored(groups, "fog", orient(new THREE.SphereGeometry(0.011, 12, 8).deleteAttribute("uv") as THREE.BufferGeometry, fogAt.p, fogAt.n, -0.016));
      addMirrored(groups, "matte", skirt(front, 0.17, 0.03));
      // Plate holder on the bumper face above the centre intake: slim gloss black, so it reads as a holder, not a bar.
      const plinthAt = onGrid(front, 0, 0.468);
      addTo(groups, "glossBlack", orient(new THREE.BoxGeometry(0.46, 0.1, 0.008).deleteAttribute("uv") as THREE.BufferGeometry, plinthAt.p, plinthAt.n, 0.004));
      // AMG apron lip: a thin blade along the bumper's bottom edge, standing proud of the intakes.
      const lipEnd = firstColumn(front, 0.236, (p) => p[2] >= 0.64);
      const lipPath = Array.from({ length: 28 }, (_, i) => onGrid(front, (lipEnd * i) / 27, 0.236));
      addMirrored(groups, "paint", sweep(lipPath, [[-0.005, -0.004], [0.004, -0.004], [0.006, 0.02], [0.002, 0.028], [-0.006, 0.024]]));

      // Rubbing strips: painted bead with a gloss black insert on the bumpers and along the flank.
      const bead: Point2[] = Array.from({ length: 7 }, (_, i) => {
        const a = -0.017 + (0.034 * i) / 6;
        return [a, 0.009 * Math.sqrt(Math.max(0, 1 - (a / 0.017) ** 2)) - 0.002] as Point2;
      });
      const rub = (points: Placed[]) => {
        if (points.length < 2) return;
        addMirrored(groups, "paint", sweep(points, bead));
        addMirrored(groups, "satin", ribbon(points, 0.008, 0.0105));
      };
      const frontStart = firstColumn(front, 0.465, (p) => p[2] >= 0.3);
      rub(Array.from({ length: 30 }, (_, i) => onGrid(front, lerp(frontStart, 0.955, i / 29), 0.465)));
      rub(place(shell, "side", Array.from({ length: 40 }, (_, i) => [lerp(ARCHES[0].x + ARCHES[0].rx + 0.03, ARCHES[1].x - ARCHES[1].rx - 0.03, i / 39), CLK_SIDE.rubbingStrip.y] as Point2)));
      rub(Array.from({ length: 30 }, (_, i) => onGrid(rear, lerp(0, 0.95, i / 29), CLK_REAR.rubbingStrip.y)));
      // Four parking sensors in the rear strip band: 16 mm satin discs.
      for (const z of [0.17, 0.5]) {
        const sensor = at(rear, "rear", [z, CLK_REAR.rubbingStrip.y]);
        if (!sensor) continue;
        const disc = new THREE.CylinderGeometry(0.008, 0.008, 0.003, 14);
        disc.deleteAttribute("uv");
        disc.rotateX(Math.PI / 2);
        addMirrored(groups, "satin", orient(disc, sensor.p, sensor.n, 0.0095));
      }

      // Arch lips: the cut edge rolled 22 mm inward.
      for (const arch of ARCHES) {
        const route = Array.from({ length: 33 }, (_, i) => {
          const a = Math.PI - (i / 32) * Math.PI;
          return [arch.x + (arch.rx + 0.002) * Math.cos(a), arch.y + (arch.ry + 0.002) * Math.sin(a)] as Point2;
        });
        // Behind the rear bumper joint the arch edge is on the bumper, not the shell; points on the shell's hem fold
        // there have no usable normal. Behind the joint's end the bumper is tried first, and points within 6 mm of
        // the joint are dropped, so the strip never hops between the two surfaces (it left a mark above the arch).
        const usable = ({ p, n }: Placed) => p[1] > Y_JOINT_FRONT - 0.2 && n[2] > 0.5;
        const jointEnd = CLK_GUIDES.joints.rearDescentEnd[0];
        const edge = route.flatMap((q) => {
          if (q[0] > jointEnd - 0.03 && Math.abs(q[1] - rearJointY(q[0])) < 0.006) return [];
          const onShell = place(shell, "side", [q]);
          const onBumper = place(rear, "side", [q]);
          const hit = (q[0] > jointEnd ? [...onBumper, ...onShell] : [...onShell, ...onBumper]).find(usable);
          return hit ? [hit] : [];
        });
        if (edge.length < 2) continue;
        const rows: Vec3[][] = [[], [], []];
        const rowNormals: Vec3[][] = [[], [], []];
        for (const { p, n } of edge) {
          const radial = new THREE.Vector2(p[0] - arch.x, p[1] - arch.y).normalize();
          const towardCentre: Vec3 = [-radial.x, -radial.y, 0];
          rows[0].push(p);
          rows[1].push(add(add(p, n, -0.007), towardCentre, 0.004));
          rows[2].push(add(add(p, n, -0.022), towardCentre, 0.005));
          rowNormals[0].push(n);
          rowNormals[1].push(towardCentre.map((c, k) => (c + n[k]) * 0.7) as Vec3);
          rowNormals[2].push(towardCentre);
        }
        addMirrored(groups, "paint", strip(rows, rowNormals));
      }

      // Mirrors, door handles.
      const mirror = CLK_SIDE.mirror;
      const pod = new THREE.SphereGeometry(1, 32, 20);
      pod.deleteAttribute("uv");
      const position = pod.getAttribute("position");
      // Rounded box (superellipsoid, exponent 4) with a flat underside and a flat glass face aft: the C209 housing,
      // a slim wedge, shallow fore and aft and thinner at the arm (inboard) than outboard, not a round pod.
      const wedge = (z: number) => lerp(0.7, 1, (z + 1) / 2);
      for (let i = 0; i < position.count; i += 1) {
        const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
        const k = (Math.abs(x) ** 4 + Math.abs(y) ** 4 + Math.abs(z) ** 4) ** (-1 / 4);
        position.setXYZ(i, Math.min(x * k, 0.45), Math.max(y * k, -0.75) * wedge(z * k), z * k);
      }
      pod.computeVertexNormals();
      const podSize = [0.075, 0.062, 0.1] as const;
      // Inboard, so the arm to the sail stays short.
      const podAt = [1.7, 0.995, 0.87] as const;
      pod.scale(...podSize);
      pod.translate(...podAt);
      addMirrored(groups, "paint", pod);
      const glass = new THREE.CircleGeometry(1, 24);
      glass.deleteAttribute("uv");
      glass.scale(0.9 * podSize[2], 0.9 * podSize[1], 1);
      glass.rotateY(Math.PI / 2);
      const glassPosition = glass.getAttribute("position");
      for (let i = 0; i < glassPosition.count; i += 1) {
        glassPosition.setY(i, glassPosition.getY(i) * wedge(glassPosition.getZ(i) / podSize[2]));
      }
      glass.translate(podAt[0] + podSize[0] * 0.45 + 0.001, podAt[1], podAt[2]);
      addMirrored(groups, "glass", glass);
      const stalk = new THREE.BoxGeometry(0.07, 0.035, 0.09);
      stalk.deleteAttribute("uv");
      stalk.translate(mirror.x - 0.03, 0.975, 0.815);
      addMirrored(groups, "paint", stalk);
      // Sail: the black triangular foot at the door glass's forward corner that the mirror arm grows from.
      const sailShape = new THREE.Shape([new THREE.Vector2(1.572, 0.946), new THREE.Vector2(1.72, 0.952), new THREE.Vector2(1.6, 1.035)]);
      const sail = new THREE.ExtrudeGeometry(sailShape, { depth: 0.045, bevelEnabled: false });
      sail.deleteAttribute("uv");
      sail.translate(0, 0, 0.75);
      addMirrored(groups, "glossBlack", sail);
      const handle = at(shell, "side", [CLK_SIDE.doorHandle.x, CLK_SIDE.doorHandle.y]);
      if (handle) {
        const grip = new THREE.BoxGeometry(0.165, 0.022, 0.018);
        grip.deleteAttribute("uv");
        addMirrored(groups, "glossBlack", orient(grip, handle.p, handle.n, 0.008));
        addMirrored(groups, "matte", ribbon(place(shell, "side", ellipse(CLK_SIDE.doorHandle.x, CLK_SIDE.doorHandle.y, 0.075, 0.022, 24)), 0.004, 0.002, true));
      }

      // Shut lines: bonnet round the lamps and grille, boot lid, fuel flap (car's right only).
      // Lifted 2 mm: thinner lifts z-fight with the paint and read as dotted stitching.
      const shut = (points: Placed[], closed = false) => addMirrored(groups, "matte", ribbon(points, 0.0035, 0.002, closed));
      shut(place(shell, "top", Array.from({ length: 24 }, (_, i) => {
        const x = lerp(0.45, 1.37, i / 23);
        return [x, lerp(0.705, 0.745, (x - 0.45) / 0.92)] as Point2;
      })));
      // Bonnet front edge: the upper arcs of the lamp outline only, hugging the lamp gasket (12 mm out it read as a
      // second cover outline round the inner lobe).
      const bonnetFront = LAMP.flatMap(([z, y]) => {
        const lobe = lobes.reduce((best, l) => (lobeMetric(l, z, y) < lobeMetric(best, z, y) ? l : best));
        const d = Math.hypot(z - lobe.z, y - lobe.y) || 1;
        if (y <= lobe.y || z >= 0.79) return [];
        return [[z + ((z - lobe.z) / d) * 0.007, y + ((y - lobe.y) / d) * 0.007] as Point2];
      });
      bonnetFront.sort((a, b) => b[0] - a[0]);
      shut(place(shell, "front", [...bonnetFront, [0.444, 0.6], [0.44, 0.575]]));
      // The lid's side shut lines turn in with the deck's plan rounding over the last 10 cm, staying on the lid.
      shut(place(shell, "top", Array.from({ length: 16 }, (_, i) => {
        const x = lerp(4.08, CLK_GUIDES.shellEnd, i / 15);
        return [x, 0.585 - 0.075 * smooth(4.42, CLK_GUIDES.shellEnd, x)] as Point2;
      })));
      shut(place(shell, "top", Array.from({ length: 12 }, (_, i) => [4.075, (0.585 * i) / 11] as Point2)));
      // Boot lid: up the inboard edge of each lamp, then a shallow smile across under the plate.
      const lid = densify(chaikin([[0.52, 0.975], [0.545, 0.93], [0.42, 0.7], [0.36, 0.64], [0.26, 0.608], [0.12, 0.6], [0, 0.6]], 3, false), 0.01, false);
      // The smile dips below the bumper joint, so its lower part is drawn on the bumper's upper roll.
      shut([...place(cap, "tail", lid.filter(([, y]) => y >= Y_JOINT_REAR)), ...place(rear, "tail", lid.filter(([, y]) => y < Y_JOINT_REAR))]);
      const flap = ribbon(place(shell, "side", roundedPolygon([[3.61, 0.79], [3.81, 0.79], [3.81, 0.92], [3.61, 0.92]], 0.02)), 0.0035, 0.002, true);
      if (flap) addTo(groups, "matte", flipZ(flap));

      // Tail: red lens drawn from its outline round the tail (no snapped cut, so no stepped edge), a hairpin clear band,
      // a gloss black gasket, plate recess, boot strip, star, third brake light.
      const tail = sectionMap("tail");
      const lampRange: [number, number] = [Math.min(...TAIL_LAMP.map(([, y]) => y)), Math.max(...TAIL_LAMP.map(([, y]) => y))];
      // Flush: a lens standing 6 mm proud with heavily relaxed normals shaded as a pillow.
      const lensLift = (s: number) => 0.002 + 0.001 * Math.sin(Math.PI * s);
      const lens = chartPatch(tail, lampRange, (y) => loopSpan(TAIL_LAMP, y), 16, 52, (_a, _y, s) => lensLift(s), true, 8);
      if (lens) {
        addTo(groups, "tailRed", lens.geometry);
        addTo(groups, "glossBlack", rim(lens.boundary.map(({ p, n }) => ({ p: add(p, n, -0.003), n })), 0, 0.0035));
      }
      // Bands sit flush in the lens: the lens lift at the same point plus 2 mm (closer, the two grids z-fought).
      const bandRange: [number, number] = [Math.min(...TAIL_BAND.map(([, y]) => y)), Math.max(...TAIL_BAND.map(([, y]) => y))];
      const band = chartPatch(tail, bandRange, (b) => loopSpan(TAIL_BAND, b), 20, 34, (a, b) => {
        const span = loopSpan(TAIL_LAMP, b);
        return 0.002 + (span ? lensLift(Math.min(Math.max((a - span[0]) / (span[1] - span[0]), 0), 1)) : 0.003);
      }, true, 24);
      if (band) addTo(groups, "tailClear", band.geometry);
      // Plate recess: floor and walls drawn from the exact outline; the gasket hides the snapped hole edge.
      const plateRange: [number, number] = [Math.min(...PLATE.map(([, y]) => y)), Math.max(...PLATE.map(([, y]) => y))];
      const recess = chartPatch(tail, plateRange, (y) => {
        const span = loopSpan(PLATE, y);
        return span && [0, span[1]];
      }, 10, 14, () => -0.016);
      if (recess) {
        addTo(groups, "paint", recess.geometry);
        addTo(groups, "matte", rim(recess.boundary.filter(({ p }) => p[2] > 0.001), 0, 0.016, false));
      }
      addMirrored(groups, "glossBlack", ribbon(place(cap, "tail", PLATE.filter(([a]) => a >= 0)), 0.01, 0.0015));
      // Boot handle bar over the plate; tall enough to cover the snapped top edge of the plate hole.
      addMirrored(groups, "glossBlack", ribbon(place(cap, "tail", Array.from({ length: 24 }, (_, i) => [(0.3 * i) / 23, 0.852] as Point2)), 0.026, 0.003));
      const rearStar = at(cap, "tail", [0, CLK_REAR.star.y]);
      if (rearStar) for (const part of star(0.0425, 0.004)) addTo(groups, "chrome", orient(part, rearStar.p, rearStar.n, 0.003));
      const stop = at(cap, "tail", [0, CLK_REAR.stopLamp.y]);
      if (stop) addTo(groups, "tailRed", orient(new THREE.BoxGeometry(CLK_REAR.stopLamp.halfWidth * 2, 0.012, 0.008).deleteAttribute("uv") as THREE.BufferGeometry, stop.p, stop.n, 0.002));

      // Rear valance (recessed dark band) and the quad oval tips.
      put("insert", layer(trims.rear, ["valance"], () => -CLK_REAR.valance.depth));
      addTo(groups, "matte", walls(trims.rear, ["valance"], 0, -CLK_REAR.valance.depth));
      // Gloss black lip along the valance's lower edge between the tip pairs.
      const lipInner = TIPS.pairZ - TIPS.spacing / 2 - TIPS.rz - 0.02;
      const valanceLip = place(rear, "rear", Array.from({ length: 16 }, (_, i) => [(lipInner * i) / 15, VALANCE_BOTTOM + 0.012] as Point2));
      addMirrored(groups, "glossBlack", sweep(valanceLip.map(({ p, n }) => ({ p: add(p, n, -CLK_REAR.valance.depth), n })), [[-0.008, 0], [0.008, 0], [0.008, 0.012], [-0.008, 0.016]]));
      for (const dz of [-TIPS.spacing / 2, TIPS.spacing / 2]) {
        const z = TIPS.pairZ + dz;
        const shellTip = new THREE.LatheGeometry([[1, -0.16], [1, -0.006], [0.985, 0], [0.9, 0], [0.89, -0.004]].map(([r, h]) => new THREE.Vector2(r, h)), 24);
        const inside = new THREE.LatheGeometry([[0.89, -0.004], [0.89, -0.07], [0.01, -0.07]].map(([r, h]) => new THREE.Vector2(r, h)), 24);
        for (const [geometry, key] of [[shellTip, "chrome"], [inside, "matte"]] as const) {
          geometry.deleteAttribute("uv");
          geometry.rotateZ(-Math.PI / 2); // lathe axis y -> +x (aft)
          geometry.scale(1, TIPS.ry, TIPS.rz);
          geometry.rotateZ(deg(-3));
          geometry.translate(TIPS.endX, TIPS.y, z);
          addMirrored(groups, key, geometry);
        }
      }

      // Badges: chrome "CLK 55" on the car's left of the boot, "AMG" on its right, from one canvas texture.
      const meshes: THREE.Mesh[] = [];
      const textures: THREE.Texture[] = [];
      const badgeAt = at(cap, "tail", [CLK_REAR.badgeLeft.z, CLK_REAR.badgeLeft.y]);
      if (typeof document !== "undefined" && badgeAt) {
        const canvas = document.createElement("canvas");
        canvas.width = 512;
        canvas.height = 96;
        const context = canvas.getContext("2d");
        if (context) {
          context.fillStyle = "#fff";
          context.textBaseline = "alphabetic";
          // Each badge is stretched to fill its half of the canvas; 64 px type has about 46 px capitals, 27 mm on the
          // 0.058 m plate. "AMG" carries its slashes on the left.
          const fit = (text: string, font: string, left: number, width: number) => {
            context.font = font;
            const measured = context.measureText(text).width;
            context.save();
            context.translate(left, 72);
            context.scale(width / measured, 1);
            context.fillText(text, 0, 0);
            context.restore();
          };
          // "CLK 55" is upright, wide and thin-stroked on the car; "AMG" keeps its italic.
          context.letterSpacing = "8px";
          fit("CLK 55", "500 64px Arial, Helvetica, sans-serif", 4, 248);
          context.letterSpacing = "0px";
          for (let i = 0; i < 4; i += 1) {
            const x = 262 + i * 15;
            context.beginPath();
            context.moveTo(x, 72);
            context.lineTo(x + 8, 72);
            context.lineTo(x + 26, 26);
            context.lineTo(x + 18, 26);
            context.closePath();
            context.fill();
          }
          fit("AMG", "italic 700 64px Arial, Helvetica, sans-serif", 330, 178);
          const texture = new THREE.CanvasTexture(canvas);
          texture.colorSpace = THREE.SRGBColorSpace;
          textures.push(texture);
          // "CLK 55" about 0.19 m wide, "AMG" with its slashes about 0.25 m (rear photo, star as the ruler).
          const plates = [
            { p: badgeAt.p, n: badgeAt.n, u: [0, 0.5], width: 0.19 },
            { p: [badgeAt.p[0], badgeAt.p[1], -badgeAt.p[2]] as Vec3, n: [badgeAt.n[0], badgeAt.n[1], -badgeAt.n[2]] as Vec3, u: [0.5, 1], width: 0.25 },
          ].map(({ p, n, u, width }) => {
            const plane = new THREE.PlaneGeometry(width, 0.058);
            const uv = plane.getAttribute("uv");
            for (let i = 0; i < uv.count; i += 1) uv.setX(i, lerp(u[0], u[1], uv.getX(i)));
            return orient(plane, p, n, 0.0015);
          });
          const geometry = new THREE.BufferGeometry();
          const merged = [plates[0], plates[1]];
          const attributes = ["position", "normal", "uv"] as const;
          for (const name of attributes) {
            const arrays = merged.map((plane) => Array.from(plane.getAttribute(name).array as ArrayLike<number>));
            geometry.setAttribute(name, new THREE.Float32BufferAttribute(arrays.flat(), name === "uv" ? 2 : 3));
          }
          const count = plates[0].getAttribute("position").count;
          geometry.setIndex([...Array.from(plates[0].index!.array), ...Array.from(plates[1].index!.array).map((i) => i + count)]);
          merged.forEach((plane) => plane.dispose());
          const material = new THREE.MeshStandardMaterial({ color: "#e8ecef", map: texture, metalness: 1, roughness: 0.15, transparent: true, alphaTest: 0.3 });
          meshes.push(new THREE.Mesh(geometry, material));
        }
      }

      // Number plates: Dad's registration on a standard 520 x 111 mm plate, white front, yellow rear.
      if (typeof document !== "undefined") {
        const plateMaterial = (background: string) => {
          const canvas = document.createElement("canvas");
          const scale = 3; // px per mm
          canvas.width = 520 * scale;
          canvas.height = 111 * scale;
          const context = canvas.getContext("2d");
          if (!context) return null;
          context.scale(scale, scale);
          context.fillStyle = background;
          context.beginPath();
          context.roundRect(0, 0, 520, 111, 5);
          context.fill();
          drawRegistration(context);
          const texture = new THREE.CanvasTexture(canvas);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = 8; // read at three-quarter angles
          textures.push(texture);
          return new THREE.MeshStandardMaterial({ map: texture, metalness: 0, roughness: 0.45, alphaTest: 0.5 });
        };
        // Front: flat on the gloss black holder, 1.5 mm proud of its face; a standard plate overhangs it a little.
        const frontPlate = plateMaterial("#f4f4f1");
        if (frontPlate) meshes.push(new THREE.Mesh(orient(new THREE.PlaneGeometry(0.52, 0.111), plinthAt.p, plinthAt.n, 0.0095), frontPlate));
        // Rear: bent to the recess floor's curve, 2 mm proud of it, centred in the opening the handle bar leaves.
        const rearPlate = plateMaterial("#f7d117");
        if (rearPlate) {
          const surface = (a: number, y: number) => {
            const p = tail(Math.abs(a), y);
            return new THREE.Vector3(p[0], p[1], Math.sign(a) * p[2]);
          };
          const plane = new THREE.PlaneGeometry(0.52, 0.111, 24, 4);
          const position = plane.getAttribute("position");
          const normals = plane.getAttribute("normal");
          for (let i = 0; i < position.count; i += 1) {
            // Plane x runs to the viewer's right from behind, the car's right (-z), so a = -x.
            const a = -position.getX(i);
            const y = 0.765 + position.getY(i);
            const p = surface(a, y);
            const n = surface(a - 0.005, y).sub(surface(a + 0.005, y)).cross(surface(a, y + 0.005).sub(surface(a, y - 0.005))).normalize();
            if (n.dot(p.clone().sub(new THREE.Vector3(2.3, 0.55, 0))) < 0) n.negate();
            p.addScaledVector(n, -0.014);
            position.setXYZ(i, p.x, p.y, p.z);
            normals.setXYZ(i, n.x, n.y, n.z);
          }
          meshes.push(new THREE.Mesh(plane, rearPlate));
        }
      }

      return {
        groups,
        meshes,
        textures,
        headlampAnchors,
        setLights(on: boolean) { void on; },
      };
    },
  };
}

// Registration in DVLA layout, in mm on the 520 x 111 plate: 79 x 50 mm characters, 14 mm stroke, 11 mm between
// characters, 33 mm between the groups, the whole line centred. Glyphs are centrelines in a 50 x 79 cell (y down),
// stroked 14 mm with mitred corners and clipped to the cell, for the Charles Wright 2001 look without a font.
const REGISTRATION = "M666 NRB";
const GLYPHS: Record<string, (c: CanvasRenderingContext2D) => void> = {
  M: (c) => {
    c.moveTo(7, 90);
    c.lineTo(7, 7);
    c.lineTo(25, 48);
    c.lineTo(43, 7);
    c.lineTo(43, 90);
  },
  N: (c) => {
    c.moveTo(7, 90);
    c.lineTo(7, 7);
    c.lineTo(43, 72);
    c.lineTo(43, -10);
  },
  "6": (c) => {
    c.moveTo(7, 54);
    c.lineTo(7, 25);
    c.arc(25, 25, 18, Math.PI, (Math.PI * 11) / 6);
    c.roundRect(7, 36, 36, 36, 16);
  },
  R: (c) => {
    c.moveTo(7, -10);
    c.lineTo(7, 90);
    c.moveTo(7, 7);
    c.arcTo(43, 7, 43, 42, 15);
    c.arcTo(43, 42, 7, 42, 15);
    c.lineTo(7, 42);
    c.moveTo(24, 42);
    c.lineTo(46, 86);
  },
  B: (c) => {
    c.moveTo(7, -10);
    c.lineTo(7, 90);
    c.moveTo(7, 7);
    c.arcTo(41, 7, 41, 38.5, 13);
    c.arcTo(41, 38.5, 7, 38.5, 13);
    c.lineTo(7, 38.5);
    c.moveTo(7, 38.5);
    c.arcTo(43, 38.5, 43, 72, 14);
    c.arcTo(43, 72, 7, 72, 14);
    c.lineTo(7, 72);
  },
};

function drawRegistration(c: CanvasRenderingContext2D) {
  c.strokeStyle = "#111";
  c.lineWidth = 14;
  c.lineJoin = "miter";
  c.miterLimit = 10;
  c.lineCap = "butt";
  let x = (520 - (7 * 50 + 5 * 11 + 33)) / 2;
  for (const character of REGISTRATION) {
    if (character === " ") {
      x += 33 - 11;
      continue;
    }
    c.save();
    c.translate(x, (111 - 79) / 2);
    c.beginPath();
    c.rect(0, 0, 50, 79);
    c.clip();
    c.beginPath();
    GLYPHS[character](c);
    c.stroke();
    c.restore();
    x += 50 + 11;
  }
}

/** First grid column (u) on row v whose point passes the test. */
function firstColumn(grid: Grid, v: number, test: (p: Vec3) => boolean) {
  for (let u = 0; u <= 1; u += 0.005) if (test(grid.surface(u, v))) return u;
  return 0;
}

/** Dark skirt hanging from a bumper's bottom row down to y, stepped in by `inset` along x. */
function skirt(grid: Grid, y: number, inset: number) {
  const top: Vec3[] = [];
  const bottom: Vec3[] = [];
  for (let i = 0; i < grid.nu; i += 1) {
    const p = vertex(grid, i * grid.nv);
    top.push([p[0], p[1] + 0.002, p[2]]);
    bottom.push([p[0] + inset, y, p[2] * 0.98]);
  }
  const up: Vec3 = [0, 0, 1];
  return strip([top, bottom], [top.map(() => up), bottom.map(() => up)]);
}
