import assert from "node:assert/strict";
import test from "node:test";

import type { GithubData } from "@/lib/github-data";
import { buildPaletteItems, searchPalette, wordStart } from "../lib/palette-search.ts";

const months = Array.from({ length: 13 }, (_, index) => {
  const month = new Date(Date.UTC(2025, 11 + index, 1));
  const key = month.toISOString().slice(0, 7);
  const label = month.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return { key, label, total: 1, days: [] };
});

const repos = [
  { name: "probe", description: "A Spectra adapter in C++ [draft]" },
  { name: "inspectra", description: "A visualizer" },
  { name: "spectra", description: "A Rust tool" },
  { name: "spectral-lab", description: "Another Rust tool" },
  ...Array.from({ length: 9 }, (_, index) => ({ name: `repo-${index}`, description: "Contributions to inspectra" })),
].map((repo) => ({
  ...repo, language: "Rust", pushedAt: "2026-12-08", url: `https://github.com/luinbytes/${repo.name}`,
})) satisfies GithubData["repos"];

const items = buildPaletteItems(repos, months);

test("ranks title prefixes, title substrings, then subtitle word prefixes", () => {
  const { groups, count } = searchPalette(items, "  SpEcTrA  ");
  assert.equal(count, 4);
  assert.deepEqual(groups.flatMap((group) => group.items.map((item) => item.title)), [
    "spectra", "spectral-lab", "inspectra", "probe",
  ]);
});

test("caps displayed groups while keeping counts of all hits", () => {
  const empty = searchPalette(items, "  ");
  assert.equal(empty.count, 30);
  assert.deepEqual(empty.groups.map(({ kind, items, count }) => [kind, items.length, count]), [
    ["stop", 4, 4], ["repo", 5, 13], ["month", 3, 13],
  ]);
  assert.deepEqual(empty.groups[0].items.map((item) => item.kind === "stop" && [item.title, item.hash]), [
    ["Home", "#home"], ["Activity", "#activity"], ["Projects", "#projects"], ["Contact", "#contact"],
  ]);

  const narrowed = searchPalette(items, "contrib");
  assert.equal(narrowed.count, 23);
  assert.deepEqual(narrowed.groups.map(({ kind, items, count }) => [kind, items.length, count]), [
    ["stop", 1, 1], ["repo", 8, 9], ["month", 12, 13],
  ]);
});

test("lists months newest first, so the oldest are the ones cut", () => {
  const monthsFor = (query: string) => searchPalette(items, query).groups.find(({ kind }) => kind === "month")!.items.map(({ title }) => title);
  assert.deepEqual(monthsFor(""), ["December 2026", "November 2026", "October 2026"]);
  assert.deepEqual([monthsFor("contrib")[0], monthsFor("contrib").at(-1)], ["December 2026", "January 2026"]);
});

test("treats regex metacharacters as literal query text", () => {
  for (const term of ["C++", "[draft]"]) {
    const { groups, count } = searchPalette(items, term);
    assert.equal(count, 1);
    assert.equal(groups[0].items[0].title, "probe");
  }
  assert.equal(searchPalette(items, ".*").count, 0);
});

test("returns no groups for a query with no matches", () => {
  assert.deepEqual(searchPalette(items, "zzz"), { groups: [], count: 0, term: "zzz" });
});

test("a month with one contribution is singular", () => {
  const [one, many] = [1, 1204].map((total) => buildPaletteItems([], [{ ...months[0], total }]).at(-1)!.subtitle);
  assert.equal(one, "1 contribution");
  assert.equal(many, "1,204 contributions");
});

test("the highlight lands on the word that ranked the subtitle", () => {
  assert.equal("PipeWire + WirePlumber".toLowerCase().search(wordStart("wire")), 11);
  assert.equal("a [draft] in c++".search(wordStart("[draft]")), 2);
  assert.equal("contributions to inspectra".search(wordStart("spectra")), -1);
});
