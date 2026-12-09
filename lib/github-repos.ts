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
export type RepoCandidate = Omit<Repo, "pushedAt"> & { pushedAt: string | null };

export const REPO_COUNT = 14;

export const restReposUrl = (login: string) =>
  `https://api.github.com/users/${encodeURIComponent(login)}/repos?type=owner&sort=pushed&direction=desc&per_page=100`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === "string";
const isOptionalText = (value: unknown): value is string | null => value === null || isText(value);
const isDate = (value: unknown): value is string => isText(value) && Number.isFinite(Date.parse(value));

/** The 14 most recently pushed repos, newest first; repos without a push are skipped. */
export function selectRepos(candidates: Iterable<RepoCandidate>): Repo[] {
  const pushed: Repo[] = [];
  for (const { name, description, language, pushedAt, url } of candidates) {
    if (pushedAt !== null) pushed.push({ name, description, language, pushedAt, url });
  }
  return pushed.sort((a, b) => Date.parse(b.pushedAt) - Date.parse(a.pushedAt)).slice(0, REPO_COUNT);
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

export function isValidRepo(repo: unknown, login: string): repo is Repo {
  return isRecord(repo)
    && isText(repo.name) && repo.name.trim().length > 0
    && repo.url === `https://github.com/${login}/${repo.name}`
    && isDate(repo.pushedAt)
    && isOptionalText(repo.description)
    && isOptionalText(repo.language);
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
      || !isOptionalText(item.language) || !(pushedAt === null || isDate(pushedAt))) return null;
    candidates.push({ name: item.name, description: item.description, language: item.language, pushedAt, url: item.html_url });
  }
  const repos = selectRepos(candidates);
  return repos.length > 0 && repos.every((repo) => isValidRepo(repo, login)) ? repos : null;
}
