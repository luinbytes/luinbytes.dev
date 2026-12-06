import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Procedural Spa-Francorchamps backdrop for the /dad CLK: the car is parked in the compression at the foot of
// Eau Rouge, facing back down toward La Source, with the track climbing left then right up the Raidillon behind it.
// No photos, HDRIs or downloaded assets: every mesh, colour and texture is generated here.
//
// World frame matches car-scene.ts: car centred on the origin, nose down +X, y up. The racing direction runs
// toward -X, so `ds` (distance past the car along the racing line) grows up the hill and "right" is the driver's
// right. Colours are linear (the renderer's working space).
//
// Draw calls: sky, terrain (grid + track-following banks), forest (one InstancedMesh) and the lit track (tarmac,
// lines, run-off, kerbs, armco and tyre walls). Sky, terrain and forest are unlit with the overcast light baked
// into vertex colours, so they look the same in the PMREM environment and on screen; the track is lit so the
// headlights reach the tarmac.

export type SpaBackdrop = {
  /** Unlit sky, terrain and forest for PMREMGenerator.fromScene (render it before attach()). */
  environment: THREE.Scene;
  envPosition: THREE.Vector3;
  /** Camera and PMREM far plane that holds the sky dome. */
  far: number;
  buildMs: number;
  /** Moves the backdrop into the viewer scene, adds the haze and binds the env map to the lit track. */
  attach(scene: THREE.Scene, envMap: THREE.Texture): void;
  /** Textures and instance buffers; geometries and materials go with the scene traversal in car-scene. */
  dispose(): void;
};

const rgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b);
const smooth = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;

const SKY_ZENITH = rgb(0.86, 0.88, 0.91);
const HAZE = rgb(0.52, 0.56, 0.6);
const FOG_DENSITY = 0.0026;
const SKY_RADIUS = 900;
const FAR = 2000;

const TARMAC = rgb(0.075, 0.077, 0.082);
const RUNOFF = rgb(0.11, 0.112, 0.115);
const GRAVEL = rgb(0.3, 0.26, 0.19);
const LINE = rgb(0.72, 0.72, 0.7);
const KERB_RED = rgb(0.5, 0.025, 0.03);
const KERB_WHITE = rgb(0.74, 0.74, 0.72);
const STEEL_LIGHT = rgb(0.5, 0.52, 0.55);
const STEEL_DARK = rgb(0.16, 0.17, 0.18);
const TYRE = rgb(0.02, 0.02, 0.022);
const BELT_RED = rgb(0.45, 0.03, 0.035);
const GRASS = rgb(0.05, 0.075, 0.03);
const UNDERGROWTH = rgb(0.02, 0.03, 0.017);
const FAR_FOREST = rgb(0.018, 0.028, 0.02);

const HALF_TRACK = 6.1; // tarmac half width inside the white lines
const LINE_WIDTH = 0.22;
const KERB = [6.45, 7.6] as const;
const VERGE = 3.5; // grass strip between run-off and barrier

/** Racing line from beyond La Source (+X) through the compression (origin) up the Raidillon to Kemmel (-X). */
const CONTROL: [number, number, number][] = [
  [430, 27, -72], [300, 19, -42], [190, 12, -18], [100, 5.5, -4], [30, 0.7, 0], [0, 0, 0], [-24, 0.7, 0],
  [-44, 3.6, 9], [-60, 8.5, 25], [-78, 14.5, 40], [-102, 20, 48], [-130, 24.5, 43], [-166, 27.5, 29],
  [-225, 30, 7], [-310, 33, -24], [-430, 36, -64],
];

