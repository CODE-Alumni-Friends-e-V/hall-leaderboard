import type { DailyMetricRow } from "./schema";

/**
 * The one list of metric columns in `daily_metrics`.
 *
 * Provider output (`PartialMetrics`), multi-source resolution (`resolveRows`)
 * and the upsert in `writeMetrics` all iterate this tuple, so a new column is
 * one edit here plus the schema. `db/metrics.test.ts` asserts the tuple equals
 * the schema's numeric columns, so forgetting the edit fails the build
 * instead of silently dropping the column on the way in.
 */
export const METRIC_COLUMNS = [
  "steps",
  "activeZoneMinutes",
  "dayLoad",
  "zoneFatBurnMinutes",
  "zoneCardioMinutes",
  "zonePeakMinutes",
  "restingHeartRate",
  "sleepMinutes",
  "sleepEfficiency",
  "deepMinutes",
  "remMinutes",
  "hrvDailyRmssd",
  "hrvSdnn",
  "breathingRate",
  "vo2maxEstimate",
  "strainNative",
  "recoveryNative",
] as const satisfies readonly (keyof DailyMetricRow)[];

export type MetricColumn = (typeof METRIC_COLUMNS)[number];
