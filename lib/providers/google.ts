import { SCOPE } from "../google";
import { civilFieldToIso, dailyRollUp, field, isRecord, type Json, pickNumber, reconcile } from "../health";
import { zoneLoad } from "../scores";
import { addDays, type PartialMetrics, type ProviderFetch } from "./types";

/**
 * Google Health API (Fitbit) provider.
 *
 * The request shapes, filter strings and date-attribution rules were verified
 * against the live v4 discovery doc and real Fitbit payloads, and are read
 * with the same keys and fallbacks here. Any change to what is read is a
 * bug, not a refactor; lib/providers/google.test.ts pins the mapping.
 */

/** A data point's payload: reconcile wraps values in `data`; tolerate both shapes. */
const payloadOf = (p: Json): Json => (isRecord(p.data) ? p.data : p);

/** A date from either an ISO string or a civil-date object. */
const dateOf = (value: unknown): string | null => (typeof value === "string" ? value : civilFieldToIso(value));

/** Reconcile helper for "daily" record types: returns map of isoDate -> data object. */
async function reconcileDaily(
  accessToken: string,
  dataType: string,
  dataKey: string,
  startDate: string,
  endDate: string,
): Promise<Map<string, Json>> {
  // Filter field pattern per API spec: `{daily_summary_data_type}.date` (snake_case).
  const fieldName = `${dataType.replace(/-/g, "_")}.date`;
  const filter = `${fieldName} >= "${startDate}" AND ${fieldName} < "${addDays(endDate, 1)}"`;
  const points = await reconcile(accessToken, dataType, filter);
  const byDate = new Map<string, Json>();
  for (const p of points) {
    const value = payloadOf(p)[dataKey];
    if (!isRecord(value)) continue;
    const date = dateOf(value.date);
    if (date && date >= startDate && date <= endDate) byDate.set(date, value);
  }
  return byDate;
}

function stageMinutes(summary: unknown, type: string): number {
  const stages = field(summary, "stagesSummary");
  const entry = Array.isArray(stages) ? stages.find((s) => field(s, "type") === type) : undefined;
  return pickNumber(entry, ["minutes", "minutesInStage"]) ?? 0;
}

