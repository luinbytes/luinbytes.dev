import assert from "node:assert/strict";
import test from "node:test";

import type { GithubData } from "@/lib/github-data";
import { boxesOverlap, createWheelGesture, pushedThisWeek, ridgeHeadline, shortDate, stopFromHash, stopHash, weekLabel, wheelPixels } from "../components/ridge/ridge-copy.ts";

const data = (start: string, days: number[]) => ({ calendar: { start, days } }) as GithubData;

test("section hashes use plain names and accept legacy links", () => {
  for (const [index, hash, legacy] of [
    [0, "#home", "#arrival"],
    [1, "#activity", "#ridge"],
    [2, "#projects", "#Camp"],
    [3, "#contact", "#signal"],
  ] as const) {
    assert.equal(stopHash(index), hash);
    assert.equal(stopFromHash(hash), index);
    assert.equal(stopFromHash(legacy), index);
  }
  assert.equal(stopFromHash(""), 0);
  assert.equal(stopFromHash("#"), 0);
  assert.equal(stopFromHash("#main"), null);
});

test("ridgeHeadline claims the steepest climb only when the current month's daily rate is highest", () => {
  const steep = ridgeHeadline(data("2026-11-29", [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 5, 6]));
  assert.equal(steep.lead, "December is the steepest climb yet: ");
  assert.equal(steep.total, "11");
  assert.equal(steep.rest, " contributions in 10 days.");

  const flat = ridgeHeadline(data("2026-11-30", [50, 1]));
  assert.equal(flat.lead, "December so far: ");
  assert.equal(flat.rest, " contribution in 1 day.");

  // The rate decides, not the total: 5 a day for two days beats 1 a day for thirty.
  const lead = (start: string, days: number[]) => ridgeHeadline(data(start, days)).lead;
  assert.equal(lead("2026-11-01", [...Array<number>(30).fill(1), 5, 5]), "December is the steepest climb yet: ");
  // A tie is not a new steepest, and older months than the last count too.
  assert.equal(lead("2026-11-30", [1, 1]), "December so far: ");
  assert.equal(lead("2026-10-31", [9, ...Array<number>(30).fill(0), 1]), "December so far: ");
});

/** Runs `check` on a clock behind UTC and one ahead of it: CI's own clock is UTC, where reading a date in local time passes. */
function eitherSideOfUtc(check: () => void) {
  const zone = process.env.TZ;
  try {
    for (const tz of ["America/Los_Angeles", "Pacific/Auckland"]) {
      process.env.TZ = tz;
      check();
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
}

test("weekLabel counts whole weeks from the calendar start", () => eitherSideOfUtc(() => {
  assert.equal(weekLabel("2025-12-07", 0), "7 Dec");
  assert.equal(weekLabel("2025-12-07", 4), "4 Jan");
  assert.equal(weekLabel("2025-12-07T00:30:00Z", 4), "4 Jan");
}));

test("shortDate formats ISO dates and timestamps in UTC", () => eitherSideOfUtc(() => {
  assert.equal(shortDate("2026-12-09"), "9 Dec");
  assert.equal(shortDate("2026-12-09T00:30:00Z", true), "9 Dec 2026");
  assert.equal(shortDate("2026-12-09T23:30:00Z", true), "9 Dec 2026");
}));

test("wheel gesture steps once, then waits for the gesture to end", () => {
  const wheel = createWheelGesture({ threshold: 60, gap: 200 });
  assert.equal(wheel(30, 0), 0);
  assert.equal(wheel(40, 10), 1);
  for (let t = 20; t < 1500; t += 16) assert.equal(wheel(80, t), 0); // momentum tail
  assert.equal(wheel(-100, 2000), -1);
});

test("wheel deltas in lines and pages count as pixels", () => {
  assert.equal(wheelPixels(-120, 0, 800), -120);
  assert.equal(wheelPixels(3, 1, 800), 72);
  assert.equal(wheelPixels(-1, 2, 800), -800);
  // Raw line counts never reach the pixel threshold; one 3-line notch (Firefox's default) or one page does.
  assert.equal(createWheelGesture()(3, 0), 0);
  assert.equal(createWheelGesture()(wheelPixels(3, 1, 800), 0), 1);
  assert.equal(createWheelGesture()(wheelPixels(-1, 2, 800), 0), -1);
});

test("boxesOverlap needs shared area, not a shared edge", () => {
  const label = { x: 100, y: 50, w: 80, h: 40 };
  assert.equal(boxesOverlap(label, { x: 150, y: 70, w: 176, h: 56 }), true);
  assert.equal(boxesOverlap({ x: 0, y: 0, w: 400, h: 400 }, label), true); // one inside the other
  assert.equal(boxesOverlap(label, { x: 180, y: 50, w: 10, h: 10 }), false); // touches the right edge
  assert.equal(boxesOverlap(label, { x: 100, y: 90, w: 80, h: 10 }), false); // touches the bottom edge
  assert.equal(boxesOverlap(label, { x: 0, y: 0, w: 99, h: 49 }), false);
});

test("a campfire burns for seven days after a push", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  assert.equal(pushedThisWeek("2026-12-23T11:00:00Z", now), true);
  assert.equal(pushedThisWeek("2026-12-16T12:00:01Z", now), true);
  assert.equal(pushedThisWeek("2026-12-16T12:00:00Z", now), false);
});
