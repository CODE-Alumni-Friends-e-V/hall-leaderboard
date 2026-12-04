import { describe, expect, it } from "vitest";
import { EMPTY_BASELINE } from "./baselines";
import { loadFromStrain, strainToAzm } from "./providers/whoop";
import {
  ADULT_SLEEP_NEED,
  dailyRecovery,
  dayStrain,
  dayStrainOf,
  healthScores,
  loadOf,
  medianDayStrainBySource,
  nightNeed,
  nightlyNeeds,
  rankPercentile,
  recoveryScore,
  sleepScore,
  strainScale,
  windowStats,
  zoneLoad,
} from "./scores";
import { dailyRows, metricRow } from "@/test/fixtures";

const night = (over: Partial<Parameters<typeof sleepScore>[0]> = {}) => ({
  sleepMinutes: 480,
  sleepEfficiency: null,
  deepMinutes: null,
  remMinutes: null,
  ...over,
});

describe("sleepScore", () => {
  it("is null without a positive duration", () => {
    expect(sleepScore(night({ sleepMinutes: null }))).toBeNull();
    expect(sleepScore(night({ sleepMinutes: 0 }))).toBeNull();
  });

  it("renormalises over duration alone when staging and baseline are absent", () => {
    expect(sleepScore(night())).toBe(100);
  });

  it("charges a shortfall 1.5× its size", () => {
    // 6 h against 8 h: shortfall 25% → duration 62.5, nothing else to average.
    expect(sleepScore(night({ sleepMinutes: 360 }))).toBe(63);
  });

  it("scores stages against healthy shares and restoration against the sleeper's own baseline", () => {
    const score = sleepScore(
      night({ deepMinutes: 106, remMinutes: 120, sleepEfficiency: 90 }),
      ADULT_SLEEP_NEED,
      90,
    );
    // duration 100, stages 100, restoration at the neutral 75 → 93.75
    expect(score).toBe(94);
  });

  it("never rewards oversleeping beyond 100", () => {
    expect(sleepScore(night({ sleepMinutes: 600 }))).toBe(100);
  });
});

describe("nightNeed", () => {
  it("caps sleep debt and counts only the last three nights", () => {
    expect(nightNeed(480, [300, 300, 300], null, null)).toBe(480 + 45);
    expect(nightNeed(480, [300, 300, 300, 300, 300], null, null)).toBe(480 + 45);
  });

  it("adds the hard-day bump only when the prior day doubled the typical load", () => {
    expect(nightNeed(480, [], 100, 40)).toBe(495);
    expect(nightNeed(480, [], 70, 40)).toBe(480);
    expect(nightNeed(480, [], 100, null)).toBe(480);
  });
});

describe("nightlyNeeds", () => {
  it("grades each night against what preceded it", () => {
    const rows = [
      metricRow({ date: "2026-09-01", sleepMinutes: 300, activeZoneMinutes: 20 }),
      metricRow({ date: "2026-09-02", sleepMinutes: 480, activeZoneMinutes: 200 }),
      metricRow({ date: "2026-09-03", sleepMinutes: 480, activeZoneMinutes: 20 }),
    ];
    const needs = nightlyNeeds(rows, 480);
    expect(needs.get("2026-09-01")).toBe(480); // nothing before it
    expect(needs.get("2026-09-02")).toBe(480 + 36); // 180 min of debt × 0.2
    // The day before was 200 AZM against a typical 80: hard-day bump, debt 0.
    expect(needs.get("2026-09-03")).toBe(480 + 36 + 15);
  });
});

describe("recoveryScore", () => {
  const noBaseline = { hrv: null, restingHr: null };

  it("is null when nothing is measurable", () => {
    expect(recoveryScore({ hrv: null, restingHr: null, sleepScore: null }, noBaseline)).toBeNull();
    expect(recoveryScore({ hrv: 60, restingHr: 60, sleepScore: null }, noBaseline)).toBeNull();
  });

  it("sits at 50 when today equals the baseline", () => {
    expect(recoveryScore({ hrv: 60, restingHr: null, sleepScore: null }, { hrv: 60, restingHr: null })).toBe(50);
  });

  it("clamps into 1–99 and rewards a lower resting heart rate", () => {
    expect(recoveryScore({ hrv: 90, restingHr: null, sleepScore: null }, { hrv: 60, restingHr: null })).toBe(99);
    expect(recoveryScore({ hrv: null, restingHr: 60, sleepScore: null }, { hrv: null, restingHr: 66 })).toBe(90);
  });

  it("renormalises over the sleep component alone", () => {
    expect(recoveryScore({ hrv: null, restingHr: null, sleepScore: 80 }, noBaseline)).toBe(80);
  });
});

