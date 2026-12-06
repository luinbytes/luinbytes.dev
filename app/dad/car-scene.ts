import * as THREE from "three";
import { buildClk } from "./clk-model";
import { CLK_DIMENSIONS, CLK_PLAN, CLK_WHEELS, type PaintId } from "./clk-spec";
import { buildSpaBackdrop } from "./spa-scene";

export type CarSceneController = {
  setPaint(id: PaintId): void;
  setHeadlights(on: boolean): void;
  rev(): void;
  dispose(): void;
};

type Options = {
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  context: WebGL2RenderingContext;
  reduced: boolean;
  paint: PaintId;
  headlights: boolean;
  onContextLost(): void;
};

const REV_SECONDS = 1.6;
const MIN_ELEVATION = 0.04;
const MAX_ELEVATION = 0.62;
// Spec x runs aft from the nose; the model is turned so the nose points down +X with the wheelbase centred.
const CENTRE_X = CLK_DIMENSIONS.overhangFront + CLK_DIMENSIONS.wheelbase / 2;
const worldX = (specX: number) => CENTRE_X - specX;

/** Camera rows matched to the reference photographs; `?view=<name>` applies one at start (review screenshots). */
export const REFERENCE_VIEWS = {
  // ref_10 and ref_09 were shot from about belt height with a long lens; the car fills about two thirds of the frame.
  front34: { az: -36, el: 3, dist: 9.8, fov: 15, target: [0, 0.7, 0] },
  side: { az: 90, el: -0.2, dist: 25, fov: 9.5, target: [0, 0.7, 0] },
  // ref_07 is a long-lens shot: a distant, narrow camera matches its flat perspective.
  rear: { az: 172, el: 2.5, dist: 40, fov: 2.9, target: [-2.3, 0.72, 0] },
  rear34: { az: 145, el: 10, dist: 6.2, fov: 26, target: [-0.6, 0.58, 0] },
  front: { az: -20, el: 15, dist: 7, fov: 17, target: [1.4, 0.6, 0] },
} as const;
/**
 * Inspection views: across the bonnet from each side (camera level with it, both wheels in frame), and near
 * orthographic top-down and straight-rear views (distant, narrow camera) for checking what sits furthest aft.
 */
const CHECK_VIEWS = {
  "bonnet-right": { az: 90, el: 0, dist: 8, fov: 30, target: [0, 0.86, 0] },
  "bonnet-left": { az: 270, el: 0, dist: 8, fov: 30, target: [0, 0.86, 0] },
  plan: { az: 90, el: 89.5, dist: 30, fov: 6.5, target: [0, 0.6, 0] },
  "rear-straight": { az: 180, el: 0, dist: 30, fov: 4.2, target: [0, 0.7, 0] },
} as const;
const NAMED_VIEWS = { ...REFERENCE_VIEWS, ...CHECK_VIEWS };
type ViewName = keyof typeof NAMED_VIEWS;
type View = { az: number; el: number; dist: number; fov: number; target: readonly [number, number, number] };

/** `?view=turn&az=<deg>`: one turntable stop at eye level, same distance and framing at every angle (0 = nose on). */
const TURNTABLE = { el: 6, dist: 9.6, fov: 20, target: [0, 0.62, 0] } as const;

function requestedView(): View | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const name = params.get("view");
    if (name === "turn") return { ...TURNTABLE, az: Number(params.get("az")) || 0 };
    return name && name in NAMED_VIEWS ? NAMED_VIEWS[name as ViewName] : null;
  } catch {
    return null;
  }
}

function studioRequested() {
  try {
    return new URLSearchParams(window.location.search).get("studio") === "1";
  } catch {
    return false;
  }
}

