import type { Source } from "@/db/schema";
import { median } from "../stats";

/**
 * Two activity metrics live side by side, on purpose:
 *
 *   • Active Zone Minutes (`activeZoneMinutes`) is the VOLUME metric: how many
 *     minutes the heart rate was up. It feeds the sleep need's hard-day bump,
 *     the form guide and the dashboard's "zone minutes".
 *   • The day load (`dayLoad`) is the INTENSITY metric: zone-weighted minutes
 *     (Fitbit), the exact inversion of a native strain (WHOOP), or the flat
 *     minutes where nothing better exists (Apple). It is the only input to
 *     the Strain board and the day-strain ring.
 */

/**
 * WHOOP-style logarithmic strain scale, 0–21: early minutes count most and
 * each further point is harder to earn. `k` sets the curve's appetite —
 * 300 for weekly Active Zone Minutes, 60 for a single day.
 */
export function strainScale(azm: number, k = 300): number {
  return Math.round(21 * (1 - Math.exp(-Math.max(0, azm) / k)) * 10) / 10;
}

/**
 * How much one minute in each heart-rate zone contributes to the day load.
 *
 * The RATIO is the point: an all-out minute is worth three easy ones, where
 * flat AZM treated a stroll and a sprint interval identically. The absolute
 * size is normalized so a typical zone mix lands near the flat-AZM scale the
 * day curve (`DAY_LOAD_K`) was tuned on — otherwise every Fitbit wearer's
 * strain would jump the day this shipped, and WHOOP wearers (whose load is
 * inverted onto the AZM-equivalent scale) would start systematically below
 * them. Starting values, not truths: once real mixed-provider data exists,
 * compare the per-source median day strains that /api/sync reports and
 * adjust until the medians align.
 */
export const ZONE_WEIGHTS = { fatBurn: 0.6, cardio: 1.2, peak: 1.8 } as const;

/** Weighted day load from a per-zone minute split (Fitbit's AZM rollup shape). */
export function zoneLoad(fatBurn: number, cardio: number, peak: number): number {
  return Math.round(
    ZONE_WEIGHTS.fatBurn * Math.max(0, fatBurn) +
      ZONE_WEIGHTS.cardio * Math.max(0, cardio) +
      ZONE_WEIGHTS.peak * Math.max(0, peak),
  );
}

/** The day-sized curve constant; `loadFromStrain` in the WHOOP provider imports it. */
export const DAY_LOAD_K = 60;

/**
 * The unified day strain, 0–21, from a day's zone-weighted load. One curve
 * for every provider: Fitbit loads come from zoneLoad(), WHOOP loads from
 * inverting its native strain through this same curve (so a WHOOP member's
 * number round-trips exactly), Apple loads from exercise minutes.
 */
export function dayStrain(load: number): number {
  return strainScale(load, DAY_LOAD_K);
}

/**
 * The load a row actually carries: the weighted value where a provider wrote
 * one, otherwise flat AZM. The fallback slightly undercounts hard days — it
 * exists for rows synced before `day_load` did, and it beats showing them
 * nothing.
 */
export function loadOf(row: { dayLoad: number | null; activeZoneMinutes: number | null }): number | null {
  return row.dayLoad ?? row.activeZoneMinutes;
}

/** A row's day strain, or null when it carries no load at all. */
export function dayStrainOf(row: { dayLoad: number | null; activeZoneMinutes: number | null }): number | null {
  const load = loadOf(row);
  return load == null ? null : dayStrain(load);
}

/**
 * Median day strain per source over a set of rows — the calibration readout
 * for the zone weights and the Apple constant. The premise of the unified
 * strain is that comparable people land in comparable places whatever they
 * wear; when one source's median sits well above another's, the weights are
 * ranking the hardware, and this is the number to adjust them against.
 */
export function medianDayStrainBySource(
  rows: { source: Source; dayLoad: number | null; activeZoneMinutes: number | null }[],
): Partial<Record<Source, number>> {
  const bySource = new Map<Source, number[]>();
  for (const r of rows) {
    const strain = dayStrainOf(r);
    if (strain == null) continue;
    if (!bySource.has(r.source)) bySource.set(r.source, []);
    bySource.get(r.source)!.push(strain);
  }
  const out: Partial<Record<Source, number>> = {};
  for (const [source, strains] of bySource) {
    out[source] = Math.round(median(strains)! * 10) / 10;
  }
  return out;
}
