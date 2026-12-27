import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  busiestDay,
  currentMonth,
  githubData,
  longestStreak,
  monthDays,
  monthTotals,
  relativeDay,
  weeklyTotals,
  type GithubData,
} from "../lib/github-data.ts";
import { isValidGithubSnapshot } from "../scripts/validate-github-data.mts";
import { REPO_COUNT, isValidRepoList, repoFromGraphql, reposFromRest, restReposUrl, selectRepos, type Repo } from "../lib/github-repos.ts";
import { CACHE_KEY, CACHE_MS, COOLDOWN_KEY, MAX_COOLDOWN_MS, MIN_COOLDOWN_MS, cooldownMs, loadLiveRepos } from "../components/ridge/live-repos.ts";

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

test("monthDays places a month and its busiest day in the calendar", () => {
  const months = monthTotals(fixture("2023-12-30", [4, 0, 0, 7, 2]));
  assert.deepEqual(monthDays(months, "2023-12"), { first: 0, last: 1, busiest: 0 });
  assert.deepEqual(monthDays(months, "2024-01"), { first: 2, last: 4, busiest: 3 });
  assert.equal(monthDays(months, "2024-02"), null);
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

/** Puts TZ back once a test that changes it is over. */
function restoreZoneAfter(t: TestContext) {
  const originalZone = process.env.TZ;
  t.after(() => {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });
}

test("relativeDay handles daylight saving transitions", (t) => {
  restoreZoneAfter(t);
  process.env.TZ = "America/New_York"; // the clocks change on these dates here, and never on a UTC runner
  assert.equal(relativeDay(new Date(2024, 2, 9, 23, 59).toISOString(), new Date(2024, 2, 10, 0, 1)), "yesterday");
  assert.equal(relativeDay(new Date(2024, 2, 10, 0, 1).toISOString(), new Date(2024, 2, 11, 0, 1)), "yesterday");
  assert.equal(relativeDay(new Date(2024, 10, 3, 0, 1).toISOString(), new Date(2024, 10, 4, 0, 1)), "yesterday");
});

test("relativeDay puts the same push on each visitor's local calendar", (t) => {
  restoreZoneAfter(t);
  const pushedAt = "2026-12-09T00:30:00Z";
  const now = new Date("2026-12-09T08:30:00Z");
  const later = new Date("2027-01-10T12:00:00Z");
  process.env.TZ = "America/Los_Angeles";
  assert.equal(relativeDay(pushedAt, now), "yesterday");
  assert.equal(relativeDay(pushedAt, later), "8 Dec");
  process.env.TZ = "Pacific/Auckland";
  assert.equal(relativeDay(pushedAt, now), "today");
  assert.equal(relativeDay(pushedAt, later), "9 Dec");
});

test("the snapshot fetcher retains the 14 most recent pushes and rejects nonconsecutive calendars", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "github-snapshot-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const scripts = join(directory, "scripts");
  mkdirSync(scripts);
  const script = join(scripts, "fetch-github-data.mjs");
  copyFileSync(new URL("../scripts/fetch-github-data.mjs", import.meta.url), script);
  copyFileSync(new URL("../scripts/validate-github-data.mts", import.meta.url), join(scripts, "validate-github-data.mts"));
  mkdirSync(join(directory, "lib"));
  copyFileSync(new URL("../lib/github-repos.ts", import.meta.url), join(directory, "lib", "github-repos.ts"));
  // Read the request like the real gh does: a stub that exits without reading stdin races
  // spawnSync's input write and fails with EPIPE on Linux.
  writeFileSync(join(directory, "gh"), [
    "#!/bin/sh",
    'request=$(cat)',
    'case "$request" in *RidgeSnapshot*) printf "%s" "$GITHUB_FIXTURE" ;; *) exit 1 ;; esac',
    "",
  ].join("\n"), { mode: 0o755 });

  const nodes = Array.from({ length: 15 }, (_, index) => ({
    name: `repo-${index}`,
    description: index === 0 ? null : `Description ${index}`,
    pushedAt: `2026-12-${String(20 - index).padStart(2, "0")}T00:30:00Z`,
    primaryLanguage: null,
    url: `https://github.com/luinbytes/repo-${index}`,
  }));
  const user = {
    login: "luinbytes",
    createdAt: "2018-01-01T00:00:00Z",
    repositories: { totalCount: nodes.length, pageInfo: { hasNextPage: false }, nodes },
    contributionsCollection: {
      totalCommitContributions: 0,
      totalPullRequestContributions: 0,
      totalIssueContributions: 0,
      totalRepositoriesWithContributedCommits: 0,
      contributionCalendar: {
        totalContributions: 0,
        weeks: [{ contributionDays: Array.from({ length: 360 }, (_, index) => ({
          date: new Date(Date.UTC(2025, 11, 26 + index)).toISOString().slice(0, 10),
          contributionCount: 0,
        })) }],
      },
    },
  };
  const fetchSnapshot = () => execFileSync(process.execPath, [script], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PATH: directory + delimiter + process.env.PATH,
      GH_STATS_TOKEN: "",
      GITHUB_FIXTURE: JSON.stringify({ data: { user } }),
    },
  });
  fetchSnapshot();

  const output = join(directory, "data", "github.json");
  const snapshot = readFileSync(output, "utf8");
  const { repos } = JSON.parse(snapshot);
  assert.deepEqual(repos, nodes.slice(0, 14).map(({ primaryLanguage, ...repo }) => ({
    ...repo,
    language: primaryLanguage,
  })));

  const { contributionDays } = user.contributionsCollection.contributionCalendar.weeks[0];
  const originalDay = contributionDays[1].date;
  for (const invalidDay of [contributionDays[0].date, contributionDays[2].date, "not-a-date"]) {
    contributionDays[1].date = invalidDay;
    assert.throws(fetchSnapshot, /GitHub returned nonconsecutive contribution dates/);
    assert.equal(readFileSync(output, "utf8"), snapshot);
  }
  contributionDays[1].date = originalDay;
  contributionDays.splice(1, 1);
  assert.throws(fetchSnapshot, /GitHub returned nonconsecutive contribution dates/);
  assert.equal(readFileSync(output, "utf8"), snapshot);

  // A failed refresh prints one line naming the GraphQL error, so CI logs show why it fell back.
  const failure = spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: directory + delimiter + process.env.PATH,
      GH_STATS_TOKEN: "",
      GITHUB_FIXTURE: JSON.stringify({ errors: [{ type: "INSUFFICIENT_SCOPES", message: "Missing read:user" }] }),
    },
  });
  assert.equal(failure.status, 1);
  assert.equal(failure.stderr, "GitHub stats refresh failed: GitHub GraphQL did not return the requested data for luinbytes. Errors: INSUFFICIENT_SCOPES.\n");
  assert.equal(readFileSync(output, "utf8"), snapshot);

  // A malformed credential makes fetch reject the header before any request, quoting it in the error.
  const credential = "\nSYNTHETIC-credential-7f3a\n";
  const rejected = spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: { ...process.env, PATH: directory + delimiter + process.env.PATH, GH_STATS_TOKEN: credential },
  });
  assert.equal(rejected.status, 1);
  assert.equal(rejected.stderr, "GitHub stats refresh failed: unexpected TypeError.\n");
  assert.ok(!rejected.stdout.includes("SYNTHETIC"));
  assert.equal(readFileSync(output, "utf8"), snapshot);
});

