import { isUtcTimestamp, isValidRepoList } from "../lib/github-repos.ts";

const login = "luinbytes";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function isValidGithubSnapshot(snapshot: unknown): boolean {
  if (!isRecord(snapshot)) return false;
  const { calendar, generatedAt, repos, since, totals } = snapshot;
  if (!isUtcTimestamp(generatedAt) || Date.parse(generatedAt) > Date.now()
    || snapshot.login !== login || !isCount(since)
    || !isRecord(calendar) || !isCalendarDate(calendar.start)
    || !Array.isArray(calendar.days) || calendar.days.length < 360 || calendar.days.length > 372
    || !isRecord(totals) || !isValidRepoList(repos, login)) return false;

  const { contributions, commits, pullRequests, issues, reposTouched, publicRepos } = totals;
  if (!isCount(contributions) || !isCount(commits) || !isCount(pullRequests) || !isCount(issues)
    || !isCount(reposTouched) || !isCount(publicRepos)) return false;

  let calendarTotal = 0;
  for (const count of calendar.days) {
    if (!isCount(count)) return false;
    calendarTotal += count;
  }

  // GitHub's calendar total counts exactly the same contributions as its days.
  return contributions === calendarTotal
    && commits + pullRequests + issues <= contributions
    && reposTouched <= commits
    && publicRepos >= repos.length;
}
