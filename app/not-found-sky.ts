// The 404 page's sky: the home's own Ridge renderer, held at the Home stop and drifting the same way.
// Without a 2D canvas or this script, the CSS backdrop in app/globals.css shows instead.
import { githubData, weeklyTotals } from "@/lib/github-data";
import { createSnowPlay } from "@/components/ridge/snow-play";
import { createRidgeRenderer, createSkyClock, createSnow, type RidgeRenderer, type Snow } from "@/lib/ridge";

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
  const flurry = createSnow();
  let snow: Snow | null = null; // the flurry, from its first flake until it has melted
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const light = window.matchMedia("(prefers-color-scheme: light)");
  let t = 0;
  let tick = 0;
  let last = 0;
  let vw = 0;
  let vh = 0;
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
    if (document.hidden || (reduce.matches && !snow?.busy())) return;
    const drift = !reduce.matches && now - tick >= 50;
    if (drift) {
      t += 1.2;
      tick = now;
    }
    if (drift || snow?.busy()) {
      snow?.step(Math.min(100, now - last) / 1000, 0, reduce.matches);
      if (snow?.gone()) snow = null;
      last = now;
      paint();
    }
    raf = requestAnimationFrame(frame);
  };
  const kick = () => {
    if (!raf && !document.hidden && (!reduce.matches || snow?.busy())) raf = requestAnimationFrame(frame);
  };

  // Snow settles on the way back and the lines between the waypoints; the page can scroll under the fixed sky.
  const fitSnow = () => {
    if (!snow || !vw || !vh) return;
    snow.resize(vw, vh);
    snow.setLedges([...document.querySelectorAll("[data-ledge], [data-track]")].map((el, i) => {
      const { left, top, width } = el.getBoundingClientRect();
      return { key: String(i), stop: null, x: left / vw, y: top / vh, w: width / vw };
    }));
  };
  createSnowPlay({
    snow: flurry,
    host: document.body,
    size: () => ({ w: vw, h: vh }),
    ready: () => !!snow,
    kick,
    onDisc: (x, y) => sized && sky.onDisc(x / vw, y / vh, 0),
    toggle: () => {
      if (!snow) {
        snow = flurry;
        fitSnow();
      }
      flurry.turn();
      last = performance.now();
      kick();
    },
  });
  window.addEventListener("scroll", () => {
    if (!snow) return;
    fitSnow();
    paint();
  }, { passive: true });
  document.fonts?.ready.then(fitSnow);

  new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    sky.resize(width, height);
    vw = width;
    vh = height;
    fitSnow();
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