/** Kerbs: side (+1 right, -1 left) and the ds range they span. */
const KERBS: [number, number, number][] = [
  [1, -20, 22], // compression, outside
  [-1, 22, 60], // Eau Rouge left, apex
  [1, 38, 78], // Eau Rouge exit, outside
  [1, 84, 128], // Raidillon right, apex
  [-1, 110, 162], // Raidillon exit, outside
];
/** Tyre walls in front of the armco on the outside of each corner. */
const TYRE_WALLS: [number, number, number][] = [
  [1, 6, 80],
  [-1, 72, 175],
];

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(i: number, j: number) {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, z: number) {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const u = x - i;
  const v = z - j;
  const a = hash(i, j);
  const b = hash(i + 1, j);
  const c = hash(i, j + 1);
  const d = hash(i + 1, j + 1);
  const su = u * u * (3 - 2 * u);
  const sv = v * v * (3 - 2 * v);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}

/** Fractal noise, roughly 0..1 with a mean near 0.47. */
function fbm(x: number, z: number) {
  let sum = 0;
  let amplitude = 0.5;
  for (let octave = 0; octave < 4; octave += 1) {
    sum += amplitude * noise(x, z);
    x = x * 2.03 + 17.1;
    z = z * 2.03 + 5.3;
    amplitude *= 0.5;
  }
  return sum / 0.9375;
}

const bump = (ds: number, from: number, to: number, ramp = 10) => smooth(ds, from - ramp, from) * (1 - smooth(ds, to, to + ramp));

/** Distance from the centreline to the far edge of the run-off on one side. */
function runoff(ds: number, side: number) {
  return side > 0 ? 11 + 5 * bump(ds, 10, 72) : 11 + 8 * bump(ds, 70, 165);
}

type Sample = { ds: number; s: number; p: THREE.Vector3; t: THREE.Vector3; r: THREE.Vector3; turn: number };

function buildTrack() {
  const curve = new THREE.CatmullRomCurve3(CONTROL.map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, "centripetal");
  curve.arcLengthDivisions = 3000;
  const length = curve.getLength();
  // Arc length at the car: coarse scan, then a fine one round the best hit.
  const probe = new THREE.Vector3();
  let sCar = 0;
  for (const [span, steps] of [[length, 2000], [2, 200]]) {
    let best = Infinity;
    const from = span === length ? 0 : sCar - span / 2;
    for (let i = 0; i <= steps; i += 1) {
      const s = THREE.MathUtils.clamp(from + (span * i) / steps, 0, length);
      const d = curve.getPointAt(s / length, probe).lengthSq();
      if (d < best) [best, sCar] = [d, s];
    }
  }
  const at = (ds: number): Sample => {
    const s = THREE.MathUtils.clamp(sCar + ds, 0, length);
    const p = curve.getPointAt(s / length);
    const t = curve.getTangentAt(s / length).setY(0).normalize();
    return { ds, s, p, t, r: new THREE.Vector3(-t.z, 0, t.x), turn: 0 };
  };
  // Dense near the car, coarser toward the ends (which disappear into the haze).
  const samples: Sample[] = [];
  for (let ds = -sCar; ds < length - sCar; ds += THREE.MathUtils.clamp(1.6 + 0.035 * Math.abs(ds), 1.6, 12)) samples.push(at(ds));
  samples.push(at(length - sCar));
  samples.forEach((sample, i) => {
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(samples.length - 1, i + 1)];
    // Positive when the line bends right (toward r).
    sample.turn = b.t.clone().sub(a.t).dot(sample.r) / Math.max(b.s - a.s, 1e-3);
  });
  return { samples, at };
}

type Track = ReturnType<typeof buildTrack>;