test("snapshot validation accepts calendars of 360 through 372 days", () => {
  for (const length of [360, 372]) {
    const snapshot = fixture("2024-02-29", Array.from({ length }, () => 0));
    snapshot.login = "luinbytes";
    snapshot.repos = githubData.repos.slice(0, 1);
    snapshot.totals.publicRepos = 1;
    assert.equal(isValidGithubSnapshot(snapshot), true);
  }
});

test("snapshot validation rejects out-of-range calendar lengths and invalid start dates", () => {
  for (const length of [359, 373, 750]) {
    const days = Array.from({ length }, (_, index) => index === 0 ? githubData.totals.contributions : 0);
    assert.equal(isValidGithubSnapshot({ ...githubData, calendar: { ...githubData.calendar, days } }), false);
  }
  for (const start of ["2025-02-29", "2025-12-07T00:00:00Z", "2025-13-01"]) {
    assert.equal(isValidGithubSnapshot({ ...githubData, calendar: { ...githubData.calendar, start } }), false);
  }
});

test("snapshot validation requires non-negative safe integers for every count", () => {
  const { days: counts } = githubData.calendar;
  const busiest = counts.indexOf(Math.max(...counts));
  const other = busiest ? 0 : 1;
  for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, "1"]) {
    // Another day makes up the difference, so the days still add up and only the bad count can fail.
    const days: unknown[] = [...counts];
    days[busiest] = value;
    days[other] = counts[other] + counts[busiest] - Number(value);
    assert.equal(isValidGithubSnapshot({ ...githubData, calendar: { ...githubData.calendar, days } }), false);
    for (const field of Object.keys(githubData.totals)) {
      assert.equal(isValidGithubSnapshot({ ...githubData, totals: { ...githubData.totals, [field]: value } }), false);
    }
  }
});

