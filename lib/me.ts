import type { DailyMetricRow, OauthTokenRow, User } from "@/db/schema";
import { baselineOf, type MemberBaseline } from "./baselines";
import { isoDaysAgo, todayIso } from "./clock";
import { dailyScoresFor, rowsInWindow } from "./daily-boards";
import type { BoardKey } from "./boards";
import { formatHours, type LeaderboardData, stalenessByUser } from "./leaderboards";
import { PROVIDER_LABELS } from "./providers/types";
import { dayStrainOf, nightNeed, windowStats, type UserWindowStats } from "./scores";

/**
 * Everything the member's own page shows, derived once from their resolved
 * rows. Pure, so the page is fetch → view model → components, and the
 * derivations can be tested on synthetic rows. Every relative number is
 * judged against the member's own 30-day normal, the same baseline the
 * boards use, so this page and the board can never disagree.
 */

export interface DayCard {
  sleepScore: number | null;
  sleepMinutes: number | null;
  sleepNeedTonight: number;
  recoveryPct: number | null;
  hrvNow: number | null;
  rhrNow: number | null;
  strain: number | null;
  strainDate: string | null;
  strainMinutes: number;
  /** Change against the 30-day averages, percent, null when unknowable. */
  sleepDelta: number | null;
  strainDelta: number | null;
}

export type NumberCard = { label: string; value: string; delta: number | null; note: string | null };

export interface TrendSeries {
  label: string;
  color: string;
  values: (number | null)[];
  format?: (v: number) => string;
}

export interface MemberView {
  baseline: MemberBaseline;
  week: UserWindowStats;
  day: DayCard | null;
  numbers: NumberCard[];
  trends: TrendSeries[];
  standings: { key: BoardKey; board: string; rank: number; total: number; delta: number | null }[];
  /** The newest day with data, and how many days stale that is (null when current). */
  newestDay: string | null;
  staleDays: number | null;
}

/** Percent change of `curr` against `avg`, null when either side is missing. */
export function pctDelta(curr: number | null | undefined, avg: number | null): number | null {
  if (curr == null || avg == null || avg === 0) return null;
  return Math.round(((curr - avg) / avg) * 100);
}

/** Aligns rows into a dense day-by-day series (nulls for missing days). */
export function series(rows: DailyMetricRow[], days: number, pick: (r: DailyMetricRow) => number | null): (number | null)[] {
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const out: (number | null)[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const row = byDate.get(isoDaysAgo(i));
    out.push(row ? pick(row) : null);
  }
  return out;
}

// Apple reports SDNN where the others report RMSSD. Safe to fall through here
// because this is all one person measured one way, and recovery only ever
// uses the ratio to their own baseline.
const hrvOf = (r: Pick<DailyMetricRow, "hrvDailyRmssd" | "hrvSdnn">) => r.hrvDailyRmssd ?? r.hrvSdnn;

const thousands = new Intl.NumberFormat("en-US");