/** Nearest point on the centreline (distance, lateral side and ds) plus a smooth distance-weighted track height. */
function makeField(track: Track) {
  // About one sample per 8 m is plenty for the ground; keeps the build fast on phones.
  const samples = track.samples.filter((sample, i, all) => i === 0 || i === all.length - 1 || Math.floor(sample.ds / 8) !== Math.floor(all[i - 1].ds / 8));
  const n = samples.length;
  const px = Float64Array.from(samples, (sample) => sample.p.x);
  const pz = Float64Array.from(samples, (sample) => sample.p.z);
  const py = Float64Array.from(samples, (sample) => sample.p.y);
  return (x: number, z: number) => {
    let best = Infinity;
    let side = 1;
    let ds = 0;
    let weights = 0;
    let heights = 0;
    for (let i = 0; i < n; i += 1) {
      const dx = x - px[i];
      const dz = z - pz[i];
      const d2 = dx * dx + dz * dz;
      const w = 1 / ((d2 + 400) * (d2 + 400));
      weights += w;
      heights += w * py[i];
      if (i + 1 === n) break;
      const ex = px[i + 1] - px[i];
      const ez = pz[i + 1] - pz[i];
      const k = THREE.MathUtils.clamp((dx * ex + dz * ez) / (ex * ex + ez * ez), 0, 1);
      const qx = dx - ex * k;
      const qz = dz - ez * k;
      const q2 = qx * qx + qz * qz;
      if (q2 < best) {
        best = q2;
        side = qx * samples[i].r.x + qz * samples[i].r.z >= 0 ? 1 : -1;
        ds = lerp(samples[i].ds, samples[i + 1].ds, k);
      }
    }
    return { d: Math.sqrt(best), side, ds, h: heights / weights };
  };
}

type Field = ReturnType<typeof makeField>;

/** Ground height: flat corridor, banks rising off the barriers, rolling forest, then the high Ardennes ridges. */
function surface(field: Field, x: number, z: number, f = field(x, z)) {
  const e = Math.max(0, f.d - runoff(f.ds, f.side) - VERGE - 1);
  const r = Math.hypot(x, z);
  // Open grass on the inside of the Eau Rouge left, so the climb shows over it from the opening view.
  const bank = 1 - 0.85 * (f.side < 0 ? bump(f.ds, -30, 90, 20) : 0) * (1 - smooth(e, 40, 90));
  return (
    f.h +
    bank * (5 * (1 - Math.exp(-e / 16)) + 0.05 * e + (fbm(x / 90, z / 90) - 0.47) * 8 * Math.min(1, e / 50)) +
    smooth(r, 220, 620) * (10 + 70 * fbm(x / 320 + 7, z / 320 + 3))
  );
}

/** Non-indexed triangle soup with per-vertex colours (and uvs for the lit track). */
class Soup {
  positions: number[] = [];
  colors: number[] = [];
  uvs: number[] = [];
  vertex(p: THREE.Vector3, color: THREE.Color, u = 0, v = 0) {
    this.positions.push(p.x, p.y, p.z);
    this.colors.push(color.r, color.g, color.b);
    this.uvs.push(u, v);
  }
  /** Quad a-b-c-d, counter-clockwise seen from its front. */
  quad(points: THREE.Vector3[], colors: THREE.Color[] | THREE.Color, uvs?: number[][]) {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const color = colors instanceof THREE.Color ? colors : colors[i];
      this.vertex(points[i], color, uvs?.[i][0], uvs?.[i][1]);
    }
  }
  geometry(withUv: boolean) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    if (withUv) geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.computeVertexNormals();
    return geometry;
  }
}

const at = (sample: Sample, offset: number, lift = 0) =>
  sample.p.clone().addScaledVector(sample.r, offset).add(new THREE.Vector3(0, lift, 0));

/** Soft overcast light baked into unlit colours: brighter on faces toward the sky. */
const LIGHT = new THREE.Vector3(0.3, 1, 0.25).normalize();
function bakeShade(geometry: THREE.BufferGeometry, ambient = 0.5) {
  const normal = geometry.getAttribute("normal");
  const color = geometry.getAttribute("color");
  for (let i = 0; i < color.count; i += 1) {
    const n = new THREE.Vector3().fromBufferAttribute(normal, i);
    const shade = ambient + (1 - ambient) * Math.max(0, n.dot(LIGHT));
    color.setXYZ(i, color.getX(i) * shade, color.getY(i) * shade, color.getZ(i) * shade);
  }
  geometry.deleteAttribute("normal");
}

