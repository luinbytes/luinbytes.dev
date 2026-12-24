// The 404 page's sky: the home's own Ridge renderer, held at the Home stop and drifting the same way.
// Without a 2D canvas or this script, the CSS backdrop in app/globals.css shows instead.
import { githubData, weeklyTotals } from "@/lib/github-data";
import { createRidgeRenderer, createSkyClock, createSnow, isChristmas, type RidgeRenderer } from "@/lib/ridge";

const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-sky]");
let renderer: RidgeRenderer | null = null;
try {
  if (canvas) renderer = createRidgeRenderer(canvas, { weeks: weeklyTotals(githubData.calendar.days) });
} catch {
  renderer = null;
}

if (canvas && renderer) {
  const sky = renderer;
  const skyNow = createSkyClock();
  const snow = isChristmas(new Date()) ? createSnow() : null;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const light = window.matchMedia("(prefers-color-scheme: light)");
  let t = 0;
  let tick = 0;
  let raf = 0;
  let sized = false;

  const paint = () => {
    if (!sized) return;
    const scheme = light.matches ? "light" : "dark";
    sky.draw({ cam: 0, t, scheme, sky: skyNow(scheme), snow });
  };
  // ~20 fps idle drift, as on the home; it stops with reduced motion or while the tab is hidden.
  const frame = (now: number) => {
    raf = 0;
    if (document.hidden || reduce.matches) return;
    if (now - tick >= 50) {
      t += 1.2;
      snow?.step(Math.min(100, now - tick) / 1000, 0, false);
      tick = now;
      paint();
    }
    raf = requestAnimationFrame(frame);
  };
  const kick = () => {
    if (!raf && !document.hidden && !reduce.matches) raf = requestAnimationFrame(frame);
  };

  new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    sky.resize(width, height);
    snow?.resize(width, height);
    sized = true;
    paint();
  }).observe(canvas);
  light.addEventListener("change", paint);
  reduce.addEventListener("change", kick);
  document.addEventListener("visibilitychange", kick);
  // With the drift off nothing else redraws, so the sky keeps time here.
  setInterval(paint, 60_000);
  kick();
}
