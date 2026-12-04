import { describe, expect, it } from "vitest";
import { dailyRows, metricRow, user } from "@/test/fixtures";
import { buildDailyEdition, rowsInWindow } from "./daily-boards";
import { dayStrain } from "./scores";

const date = "2026-09-07";

describe("daily editions", () => {
  it("uses only the selected day and keeps missing members out of the ranking", () => {
    const users = [user({ id: "today" }), user({ id: "old" })];
    const rows = new Map([
      ["today", [metricRow({ userId: "today", date, dayLoad: 10 }), metricRow({ userId: "today", date: "2026-09-06", dayLoad: 500 })]],
      ["old", [metricRow({ userId: "old", date: "2026-09-06", dayLoad: 500 })]],
    ]);
    const edition = buildDailyEdition(users, rows, date);
    expect(edition).toMatchObject({ date, dateLabel: "Monday 7 September", memberCount: 2, reportedCount: 1 });
    const strain = edition.boards.find((b) => b.key === "strain")!;
    expect(strain.entries).toHaveLength(1);
    expect(strain.entries[0]).toMatchObject({ userId: "today", score: dayStrain(10), rank: 1, delta: null, selfDetail: null });
    expect(buildDailyEdition(users, rows, "2026-09-06").boards.find((b) => b.key === "strain")!.entries).toHaveLength(2);
  });

  it("treats zero activity as a score and absent activity as unknown", () => {
    const users = [user({ id: "zero" }), user({ id: "missing" })];
    const edition = buildDailyEdition(users, new Map([
      ["zero", [metricRow({ date, dayLoad: 0 })]],
      ["missing", [metricRow({ date, sleepMinutes: 480 })]],
    ]), date);
    expect(edition.boards.find((b) => b.key === "strain")!.entries.map((e) => [e.userId, e.score])).toEqual([["zero", 0]]);
    expect(edition.boards.find((b) => b.key === "sleep")!.entries.map((e) => e.userId)).toEqual(["missing"]);
  });

  it("keeps ties tied, with a deterministic name order", () => {
    const users = [user({ id: "b", displayName: "Bea" }), user({ id: "a", displayName: "Ada" }), user({ id: "c", displayName: "Cam" })];
    const rows = new Map(users.map((u) => [u.id, [metricRow({ date, dayLoad: u.id === "c" ? 1 : 10 })]]));
    const entries = buildDailyEdition(users, rows, date).boards.find((b) => b.key === "strain")!.entries;
    expect(entries.map((e) => [e.displayName, e.rank])).toEqual([["Ada", 1], ["Bea", 1], ["Cam", 3]]);
  });

  it("never lets future data recalibrate an older day's scores", () => {
    const member = user();
    const history = dailyRows(30, date, () => ({ sleepMinutes: 460, sleepEfficiency: 90, restingHeartRate: 55, hrvDailyRmssd: 60, dayLoad: 35 }));
    const before = buildDailyEdition([member], new Map([[member.id, history]]), date);
    const after = buildDailyEdition([member], new Map([[member.id, [...history, metricRow({ date: "2026-09-08", sleepMinutes: 100, hrvDailyRmssd: 2, restingHeartRate: 150 })]]]), date);
    expect(after).toEqual(before);
  });

  it("does not emit people outside the caller's visible member list or raw health details", () => {
    const edition = buildDailyEdition([user()], new Map([
      ["u1", [metricRow({ date, hrvDailyRmssd: 50, restingHeartRate: 55, sleepMinutes: 480 })]],
      ["hidden", [metricRow({ date, dayLoad: 500 })]],
    ]), date);
    const serialized = JSON.stringify(edition);
    for (const privateField of ["hidden", "hrvDailyRmssd", "restingHeartRate", "sleepMinutes", "syncedAt"]) expect(serialized).not.toContain(privateField);
  });

  it("keeps all three boards and a date when no daily data is available", () => {
    const edition = buildDailyEdition([user()], new Map(), date);
    expect(edition.boards.map((b) => [b.key, b.entries.length])).toEqual([["sleep", 0], ["recovery", 0], ["strain", 0]]);
    expect(edition.reportedCount).toBe(0);
  });
});

describe("rolling window boundaries", () => {
  it("includes exactly seven dates, with no overlap or future date", () => {
    const rows = dailyRows(15, "2026-09-08", () => ({}));
    expect(rowsInWindow(rows, date).map((r) => r.date)).toEqual(["2026-09-07", "2026-09-06", "2026-09-05", "2026-09-04", "2026-09-03", "2026-09-02", "2026-09-01"]);
    const current = rowsInWindow(rows, date);
    const previous = rowsInWindow(rows, "2026-08-31");
    expect(previous).toHaveLength(7);
    expect(previous.some((r) => current.includes(r))).toBe(false);
  });
});
