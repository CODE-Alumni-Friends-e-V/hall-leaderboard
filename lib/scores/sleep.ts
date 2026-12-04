import type { DailyMetricRow } from "@/db/schema";
import { avg, clamp, present } from "../stats";

/**
 * Stage shares that earn full marks — set at the TOP of the healthy adult range
 * (deep 13–23%, REM 20–25%), not the middle, so the component has headroom and
 * an average night doesn't silently max out. Scored separately so a big deep
 * night can't paper over missing REM (and vice versa).
 */
const DEEP_TARGET = 0.22;
const REM_TARGET = 0.25;

/**
 * How hard a duration shortfall bites. At 1.5, sleeping 25% under need (6 h
 * against 8 h) costs 37 points rather than the 8 the old curve charged.
 * Oversleeping is never penalised — matching WHOOP, where performance caps at
 * 100 once you have met your need.
 */
const SHORTFALL_PENALTY = 1.5;

/**
 * How many points of restoration one percentage point of efficiency is worth,
 * measured against the sleeper's own normal. Ten points below your usual wipes
 * the component out; ten above maxes it.
 */
const EFFICIENCY_SLOPE = 5;

/**
 * What a perfectly typical night is worth. Not 50: the old absolute scale paid
 * a Fitbit wearer around 80 here simply for reporting 98% efficiency, and
 * centring on 50 would have quietly knocked 8 points off everyone's sleep score
 * and broken the calibration against consumer apps. Checked against 31 real
 * nights — at 75 the group means land within ~2 points of the old formula while
 * the hardware bias is gone.
 */
const EFFICIENCY_NEUTRAL = 75;

/**
 * Efficiency is only comparable to itself.
 *
 * This used to be an absolute floor of 90%, which was tuned on Fitbit — it
 * reports 97–99% for nearly everyone. WHOOP and Apple measure the same night
 * and normally report 85–95%, so an identical night scored 89 on a Fitbit and
 * 69 on a WHOOP: a twenty point penalty for owning the wrong watch.
 *
 * Scoring against the person's own baseline removes that completely, because
 * every value in a baseline comes from the same device as the night being
 * scored. The cap below is the guard against the trap `sleepNeed` already
 * learned: being typical should not earn full marks when your typical night is
 * genuinely broken. It only bites below 75% efficiency, which is poor on any
 * device, so it never punishes a brand for simply reporting lower numbers.
 */
function restorationScore(efficiency: number, baseline: number): number {
  const ceiling = clamp(100 - Math.max(0, 75 - baseline) * EFFICIENCY_SLOPE, 40, 100);
  return clamp(EFFICIENCY_NEUTRAL + (efficiency - baseline) * EFFICIENCY_SLOPE, 0, ceiling);
}

/**
 * Sleep score, 0–100, modelled on the published consumer scales:
 *   score = 0.50 * duration + 0.25 * stages + 0.25 * restoration
 *   (renormalised over the parts the night actually reported)
 *
 * duration   — WHOOP's "sleep performance": asleep / need, capped at 100. Linear
 *              and strict; oversleeping is never punished, undersleeping costs
 *              at SHORTFALL_PENALTY times the shortfall (6 h against an 8 h need
 *              scores 63 on this part, not 92).
 * stages     — deep and REM scored separately against healthy adult shares, then
 *              averaged. Null when the device reported no staging at all, so a
 *              missing-data night is renormalized rather than scored as zero.
 * restoration— efficiency measured against the sleeper's OWN normal, so it says
 *              "worse night than usual" rather than "worse device than Fitbit".
 *              Null when no baseline is available, and then renormalized away
 *              rather than guessed at.
 *
 * Deliberately NOT a clone of Fitbit's number: their restoration input (sleeping
 * heart rate, restlessness) is never exposed by the API, so an exact match is
 * impossible. This aims for the same *shape* — a good night in the 80s, a bad
 * one in the 50s — instead of the old scale where almost everything scored 90+.
 */