export const fetchGoogleDaily: ProviderFetch = async (accessToken, grantedScopes, dates) => {
  const errors: string[] = [];
  const startDate = dates[0];
  const endDate = dates[dates.length - 1];
  const endExclusive = addDays(endDate, 1);
  const has = (s: string) => grantedScopes.includes(s);

  const perDate = new Map<string, PartialMetrics>();
  const metric = (date: string): PartialMetrics => {
    if (!perDate.has(date)) perDate.set(date, {});
    return perDate.get(date)!;
  };

  const attempt = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const rollupDate = (p: Json) => civilFieldToIso(field(p.civilStartTime, "date"));

  if (has(SCOPE.activity)) {
    await attempt("steps", async () => {
      for (const p of await dailyRollUp(accessToken, "steps", startDate, endExclusive)) {
        const date = rollupDate(p);
        const count = pickNumber(p.steps, ["countSum"]);
        if (date && count != null) metric(date).steps = Math.round(count);
      }
    });
    await attempt("active-zone-minutes", async () => {
      for (const p of await dailyRollUp(accessToken, "active-zone-minutes", startDate, endExclusive)) {
        const date = rollupDate(p);
        // AZM rollup is split per heart-rate zone; the total is their sum, and
        // the split itself feeds the zone-weighted day load behind day strain.
        const [fatBurn, cardio, peak] = ["sumInFatBurnHeartZone", "sumInCardioHeartZone", "sumInPeakHeartZone"].map(
          (k) => pickNumber(p.activeZoneMinutes, [k]) ?? 0,
        );
        if (date && p.activeZoneMinutes) {
          const m = metric(date);
          m.activeZoneMinutes = Math.round(fatBurn + cardio + peak);
          m.zoneFatBurnMinutes = Math.round(fatBurn);
          m.zoneCardioMinutes = Math.round(cardio);
          m.zonePeakMinutes = Math.round(peak);
          m.dayLoad = zoneLoad(fatBurn, cardio, peak);
        }
      }
    });
    await attempt("daily-vo2-max", async () => {
      const byDate = await reconcileDaily(accessToken, "daily-vo2-max", "dailyVo2Max", startDate, endDate);
      for (const [date, v] of byDate) {
        const vo2 = pickNumber(v, ["vo2Max", "vo2max", "value"]);
        if (vo2 != null) metric(date).vo2maxEstimate = vo2;
      }
    });
  }

  if (has(SCOPE.metrics)) {
    await attempt("daily-resting-heart-rate", async () => {
      const byDate = await reconcileDaily(accessToken, "daily-resting-heart-rate", "dailyRestingHeartRate", startDate, endDate);
      for (const [date, v] of byDate) {
        const bpm = pickNumber(v, ["beatsPerMinute", "value"]);
        if (bpm != null) metric(date).restingHeartRate = Math.round(bpm);
      }
    });
    await attempt("daily-respiratory-rate", async () => {
      const byDate = await reconcileDaily(accessToken, "daily-respiratory-rate", "dailyRespiratoryRate", startDate, endDate);
      for (const [date, v] of byDate) {
        const rate = pickNumber(v, ["breathsPerMinute", "breathingRate", "rate", "value"]);
        if (rate != null) metric(date).breathingRate = rate;
      }
    });
    await attempt("hrv", async () => {
      // Prefer the daily aggregate; fall back to averaging raw samples per night.
      try {
        const byDate = await reconcileDaily(accessToken, "daily-heart-rate-variability", "dailyHeartRateVariability", startDate, endDate);
        if (byDate.size === 0) throw new Error("no daily HRV points");
        for (const [date, v] of byDate) {
          const rmssd = pickNumber(v, [
            "averageHeartRateVariabilityMilliseconds",
            "rootMeanSquareOfSuccessiveDifferencesMilliseconds",
            "value",
          ]);
          if (rmssd != null) metric(date).hrvDailyRmssd = rmssd;
        }
      } catch {
        const filter = `heart_rate_variability.sample_time.physical_time >= "${startDate}T00:00:00Z" AND heart_rate_variability.sample_time.physical_time < "${endExclusive}T00:00:00Z"`;
        const points = await reconcile(accessToken, "heart-rate-variability", filter);
        const byDate = new Map<string, number[]>();
        for (const p of points) {
          const d = payloadOf(p);
          const hrv = isRecord(d.heartRateVariability) ? d.heartRateVariability : d;
          const rmssd = pickNumber(hrv, ["rootMeanSquareOfSuccessiveDifferencesMilliseconds", "rmssd"]);
          // ObservationSampleTime: { physicalTime, civilTime, utcOffset }
          const st = hrv.sampleTime;
          const civil = field(st, "civilTime");
          const physical = field(st, "physicalTime");
          const date =
            typeof civil === "string"
              ? civil.slice(0, 10)
              : (civilFieldToIso(field(civil, "date")) ?? (typeof physical === "string" ? physical.slice(0, 10) : null));
          if (rmssd != null && date && date >= startDate && date <= endDate) {
            if (!byDate.has(date)) byDate.set(date, []);
            byDate.get(date)!.push(rmssd);
          }
        }
        for (const [date, vals] of byDate) {
          metric(date).hrvDailyRmssd = vals.reduce((a, b) => a + b, 0) / vals.length;
        }
      }
    });
  }

  if (has(SCOPE.sleep)) {
    await attempt("sleep", async () => {
      // Sleep supports filtering on session end (wake-up) time — civil variant matches
      // the user's local calendar date.
      const filter = `sleep.interval.civil_end_time >= "${startDate}" AND sleep.interval.civil_end_time < "${endExclusive}"`;
      const points = await reconcile(accessToken, "sleep", filter);
      const mainByDate = new Map<string, Json>();
      for (const p of points) {
        const d = payloadOf(p);
        const s = isRecord(d.sleep) ? d.sleep : d;
        const interval = s.interval;
        if (!isRecord(interval) || !s.summary) continue;
        if (field(s.metadata, "nap") === true) continue;
        // Attribute to wake-up date; prefer the civil end time when present.
        const date = civilFieldToIso(field(interval.civilEndTime, "date")) ?? (typeof interval.endTime === "string" ? interval.endTime.slice(0, 10) : null);
        if (!date || date < startDate || date > endDate) continue;
        const minutes = pickNumber(s.summary, ["minutesAsleep"]) ?? 0;
        const prev = mainByDate.get(date);
        const prevMinutes = prev ? (pickNumber(prev.summary, ["minutesAsleep"]) ?? 0) : -1;
        if (minutes > prevMinutes) mainByDate.set(date, s);
      }
      for (const [date, s] of mainByDate) {
        const asleep = pickNumber(s.summary, ["minutesAsleep"]);
        const inBed = pickNumber(s.summary, ["minutesInSleepPeriod"]);
        const m = metric(date);
        m.sleepMinutes = asleep != null ? Math.round(asleep) : null;
        m.sleepEfficiency = asleep != null && inBed ? Math.round((asleep / inBed) * 1000) / 10 : null;
        m.deepMinutes = Math.round(stageMinutes(s.summary, "DEEP"));
        m.remMinutes = Math.round(stageMinutes(s.summary, "REM"));
      }
    });
  }

  return { perDate, errors };
};