test("snapshot validation rejects inconsistent totals", () => {
  const { totals } = githubData;
  for (const change of [
    { contributions: totals.contributions + 1 },
    { contributions: totals.contributions - 1 },
    { commits: totals.contributions },
    { reposTouched: totals.commits + 1 },
    { publicRepos: githubData.repos.length - 1 },
  ]) {
    assert.equal(isValidGithubSnapshot({ ...githubData, totals: { ...totals, ...change } }), false);
  }
});

test("snapshot validation limits repo lists to one through fourteen distinct repos", () => {
  const [first] = githubData.repos;
  const name = first.name.toUpperCase();
  const extra = { ...first, name: "extra", url: "https://github.com/luinbytes/extra" };
  for (const repos of [
    [],
    [extra, ...githubData.repos],
    [first, first],
    [first, { ...first, name, url: `https://github.com/luinbytes/${name}` }],
  ]) {
    assert.equal(isValidGithubSnapshot({ ...githubData, repos }), false);
  }
});

test("snapshot validation requires GitHub repo URLs under luinbytes", () => {
  const [repo] = githubData.repos;
  for (const url of [
    `http://github.com/luinbytes/${repo.name}`,
    `https://example.com/luinbytes/${repo.name}`,
    `https://github.com/another-user/${repo.name}`,
    `${repo.url}?extra=1`,
    "https://github.com/luinbytes/another-repo",
  ]) {
    assert.equal(isValidGithubSnapshot({ ...githubData, repos: [{ ...repo, url }] }), false);
  }
  assert.equal(isValidGithubSnapshot({ ...githubData, login: "another-user" }), false);
  assert.equal(isValidGithubSnapshot({
    ...githubData,
    repos: [{ ...repo, name: "..", url: "https://github.com/luinbytes/.." }],
  }), false);
});

test("snapshot validation orders repos by descending push time and allows ties", () => {
  const [first, second] = githubData.repos;
  assert.equal(isValidGithubSnapshot({ ...githubData, repos: [{ ...second, pushedAt: "2000-01-01T00:00:00Z" }, first] }), false);
  assert.equal(isValidGithubSnapshot({
    ...githubData,
    repos: [first, { ...second, pushedAt: first.pushedAt }],
  }), true);
  assert.equal(isValidGithubSnapshot({
    ...githubData,
    repos: [
      { ...first, pushedAt: `${first.pushedAt.slice(0, -1)}.001Z` },
      { ...second, pushedAt: first.pushedAt },
    ],
  }), true);
});

test("snapshot validation requires real ISO 8601 UTC timestamps and rejects future snapshots", () => {
  const [repo] = githubData.repos;
  for (const invalid of [
    "12/09/2026",
    "2025-01-01",
    "2025-01-01T00:00:00+00:00",
    "2025-01-01T24:00:00Z",
    "2025-02-29T00:00:00Z",
  ]) {
    assert.equal(isValidGithubSnapshot({ ...githubData, generatedAt: invalid }), false);
    assert.equal(isValidGithubSnapshot({ ...githubData, repos: [{ ...repo, pushedAt: invalid }] }), false);
  }
  assert.equal(isValidGithubSnapshot({ ...githubData, generatedAt: "2024-02-29T00:00:00Z" }), true);
  assert.equal(isValidGithubSnapshot({ ...githubData, generatedAt: new Date(Date.now() + 86_400_000).toISOString() }), false);
});

test("snapshot validation rejects missing fields and unparseable timestamps", () => {
  const [{ name, url, ...repo }] = githubData.repos;
  assert.equal(isValidGithubSnapshot({ ...githubData, repos: [{ ...repo, name }] }), false);
  assert.equal(isValidGithubSnapshot({ ...githubData, repos: [{ ...repo, url }] }), false);
  const totals: Partial<GithubData["totals"]> = { ...githubData.totals };
  delete totals.issues;
  assert.equal(isValidGithubSnapshot({ ...githubData, totals }), false);
  assert.equal(isValidGithubSnapshot({ ...githubData, generatedAt: undefined }), false);
  assert.equal(isValidGithubSnapshot({ ...githubData, generatedAt: "yesterday" }), false);
});

