import * as THREE from "three";
import { buildClk } from "./clk-model";
import { CLK_DIMENSIONS, type PaintId } from "./clk-spec";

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

export function startCarScene({ host, canvas, context, reduced, paint, headlights, onContextLost }: Options): CarSceneController {
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  canvas.dataset.carCanvas = "";
  host.prepend(canvas);

  // Render-on-demand state (declared first: setup below already calls invalidate()).
  let frame = 0;
  let onscreen = true;
  let revStart = -Infinity;
  let frames = 0;
  const active = () => onscreen && !document.hidden;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  // Dark studio with long light bars: gloss black paint then shows crisp highlight lines along the
  // shoulders, bonnet creases and roof instead of a grey wash.
  const studio = new THREE.Scene();
  const studioGeometry = new THREE.BoxGeometry(1, 1, 1);
  const walls = new THREE.MeshBasicMaterial({ color: "#16171a", side: THREE.BackSide });
  const floorGlow = new THREE.MeshBasicMaterial({ color: "#2a2c30" });
  const bars = new THREE.MeshBasicMaterial();
  bars.color.setScalar(12);
  const room = new THREE.Mesh(studioGeometry, walls);
  room.scale.set(40, 24, 40);
  room.position.y = 8;
  const floor = new THREE.Mesh(studioGeometry, floorGlow);
  floor.scale.set(30, 0.1, 30);
  floor.position.y = -3.9;
  studio.add(room, floor);
  for (const [x, y, z, sx, sy, sz] of [
    [0, 14, -2.6, 26, 0.15, 0.7], [0, 14, 2.6, 26, 0.15, 0.7], [-6, 14, 0, 0.7, 0.15, 12],
    [0, 4, 19, 30, 0.5, 0.1], [0, 4, -19, 30, 0.5, 0.1], [19, 6, 0, 0.1, 0.8, 22], [-19, 6, 0, 0.1, 0.8, 22],
  ]) {
    const bar = new THREE.Mesh(studioGeometry, bars);
    bar.position.set(x, y, z);
    bar.scale.set(sx, sy, sz);
    studio.add(bar);
  }
  const environment = pmrem.fromScene(studio, 0.02);
  [walls, floorGlow, bars, studioGeometry].forEach((resource) => resource.dispose());
  pmrem.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 1;

  const key = new THREE.DirectionalLight("#ffffff", 1.4);
  key.position.set(3, 6, 4);
  scene.add(key, new THREE.HemisphereLight("#d8dde4", "#1a1b1e", 0.9));

  const car = buildClk();
  car.setPaint(paint);
  const shake = new THREE.Group();
  shake.add(car.root);
  scene.add(shake);

  // Ground: faded disc to catch the headlight pools, plus a soft contact shadow.
  const groundFade = radialTexture("#ffffff", "#000000");
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(7, 48),
    new THREE.MeshStandardMaterial({ color: "#16171a", roughness: 0.85, metalness: 0.1, transparent: true, alphaMap: groundFade, depthWrite: false }),
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const shadowTexture = radialTexture("rgba(0,0,0,0.85)", "rgba(0,0,0,0)");
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(CLK_DIMENSIONS.length * 1.25, CLK_DIMENSIONS.width * 1.5),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.002;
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
  setHeadlights(headlights);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  const target = new THREE.Vector3(0, 0.62, 0);
  let azimuth = 0.62; // front three-quarter
  let elevation = 0.2;
  let distance = 9;

  function placeCamera() {
    camera.position.set(
      target.x + distance * Math.cos(elevation) * Math.cos(azimuth),
      target.y + distance * Math.sin(elevation),
      target.z + distance * Math.cos(elevation) * Math.sin(azimuth),
    );
    camera.lookAt(target);
  }

  function resize() {
    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Fit the car's bounding sphere to the narrower field of view.
    const vertical = THREE.MathUtils.degToRad(camera.fov);
    const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
    const halfDiagonal = Math.hypot(CLK_DIMENSIONS.length / 2, CLK_DIMENSIONS.width / 2);
    distance = 1.32 * Math.max(halfDiagonal / Math.tan(horizontal / 2), 1.05 / Math.tan(vertical / 2));
    camera.updateProjectionMatrix();
    invalidate();
  }

  // Render on demand: only while visible, and only when something changed or is animating.

  function invalidate() {
    if (!frame && active()) frame = requestAnimationFrame(render);
  }

  function render(now: number) {
    frame = 0;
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
    placeCamera();
    renderer.render(scene, camera);
    frames += 1;
    host.dataset.carFrames = String(frames);
    if (animating) invalidate();
  }

  // Orbit: horizontal drags turn the car; vertical touch pans scroll the page (touch-action: pan-y).
  let drag: { id: number; x: number; y: number; mouse: boolean } | null = null;
  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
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
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  host.addEventListener("keydown", onKeyDown);

  const onLost = (event: Event) => {
    event.preventDefault();
    cancelAnimationFrame(frame);
    frame = 0;
    onContextLost();
  };
  canvas.addEventListener("webglcontextlost", onLost);

  const onVisibility = () => invalidate();
  document.addEventListener("visibilitychange", onVisibility);
  const intersection = new IntersectionObserver(([entry]) => {
    onscreen = entry.isIntersecting;
    invalidate();
  });
  intersection.observe(host);
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  resize();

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
      environment.dispose();
      renderer.dispose();
      canvas.remove();
      delete host.dataset.carFrames;
    },
  };
}
