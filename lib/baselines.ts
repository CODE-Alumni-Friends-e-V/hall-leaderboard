import type { DailyMetricRow } from "@/db/schema";
import { clamp, meanOf, present } from "./stats";

/**
 * A member's own "normal", from a WIDER window than the one being scored.
 *
 * Every relative component in the scoring (sleep restoration, recovery HRV
 * and resting HR, the personal sleep need) reads from here, so the board and
 * the dashboard cannot derive a different normal for the same person. Scoring
 * a week against its own average would leave everyone at the neutral mark,
 * which is fair but says nothing; hence the 30-day input.
 */
export interface MemberBaseline {
  /** Mean sleep efficiency (%) over ≥ MIN_READINGS nights; null until then. */
  efficiency: number | null;
  /** Mean HRV in whichever metric this member's device reports (RMSSD, or SDNN on Apple). */
  hrv: number | null;
  restingHr: number | null;
  /** Personal sleep need in minutes, anchored on the adult norm. */
  sleepNeed: number;
}

/** A signal needs this many readings before it counts as a normal at all. */
export const MIN_READINGS = 3;

/** The adult norm every personal sleep target is anchored to. */
export const ADULT_SLEEP_NEED = 480;

/**
 * Need is anchored on the 8 h adult norm and only pulled part-way toward the
 * personal baseline. Using the raw personal average lets a chronic
 * under-sleeper's target collapse to whatever they already get, so they score
 * 100 for sleeping six hours a night.
 */
export function sleepNeedFrom(sleepMinutes: number[]): number {
  const personal = meanOf(sleepMinutes, MIN_READINGS);
  return personal == null ? ADULT_SLEEP_NEED : clamp(0.6 * ADULT_SLEEP_NEED + 0.4 * personal, 450, 570);
}

export const EMPTY_BASELINE: MemberBaseline = {
  efficiency: null,
  hrv: null,
  restingHr: null,
  sleepNeed: ADULT_SLEEP_NEED,
};

/** One member's baseline from their own rows. */
export function baselineOf(rows: DailyMetricRow[]): MemberBaseline {
  return {
    efficiency: meanOf(present(rows.map((r) => r.sleepEfficiency)), MIN_READINGS),
    // Apple reports SDNN where the others report RMSSD. Falling back is safe
    // only because one member's rows come from one resolved source, so every
    // value here is the same metric; recovery scores the RATIO to it.
    hrv: meanOf(present(rows.map((r) => r.hrvDailyRmssd ?? r.hrvSdnn)), MIN_READINGS),
    restingHr: meanOf(present(rows.map((r) => r.restingHeartRate)), MIN_READINGS),
    sleepNeed: sleepNeedFrom(present(rows.map((r) => r.sleepMinutes))),
  };
}

/** Baselines for every member present in `rows`, keyed by user id. */
export function memberBaselines(rows: DailyMetricRow[]): Map<string, MemberBaseline> {
  const byUser = new Map<string, DailyMetricRow[]>();
  for (const r of rows) {
    if (!byUser.has(r.userId)) byUser.set(r.userId, []);
    byUser.get(r.userId)!.push(r);
  }
  return new Map([...byUser].map(([userId, userRows]) => [userId, baselineOf(userRows)]));
}
