import { isValidRepoList, reposFromRest, restReposUrl, type Repo } from "../../lib/github-repos.ts";

// Unauthenticated GitHub allows 60 requests an hour per IP: cache for 10 minutes and revalidate with the ETag.
export const CACHE_KEY = "luinbytes:live-repos:v1";
export const CACHE_MS = 10 * 60 * 1000;
export const TIMEOUT_MS = 5000;
// After a 403 or 429 the page asks GitHub again only once GitHub says it may, within these bounds.
export const COOLDOWN_KEY = "luinbytes:live-repos:cooldown:v1";
export const MIN_COOLDOWN_MS = 60 * 1000;
export const MAX_COOLDOWN_MS = 60 * 60 * 1000;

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
    if (!isValidRepoList(repos, login)) return null;
    return { savedAt, etag, repos };
  } catch {
    return null; // Storage blocked or the entry is corrupt: fetch as if empty.
  }
}

function write(storage: () => Storage, key: string, value: unknown) {
  try {
    storage().setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked or full: the next visit fetches again.
  }
}

function coolingDown(storage: () => Storage, now: number): boolean {
  try {
    const until: unknown = JSON.parse(storage().getItem(COOLDOWN_KEY) ?? "null");
    // A cooldown further out than the cap was not written by this code: ignore it.
    return typeof until === "number" && until > now && until - now <= MAX_COOLDOWN_MS;
  } catch {
    return false;
  }
}

/** How long to wait after a rate limit: Retry-After (seconds or a date), else X-RateLimit-Reset (epoch seconds). */
export function cooldownMs(headers: Headers, now: number): number {
  const retryAfter = headers.get("Retry-After");
  const reset = headers.get("X-RateLimit-Reset");
  let wait = NaN;
  if (retryAfter !== null) wait = /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now;
  if (!Number.isFinite(wait) && reset !== null && /^\d+$/.test(reset.trim())) wait = Number(reset) * 1000 - now;
  return Number.isFinite(wait) ? Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, wait)) : MIN_COOLDOWN_MS;
}

/**
 * The live repo list from GitHub's public REST API, or null to keep the snapshot. Never throws.
 * A cache entry younger than CACHE_MS answers without a request, and a rate-limit cooldown skips it.
 */
export async function loadLiveRepos(login: string, options: Options = {}): Promise<Repo[] | null> {
  const { fetch = globalThis.fetch, storage = () => window.sessionStorage, now = Date.now } = options;
  const cached = readCache(storage, login);
  if (cached && now() - cached.savedAt >= 0 && now() - cached.savedAt < CACHE_MS) return cached.repos;
  if (coolingDown(storage, now())) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
    if (cached?.etag) headers["If-None-Match"] = cached.etag;
    const response = await fetch(restReposUrl(login), { headers, signal: controller.signal, credentials: "omit", redirect: "error" });
    if (response.status === 304 && cached) {
      write(storage, CACHE_KEY, { ...cached, savedAt: now() });
      return cached.repos;
    }
    if (response.status === 403 || response.status === 429) {
      write(storage, COOLDOWN_KEY, now() + cooldownMs(response.headers, now()));
      return null;
    }
    if (response.status !== 200) return null;
    const repos = reposFromRest(await response.json(), login);
    if (repos) write(storage, CACHE_KEY, { savedAt: now(), etag: response.headers.get("ETag"), repos } satisfies Cached);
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
