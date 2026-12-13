import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { REPO_COUNT, repoFromGraphql, selectRepos } from "../lib/github-repos.ts";
import { isValidGithubSnapshot } from "./validate-github-data.mts";

const login = "luinbytes";
const statsToken = process.env.GH_STATS_TOKEN;
// Only these messages reach the log: they are fixed text plus API enums, never a credential.
class RefreshError extends Error {}
const requestSignal = AbortSignal.timeout(30_000);
const query = `
  query RidgeSnapshot($login: String!, $endCursor: String) {
    viewer { login }
    user(login: $login) {
      login
      createdAt
      repositories(first: 50, after: $endCursor, ownerAffiliations: [OWNER],
        privacy: PUBLIC, orderBy: {field: PUSHED_AT, direction: DESC}) {
        totalCount
        pageInfo { endCursor hasNextPage }
        nodes { name description primaryLanguage { name } pushedAt url }
      }
      contributionsCollection {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        totalRepositoriesWithContributedCommits
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount } }
        }
      }
    }
  }
`;

async function request(variables) {
  const body = JSON.stringify({ query, variables });
  if (statsToken) return requestWithToken(body, statsToken);

  try {
    return JSON.parse(execFileSync("gh", ["api", "graphql", "--input", "-"], {
      input: body,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 30_000, // Same bound as the token path: a stalled gh must not hang the refresh.
    }));
  } catch (error) {
    if (error.code === "ETIMEDOUT") throw new RefreshError("GitHub GraphQL request via gh timed out.");
    if (error.code !== "ENOENT") {
      throw new RefreshError("GitHub GraphQL request via gh failed. Check gh auth status.");
    }
  }

  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new RefreshError("Install gh or set GITHUB_TOKEN to refresh the snapshot.");
  return requestWithToken(body, token);
}

async function requestWithToken(body, token) {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body,
    signal: requestSignal,
    redirect: "error",
  });
  if (!response.ok) throw new RefreshError(`GitHub GraphQL request failed (HTTP ${response.status}).`);
  return response.json();
}

async function loadUser(endCursor = null) {
  const { data, errors } = await request({ login, endCursor });
  if (errors?.length || data?.user?.login !== login) {
    const types = (errors ?? []).map((error) => error?.type).filter((type) => /^[A-Z_]+$/.test(type ?? ""));
    throw new RefreshError(`GitHub GraphQL did not return the requested data for ${login}.${types.length ? ` Errors: ${types.join(", ")}.` : ""}`);
  }
  if (statsToken && data.viewer?.login !== login) {
    throw new RefreshError(`GH_STATS_TOKEN must authenticate as ${login}, not ${/^[A-Za-z0-9-]{1,39}$/.test(data.viewer?.login ?? "") ? data.viewer.login : "another account"}.`);
  }
  return data.user;
}

async function generateSnapshot() {
  const user = await loadUser();
  const contributions = user.contributionsCollection;
  const calendar = contributions.contributionCalendar;
  const days = calendar.weeks.flatMap((week) => week.contributionDays);
  const start = days[0]?.date;
  const firstDay = Date.parse(start);
  if (!Number.isFinite(firstDay) || !days.every((day, index) =>
    day?.date === new Date(firstDay + index * 86_400_000).toISOString().slice(0, 10))) {
    throw new RefreshError("GitHub returned nonconsecutive contribution dates.");
  }

  // Pages arrive newest push first; stop once they hold enough pushed repos to select from.
  const candidates = [];
  let page = user.repositories;
  for (;;) {
    candidates.push(...page.nodes.filter(Boolean).map(repoFromGraphql));
    if (candidates.filter((repo) => repo.pushedAt !== null).length >= REPO_COUNT || !page.pageInfo.hasNextPage) break;
    page = (await loadUser(page.pageInfo.endCursor)).repositories;
  }
  const repos = selectRepos(candidates);
  return {
    generatedAt: new Date().toISOString(),
    login: user.login,
    since: Number(user.createdAt.slice(0, 4)),
    calendar: { start, days: days.map((day) => day.contributionCount) },
    totals: {
      contributions: calendar.totalContributions,
      commits: contributions.totalCommitContributions,
      pullRequests: contributions.totalPullRequestContributions,
      issues: contributions.totalIssueContributions,
      reposTouched: contributions.totalRepositoriesWithContributedCommits,
      publicRepos: user.repositories.totalCount,
    },
    repos,
  };
}

async function main() {
  const snapshot = await generateSnapshot();
  if (!isValidGithubSnapshot(snapshot)) throw new RefreshError("GitHub returned an invalid snapshot.");
  const directory = new URL("../data/", import.meta.url);
  const output = new URL("github.json", directory);
  const temporary = new URL(`.github-${randomUUID()}.tmp`, directory);
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`);
    await rename(temporary, output);
  } finally {
    await rm(temporary, { force: true });
  }
  process.stdout.write(`Wrote data/github.json (${snapshot.calendar.days.length} days, ${snapshot.repos.length} repos).\n`);
}

try {
  await main();
} catch (error) {
  // Any other error (e.g. undici rejecting a malformed credential) may quote the credential: print its name only.
  const reason = error instanceof RefreshError ? error.message : `unexpected ${error instanceof Error ? error.name : "error"}.`;
  process.stderr.write(`GitHub stats refresh failed: ${reason.replace(/\s+/g, " ")}\n`);
  process.exit(1);
}
