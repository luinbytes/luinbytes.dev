import snapshot from "../data/github.json" with { type: "json" };

import type { Repo } from "./github-repos.ts";

export type { Repo };

export type GithubData = {
  generatedAt: string;
  login: string;
  since: number;
  calendar: { start: string; days: number[] };
  totals: {
    contributions: number;
    commits: number;
    pullRequests: number;
    issues: number;
    reposTouched: number;
    publicRepos: number;
  };
  repos: Repo[];
};

type MonthTotal = { key: string; label: string; total: number; days: number[] };

export const githubData: GithubData = snapshot;

function calendarDate(isoDate: string): Date {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function monthKey(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function weeklyTotals(days: readonly number[]): number[] {
  const totals: number[] = [];
  for (let i = 0; i < days.length; i += 7) {
    totals.push(days.slice(i, i + 7).reduce((sum, count) => sum + count, 0));
  }
  return totals;
}

export function longestStreak(days: readonly number[]): number {
  let streak = 0;
  let longest = 0;
  for (const count of days) {
    streak = count > 0 ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }
  return longest;
}

export function busiestDay(data: GithubData): { date: string; count: number } {
  const { start, days } = data.calendar;
  let dayIndex = 0;
  let count = 0;
  for (const [index, contributions] of days.entries()) {
    if (contributions > count) {
      count = contributions;
      dayIndex = index;
    }
  }
  const date = calendarDate(start);
  date.setDate(date.getDate() + dayIndex);
  const day = String(date.getDate()).padStart(2, "0");
  return { date: `${monthKey(date)}-${day}`, count };
}

export function monthTotals(data: GithubData): MonthTotal[] {
  const { start, days } = data.calendar;
  const date = calendarDate(start);
  const months: MonthTotal[] = [];
  let month: MonthTotal | undefined;
  for (const count of days) {
    const key = monthKey(date);
    if (month?.key !== key) {
      month = {
        key,
        label: date.toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
        total: 0,
        days: [],
      };
      months.push(month);
    }
    month.total += count;
    month.days.push(count);
    date.setDate(date.getDate() + 1);
  }
  return months;
}

/** Where `month` sits in the calendar: its first and last day, and its busiest, as indexes into `calendar.days`. */
export function monthDays(months: readonly MonthTotal[], key: string): { first: number; last: number; busiest: number } | null {
  let first = 0;
  for (const month of months) {
    const { days } = month;
    if (month.key === key) return { first, last: first + days.length - 1, busiest: first + days.indexOf(Math.max(...days)) };
    first += days.length;
  }
  return null;
}

export function currentMonth(data: GithubData): { label: string; total: number; dayCount: number } {
  const month = monthTotals(data).at(-1);
  if (!month) return { label: "", total: 0, dayCount: 0 };
  const label = calendarDate(`${month.key}-01`).toLocaleDateString("en-GB", { month: "long" });
  return { label, total: month.total, dayCount: month.days.length };
}

function localDayAsUtc(date: Date): number {
  // Compare local calendar dates in UTC so each day is exactly 24 hours apart.
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

export function relativeDay(iso: string, now: Date): string {
  const date = iso.length === 10 ? calendarDate(iso) : new Date(iso);
  const daysAgo = (localDayAsUtc(now) - localDayAsUtc(date)) / 86_400_000;
  if (daysAgo === 0) return "today";
  if (daysAgo === 1) return "yesterday";
  if (daysAgo > 1 && daysAgo < 30) return `${daysAgo} days ago`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