function buildSky() {
  const geometry = new THREE.SphereGeometry(SKY_RADIUS, 32, 12);
  const position = geometry.getAttribute("position");
  const colors: number[] = [];
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i) / SKY_RADIUS;
    const y = position.getY(i) / SKY_RADIUS;
    const z = position.getZ(i) / SKY_RADIUS;
    const up = Math.max(0, y);
    color.copy(HAZE).lerp(SKY_ZENITH, Math.pow(smooth(up, 0, 0.75), 0.7));
    // Broad, soft cloud base.
    color.multiplyScalar(y < 0 ? 0.92 : 0.93 + 0.14 * fbm(x * 2.5 + 3, z * 2.5 + 9 + y));
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.deleteAttribute("normal");
  geometry.deleteAttribute("uv");
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return mesh;
}

/** Grid terrain (spacing grows away from the car) plus exact banks that follow the track edge. */
function buildTerrain(track: Track, field: Field) {
  // Grid: 2 m spacing at the car, ~15 m at 100 m, out to the ridges at ~570 m.
  const N = 28;
  const k = 0.13;
  const a = 15.4;
  const coord = (i: number) => Math.sign(i) * a * (Math.exp(k * Math.abs(i)) - 1);
  const size = 2 * N + 1;
  const positions: number[] = [];
  const colors: number[] = [];
  const color = new THREE.Color();
  for (let j = -N; j <= N; j += 1) {
    for (let i = -N; i <= N; i += 1) {
      const x = coord(i);
      const z = coord(j);
      const f = field(x, z);
      // Sunk under the track and the exact banks near it, so coarse grid triangles never poke through them.
      const margin = 3.5 * (1 - smooth(f.d, 55, 90));
      positions.push(x, surface(field, x, z, f) - margin, z);
      const r = Math.hypot(x, z);
      if (f.d < 9) color.copy(TARMAC);
      else color.copy(UNDERGROWTH).lerp(FAR_FOREST, smooth(r, 150, 400)).multiplyScalar(0.8 + 0.4 * fbm(x / 40, z / 40));
      colors.push(color.r, color.g, color.b);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < size - 1; j += 1) {
    for (let i = 0; i < size - 1; i += 1) {
      const p = j * size + i;
      index.push(p, p + size, p + 1, p + 1, p + size, p + size + 1);
    }
  }
  let grid = new THREE.BufferGeometry();
  grid.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  grid.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  grid.setIndex(index);
  grid.computeVertexNormals();
  bakeShade(grid, 0.45);
  grid = grid.toNonIndexed();

  // Banks: grass verge from the run-off edge to the barrier, then the slope rising into the forest.
  const banks = new Soup();
  const columns = [0, 3, 8, 16, 28, 48];
  const { samples } = track;
  for (const side of [1, -1]) {
    const rows = samples.map((sample) => {
      const edge = runoff(sample.ds, side);
      const barrier = edge + VERGE;
      // Keep the inside of a bend from folding over itself.
      const reach = sample.turn * side > 0 ? Math.min(barrier + 48, 0.85 / Math.abs(sample.turn)) : barrier + 48;
      const offsets = [edge, ...columns.map((c) => Math.min(barrier + c, Math.max(reach, barrier + 2)))];
      return offsets.map((offset, c) => {
        const point = at(sample, side * offset);
        if (c > 1) point.y = surface(field, point.x, point.z);
        const mottle = 0.75 + 0.5 * fbm(point.x / 14, point.z / 14);
        const tint = c < 2 ? GRASS.clone() : c === 2 ? GRASS.clone().lerp(UNDERGROWTH, 0.6) : UNDERGROWTH.clone();
        return { point, tint: tint.multiplyScalar(mottle) };
      });
    });
    for (let i = 0; i + 1 < rows.length; i += 1) {
      for (let c = 0; c + 1 < rows[i].length; c += 1) {
        const [p0, p1, p2, p3] = [rows[i][c], rows[i][c + 1], rows[i + 1][c + 1], rows[i + 1][c]];
        const quad = side > 0 ? [p0, p1, p2, p3] : [p0, p3, p2, p1];
        banks.quad(quad.map((q) => q.point), quad.map((q) => q.tint));
      }
    }
  }
  const bankGeometry = banks.geometry(false);
  bakeShade(bankGeometry, 0.45);
  const merged = mergeGeometries([grid, bankGeometry], false);
  grid.dispose();
  bankGeometry.dispose();
  return new THREE.Mesh(merged, new THREE.MeshBasicMaterial({ vertexColors: true }));
}

/** Spruce: two stacked five-sided cones (10 triangles), unit height, darker toward the base. */
function treeGeometry() {
  const soup = new Soup();
  const tier = (base: number, top: number, radius: number) => {
    const apex = new THREE.Vector3(0, top, 0);
    for (let i = 0; i < 5; i += 1) {
      const a0 = (i / 5) * Math.PI * 2;
      const a1 = ((i + 1) / 5) * Math.PI * 2;
      const p0 = new THREE.Vector3(Math.cos(a0) * radius, base, Math.sin(a0) * radius);
      const p1 = new THREE.Vector3(Math.cos(a1) * radius, base, Math.sin(a1) * radius);
      const face = new THREE.Vector3(Math.cos((a0 + a1) / 2), 0.4, Math.sin((a0 + a1) / 2)).normalize();
      const shade = 0.55 + 0.45 * Math.max(0, face.dot(LIGHT));
      const dark = new THREE.Color().setScalar(0.5 * shade);
      const light = new THREE.Color().setScalar(1.05 * shade);
      soup.vertex(p1, dark);
      soup.vertex(p0, dark);
      soup.vertex(apex, light);
    }
  };
  tier(0.1, 0.74, 0.26);
  tier(0.44, 1, 0.18);
  const geometry = soup.geometry(false);
  geometry.deleteAttribute("normal");
  return geometry;
}

function buildForest(track: Track, field: Field) {
  const rand = random(20030419);
  const matrices: THREE.Matrix4[] = [];
  const tints: THREE.Color[] = [];
  const { samples } = track;
  const near = samples.filter((sample) => sample.ds > -260 && sample.ds < 330);
  const place = (x: number, z: number) => {
    const f = field(x, z);
    // The forest edge stands back round the car, so close views keep some grass bank under the trees.
    if (f.d < runoff(f.ds, f.side) + VERGE + 5 + 14 * (1 - smooth(Math.abs(f.ds), 120, 200))) return;
    if (f.side < 0 && f.ds > -30 && f.ds < 90 && f.d < 34) return; // the open grass inside Eau Rouge
    // Clearings: the forest is dense but not uniform.
    if (fbm(x / 70 + 40, z / 70) < 0.33) return;
    const height = 15 + 14 * rand();
    const width = height * (0.7 + 0.3 * rand());
    const y = surface(field, x, z, f) - 0.8;
    matrices.push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * Math.PI * 2),
        new THREE.Vector3(width, height, width),
      ),
    );
    const tint = rand() < 0.08 ? rgb(0.04, 0.05, 0.025) : rgb(0.016, 0.028, 0.017);
    tints.push(tint.multiplyScalar(0.75 + 0.5 * rand()));
  };
  // Lining the track, thickest just behind the barriers.
  for (let i = 0; i < 1300; i += 1) {
    const sample = near[Math.floor(rand() * near.length)];
    const side = rand() < 0.5 ? -1 : 1;
    const offset = runoff(sample.ds, side) + VERGE + 4 + 90 * Math.pow(rand(), 1.3);
    const point = at(sample, side * offset).addScaledVector(sample.t, (rand() - 0.5) * 8);
    place(point.x, point.z);
  }
  // Spread over the slopes further out.
  for (let i = 0; i < 400; i += 1) {
    const angle = rand() * Math.PI * 2;
    const radius = 80 + 340 * Math.sqrt(rand());
    place(Math.cos(angle) * radius, Math.sin(angle) * radius);
  }
  const forest = new THREE.InstancedMesh(treeGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }), matrices.length);
  matrices.forEach((matrix, i) => {
    forest.setMatrixAt(i, matrix);
    forest.setColorAt(i, tints[i]);
  });
  forest.frustumCulled = false;
  return forest;
}