export function sleepScore(
  row: {
    sleepMinutes: number | null;
    sleepEfficiency: number | null;
    deepMinutes: number | null;
    remMinutes: number | null;
  },
  needMinutes = 480,
  /**
   * The sleeper's own long-run efficiency. Without it the restoration component
   * is skipped entirely and the score renormalizes over the rest — deliberately,
   * since the alternative is scoring one brand's numbers on another's scale.
   */
  baselineEfficiency: number | null = null,
): number | null {
  const minutes = row.sleepMinutes;
  if (minutes == null || minutes <= 0) return null;

  const shortfall = Math.max(0, 1 - minutes / needMinutes);
  const duration = clamp(100 - shortfall * 100 * SHORTFALL_PENALTY, 0, 100);

  const deep = row.deepMinutes ?? 0;
  const rem = row.remMinutes ?? 0;
  // No staging reported at all → unknown, not "zero deep sleep".
  const stages =
    deep + rem > 0
      ? 0.5 * clamp((deep / minutes / DEEP_TARGET) * 100, 0, 100) +
        0.5 * clamp((rem / minutes / REM_TARGET) * 100, 0, 100)
      : null;

  const restoration =
    row.sleepEfficiency != null && baselineEfficiency != null
      ? restorationScore(row.sleepEfficiency, baselineEfficiency)
      : null;

  // Fitbit's published 50/25/25 split. Renormalized over whichever components
  // this night actually has, so missing staging shrinks the divisor instead of
  // dragging the score to zero.
  let total = 0.5 * duration;
  let weight = 0.5;
  if (stages != null) {
    total += 0.25 * stages;
    weight += 0.25;
  }
  if (restoration != null) {
    total += 0.25 * restoration;
    weight += 0.25;
  }
  return Math.round(total / weight);
}

/** Most a run of short nights can add to tonight's target. */
const DEBT_CAP = 45;
/** Added after a day far harder than usual. */
const HARD_DAY_BUMP = 15;

/**
 * What one particular night needed, rather than what an average night needs.
 *
 * A flat target says a person who trained to a 20-out-of-21 strain needs the
 * same sleep as on a rest day, which is why an identical night scored 91 here
 * and 85 on WHOOP: they had raised her target and we had not. It also removes an
 * inconsistency of our own — /me already told members their need had gone up
 * after a hard day, while the score quietly ignored it.
 *
 * `priorNights` are the sleep durations leading into this one, most recent
 * first; `priorDayAzm` is the activity VOLUME (Active Zone Minutes) of the day
 * before it — volume, not the zone-weighted day load; see lib/scores/strain.ts
 * for which metric means what.
 */
export function nightNeed(
  baseNeed: number,
  priorNights: number[],
  priorDayAzm: number | null,
  typicalAzm: number | null,
): number {
  const debt = priorNights
    .slice(0, 3)
    .reduce((total, minutes) => total + Math.max(0, baseNeed - minutes), 0);
  const hardDay =
    priorDayAzm != null && typicalAzm ? priorDayAzm > 2 * typicalAzm : false;
  return baseNeed + Math.min(DEBT_CAP, debt * 0.2) + (hardDay ? HARD_DAY_BUMP : 0);
}

/**
 * Per-night targets across a set of rows, so the same night is graded the same
 * way wherever it is scored.
 */
export function nightlyNeeds(
  rows: DailyMetricRow[],
  baseNeed: number,
): Map<string, number> {
  const byDate = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const typicalAzm = avg(present(byDate.map((r) => r.activeZoneMinutes)));

  const out = new Map<string, number>();
  byDate.forEach((row, i) => {
    const priorNights = byDate
      .slice(0, i)
      .reverse()
      .map((r) => r.sleepMinutes)
      .filter((v): v is number => v != null);
    // The day before the night is the one whose effort has to be slept off.
    const priorDayAzm = i > 0 ? byDate[i - 1].activeZoneMinutes : null;
    out.set(row.date, nightNeed(baseNeed, priorNights, priorDayAzm, typicalAzm));
  });
  return out;
}
