import { describe, expect, it } from "vitest";
import {
  hashToken,
  localDayOf,
  MAX_DAYS_PER_POST,
  MAX_HAE_POINTS,
  newPairCode,
  newToken,
  parseAppleDays,
  readPayload,
} from "./apple";

const today = new Date("2026-09-04T12:00:00Z");

describe("localDayOf", () => {
  it("keeps the written calendar day whatever the suffix", () => {
    expect(localDayOf("2026-08-08")).toBe("2026-08-08");
    expect(localDayOf("2026-08-08 23:30:00 +0200")).toBe("2026-08-08");
    expect(localDayOf("2026-08-08T23:30:00-05:00")).toBe("2026-08-08");
    expect(localDayOf("2026-08-08T23:30:00Z")).toBe("2026-08-08");
  });

  it("returns null for garbage", () => {
    expect(localDayOf("not a date")).toBeNull();
  });
});

describe("readPayload", () => {
  it("accepts an array, a {days} wrapper, and a bare object for today", () => {
    expect(readPayload([{ date: "2026-09-01", sleep: 420 }], today).days).toMatchObject([
      { date: "2026-09-01", sleepMinutes: 420 },
    ]);
    expect(readPayload({ days: [{ date: "2026-09-01", hrv: 45 }] }, today).days).toMatchObject([
      { date: "2026-09-01", hrvSdnn: 45 },
    ]);
    expect(readPayload({ sleep: 420, hrv: 45, rhr: 55 }, today)).toMatchObject({
      days: [{ date: "2026-09-04", sleepMinutes: 420, hrvSdnn: 45, restingHeartRate: 55 }],
      warnings: [],
    });
  });

  it("reads a Health Auto Export body per day, attributing sleep to the wake-up day", () => {
    const { days } = readPayload(
      {
        data: {
          metrics: [
            { name: "step_count", data: [{ date: "2026-09-01 00:00:00 +0200", qty: 9100 }] },
            {
              name: "sleep_analysis",
              data: [{ sleepEnd: "2026-09-02 07:10:00 +0200", asleep: 7.5, inBed: 8, deep: 1.2, rem: 1.5 }],
            },
            { name: "unknown_metric", data: [{ date: "2026-09-01", qty: 1 }] },
          ],
        },
      },
      today,
    );
    expect(days).toHaveLength(2);
    expect(days[0]).toMatchObject({ date: "2026-09-01", steps: 9100 });
    expect(days[1]).toMatchObject({
      date: "2026-09-02",
      sleepMinutes: 450,
      deepMinutes: 72,
      remMinutes: 90,
      sleepEfficiency: 93.8,
    });
  });

  it("reads at most the day limit from an array and says so", () => {
    const { days, warnings } = readPayload(
      Array.from({ length: MAX_DAYS_PER_POST + 5 }, (_, i) => ({ date: "2026-09-01", steps: i })),
      today,
    );
    expect(days).toHaveLength(MAX_DAYS_PER_POST);
    expect(warnings).toEqual([`only the first ${MAX_DAYS_PER_POST} days were read`]);
  });

  it("stops reading a Health Auto Export payload after the point cap", () => {
    const points = Array.from({ length: MAX_HAE_POINTS + 500 }, (_, i) => ({ date: `2026-09-0${(i % 3) + 1}`, qty: i }));
    const { days, warnings } = readPayload({ data: { metrics: [{ name: "step_count", data: points }] } }, today);
    expect(days.map((d) => d.date).sort()).toEqual(["2026-09-01", "2026-09-02", "2026-09-03"]);
    expect(warnings).toEqual([`stopped after ${MAX_HAE_POINTS} data points`]);
  });

  it("rejects bodies it cannot read", () => {
    expect(() => readPayload({}, today)).toThrow(/Unrecognised body/);
    expect(() => readPayload(5, today)).toThrow();
    expect(() => readPayload("sleep", today)).toThrow();
    expect(() => readPayload(null, today)).toThrow();
  });
});

describe("parseAppleDays", () => {
  it("drops out-of-range values with a warning and keeps the rest", () => {
    const { perDate, warnings } = parseAppleDays(
      [{ date: "2026-09-01", restingHeartRate: 300, steps: 5000 }],
      today,
    );
    expect(perDate.get("2026-09-01")).toMatchObject({ steps: 5000, restingHeartRate: null });
    expect(warnings.some((w) => w.includes("restingHeartRate=300"))).toBe(true);
  });

  it("ignores future days and days older than ninety days", () => {
    const { perDate, warnings } = parseAppleDays(
      [
        { date: "2026-09-05", steps: 1 },
        { date: "2026-05-01", steps: 1 },
        { date: "2026-09-01", steps: 1 },
      ],
      today,
    );
    expect([...perDate.keys()]).toEqual(["2026-09-01"]);
    expect(warnings.filter((w) => /future|older/.test(w))).toHaveLength(2);
  });

  it("nulls stage minutes that exceed the night", () => {
    const { perDate, warnings } = parseAppleDays(
      [{ date: "2026-09-01", sleepMinutes: 400, deepMinutes: 500, remMinutes: 90 }],
      today,
    );
    expect(perDate.get("2026-09-01")).toMatchObject({ sleepMinutes: 400, deepMinutes: null, remMinutes: 90 });
    expect(warnings.some((w) => w.includes("deep sleep exceeded"))).toBe(true);
  });

  it("reads numeric strings, converts exercise minutes, and keeps SDNN out of the RMSSD column", () => {
    // Aliases are applied by readPayload, not here, so the canonical names are used.
    const { perDate } = parseAppleDays(
      [{ date: "2026-09-01", sleepMinutes: "420", exerciseMinutes: 44, hrvSdnn: 46 }],
      today,
    );
    const m = perDate.get("2026-09-01")!;
    expect(m.sleepMinutes).toBe(420);
    expect(m.activeZoneMinutes).toBe(62);
    expect(m.dayLoad).toBe(62);
    expect(m.hrvSdnn).toBe(46);
    expect(m.hrvDailyRmssd).toBeUndefined();
  });

  it("caps a post at the maximum number of days and says so", () => {
    const days = Array.from({ length: MAX_DAYS_PER_POST + 10 }, (_, i) => ({
      date: `2026-08-${String((i % 28) + 1).padStart(2, "0")}`,
      steps: 1,
    }));
    const { warnings } = parseAppleDays(days, today);
    expect(warnings.at(-1)).toContain(`first ${MAX_DAYS_PER_POST} days`);
  });

  it("warns about entries with nothing usable or no date", () => {
    const { perDate, warnings } = parseAppleDays([{ steps: 1 }, { date: "2026-09-01" }], today);
    expect(perDate.size).toBe(0);
    expect(warnings).toHaveLength(2);
  });
});

describe("pairing credentials", () => {
  it("mints codes from the unambiguous alphabet and long random tokens", () => {
    expect(newPairCode()).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(newToken()).toHaveLength(43);
    expect(hashToken("abc")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("abc")).toBe(hashToken("abc"));
  });
});
