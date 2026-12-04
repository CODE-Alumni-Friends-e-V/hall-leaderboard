import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  records: {} as Record<string, unknown[]>,
  params: [] as Record<string, string>[],
}));
vi.mock("@/lib/whoop", async (orig) => ({
  ...(await orig<typeof import("@/lib/whoop")>()),
  whoopCollect: async (_t: string, path: string, params: Record<string, string>) => {
    api.params.push(params);
    return api.records[path] ?? [];
  },
}));

import { SCOPE } from "@/lib/whoop";
import { cycleDay, fetchWhoopDaily, normalizeHrv, strainToAzm } from "./whoop";

const DATES = ["2026-09-21", "2026-09-22", "2026-09-23"];
const BERLIN = "+02:00";
const HOUR = 3_600_000;

beforeEach(() => {
  api.records = {};
  api.params.length = 0;
});

describe("normalizeHrv", () => {
  it("passes milliseconds through and scales seconds up", () => {
    expect(normalizeHrv(64)).toBe(64);
    expect(normalizeHrv(0.0709)).toBeCloseTo(70.9, 5);
  });

  it("refuses values outside every plausible unit", () => {
    expect(() => normalizeHrv(0)).toThrow(/plausible/);
    expect(() => normalizeHrv(400)).toThrow(/plausible/);
    expect(() => normalizeHrv(2)).toThrow(/plausible/);
  });
});

describe("strainToAzm", () => {
  it("inverts the day curve monotonically and stays finite at the top", () => {
    expect(strainToAzm(0)).toBe(0);
    expect(strainToAzm(10)).toBeGreaterThan(strainToAzm(5));
    expect(Number.isFinite(strainToAzm(21))).toBe(true);
    expect(strainToAzm(-3)).toBe(0);
  });
});

describe("cycleDay", () => {
  it("uses the wake-up date of the cycle's sleep when there is one", () => {
    expect(cycleDay("2026-09-22T21:10:00.000Z", BERLIN, "2026-09-23")).toBe("2026-09-23");
  });

  it("without it, rolls an evening bedtime into the next day and keeps an after-midnight one", () => {
    expect(cycleDay("2026-09-22T21:10:00.000Z", BERLIN)).toBe("2026-09-23"); // 23:10 local
    expect(cycleDay("2026-09-22T23:30:00.000Z", BERLIN)).toBe("2026-09-23"); // 01:30 local
    expect(cycleDay("2026-09-22T09:00:00.000Z", BERLIN)).toBe("2026-09-22"); // 11:00 local
  });
});

describe("fetchWhoopDaily", () => {
  const sleep = (cycleId: number, end: string, extra: object = {}) => ({
    cycle_id: cycleId, nap: false, score_state: "SCORED", end, timezone_offset: BERLIN,
    score: { stage_summary: { total_in_bed_time_milli: 7 * HOUR, total_awake_time_milli: 0.5 * HOUR } },
    ...extra,
  });
  const cycle = (id: number, start: string, strain: number) => ({
    id, start, timezone_offset: BERLIN, score_state: "SCORED", score: { strain },
  });
  const recovery = (cycleId: number, score: number) => ({
    cycle_id: cycleId, score_state: "SCORED", score: { recovery_score: score, resting_heart_rate: 55, hrv_rmssd_milli: 60 },
  });

  it("files a cycle that began the evening before under the morning its member woke up", async () => {
    api.records["/activity/sleep"] = [
      sleep(3, "2026-09-23T05:10:00.000Z"), // woke 07:10 on the 23rd
      sleep(3, "2026-09-23T13:00:00.000Z", { nap: true }),
      sleep(2, "2026-09-22T05:00:00.000Z"),
    ];
    api.records["/cycle"] = [
      cycle(3, "2026-09-22T21:10:00.000Z", 9.4), // asleep 23:10 on the 22nd, still open
      cycle(2, "2026-09-21T20:30:00.000Z", 12.2),
    ];
    api.records["/recovery"] = [recovery(3, 51), recovery(2, 80)];

    const { perDate, errors } = await fetchWhoopDaily("t", [], DATES);
    expect(errors).toEqual([]);
    expect(perDate.get("2026-09-23")).toMatchObject({ strainNative: 9.4, recoveryNative: 51, sleepMinutes: 390 });
    expect(perDate.get("2026-09-22")).toMatchObject({ strainNative: 12.2, recoveryNative: 80, sleepMinutes: 390 });
    expect(perDate.get("2026-09-21")).toBeUndefined();
  });

  it("asks WHOOP from a day before the first date, so that date's cycle is in reach", async () => {
    await fetchWhoopDaily("t", [], DATES);
    expect(api.params.map((p) => p.start)).toEqual(Array(3).fill("2026-09-20T00:00:00.000Z"));
  });

  it("dates cycles by bedtime when the sleep scope was declined, the later of two cycles holding the day", async () => {
    api.records["/cycle"] = [
      cycle(5, "2026-09-22T23:30:00.000Z", 8), // 01:30 on the 23rd
      cycle(4, "2026-09-22T20:00:00.000Z", 0.4), // 22:00 on the 22nd, a night WHOOP split in two
      cycle(3, "2026-09-21T21:00:00.000Z", 11), // 23:00 on the 21st
    ];
    const { perDate } = await fetchWhoopDaily("t", [SCOPE.cycles], DATES);
    expect(perDate.get("2026-09-23")?.strainNative).toBe(8);
    expect(perDate.get("2026-09-22")?.strainNative).toBe(11);
  });
});
