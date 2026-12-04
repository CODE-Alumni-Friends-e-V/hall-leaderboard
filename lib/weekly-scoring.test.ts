import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailyMetricRow, User } from "@/db/schema";
import { dailyRows, metricRow, user } from "@/test/fixtures";
import { dailyScoresFor, DAILY_KEYS } from "./daily-boards";
import { lastNDates, shiftIso } from "./clock";
import { getLeaderboardData } from "./leaderboards";

const source = vi.hoisted(() => ({ users: [] as User[], allRows: [] as DailyMetricRow[] }));
vi.mock("./demo", () => ({
  demoMode: () => true,
  demoData: () => source,
}));

const end = "2026-09-21";
// The recent weeks differ from the older baseline. A single baseline for the
// whole week (the regression) changes both sleep and recovery averages.
function history(id: string, offset = 0) {
  return dailyRows(50, end, (i) => ({
    userId: id,
    sleepMinutes: i < 7 ? 300 + offset : i < 14 ? 550 - offset : 450,
    sleepEfficiency: i < 7 ? 80 : 95,
    hrvDailyRmssd: i < 7 ? 90 - offset : i < 14 ? 40 + offset : 60,
    restingHeartRate: i < 7 ? 48 + offset / 10 : 58,
    activeZoneMinutes: 30,
    dayLoad: i < 7 ? 50 : 35,
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(`${end}T12:00:00Z`), toFake: ["Date"] });
  source.users = [user({ id: "a", displayName: "Ada" }), user({ id: "b", displayName: "Bea" })];
  source.allRows = [...history("a"), ...history("b", 30)];
});
afterEach(() => vi.useRealTimers());

const mean = (values: (number | null)[]) => {
  const present = values.filter((v): v is number => v != null);
  return present.reduce((sum, value) => sum + value, 0) / present.length;
};

describe("weekly scores use the daily scoring contract", () => {
  it("matches the displayed day scores, including changing historical baselines", async () => {
    const result = (await getLeaderboardData())!;
    for (const key of DAILY_KEYS) {
      const board = result.week.boards.find((b) => b.key === key)!;
      for (const entry of board.entries) {
        const rows = source.allRows.filter((row) => row.userId === entry.userId);
        const daily = result.week.dates.map((date) => dailyScoresFor(rows, date)[key]);
        expect(result.week.series[entry.userId][key]).toEqual(daily);
        expect(entry.score).toBeCloseTo(mean(daily), 10);
      }
    }
  });

  it("derives previous ranks from the scores each day had, without later recalibration", async () => {
    const result = (await getLeaderboardData())!;
    const previousDates = lastNDates(7).map((date) => shiftIso(date, -7));
    for (const key of DAILY_KEYS) {
      const previous = source.users.map((member) => {
        const pastRows = source.allRows.filter((row) => row.userId === member.id && row.date <= "2026-09-14");
        return { id: member.id, score: mean(previousDates.map((date) => dailyScoresFor(pastRows, date)[key])) };
      }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
      for (const entry of result.week.boards.find((b) => b.key === key)!.entries) {
        const score = previous.find((p) => p.id === entry.userId)!.score;
        const expectedRank = previous.findIndex((p) => p.score === score) + 1;
        expect(entry.prevRank).toBe(expectedRank);
        expect(entry.delta).toBe(expectedRank - entry.rank);
      }
    }
  });

  it("does not rewrite the previous week's ranks when this week's baseline changes", async () => {
    source.allRows = source.users.flatMap((member) => dailyRows(50, end, (i) => ({
      userId: member.id,
      hrvDailyRmssd: member.id === "a" && i >= 7 && i < 14 ? 70 : 60,
    })));
    const previousRanks = async () => (await getLeaderboardData())!.week.boards
      .find((board) => board.key === "recovery")!.entries
      .map((entry) => [entry.userId, entry.prevRank]).sort();
    expect(await previousRanks()).toEqual([["a", 1], ["b", 2]]);
    source.allRows = source.allRows.map((row) => row.userId === "a" && row.date > "2026-09-14"
      ? { ...row, hrvDailyRmssd: 300 } : row);
    expect(await previousRanks()).toEqual([["a", 1], ["b", 2]]);
  });

  it("does not let future rows alter weekly scores or previous ranks", async () => {
    const before = (await getLeaderboardData())!.week;
    source.allRows.push(...dailyRows(30, "2026-10-21", () => ({
      userId: "a", sleepMinutes: 1000, sleepEfficiency: 20, hrvDailyRmssd: 2, restingHeartRate: 160, dayLoad: 300,
    })));
    expect((await getLeaderboardData())!.week).toEqual(before);
  });

  it("averages reported days, retains zero strain, and keeps the three-day strain minimum", async () => {
    source.users = [user({ id: "three" }), user({ id: "two" }), user({ id: "absent" })];
    source.allRows = [
      ...dailyRows(3, end, (i) => ({ userId: "three", dayLoad: 0, sleepMinutes: i === 0 ? 480 : null })),
      ...dailyRows(2, end, () => ({ userId: "two", dayLoad: 100 })),
      metricRow({ userId: "absent", date: end }),
    ];
    const result = (await getLeaderboardData())!;
    expect(result.week.boards.find((b) => b.key === "strain")!.entries.map((e) => [e.userId, e.score])).toEqual([["three", 0]]);
    expect(result.week.boards.find((b) => b.key === "sleep")!.entries.map((e) => [e.userId, e.score])).toEqual([["three", 100]]);
    expect(result.week.series.three.sleep).toEqual([null, null, null, null, null, null, 100]);
    expect(result.week.series.absent.sleep.every((score) => score === null)).toBe(true);
  });
});
