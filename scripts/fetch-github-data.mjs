import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { REPO_COUNT, repoFromGraphql, selectRepos } from "../lib/github-repos.ts";
import { isValidGithubSnapshot } from "./validate-github-data.mts";

const login = "luinbytes";
const statsToken = process.env.GH_STATS_TOKEN;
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
    }));
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw new Error("GitHub GraphQL request via gh failed. Check gh auth status.");
    }
  }

  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("Install gh or set GITHUB_TOKEN to refresh the snapshot.");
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
  if (!response.ok) throw new Error(`GitHub GraphQL request failed (HTTP ${response.status}).`);
  return response.json();
}

async function loadUser(endCursor = null) {
  const { data, errors } = await request({ login, endCursor });
  if (errors?.length || data?.user?.login !== login) {
    const reasons = (errors ?? []).map((error) => [error.type, error.message].filter(Boolean).join(": "));
    throw new Error(`GitHub GraphQL did not return the requested data for ${login}.${reasons.length ? ` ${reasons.join("; ")}` : ""}`);
  }
  if (statsToken && data.viewer?.login !== login) {
    throw new Error(`GH_STATS_TOKEN must authenticate as ${login}, not ${data.viewer?.login ?? "an unknown account"}.`);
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
    throw new Error("GitHub returned nonconsecutive contribution dates.");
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
  if (!isValidGithubSnapshot(snapshot)) throw new Error("GitHub returned an invalid snapshot.");
  return snapshot;
}

let snapshot;
try {
  snapshot = await main();
} catch (error) {
  // Print only the message, with the token masked, so CI logs show why a refresh fell back.
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`GitHub stats refresh failed: ${statsToken ? message.replaceAll(statsToken, "***") : message}\n`);
  process.exit(1);
}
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
