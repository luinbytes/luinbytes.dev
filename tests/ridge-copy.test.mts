import assert from "node:assert/strict";
import test from "node:test";

import type { GithubData } from "@/lib/github-data";
import { createWheelGesture, ridgeHeadline, stopFromHash, stopHash, weekLabel } from "../components/ridge/ridge-copy.ts";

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
});

test("weekLabel counts whole weeks from the calendar start", () => {
  assert.equal(weekLabel("2025-12-07", 0), "7 Dec");
  assert.equal(weekLabel("2025-12-07", 4), "4 Jan");
});

test("wheel gesture steps once, then waits for the gesture to end", () => {
  const wheel = createWheelGesture({ threshold: 60, gap: 200 });
  assert.equal(wheel(30, 0), 0);
  assert.equal(wheel(40, 10), 1);
  for (let t = 20; t < 1500; t += 16) assert.equal(wheel(80, t), 0); // momentum tail
  assert.equal(wheel(-100, 2000), -1);
});
