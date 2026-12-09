import type { GithubData, monthTotals, Repo } from "@/lib/github-data";

type Month = ReturnType<typeof monthTotals>[number];
export type StopIndex = 0 | 1 | 2 | 3;

type SearchText = { title: string; subtitle: string };
export type PaletteItem = SearchText & (
  | { kind: "stop"; index: StopIndex; hash: string }
  | { kind: "repo"; repo: Repo }
  | { kind: "month"; month: Month }
);

const stops: PaletteItem[] = [
  { kind: "stop", index: 0, hash: "#arrival", title: "Arrival", subtitle: "Where the walk starts" },
  { kind: "stop", index: 1, hash: "#ridge", title: "Ridge", subtitle: "Last 12 months of contributions, drawn as mountains" },
  { kind: "stop", index: 2, hash: "#camp", title: "Camp", subtitle: "What I pushed to most recently" },
  { kind: "stop", index: 3, hash: "#signal", title: "Signal", subtitle: "Where to find me" },
];

const contributionCount = new Intl.NumberFormat("en-GB");

export function buildPaletteItems(repos: GithubData["repos"], months: Month[]): PaletteItem[] {
  return [
    ...stops,
    ...repos.map((repo: Repo): PaletteItem => ({
      kind: "repo", title: repo.name, subtitle: repo.description ?? "", repo,
    })),
    ...months.map((month): PaletteItem => ({
      kind: "month", title: month.label, subtitle: `${contributionCount.format(month.total)} contributions`, month,
    })),
  ];
}

type ResultGroup = { kind: PaletteItem["kind"]; items: PaletteItem[]; count: number };

export function searchPalette(items: PaletteItem[], query: string) {
  const term = query.trim().toLowerCase();
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wordStart = new RegExp(`(?:^|[^\\p{L}\\p{N}_])${literal}`, "u");
  const limits = { stop: 4, repo: term ? 8 : 5, month: term ? 12 : 3 };
  const hits = items.map((item) => {
    const title = item.title.toLowerCase();
    let rank = 0;
    if (!term || title.startsWith(term)) rank = 3;
    else if (title.includes(term)) rank = 2;
    else if (wordStart.test(item.subtitle.toLowerCase())) rank = 1;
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
