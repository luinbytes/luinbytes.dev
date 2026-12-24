import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from "react";

import { CommandPalette } from "@/components/command-palette";
import { useKeyboardHints } from "@/components/use-keyboard-hints";
import { busiestDay, longestStreak, monthDays, monthTotals, relativeDay, weeklyTotals, type GithubData } from "@/lib/github-data";
import { languageColors } from "@/lib/language-colors";
import { PIXEL, TENT_H, createRidgeRenderer, createSkyClock, createSnow, hexToRgb, isChristmas, type RidgeRenderer } from "@/lib/ridge";
import { easeTowards, smoothDamp } from "@/lib/ridge/math";
import { startLiveRepos } from "./live-repos";
import { SantaHat } from "./santa-hat";
import {
  STOPS,
  boxesOverlap,
  createWheelGesture,
  number,
  pushedThisWeek,
  ridgeHeadline,
  shortDate,
  stopFromHash,
  stopHash,
  weekLabel,
  wheelPixels,
  type StopIndex,
} from "./ridge-copy";
import styles from "./ridge.module.css";

function mediaStore(query: string, serverValue: boolean) {
  return [
    (notify: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  ] as const;
}
const reducedMotionStore = mediaStore("(prefers-reduced-motion: reduce)", false);
const lightSchemeStore = mediaStore("(prefers-color-scheme: light)", false);

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const toStop = (i: number) => Math.max(0, Math.min(3, Math.round(i))) as StopIndex;
const contributions = (n: number) => `${number.format(n)} contribution${n === 1 ? "" : "s"}`;
/** Arrow, page and Home/End keys step the week explorer; anything else is left to the page. */
const WEEK_STEPS: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -4, PageUp: 4, Home: -Infinity, End: Infinity };
/** A week can be picked while the camera is this close to Activity; the readout and marker fade out over READOUT_FADE. */
const READOUT_REACH = 0.15;
const READOUT_FADE = 0.4;
/** Milliseconds: the marker's glide between weeks (critically damped) and the readout's fade time constant. */
const MARKER_GLIDE = 100;
const READOUT_TAU = 50;
const SNOW_POINTER = ["pointermove", "pointerdown", "pointerup", "pointercancel"] as const;

type Month = { key: string; label: string; total: number; week: number; from: number; to: number };

type Anim = {
  cam: number;
  target: StopIndex;
  t: number;
  last: number;
  /** When the idle drift last advanced; it steps every 50 ms even while the marker glides at full rate. */
  tick: number;
  raf: number;
  reduce: boolean;
  light: boolean;
  /** Element to focus once the target stop is interactive again. */
  focusNext: (() => HTMLElement | null | undefined) | null;
};

