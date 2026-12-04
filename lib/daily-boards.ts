import type { DailyMetricRow, User } from "@/db/schema";
import { baselineOf } from "./baselines";
import { boardMeta, ringPctOf, type Board, type BoardEntry } from "./boards";
import { shiftIso } from "./clock";
import { dailyRecovery, dayStrainOf, nightlyNeeds, sleepScore } from "./scores";

export const DAILY_KEYS = ["sleep", "recovery", "strain"] as const;
export type DailyKey = (typeof DAILY_KEYS)[number];

export interface DailyEdition {
  date: string;
  dateLabel: string;
  memberCount: number;
  reportedCount: number;
  boards: Board[];
}

/** Format a civil date without changing it with the viewer's time zone. */
export function boardDateLabel(date: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

/** "14–20 September", or "28 September – 4 October" when a week straddles two. */
export function dateRangeLabel(start: string, end: string): string {
  const fmt = (iso: string, month: boolean) =>
    new Intl.DateTimeFormat("en-GB", { day: "numeric", ...(month ? { month: "long" as const } : {}), timeZone: "UTC" })
      .format(new Date(`${iso}T12:00:00Z`));
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  return sameMonth ? `${fmt(start, false)}–${fmt(end, true)}` : `${fmt(start, true)} – ${fmt(end, true)}`;
}

/** An inclusive window of exactly `days` dates; never admits tomorrow's rows. */
export function rowsInWindow<T extends { date: string }>(rows: T[], end: string, days = 7): T[] {
  const start = shiftIso(end, 1 - days);
  return rows.filter((row) => row.date >= start && row.date <= end);
}

/** Shared by the public day board and the member's own daily cards. */
export function dailyScoresFor(rows: DailyMetricRow[], date: string): Record<DailyKey, number | null> {
  const history = rowsInWindow(rows, date, 30);
  const row = history.find((candidate) => candidate.date === date);
  if (!row) return { sleep: null, recovery: null, strain: null };
  const baseline = baselineOf(history);
  const needs = nightlyNeeds(history, baseline.sleepNeed);
  return {
    sleep: sleepScore(row, needs.get(date) ?? baseline.sleepNeed, baseline.efficiency),
    recovery: dailyRecovery(row, baseline, needs),
    strain: dayStrainOf(row),
  };
}

/**
 * Each member's daily scores across `dates`, oldest first, keyed by user id.
 * The TV's week slide draws the leader's seven days from this; it is the same
 * per-day score the daily boards and /me show.
 */
export function dailySeries(
  resolved: Map<string, DailyMetricRow[]>,
  dates: string[],
): Record<string, Record<DailyKey, (number | null)[]>> {
  const out: Record<string, Record<DailyKey, (number | null)[]>> = {};
  for (const [userId, rows] of resolved) {
    const days = dates.map((date) => dailyScoresFor(rows, date));
    out[userId] = {
      sleep: days.map((d) => d.sleep),
      recovery: days.map((d) => d.recovery),
      strain: days.map((d) => d.strain),
    };
  }
  return out;
}

/**
 * A dated edition, using only that date's resolved row for each member.
 * History calibrates the score; it never substitutes for a missing day.
 * Callers pass members through the same visibility filter as the weekly wall.
 */
export function buildDailyEdition(users: User[], resolved: Map<string, DailyMetricRow[]>, date: string): DailyEdition {
  const scores = new Map<string, Record<DailyKey, number | null>>();
  for (const user of users) {
    scores.set(user.id, dailyScoresFor(resolved.get(user.id) ?? [], date));
  }

  const boards: Board[] = DAILY_KEYS.map((key) => {
    const meta = boardMeta(key);
    const entries: BoardEntry[] = [];
    for (const user of users) {
      const score = scores.get(user.id)?.[key];
      if (score == null) continue;
      entries.push({
        userId: user.id, displayName: user.displayName, avatarEmoji: user.avatarEmoji,
        avatarOptions: user.avatarOptions ?? null, rank: 0, score,
        value: meta.format(score), unit: meta.unit, ringPct: ringPctOf(meta.scale, score),
        selfDetail: null, delta: null, prevRank: null, staleDays: null,
      });
    }
    // Public names can repeat ("Max" twice), so the id settles what they leave tied.
    entries.sort((a, b) => b.score - a.score || a.displayName.localeCompare(b.displayName) || a.userId.localeCompare(b.userId));
    entries.forEach((entry, i) => {
      entry.rank = i > 0 && entry.score === entries[i - 1].score ? entries[i - 1].rank : i + 1;
    });
    return { key, title: meta.title, emoji: meta.emoji, subtitle: meta.subtitle, range: meta.range, unit: meta.unit, entries };
  });
  return {
    date, dateLabel: boardDateLabel(date), memberCount: users.length,
    reportedCount: new Set(boards.flatMap((board) => board.entries.map((entry) => entry.userId))).size,
    boards,
  };
}
