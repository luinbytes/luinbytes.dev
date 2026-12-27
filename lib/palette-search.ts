import type { GithubData, monthTotals } from "@/lib/github-data";
import type { Repo } from "@/lib/github-repos";
import { STOPS, plural, stopHash, type StopIndex } from "../components/ridge/ridge-copy.ts";

type Month = ReturnType<typeof monthTotals>[number];

type SearchText = { title: string; subtitle: string };
export type PaletteItem = SearchText & (
  | { kind: "stop"; index: StopIndex; hash: string }
  | { kind: "repo"; repo: Repo }
  | { kind: "month"; month: Month }
);

const stopDescriptions = [
  "About Lu and his work on GitHub",
  "GitHub contributions from the last 12 months",
  "Repos by most recent push",
  "Where to find Lu",
];
const stops = STOPS.map(({ index, title }): PaletteItem => ({
  kind: "stop", index, hash: stopHash(index), title, subtitle: stopDescriptions[index],
}));

export function buildPaletteItems(repos: GithubData["repos"], months: Month[]): PaletteItem[] {
  return [
    ...stops,
    ...repos.map((repo): PaletteItem => ({
      kind: "repo", title: repo.name, subtitle: repo.description ?? "", repo,
    })),
    // Newest first: the list cuts off its end.
    ...[...months].reverse().map((month): PaletteItem => ({
      kind: "month", title: month.label, subtitle: plural(month.total, "contribution"), month,
    })),
  ];
}

type ResultGroup = { kind: PaletteItem["kind"]; items: PaletteItem[]; count: number };

/** Matches `term` where it starts a word: the hit that ranks a subtitle. */
export const wordStart = (term: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");

export function searchPalette(items: PaletteItem[], query: string) {
  const term = query.trim().toLowerCase();
  const starts = wordStart(term);
  const limits = { stop: 4, repo: term ? 8 : 5, month: term ? 12 : 3 };
  const hits = items.map((item) => {
    const title = item.title.toLowerCase();
    let rank = 0;
    if (!term || title.startsWith(term)) rank = 3;
    else if (title.includes(term)) rank = 2;
    else if (starts.test(item.subtitle.toLowerCase())) rank = 1;
    return { item, rank };
  }).filter(({ rank }) => rank > 0).sort((a, b) => b.rank - a.rank);

  const groups = new Map<PaletteItem["kind"], ResultGroup>();
  for (const { item } of hits) {
    let group = groups.get(item.kind);
    if (!group) {
      group = { kind: item.kind, items: [], count: 0 };
      groups.set(item.kind, group);
    }
    group.count += 1;
    if (group.items.length < limits[item.kind]) group.items.push(item);
  }

  return { groups: [...groups.values()], count: hits.length, term };
}
