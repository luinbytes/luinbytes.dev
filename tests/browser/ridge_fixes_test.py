"""Regression tests for the Ridge review fixes. Stops are addressed by index, not name."""

import itertools
import math
import os
import re
import signal
import subprocess
import unittest
from datetime import date, datetime, time, timedelta
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

from browser_test import (
    GITHUB_API, LEGACY_HASHES, MAC_USER_AGENT, SNAPSHOT, fulfill_github, pin_sky, stub_github_api, test_port, wait_for_preview,
)

ANDROID_USER_AGENT = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36"
SHORT_VIEWPORTS = ((844, 390), (667, 375), (568, 320))
WEEKS = [sum(SNAPSHOT["calendar"]["days"][i:i + 7]) for i in range(0, len(SNAPSHOT["calendar"]["days"]), 7)]


def contributions(count: int) -> str:
    return f"{count:,} contribution{'' if count == 1 else 's'}"

# The hover marker is drawn into the canvas in two exact palette colours; its ring (the front range's own colour) can never
# come out of the dithered quantiser, so its pixels find the marker. Returns its centre in canvas pixels.
MARKER_RING = {"dark": (0x17, 0x0C, 0x3A), "light": (0x6C, 0x4A, 0x7C)}
FIND_MARKER = """(ring) => {
  const canvas = document.querySelector('canvas');
  const W = canvas.width, H = canvas.height;
  const d = canvas.getContext('2d').getImageData(0, 0, W, H).data;
  let x0 = W, x1 = -1, y0 = H, y1 = -1, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] !== ring[0] || d[i + 1] !== ring[1] || d[i + 2] !== ring[2]) continue;
    const p = i / 4, x = p % W, y = (p - x) / W;
    n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return n ? { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, n, W, H } : null;
}"""
# Records the marker (and the readout) now and on every animation frame after until every condition in `until` holds or 240 frames pass:
# `column` (the whole marker shows in that canvas column), `tip` (the readout's opacity) and `rest` (the camera rests on that stop).
SAMPLE_FRAMES = """([ring, until]) => {
  const find = """ + FIND_MARKER + """;
  const stop = (s) => (until.column === undefined || (s.marker && s.marker.cx === until.column && s.marker.n === 8))
    && (until.tip === undefined || s.tip.opacity === until.tip)
    && (until.rest === undefined || document.querySelector(`main section[data-stop="${until.rest}"]`).style.opacity === '1');
  const tip = document.querySelector('[data-tip]');
  const samples = [];
  window.__frames = new Promise((resolve) => {
    const tick = () => {
      const box = tip.getBoundingClientRect();
      const s = { marker: find(ring), tip: { x: box.left, y: box.top, opacity: Number(tip.style.opacity || 0) } };
      samples.push(s);
      if (stop(s) || samples.length >= 240) resolve(samples); else requestAnimationFrame(tick);
    };
    tick();
  });
}"""
# Counts canvas frames drawn (the renderer puts one image per frame).
COUNT_DRAWS = """(() => {
  const put = CanvasRenderingContext2D.prototype.putImageData;
  window.__draws = 0;
  CanvasRenderingContext2D.prototype.putImageData = function (...args) { window.__draws++; return put.apply(this, args); };
})();"""
# A stepped animation clock for frame-by-frame checks: requestAnimationFrame callbacks and performance.now only advance when
# the test runs a frame (window.__frame), 12.5 ms at a time, so the 50 ms drift step lands on every 4th frame and no check
# depends on the host's frame rate or on dropped frames. window.__onScreen settles once the page has seen its canvas on screen
# (the sky only drifts from then), so no frame runs before the page knows it may drift.
STEPPED_CLOCK = """(() => {
  let now = 0, id = 0, queue = new Map(), seen;
  window.__onScreen = new Promise((resolve) => { seen = resolve; });
  const Observer = window.IntersectionObserver;
  window.IntersectionObserver = class extends Observer {
    constructor(callback, options) {
      super((entries, observer) => {
        callback(entries, observer);
        if (entries.some((e) => e.isIntersecting && e.target instanceof HTMLCanvasElement)) seen();
      }, options);
    }
  };
  window.requestAnimationFrame = (cb) => { queue.set(++id, cb); return id; };
  window.cancelAnimationFrame = (i) => { queue.delete(i); };
  performance.now = () => now;
  window.__frame = () => {
    now += 12.5;
    const run = queue;
    queue = new Map();
    for (const cb of run.values()) cb(now);
  };
})();"""
# Runs frames on the stepped clock until stop `rest` comes to rest (its opacity is exactly 1 only there) and `extra` more,
# or `count` frames, recording the reader before the first and after each. Waits for the fonts first: they refit the range.
def step(read: str) -> str:
    return """async ({ rest, extra = 0, count, args }) => {
  await document.fonts.ready;
  await window.__onScreen;
  const fn = """ + read + """;
  const resting = () => rest !== undefined && document.querySelector(`main section[data-stop="${rest}"]`).style.opacity === '1';
  const samples = [{ ...fn(args), rest: resting() }];
  let left = extra;
  while (samples.length <= 600 && (count !== undefined ? samples.length <= count : !resting() || left-- > 0)) {
    window.__frame();
    samples.push({ ...fn(args), rest: resting() });
  }
  return samples;
}"""
# Runs n frames on the stepped clock, once the page has seen its canvas.
RUN_FRAMES = "async (n) => { await window.__onScreen; for (let i = 0; i < n; i++) window.__frame(); }"
# The summit label's box, and the camera (from Activity's stop transform).
READ_SUMMIT = """() => {
  const label = document.querySelector('[data-home] > [aria-hidden="true"]:has(> b)');
  const box = label.getBoundingClientRect();
  const ridge = document.querySelector('main section[data-stop="1"]');
  return { cam: 1 - parseFloat(ridge.style.transform.slice('translateX('.length)) / 38, x: box.left, y: box.top,
    opacity: Number(label.style.opacity), flip: label.dataset.flip };
}"""
# A hash of every canvas pixel.
READ_CANVAS = """() => {
  const canvas = document.querySelector('canvas');
  const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619);
  return { canvas: h >>> 0 };
}"""
# Where the summit's leader ends against the range as drawn in the canvas column it crosses. The first front-range row is
# found from the pixels: the row from which the column is exactly the front range's own colours (its layer hazed towards its
# crest, through the 8 x 8 Bayer dither and 20-step posterising) for 8 rows running; failing that, allowing one channel a step
# off where the crest's height within its row tips the rounding. The sky and the far ranges never posterise to those colours.
LEADER_ON_RANGE = """(scheme) => {
  const P = scheme === 'dark'
    ? { l: [0x17, 0x0c, 0x3a], h: [0x8a, 0x3a, 0x80], bg: [0x09, 0x01, 0x22] }
    : { l: [0x6c, 0x4a, 0x7c], h: [0xf1, 0xbc, 0xb8], bg: [0xea, 0xdc, 0xea] };
  const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
    3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const label = document.querySelector('[data-home] > [aria-hidden="true"]:has(> b)');
  const canvas = document.querySelector('canvas');
  const W = canvas.width, H = canvas.height;
  const box = label.getBoundingClientRect();
  const x = label.dataset.flip === 'true' ? box.right - 0.5 : box.left + 0.5;
  const column = Math.floor((x / innerWidth) * W);
  const opacity = Number(label.style.opacity);
  if (column < 0 || column >= W) return { opacity, column: null };
  const d = canvas.getContext('2d').getImageData(column, 0, 1, H).data;
  // Channels off by one posterising step (or more: Infinity) at row y, for a crest at `top`.
  const off = (y, top) => {
    const ty = y / H, a = clamp01(0.32 * (1 - (ty - top) * 4)), mix = clamp01((ty - 0.74) * 2);
    const th = BAYER[(y & 7) * 8 + (column & 7)] / 64 - 0.5;
    let n = 0;
    for (let k = 0; k < 3; k++) {
      const l = P.l[k] + (P.h[k] - P.l[k]) * a;
      const diff = Math.abs(d[y * 4 + k] - Math.min(255, Math.max(0, Math.round((l + (P.bg[k] - l) * mix + th * 34) / 20) * 20)));
      n += diff === 0 ? 0 : diff === 20 ? 1 : Infinity;
    }
    return n;
  };
  // Exact runs first: a sky or far-range pixel can sit one step off the front range's colour just above its true first row.
  const find = (allowed) => {
    for (let r = 1; r < H - 8; r++) {
      for (let f = 0; f < 1; f += 1 / 32) {
        let n = 0;
        for (let y = r; y < r + 8 && n <= allowed; y++) n += off(y, (r - 1 + f) / H);
        if (n <= allowed) return r;
      }
    }
    return null;
  };
  const row = find(0) ?? find(1);
  const end = box.bottom + parseFloat(getComputedStyle(label, '::after').height);
  return { opacity, column, row, end, rowTop: row === null ? null : (row * innerHeight) / H, rowH: innerHeight / H };
}"""
NEXT_FRAME = "() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
# A y on the range (the topmost element, so a pointer there names a week) in screen column `x`, if any.
GRAPH_Y = """(x) => {
  for (let fy = 0.92; fy > 0.46; fy -= 0.01) if (document.elementFromPoint(x, innerHeight * fy)?.hasAttribute('data-graph')) return innerHeight * fy;
  return null;
}"""


def _ridge_level(weeks: list[int]):
    """lib/ridge/math.ts createRidgeShape().level, ported: the Gaussian-smoothed weekly curve, highest sample 1."""
    n = len(weeks)

    def raw(u: float) -> float:
        f = u * (n - 1)
        g = [math.exp(-(((f - i) / 1.5) ** 2)) for i in range(n)]
        return sum(w * k for w, k in zip(weeks, g)) / sum(g)

    top = max(raw(i / 299) for i in range(300))
    return lambda u: raw(u) / top


RIDGE_LEVEL = _ridge_level(WEEKS)


def front_top(fx: float, aspect: float, t: float = 0, cam: float = 1, rise: float = 0.52) -> float:
    """The drawn front-range top at screen fraction `fx` (lib/ridge/math.ts frontTop with the renderer's procedural range)."""
    x = (fx + cam) * 1000 * aspect / 1.6 + 6000 + t * 6
    noise = sum(math.sin(x * 0.0021 * k * 1.9 + k * k * 1.3) / k + math.sin(x * 0.0093 * k + k * 5.1) / (k * 4) for k in range(1, 7))
    rough = 0.7 - noise * 0.055
    u = (fx + cam - 1 - 0.05) / 0.9
    blend = min(1, min(u + 0.08, 1.08 - u) / 0.12) if -0.08 < u < 1.08 else 0
    return rough + (0.92 - rise * RIDGE_LEVEL(min(1, max(0, u))) - rough) * blend


