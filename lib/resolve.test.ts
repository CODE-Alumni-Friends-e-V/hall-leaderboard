import { describe, expect, it } from "vitest";
import { prioritiesFor, resolveByUser, resolveRows, sourcePriority } from "./resolve";
import { metricRow } from "@/test/fixtures";

describe("sourcePriority", () => {
  it("orders primary, then connected, then the default backstop", () => {
    expect(sourcePriority(null, [])).toEqual(["whoop", "google", "apple"]);
    expect(sourcePriority("apple", ["google"])).toEqual(["apple", "google", "whoop"]);
    expect(sourcePriority("google", ["google", "whoop"])).toEqual(["google", "whoop", "apple"]);
  });
});

describe("resolveRows", () => {
  it("returns a lone row untouched", () => {
    const row = metricRow({ steps: 1 });
    expect(resolveRows([row], ["google"])[0]).toBe(row);
  });

  it("takes each metric from the highest-ranked source that has it, and sleep as a unit", () => {
    const whoop = metricRow({
      source: "whoop",
      steps: null,
      sleepMinutes: 400,
      deepMinutes: 50,
      remMinutes: null,
      sleepEfficiency: null,
      restingHeartRate: 52,
      syncedAt: new Date("2026-09-01T08:00:00Z"),
    });
    const google = metricRow({
      source: "google",
      steps: 1000,
      sleepMinutes: 420,
      deepMinutes: null,
      remMinutes: 90,
      sleepEfficiency: 95,
      restingHeartRate: 60,
      syncedAt: new Date("2026-09-01T09:00:00Z"),
    });
    const [r] = resolveRows([google, whoop], ["whoop", "google"]);
    expect(r.steps).toBe(1000);
    expect(r.restingHeartRate).toBe(52);
    // Sleep travels together: WHOOP wins duration, so its (null) REM and
    // efficiency come along rather than Google's.
    expect(r.sleepMinutes).toBe(400);
    expect(r.deepMinutes).toBe(50);
    expect(r.remMinutes).toBeNull();
    expect(r.sleepEfficiency).toBeNull();
    expect(r.syncedAt.toISOString()).toBe("2026-09-01T09:00:00.000Z");
  });

  it("sorts the result by date", () => {
    const rows = [metricRow({ date: "2026-09-03" }), metricRow({ date: "2026-09-01" })];
    expect(resolveRows(rows, ["google"]).map((r) => r.date)).toEqual(["2026-09-01", "2026-09-03"]);
  });
});

describe("prioritiesFor and resolveByUser", () => {
  it("ranks connected providers by connection order per user", () => {
    const priorities = prioritiesFor(
      [{ id: "u1", primarySource: null }],
      [
        { userId: "u1", provider: "google", createdAt: new Date("2026-02-01") },
        { userId: "u1", provider: "whoop", createdAt: new Date("2026-01-01") },
      ],
    );
    expect(priorities.get("u1")).toEqual(["whoop", "google", "apple"]);
  });

  it("groups rows by user and applies the default order to unknown users", () => {
    const rows = [
      metricRow({ userId: "u1", source: "google", steps: 1 }),
      metricRow({ userId: "u2", source: "google", steps: 2 }),
      metricRow({ userId: "u2", source: "whoop", steps: 3 }),
    ];
    const byUser = resolveByUser(rows, new Map());
    expect(byUser.get("u1")![0].steps).toBe(1);
    expect(byUser.get("u2")![0].steps).toBe(3); // default order prefers WHOOP
  });
});
