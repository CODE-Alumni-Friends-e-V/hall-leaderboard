import type { DailyMetricRow, Source } from "@/db/schema";
import { EMPTY_BASELINE, type MemberBaseline } from "../baselines";
import { avg } from "../stats";
import { dailyRecovery } from "./recovery";
import { nightlyNeeds, sleepScore } from "./sleep";
import { dayStrain, loadOf } from "./strain";

export interface UserWindowStats {
  daysWithData: number;
  avgSteps: number | null;
  totalAzm: number | null;
  /** Mean of the per-day 0–21 strains, so consistency beats one monster day. */
  avgDayStrain: number | null;
  /** How many days actually carried a load — the board requires 3. */
  daysWithStrain: number;
  avgSleepScore: number | null;
  /** Mean recovery against this window's supplied baseline, for personal summaries. */
  avgRecovery: number | null;
  avgSleepMinutes: number | null;
  avgSleepEfficiency: number | null;
  avgDeepMinutes: number | null;
  avgRemMinutes: number | null;
  avgRestingHr: number | null;
  avgVo2max: number | null;
  avgHrv: number | null;
  /** Which device produced avgVo2max, since every vendor estimates it differently. */
  vo2Source: Source | null;
  avgBreathingRate: number | null;
}

/**
 * Aggregates one user's daily rows (already restricted to the window).
 *
 * `baseline` is the member's own normal from a longer window than `rows`.
 * These summary scores hold that baseline fixed for personal trends. Public
 * weekly scores instead average `dailySeries`, which calibrates every day
 * against the history available on that day (lib/daily-boards.ts).
 */
export function windowStats(
  rows: DailyMetricRow[],
  baseline: MemberBaseline = EMPTY_BASELINE,
): UserWindowStats {
  const nums = (pick: (r: DailyMetricRow) => number | null) =>
    rows.map(pick).filter((v): v is number => v != null);

  const stepsVals = nums((r) => r.steps);
  const azmVals = nums((r) => r.activeZoneMinutes);
  // Each night is graded against what THAT night needed, not a window average.
  const needs = nightlyNeeds(rows, baseline.sleepNeed);
  const sleepScores = rows
    .map((r) => sleepScore(r, needs.get(r.date) ?? baseline.sleepNeed, baseline.efficiency))
    .filter((v): v is number => v != null);
  const recovery = nums((r) => dailyRecovery(r, baseline, needs));

  // Which device we are actually holding. Derived from the rows rather than
  // passed in, so it cannot drift out of step with the data.
  const vo2Source = rows.find((r) => r.vo2maxEstimate != null)?.source ?? null;

  // Averaging the daily STRAINS rather than the loads is deliberate: the curve
  // is concave, so strain-of-mean-load would let one huge day buy the same
  // score as a steady week. Mean-of-strains makes consistency the way to win.
  const loadVals = nums(loadOf);

  return {
    daysWithData: rows.length,
    avgSteps: avg(stepsVals),
    totalAzm: azmVals.length ? azmVals.reduce((a, b) => a + b, 0) : null,
    avgDayStrain: avg(loadVals.map(dayStrain)),
    daysWithStrain: loadVals.length,
    avgSleepScore: avg(sleepScores),
    avgRecovery: avg(recovery),
    avgSleepMinutes: avg(nums((r) => r.sleepMinutes)),
    avgSleepEfficiency: avg(nums((r) => r.sleepEfficiency)),
    avgDeepMinutes: avg(nums((r) => r.deepMinutes)),
    avgRemMinutes: avg(nums((r) => r.remMinutes)),
    avgRestingHr: avg(nums((r) => r.restingHeartRate)),
    avgVo2max: avg(nums((r) => r.vo2maxEstimate)),
    // Apple reports SDNN where the others report RMSSD. Falling back is safe
    // ONLY because one member's rows come from one resolved source, so every
    // value in a given baseline is the same metric and recovery scores the
    // RATIO to it. Never average or compare HRV ACROSS members.
    avgHrv: avg(nums((r) => r.hrvDailyRmssd ?? r.hrvSdnn)),
    vo2Source,
    avgBreathingRate: avg(nums((r) => r.breathingRate)),
  };
}

/** Percentile of a rank within a board: 1st of n → 1.0, last → 0.0, solo → 1.0. */
export function rankPercentile(rank: number, n: number): number {
  if (n <= 1) return 1;
  return (n - rank) / (n - 1);
}
