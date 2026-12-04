import type { DailyMetricRow } from "@/db/schema";
import type { MemberBaseline } from "../baselines";
import { clamp } from "../stats";
import { sleepScore } from "./sleep";

/**
 * Recovery, 1–99, WHOOP-style: how ready the body is *today*
 * measured against the person's OWN 30-day baselines, never against the group.
 *
 *   0.60 * HRV  +  0.25 * resting HR  +  0.15 * last night's sleep
 *
 * HRV leads because it moves first and furthest under strain and illness;
 * resting HR corroborates it (a rise means the body is still working); sleep
 * is the input the other two are recovering from. Components renormalize when
 * a signal is missing, so a member without HRV still gets a usable number.
 * Bands (used by the ring colour): ≥67 green, 34–66 yellow, <34 red.
 */
export function recoveryScore(
  today: { hrv: number | null; restingHr: number | null; sleepScore: number | null },
  baseline: { hrv: number | null; restingHr: number | null },
): number | null {
  let total = 0;
  let weight = 0;

  if (today.hrv != null && baseline.hrv) {
    total += 0.6 * clamp(50 + (today.hrv / baseline.hrv - 1) * 250, 1, 99);
    weight += 0.6;
  }
  if (today.restingHr != null && baseline.restingHr) {
    // Lower than baseline = recovered. A 10% rise in resting HR is a big deal,
    // hence the steeper multiplier than HRV gets.
    total += 0.25 * clamp(50 + (baseline.restingHr / today.restingHr - 1) * 400, 1, 99);
    weight += 0.25;
  }
  if (today.sleepScore != null) {
    total += 0.15 * today.sleepScore;
    weight += 0.15;
  }

  if (weight === 0) return null;
  return Math.round(clamp(total / weight, 1, 99));
}

/**
 * One day's recovery from one row, against the member's baseline and the
 * per-night sleep needs of the window it sits in. The dashboard's "today"
 * recovery and the Recovery board's weekly mean both come from here, so there
 * is exactly one recovery number everywhere — and every component is a ratio
 * to the member's OWN normal, so Apple's SDNN is never compared to anyone
 * else's RMSSD (which used to hand Apple wearers free recovery).
 */
export function dailyRecovery(
  row: DailyMetricRow,
  baseline: MemberBaseline,
  needs: Map<string, number>,
): number | null {
  return recoveryScore(
    {
      hrv: row.hrvDailyRmssd ?? row.hrvSdnn,
      restingHr: row.restingHeartRate,
      sleepScore: sleepScore(row, needs.get(row.date) ?? baseline.sleepNeed, baseline.efficiency),
    },
    baseline,
  );
}
