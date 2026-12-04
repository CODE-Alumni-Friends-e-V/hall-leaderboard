import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatEntry } from "./boards";
import { demoData } from "./demo";
import { getLeaderboardData, memberJoinedAt, stalenessByUser } from "./leaderboards";
import { metricRow } from "@/test/fixtures";

/**
 * Demo data is generated relative to "now", so the clock is frozen: the
 * snapshot below captures formatting and ranking. Daily-score agreement is
 * checked separately with changing baselines in weekly-scoring.test.ts.
 */
const FROZEN = new Date("2026-09-04T12:00:00Z");

describe("getLeaderboardData in demo mode", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: FROZEN, toFake: ["Date"] });
    vi.stubEnv("DEMO_MODE", "1");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("returns the four boards in order with contiguous ranks and consistent deltas", async () => {
    const data = (await getLeaderboardData())!;
    expect(data.demo).toBe(true);
    expect(data.boards.map((b) => b.key)).toEqual(["strain", "sleep", "recovery", "health"]);
    for (const board of data.boards) {
      expect(board.entries.map((e) => e.rank)).toEqual(board.entries.map((_, i) => i + 1));
      for (const e of board.entries) {
        if (e.prevRank != null) expect(e.delta).toBe(e.prevRank - e.rank);
        expect(e.userId).toMatch(/^demo-/);
      }
    }
    for (const e of data.boards.flatMap((b) => b.entries)) {
      expect(e.value).not.toBe("");
      expect(e.unit).toBe("");
      expect(e.ringPct).toBeGreaterThanOrEqual(0);
      expect(e.ringPct).toBeLessThanOrEqual(100);
    }
    expect(data.newcomers).toEqual([]);
  });

  it("carries the rolling week as the three daily pillars with a dated window", async () => {
    const data = (await getLeaderboardData())!;
    expect(data.week.boards.map((b) => b.key)).toEqual(["strain", "sleep", "recovery"]);
    expect(data.week.end).toBe("2026-09-04");
    expect(data.week.start).toBe("2026-08-29");
    expect(data.week.dates).toHaveLength(7);
    expect(data.week.dates[0]).toBe(data.week.start);
    expect(data.week.dates[6]).toBe(data.week.end);
    // The series covers every member, seven days deep, for the TV's week slide.
    for (const board of data.week.boards) {
      for (const entry of board.entries) {
        expect(data.week.series[entry.userId].sleep).toHaveLength(7);
        expect(data.week.series[entry.userId].strain).toHaveLength(7);
        expect(data.week.series[entry.userId].recovery).toHaveLength(7);
      }
    }
  });

  it("keeps board formatting and ranking deterministic", async () => {
    const data = (await getLeaderboardData())!;
    const stable = data.boards
      .filter((b) => b.key !== "recovery")
      .map((b) => ({
        key: b.key,
        entries: b.entries.map((e) => [e.displayName, e.rank, formatEntry(e), e.delta]),
      }));
    expect(stable).toMatchSnapshot();
  });

  it("marks the viewer's own rows only", async () => {
    const data = (await getLeaderboardData("demo-1"))!;
    for (const board of data.boards) {
      for (const e of board.entries) {
        if (e.userId !== "demo-1") expect(e.selfDetail).toBeNull();
      }
    }
  });
});

describe("memberJoinedAt", () => {
  beforeEach(() => vi.stubEnv("DEMO_MODE", "1"));
  afterEach(() => vi.unstubAllEnvs());

  it("reads the join date from the rows the boards hold, and has none for a stranger", async () => {
    const [member] = demoData().users;
    expect(await memberJoinedAt(member.id)).toEqual(member.createdAt);
    expect(await memberJoinedAt("nobody")).toBeNull();
  });
});

describe("stalenessByUser", () => {
  it("flags members whose newest day is two or more days old", () => {
    const today = new Date("2026-09-04T12:00:00Z");
    const rows = [
      metricRow({ userId: "fresh", date: "2026-09-03" }),
      metricRow({ userId: "stale", date: "2026-09-01" }),
      metricRow({ userId: "stale", date: "2026-08-30" }),
    ];
    const stale = stalenessByUser(rows, today);
    expect(stale.get("fresh")).toBeUndefined();
    expect(stale.get("stale")).toBe(3);
  });
});