/** Asphalt grain: fine speckle over soft blotches, tiled every 4 m. */
function asphaltTexture() {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const rand = random(55);
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const blotch = noise((i / size) * 6, (j / size) * 6) * 0.5 + noise((i / size) * 12 + 3, (j / size) * 12) * 0.5;
      const value = Math.round(255 * (0.72 + 0.16 * blotch + 0.12 * rand()));
      data.set([value, value, value, 255], (j * size + i) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Lit track: tarmac, lines, run-off, kerbs, armco and tyre walls in one mesh. */
function buildCircuit(track: Track, map: THREE.Texture) {
  const soup = new Soup();
  const { samples } = track;
  const uv = (sample: Sample, offset: number) => [offset / 4, sample.s / 4];
  const strip = (from: (sample: Sample) => number, to: (sample: Sample) => number, tint: (sample: Sample) => THREE.Color, lift = 0, range = samples) => {
    for (let i = 0; i + 1 < range.length; i += 1) {
      const a = range[i];
      const b = range[i + 1];
      const offsets = [[a, from(a)], [a, to(a)], [b, to(b)], [b, from(b)]] as const;
      soup.quad(
        offsets.map(([sample, offset]) => at(sample, offset, lift)),
        offsets.map(([sample]) => tint(sample)),
        offsets.map(([sample, offset]) => uv(sample, offset)),
      );
    }
  };
  strip(() => -HALF_TRACK, () => HALF_TRACK, () => TARMAC);
  for (const side of [1, -1]) {
    const band = (inner: number | ((sample: Sample) => number), outer: number | ((sample: Sample) => number), tint: (sample: Sample) => THREE.Color) => {
      const value = (v: number | ((sample: Sample) => number), sample: Sample) => (typeof v === "number" ? v : v(sample));
      if (side > 0) strip((sample) => value(inner, sample), (sample) => value(outer, sample), tint);
      else strip((sample) => -value(outer, sample), (sample) => -value(inner, sample), tint);
    };
    band(HALF_TRACK, HALF_TRACK + LINE_WIDTH, () => LINE);
    band(HALF_TRACK + LINE_WIDTH, 10, () => RUNOFF);
    // Gravel trap on the outside of the Raidillon, tarmac run-off elsewhere.
    band(10, (sample) => runoff(sample.ds, side), (sample) => RUNOFF.clone().lerp(GRAVEL, side < 0 ? bump(sample.ds, 85, 155) : 0));
  }

  // Kerbs: 1.5 m red and white blocks, raised 4 cm with a sloped outer edge.
  for (const [side, from, to] of KERBS) {
    for (let ds = from, n = 0; ds < to; ds += 1.5, n += 1) {
      const a = track.at(ds);
      const b = track.at(Math.min(ds + 1.5, to));
      const tint = n % 2 ? KERB_WHITE : KERB_RED;
      const [inner, outer] = KERB;
      const lift = 0.04;
      const rows: [number, number][] = [[inner, 0.012], [inner + 0.05, lift], [outer - 0.15, lift], [outer, 0.012]];
      for (let r = 0; r + 1 < rows.length; r += 1) {
        const [o0, y0] = rows[r];
        const [o1, y1] = rows[r + 1];
        const quad = [at(a, side * o0, y0), at(a, side * o1, y1), at(b, side * o1, y1), at(b, side * o0, y0)];
        soup.quad(side > 0 ? quad : [quad[0], quad[3], quad[2], quad[1]], tint);
      }
    }
  }

  // Armco: a double rail along both sides, facing the track.
  const wall = (side: number, offset: (sample: Sample) => number, rows: [number, THREE.Color | ((n: number) => THREE.Color)][], range: Sample[]) => {
    for (let i = 0; i + 1 < range.length; i += 1) {
      const a = range[i];
      const b = range[i + 1];
      for (let r = 0; r + 1 < rows.length; r += 1) {
        const [y0, c0] = rows[r];
        const [y1, c1] = rows[r + 1];
        const pick = (c: THREE.Color | ((n: number) => THREE.Color)) => (c instanceof THREE.Color ? c : c(i));
        const quad = [at(a, side * offset(a), y0), at(a, side * offset(a), y1), at(b, side * offset(b), y1), at(b, side * offset(b), y0)];
        const colors = [pick(c0), pick(c1), pick(c1), pick(c0)];
        if (side > 0) soup.quad(quad, colors);
        else soup.quad([quad[3], quad[2], quad[1], quad[0]], [colors[3], colors[2], colors[1], colors[0]]);
      }
    }
  };
  const nearby = samples.filter((sample) => sample.ds > -300 && sample.ds < 340);
  for (const side of [1, -1]) {
    wall(side, (sample) => runoff(sample.ds, side) + VERGE - 0.3, [
      [0.42, STEEL_DARK], [0.5, STEEL_LIGHT], [0.6, STEEL_DARK], [0.7, STEEL_LIGHT], [0.8, STEEL_DARK],
    ], nearby);
  }
  // Tyre walls: stacked tyres with a red and white belt along the top.
  for (const [side, from, to] of TYRE_WALLS) {
    const range = samples.filter((sample) => sample.ds >= from && sample.ds <= to);
    const front = (sample: Sample) => runoff(sample.ds, side) + VERGE - 1.5;
    const belt = (n: number) => (n % 2 ? KERB_WHITE : BELT_RED);
    wall(side, front, [[0, TYRE], [0.25, TYRE.clone().multiplyScalar(2.5)], [0.5, TYRE], [0.75, TYRE.clone().multiplyScalar(2.5)]], range);
    wall(side, front, [[0.78, belt], [1, belt]], range);
    for (let i = 0; i + 1 < range.length; i += 1) {
      const [a, b] = [range[i], range[i + 1]];
      const quad = [at(a, side * front(a), 1), at(a, side * (front(a) + 1), 1), at(b, side * (front(b) + 1), 1), at(b, side * front(b), 1)];
      soup.quad(side > 0 ? quad : [quad[0], quad[3], quad[2], quad[1]], belt(i));
    }
  }
  const geometry = soup.geometry(true);
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, map, roughness: 0.9, metalness: 0 }));
}