/** Softbox face: full brightness in the middle, falling to `edge` (35% by default) at the ends and sides. */
function softboxTexture(edge = 0.35) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 32;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(128, 32);
  for (let j = 0; j < 32; j += 1) {
    for (let i = 0; i < 128; i += 1) {
      const u = Math.abs(i / 127 - 0.5) * 2;
      const v = Math.abs(j / 31 - 0.5) * 2;
      const along = 1 - (1 - edge) * THREE.MathUtils.smoothstep(u, edge ? 0.7 : 0.4, 1);
      const across = 1 - (1 - edge) * THREE.MathUtils.smoothstep(v, 0.35, 1);
      const value = Math.round(255 * along * across);
      const k = (j * 128 + i) * 4;
      image.data[k] = image.data[k + 1] = image.data[k + 2] = value;
      image.data[k + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Studio for reflections only: dark dome, lit near floor, broad overhead and side boxes. */
function buildStudio() {
  const studio = new THREE.Scene();
  const disposables: { dispose(): void }[] = [];
  const dome = new THREE.SphereGeometry(30, 48, 24);
  const colours: number[] = [];
  const position = dome.getAttribute("position");
  for (let i = 0; i < position.count; i += 1) {
    const elevation = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(position.getY(i) / 30, -1, 1)));
    let value: number;
    // Clear coat reflects about 4% head-on and most of the light at grazing angles. The near floor (seen head-on in
    // the lower doors and bumper faces) is lit; the far floor and the horizon (seen at grazing angles across a
    // flank) stay dark, so a flank never mirrors a bright band and goes silver.
    if (elevation < -35) value = 0.3;
    else if (elevation < -14) value = THREE.MathUtils.lerp(0.3, 0.08, (elevation + 35) / 21);
    else if (elevation < -2) value = 0.08;
    else if (elevation < 0) value = THREE.MathUtils.lerp(0.08, 0.12, (elevation + 2) / 2);
    else if (elevation < 4) value = 0.12;
    else if (elevation < 20) value = THREE.MathUtils.lerp(0.12, 0.03, (elevation - 4) / 16);
    else value = THREE.MathUtils.lerp(0.03, 0.015, (elevation - 20) / 70);
    colours.push(value, value, value * 1.04);
  }
  dome.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  const domeMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  studio.add(new THREE.Mesh(dome, domeMaterial));
  disposables.push(dome, domeMaterial);

  const map = softboxTexture();
  // Pools fade fully to their ends: a flat lower door mirrored a pool's cut-off ends as hard vertical edges.
  const pool = softboxTexture(0);
  const plane = new THREE.PlaneGeometry(1, 1);
  disposables.push(map, pool, plane);
  const box = (w: number, h: number, intensity: number, at: [number, number, number], look: [number, number, number], face = map) => {
    const material = new THREE.MeshBasicMaterial({ map: face, side: THREE.DoubleSide });
    material.color.setScalar(intensity);
    disposables.push(material);
    const mesh = new THREE.Mesh(plane, material);
    mesh.scale.set(w, h, 1);
    mesh.position.set(...at);
    mesh.lookAt(...look);
    studio.add(mesh);
  };
  // Gloss black reads by its highlights: a few broad soft boxes (each narrow strip drew one pinstripe on every tight
  // ridge), lit floor pools close under the car for the lower doors and bumper faces, dark everywhere else.
  box(14, 2.6, 2, [0.3, 5.2, 0], [0.3, 0, 0]);
  for (const side of [1, -1]) {
    // One broad side box for the shoulder and bonnet sides; a broad, soft 52-degree box for the side glass and cant
    // rail (a thin strip drew a line round a dark oval on the glass).
    box(13, 1.6, 2.5, [0, 3.2, side * 6], [0, 0.8, 0]);
    box(12, 1.4, 1.2, [0, 5.0, side * 3.8], [0, 1.1, 0]);
    // Floor pools below the horizon beside, ahead of and behind the car (seen head-on, missed at grazing angles).
    box(12, 1.4, 1.3, [0, -1.3, side * 5], [0, 0, 0], pool);
    // The end pools and bars stay within about 10 degrees of the long axis: wider, their soft edges landed on every
    // flank seen 22.5 degrees off the axis (grazing, where clear coat reflects most) as white or grey bands.
    box(2, 1.2, 1.6, [side * 6, -1.4, 0], [0, 0, 0]);
    // Low bars ahead of and behind the car: one horizontal highlight across each bumper face.
    box(2.4, 0.22, 4, [side * 7, 0.6, 0], [0, 0.6, 0]);
  }
  box(4, 1.2, 2.5, [8, 2.6, 0], [0, 1, 0]);
  box(4, 1.2, 2.5, [-8, 2.6, 0], [0, 1, 0]);
  return { studio, dispose: () => disposables.forEach((item) => item.dispose()) };
}

/** Baked contact shadow: blurred plan outline plus four tyre patches, drawn once. */
function contactShadowTexture(centre: number, sizeX: number, sizeZ: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const context = canvas.getContext("2d")!;
  const scaleX = 512 / sizeX;
  const scaleZ = 256 / sizeZ;
  const toCanvas = (x: number, z: number): [number, number] => [256 + (x - centre) * scaleX, 128 + z * scaleZ];
  const offset = 2000; // draw the shape off-canvas and keep only its shadow
  const outline = (scale: number) => {
    const half = CLK_PLAN.map(([x, w]) => [worldX(x), w * scale] as const);
    const midX = worldX(CLK_DIMENSIONS.length / 2);
    const ring = [...half, ...[...half].reverse().map(([x, w]) => [x, -w] as const)];
    context.beginPath();
    ring.forEach(([x, z], i) => {
      const [cx, cz] = toCanvas(midX + (x - midX) * scale, z);
      if (i) context.lineTo(cx - offset, cz);
      else context.moveTo(cx - offset, cz);
    });
    context.closePath();
    context.fill();
  };
  context.shadowOffsetX = offset;
  context.fillStyle = "#000";
  for (const [scale, alpha, blur] of [[1.04, 0.55, 40], [0.9, 0.5, 14]] as const) {
    context.shadowColor = `rgba(0,0,0,${alpha})`;
    context.shadowBlur = blur;
    outline(scale);
  }
  context.shadowColor = "rgba(0,0,0,0.85)";
  context.shadowBlur = 6;
  for (const axle of CLK_WHEELS.axles) {
    for (const side of [1, -1]) {
      const [cx, cz] = toCanvas(worldX(axle.x), side * axle.halfTrack);
      context.fillRect(cx - offset - 0.13 * scaleX, cz - 0.1 * scaleZ, 0.26 * scaleX, 0.2 * scaleZ);
    }
  }
  return new THREE.CanvasTexture(canvas);
}

function radialTexture(inner: string, outer: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

export function startCarScene(options: Options): CarSceneController {
  const { canvas, context } = options;
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: true });
  try {
    return setupCarScene(renderer, options);
  } catch (error) {
    renderer.dispose();
    throw error;
  }
}