test("the committed GitHub snapshot matches the shared schema", () => {
  assert.equal(isValidGithubSnapshot(githubData), true);
  const date = /^\d{4}-\d{2}-\d{2}$/;
  const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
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
    assert.ok(repo.description === null || typeof repo.description === "string");
    assert.ok(repo.language === null || typeof repo.language === "string");
    assert.match(repo.pushedAt, timestamp);
    assert.equal(repo.url, `https://github.com/${githubData.login}/${repo.name}`);
  }
  const pushes = githubData.repos.map((repo) => Date.parse(repo.pushedAt));
  assert.ok(pushes.every(Number.isFinite));
  assert.deepEqual(pushes, [...pushes].sort((a, b) => b - a));
});

// Live repo list: the REST client must select exactly what the GraphQL snapshot script selects.

function restItem(repo: Repo | (Omit<Repo, "pushedAt"> & { pushedAt: string | null }), extra: Record<string, unknown> = {}) {
  return {
    id: 1, name: repo.name, full_name: `luinbytes/${repo.name}`, private: false, fork: false,
    description: repo.description, language: repo.language, pushed_at: repo.pushedAt, html_url: repo.url,
    owner: { login: "luinbytes" }, ...extra,
  };
}

const sixteen = Array.from({ length: 16 }, (_, index) => ({
  name: `repo-${index}`,
  description: index === 1 ? null : `Description ${index}`,
  language: index % 3 === 0 ? null : "Rust",
  pushedAt: index === 2 ? null : `2026-12-${String(25 - index).padStart(2, "0")}T0${index % 10}:30:00Z`,
  url: `https://github.com/luinbytes/repo-${index}`,
}));

test("repo selection keeps the 14 most recent pushes, skips unpushed repos and keeps null descriptions", () => {
  const shuffled = [...sixteen].reverse();
  const repos = selectRepos(shuffled);
  assert.equal(repos.length, REPO_COUNT);
  assert.deepEqual(repos.map((repo) => repo.name), sixteen.filter((repo) => repo.pushedAt).slice(0, 14).map((repo) => repo.name));
  assert.equal(repos.find((repo) => repo.name === "repo-1")?.description, null);
  assert.ok(repos.every((repo) => Object.keys(repo).sort().join() === "description,language,name,pushedAt,url"));
});

test("GraphQL and REST responses for the same repos select identical lists", () => {
  const graphql = sixteen.map(({ language, ...repo }) => repoFromGraphql({ ...repo, primaryLanguage: language ? { name: language } : null }));
  const rest = reposFromRest(sixteen.map((repo) => restItem(repo)), "luinbytes");
  assert.deepEqual(rest, selectRepos(graphql));
  assert.equal(rest?.[0].pushedAt, "2026-12-25T00:30:00Z");
});

test("REST validation rejects malformed bodies and skips private repos", () => {
  const ok = sixteen.map((repo) => restItem(repo));
  assert.equal(reposFromRest({ message: "API rate limit exceeded" }, "luinbytes"), null);
  assert.equal(reposFromRest([], "luinbytes"), null);
  assert.equal(reposFromRest("[]", "luinbytes"), null);
  assert.equal(reposFromRest([...ok, { ...ok[0], name: 7 }], "luinbytes"), null);
  assert.equal(reposFromRest([...ok, { ...ok[0], pushed_at: "soon" }], "luinbytes"), null);
  // Its own name and address, so only the field that is not text can fail.
  const extra = restItem(renamed(sixteen[0] as Repo, "extra"));
  assert.equal(reposFromRest([...ok, { ...extra, description: { html: "<b>" } }], "luinbytes"), null);
  assert.equal(reposFromRest([...ok, { ...extra, language: 7 }], "luinbytes"), null);
  assert.equal(reposFromRest([{ ...ok[0], html_url: "https://evil.example/repo-0" }], "luinbytes"), null);
  const withPrivate = reposFromRest([restItem({ ...sixteen[0], name: "secret", url: "https://github.com/luinbytes/secret" }, { private: true }), ...ok], "luinbytes");
  assert.ok(withPrivate && !withPrivate.some((repo) => repo.name === "secret"));
  assert.equal(restReposUrl("luinbytes"), "https://api.github.com/users/luinbytes/repos?type=owner&sort=pushed&direction=desc&per_page=100");
});