/** `rows` newest first, resolved to one row per day, at most ~35 days. */
export function memberView(user: User, rows: DailyMetricRow[], boards: LeaderboardData | null): MemberView {
  const baseline = baselineOf(rowsInWindow(rows, todayIso(), 30));
  const week = windowStats(rowsInWindow(rows, todayIso()), baseline);
  const month = windowStats(rows, baseline);
  const scoreNight = (r: DailyMetricRow) => dailyScoresFor(rows, r.date).sleep;

  const newestDay = rows[0]?.date ?? null;
  const staleDays = newestDay ? stalenessByUser(rows).get(user.id) ?? null : null;

  // "Your day": latest night, latest strain day, recovery on the newest day
  // that carries any recovery input — the same daily number the Recovery
  // board averages.
  const sleepRow = rows.find((r) => r.sleepMinutes != null) ?? null;
  const strainRow = rows.find((r) => dayStrainOf(r) != null) ?? null;
  const recoveryRow = rows.find((r) => hrvOf(r) != null || r.restingHeartRate != null || r.sleepMinutes != null) ?? null;
  const azmVals = rows.map((r) => r.activeZoneMinutes).filter((v): v is number => v != null);
  const azmDailyAvg = azmVals.length ? azmVals.reduce((a, b) => a + b, 0) / azmVals.length : null;
  const lastSleepScore = sleepRow ? scoreNight(sleepRow) : null;
  const recoveryPct = recoveryRow ? dailyScoresFor(rows, recoveryRow.date).recovery : null;
  const day: DayCard | null =
    sleepRow || strainRow || recoveryPct != null
      ? {
          sleepScore: lastSleepScore,
          sleepMinutes: sleepRow?.sleepMinutes ?? null,
          // Tonight's need comes from the function that grades the nights
          // already slept, so the target shown and the target scored cannot drift.
          sleepNeedTonight: Math.round(
            nightNeed(
              baseline.sleepNeed,
              rows.map((r) => r.sleepMinutes).filter((v): v is number => v != null),
              strainRow?.activeZoneMinutes ?? null,
              azmDailyAvg,
            ),
          ),
          recoveryPct,
          hrvNow: rows.find((r) => r.hrvDailyRmssd != null)?.hrvDailyRmssd ?? null,
          rhrNow: rows.find((r) => r.restingHeartRate != null)?.restingHeartRate ?? null,
          strain: strainRow ? dayStrainOf(strainRow) : null,
          strainDate: strainRow?.date ?? null,
          strainMinutes: strainRow?.activeZoneMinutes ?? 0,
          sleepDelta: pctDelta(lastSleepScore, month.avgSleepScore),
          strainDelta: pctDelta(strainRow?.activeZoneMinutes, azmDailyAvg),
        }
      : null;

  const numbers: NumberCard[] = (
    [
      ["Steps a day", week.avgSteps != null ? thousands.format(Math.round(week.avgSteps)) : null, pctDelta(week.avgSteps, month.avgSteps), null],
      ["Sleep a night", week.avgSleepMinutes != null ? formatHours(week.avgSleepMinutes) : null, pctDelta(week.avgSleepMinutes, month.avgSleepMinutes), null],
      ["Zone minutes", week.totalAzm != null ? `${Math.round(week.totalAzm)} min` : null, null, "This week in total"],
      ["Resting heart rate", week.avgRestingHr != null ? `${Math.round(week.avgRestingHr)} bpm` : null, null, "Lower is fitter"],
      ["VO₂ max", week.avgVo2max != null ? week.avgVo2max.toFixed(1) : null, pctDelta(week.avgVo2max, month.avgVo2max), null],
    ] as [string, string | null, number | null, string | null][]
  )
    .filter((n): n is [string, string, number | null, string | null] => n[1] != null)
    .map(([label, value, delta, note]) => ({ label, value, delta, note }));

  const trends: TrendSeries[] = [
    { label: "Steps", color: "text-metric-strain", values: series(rows, 30, (r) => r.steps), format: (v) => thousands.format(Math.round(v)) },
    { label: "Active Zone Minutes", color: "text-metric-strain", values: series(rows, 30, (r) => r.activeZoneMinutes) },
    { label: "Sleep score", color: "text-metric-sleep", values: series(rows, 30, scoreNight) },
    { label: "Resting HR", color: "text-accent", values: series(rows, 30, (r) => r.restingHeartRate), format: (v) => `${Math.round(v)} bpm` },
    { label: "Recovery (HRV)", color: "text-up", values: series(rows, 30, hrvOf), format: (v) => `${Math.round(v)} ms` },
  ];

  const standings =
    boards?.boards.flatMap((b) => {
      const entry = b.entries.find((e) => e.userId === user.id);
      return entry ? [{ key: b.key, board: b.title, rank: entry.rank, total: b.entries.length, delta: entry.delta }] : [];
    }) ?? [];

  return { baseline, week, day, numbers, trends, standings, newestDay, staleDays };
}

/** "Thu 4 Sep" for an ISO date; empty for none. */
export function shortDay(iso?: string | null): string {
  return iso
    ? new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))
    : "";
}

/** "3 min ago", "2 h ago", "4 d ago" — for the connection panel only. */
export function ago(at: Date, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at.getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / (24 * 60))} d ago`;
}

/** Which account the member's name came from, for the welcome banner. */
export function nameSourceLabel(university: boolean, tokens: Pick<OauthTokenRow, "provider">[]): string {
  if (university) return "your CODE account";
  return tokens[0] ? PROVIDER_LABELS[tokens[0].provider] : "your device";
}