function setupCarScene(renderer: THREE.WebGLRenderer, { host, canvas, reduced, paint, headlights, onContextLost }: Options): CarSceneController {
  let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  // Render-on-demand state.
  let frame = 0;
  let needsRender = false;
  let onscreen = true;
  let revStart = -Infinity;
  let frames = 0;
  const active = () => onscreen && !document.hidden;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  // Spa backdrop by default; `?studio=1` (read once, like `?view=`) keeps the press studio for likeness renders.
  const spa = studioRequested() ? null : buildSpaBackdrop();
  const studio = spa ? null : buildStudio();
  const finePointer = window.matchMedia?.("(pointer: fine)").matches ?? false;
  const environment = spa
    ? pmrem.fromScene(spa.environment, 0, 0.1, spa.far, { size: finePointer ? 512 : 256, position: spa.envPosition })
    : pmrem.fromScene(studio!.studio, 0, 0.1, 100, { size: finePointer ? 512 : 256 });
  studio?.dispose();
  pmrem.dispose();
  scene.environment = environment.texture;

  const key = new THREE.DirectionalLight("#ffffff", 0.6);
  key.position.set(2.5, 6, 3.5);
  scene.add(key);

  const buildStart = performance.now();
  const car = buildClk();
  const carBuildMs = Math.round(performance.now() - buildStart);
  car.setPaint(paint);
  // three only honours a material's envMapIntensity when the map is bound to the material, not via scene.environment.
  car.root.traverse((object) => {
    if (object instanceof THREE.Mesh && object.material instanceof THREE.MeshStandardMaterial) object.material.envMap = environment.texture;
  });
  const shake = new THREE.Group();
  shake.add(car.root);
  scene.add(shake);

  // Ground: faded disc to catch the headlight pools, plus a baked contact shadow.
  const groundFade = radialTexture("#ffffff", "#000000");
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(7, 48),
    new THREE.MeshStandardMaterial({ color: "#8a8f97", roughness: 0.9, metalness: 0, transparent: true, alphaMap: groundFade, depthWrite: false }),
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const shadowCentre = worldX(CLK_DIMENSIONS.length / 2);
  const shadowSize = [6.4, 3.2] as const;
  const shadowTexture = contactShadowTexture(shadowCentre, ...shadowSize);
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(...shadowSize),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.set(shadowCentre, 0.002, 0);
  scene.add(contact);

  scene.updateMatrixWorld(true);
  const beams = car.headlampAnchors.map((anchor) => {
    const beam = new THREE.SpotLight("#fff4dd", 0, 14, 0.42, 0.55, 1.4);
    car.root.localToWorld(beam.position.copy(anchor));
    beam.target.position.copy(beam.position).add(new THREE.Vector3(5, -0.6, 0));
    scene.add(beam, beam.target);
    return beam;
  });

  function setHeadlights(on: boolean) {
    car.setLights(on);
    beams.forEach((beam) => { beam.intensity = on ? 40 : 0; });
    invalidate();
  }
  const view = requestedView();
  const camera = new THREE.PerspectiveCamera(view?.fov ?? 30, 1, 0.5, 60);
  const target = new THREE.Vector3(...(view?.target ?? [0, 0.62, 0]));
  let azimuth = view ? THREE.MathUtils.degToRad(view.az) : -0.63; // front three-quarter, car's left side
  let elevation = view ? THREE.MathUtils.degToRad(view.el) : 0.2;
  let distance = view?.dist ?? 9;

  // Spa backdrop integration: the track replaces the studio floor disc; haze and the far plane come with it.
  if (spa) {
    ground.visible = false;
    spa.attach(scene, environment.texture);
    camera.far = spa.far;
    // Opening view lower and aimed a little higher than in the studio, so the Raidillon climb shows behind the car.
    if (!view) {
      elevation = 0.06;
      target.y = 1;
    }
  }

  const heightBand = 0.02;
  let orbitProfile: Map<number, number> | undefined;

  function fitWideViewer() {
    if (!orbitProfile) {
      // Keep the widest radius at each height so the fit covers every azimuth without walking the mesh during a drag.
      const profile = new Map<number, number>();
      const unshake = shake.matrixWorld.clone().invert();
      const transform = new THREE.Matrix4();
      const point = new THREE.Vector3();
      car.root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const positions = object.geometry.getAttribute("position");
        transform.multiplyMatrices(unshake, object.matrixWorld);
        for (let i = 0; i < positions.count; i += 1) {
          point.fromBufferAttribute(positions, i).applyMatrix4(transform);
          const bottom = Math.floor(point.y / heightBand) * heightBand;
          const radius = Math.hypot(point.x, point.z);
          profile.set(bottom, Math.max(profile.get(bottom) ?? 0, radius));
        }
      });
      orbitProfile = profile;
    }

    // Leave 2.5% of the frame at each edge for breathing room and the rev shake.
    const verticalTangent = 0.95 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const halfFov = Math.atan(verticalTangent);
    const lower = halfFov + elevation;
    const upper = halfFov - elevation;
    const lowerSin = Math.sin(lower);
    const lowerCos = Math.cos(lower);
    const upperSin = Math.abs(Math.sin(upper));
    const upperCos = Math.cos(upper);
    const verticalScale = Math.sin(halfFov);
    const horizontalScale = Math.hypot(Math.cos(elevation), 1 / (verticalTangent * camera.aspect));
    const elevationSin = Math.sin(elevation);

    // Project each band onto the cropped frustum planes, using the worst depth over a full orbit.
    let fit = 0;
    for (const [bottom, radius] of orbitProfile) {
      const lowY = bottom - target.y;
      const highY = lowY + heightBand;
      fit = Math.max(
        fit,
        (radius * lowerSin - lowY * lowerCos) / verticalScale,
        (radius * upperSin + highY * upperCos) / verticalScale,
        radius * horizontalScale + highY * elevationSin,
      );
    }
    return fit;
  }

  function placeCamera() {
    const orbitDistance = !view && camera.aspect > 2 ? fitWideViewer() : distance;
    camera.position.set(
      target.x + orbitDistance * Math.cos(elevation) * Math.cos(azimuth),
      target.y + orbitDistance * Math.sin(elevation),
      target.z + orbitDistance * Math.cos(elevation) * Math.sin(azimuth),
    );
    camera.lookAt(target);
  }

  function resize() {
    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    if (!view) {
      // Fit the car's bounding sphere to the narrower field of view.
      const vertical = THREE.MathUtils.degToRad(camera.fov);
      const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
      const halfDiagonal = Math.hypot(CLK_DIMENSIONS.length / 2, CLK_DIMENSIONS.width / 2);
      distance = 1.2 * Math.max(halfDiagonal / Math.tan(horizontal / 2), 1.05 / Math.tan(vertical / 2));
    }
    camera.updateProjectionMatrix();
    invalidate();
  }

  // Render on demand: only while visible, and only when something changed or is animating.

  function invalidate() {
    needsRender = true;
    if (!frame && active()) frame = requestAnimationFrame(render);
  }

  // Adaptive resolution: if 12 consecutive drag frames average over 22 ms, step the pixel ratio down (never back up).
  const RATIO_STEPS = [2, 1.5, 1.25];
  let lastDragFrame = 0;
  const dragFrameTimes: number[] = [];

  function resetDragTiming() {
    lastDragFrame = 0;
    dragFrameTimes.length = 0;
  }

  function trackDragFrame(now: number) {
    if (!drag) return;
    if (lastDragFrame) {
      const gap = now - lastDragFrame;
      if (gap > 100) dragFrameTimes.length = 0;
      else dragFrameTimes.push(gap);
    }
    lastDragFrame = now;
    if (dragFrameTimes.length < 12) return;
    const average = dragFrameTimes.reduce((sum, value) => sum + value, 0) / dragFrameTimes.length;
    dragFrameTimes.length = 0;
    const next = RATIO_STEPS.find((step) => step < pixelRatio - 0.01);
    if (average > 22 && next) {
      pixelRatio = next;
      renderer.setPixelRatio(pixelRatio);
      resize();
    }
  }

  function render(now: number) {
    frame = 0;
    if (!needsRender || !active()) {
      resetDragTiming();
      return;
    }
    needsRender = false;
    const t = (now - revStart) / 1000;
    const animating = !reduced && t >= 0 && t < REV_SECONDS;
    if (animating) {
      // Torque reaction rolls the body, then it settles; a fine judder rides on top while the revs are up.
      const envelope = Math.exp(-2.6 * t) * Math.min(1, t * 6);
      shake.rotation.x = 0.016 * envelope * Math.sin(t * Math.PI * 3.2);
      shake.position.y = 0.004 * envelope * Math.sin(t * Math.PI * 48);
    } else {
      shake.rotation.x = 0;
      shake.position.y = 0;
    }
    trackDragFrame(now);
    placeCamera();
    renderer.render(scene, camera);
    frames += 1;
    if (frames === 1) {
      host.dataset.carTriangles = String(renderer.info.render.triangles);
      host.dataset.carCalls = String(renderer.info.render.calls);
    }
    host.dataset.carFrames = String(frames);
    // Headlight state as last rendered (not as requested), so screenshots can wait for the lit frame.
    host.dataset.carLights = beams[0]?.intensity ? "on" : "off";
    host.dataset.carPixelRatio = String(pixelRatio);
    if (animating) invalidate();
    // One RAF without a redraw breaks the timing run between pointer events.
    if (drag && !frame) frame = requestAnimationFrame(render);
  }

  // Orbit: horizontal drags turn the car; vertical touch pans scroll the page (touch-action: pan-y).
  let drag: { id: number; x: number; y: number; mouse: boolean } | null = null;
  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    resetDragTiming();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, mouse: event.pointerType === "mouse" };
    canvas.setPointerCapture?.(event.pointerId);
    host.dataset.carDragging = "true";
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    azimuth -= (event.clientX - drag.x) * 0.009;
    if (drag.mouse) elevation = THREE.MathUtils.clamp(elevation + (event.clientY - drag.y) * 0.006, MIN_ELEVATION, MAX_ELEVATION);
    drag.x = event.clientX;
    drag.y = event.clientY;
    invalidate();
  };
  const endDrag = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    resetDragTiming();
    delete host.dataset.carDragging;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: [0.2, 0], ArrowRight: [-0.2, 0], ArrowUp: [0, 0.08], ArrowDown: [0, -0.08] }[event.key];
    if (!step) return;
    event.preventDefault();
    azimuth += step[0];
    elevation = THREE.MathUtils.clamp(elevation + step[1], MIN_ELEVATION, MAX_ELEVATION);
    invalidate();
  };
  const onLost = (event: Event) => {
    event.preventDefault();
    cancelAnimationFrame(frame);
    frame = 0;
    onContextLost();
  };
  const onVisibility = () => invalidate();
  const intersection = new IntersectionObserver(([entry]) => {
    onscreen = entry.isIntersecting;
    invalidate();
  });
  const resizeObserver = new ResizeObserver(resize);
  resize();
  setHeadlights(headlights);
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("webglcontextlost", onLost);
  host.addEventListener("keydown", onKeyDown);
  document.addEventListener("visibilitychange", onVisibility);
  intersection.observe(host);
  resizeObserver.observe(host);
  host.dataset.carBuildMs = String(carBuildMs);
  if (spa) host.dataset.carBackdropMs = String(spa.buildMs);
  canvas.dataset.carCanvas = "";
  host.prepend(canvas);

  let disposed = false;
  return {
    setPaint(id) {
      car.setPaint(id);
      invalidate();
    },
    setHeadlights,
    rev() {
      revStart = performance.now();
      invalidate();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frame);
      intersection.disconnect();
      resizeObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", endDrag);
      canvas.removeEventListener("pointercancel", endDrag);
      canvas.removeEventListener("webglcontextlost", onLost);
      host.removeEventListener("keydown", onKeyDown);
      const materials = new Set<THREE.Material>();
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        (Array.isArray(object.material) ? object.material : [object.material]).forEach((material) => materials.add(material));
      });
      materials.forEach((material) => material.dispose());
      (car.root.userData.textures as THREE.Texture[]).forEach((texture) => texture.dispose());
      groundFade.dispose();
      shadowTexture.dispose();
      spa?.dispose();
      environment.dispose();
      renderer.dispose();
      canvas.remove();
      delete host.dataset.carFrames;
      delete host.dataset.carLights;
      delete host.dataset.carTriangles;
      delete host.dataset.carCalls;
      delete host.dataset.carBuildMs;
      delete host.dataset.carBackdropMs;
      delete host.dataset.carPixelRatio;
    },
  };
}