function memoryStorage(initial: Record<string, string> = {}, broken = false) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    storage: () => {
      if (broken) throw new DOMException("blocked", "SecurityError");
      return {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
      } as Storage;
    },
  };
}

function fakeFetch(responses: (Response | Error | "hang")[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next === "hang") {
      return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    }
    if (next instanceof Error) throw next;
    return next;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const restBody = () => JSON.stringify(sixteen.map((repo) => restItem(repo)));

test("live repos are cached for ten minutes and revalidated with the ETag", async () => {
  const { storage, store } = memoryStorage();
  let clock = 1_000_000;
  const now = () => clock;
  const { fetch, calls } = fakeFetch([
    new Response(restBody(), { status: 200, headers: { ETag: 'W/"abc"' } }),
    new Response(null, { status: 304 }),
  ]);
  const first = await loadLiveRepos("luinbytes", { fetch, storage, now });
  assert.equal(first?.length, 14);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, restReposUrl("luinbytes"));
  assert.equal(new Headers(calls[0].init.headers).get("If-None-Match"), null);
  assert.ok(store.has(CACHE_KEY));

  clock += CACHE_MS - 1;
  assert.deepEqual(await loadLiveRepos("luinbytes", { fetch, storage, now }), first);
  assert.equal(calls.length, 1, "a fresh cache entry answers without a request");

  clock += 2;
  assert.deepEqual(await loadLiveRepos("luinbytes", { fetch, storage, now }), first);
  assert.equal(calls.length, 2);
  assert.equal(new Headers(calls[1].init.headers).get("If-None-Match"), 'W/"abc"');
  assert.equal(JSON.parse(store.get(CACHE_KEY) ?? "{}").savedAt, clock, "a 304 renews the cache");
});

test("live repos fall back to the snapshot on errors, rate limits, timeouts and bad JSON", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const cases: [string, Response | Error | "hang"][] = [
    // Good bodies, so only the status turns these away.
    ["rate limit", new Response(restBody(), { status: 403 })],
    ["too many requests", new Response(restBody(), { status: 429 })],
    ["server error", new Response(restBody(), { status: 502 })],
    ["malformed JSON", new Response("{not json", { status: 200 })],
    ["wrong shape", new Response('{"items":[]}', { status: 200 })],
    ["offline", new TypeError("Failed to fetch")],
    ["timeout", "hang"],
    ["304 without a cache", new Response(null, { status: 304 })],
  ];
  for (const [name, response] of cases) {
    const { storage, store } = memoryStorage();
    const { fetch } = fakeFetch([response]);
    const result = loadLiveRepos("luinbytes", { fetch, storage });
    if (response === "hang") t.mock.timers.tick(5000);
    assert.equal(await result, null, name);
    assert.equal(store.has(CACHE_KEY), false, `${name} caches nothing`);
  }
});

test("live repos still load when storage throws or holds a corrupt entry", async () => {
  for (const { storage } of [memoryStorage({}, true), memoryStorage({ [CACHE_KEY]: "{oops" }), memoryStorage({ [CACHE_KEY]: '{"savedAt":1,"etag":null,"repos":[{"name":"x"}]}' })]) {
    const { fetch, calls } = fakeFetch([new Response(restBody(), { status: 200 })]);
    assert.equal((await loadLiveRepos("luinbytes", { fetch, storage, now: () => 2 }))?.length, 14);
    assert.equal(new Headers(calls[0].init.headers).get("If-None-Match"), null);
  }
});

// List-level rules shared by the snapshot validator, the REST client and the session cache.

const fourteen = () => selectRepos(sixteen) as Repo[];
const renamed = (repo: Repo, name: string): Repo => ({ ...repo, name, url: `https://github.com/luinbytes/${name}` });
const badLists: [string, unknown[]][] = [
  ["a duplicate name", [fourteen()[0], ...fourteen().slice(0, 13)]],
  ["a duplicate name in another case", [fourteen()[0], renamed(fourteen()[1], fourteen()[0].name.toUpperCase())]],
  ["a slash in the name", [renamed(fourteen()[0], "luinbytes/repo-0")]],
  ["a rolled-over date", [{ ...fourteen()[0], pushedAt: "2025-02-29T00:00:00Z" }]],
  ["more than 14 entries", [...fourteen(), renamed({ ...fourteen()[13], pushedAt: "2000-01-01T00:00:00Z" }, "repo-extra")]],
];

