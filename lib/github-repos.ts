// Repo selection shared by the snapshot script (GraphQL) and the live client refresh (REST),
// so both pick and shape the Projects list the same way. Pure: no imports, no I/O.

export type Repo = {
  name: string;
  description: string | null;
  language: string | null;
  pushedAt: string;
  url: string;
};

/** A repo before selection; never-pushed (empty) repos have no push date. */
type RepoCandidate = Omit<Repo, "pushedAt"> & { pushedAt: string | null };

export const REPO_COUNT = 14;

/** Repos with a page on this site. The Projects list links to it, and keeps them however old their last push is. */
export const REPO_PAGES: ReadonlyMap<string, string> = new Map([["moonjump", "/moonjump"]]);

export const restReposUrl = (login: string) =>
  `https://api.github.com/users/${encodeURIComponent(login)}/repos?type=owner&sort=pushed&direction=desc&per_page=100`;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === "string";
const isOptionalText = (value: unknown): value is string | null => value === null || isText(value);

/** A GitHub repo slug: letters, digits, `.`, `_` and `-`, never a path segment like `..`. */
const isRepoName = (value: unknown): value is string =>
  isText(value) && /^[A-Za-z0-9._-]+$/.test(value) && value !== "." && value !== "..";

/** A strict ISO 8601 UTC timestamp for a real instant: 2025-02-29T00:00:00Z fails, as Date.parse would roll it over. */
export function isUtcTimestamp(value: unknown): value is string {
  if (!isText(value) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
}

/** The 14 most recently pushed repos, newest first, with room kept for REPO_PAGES; repos without a push are skipped. */
export function selectRepos(candidates: Iterable<RepoCandidate>): Repo[] {
  const pushed: Repo[] = [];
  for (const { name, description, language, pushedAt, url } of candidates) {
    if (pushedAt !== null) pushed.push({ name, description, language, pushedAt, url });
  }
  pushed.sort((a, b) => Date.parse(b.pushedAt) - Date.parse(a.pushedAt));
  let room = REPO_COUNT - pushed.filter(({ name }) => REPO_PAGES.has(name)).length;
  return pushed.filter(({ name }) => REPO_PAGES.has(name) || room-- > 0);
}

/** Maps a GraphQL `Repository` node ({ name description primaryLanguage { name } pushedAt url }). */
export function repoFromGraphql(node: {
  name: string;
  description?: string | null;
  primaryLanguage?: { name: string } | null;
  pushedAt?: string | null;
  url: string;
}): RepoCandidate {
  return {
    name: node.name,
    description: node.description ?? null,
    language: node.primaryLanguage?.name ?? null,
    pushedAt: node.pushedAt ?? null,
    url: node.url,
  };
}

function isValidRepo(repo: unknown, login: string): repo is Repo {
  return isRecord(repo)
    && isRepoName(repo.name)
    && repo.url === `https://github.com/${login}/${repo.name}`
    && isUtcTimestamp(repo.pushedAt)
    && isOptionalText(repo.description)
    && isOptionalText(repo.language);
}

/**
 * A selected list as the page shows it: 1 to 14 valid repos, names unique (GitHub ignores case),
 * newest push first. Shared by the snapshot validator, the REST client and its cache.
 */
export function isValidRepoList(repos: unknown, login: string): repos is Repo[] {
  if (!Array.isArray(repos) || repos.length < 1 || repos.length > REPO_COUNT) return false;
  const names = new Set<string>();
  let previousPush = Infinity;
  for (const repo of repos) {
    if (!isValidRepo(repo, login)) return false;
    const name = repo.name.toLowerCase();
    const pushedAt = Date.parse(repo.pushedAt);
    if (names.has(name) || pushedAt > previousPush) return false;
    names.add(name);
    previousPush = pushedAt;
  }
  return true;
}

/**
 * Validates a REST `GET /users/{login}/repos` body and selects from it. Returns null when the
 * body is not the expected shape or yields no repos, so callers keep their snapshot.
 */
export function reposFromRest(body: unknown, login: string): Repo[] | null {
  if (!Array.isArray(body)) return null;
  const candidates: RepoCandidate[] = [];
  for (const item of body) {
    if (!isRecord(item) || item.private === true) continue;
    const pushedAt = item.pushed_at ?? null;
    if (!isText(item.name) || !isText(item.html_url) || !isOptionalText(item.description)
      || !isOptionalText(item.language) || !(pushedAt === null || isUtcTimestamp(pushedAt))) return null;
    candidates.push({ name: item.name, description: item.description, language: item.language, pushedAt, url: item.html_url });
  }
  const repos = selectRepos(candidates);
  return isValidRepoList(repos, login) ? repos : null;
}
