import { describe, expect, it } from "vitest";
import { ADULT_SLEEP_NEED, baselineOf, EMPTY_BASELINE, memberBaselines, sleepNeedFrom } from "./baselines";
import { dailyRows, metricRow } from "@/test/fixtures";

describe("sleepNeedFrom", () => {
  it("anchors on the adult norm, pulls 40% toward the person, clamps 7.5–9.5 h", () => {
    expect(sleepNeedFrom([])).toBe(ADULT_SLEEP_NEED);
    expect(sleepNeedFrom([300, 300])).toBe(ADULT_SLEEP_NEED); // under three nights
    expect(sleepNeedFrom([300, 300, 300])).toBe(450); // 288 + 120 = 408 → floor
    expect(sleepNeedFrom([480, 480, 480])).toBe(480);
    expect(sleepNeedFrom([720, 720, 720])).toBe(570); // 288 + 288 = 576 → ceiling
  });
});

describe("baselineOf", () => {
  it("needs three readings per signal and falls back to SDNN for Apple", () => {
    const two = dailyRows(2, "2026-09-02", () => ({ sleepEfficiency: 90, hrvSdnn: 50, restingHeartRate: 55 }));
    expect(baselineOf(two)).toEqual(EMPTY_BASELINE);

    const three = dailyRows(3, "2026-09-03", (i) => ({
      sleepEfficiency: 88 + i,
      hrvSdnn: 50,
      restingHeartRate: 54 + i,
      sleepMinutes: 480,
    }));
    expect(baselineOf(three)).toEqual({ efficiency: 89, hrv: 50, restingHr: 55, sleepNeed: 480 });
  });

  it("prefers RMSSD when a row has both", () => {
    const rows = dailyRows(3, "2026-09-03", () => ({ hrvDailyRmssd: 60, hrvSdnn: 90 }));
    expect(baselineOf(rows).hrv).toBe(60);
  });
});

describe("memberBaselines", () => {
  it("groups by member", () => {
    const rows = [
      ...dailyRows(3, "2026-09-03", () => ({ userId: "a", restingHeartRate: 50 })),
      ...dailyRows(3, "2026-09-03", () => ({ userId: "b", restingHeartRate: 70 })),
      metricRow({ userId: "c" }),
    ];
    const m = memberBaselines(rows);
    expect(m.get("a")!.restingHr).toBe(50);
    expect(m.get("b")!.restingHr).toBe(70);
    expect(m.get("c")).toEqual(EMPTY_BASELINE);
  });
});
