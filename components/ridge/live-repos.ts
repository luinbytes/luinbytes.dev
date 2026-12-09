import { isValidRepo, reposFromRest, restReposUrl, type Repo } from "../../lib/github-repos.ts";

// Unauthenticated GitHub allows 60 requests an hour per IP: cache for 10 minutes and revalidate with the ETag.
export const CACHE_KEY = "luinbytes:live-repos:v1";
export const CACHE_MS = 10 * 60 * 1000;
export const TIMEOUT_MS = 5000;

type Cached = { savedAt: number; etag: string | null; repos: Repo[] };

type Options = {
  fetch?: typeof globalThis.fetch;
  storage?: () => Storage;
  now?: () => number;
};

function readCache(storage: () => Storage, login: string): Cached | null {
  try {
    const cached: unknown = JSON.parse(storage().getItem(CACHE_KEY) ?? "null");
    if (typeof cached !== "object" || cached === null) return null;
    const { savedAt, etag, repos } = cached as Record<string, unknown>;
    if (typeof savedAt !== "number" || !(etag === null || typeof etag === "string")) return null;
    if (!Array.isArray(repos) || repos.length === 0 || !repos.every((repo) => isValidRepo(repo, login))) return null;
    return { savedAt, etag, repos };
  } catch {
    return null; // Storage blocked or the entry is corrupt: fetch as if empty.
  }
}

function writeCache(storage: () => Storage, value: Cached) {
  try {
    storage().setItem(CACHE_KEY, JSON.stringify(value));
  } catch {
    // Storage blocked or full: the next visit fetches again.
  }
}

/**
 * The live repo list from GitHub's public REST API, or null to keep the snapshot. Never throws.
 * A cache entry younger than CACHE_MS answers without a request.
 */
export async function loadLiveRepos(login: string, options: Options = {}): Promise<Repo[] | null> {
  const { fetch = globalThis.fetch, storage = () => window.sessionStorage, now = Date.now } = options;
  const cached = readCache(storage, login);
  if (cached && now() - cached.savedAt >= 0 && now() - cached.savedAt < CACHE_MS) return cached.repos;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
    if (cached?.etag) headers["If-None-Match"] = cached.etag;
    const response = await fetch(restReposUrl(login), { headers, signal: controller.signal, credentials: "omit", redirect: "error" });
    if (response.status === 304 && cached) {
      writeCache(storage, { ...cached, savedAt: now() });
      return cached.repos;
    }
    if (response.status !== 200) return null;
    const repos = reposFromRest(await response.json(), login);
    if (repos) writeCache(storage, { savedAt: now(), etag: response.headers.get("ETag"), repos });
    return repos;
  } catch {
    return null; // Offline, timed out, blocked or malformed JSON.
  } finally {
    clearTimeout(timer);
  }
}

// One request per page load, shared by every caller (and React's dev double effects).
let pending: Promise<Repo[] | null> | null = null;

/**
 * Loads the live list once per page load, after the tab is first visible, unless the visitor asks
 * for reduced data. Calls onLive with a fresh list, or onFallback when the snapshot stays.
 */
export function startLiveRepos(login: string, onLive: (repos: Repo[]) => void, onFallback: () => void): () => void {
  let active = true;
  if (window.matchMedia?.("(prefers-reduced-data: reduce)").matches) {
    onFallback();
    return () => { active = false; };
  }
  const run = () => {
    if (document.hidden) return;
    document.removeEventListener("visibilitychange", run);
    pending ??= loadLiveRepos(login).then((repos) => {
      if (!repos) console.info("Showing the saved repo list: GitHub's live list is unavailable.");
      return repos;
    });
    pending.then((repos) => {
      if (!active) return;
      if (repos) onLive(repos);
      else onFallback();
    });
  };
  document.addEventListener("visibilitychange", run);
  run();
  return () => {
    active = false;
    document.removeEventListener("visibilitychange", run);
  };
}