export function RidgeHome({ data }: { data: GithubData }) {
  const weeks = useMemo(() => weeklyTotals(data.calendar.days), [data]);
  const peakWeek = useMemo(() => weeks.indexOf(Math.max(...weeks)), [weeks]);
  const headline = ridgeHeadline(data);
  const busiest = busiestDay(data);
  const githubUrl = `https://github.com/${data.login}`;

  const reduce = useSyncExternalStore(...reducedMotionStore);
  const light = useSyncExternalStore(...lightSchemeStore);
  const shortcut = useKeyboardHints();

  const [stop, setStop] = useState<StopIndex>(0);
  const [paletteQuery, setPaletteQuery] = useState<string | null>(null);
  const paletteOpen = paletteQuery !== null;
  const setPaletteOpen = useCallback((open: boolean) => {
    setPaletteQuery((query) => open ? (query ?? "") : null);
  }, []);
  const [openRepo, setOpenRepo] = useState<string | null>(null);
  // The prerender and first render use the snapshot; GitHub's live list replaces it after mount.
  const [repos, setRepos] = useState(data.repos);
  const [reposSource, setReposSource] = useState<"snapshot" | "live" | "fallback">("snapshot");
  const liveData = useMemo(() => (repos === data.repos ? data : { ...data, repos }), [data, repos]);
  const refocusRef = useRef<HTMLElement | null>(null);
  const reposRef = useRef(repos);
  reposRef.current = repos;
  // Relative push dates depend on today, so the prerender shows absolute dates until mount.
  const [now, setNow] = useState<Date | null>(null);
  // Before mount (or if the script never loads) the page is a plain static layout; see .home:not([data-ready]).
  const ready = now !== null;
  // The week the explorer (and a tap on the range) last picked.
  const [week, setWeek] = useState(peakWeek);
  const weekRef = useRef(peakWeek);
  const showWeekRef = useRef<(wi: number) => void>(() => {});
  // The month picked in the palette, lit on the range until Activity is left or a week is picked.
  const [month, setMonth] = useState<Month | null>(null);
  const monthRef = useRef<Month | null>(null);
  const showMonthRef = useRef<(month: Month | null) => void>(() => {});
  const refreshCampRef = useRef<() => void>(() => {});

  const homeRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stopRefs = useRef<(HTMLElement | null)[]>([]);
  const headingRefs = useRef<(HTMLHeadingElement | null)[]>([]);
  const repoRefs = useRef(new Map<string, HTMLButtonElement>());
  const markRef = useRef<HTMLAnchorElement>(null);
  const barRef = useRef<HTMLButtonElement>(null);
  const graphRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const summitRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const paletteOpenRef = useRef(false);
  const openRepoRef = useRef<string | null>(null);
  const kickRef = useRef<() => void>(() => {});
  const anim = useRef<Anim>({ cam: 0, target: 0, t: 0, last: 0, tick: 0, raf: 0, reduce: false, light: false, focusNext: null });

  paletteOpenRef.current = paletteOpen;
  openRepoRef.current = openRepo;

  const go = useCallback((next: number, push = true) => {
    const i = toStop(next);
    const a = anim.current;
    a.target = i;
    if (a.reduce) a.cam = i;
    if (push && window.location.hash !== stopHash(i)) window.history.pushState(null, "", stopHash(i));
    setStop(i);
    kickRef.current();
  }, []);

  const openRepoByName = useCallback((name: string) => {
    setOpenRepo(name);
    anim.current.focusNext = () => repoRefs.current.get(name);
    go(2);
  }, [go]);

  const openMonth = useCallback((key: string) => {
    const months = monthTotals(data);
    const picked = months.find((m) => m.key === key);
    const days = monthDays(months, key);
    if (!picked || !days) return;
    // A week's point on the range stands for its middle day.
    const at = (day: number) => clamp01((day / 7 - 0.5) / Math.max(1, weeks.length - 1));
    const week = Math.floor(days.busiest / 7);
    weekRef.current = week;
    setWeek(week);
    showMonthRef.current({ key, label: picked.label, total: picked.total, week, from: at(days.first), to: at(days.last + 1) });
    anim.current.focusNext = () => graphRef.current;
    go(1);
  }, [data, go, weeks]);

  // The camp mirrors the repo list, and the open repo's tent is outlined.
  useEffect(() => refreshCampRef.current(), [repos, openRepo]);

  useEffect(() => startLiveRepos(data.login, (live) => {
    setReposSource("live");
    if (JSON.stringify(reposRef.current) === JSON.stringify(live)) return;
    // Keep focus on the same repo's control (rows are keyed by name, so it survives) across the swap.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("[data-repo]")) refocusRef.current = active;
    setRepos(live);
  }, () => setReposSource("fallback")), [data.login]);

  // React moves keyed rows with insertBefore. Its commit refocuses a moved row but puts every ancestor's
  // scroll back, so a row moved far down keeps focus out of the list's view: scroll it back in here.
  useLayoutEffect(() => {
    const el = refocusRef.current;
    refocusRef.current = null;
    if (!el) return;
    if (!el.isConnected) {
      headingRefs.current[2]?.focus(); // The focused repo left the list; its stop scrolls to show the heading.
      return;
    }
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    // Nearest scroll inside the list only: scrollIntoView would also move the stop and the page.
    const list = el.closest<HTMLElement>("[data-scroll]");
    if (!list) return;
    const box = el.getBoundingClientRect();
    const top = list.getBoundingClientRect().top + list.clientTop;
    if (box.top < top) list.scrollTop -= top - box.top;
    else if (box.bottom > top + list.clientHeight) list.scrollTop += Math.min(box.top - top, box.bottom - top - list.clientHeight);
  }, [repos]);

  // Renderer, animation loop and global input.
  useEffect(() => {
    const canvas = canvasRef.current;
    const home = homeRef.current;
    if (!canvas || !home) return;
    const a = anim.current;
    let renderer: RidgeRenderer | null = null;
    try {
      renderer = createRidgeRenderer(canvas, { weeks });
    } catch {
      renderer = null; // No 2D canvas: the page still works over the plain background.
    }
    const skyNow = createSkyClock();
    const snow = renderer && isChristmas(new Date()) ? createSnow() : null;
    const stops = stopRefs.current;
    // Summit label size and leader length, measured on resize so place() never forces layout.
    let label = { w: 0, h: 0, leader: 0, flip: false };
    // The viewport, cached from the full-screen canvas's own box: reading innerWidth per frame would force layout,
    // and before mount the stacked static page can widen a phone's layout viewport.
    let vw = window.innerWidth;
    let vh = window.innerHeight;
    // The canvas is on screen (not hidden by the static layout or moved away): only then does the sky drift.
    let onScreen = false;
    // Per-frame style writes go out only when the value changed.
    const written = new WeakMap<HTMLElement, Record<string, string>>();
    const write = (el: HTMLElement, prop: string, value: string) => {
      let last = written.get(el);
      if (!last) written.set(el, (last = {}));
      if (last[prop] === value) return;
      last[prop] = value;
      el.style.setProperty(prop, value);
    };

    // The label and its leader stand above the biggest week's peak. Where they would cross the Activity copy
    // (phones, or a peak under the text), lower the range until the peak clears every block above it.
    const fitSummit = () => {
      const el = summitRef.current;
      const ridge = stops[1];
      if (!renderer || !el || !ridge) return;
      label = { w: el.offsetWidth, h: el.offsetHeight, leader: parseFloat(getComputedStyle(el).getPropertyValue("--leader")) || 0, flip: false };
      renderer.fitSummitBelow(0);
      const s = renderer.summit(1);
      const x = s.x * vw;
      // Which side the label stands on is fixed by where it rests, so it never flips (and jumps its width) mid-pan.
      label.flip = x + label.w > vw - 16;
      el.dataset.flip = String(label.flip);
      const left = label.flip ? x - label.w : x;
      const right = left + label.w;
      const gap = 8;
      let peak = s.y * vh;
      for (const block of ridge.children) {
        if (!(block instanceof HTMLElement) || "graph" in block.dataset) continue;
        const top = block.offsetTop;
        const beside = block.offsetLeft > right + gap || block.offsetLeft + block.offsetWidth < left - gap;
        if (beside || top >= peak + gap) continue;
        peak = Math.max(peak, top + block.offsetHeight + gap + label.h + label.leader);
      }
      renderer.fitSummitBelow(peak / vh);
    };

    // The camp stands between the repo list and the waypoints. Where they leave no room for a tent, or the stop scrolls
    // and the list would slide over it, there is none.
    const fitCamp = () => {
      const list = listRef.current;
      const nav = navRef.current;
      const projects = stops[2];
      if (!renderer || !list || !nav || !projects) return;
      const today = new Date();
      const tents = reposRef.current.map(({ language, pushedAt }) => {
        const colour = languageColors.get(language ?? "");
        return { colour: colour ? hexToRgb(colour) : null, lit: pushedThisWeek(pushedAt, today) };
      });
      // The row's foot can stand a few pixels down the slope, so leave the same again below the ground line.
      const rowHeight = TENT_H * PIXEL;
      const highest = list.getBoundingClientRect().bottom + rowHeight + 12;
      const lowest = nav.getBoundingClientRect().top - rowHeight - 8;
      const pitched = highest <= lowest && projects.scrollHeight <= projects.clientHeight;
      renderer.setCamp(tents, pitched ? Math.min(lowest, Math.max(highest, vh * 0.78)) / vh : null);
      home.dataset.camp = String(pitched);
    };
    // Snow settles on the search bar. Where Home scrolls (landscape phones) the bar moves under it, so there it only falls.
    const fitSnow = () => {
      const bar = barRef.current;
      const arrival = stops[0];
      if (!snow || !bar || !arrival) return;
      snow.resize(vw, vh);
      const box = bar.getBoundingClientRect();
      const fits = arrival.scrollHeight <= arrival.clientHeight;
      snow.setLedge(fits ? { x: (box.left + a.cam * 0.38 * vw) / vw, y: box.top / vh, w: box.width / vw } : null);
    };
    let tent = -1; // under the pointer
    const tentUnder = (x: number, y: number) => {
      if (!renderer || a.target !== 2 || Math.abs(a.cam - 2) > 0.01) return -1;
      const reach = 6; // CSS pixels of slack around the sprite
      return renderer.tents(a.cam).findIndex((b) =>
        x >= b.x * vw - reach && x <= (b.x + b.w) * vw + reach && y >= b.y * vh - reach && y <= (b.y + b.h) * vh + reach);
    };
    const pointAtTent = (i: number) => {
      if (tent === i) return;
      tent = i;
      home.style.cursor = i < 0 ? "" : "pointer";
      const repo = reposRef.current[i];
      if (repo) setTip(repo.name, `Pushed ${relativeDay(repo.pushedAt, new Date())}`);
      kick();
    };

    // The hovered (or tapped, or explorer-picked) week. Its marker glides along the ridge in year position `u`,
    // and the readout is placed from the marker every frame, so both ride the camera with the range.
    const tip = tipRef.current;
    const hover = { week: -1, on: false, u: 0, v: 0, vis: 0 };
    // The readout's size (measured when its text changes) and, while it shows, its box and opacity: the summit label yields to it.
    let tipSize = { w: 0, h: 0 };
    let tipBox: { x: number; y: number; w: number; h: number; alpha: number } | null = null;
    // A week picked (by keyboard) while the camera is still on its way to Activity; shown once it arrives.
    let pending = -1;
    const setTip = (title: string, detail: string) => {
      if (!tip) return;
      tip.children[0].textContent = title;
      tip.children[1].textContent = detail;
      tipSize = { w: tip.offsetWidth, h: tip.offsetHeight };
    };
    const weekU = (wi: number) => (weeks.length > 1 ? wi / (weeks.length - 1) : 0);
    const hoverAlpha = () => (hover.week < 0 ? 0 : hover.vis * clamp01(1 - Math.abs(a.cam - 1) / READOUT_FADE));
    const hoverMoving = () => hover.week >= 0 && (hover.u !== weekU(hover.week) || hover.vis !== (hover.on ? 1 : 0));
    const stepHover = (dt: number) => {
      if (a.target !== 1) {
        hover.on = false;
        pending = -1;
        if (monthRef.current && Math.abs(a.cam - 1) >= READOUT_FADE) dropMonth();
      }
      if (monthRef.current && !hover.on && nearActivity()) selectMonth(monthRef.current);
      if (pending >= 0 && nearActivity()) {
        selectWeek(pending);
        pending = -1;
      }
      if (hover.week < 0) return;
      const goal = hover.on ? 1 : 0;
      const u = weekU(hover.week);
      if (a.reduce) {
        hover.vis = goal;
        hover.u = u;
        hover.v = 0;
        return;
      }
      const vis = easeTowards(hover.vis, goal, READOUT_TAU, dt);
      hover.vis = Math.abs(goal - vis) < 0.01 ? goal : vis;
      // Settles within a hundredth of a week.
      [hover.u, hover.v] = smoothDamp(hover.u, u, hover.v, MARKER_GLIDE, dt, 0.01 / weeks.length);
    };
    const placeTip = () => {
      if (!tip) return;
      if (a.target !== 2) pointAtTent(-1);
      const box = tent < 0 ? undefined : renderer?.tents(a.cam)[tent];
      if (box) {
        tipBox = null;
        write(tip, "opacity", "1");
        write(tip, "transform", `translate(${Math.max(8, Math.min(vw - tipSize.w - 8, box.x * vw))}px, ${box.y * vh - tipSize.h - 10}px)`);
        return;
      }
      const alpha = hoverAlpha();
      write(tip, "opacity", String(alpha));
      tipBox = null;
      if (!alpha || !renderer) return;
      // The exact (unsnapped) crest, so the readout slides smoothly instead of stepping a pixel column at a time.
      const c = renderer.crestAt(hover.u, a.cam, true);
      tipBox = { x: Math.min(vw - 190, c.x * vw + 14), y: c.y * vh - 64, ...tipSize, alpha };
      write(tip, "transform", `translate(${tipBox.x}px, ${tipBox.y}px)`);
    };

    const place = () => {
      const cam = a.cam;
      stops.forEach((el, i) => {
        if (!el) return;
        const o = Math.max(0, 1 - Math.abs(cam - i) * 1.8);
        write(el, "transform", `translateX(${(i - cam) * 38}vw)`);
        write(el, "opacity", String(o));
        // Only stops in view keep a compositor layer. Visible ones keep it so their glass (a backdrop root) looks the same.
        write(el, "will-change", o > 0 ? "transform, opacity" : "auto");
        // Only the destination is interactive: stops the camera passes on a jump stay inert.
        const live = i === a.target && o > 0.6;
        if (el.inert === live) {
          if (!live && el.contains(document.activeElement) && !a.focusNext) a.focusNext = () => headingRefs.current[a.target];
          el.inert = !live;
        }
      });
      // At Home the header mark is hidden; if it still has focus (the 1 key, history, a palette pick), Home's heading takes it.
      if (!a.focusNext && a.target === 0 && document.activeElement === markRef.current) a.focusNext = () => headingRefs.current[0];
      if (a.focusNext && stops[a.target]?.inert === false) {
        a.focusNext()?.focus();
        a.focusNext = null;
      }
      placeTip();
      // Only the hero reads --wd; setting it on the hero alone keeps the rest of the page out of the style recalc.
      const hero = headingRefs.current[0];
      if (hero) write(hero, "--wd", `${100 + Math.min(1, cam) * 25}%`);
      if (markRef.current) write(markRef.current, "opacity", String(Math.min(1, cam * 2)));
      const summit = summitRef.current;
      if (summit && renderer) {
        const s = renderer.summit(cam);
        // The text stands on the exact crest, placed with a transform: it rides the camera with the range instead of stepping
        // a pixel column at a time (and bobbing along the slope between steps), and moves without a layout.
        const x = s.x * vw;
        const top = s.y * vh - label.h - label.leader + 4;
        // A week readout over the label fades it out, so the two never print on top of each other.
        const under = tipBox && boxesOverlap(tipBox, { x: label.flip ? x - label.w : x, y: top, w: label.w, h: label.h }) ? tipBox.alpha : 0;
        write(summit, "opacity", String(clamp01(1 - Math.abs(cam - 1) * 2.5) * (1 - under)));
        write(summit, "transform", `translate3d(${x}px, ${top}px, 0)`);
        // The 1px leader reaches the range as drawn in the column it crosses, ending a few pixels into its first row.
        const row = renderer.frontRow((x + (label.flip ? -0.5 : 0.5)) / vw);
        const lead = row === null ? label.leader : Math.max(0, row * vh + 4 - top - label.h);
        write(summit, "--lead", `${lead}px`);
      }
    };
    const paint = () => {
      const alpha = hoverAlpha();
      const scheme = a.light ? "light" : "dark";
      const lit = monthRef.current;
      renderer?.draw({
        cam: a.cam,
        t: a.t,
        scheme,
        sky: skyNow(scheme),
        span: lit && { from: lit.from, to: lit.to, alpha: clamp01(1 - Math.abs(a.cam - 1) / READOUT_FADE) },
        tent: tent < 0 ? reposRef.current.findIndex(({ name }) => name === openRepoRef.current) : tent,
        marker: alpha ? { u: hover.u, alpha } : null,
        snow,
      });
    };
    const draw = () => {
      if (onScreen) paint();
    };

    // Full rate while the camera moves, ~20 fps for idle drift, which stops with reduced motion or when the page is hidden.
    const frame = (now: number) => {
      a.raf = 0;
      if (document.hidden) return;
      // Ease until the last step is under a quarter pixel (the summit moves a viewport width per stop), so arriving never snaps.
      const moving = Math.abs(a.target - a.cam) * vw > 0.25;
      const gliding = hoverMoving();
      const drifting = !a.reduce && onScreen;
      // Idle frames wait for the drift's own 50 ms beat, not 50 ms after the last camera frame, so arriving never skips a step.
      const playing = !!snow?.busy();
      if (!moving && !gliding && !playing && drifting && now - a.tick < 50) {
        a.raf = requestAnimationFrame(frame);
        return;
      }
      const dt = Math.min(34, a.last ? now - a.last : 16.7);
      if (moving) a.cam += (a.target - a.cam) * (1 - Math.pow(0.93, dt / 16.7));
      else a.cam = a.target;
      // The drift keeps its 50 ms step through pans too, so a stop's range is already drifting as it arrives.
      if (drifting && now - a.tick >= 50) {
        a.t += 1.2;
        a.tick = now;
      }
      stepHover(dt);
      if (a.target !== 0) dropBall(now);
      // An idle frame is a whole drift beat long, past dt's cap for the camera.
      snow?.step(Math.min(100, a.last ? now - a.last : 16.7) / 1000, a.cam, a.reduce);
      draw();
      place();
      a.last = now;
      if (moving || drifting || hoverMoving() || snow?.busy()) a.raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!a.raf && !document.hidden) a.raf = requestAnimationFrame(frame);
    };
    kickRef.current = kick;

    let live = true;
    const resize = () => {
      if (!live || !vw || !vh) return;
      renderer?.resize(vw, vh);
      fitSummit();
      fitCamp();
      fitSnow();
      // Resizing clears the canvas; the visibility observer reports a task later, so repaint now.
      paint();
      place();
    };
    refreshCampRef.current = () => {
      if (!live) return;
      tent = -1;
      home.style.cursor = "";
      fitCamp();
      kick();
    };
    // The canvas fills the viewport once the page is live, so its box is the viewport size (it is 0 while hidden).
    const sized = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      vw = width;
      vh = height;
      resize();
    });
    // A busy page reports hidden (before mount) and shown in one batch: only the last entry is current.
    const seen = new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (!onScreen) return;
      a.last = 0;
      draw();
      kick();
    });

    const fromHash = () => {
      const { hash } = window.location;
      const i = stopFromHash(hash);
      if (i === null) return;
      const canonicalHash = stopHash(i);
      if (hash && hash !== canonicalHash) window.history.replaceState(window.history.state, "", canonicalHash);
      go(i, false);
    };

    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteQuery((query) => query === null ? "" : null);
        return;
      }
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (paletteOpenRef.current) {
        // The mounted dialog handles its own keys before they reach this listener.
        if (e.isComposing) return;
        if (e.key === "Escape") {
          e.preventDefault();
          setPaletteOpen(false);
        } else if (e.key.length === 1 || e.key === "Backspace") {
          e.preventDefault();
          setPaletteQuery((query) => {
            if (query === null) return null;
            return e.key === "Backspace" ? query.slice(0, -1) : query + e.key;
          });
        }
        return;
      }
      if ((e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key === "ArrowRight" || e.key === "]") go(a.target + 1);
      else if (e.key === "ArrowLeft" || e.key === "[") go(a.target - 1);
      else if (/^[1-4]$/.test(e.key)) go(Number(e.key) - 1);
      else if (e.key === "/") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };

    const wheel = createWheelGesture();
    const scrollable = (target: EventTarget | null) => (target as Element | null)?.closest?.("[data-scroll], dialog");
    // On short screens a stop can be taller than the viewport and scrolls itself; vertical gestures there scroll it.
    const overflows = (target: EventTarget | null) => {
      const el = (target as Element | null)?.closest?.("[data-stop]");
      return !!el && el.scrollHeight > el.clientHeight;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || scrollable(e.target)) return;
      const across = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (!across && overflows(e.target)) return;
      const step = wheel(wheelPixels(across ? e.deltaX : e.deltaY, e.deltaMode, window.innerHeight), e.timeStamp);
      if (step) go(a.target + step);
    };

    // The snow on the search bar: a pointer passing through rolls it into balls, and a press picks a ball up.
    const atHome = () => a.target === 0 && a.cam < 0.01 && !paletteOpenRef.current;
    const overCopy = (target: EventTarget | null) => !!(target as Element | null)?.closest?.("a, button, header, nav, dialog");
    const snowMove = (x: number, y: number, at: number, free: boolean) => {
      if (!snow || !atHome()) return;
      snow.move(x / vw, y / vh, at, free);
      if (snow.busy()) kick();
    };
    const snowPress = (x: number, y: number, at: number) => {
      if (!snow || !atHome() || !snow.press(x / vw, y / vh, at)) return false;
      kick();
      return true;
    };
    function dropBall(at: number) {
      if (!snow?.holding()) return;
      snow.release(at);
      home!.style.cursor = "";
      kick();
    }
    const onSnowPointer = (e: PointerEvent) => {
      if (!snow || e.pointerType === "touch") return; // Touches come through the touch events, which a pan never cancels.
      if (e.type === "pointermove") {
        const free = !overCopy(e.target);
        // Released outside the window: no pointerup came.
        if (snow.holding() && !(e.buttons & 1)) dropBall(e.timeStamp);
        snowMove(e.clientX, e.clientY, e.timeStamp, free);
        if (atHome()) home.style.cursor = snow.holding() ? "grabbing" : free && snow.over(e.clientX / vw, e.clientY / vh) ? "grab" : "";
      } else if (e.type === "pointerdown") {
        if (e.button === 0 && !overCopy(e.target) && snowPress(e.clientX, e.clientY, e.timeStamp)) home.style.cursor = "grabbing";
      } else dropBall(e.timeStamp);
    };
    // Dragging a ball must not select the copy it passes.
    const onMouseDown = (e: globalThis.MouseEvent) => {
      if (snow?.holding()) e.preventDefault();
    };
    let rolling: number | null = null; // the height a finger is rolling snow at
    const onTouchMove = (e: TouchEvent) => {
      const { clientX, clientY } = e.changedTouches[0];
      snowMove(clientX, rolling === null ? clientY : rolling * vh, e.timeStamp, rolling !== null);
    };

    let touch: [number, number, boolean] | null = null;
    const onTouchStart = (e: TouchEvent) => {
      const { clientX, clientY } = e.touches[0];
      rolling = null;
      if (e.touches.length === 1 && !overCopy(e.target)) {
        const carrying = snowPress(clientX, clientY, e.timeStamp);
        if (!carrying && atHome()) rolling = snow?.rollLine(clientX / vw, clientY / vh) ?? null;
        if (carrying || rolling !== null) {
          touch = null; // Playing with the snow, not swiping to the next stop.
          return;
        }
      }
      touch = e.touches.length === 1 && !scrollable(e.target) ? [e.touches[0].clientX, e.touches[0].clientY, overflows(e.target)] : null;
    };
    const onTouchCancel = (e: TouchEvent) => {
      dropBall(e.timeStamp);
      touch = null;
    };
    const onTouchEnd = (e: TouchEvent) => {
      dropBall(e.timeStamp);
      if (!touch) return;
      const dx = e.changedTouches[0].clientX - touch[0];
      const dy = e.changedTouches[0].clientY - touch[1];
      const across = Math.abs(dx) > Math.abs(dy);
      const v = across ? dx : dy;
      if (Math.abs(v) > 50 && (across || !touch[2])) go(a.target - Math.sign(v));
      touch = null;
    };

    // Name the week under the pointer (or the tap, or the explorer's pick) while Activity is in view.
    function nearActivity() {
      return a.target === 1 && Math.abs(a.cam - 1) <= READOUT_REACH;
    }
    function selectWeek(wi: number) {
      if (!tip) return;
      setTip(`Week of ${weekLabel(data.calendar.start, wi)}`, contributions(weeks[wi]));
      moveMarker(wi);
    }
    // The month's readout stands on its busiest week.
    function selectMonth(picked: Month) {
      setTip(picked.label, contributions(picked.total));
      moveMarker(picked.week);
    }
    function dropMonth() {
      monthRef.current = null;
      setMonth(null);
    }
    function moveMarker(wi: number) {
      // A marker that was hidden appears on its week; a showing one glides there along the ridge,
      // dropping any speed it still carries towards a week on the other side.
      if (hover.week < 0 || hover.vis === 0) [hover.u, hover.v] = [weekU(wi), 0];
      else if (hover.v * (weekU(wi) - hover.u) < 0) hover.v = 0;
      hover.week = wi;
      hover.on = true;
    }
    const showWeek = (wi: number) => {
      if (!tip || !renderer) return;
      if (!nearActivity()) {
        pending = a.target === 1 ? wi : -1;
        return;
      }
      // Already the week on show (a pointer moving within it): nothing to redraw.
      if (hover.on && hover.week === wi) return;
      selectWeek(wi);
      kick();
    };
    const hideWeek = () => {
      if (!hover.on) return;
      // A lit month takes its readout back when the pointer leaves the week it was naming.
      if (monthRef.current) {
        selectMonth(monthRef.current);
        kick();
        return;
      }
      hover.on = false;
      kick();
    };
    showWeekRef.current = (wi) => {
      dropMonth();
      hover.on = false; // The same week can be on show under the month's name.
      showWeek(wi);
    };
    showMonthRef.current = (picked) => {
      monthRef.current = picked;
      setMonth(picked);
      hover.on = false;
      kick();
    };
    const onPointer = (e: PointerEvent) => {
      if (!tip || !renderer) return;
      // Touch has no hover: a tap names its week, and swipes are left to navigation.
      if (e.pointerType === "touch" && e.type === "pointermove") return;
      if (e.pointerType !== "touch") pointAtTent((e.target as Element | null)?.closest?.("a, button, ul, header, nav, dialog") ? -1 : tentUnder(e.clientX, e.clientY));
      if (!nearActivity()) return hideWeek();
      if ((e.target as Element | null)?.closest?.("a, button, h2, p, dl, header, nav, dialog")) return hideWeek();
      const u = renderer.ridgeU(e.clientX / vw, a.cam);
      if (u < 0 || u > 1 || e.clientY < vh * 0.45) return hideWeek();
      const wi = Math.round(u * (weeks.length - 1));
      if (e.type === "pointerdown") {
        weekRef.current = wi;
        setWeek(wi);
        return showWeekRef.current(wi);
      }
      showWeek(wi);
    };

    // A tent opens its repo in the list, which is also how the keyboard and screen readers reach it.
    const onClick = (e: globalThis.MouseEvent) => {
      if ((e.target as Element | null)?.closest?.("a, button, ul, header, nav, dialog")) return;
      const repo = reposRef.current[tentUnder(e.clientX, e.clientY)];
      if (repo) openRepoByName(repo.name);
    };

    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(a.raf);
        a.raf = 0;
      } else {
        a.last = 0;
        kick();
      }
    };

    // The canvas shows once the page is live; the observers then size it, draw it and start the drift.
    sized.observe(canvas);
    seen.observe(canvas);
    // Mona Sans changes the copy's line breaks, so fit the summit again once it loads.
    document.fonts?.ready.then(resize);
    fromHash();
    a.cam = a.target;
    place();
    kick();
    setNow(new Date());

    window.addEventListener("hashchange", fromHash);
    window.addEventListener("popstate", fromHash);
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });
    for (const type of SNOW_POINTER) window.addEventListener(type, onSnowPointer, { passive: true });
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("pointerdown", onPointer, { passive: true });
    window.addEventListener("click", onClick);
    // With the drift off nothing else redraws, so the sky keeps time here.
    const minute = window.setInterval(kick, 60_000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      live = false;
      cancelAnimationFrame(a.raf);
      a.raf = 0;
      kickRef.current = () => {};
      refreshCampRef.current = () => {};
      sized.disconnect();
      seen.disconnect();
      window.removeEventListener("hashchange", fromHash);
      window.removeEventListener("popstate", fromHash);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchcancel", onTouchCancel);
      for (const type of SNOW_POINTER) window.removeEventListener(type, onSnowPointer);
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("click", onClick);
      window.clearInterval(minute);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [data.calendar.start, go, openRepoByName, setPaletteOpen, weeks]);

  // Media preferences feed the loop without restarting it.
  useEffect(() => {
    const a = anim.current;
    a.reduce = reduce;
    a.light = light;
    if (reduce) a.cam = a.target;
    a.last = 0;
    kickRef.current();
  }, [reduce, light]);

  // Plain primary clicks walk in place; modified or other-button clicks keep the browser's link behaviour.
  const goLink = (i: StopIndex, focusHeading = false) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (focusHeading) anim.current.focusNext = () => headingRefs.current[i];
    go(i);
  };
  const onWeekKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = WEEK_STEPS[e.key];
    if (step === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); // Keeps the arrows from walking to another stop.
    const wi = Math.max(0, Math.min(weeks.length - 1, weekRef.current + step));
    weekRef.current = wi;
    setWeek(wi);
    showWeekRef.current(wi);
  };
  const stopRef = (i: number) => (el: HTMLElement | null) => { stopRefs.current[i] = el; };
  const headingRef = (i: number) => (el: HTMLHeadingElement | null) => { headingRefs.current[i] = el; };
  // Old links (#camp and friends) land on their stop in the static page; once mounted, the hash router redirects them.
  const legacyAnchor = (i: StopIndex) => !ready && <span id={STOPS[i].legacy} />;

  return (
    <div ref={homeRef} className={styles.home} data-home="" data-scene="" data-ready={ready ? "" : undefined}>
      <a
        className={styles.skip}
        href={stopHash(0)}
        onClick={(e) => { e.preventDefault(); headingRefs.current[stop]?.focus(); }}
      >
        Skip to content
      </a>
      <canvas ref={canvasRef} className={styles.sky} aria-hidden="true" />

      <header className={`${styles.header} ${styles.gut}`}>
        <a ref={markRef} className={styles.mark} href={stopHash(0)} onClick={goLink(0, true)} aria-hidden={ready && stop === 0} tabIndex={ready && stop === 0 ? -1 : undefined}>Lu</a>
        <span className={styles.num} data-needs-js="">
          <span aria-hidden="true">{`0${stop + 1}/04`}</span>
          <span className={styles.sr}>{`Section ${stop + 1} of ${STOPS.length}: ${STOPS[stop].title}`}</span>
        </span>
      </header>

      <main>
        <section id={STOPS[0].id} ref={stopRef(0)} className={`${styles.stop} ${styles.gut}`} data-stop="0" aria-label={STOPS[0].title}>
          <h1 ref={headingRef(0)} className={`${styles.big} ${styles.hero}`} tabIndex={-1}>{legacyAnchor(0)}{now && isChristmas(now) && <SantaHat className={styles.hat} />}Lu</h1>
          <p className={styles.intro}>Writing Linux, Android and Rust software on GitHub as {data.login} since {data.since}.</p>
          <button ref={barRef} type="button" className={`${styles.glass} ${styles.bar}`} aria-keyshortcuts={shortcut?.aria} data-needs-js="" onClick={() => setPaletteOpen(true)}>
            <span className={styles.query}>Search projects, sections and months…</span>
            {shortcut && <>
              <kbd className={styles.kbd}>{shortcut.text}</kbd>
              <span className={`${styles.px} ${styles.hint}`}>or → for the next section</span>
            </>}
          </button>
        </section>

        <section id={STOPS[1].id} ref={stopRef(1)} className={`${styles.stop} ${styles.gut}`} data-stop="1" aria-label={STOPS[1].title}>
          <h2 ref={headingRef(1)} className={styles.lede} tabIndex={-1}>
            {legacyAnchor(1)}{headline.lead}<em>{headline.total}</em>{headline.rest}
          </h2>
          <p id="activity-period" aria-hidden="true" className={`${styles.px} ${styles.period}`}>Last 12 months</p>
          <dl className={styles.stats} aria-labelledby="activity-period">
            <div><dt>Pull requests</dt><dd>{number.format(data.totals.pullRequests)}</dd></div>
            <div><dt>Commits</dt><dd>{number.format(data.totals.commits)}</dd></div>
            <div><dt>Issues</dt><dd>{number.format(data.totals.issues)}</dd></div>
            <div><dt>Repos touched</dt><dd>{number.format(data.totals.reposTouched)}</dd></div>
            <div><dt>Longest streak</dt><dd>{number.format(longestStreak(data.calendar.days))} days</dd></div>
            <div><dt>Busiest day</dt><dd>{number.format(busiest.count)}, {shortDate(busiest.date)}</dd></div>
          </dl>
          {/* The range as a keyboard control: arrow keys step through the weeks and name each one. */}
          {ready && <div
            ref={graphRef}
            className={styles.graph}
            role="slider"
            tabIndex={0}
            aria-label="Weekly contributions"
            aria-valuemin={1}
            aria-valuemax={weeks.length}
            aria-valuenow={week + 1}
            aria-valuetext={month ? `${month.label}: ${contributions(month.total)}` : `Week of ${weekLabel(data.calendar.start, week)}: ${contributions(weeks[week] ?? 0)}${week === peakWeek ? ", busiest week" : ""}`}
            data-graph=""
            data-needs-js=""
            onKeyDown={onWeekKey}
            onFocus={(e) => { if (!monthRef.current && e.currentTarget.matches(":focus-visible")) showWeekRef.current(weekRef.current); }}
          />}
        </section>

        <section id={STOPS[2].id} ref={stopRef(2)} className={`${styles.stop} ${styles.gut}`} data-stop="2" aria-label={STOPS[2].title}>
          <div className={styles.projects}>
            <div>
              <h2 ref={headingRef(2)} className={`${styles.big} ${styles.title}`} tabIndex={-1}>{legacyAnchor(2)}{STOPS[2].title}</h2>
              <p className={`${styles.px} ${styles.sub}`}>Repos by most recent push.{ready && " Open one to read more."}</p>
              {ready && <p className={`${styles.px} ${styles.sub} ${styles.campHint}`}>Every tent is a repo. A lit fire means a push this week.</p>}
            </div>
            <ul ref={listRef} className={`${styles.glass} ${styles.list}`} data-scroll="" data-repos={reposSource}>
              {repos.map((repo) => {
                const open = openRepo === repo.name;
                const panel = `repo-${repo.name}`;
                const head = (
                  <>
                    <b translate="no">{repo.name}</b>
                    <span className={styles.px}>{repo.language ?? ""}</span>
                    {repo.description && <span className={styles.desc}>{repo.description}</span>}
                  </>
                );
                return (
                  <li key={repo.name} className={styles.repo} data-open={open} data-repo={repo.name}>
                    {ready ? (
                      <button
                        type="button"
                        className={styles.head}
                        ref={(el) => { if (el) repoRefs.current.set(repo.name, el); else repoRefs.current.delete(repo.name); }}
                        aria-expanded={open}
                        aria-controls={panel}
                        onClick={() => setOpenRepo(open ? null : repo.name)}
                      >
                        {head}
                      </button>
                    ) : (
                      // Static layout: no disclosure, every repo's details show.
                      <div className={styles.head}>{head}</div>
                    )}
                    <div id={panel} className={styles.more} hidden={ready && !open} data-repo-panel="">
                      <span className={styles.px}>
                        Pushed <time dateTime={repo.pushedAt}>{now ? relativeDay(repo.pushedAt, now) : shortDate(repo.pushedAt, true)}</time>
                      </span>
                      <a className={styles.px} href={repo.url}>View on GitHub</a>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section id={STOPS[3].id} ref={stopRef(3)} className={`${styles.stop} ${styles.gut}`} data-stop="3" aria-label={STOPS[3].title}>
          <h2 ref={headingRef(3)} className={`${styles.big} ${styles.title}`} tabIndex={-1}>{legacyAnchor(3)}{STOPS[3].title}</h2>
          <p className={`${styles.px} ${styles.sub}`}>Where to find Lu.</p>
          <ul className={styles.links}>
            <li><span className={styles.px}>GitHub</span><a href={githubUrl} rel="me">github.com/{data.login}</a></li>
            <li><span className={styles.px}>Cal.com</span><a href="https://cal.com/luinbytes" rel="me">Book a call</a></li>
            <li><span className={styles.px}>Buy Me a Coffee</span><a href="https://buymeacoffee.com/luinbytes" rel="me">Buy me a coffee</a></li>
            <li><span className={styles.px}>X</span><a href="https://x.com/x6c75" rel="me">x.com/x6c75</a></li>
          </ul>
        </section>
      </main>

      <div ref={summitRef} className={styles.summit} aria-hidden="true" data-needs-js="">
        <b>{number.format(weeks[peakWeek] ?? 0)}</b>
        <span>week of {weekLabel(data.calendar.start, peakWeek)}</span>
      </div>
      <div ref={tipRef} className={`${styles.glass} ${styles.tip}`} aria-hidden="true" data-needs-js="" data-tip="">
        <div />
        <div />
      </div>

      <nav ref={navRef} className={`${styles.way} ${styles.gut}`} aria-label="Sections">
        {STOPS.map(({ index, id, title }) => (
          <Fragment key={id}>
            {index > 0 && <span className={styles.track} aria-hidden="true" />}
            <a className={styles.wp} href={stopHash(index)} aria-current={ready && stop === index ? "step" : undefined} onClick={goLink(index)}>
              <i aria-hidden="true" />
              <span>{title}</span>
            </a>
          </Fragment>
        ))}
      </nav>

      <CommandPalette open={paletteOpen} initialQuery={paletteQuery ?? ""} onOpenChange={setPaletteOpen} data={liveData} onGoStop={go} onOpenRepo={openRepoByName} onOpenMonth={openMonth} />
    </div>
  );
}