def week_x(week: int, width: int) -> float:
    return width * (week / (len(WEEKS) - 1) * 0.9 + 0.05)


# Focuses every visible focusable in the active stop and reports any that end up off screen,
# under the header or the waypoints, or covered by something else.
CHECK_STOP_FOCUS = """(i) => {
  const stop = document.querySelector(`main section[data-stop="${i}"]`);
  const header = document.querySelector('header').getBoundingClientRect();
  const nav = document.querySelector('nav').getBoundingClientRect();
  const problems = [];
  const targets = [...stop.querySelectorAll('a[href], button, [tabindex]')]
    .filter((el) => el.getClientRects().length && el.getAttribute('role') !== 'slider');
  for (const el of targets) {
    el.focus();
    const name = `${el.tagName} ${el.textContent.trim().slice(0, 30)}`;
    if (document.activeElement !== el) { problems.push(`${name}: not focusable`); continue; }
    const r = el.getBoundingClientRect();
    if (r.top < header.bottom - 0.5 || r.bottom > nav.top + 0.5 || r.left < 0 || r.right > innerWidth + 0.5) {
      problems.push(`${name}: ${Math.round(r.top)}..${Math.round(r.bottom)} outside ${Math.round(header.bottom)}..${Math.round(nav.top)}`);
      continue;
    }
    const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 20), r.top + r.height / 2);
    if (!hit || !el.contains(hit)) problems.push(`${name}: covered by ${hit && hit.tagName}`);
  }
  return { checked: targets.length, problems };
}"""

# Measure text boxes after scrollport clipping, before the fixed chrome can cover them.
CHECK_CHROME_OVERLAP = """(end) => {
  const stop = document.querySelector('main section:not([inert])');
  stop.scrollTop = end ? stop.scrollHeight : 0;
  const chrome = [...document.querySelectorAll('header, nav')];
  const overlaps = [];
  for (const el of document.querySelectorAll('[data-home] *')) {
    if (el.closest('header, nav') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const label = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent.trim()).join(' ').trim();
    if (!label) continue;
    const box = el.getBoundingClientRect();
    if (box.right <= 0 || box.left >= innerWidth) continue;
    let top = Math.max(0, box.top);
    let bottom = Math.min(innerHeight, box.bottom);
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === 'visible') continue;
      const edge = parent.getBoundingClientRect().top + parent.clientTop;
      top = Math.max(top, edge);
      bottom = Math.min(bottom, edge + parent.clientHeight);
    }
    if (top >= bottom) continue;
    for (const bar of chrome) {
      const edge = bar.getBoundingClientRect();
      if (top < edge.bottom && bottom > edge.top) overlaps.push(`${label} overlaps ${bar.localName}`);
    }
  }
  return overlaps;
}"""


class RidgeFixesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        port = test_port()
        cls.base_url = f"http://127.0.0.1:{port}"
        server = subprocess.Popen(
            ["npm", "run", "preview", "--", "--host", "127.0.0.1", "--port", str(port)],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        cls.addClassCleanup(server.stdout.close)
        cls.addClassCleanup(cls.stop_preview, server)
        wait_for_preview(server, cls.base_url)
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        cls.browser = playwright.chromium.launch()
        cls.addClassCleanup(cls.browser.close)

    @staticmethod
    def stop_preview(server: subprocess.Popen) -> None:
        if server.poll() is None:
            os.killpg(server.pid, signal.SIGTERM)
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(server.pid, signal.SIGKILL)
                server.wait(timeout=10)

    def new_page(self, **options) -> Page:
        page = self.browser.new_page(**options)
        self.addCleanup(page.close)
        stub_github_api(page)
        pin_sky(page, options.get("color_scheme", "light"))
        return page

    def clocked_page(self, **options) -> Page:
        page = self.new_page(**options)
        page.add_init_script(STEPPED_CLOCK)
        return page

    def goto_home(self, page: Page, fragment: str = "") -> None:
        response = page.goto(f"{self.base_url}/{fragment}")
        self.assertEqual(response.status, 200)
        expect(page.locator("[data-home][data-ready]")).to_have_count(1)
        expect(page.locator("main section[inert]")).to_have_count(3)

    @staticmethod
    def stop(page: Page, index: int):
        return page.locator(f'main section[data-stop="{index}"]')

    def walk(self, page: Page, index: int) -> None:
        page.keyboard.press(str(index + 1))
        expect(page.locator(f'main section[data-stop="{index}"]:not([inert])')).to_have_count(1)
        expect(page.locator("main section:not([inert])")).to_have_count(1)

    @staticmethod
    def point_on_graph(page: Page) -> dict:
        """A viewport point where the week explorer (the range itself) is the topmost element."""
        point = page.evaluate("""() => {
          for (let fy = 0.92; fy > 0.45; fy -= 0.01) for (let fx = 0.3; fx < 0.9; fx += 0.05) {
            const x = innerWidth * fx, y = innerHeight * fy;
            if (document.elementFromPoint(x, y)?.hasAttribute('data-graph')) return { x, y };
          }
          return null;
        }""")
        assert point, "no part of the range is uncovered"
        return point

    def settle(self, page: Page, index: int) -> None:
        """Waits for the camera to come to rest on stop `index` (its opacity is exactly 1 only there)."""
        page.wait_for_function("(i) => document.querySelector(`main section[data-stop=\"${i}\"]`).style.opacity === '1'", arg=index)

    def marker(self, page: Page, scheme: str = "dark"):
        return page.evaluate(FIND_MARKER, list(MARKER_RING[scheme]))

    def wait_for_no_marker(self, page: Page, scheme: str = "dark") -> None:
        page.wait_for_function("(ring) => (" + FIND_MARKER + ")(ring) === null", arg=list(MARKER_RING[scheme]))

    def wait_for_marker_column(self, page: Page, column: int, scheme: str = "dark") -> None:
        page.wait_for_function("([ring, column]) => (" + FIND_MARKER + ")(ring)?.cx === column && (" + FIND_MARKER + ")(ring).n === 8",
                               arg=[list(MARKER_RING[scheme]), column])

    def open_weeks(self, page: Page, count: int = 2, gap: int = 10, start: int = 4) -> list[tuple[int, float, float]]:
        """Interior weeks (where the curve alone draws the crest) with an uncovered pointer spot: (week, x, y)."""
        width = page.viewport_size["width"]
        found = []
        for week in range(start, len(WEEKS) - 6):
            if found and week - found[-1][0] < gap:
                continue
            x = week_x(week, width)
            y = page.evaluate(GRAPH_Y, x)
            if y is not None:
                found.append((week, x, y))
            if len(found) == count:
                return found
        self.fail("not enough of the range is uncovered")

    def crest_row(self, page: Page, column: float) -> int:
        """The first front-range canvas row in `column`, from the ported ridge maths (camera at rest on Activity)."""
        width, height = page.viewport_size["width"], page.viewport_size["height"]
        rows = math.ceil(height / 4)
        return math.floor(front_top(column / math.ceil(width / 4), width / height) * rows) + 1

    # Hover marker and week readout (the canvas is 4 CSS px per pixel at 1440 x 900).
    def test_marker_sits_on_the_crest_of_the_hovered_week(self) -> None:
        for scheme in ("dark", "light"):
            page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme=scheme, reduced_motion="reduce")
            self.goto_home(page, "#activity")
            # The ported maths agrees with the page's own summit leader, which ends 4px into the biggest week's crest.
            summit = page.evaluate("""() => {
              const el = document.querySelector('[data-home] > [aria-hidden="true"]:has(> b)');
              const at = new DOMMatrix(el.style.transform);
              return { x: at.m41, y: at.m42 + el.offsetHeight + parseFloat(getComputedStyle(el).getPropertyValue('--leader')) - 4 };
            }""")
            self.assertAlmostEqual(summit["y"] / 900, front_top(summit["x"] / 1440, 1.6), delta=0.5 / 900)

            self.assertIsNone(self.marker(page, scheme))
            for week, x, y in self.open_weeks(page, 3):
                page.mouse.move(x, y)
                tip = page.locator("[data-tip]")
                expect(tip).to_contain_text(contributions(WEEKS[week]))
                column = math.floor(x / 4)
                self.wait_for_marker_column(page, column, scheme)
                marker = self.marker(page, scheme)
                self.assertEqual(marker["cy"], self.crest_row(page, column), f"{scheme} week {week}")
                # The readout stands just right of and above the marker.
                box = tip.bounding_box()
                self.assertAlmostEqual(box["x"], x + 14, delta=4)
                self.assertAlmostEqual(box["y"] + 64, marker["cy"] * 4, delta=6)
            # Leaving the range hides both.
            page.mouse.move(720, 100)
            expect(page.locator("[data-tip]")).to_have_css("opacity", "0")
            self.assertIsNone(self.marker(page, scheme))
            page.close()

    def test_marker_glides_along_the_ridge_between_weeks(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="no-preference")
        self.goto_home(page, "#activity")
        self.settle(page, 1)
        (a, ax, ay), (b, bx, by) = self.open_weeks(page, 2, gap=12)
        page.mouse.move(ax, ay)
        self.wait_for_marker_column(page, math.floor(ax / 4))
        page.wait_for_function("() => document.querySelector('[data-tip]').style.opacity === '1'")
        column_b = math.floor(bx / 4)
        page.evaluate(SAMPLE_FRAMES, [list(MARKER_RING["dark"]), {"column": column_b}])
        page.mouse.move(bx, by)
        samples = page.evaluate("window.__frames")
        columns = [s["marker"]["cx"] for s in samples]
        self.assertEqual(columns[-1], column_b)
        between = [s["marker"] for s in samples if math.floor(ax / 4) < s["marker"]["cx"] < column_b]
        self.assertGreaterEqual(len(between), 4, f"teleported: {columns}")
        self.assertEqual(columns, sorted(columns), "stepped back")
        for m in between:
            self.assertEqual(m["n"], 8)
            self.assertEqual(m["cy"], self.crest_row(page, m["cx"]), f"off the ridge at column {m['cx']}")
        # The readout rides along with the marker (on the exact crest, the marker on its pixel column) and names week B.
        for s in samples:
            self.assertTrue(-0.5 <= s["tip"]["x"] - 14 - s["marker"]["cx"] * 4 < 4.5, f"readout {s['tip']['x']} vs marker column {s['marker']['cx']}")
        tips = [s["tip"]["x"] for s in samples]
        self.assertEqual(tips, sorted(tips))
        expect(page.locator("[data-tip]")).to_contain_text(contributions(WEEKS[b]))

    def test_readout_follows_the_range_smoothly_into_and_out_of_activity(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="no-preference")
        self.goto_home(page, "#activity")
        self.settle(page, 1)
        # Far enough into the year that the week the pointer finds mid-pan is still an interior one.
        ((_, x, y),) = self.open_weeks(page, 1, start=20)
        self.walk(page, 0)
        self.settle(page, 0)
        # A hand resting on the range: pointer moves at one spot until the week shows, then stillness while the camera eases in.
        page.evaluate("""([x, y]) => {
          const tip = document.querySelector('[data-tip]');
          const nudge = () => {
            if (Number(tip.style.opacity) > 0) return;
            document.elementFromPoint(x, y)?.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true }));
            requestAnimationFrame(nudge);
          };
          requestAnimationFrame(nudge);
        }""", [x, y])
        page.evaluate(SAMPLE_FRAMES, [list(MARKER_RING["dark"]), {"tip": 1, "rest": 1}])
        page.keyboard.press("2")
        frames = [s["tip"] for s in page.evaluate("window.__frames") if s["tip"]["opacity"] > 0]
        xs = [f["x"] for f in frames]
        ys = [f["y"] for f in frames]
        opacity = [f["opacity"] for f in frames]
        self.assertGreater(len(frames), 5)
        self.assertEqual(xs, sorted(xs, reverse=True), "readout reversed while the camera eased in")
        self.assertLess(max(ys) - min(ys), 1, "readout bobbed while the camera eased in")
        self.assertGreater(xs[0] - xs[-1], 50, "readout did not ride along with the range")
        self.assertEqual(opacity, sorted(opacity), "readout flickered while fading in")
        self.assertLess(opacity[0], 0.9, "readout popped in")
        # It ends beside the hovered week's marker (the readout uses the exact crest, the marker its pixel column).
        marker = self.marker(page)
        self.assertEqual(marker["n"], 8)
        self.assertTrue(marker["cx"] * 4 - 0.5 <= xs[-1] - 14 < marker["cx"] * 4 + 4.5, f"readout {xs[-1]} vs marker column {marker['cx']}")

        # Out again: it rides off with the range and fades, never jumping back or popping out.
        page.evaluate(SAMPLE_FRAMES, [list(MARKER_RING["dark"]), {"tip": 0}])
        page.keyboard.press("3")
        frames = page.evaluate("window.__frames")
        xs = [f["tip"]["x"] for f in frames if f["tip"]["opacity"] > 0]
        opacity = [f["tip"]["opacity"] for f in frames]
        self.assertEqual(frames[-1]["tip"]["opacity"], 0)
        self.assertEqual(xs, sorted(xs, reverse=True), "readout reversed while the camera eased out")
        self.assertGreater(xs[0] - xs[-1], 50, "readout did not ride off with the range")
        self.assertEqual(opacity, sorted(opacity, reverse=True), "readout flickered while fading out")
        self.assertGreaterEqual(sum(0 < o < 0.9 for o in opacity), 3, f"readout popped out: {opacity}")
        self.assertIsNone(self.marker(page))

    def test_summit_label_rides_the_range_into_and_out_of_activity(self) -> None:
        page = self.clocked_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="no-preference")
        self.goto_home(page)

        def ride(key: str, rest: int) -> list[dict]:
            page.keyboard.press(key)
            frames = page.evaluate(step(READ_SUMMIT), {"rest": rest})
            self.assertEqual(frames[-1]["cam"], rest, "camera never came to rest")
            return frames

        runs = {"in from Home": ride("2", 1)}
        at_rest = runs["in from Home"][-1]
        runs["out to Projects"] = ride("3", 2)
        runs["back in from Projects"] = ride("2", 1)
        runs["out to Home"] = ride("1", 0)
        for name, frames in runs.items():
            shown = [f for f in frames if f["opacity"] > 0]
            self.assertGreater(len(shown), 5, name)
            self.assertEqual(len({f["flip"] for f in shown}), 1, f"{name}: the label flipped sides while showing")
            # It rides the range: wherever the camera is, the label is its resting box moved by the camera, to a fraction of a pixel.
            off = [f["x"] - (at_rest["x"] - (f["cam"] - 1) * 1440) for f in shown]
            self.assertLess(max(map(abs, off)), 0.5, f"{name}: label left the range by {max(off, key=abs):.2f}px")
            xs = [f["x"] for f in shown]
            self.assertIn(xs, (sorted(xs), sorted(xs, reverse=True)), f"{name}: label reversed")
            # Equal 12.5 ms frames: an eased pan only ever slows (the first frame after the key counts 16.7 ms).
            # The camera settles once under a quarter pixel from its stop.
            dx = [abs(b - a) for a, b in zip(xs, xs[1:])]
            for i in range(1, len(dx)):
                self.assertTrue(dx[i] <= dx[i - 1] + 0.01 or dx[i] < 0.25, f"{name}: label jumped {dx[i]:.2f}px after {dx[i - 1]:.2f}px")
            # The biggest week sits near the year's end, where 17% of the crest is the drifting range: one 50 ms drift step
            # moves it (and the label) under 2.3px. Reading the crest a column off sawed it 5-10px a frame.
            dy = [abs(b["y"] - a["y"]) for a, b in zip(shown, shown[1:])]
            self.assertLess(max(dy, default=0), 3, f"{name}: label bobbed {max(dy):.2f}px in a frame")
        # Arriving eases into place instead of snapping the last few pixels.
        arrive = [f["x"] for f in runs["back in from Projects"] if f["opacity"] > 0]
        self.assertLess(abs(arrive[-1] - arrive[-2]), 0.5, "label snapped into place")

        # Reduced motion: the label only ever shows at rest.
        page = self.clocked_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="reduce")
        self.goto_home(page)
        page.keyboard.press("2")
        shown = [f for f in page.evaluate(step(READ_SUMMIT), {"rest": 1, "extra": 3}) if f["opacity"] > 0]
        self.assertTrue(shown, "label never showed")
        self.assertEqual({(f["x"], f["y"], f["opacity"]) for f in shown}, {(at_rest["x"], shown[0]["y"], 1)}, "label moved under reduced motion")

    def test_summit_leader_reaches_the_drawn_range(self) -> None:
        for (width, height) in ((320, 640), (390, 844), (1440, 900)):
            for scheme in ("dark", "light"):
                where = f"{width}x{height} {scheme}"

                def assert_touches(s: dict, when: str) -> None:
                    self.assertIsNotNone(s["row"], f"{where} {when}: no front range found in column {s['column']}")
                    # Ends inside the first drawn row of its column, to within a CSS half pixel.
                    self.assertTrue(s["rowTop"] - 0.5 <= s["end"] <= s["rowTop"] + s["rowH"] + 0.5,
                                    f"{where} {when}: leader ends at {s['end']:.2f}, range drawn from {s['rowTop']:.2f} in column {s['column']}")

                page = self.clocked_page(viewport={"width": width, "height": height}, color_scheme=scheme, reduced_motion="reduce")
                self.goto_home(page, "#activity")
                (at_rest,) = page.evaluate(step(LEADER_ON_RANGE), {"count": 0, "args": scheme})
                self.assertEqual(at_rest["opacity"], 1)
                assert_touches(at_rest, "at rest")
                page.close()

                page = self.clocked_page(viewport={"width": width, "height": height}, color_scheme=scheme, reduced_motion="no-preference")
                self.goto_home(page, "#projects")
                page.keyboard.press("2")
                frames = page.evaluate(step(LEADER_ON_RANGE), {"rest": 1, "args": scheme})
                shown = [s for s in frames if s["opacity"] > 0 and s["column"] is not None]
                self.assertGreater(len(shown), 10, where)
                for s in shown:
                    assert_touches(s, f"at opacity {s['opacity']:.3f}")
                page.close()

    def test_drift_runs_through_arrivals(self) -> None:
        # One page pans into the stop; the other has sat on it all along. On the same stepped clock, the range drifts the
        # same in both: the pan neither holds the drift back nor makes it jump when the camera settles.
        # The pan also starts off the drift's 50 ms beat (shift frames in), so a held-back tick shows on the frame it is missed.
        for (origin, stop, key), shift in itertools.product((("#activity", 2, "3"), ("#projects", 3, "4")), (0, 3)):
            where = f"stop {stop}, shift {shift}"
            page = self.clocked_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="no-preference")
            self.goto_home(page, origin)
            page.evaluate(RUN_FRAMES, shift)
            page.keyboard.press(key)
            panned = page.evaluate(step(READ_CANVAS), {"rest": stop, "extra": 12})
            page.close()
            settled = next(i for i, f in enumerate(panned) if f["rest"])
            self.assertGreater(settled, 40, f"{where}: no pan")
            page = self.clocked_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="no-preference")
            self.goto_home(page, ["#", "#activity", "#projects", "#contact"][stop])
            page.evaluate(RUN_FRAMES, shift)
            still = page.evaluate(step(READ_CANVAS), {"count": len(panned) - 1})
            page.close()
            # Every frame from the one the pan settled on matches the page that never moved.
            for i in range(settled, len(panned)):
                self.assertEqual(panned[i]["canvas"], still[i]["canvas"], f"{where}, {i - settled} frames after settling: the drift is out of step")
            self.assertGreaterEqual(len({f["canvas"] for f in panned[settled:]}), 4, f"{where}: the range is not drifting")

        # Reduced motion keeps the range still.
        page = self.clocked_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="reduce")
        self.goto_home(page, "#projects")
        self.assertEqual(len({f["canvas"] for f in page.evaluate(step(READ_CANVAS), {"count": 20})}), 1, "drift ran under reduced motion")

    def test_reduced_motion_jumps_the_marker_and_readout(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="reduce")
        self.goto_home(page, "#activity")
        (a, ax, ay), (b, bx, by) = self.open_weeks(page, 2, gap=12)
        column_a, column_b = math.floor(ax / 4), math.floor(bx / 4)
        page.evaluate(SAMPLE_FRAMES, [list(MARKER_RING["dark"]), {"column": column_a}])
        page.mouse.move(ax, ay)
        frames = page.evaluate("window.__frames")
        self.assertEqual((frames[0]["tip"]["opacity"], frames[0]["marker"]), (0, None), "sampling started after the move")
        self.assertEqual({f["tip"]["opacity"] for f in frames}, {0, 1}, "readout faded in under reduced motion")
        self.assertEqual({f["marker"]["n"] for f in frames if f["marker"]}, {8}, "marker dissolved in under reduced motion")
        page.evaluate(SAMPLE_FRAMES, [list(MARKER_RING["dark"]), {"column": column_b}])
        page.mouse.move(bx, by)
        frames = page.evaluate("window.__frames")
        self.assertEqual(frames[0]["marker"]["cx"], column_a, "sampling started after the move")
        self.assertEqual({f["marker"]["cx"] for f in frames}, {column_a, column_b}, "marker glided under reduced motion")
        # The explorer drives the same marker, straight to its week.
        page.mouse.move(720, 100)
        self.wait_for_no_marker(page)
        slider = page.get_by_role("slider", name="Weekly contributions")
        slider.focus()
        page.keyboard.press("Home")
        self.wait_for_marker_column(page, math.floor(week_x(0, 1440) / 4))
        expect(page.locator("[data-tip]")).to_contain_text(contributions(WEEKS[0]))

    def test_keyboard_week_picked_on_the_way_in_shows_on_arrival(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="no-preference")
        self.goto_home(page)
        self.settle(page, 0)
        # The moment Activity turns interactive (still too far off to name a week), focus the explorer and press End.
        page.evaluate("""() => {
          const stop = document.querySelector('main section[data-stop="1"]');
          window.__picked = new Promise((resolve) => {
            const seen = new MutationObserver(() => {
              if (stop.inert) return;
              seen.disconnect();
              const slider = stop.querySelector('[role="slider"]');
              slider.focus();
              slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
              resolve({ opacity: Number(document.querySelector('[data-tip]').style.opacity || 0), cam: stop.style.transform });
            });
            seen.observe(stop, { attributes: true, attributeFilter: ['inert'] });
          });
        }""")
        page.keyboard.press("2")
        picked = page.evaluate("window.__picked")
        self.assertEqual(picked["opacity"], 0, f"picked once already in reach: {picked}")
        last = len(WEEKS) - 1
        slider = page.get_by_role("slider", name="Weekly contributions")
        expect(slider).to_have_attribute("aria-valuenow", str(last + 1))
        self.settle(page, 1)
        tip = page.locator("[data-tip]")
        expect(tip).to_contain_text(contributions(WEEKS[last]))
        page.wait_for_function("() => document.querySelector('[data-tip]').style.opacity === '1'")
        self.wait_for_marker_column(page, math.floor(week_x(last, 1440) / 4))

    def test_switching_on_reduced_motion_stops_the_drift(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark")
        page.add_init_script(COUNT_DRAWS)
        self.goto_home(page)
        # Drift draws every frame until the OS preference changes, then the loop stops.
        page.wait_for_function("() => window.__draws > 3")
        page.emulate_media(reduced_motion="reduce")
        page.evaluate(NEXT_FRAME)
        page.evaluate(NEXT_FRAME)
        settled = page.evaluate("window.__draws")
        for _ in range(5):
            page.evaluate(NEXT_FRAME)
        self.assertEqual(page.evaluate("window.__draws"), settled)

    def test_pointer_moves_within_the_shown_week_do_not_redraw(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="reduce")
        page.add_init_script(COUNT_DRAWS)
        self.goto_home(page, "#activity")
        (a, ax, ay), (b, bx, by) = self.open_weeks(page, 2)
        page.mouse.move(ax, ay)
        self.wait_for_marker_column(page, math.floor(ax / 4))
        before = page.evaluate("window.__draws")
        # Ten moves inside week A, each given two frames in which a requested redraw would run.
        for i in range(10):
            page.mouse.move(ax + (i % 5) - 2, ay + (i % 3) - 1)
            page.evaluate(NEXT_FRAME)
        # Then one move to week B draws exactly one frame.
        page.mouse.move(bx, by)
        self.wait_for_marker_column(page, math.floor(bx / 4))
        page.evaluate(NEXT_FRAME)
        self.assertEqual(page.evaluate("window.__draws") - before, 1)
        expect(page.locator("[data-tip]")).to_contain_text(contributions(WEEKS[b]))

    # 1. Short viewports scroll the active stop and keep focused content clear of the chrome.
    def test_short_viewports_reach_every_control_in_every_stop(self) -> None:
        for width, height in SHORT_VIEWPORTS:
            page = self.new_page(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True, reduced_motion="reduce")
            self.goto_home(page)
            for index in range(4):
                with self.subTest(viewport=f"{width}x{height}", stop=index):
                    self.walk(page, index)
                    result = page.evaluate(CHECK_STOP_FOCUS, index)
                    self.assertGreater(result["checked"], 0)
                    self.assertEqual(result["problems"], [])
                    # The stop's last link or control can be scrolled fully above the waypoints.
                    clear = page.evaluate("""(i) => {
                      const stop = document.querySelector(`main section[data-stop="${i}"]`);
                      stop.scrollTop = stop.scrollHeight;
                      const last = [...stop.querySelectorAll('a[href], button, [tabindex="0"]')].filter((el) => el.getClientRects().length).at(-1);
                      return last.getBoundingClientRect().bottom <= document.querySelector('nav').getBoundingClientRect().top + 0.5;
                    }""", index)
                    self.assertTrue(clear)

    def test_short_viewport_chrome_clears_text_at_rest_and_scroll_end(self) -> None:
        for width, height in SHORT_VIEWPORTS:
            for scheme in ("dark", "light"):
                page = self.new_page(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True,
                                     color_scheme=scheme, reduced_motion="reduce")
                self.goto_home(page)
                page.evaluate("() => document.fonts.ready")
                for index in range(4):
                    self.walk(page, index)
                    for end in (False, True):
                        with self.subTest(viewport=f"{width}x{height}", scheme=scheme, stop=index, end=end):
                            self.assertEqual(page.evaluate(CHECK_CHROME_OVERLAP, end), [])

    # Just above 500px tall the header and waypoints stay fixed over the sky; every stop's copy must stay between them.
    def test_short_fixed_chrome_clears_every_stop_at_rest_and_scroll_end(self) -> None:
        viewports = ((1440, 501), (1440, 600), (1024, 501), (1024, 600), (768, 501), (720, 501), (320, 501))
        for (width, height), scheme in itertools.product(viewports, ("dark", "light")):
            page = self.new_page(viewport={"width": width, "height": height}, color_scheme=scheme, reduced_motion="reduce")
            self.goto_home(page)
            expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
            page.evaluate("() => document.fonts.ready")
            for index in range(4):
                self.walk(page, index)
                for end in (False, True):
                    with self.subTest(viewport=f"{width}x{height}", scheme=scheme, stop=index, end=end):
                        self.assertEqual(page.evaluate(CHECK_CHROME_OVERLAP, end), [])

    def test_wheel_scrolls_a_tall_stop_instead_of_walking(self) -> None:
        page = self.new_page(viewport={"width": 844, "height": 390}, reduced_motion="reduce")
        self.goto_home(page)
        # Activity, not the last stop: there is a next one for the wheel to walk to.
        self.walk(page, 1)
        hash_before = page.evaluate("location.hash")
        page.mouse.move(422, 200)
        page.mouse.wheel(0, 240)
        page.wait_for_function("() => document.querySelector('main section[data-stop=\"1\"]').scrollTop > 0")
        self.assertEqual(page.evaluate("location.hash"), hash_before)
        expect(page.locator('main section[data-stop="1"]:not([inert])')).to_have_count(1)

    # 2. The header home link hands focus to the first stop's heading.
    def test_home_link_moves_focus_to_the_first_heading(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        mark = page.locator("header a[href]")
        # A click that leaves focus elsewhere, then the keyboard, where the mark itself holds the focus.
        self.walk(page, 3)
        mark.evaluate("el => el.click()")
        expect(self.stop(page, 0).get_by_role("heading")).to_be_focused()
        self.walk(page, 3)
        mark.focus()
        page.keyboard.press("Enter")
        expect(self.stop(page, 0).get_by_role("heading")).to_be_focused()

    # 3. A direct jump leaves the stops it passes inert.
    def test_direct_jump_keeps_passed_stops_inert(self) -> None:
        page = self.new_page(reduced_motion="no-preference")
        self.goto_home(page)
        page.evaluate("""() => {
          window.liveStops = [];
          new MutationObserver((records) => {
            for (const r of records) if (!r.target.inert) window.liveStops.push(r.target.dataset.stop);
          }).observe(document.querySelector('main'), { subtree: true, attributes: true, attributeFilter: ['inert'] });
        }""")
        page.keyboard.press("4")
        expect(page.locator('main section[data-stop="3"]:not([inert])')).to_have_count(1)
        self.assertEqual(page.evaluate("window.liveStops"), ["3"])

    # 5. Weekly values have a text equivalent, a keyboard control and tap support.
    # Expectations come from the snapshot, so any busiest week (first, last or between) and any count work.
    def test_week_explorer_starts_at_the_biggest_week_and_steps_by_keyboard(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        self.walk(page, 1)
        ridge = self.stop(page, 1)
        peak = WEEKS.index(max(WEEKS))
        week_start = date.fromisoformat(SNAPSHOT["calendar"]["start"]) + timedelta(weeks=peak)
        label = page.evaluate("""start => new Date(start).toLocaleDateString('en-GB', {
            timeZone: 'UTC', day: 'numeric', month: 'short',
        })""", week_start.isoformat())
        slider = ridge.get_by_role("slider", name="Weekly contributions")
        hash_before = page.evaluate("location.hash")
        slider.focus()
        expect(slider).to_have_attribute("aria-valuenow", str(peak + 1))
        expect(slider).to_have_attribute("aria-valuemax", str(len(WEEKS)))
        # The graph singles out the peak visually; the slider says so too.
        expect(slider).to_have_attribute("aria-valuetext", f"Week of {label}: {contributions(WEEKS[peak])}, busiest week")
        tip = page.locator("[data-tip]")
        expect(tip).to_have_css("opacity", "1")
        expect(tip).to_contain_text(f"Week of {label}")

        # Step away from the peak in whichever direction has a week.
        key, step = ("ArrowLeft", -1) if peak > 0 else ("ArrowRight", 1)
        page.keyboard.press(key)
        expect(slider).to_have_attribute("aria-valuenow", str(peak + step + 1))
        text = slider.get_attribute("aria-valuetext")
        week, count = text.split(": ")
        self.assertEqual(count, contributions(WEEKS[peak + step]))
        expect(tip).to_contain_text(week)
        expect(tip).to_contain_text(count)
        page.keyboard.press("End")
        expect(slider).to_have_attribute("aria-valuenow", str(len(WEEKS)))
        page.keyboard.press("Home")
        expect(slider).to_have_attribute("aria-valuenow", "1")
        expect(slider).to_have_attribute("aria-valuetext", re.compile(f": {re.escape(contributions(WEEKS[0]))}{', busiest week' if peak == 0 else ''}$"))
        # The arrows stepped weeks, not stops.
        self.assertEqual(page.evaluate("location.hash"), hash_before)
        expect(page.locator('main section[data-stop="1"]:not([inert])')).to_have_count(1)

    def test_week_readout_returns_when_search_closes(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
        self.goto_home(page, "#activity")
        tip = page.locator("[data-tip]")
        page.keyboard.press("Tab")  # Keyboard focus: a script's own focus() may not show the readout.
        page.get_by_role("slider", name="Weekly contributions").focus()
        expect(tip).to_have_css("opacity", "1")
        page.keyboard.press("Control+k")
        palette = page.get_by_role("dialog", name="Go anywhere")
        expect(palette).to_be_visible()
        # Over the open search the pointer names no week, so the readout goes.
        page.mouse.move(700, 300)
        page.mouse.move(720, 400)
        expect(tip).to_have_css("opacity", "0")
        page.keyboard.press("Escape")
        expect(palette).to_have_count(0)
        expect(tip).to_have_css("opacity", "1")

    def test_activity_stats_name_their_period(self) -> None:
        # The headline covers this month; the stats under it cover the year. With and without the script.
        for script in (True, False):
            with self.subTest(script=script):
                page = self.new_page(reduced_motion="reduce", java_script_enabled=script)
                if script:
                    self.goto_home(page, "#activity")
                else:
                    self.assertEqual(page.goto(f"{self.base_url}/#activity").status, 200)
                stats = page.locator("dl[aria-labelledby='activity-period']")
                expect(stats).to_have_accessible_name("Last 12 months")
                expect(page.locator("#activity-period")).to_be_visible()
                # The label names the list; it is not read a second time as its own paragraph.
                expect(page.get_by_role("paragraph").filter(has_text="Last 12 months")).to_have_count(0)

    def test_tapping_the_range_names_its_week(self) -> None:
        page = self.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, reduced_motion="reduce")
        self.goto_home(page)
        self.walk(page, 1)
        tip = page.locator("[data-tip]")
        expect(tip).to_have_css("opacity", "0")
        point = self.point_on_graph(page)
        page.touchscreen.tap(point["x"], point["y"])
        expect(tip).to_have_css("opacity", "1")
        slider = self.stop(page, 1).get_by_role("slider", name="Weekly contributions")
        week, count = slider.get_attribute("aria-valuetext").split(": ")
        expect(tip).to_contain_text(week)
        # The slider adds ", busiest week" at the peak; the tooltip shows the count alone.
        expect(tip).to_contain_text(count.removesuffix(", busiest week"))

    # 6. Without the script, the prerendered page is a readable static layout.
    def test_failed_script_leaves_a_static_readable_page(self) -> None:
        page = self.new_page()
        page.route(re.compile(r".*\.js(\?.*)?$"), lambda route: route.abort())
        response = page.goto(f"{self.base_url}/#camp")
        self.assertEqual(response.status, 200)
        expect(page.locator("[data-home]:not([data-ready])")).to_have_count(1)
        sections = page.locator("main section")
        expect(sections).to_have_count(4)
        for index in range(4):
            with self.subTest(stop=index):
                section = self.stop(page, index)
                self.assertEqual(section.evaluate("(el) => [getComputedStyle(el).opacity, getComputedStyle(el).position]"), ["1", "static"])
                heading = section.get_by_role("heading")
                heading.scroll_into_view_if_needed()
                expect(heading).to_be_in_viewport()
        expect(page.locator("nav [aria-current]")).to_have_count(0)
        expect(page.locator("[aria-expanded]")).to_have_count(0)
        contact = self.stop(page, 3).get_by_role("link").last
        contact.scroll_into_view_if_needed()
        expect(contact).to_be_in_viewport()

    def phone(self, scheme: str, errors: list[str]) -> Page:
        """A Pixel-class Android Chrome phone in `scheme`, collecting page errors."""
        page = self.new_page(viewport={"width": 412, "height": 915}, device_scale_factor=2.625, is_mobile=True, has_touch=True,
                             user_agent=ANDROID_USER_AGENT, color_scheme=scheme)
        page.on("pageerror", lambda error: errors.append(str(error)))
        return page

    def assert_backdrop(self, page: Page) -> None:
        sky, ridge = page.evaluate("""() => ['::before', '::after'].map(pseudo => {
          const { content, position, zIndex, backgroundImage, clipPath } = getComputedStyle(document.body, pseudo);
          return { pseudo, content, position, zIndex: Number(zIndex), backgroundImage, clipPath };
        })""")
        for layer in (sky, ridge):
            self.assertNotIn(layer["content"], ("none", "normal"), layer["pseudo"])
            self.assertEqual(layer["position"], "fixed", layer["pseudo"])
            self.assertLess(layer["zIndex"], 0, layer["pseudo"])
        self.assertIn("radial-gradient", sky["backgroundImage"])
        self.assertIn("linear-gradient", sky["backgroundImage"])
        self.assertTrue(ridge["clipPath"].startswith("polygon("), ridge["clipPath"])

    # 7. The canvas mounts and draws on a phone in both schemes.
    def test_canvas_draws_on_a_phone_in_both_schemes(self) -> None:
        for scheme in ("dark", "light"):
            with self.subTest(scheme=scheme):
                errors: list[str] = []
                page = self.phone(scheme, errors)
                self.goto_home(page)
                # resize() sizes the canvas and paints in the same task, so a sized canvas has drawn.
                expect(page.locator("canvas[width][height]")).to_have_count(1)
                alpha = page.evaluate("""() => {
                  const c = document.querySelector('canvas');
                  return c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3];
                }""")
                self.assertEqual(alpha, 255)
                self.assertEqual(errors, [])

    # 8. The CSS backdrop stands in when the page's script and stylesheet arrive empty (a CDN served them as 0 bytes).
    def test_empty_entry_assets_leave_the_backdrop_behind_the_static_page(self) -> None:
        for scheme in ("dark", "light"):
            with self.subTest(scheme=scheme):
                errors: list[str] = []
                page = self.phone(scheme, errors)
                emptied = set()

                def empty(route) -> None:
                    suffix = route.request.url.rsplit(".", 1)[1]
                    emptied.add(suffix)
                    route.fulfill(status=200, body="", content_type="text/css" if suffix == "css" else "text/javascript")
                page.route(re.compile(r".*/assets/index-[^/]+\.(js|css)$"), empty)
                # goto waits for load, which follows module script execution: the empty script has run by then.
                self.assertEqual(page.goto(f"{self.base_url}/").status, 200)
                self.assertEqual(emptied, {"js", "css"})
                expect(page.locator("[data-home]:not([data-ready])")).to_have_count(1)
                self.assert_backdrop(page)
                self.assertEqual(errors, [])

    # 9. Without a 2D canvas the page still mounts, over the same backdrop.
    def test_page_mounts_over_the_backdrop_without_a_canvas(self) -> None:
        for scheme in ("dark", "light"):
            with self.subTest(scheme=scheme):
                errors: list[str] = []
                page = self.phone(scheme, errors)
                page.add_init_script("HTMLCanvasElement.prototype.getContext = () => null;")
                self.goto_home(page)
                self.assert_backdrop(page)
                expect(page.get_by_role("heading", name="Lu", exact=True)).to_be_visible()
                self.assertEqual(errors, [])

    def test_no_javascript_shows_repo_details_as_plain_content(self) -> None:
        page = self.new_page(java_script_enabled=False)
        response = page.goto(f"{self.base_url}/")
        self.assertEqual(response.status, 200)
        self.assertNotIn("Invalid Date", Path("out/index.html").read_text(encoding="utf-8"))
        self.assertNotIn("Invalid Date", page.locator("body").inner_text())
        repos = self.stop(page, 2).locator("li")
        count = repos.count()
        self.assertGreater(count, 0)
        expect(repos.locator("time")).to_have_count(count)
        expect(page.locator("[aria-expanded]")).to_have_count(0)
        expect(page.get_by_role("link", name="View on GitHub")).to_have_count(count)
        for index in range(count):
            expect(page.get_by_role("link", name="View on GitHub").nth(index)).to_be_visible()

    def test_mounted_page_turns_repos_into_disclosures(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        repos = self.stop(page, 2).locator("li")
        expect(self.stop(page, 2).locator('button[aria-expanded="false"]')).to_have_count(repos.count())
        expect(page.get_by_role("link", name="View on GitHub")).to_have_count(0)
        expect(repos.first.locator("time")).to_have_text(re.compile(r"^(today|yesterday|\d+ days ago|\d{1,2} [A-Za-z]+)$"))

    # 7. Prerendered markup is inserted literally, `$` patterns included.
    def test_prerender_slots_keep_dollar_patterns_literal(self) -> None:
        payload = "$$ $& $' $` $1 $<x>"
        entry = (Path(__file__).resolve().parents[2] / ".prerender" / "entry-server.js").as_uri()
        script = (
            f"import {{ fillSlot }} from {entry!r};"
            f"process.stdout.write(fillSlot('<p><!--s--></p>', '<!--s-->', {payload!r}));"
        )
        result = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=True)
        self.assertEqual(result.stdout, f"<p>{payload}</p>")

    # 9. The week tooltip clears once the camera leaves the stop.
    def test_week_tooltip_clears_when_leaving_by_keyboard(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        self.walk(page, 1)
        point = self.point_on_graph(page)
        page.mouse.move(point["x"], point["y"])
        tip = page.locator("[data-tip]")
        expect(tip).to_have_css("opacity", "1")
        self.walk(page, 2)
        expect(tip).to_have_css("opacity", "0")

    # 10. Modified waypoint clicks keep native link behaviour.
    def test_modified_waypoint_clicks_are_left_to_the_browser(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        page.evaluate("""() => {
          window.waypointClicks = [];
          window.addEventListener('click', (e) => {
            if (!e.target.closest('nav a')) return;
            window.waypointClicks.push(e.defaultPrevented);
            e.preventDefault(); // Keep the test in this tab.
          });
        }""")
        waypoint = page.locator("nav a").nth(2)
        for modifier in ("Shift", "ControlOrMeta"):
            waypoint.click(modifiers=[modifier])
        page.wait_for_function("() => window.waypointClicks.length === 2")
        self.assertEqual(page.evaluate("window.waypointClicks"), [False, False])
        expect(page.locator('main section[data-stop="0"]:not([inert])')).to_have_count(1)
        waypoint.click()
        page.wait_for_function("() => window.waypointClicks.length === 3")
        self.assertEqual(page.evaluate("window.waypointClicks"), [False, False, True])
        expect(page.locator('main section[data-stop="2"]:not([inert])')).to_have_count(1)


    # Live repo list (GitHub REST, refreshed after mount). Routes registered here override the default stub.

    def console_errors(self, page: Page) -> list:
        """Page errors and console errors, minus Chromium's own network log line for a non-2xx GitHub answer:
        the browser writes that for every failed fetch and page code cannot suppress it."""
        errors = []

        def on_console(message) -> None:
            browser_network_log = (
                message.text.startswith("Failed to load resource: the server responded with a status of")
                and message.location.get("url", "").startswith("https://api.github.com/")
            )
            if message.type == "error" and not browser_network_log:
                errors.append(message.text)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", on_console)
        return errors

    def repo_names(self, page: Page) -> list:
        return page.locator("[data-repo]").evaluate_all("rows => rows.map((row) => row.dataset.repo)")

    def test_live_repos_replace_the_snapshot_in_projects_and_the_palette(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        errors = self.console_errors(page)
        fresh = {
            "name": "fresh-repo", "description": "<img src=x onerror=alert(1)> new", "language": "Zig",
            "pushedAt": "2099-01-01T00:00:00Z", "url": "https://github.com/luinbytes/fresh-repo",
        }
        page.route(GITHUB_API, lambda route: fulfill_github(route, [fresh, *SNAPSHOT["repos"]]))
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        names = [fresh["name"]] + [repo["name"] for repo in SNAPSHOT["repos"][:13]]
        self.assertEqual(self.repo_names(page), names)
        # GitHub strings render as text, never markup.
        expect(page.get_by_text(fresh["description"], exact=True)).to_be_visible()
        expect(page.locator("[data-repos] img")).to_have_count(0)

        page.keyboard.press("/")
        palette = page.get_by_role("dialog", name="Go anywhere")
        search = palette.get_by_role("combobox")
        search.press_sequentially("fresh-repo")
        expect(palette.get_by_role("option", selected=True).locator("b")).to_have_text("fresh-repo")
        # The repo the live list dropped is no longer a result, even searched by its own name.
        dropped = SNAPSHOT["repos"][13]["name"]
        search.fill(dropped)
        expect(palette.get_by_role("status")).to_have_text(re.compile(re.escape(dropped)))
        expect(palette.get_by_role("option").locator("b").filter(
            has_text=re.compile(rf"^{re.escape(dropped)}$"))).to_have_count(0)
        self.assertEqual(errors, [])

    def test_live_repos_keep_the_open_repo_and_focus(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        pending = []
        page.route(GITHUB_API, lambda route: pending.append(route))
        with page.expect_request(GITHUB_API):
            self.goto_home(page, "#projects")
        moved = SNAPSHOT["repos"][5]
        button = page.locator(f'[data-repo="{moved["name"]}"] button')
        button.click()
        expect(button).to_have_attribute("aria-expanded", "true")
        button.focus()
        # The open repo gets the newest push, so the swap moves its row to the top.
        live = [{**moved, "pushedAt": "2099-01-01T00:00:00Z"}, *SNAPSHOT["repos"][:5], *SNAPSHOT["repos"][6:]]
        self.assertEqual(len(pending), 1)
        fulfill_github(pending[0], live)
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        self.assertEqual(self.repo_names(page)[0], moved["name"])
        expect(button).to_have_attribute("aria-expanded", "true")
        expect(button).to_be_focused()

    def hold_github(self, page: Page, fragment: str) -> list:
        """Loads the page with GitHub's answer held back; returns the held route."""
        pending = []
        page.route(GITHUB_API, lambda route: pending.append(route))
        with page.expect_request(GITHUB_API):
            self.goto_home(page, fragment)
        self.assertEqual(len(pending), 1)
        return pending

    def test_live_repos_keep_the_palette_selection_on_the_same_repo(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        pending = self.hold_github(page, "")
        page.keyboard.press("/")
        palette = page.get_by_role("dialog", name="Go anywhere")
        expect(palette.get_by_role("combobox")).to_be_focused()
        selected = palette.get_by_role("option", selected=True).locator("b")
        target = SNAPSHOT["repos"][2]["name"]
        for _ in range(6):  # Past the four sections to the third project.
            page.keyboard.press("ArrowDown")
        expect(selected).to_have_text(target)
        fresh = {**SNAPSHOT["repos"][0], "name": "fresh-repo", "url": "https://github.com/luinbytes/fresh-repo",
                 "pushedAt": "2099-01-01T00:00:00Z"}
        fulfill_github(pending[0], [fresh, *SNAPSHOT["repos"][:13]])
        # The new repo shifts every project down a row while the palette is open.
        expect(palette.get_by_role("option").locator("b").filter(has_text="fresh-repo")).to_have_count(1)
        expect(selected).to_have_text(target)
        page.keyboard.press("Enter")
        expect(palette).to_have_count(0)
        expect(page.locator(f'[data-repo="{target}"]')).to_have_attribute("data-open", "true")
        expect(page.locator('[data-repo][data-open="true"]')).to_have_count(1)

    def test_live_repos_scroll_a_focused_row_moved_to_the_end_into_the_list(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        pending = self.hold_github(page, "#projects")
        moved = SNAPSHOT["repos"][0]
        button = page.locator(f'[data-repo="{moved["name"]}"] button')
        button.click()
        expect(button).to_have_attribute("aria-expanded", "true")
        expect(button).to_be_focused()
        # Its push becomes the oldest, so the swap moves the row from first to last.
        fulfill_github(pending[0], [*SNAPSHOT["repos"][1:], {**moved, "pushedAt": "2000-01-01T00:00:00Z"}])
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        self.assertEqual(self.repo_names(page)[-1], moved["name"])
        expect(button).to_be_focused()
        expect(button).to_have_attribute("aria-expanded", "true")
        place = button.evaluate("""(button) => {
          const list = button.closest('[data-scroll]');
          const box = button.getBoundingClientRect();
          const top = list.getBoundingClientRect().top + list.clientTop;
          return {
            inside: box.top >= top - 0.5 && box.bottom <= top + list.clientHeight + 0.5,
            listScroll: list.scrollTop,
            stopScroll: button.closest('section').scrollTop,
            pageScroll: document.scrollingElement.scrollTop,
          };
        }""")
        # React keeps focus on the moved row but resets the list's scroll to 0, leaving the row below its fold.
        self.assertTrue(place["inside"], place)
        self.assertGreater(place["listScroll"], 0, place)
        self.assertEqual((place["stopScroll"], place["pageScroll"]), (0, 0), place)

    def test_live_repos_move_focus_to_the_heading_when_the_focused_repo_leaves(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        pending = self.hold_github(page, "#projects")
        gone = SNAPSHOT["repos"][13]
        button = page.locator(f'[data-repo="{gone["name"]}"] button')
        button.click()
        expect(button).to_be_focused()
        fulfill_github(pending[0], SNAPSHOT["repos"][:13])
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        expect(page.locator(f'[data-repo="{gone["name"]}"]')).to_have_count(0)
        heading = self.stop(page, 2).locator("h2")
        expect(heading).to_be_focused()
        expect(heading).to_be_in_viewport()

    def test_rate_limit_cooldown_skips_the_request_on_reload(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        requests = []
        def answer(route) -> None:
            requests.append(route.request.url)
            fulfill_github(route, status=429, body="", headers={"Retry-After": "120"})
        page.route(GITHUB_API, answer)
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "fallback")
        wait = page.evaluate("JSON.parse(sessionStorage.getItem('luinbytes:live-repos:cooldown:v1')) - Date.now()")
        self.assertEqual(wait, 120_000)
        page.reload()
        expect(page.locator("[data-home][data-ready]")).to_have_count(1)
        # Fallback is decided after the cooldown check, so by now the reload has chosen not to ask.
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "fallback")
        self.assertEqual(len(requests), 1)
        self.assertEqual(self.repo_names(page), [repo["name"] for repo in SNAPSHOT["repos"]])

    def test_rate_limited_live_repos_keep_the_snapshot_quietly(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        errors = self.console_errors(page)
        page.route(GITHUB_API, lambda route: fulfill_github(
            route, status=403, body='{"message":"API rate limit exceeded"}',
            headers={"X-RateLimit-Remaining": "0"},
        ))
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "fallback")
        self.assertEqual(self.repo_names(page), [repo["name"] for repo in SNAPSHOT["repos"]])
        self.assertEqual(errors, [])

    def test_slow_live_repos_time_out_to_the_snapshot(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        errors = self.console_errors(page)
        pending = []
        page.route(GITHUB_API, lambda route: pending.append(route))  # Never answered: the client's 5 s abort ends it.
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "fallback", timeout=10_000)
        self.assertEqual(len(pending), 1)
        self.assertEqual(self.repo_names(page), [repo["name"] for repo in SNAPSHOT["repos"]])
        self.assertEqual(errors, [])
        # Finish the request the client already gave up on: an unanswered route leaves Playwright's handler task pending past teardown.
        pending[0].abort()

    def test_cached_live_repos_skip_the_request_on_reload(self) -> None:
        page = self.new_page(reduced_motion="reduce")
        requests = []
        def answer(route) -> None:
            requests.append(route.request.url)
            fulfill_github(route, headers={"ETag": 'W/"snapshot"'})
        page.route(GITHUB_API, answer)
        self.goto_home(page, "#projects")
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        page.reload()
        expect(page.locator("[data-home][data-ready]")).to_have_count(1)
        expect(page.locator("[data-repos]")).to_have_attribute("data-repos", "live")
        self.assertEqual(requests, [
            "https://api.github.com/users/luinbytes/repos?type=owner&sort=pushed&direction=desc&per_page=100",
        ])
        cached = page.evaluate("JSON.parse(sessionStorage.getItem('luinbytes:live-repos:v1'))")
        self.assertEqual(cached["etag"], 'W/"snapshot"')

    def test_prerendered_projects_list_is_the_snapshot(self) -> None:
        page = self.new_page()
        html = page.request.get(f"{self.base_url}/").text()
        self.assertIn('data-repos="snapshot"', html)
        self.assertEqual(re.findall(r'data-repo="([^"]+)"', html), [repo["name"] for repo in SNAPSHOT["repos"]])


    # F8 1. Going Home hides the header mark; focus on it moves to Home's heading without scrolling.
    def test_going_home_moves_focus_off_the_hidden_mark(self) -> None:
        for motion in ("reduce", "no-preference"):
            for how in ("1 key", "history back"):
                with self.subTest(motion=motion, how=how):
                    page = self.new_page(reduced_motion=motion)
                    self.goto_home(page)
                    self.walk(page, 3)
                    mark = page.locator("header a[href]")
                    mark.focus()
                    expect(mark).to_be_focused()
                    if how == "1 key":
                        page.keyboard.press("1")
                    else:
                        page.go_back()
                    expect(self.stop(page, 0).get_by_role("heading")).to_be_focused()
                    expect(mark).to_have_attribute("aria-hidden", "true")
                    self.assertEqual(page.evaluate("""() => [scrollX, scrollY,
                      ...[...document.querySelectorAll('[data-home], main section')].map((el) => el.scrollTop)]"""), [0] * 7)

    # F8 2. Old fragment links land on their stop in the static page, and the mounted page drops the anchors.
    def test_legacy_fragments_land_on_their_stop_without_javascript(self) -> None:
        for index, legacy in enumerate(LEGACY_HASHES):
            with self.subTest(fragment=legacy):
                page = self.new_page(java_script_enabled=False)
                response = page.goto(f"{self.base_url}/{legacy}")
                self.assertEqual(response.status, 200)
                expect(self.stop(page, index).get_by_role("heading")).to_be_in_viewport()
                if index:
                    self.assertGreater(page.evaluate("scrollY"), 0)
                    expect(self.stop(page, index - 1).get_by_role("heading")).not_to_be_in_viewport()
        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        for legacy in LEGACY_HASHES:
            expect(page.locator(legacy)).to_have_count(0)

    # F8 3. Before mount the page claims only what a plain scrolling page does.
    def test_static_page_labels_and_copy_match_a_plain_page(self) -> None:
        page = self.new_page(java_script_enabled=False)
        page.goto(f"{self.base_url}/")
        mark = page.locator("header a[href]")
        expect(mark).not_to_have_attribute("aria-hidden", "true")
        expect(mark).not_to_have_attribute("tabindex", "-1")
        page.keyboard.press("Tab")
        expect(page.get_by_role("link", name="Skip to content")).to_be_focused()
        page.keyboard.press("Tab")
        expect(mark).to_be_focused()
        expect(page.get_by_role("slider")).to_have_count(0)
        expect(page.locator("[aria-current], [aria-keyshortcuts], [aria-expanded]")).to_have_count(0)
        expect(page.get_by_text("Open one to read more")).to_have_count(0)

        page = self.new_page(reduced_motion="reduce")
        self.goto_home(page)
        mark = page.locator("header a[href]")
        expect(mark).to_have_attribute("aria-hidden", "true")
        expect(mark).to_have_attribute("tabindex", "-1")
        expect(page.get_by_role("slider", name="Weekly contributions")).to_have_count(1)
        expect(page.locator("main").get_by_text("Open one to read more")).to_have_count(1)

    # F8 4. A touch-first device with a trackpad or mouse attached still gets keyboard hints.
    def test_hybrid_touch_device_with_a_fine_pointer_shows_key_hints(self) -> None:
        page = self.new_page(viewport={"width": 1280, "height": 800}, has_touch=True,
                             user_agent=MAC_USER_AGENT, reduced_motion="reduce")
        # Chromium cannot emulate a second pointer, so any-hover/any-pointer queries answer as a touch laptop would:
        # it has both kinds, so every any-* value matches. Primary pointer queries stay emulated touch.
        page.add_init_script("""(() => {
          const real = window.matchMedia.bind(window);
          const anyOnly = /^\\s*\\(any-(hover|pointer): [a-z]+\\)(\\s*,\\s*\\(any-(hover|pointer): [a-z]+\\))*\\s*$/;
          window.matchMedia = (query) => {
            const list = real(query);
            if (anyOnly.test(query)) Object.defineProperty(list, 'matches', { value: true });
            return list;
          };
        })()""")
        self.goto_home(page)
        self.assertTrue(page.evaluate("matchMedia('(hover: none) and (pointer: coarse)').matches"))
        expect(page.get_by_role("button", name=re.compile("Search projects")).locator("kbd")).to_have_text("⌘K")


    def test_fragment_navigation_keeps_short_screens_in_place(self) -> None:
        # The short-screen layout puts the stops inside the home grid. After a waypoint click, a typed #hash scrolled that grid sideways to where
        # the target stop waited (38vw on from Activity), taking the header, waypoints and copy with it.
        for width, height in SHORT_VIEWPORTS:
            with self.subTest(viewport=f"{width}x{height}"):
                page = self.new_page(viewport={"width": width, "height": height}, reduced_motion="reduce")
                self.goto_home(page)
                page.get_by_role("navigation", name="Sections").get_by_role("link", name="Activity").click()
                self.settle(page, 1)
                page.evaluate("location.hash = '#projects'")
                self.settle(page, 2)
                self.assertEqual(page.evaluate("document.querySelector('[data-home]').scrollLeft"), 0)
                self.assertEqual(page.locator("header").bounding_box()["x"], 0)
                self.assertGreaterEqual(self.stop(page, 2).get_by_role("heading").bounding_box()["x"], 0)
                page.close()

    def test_summit_label_yields_to_an_overlapping_readout(self) -> None:
        summit = "document.querySelector('[data-home] > [aria-hidden=\"true\"]:has(> b)').style.opacity"
        # Whether the readout's box covers the summit label's (the label's leader is a pseudo-element outside its box).
        overlap = """() => {
          const a = document.querySelector('[data-tip]').getBoundingClientRect();
          const b = document.querySelector('[data-home] > [aria-hidden="true"]:has(> b)').getBoundingClientRect();
          return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        }"""
        # The explorer starts on the busiest week, where the label stands; the end of the year farther from it is the week
        # least likely to share its space, whether the peak comes first, last or between.
        peak = WEEKS.index(max(WEEKS))
        far, far_key = (0, "Home") if peak >= len(WEEKS) - 1 - peak else (len(WEEKS) - 1, "End")
        for width, height in ((390, 844), (1440, 900)):
            with self.subTest(viewport=f"{width}x{height}"):
                page = self.new_page(viewport={"width": width, "height": height}, user_agent=MAC_USER_AGENT, reduced_motion="reduce")
                self.goto_home(page, "#activity")
                self.assertEqual(page.evaluate(summit), "1")
                slider = page.get_by_role("slider", name="Weekly contributions")
                # Bounded: a slider Tab never reaches fails here instead of looping forever.
                for _ in range(20):
                    if page.evaluate("document.activeElement.getAttribute('role') === 'slider'"):
                        break
                    page.keyboard.press("Tab")
                expect(slider).to_be_focused()
                tip = page.locator("[data-tip]")
                # On the peak the readout stands where the summit label does, so the label fades out.
                expect(slider).to_have_attribute("aria-valuenow", str(peak + 1))
                expect(tip).to_contain_text(contributions(WEEKS[peak]))
                expect(tip).to_have_css("opacity", "1")
                page.wait_for_function(f"() => {summit} === '0'")
                self.assertTrue(page.evaluate(overlap), "the readout on the peak should cover the summit label")
                # At the far end the readout stands clear of the label, which shows beside it.
                page.keyboard.press(far_key)
                expect(slider).to_have_attribute("aria-valuenow", str(far + 1))
                expect(tip).to_contain_text(contributions(WEEKS[far]))
                expect(tip).to_have_css("opacity", "1")
                page.wait_for_function(f"() => {summit} === '1'")
                self.assertFalse(page.evaluate(overlap), "the readout at the far end should stand clear of the summit label")
                page.close()

    def test_palette_close_button_name_includes_its_visible_key(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, user_agent=MAC_USER_AGENT, reduced_motion="reduce")
        self.goto_home(page)
        page.keyboard.press("Meta+k")
        close = page.get_by_role("dialog", name="Go anywhere").get_by_role("button", name="Close search (Esc)", exact=True)
        expect(close).to_have_text("esc")
        expect(close).to_have_attribute("aria-keyshortcuts", "Escape")
        page.close()

        page = self.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, reduced_motion="reduce")
        self.goto_home(page)
        page.get_by_role("button", name=re.compile("Search projects")).tap()
        close = page.get_by_role("dialog", name="Go anywhere").get_by_role("button", name="Close search", exact=True)
        expect(close).not_to_have_attribute("aria-keyshortcuts", re.compile("."))
        close.tap()
        expect(page.get_by_role("dialog", name="Go anywhere")).to_be_hidden()

    # Measured once the fonts are in: they set the intro's wrapping and refit the summit.
    HOME_BOXES = """async () => {
      await document.fonts.ready;
      const box = (el) => el.getBoundingClientRect().toJSON();
      const stop = document.querySelector('main section[data-stop="0"]');
      return { intro: box(stop.querySelector('p')), bar: box(stop.querySelector('button')), nav: box(document.querySelector('nav')),
               overflow: stop.scrollHeight - stop.clientHeight };
    }"""

    def test_home_search_bar_clears_the_intro_on_short_screens(self) -> None:
        # The bar stood at 56% of the screen whatever the copy above it took, so it covered the intro below about 600px tall.
        for width, height in ((320, 501), (390, 560), (720, 501), (768, 600), (1024, 600), (1280, 720), (1440, 501), (1440, 600)):
            with self.subTest(viewport=f"{width}x{height}"):
                mobile = width <= 720
                page = self.new_page(viewport={"width": width, "height": height}, is_mobile=mobile, has_touch=mobile, reduced_motion="reduce")
                self.goto_home(page)
                b = page.evaluate(self.HOME_BOXES)
                self.assertGreaterEqual(b["bar"]["top"], b["intro"]["bottom"] + 17.5)
                self.assertLessEqual(b["bar"]["bottom"], b["nav"]["top"])
                self.assertEqual(b["overflow"], 0)
                bar = page.get_by_role("button", name=re.compile("Search projects"))
                if mobile:
                    bar.tap()
                else:
                    for _ in range(5):
                        page.keyboard.press("Tab")
                        if page.evaluate("document.activeElement.matches('main button')"):
                            break
                    expect(bar).to_be_focused()
                    focused = bar.bounding_box()
                    self.assertLessEqual(focused["y"] + focused["height"], b["nav"]["top"])
                    page.keyboard.press("Enter")
                expect(page.get_by_role("dialog", name="Go anywhere")).to_be_visible()
                page.close()

    def test_home_search_bar_keeps_its_place_when_there_is_room(self) -> None:
        for width, height in ((320, 568), (390, 844), (1024, 768), (1440, 900), (1920, 1080)):
            with self.subTest(viewport=f"{width}x{height}"):
                page = self.new_page(viewport={"width": width, "height": height}, reduced_motion="reduce")
                self.goto_home(page)
                bar = page.evaluate(self.HOME_BOXES)["bar"]
                self.assertAlmostEqual(bar["y"] + bar["height"] / 2, height * 0.56, delta=0.5)
                self.assertAlmostEqual(bar["x"] + bar["width"] / 2, width / 2, delta=0.5)
                self.assertAlmostEqual(bar["width"], min(640, width - 32), delta=0.5)
                page.close()

    def test_short_phone_summit_label_clears_the_activity_copy(self) -> None:
        # Below about 600px the stats rose over the range's crest, so the label landed on "Busiest day".
        for width, height in ((320, 501), (360, 501), (390, 560), (414, 501), (390, 844)):
            with self.subTest(viewport=f"{width}x{height}"):
                page = self.new_page(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True, reduced_motion="reduce")
                self.goto_home(page, "#activity")
                self.settle(page, 1)
                hits = page.evaluate("""async () => {
                  await document.fonts.ready;
                  const label = document.querySelector('[data-home] > [aria-hidden="true"]:has(> b)');
                  const l = label.getBoundingClientRect();
                  const lead = parseFloat(getComputedStyle(label).getPropertyValue('--lead'));
                  const x = label.dataset.flip === 'true' ? l.right : l.left;
                  const stop = document.querySelector('main section[data-stop="1"]');
                  return [...stop.querySelectorAll('h2, p, dt, dd')].filter((el) => {
                    const r = el.getBoundingClientRect();
                    const box = r.left < l.right && r.right > l.left && r.top < l.bottom && r.bottom > l.top;
                    const leader = r.left <= x && r.right >= x && r.top < l.bottom + lead && r.bottom > l.bottom;
                    return box || leader;
                  }).map((el) => el.textContent);
                }""")
                self.assertEqual(page.evaluate("document.querySelector('[data-home] > [aria-hidden=\"true\"]:has(> b)').style.opacity"), "1")
                self.assertEqual(hits, [])
                page.close()

    def test_palette_search_keeps_the_native_clear_button(self) -> None:
        for width, height, mobile in ((1440, 900, False), (390, 844, True)):
            with self.subTest(viewport=f"{width}x{height}"):
                page = self.new_page(viewport={"width": width, "height": height}, is_mobile=mobile, has_touch=mobile, reduced_motion="reduce")
                self.goto_home(page)
                page.get_by_role("button", name=re.compile("Search projects")).click()
                palette = page.get_by_role("dialog", name="Go anywhere")
                search = palette.get_by_role("combobox", name="Search projects, sections and months")
                search.fill("rust")
                # Chromium draws its clear button at the input's inline end; clicking it empties the query and leaves search open.
                box = search.bounding_box()
                page.mouse.click(box["x"] + box["width"] - 9, box["y"] + box["height"] / 2)
                expect(search).to_have_value("")
                expect(palette).to_be_visible()
                page.close()

    # The campsite, the sky's clock and the month highlight.
    def find_tent(self, page: Page) -> tuple[int, int]:
        """A viewport point over the camp's first tent: the pointer turns into a hand only over a tent."""
        width, height = page.viewport_size["width"], page.viewport_size["height"]
        for y in range(int(height * 0.6), int(height * 0.95), 12):
            for x in range(int(width * 0.05), int(width * 0.05) + 80, 20):
                page.mouse.move(x, y)
                if page.locator("[data-home]").evaluate("(home) => home.style.cursor") == "pointer":
                    return x, y
        self.fail("no tent under the pointer")

    def test_a_tent_names_its_repo_and_opens_it(self) -> None:
        page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="reduce")
        self.goto_home(page, "#projects")
        self.settle(page, 2)
        x, y = self.find_tent(page)
        name = page.locator("[data-repo]").first.get_attribute("data-repo")
        tip = page.locator("[data-tip]")
        expect(tip.locator("div").first).to_have_text(name)
        expect(tip).to_have_css("opacity", "1")
        page.mouse.click(x, y)
        button = page.locator(f'[data-repo="{name}"] button')
        expect(button).to_have_attribute("aria-expanded", "true")
        expect(button).to_be_focused()
        page.keyboard.press("4")
        expect(tip).to_have_css("opacity", "0")

    def test_the_camp_needs_room_between_the_list_and_the_waypoints(self) -> None:
        for (width, height), camp in {(1440, 900): "true", (390, 844): "true", (844, 390): "false"}.items():
            with self.subTest(width=width, height=height):
                page = self.new_page(viewport={"width": width, "height": height}, reduced_motion="reduce")
                self.goto_home(page, "#projects")
                expect(page.locator("[data-home]")).to_have_attribute("data-camp", camp)

    def test_the_scene_stays_live_when_visibility_changes_arrive_together(self) -> None:
        page = self.new_page(viewport={"width": 498, "height": 898}, color_scheme="dark", reduced_motion="reduce")
        # A busy phone reports the canvas hidden (before mount) and shown in one batch. Hold the reports until it shows.
        page.add_init_script("""(() => {
          const Native = IntersectionObserver;
          window.IntersectionObserver = class extends Native {
            constructor(callback, options) {
              const held = [];
              super((entries, observer) => {
                if (!held.length && entries[0].isIntersecting) held.push({ isIntersecting: false });
                held.push(...entries);
                if (held.at(-1).isIntersecting) callback(held.splice(0), observer);
              }, options);
            }
          };
        })()""")
        self.goto_home(page, "#projects")
        projects = page.evaluate(READ_CANVAS)
        self.walk(page, 1)
        page.evaluate(NEXT_FRAME)
        self.assertNotEqual(page.evaluate(READ_CANVAS), projects)

    def test_the_sky_follows_the_clock_without_animation(self) -> None:
        day = date(2027, 6, 15)  # Outside the Christmas theme, whose snow would move on the repaint by itself.
        page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion="reduce")
        page.clock.install(time=datetime.combine(day, time(12, 0)))
        self.goto_home(page)
        expect(page.locator("canvas[width][height]")).to_have_count(1)
        page.evaluate("async () => { await document.fonts.ready; }")
        # Frames now run only when the test steps the clock, so a repaint still queued from loading cannot land after the clock changes.
        page.clock.pause_at(datetime.combine(day, time(12, 10)))
        page.clock.run_for(1_000)
        noon = page.evaluate(READ_CANVAS)
        page.clock.run_for(1_000)
        self.assertEqual(page.evaluate(READ_CANVAS), noon)
        page.clock.set_system_time(datetime.combine(day, time(23, 0)))
        self.assertEqual(page.evaluate(READ_CANVAS), noon)
        page.clock.run_for(61_000)
        self.assertNotEqual(page.evaluate(READ_CANVAS), noon)

    def test_palette_month_lights_that_month_on_the_range(self) -> None:
        for motion in ("reduce", "no-preference"):
            with self.subTest(motion=motion):
                page = self.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark", reduced_motion=motion)
                self.goto_home(page)
                # The second calendar month is always whole.
                start = date.fromisoformat(SNAPSHOT["calendar"]["start"])
                first = (start.replace(day=1) + timedelta(days=32)).replace(day=1)
                after = (first + timedelta(days=32)).replace(day=1)
                days = SNAPSHOT["calendar"]["days"][(first - start).days:(after - start).days]
                label = first.strftime("%B %Y")
                page.keyboard.press("/")
                page.get_by_role("combobox").fill(label)
                page.keyboard.press("Enter")
                self.settle(page, 1)
                tip = page.locator("[data-tip]")
                expect(tip.locator("div").first).to_have_text(label)
                expect(tip.locator("div").last).to_have_text(contributions(sum(days)))
                expect(tip).to_have_css("opacity", "1")
                slider = page.get_by_role("slider", name="Weekly contributions")
                expect(slider).to_be_focused()
                expect(slider).to_have_attribute("aria-valuetext", f"{label}: {contributions(sum(days))}")
                page.evaluate("async () => { await document.fonts.ready; }")
                page.evaluate(NEXT_FRAME)
                lit = page.evaluate(READ_CANVAS)
                # Stepping to a week puts the month away.
                page.keyboard.press("ArrowRight")
                expect(slider).to_have_attribute("aria-valuetext", re.compile("^Week of "))
                expect(tip.locator("div").first).to_have_text(re.compile("^Week of "))
                if motion == "reduce":
                    # Back on the month's busiest week, the marker stands where it did and the range is still: only the light has gone.
                    page.keyboard.press("ArrowLeft")
                    page.evaluate(NEXT_FRAME)
                    self.assertNotEqual(page.evaluate(READ_CANVAS), lit, "the month was never lit on the range")


if __name__ == "__main__":
    unittest.main()