export function buildSpaBackdrop(): SpaBackdrop {
  const start = performance.now();
  const track = buildTrack();
  const field = makeField(track);
  const map = asphaltTexture();
  const fog = new THREE.FogExp2(HAZE.clone(), FOG_DENSITY);
  const sky = buildSky();
  const terrain = buildTerrain(track, field);
  const forest = buildForest(track, field);
  const circuit = buildCircuit(track, map);
  const group = new THREE.Group();
  group.name = "spa-backdrop";
  group.add(sky, terrain, forest);

  // The env pass is unlit only (no lights, no extra lit shader to compile at start-up); the ground under the
  // track is tarmac-coloured, so the paint still reflects a road surface.
  const environment = new THREE.Scene();
  environment.fog = fog;
  // A brighter copy of the sky for reflections only, so the gloss black paint keeps readable highlights.
  const envSky = new THREE.Mesh(sky.geometry, (sky.material as THREE.MeshBasicMaterial).clone());
  (envSky.material as THREE.MeshBasicMaterial).color.setScalar(2.2);
  envSky.frustumCulled = false;
  sky.visible = false; // the env pass sees only the bright copy; attach() swaps back
  environment.add(envSky, group);

  return {
    environment,
    envPosition: new THREE.Vector3(0.4, 0.75, 0),
    far: FAR,
    buildMs: Math.round(performance.now() - start),
    attach(scene, envMap) {
      scene.fog = fog;
      sky.visible = true;
      scene.add(group, circuit);
      (circuit.material as THREE.MeshStandardMaterial).envMap = envMap;
    },
    dispose() {
      map.dispose();
      forest.dispose();
      (envSky.material as THREE.MeshBasicMaterial).dispose();
    },
  };
}
