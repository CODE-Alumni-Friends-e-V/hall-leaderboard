import { describe, expect, it } from "vitest";
import { dailyRows, user } from "@/test/fixtures";
import { todayIso } from "./clock";
import { buildDailyEdition } from "./daily-boards";
import { ago, memberView, nameSourceLabel, pctDelta, series, shortDay } from "./me";

describe("memberView", () => {
  const today = todayIso();
  const rows = dailyRows(12, today, (i) => ({
    sleepMinutes: 430 - i, sleepEfficiency: 91, deepMinutes: 80, remMinutes: 90,
    hrvDailyRmssd: 60 + i, restingHeartRate: 52, breathingRate: 14,
    dayLoad: 45, activeZoneMinutes: 40 + i, steps: 9000 + 100 * i, vo2maxEstimate: 46,
  }));
  const me = user({ id: "u1" });

  it("shows the same daily scores as the public board even with extra history", () => {
    const history = dailyRows(36, today, (i) => ({
      userId: me.id, sleepMinutes: 400 + i * 3, sleepEfficiency: 85 + i % 10,
      hrvDailyRmssd: 40 + i, restingHeartRate: 50 + i % 6,
      dayLoad: 30 + i, activeZoneMinutes: 40 + i,
    }));
    const view = memberView(me, history, null);
    const edition = buildDailyEdition([me], new Map([[me.id, history]]), today);
    const score = (key: string) => edition.boards.find((b) => b.key === key)!.entries[0].score;
    expect(view.day).toMatchObject({ sleepScore: score("sleep"), recoveryPct: score("recovery"), strain: score("strain") });
  });

  it("derives the day card, the week's numbers, the trends and freshness from the rows", () => {
    const view = memberView(me, rows, null);
    expect(view.day).not.toBeNull();
    expect(view.day!.sleepScore).toBeGreaterThan(0);
    expect(view.day!.recoveryPct).not.toBeNull();
    expect(view.day!.strain).toBeGreaterThan(0);
    expect(view.day!.sleepNeedTonight).toBeGreaterThan(400);
    expect(view.numbers.map((n) => n.label)).toEqual(["Steps a day", "Sleep a night", "Zone minutes", "Resting heart rate", "VO₂ max"]);
    expect(view.trends.map((t) => t.values.length)).toEqual([30, 30, 30, 30, 30]);
    expect(view.newestDay).toBe(today);
    expect(view.staleDays).toBeNull();
    expect(view.standings).toEqual([]);
  });

  it("has no day card and no numbers without rows", () => {
    const view = memberView(me, [], null);
    expect(view.day).toBeNull();
    expect(view.numbers).toEqual([]);
    expect(view.newestDay).toBeNull();
  });
});

describe("helpers", () => {
  it("pctDelta rounds and refuses to divide by nothing", () => {
    expect(pctDelta(110, 100)).toBe(10);
    expect(pctDelta(95, 100)).toBe(-5);
    expect(pctDelta(null, 100)).toBeNull();
    expect(pctDelta(5, 0)).toBeNull();
  });

  it("series is dense with gaps for missing days", () => {
    const rows = dailyRows(2, todayIso(), (i) => ({ steps: 100 + i }));
    const s = series(rows, 4, (r) => r.steps);
    expect(s).toEqual([null, null, 101, 100]);
  });

  it("formats relative and civil times", () => {
    const now = Date.parse("2026-09-04T12:00:00Z");
    expect(ago(new Date(now - 20_000), now)).toBe("just now");
    expect(ago(new Date(now - 5 * 60_000), now)).toBe("5 min ago");
    expect(ago(new Date(now - 3 * 3_600_000), now)).toBe("3 h ago");
    expect(ago(new Date(now - 2 * 86_400_000), now)).toBe("2 d ago");
    expect(shortDay("2026-09-04")).toBe("Fri 4 Sept");
    expect(shortDay(null)).toBe("");
  });

  it("names where a member's name came from", () => {
    expect(nameSourceLabel(true, [])).toBe("your CODE account");
    expect(nameSourceLabel(false, [{ provider: "whoop" }])).toBe("WHOOP");
    expect(nameSourceLabel(false, [])).toBe("your device");
  });
});
