import { monthTotals, type GithubData } from "../../lib/github-data.ts";

export const STOPS = [
  { index: 0, id: "home", title: "Home" },
  { index: 1, id: "activity", title: "Activity" },
  { index: 2, id: "projects", title: "Projects" },
  { index: 3, id: "contact", title: "Contact" },
] as const;
export type StopIndex = (typeof STOPS)[number]["index"];

const legacyHashes = new Map<string, StopIndex>([
  ["#arrival", 0],
  ["#ridge", 1],
  ["#camp", 2],
  ["#signal", 3],
]);

export const number = new Intl.NumberFormat("en-GB");

export const stopHash = (index: StopIndex) => `#${STOPS[index].id}`;

/** An empty hash opens Home. Unknown anchors are left alone. */
export function stopFromHash(hash: string): StopIndex | null {
  if (hash === "" || hash === "#") return 0;
  const key = hash.toLowerCase();
  return STOPS.find(({ index }) => stopHash(index) === key)?.index ?? legacyHashes.get(key) ?? null;
}

const plural = (n: number, word: string) => `${number.format(n)} ${word}${n === 1 ? "" : "s"}`;

/** The Ridge headline: a finding about the current month, claimed as the steepest only when its daily rate beats every other month. */
export function ridgeHeadline(data: GithubData): { lead: string; total: string; rest: string } {
  const months = monthTotals(data);
  const current = months.at(-1);
  if (!current) return { lead: "No contributions yet", total: "", rest: "." };
  const rate = (m: { total: number; days: number[] }) => m.total / Math.max(1, m.days.length);
  const steepest = months.slice(0, -1).every((m) => rate(m) < rate(current));
  const [year, month] = current.key.split("-").map(Number);
  const label = new Date(year, month - 1, 1).toLocaleDateString("en-GB", { month: "long" });
  return {
    lead: steepest ? `${label} is the steepest climb yet: ` : `${label} so far: `,
    total: number.format(current.total),
    rest: ` contribution${current.total === 1 ? "" : "s"} in ${plural(current.days.length, "day")}.`,
  };
}

/** "8 Dec" for the week that starts `week` weeks after the calendar start. */
export function weekLabel(start: string, week: number): string {
  const [year, month, day] = start.split("-").map(Number);
  return new Date(year, month - 1, day + week * 7).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "8 Dec 2026" for an ISO calendar date, with no time zone maths. */
export function shortDate(isoDate: string, withYear = false): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(withYear && { year: "numeric" }) });
}

/**
 * One stop per wheel gesture. A gesture ends after `gap` ms without wheel events,
 * so trackpad momentum after the step never adds a second one.
 */
export function createWheelGesture({ threshold = 60, gap = 220 } = {}) {
  let sum = 0;
  let last = -Infinity;
  let armed = true;
  return (delta: number, now: number): -1 | 0 | 1 => {
    if (now - last > gap) {
      sum = 0;
      armed = true;
    }
    last = now;
    if (!armed) return 0;
    sum += delta;
    if (Math.abs(sum) < threshold) return 0;
    armed = false;
    return sum > 0 ? 1 : -1;
  };
}

/**
 * A wheel delta in pixels: `deltaMode` 1 counts lines, 2 counts pages (one viewport height).
 * A line is the body's 24px (16px type at 1.5), so one 3-line wheel notch (72px) clears the 60px step threshold.
 */
export const wheelPixels = (delta: number, deltaMode: number, pageHeight: number) =>
  deltaMode === 1 ? delta * 24 : deltaMode === 2 ? delta * pageHeight : delta;
