// The Moonjump page's sky: the home's Ridge renderer, held at dusk (dawn in the light scheme) with a moon.
// Without a 2D canvas or this script, the CSS backdrop in app/globals.css shows instead.
import { createRidgeRenderer, type RidgeRenderer } from "@/lib/ridge";
import { BAYER, DAWN, DUSK, sunHeight, type RidgePalette, type RidgeScheme } from "@/lib/ridge/math";
import type { RidgeSky } from "@/lib/ridge/sky";

/** The climb that puts the moon's centre at height `y` (canvas fraction): `discHeight` at the Home stop, turned around. */
const climbTo = (y: number, aspect: number) => (sunHeight(aspect) - y) / 0.29;

/** Canvas rows over which the front range dissolves into the page's ground. */
const FADE = 36;
/** That dissolve as a picture: `bg` pixels through the renderer's own dither, none at the top and solid by the last row. */
function groundFade(width: number, { bg }: RidgePalette) {
  const fade = document.createElement("canvas");
  fade.width = width;
  fade.height = FADE;
  const ctx = fade.getContext("2d")!;
  ctx.fillStyle = `rgb(${bg.join(" ")})`;
  for (let y = 0; y < FADE; y++) {
    for (let x = 0; x < width; x++) if ((y + 1) / FADE > BAYER[(y & 7) * 8 + (x & 7)] + 0.5) ctx.fillRect(x, y, 1, 1);
  }
  return fade;
}

const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-sky]");
let renderer: RidgeRenderer | null = null;
try {
  if (canvas) renderer = createRidgeRenderer(canvas, { weeks: [] });
} catch {
  renderer = null;
}

if (canvas && renderer) {
  const sky = renderer;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const light = window.matchMedia("(prefers-color-scheme: light)");
  const ctx = canvas.getContext("2d")!;
  let scenes: Record<RidgeScheme, { sky: RidgeSky; fade: HTMLCanvasElement }> | null = null; // set once the canvas has a size
  let onScreen = true;
  let t = 0;
  let tick = 0;
  let raf = 0;

  const paint = () => {
    const scheme = light.matches ? "light" : "dark";
    if (!scenes) return;
    sky.draw({ cam: 0, t, scheme, sky: scenes[scheme].sky });
    ctx.drawImage(scenes[scheme].fade, 0, canvas.height - FADE);
  };
  // ~20 fps idle drift, as on the home; it stops with reduced motion, in a hidden tab and once the hero has scrolled away.
  const frame = (now: number) => {
    raf = 0;
    if (document.hidden || reduce.matches || !onScreen) return;
    if (now - tick >= 50) {
      t += 1.2;
      tick = now;
      paint();
    }
    raf = requestAnimationFrame(frame);
  };
  const kick = () => {
    if (!raf) raf = requestAnimationFrame(frame);
  };

  new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    sky.resize(width, height);
    // The moon hangs between the title and the screens, above them where that gap is tight, or beside the mark where they stack.
    const stacked = width <= 900;
    const [x, y] = stacked ? [0.82, 60 / height] : width < 1060 ? [0.55, 72 / height] : [0.53, 0.24];
    const disc = { x, climb: climbTo(y, width / height), phase: 0.82 };
    // Stacked, the copy runs up among the stars, so they dim.
    const dusk = stacked ? { ...DUSK, stars: 0.5 } : DUSK;
    scenes = {
      dark: { sky: { palette: dusk, disc }, fade: groundFade(canvas.width, DUSK) },
      light: { sky: { palette: DAWN, disc }, fade: groundFade(canvas.width, DAWN) },
    };
    paint();
  }).observe(canvas);
  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    kick();
  }).observe(canvas);
  light.addEventListener("change", paint);
  reduce.addEventListener("change", kick);
  document.addEventListener("visibilitychange", kick);
}
