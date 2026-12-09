import assert from "node:assert/strict";
import test from "node:test";
import {
  busiestDay,
  currentMonth,
  githubData,
  longestStreak,
  monthTotals,
  relativeDay,
  weeklyTotals,
  type GithubData,
} from "../lib/github-data.ts";

function fixture(start: string, days: number[]): GithubData {
  return {
    generatedAt: "2024-03-02T12:00:00Z",
    login: "test",
    since: 2020,
    calendar: { start, days },
    totals: { contributions: 0, commits: 0, pullRequests: 0, issues: 0, reposTouched: 0, publicRepos: 0 },
    repos: [],
  };
}

test("weeklyTotals keeps zero weeks and sums a partial last week", () => {
  assert.deepEqual(weeklyTotals([1, 2, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 6]), [4, 0, 11]);
  assert.deepEqual(weeklyTotals([]), []);
});

test("longestStreak counts streaks that end on the last day", () => {
  assert.equal(longestStreak([1, 4, 0, 2, 1, 6]), 3);
  assert.equal(longestStreak([1, 1, 1, 0, 1]), 3);
  assert.equal(longestStreak([0, 0]), 0);
  assert.equal(longestStreak([]), 0);
});

test("busiestDay returns the first tied maximum across a leap day", () => {
  assert.deepEqual(busiestDay(fixture("2024-02-28", [1, 0, 8, 8])), { date: "2024-03-01", count: 8 });
  assert.deepEqual(busiestDay(fixture("2024-02-28", [0, 0])), { date: "2024-02-28", count: 0 });
  assert.deepEqual(busiestDay(fixture("2024-02-28", [])), { date: "2024-02-28", count: 0 });
});

test("monthTotals groups partial months in order across a year boundary", () => {
  assert.deepEqual(monthTotals(fixture("2023-12-30", [4, 0, 0, 7])), [
    { key: "2023-12", label: "December 2023", total: 4, days: [4, 0] },
    { key: "2024-01", label: "January 2024", total: 7, days: [0, 7] },
  ]);
  assert.deepEqual(monthTotals(fixture("2024-03-01", [])), []);
});

test("currentMonth uses the last snapshot month and counts its zero days", () => {
  assert.deepEqual(currentMonth(fixture("2024-02-28", [90, 90, 0, 6])), {
    label: "March",
    total: 6,
    dayCount: 2,
  });
  assert.deepEqual(currentMonth(fixture("2024-03-12", [0, 0])), {
    label: "March",
    total: 0,
    dayCount: 2,
  });
  assert.deepEqual(currentMonth(fixture("2024-03-01", [])), { label: "", total: 0, dayCount: 0 });
});

test("relativeDay uses local calendar days across a year boundary", () => {
  const now = new Date(2025, 0, 1, 23, 59);
  assert.equal(relativeDay("2025-01-01", now), "today");
  assert.equal(relativeDay("2024-12-31", now), "yesterday");
  assert.equal(relativeDay("2024-12-30", now), "2 days ago");
  assert.equal(relativeDay("2024-12-03", now), "29 days ago");
  assert.equal(relativeDay("2024-12-02", now), "2 Dec");
  assert.equal(relativeDay("2025-01-02", now), "2 Jan");
});

test("relativeDay handles daylight saving transitions", () => {
  assert.equal(relativeDay("2024-03-09", new Date(2024, 2, 10, 0, 1)), "yesterday");
  assert.equal(relativeDay("2024-03-10", new Date(2024, 2, 11, 0, 1)), "yesterday");
  assert.equal(relativeDay("2024-11-03", new Date(2024, 10, 4, 0, 1)), "yesterday");
});

test("the committed GitHub snapshot matches the shared schema", () => {
  const date = /^\d{4}-\d{2}-\d{2}$/;
  assert.deepEqual(Object.keys(githubData).sort(), ["calendar", "generatedAt", "login", "repos", "since", "totals"]);
  assert.equal(githubData.login, "luinbytes");
  assert.equal(new Date(githubData.generatedAt).toISOString(), githubData.generatedAt);
  assert.ok(Number.isInteger(githubData.since));
  assert.deepEqual(Object.keys(githubData.calendar).sort(), ["days", "start"]);
  assert.match(githubData.calendar.start, date);
  assert.ok(githubData.calendar.days.length > 0);
  assert.ok(githubData.calendar.days.every((count) => Number.isSafeInteger(count) && count >= 0));
  assert.deepEqual(Object.keys(githubData.totals).sort(), [
    "commits", "contributions", "issues", "publicRepos", "pullRequests", "reposTouched",
  ]);
  assert.ok(Object.values(githubData.totals).every((count) => Number.isSafeInteger(count) && count >= 0));
  assert.equal(githubData.totals.contributions, githubData.calendar.days.reduce((sum, count) => sum + count, 0));
  assert.equal(githubData.repos.length, 14);
  for (const repo of githubData.repos) {
    assert.deepEqual(Object.keys(repo).sort(), ["description", "language", "name", "pushedAt", "url"]);
    assert.equal(typeof repo.name, "string");
    assert.equal(typeof repo.description, "string");
    assert.ok(repo.language === null || typeof repo.language === "string");
    assert.match(repo.pushedAt, date);
    assert.equal(repo.url, `https://github.com/${githubData.login}/${repo.name}`);
  }
});