test("repo lists reject duplicates, slashes, rolled-over dates and more than 14 entries", () => {
  assert.equal(isValidRepoList(fourteen(), "luinbytes"), true);
  for (const [name, repos] of badLists) {
    assert.equal(isValidRepoList(repos, "luinbytes"), false, name);
    assert.equal(isValidGithubSnapshot({ ...githubData, repos, totals: { ...githubData.totals, publicRepos: 99 } }), false, `snapshot: ${name}`);
  }
});

test("REST validation rejects duplicate names, slashes in names and rolled-over dates", () => {
  const ok = sixteen.map((repo) => restItem(repo));
  const first = sixteen[0] as Repo;
  assert.equal(reposFromRest([...ok, restItem(first)], "luinbytes"), null, "duplicate");
  assert.equal(reposFromRest([...ok, restItem(renamed(first, "a/b"))], "luinbytes"), null, "slash");
  assert.equal(reposFromRest([...ok, restItem({ ...first, pushedAt: "2025-02-29T00:00:00Z" })], "luinbytes"), null, "2025-02-29");
  assert.equal(reposFromRest([...ok, restItem({ ...first, pushedAt: "2025-01-01T00:00:00+00:00" })], "luinbytes"), null, "offset");
  assert.equal(reposFromRest(ok, "luinbytes")?.length, REPO_COUNT, "a 16-repo body selects 14");
});

test("a malformed cache is ignored, so a failed refresh keeps the snapshot", async () => {
  for (const [name, repos] of badLists) {
    const { storage } = memoryStorage({ [CACHE_KEY]: JSON.stringify({ savedAt: 1, etag: 'W/"old"', repos }) });
    const { fetch, calls } = fakeFetch([new TypeError("Failed to fetch")]);
    assert.equal(await loadLiveRepos("luinbytes", { fetch, storage, now: () => 2 }), null, name);
    assert.equal(calls.length, 1, `${name}: the bad entry does not answer`);
    assert.equal(new Headers(calls[0].init.headers).get("If-None-Match"), null, `${name}: nor lend its ETag`);
  }
});

// GitHub answers a spent limit with either status.
for (const status of [403, 429]) test(`a ${status} rate limit starts a cooldown that skips requests until it ends`, async () => {
  const { storage, store } = memoryStorage();
  let clock = 1_000_000;
  const now = () => clock;
  const { fetch, calls } = fakeFetch([
    new Response("", { status, headers: { "Retry-After": "120" } }),
    new Response(restBody(), { status: 200 }),
  ]);
  assert.equal(await loadLiveRepos("luinbytes", { fetch, storage, now }), null);
  assert.equal(JSON.parse(store.get(COOLDOWN_KEY) ?? "0"), clock + 120_000);
  clock += 119_999;
  assert.equal(await loadLiveRepos("luinbytes", { fetch, storage, now }), null);
  assert.equal(calls.length, 1, "no request during the cooldown");
  clock += 1;
  assert.equal((await loadLiveRepos("luinbytes", { fetch, storage, now }))?.length, REPO_COUNT);
  assert.equal(calls.length, 2);
});

test("the cooldown comes from Retry-After, else X-RateLimit-Reset, within a minute and an hour", () => {
  const now = 1_700_000_000_000;
  const wait = (headers: Record<string, string>) => cooldownMs(new Headers(headers), now);
  assert.equal(wait({ "Retry-After": "300", "X-RateLimit-Reset": String(now / 1000 + 900) }), 300_000);
  assert.equal(wait({ "Retry-After": new Date(now + 600_000).toUTCString() }), 600_000);
  assert.equal(wait({ "X-RateLimit-Reset": String(now / 1000 + 900) }), 900_000);
  assert.equal(wait({ "X-RateLimit-Reset": String(now / 1000 + 86_400) }), MAX_COOLDOWN_MS);
  assert.equal(wait({ "X-RateLimit-Reset": String(now / 1000 - 10) }), MIN_COOLDOWN_MS);
  assert.equal(wait({ "Retry-After": "soon" }), MIN_COOLDOWN_MS);
  assert.equal(wait({}), MIN_COOLDOWN_MS);
});

test("a cooldown beyond the cap is not trusted", async () => {
  const { storage } = memoryStorage({ [COOLDOWN_KEY]: String(2 + MAX_COOLDOWN_MS + 1) });
  const { fetch, calls } = fakeFetch([new Response(restBody(), { status: 200 })]);
  assert.equal((await loadLiveRepos("luinbytes", { fetch, storage, now: () => 2 }))?.length, REPO_COUNT);
  assert.equal(calls.length, 1);
});
