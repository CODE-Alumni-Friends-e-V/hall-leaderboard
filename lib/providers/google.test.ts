import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  rollups: {} as Record<string, unknown[]>,
  reconciles: {} as Record<string, unknown[]>,
  calls: [] as string[],
}));
vi.mock("@/lib/health", async (orig) => ({
  ...(await orig<typeof import("@/lib/health")>()),
  dailyRollUp: async (_t: string, type: string) => {
    api.calls.push(`rollup:${type}`);
    return api.rollups[type] ?? [];
  },
  reconcile: async (_t: string, type: string, filter?: string) => {
    api.calls.push(`reconcile:${type}${filter ? "?" : ""}`);
    return api.reconciles[type] ?? [];
  },
}));

import { SCOPE } from "@/lib/google";
import { fetchGoogleDaily } from "./google";

const DATES = ["2026-09-01", "2026-09-02", "2026-09-03"];
const civil = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return { year, month, day };
};

beforeEach(() => {
  api.rollups = {};
  api.reconciles = {};
  api.calls.length = 0;
});

describe("fetchGoogleDaily", () => {
  it("reads only what the granted scopes allow", async () => {
    const { perDate, errors } = await fetchGoogleDaily("t", [SCOPE.sleep], DATES);
    expect(errors).toEqual([]);
    expect(perDate.size).toBe(0);
    expect(api.calls).toEqual(["reconcile:sleep?"]);
  });

  it("maps steps and the zone split from roll-ups, with the load behind day strain", async () => {
    api.rollups.steps = [{ civilStartTime: { date: civil("2026-09-01") }, steps: { countSum: "9100" } }];
    api.rollups["active-zone-minutes"] = [
      { civilStartTime: { date: civil("2026-09-01") }, activeZoneMinutes: { sumInFatBurnHeartZone: 20, sumInCardioHeartZone: 10, sumInPeakHeartZone: 2 } },
      { civilStartTime: { date: civil("2026-09-02") } }, // no zone data: nothing written
    ];
    const { perDate } = await fetchGoogleDaily("t", [SCOPE.activity], DATES);
    const day = perDate.get("2026-09-01")!;
    expect(day).toMatchObject({ steps: 9100, activeZoneMinutes: 32, zoneFatBurnMinutes: 20, zoneCardioMinutes: 10, zonePeakMinutes: 2 });
    expect(day.dayLoad).toBeGreaterThan(0);
    expect(perDate.has("2026-09-02")).toBe(false);
  });

  it("reads daily records through either payload shape and only inside the window", async () => {
    api.reconciles["daily-resting-heart-rate"] = [
      { data: { dailyRestingHeartRate: { date: "2026-09-01", beatsPerMinute: 51.6 } } },
      { dailyRestingHeartRate: { date: civil("2026-09-02"), value: "55" } },
      { dailyRestingHeartRate: { date: "2026-08-01", beatsPerMinute: 70 } },
      { dailyRestingHeartRate: 42 }, // not an object: ignored
    ];
    api.reconciles["daily-heart-rate-variability"] = [{ data: { dailyHeartRateVariability: { date: "2026-09-01", averageHeartRateVariabilityMilliseconds: 61.2 } } }];
    const { perDate } = await fetchGoogleDaily("t", [SCOPE.metrics], DATES);
    expect(perDate.get("2026-09-01")).toMatchObject({ restingHeartRate: 52, hrvDailyRmssd: 61.2 });
    expect(perDate.get("2026-09-02")).toMatchObject({ restingHeartRate: 55 });
    expect(perDate.has("2026-08-01")).toBe(false);
  });

  it("falls back to averaging raw HRV samples per night when the daily stream is empty", async () => {
    api.reconciles["heart-rate-variability"] = [
      { data: { heartRateVariability: { rootMeanSquareOfSuccessiveDifferencesMilliseconds: 40, sampleTime: { civilTime: "2026-09-02T03:00:00" } } } },
      { heartRateVariability: { rmssd: 60, sampleTime: { civilTime: { date: civil("2026-09-02") } } } },
      { heartRateVariability: { rmssd: 99, sampleTime: { physicalTime: "2026-08-30T02:00:00Z" } } },
    ];
    const { perDate } = await fetchGoogleDaily("t", [SCOPE.metrics], DATES);
    expect(perDate.get("2026-09-02")?.hrvDailyRmssd).toBe(50);
    expect(perDate.has("2026-08-30")).toBe(false);
  });

  it("keeps the longest non-nap sleep per wake-up day and derives efficiency and stages", async () => {
    const session = (date: string, minutesAsleep: number, extra: Record<string, unknown> = {}) => ({
      data: {
        sleep: {
          interval: { civilEndTime: { date: civil(date) } },
          summary: { minutesAsleep, minutesInSleepPeriod: 480, stagesSummary: [{ type: "DEEP", minutes: 70 }, { type: "REM", minutesInStage: "95" }] },
          ...extra,
        },
      },
    });
    api.reconciles.sleep = [
      session("2026-09-02", 400),
      session("2026-09-02", 430),
      session("2026-09-02", 470, { metadata: { nap: true } }),
      { sleep: { interval: { endTime: "2026-09-03T07:00:00Z" }, summary: { minutesAsleep: 300 } } },
    ];
    const { perDate } = await fetchGoogleDaily("t", [SCOPE.sleep], DATES);
    expect(perDate.get("2026-09-02")).toEqual({ sleepMinutes: 430, sleepEfficiency: 89.6, deepMinutes: 70, remMinutes: 95 });
    expect(perDate.get("2026-09-03")).toMatchObject({ sleepMinutes: 300, deepMinutes: 0, remMinutes: 0 });
  });

  it("records a failing stream as an error and keeps the others", async () => {
    api.rollups.steps = [{ civilStartTime: { date: civil("2026-09-01") }, steps: { countSum: 1 } }];
    api.reconciles["daily-vo2-max"] = [{ data: { dailyVo2Max: { date: "2026-09-01", vo2Max: 47.5 } } }];
    api.rollups["active-zone-minutes"] = [{ get civilStartTime() { throw new Error("boom"); } }];
    const { perDate, errors } = await fetchGoogleDaily("t", [SCOPE.activity], DATES);
    expect(errors).toEqual(["active-zone-minutes: boom"]);
    expect(perDate.get("2026-09-01")).toMatchObject({ steps: 1, vo2maxEstimate: 47.5 });
  });
});
