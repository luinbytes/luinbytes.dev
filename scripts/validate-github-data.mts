const totalFields = ["contributions", "commits", "pullRequests", "issues", "reposTouched", "publicRepos"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function isValidGithubSnapshot(snapshot: unknown): boolean {
  if (!isRecord(snapshot)) return false;
  const { calendar, generatedAt, login, repos, since, totals } = snapshot;

  return isDate(generatedAt)
    && typeof login === "string" && /^[\w-]+$/.test(login)
    && isCount(since)
    && isRecord(calendar) && isDate(calendar.start) && /^\d{4}-\d{2}-\d{2}$/.test(calendar.start)
    && Array.isArray(calendar.days) && calendar.days.length >= 360 && calendar.days.every(isCount)
    && isRecord(totals) && totalFields.every((field) => isCount(totals[field]))
    && Array.isArray(repos) && repos.length >= 1 && repos.length <= 14
    && repos.every((repo: unknown) => isRecord(repo)
      && typeof repo.name === "string" && repo.name.trim().length > 0
      && repo.url === `https://github.com/${login}/${repo.name}`
      && isDate(repo.pushedAt)
      && (repo.description === null || typeof repo.description === "string")
      && (repo.language === null || typeof repo.language === "string"));
}