describe("healthScores", () => {
  it("indexes resting heart rate to the group mean, lower is better", () => {
    const out = healthScores([
      { userId: "a", rhr: 50, vo2: null },
      { userId: "b", rhr: 70, vo2: null },
    ]);
    expect(out.get("a")).toBe(120);
    expect(out.get("b")).toBe(86);
  });

  it("ignores a VO₂ value that has no same-device peers", () => {
    const out = healthScores([{ userId: "a", rhr: 60, vo2: 55, vo2Source: "google" }]);
    expect(out.get("a")).toBe(100);
  });

  it("lets the 90-day trend move the score and renormalises when it is absent", () => {
    const out = healthScores([
      { userId: "improving", rhr: 60, vo2: null, trendPct: 5 },
      { userId: "steady", rhr: 60, vo2: null, trendPct: 0 },
      { userId: "unknown", rhr: 60, vo2: null, trendPct: null },
    ]);
    expect(out.get("steady")).toBe(100);
    expect(out.get("unknown")).toBe(100);
    expect(out.get("improving")!).toBeGreaterThan(100);
  });

  it("scores members even when nobody has a resting heart rate", () => {
    const out = healthScores([
      { userId: "a", rhr: null, vo2: 50, vo2Source: "google", trendPct: 4 },
      { userId: "b", rhr: null, vo2: 40, vo2Source: "google", trendPct: null },
      { userId: "c", rhr: null, vo2: null, trendPct: null },
    ]);
    expect(out.get("a")!).toBeGreaterThan(out.get("b")!);
    expect(out.has("c")).toBe(false);
  });
});

describe("strain", () => {
  it("gives a WHOOP member back exactly their own strain", () => {
    for (let tenths = 0; tenths <= 209; tenths++) {
      const s = tenths / 10;
      expect(dayStrain(loadFromStrain(s))).toBe(s);
    }
    expect(strainToAzm(10.5)).toBe(Math.round(loadFromStrain(10.5)));
    expect(Object.is(strainToAzm(0), 0)).toBe(true);
  });

  it("reads a row's day strain and the per-source median", () => {
    expect(dayStrainOf(metricRow({ dayLoad: 40 }))).toBe(dayStrain(40));
    expect(dayStrainOf(metricRow())).toBeNull();
    const rows = [
      metricRow({ source: "google", dayLoad: 30 }),
      metricRow({ source: "google", dayLoad: 60 }),
      metricRow({ source: "google", dayLoad: 90 }),
      metricRow({ source: "whoop", activeZoneMinutes: 45 }),
      metricRow({ source: "apple" }),
    ];
    expect(medianDayStrainBySource(rows)).toEqual({ google: dayStrain(60), whoop: dayStrain(45) });
  });

  it("weights zones 0.6 / 1.2 / 1.8 and clamps negatives", () => {
    expect(zoneLoad(10, 10, 10)).toBe(36);
    expect(zoneLoad(-5, 10, 0)).toBe(12);
  });

  it("prefers the weighted load and falls back to flat AZM", () => {
    expect(loadOf({ dayLoad: 40, activeZoneMinutes: 60 })).toBe(40);
    expect(loadOf({ dayLoad: null, activeZoneMinutes: 60 })).toBe(60);
    expect(loadOf({ dayLoad: null, activeZoneMinutes: null })).toBeNull();
  });

  it("is a concave 0–21 curve", () => {
    expect(strainScale(0)).toBe(0);
    expect(strainScale(300)).toBeLessThan(21);
    expect(strainScale(300) - strainScale(150)).toBeLessThan(strainScale(150) - strainScale(0));
  });
});

describe("rankPercentile", () => {
  it("maps first to 1, last to 0, solo to 1", () => {
    expect(rankPercentile(1, 1)).toBe(1);
    expect(rankPercentile(1, 5)).toBe(1);
    expect(rankPercentile(5, 5)).toBe(0);
    expect(rankPercentile(3, 5)).toBe(0.5);
  });
});

describe("windowStats", () => {
  it("summarises a week of rows", () => {
    const rows = dailyRows(7, "2026-09-07", (i) => ({
      steps: 8000,
      activeZoneMinutes: 30,
      dayLoad: i < 5 ? 40 : null,
      sleepMinutes: 450,
      hrvSdnn: 50,
    }));
    const s = windowStats(rows);
    expect(s.daysWithData).toBe(7);
    expect(s.totalAzm).toBe(210);
    // Two rows have no weighted load and fall back to AZM, so every day counts.
    expect(s.daysWithStrain).toBe(7);
    expect(s.avgDayStrain).toBeCloseTo((5 * dayStrain(40) + 2 * dayStrain(30)) / 7, 5);
    expect(s.avgHrv).toBe(50);
  });

  it("averages the same daily recovery the dashboard shows", () => {
    const rows = dailyRows(3, "2026-09-03", () => ({ hrvDailyRmssd: 60 }));
    const baseline = { ...EMPTY_BASELINE, hrv: 60 };
    const needs = nightlyNeeds(rows, baseline.sleepNeed);
    expect(dailyRecovery(rows[0], baseline, needs)).toBe(50);
    expect(windowStats(rows, baseline).avgRecovery).toBe(50);
    expect(windowStats(rows).avgRecovery).toBeNull();
  });
});
