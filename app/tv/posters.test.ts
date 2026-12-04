import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLeaderboardData, type LeaderboardData } from "@/lib/leaderboards";
import { buildPosters, MAX_ROWS, RECAP_ROWS_PER_PAGE, titleOf } from "./posters";

const FROZEN = new Date("2026-09-20T12:00:00Z");

describe("buildPosters", () => {
  let data: LeaderboardData;

  beforeEach(async () => {
    vi.useFakeTimers({ now: FROZEN, toFake: ["Date"] });
    vi.stubEnv("DEMO_MODE", "1");
    data = (await getLeaderboardData())!;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("leads with today, then a dated recap, the week and the long view", () => {
    const ids = buildPosters(data).map((p) => p.id);
    expect(data.boards.find((b) => b.key === "health")!.entries.length).toBeGreaterThan(0);
    expect(ids).toEqual([
      "today:sleep",
      "today:recovery",
      "today:strain",
      "yesterday",
      "week:strain",
      "week:sleep",
      "week:recovery",
      "board:health",
    ]);
  });

  it("has Fitness as the only long-term slide, with no body-age slide", () => {
    const posters = buildPosters(data);
    expect(posters.filter((p) => p.id.startsWith("board:")).map((p) => p.id)).toEqual(["board:health"]);
    expect(posters.find((p) => p.id === "board:health")).toMatchObject({
      title: "Fitness",
      lead: expect.stringMatching(/ (is the fittest|shares the lead)$/),
      coverage: `${data.boards.find((b) => b.key === "health")!.entries.length} members have a fitness reading`,
    });
    const text = posters.flatMap((p) => (p.kind === "poster" ? [p.title, p.lead, p.caption, p.coverage ?? ""] : [])).join(" ");
    expect(text).not.toMatch(/age defied|younger|birthday|body age/i);
  });

  it("titles every slide from the one vocabulary", () => {
    const titles = buildPosters(data).map(titleOf);
    expect(titles.slice(0, 7)).toEqual([
      "Sleep",
      "Recovery",
      "Strain",
      "Yesterday",
      "Strain",
      "Sleep",
      "Recovery",
    ]);
    expect(titles.join(" ")).not.toMatch(/battery|crown|honour|championship/i);
  });

  it("skips an empty long-term board and shrinks the count", () => {
    const without = { ...data, boards: data.boards.map((b) => (b.key === "health" ? { ...b, entries: [] } : b)) };
    const ids = buildPosters(without).map((p) => p.id);
    expect(ids).not.toContain("board:health");
    expect(ids.length).toBe(buildPosters(data).length - 1);
  });

  it("welcomes a newcomer only once they have numbers behind their name", () => {
    const [person] = data.boards[0].entries;
    const newcomer = { ...person, boardsLanded: 0, boardsTotal: 4 };
    expect(buildPosters({ ...data, newcomers: [newcomer] })[0].kind).toBe("poster");
    const landed = buildPosters({ ...data, newcomers: [{ ...newcomer, boardsLanded: 2 }] });
    expect(landed[0]).toMatchObject({ kind: "welcome", id: "welcome" });
    expect(titleOf(landed[0])).toBe("Welcome");
    expect(landed.length).toBe(buildPosters(data).length + 1);
  });

  it("carries values and units from the board contract, never a unit inside a value", () => {
    for (const p of buildPosters(data)) {
      if (p.kind !== "poster") continue;
      expect(p.value).not.toMatch(/\s[a-z]+$/i);
      for (const r of p.rows) expect(r.value).not.toMatch(/\s[a-z]+$/i);
      expect(p.rows.length).toBeLessThanOrEqual(MAX_ROWS);
    }
  });

  it("labels every score slide's timeframe and keeps yesterday out of today's slides", () => {
    const posters = buildPosters(data);
    for (const p of posters.filter((p) => p.id.startsWith("today:"))) {
      expect(p).toMatchObject({ period: { label: "Today", detail: "Sunday 20 September", live: true }, showMovement: false });
    }
    for (const p of posters.filter((p) => p.id.startsWith("week:"))) {
      expect(p).toMatchObject({ period: { label: "This week" }, showMovement: true });
    }
    expect(posters.find((p) => p.id === "yesterday")).toMatchObject({
      kind: "recap",
      edition: { date: "2026-09-19", dateLabel: "Saturday 19 September" },
    });
    expect(posters.filter((p) => p.kind === "poster").every((p) => p.kind === "poster" && Boolean(p.period?.label))).toBe(true);
  });

  it("keeps a dated empty today slide instead of substituting weekly scores", () => {
    const empty = { ...data, daily: { ...data.daily, today: { ...data.daily.today, boards: data.daily.today.boards.map((b) => ({ ...b, entries: [] })) } } };
    for (const p of buildPosters(empty).filter((p) => p.id.startsWith("today:"))) {
      expect(p).toMatchObject({ value: "—", rows: [], period: { label: "Today" } });
    }
  });

  it("rotates through every yesterday result when the standings need multiple pages", () => {
    const board = data.daily.yesterday.boards[0];
    const entries = Array.from({ length: 14 }, (_, i) => ({ ...board.entries[0], userId: `member-${i}`, displayName: `Member ${i}`, rank: i + 1 }));
    const yesterday = { ...data.daily.yesterday, boards: [{ ...board, entries }, ...data.daily.yesterday.boards.slice(1)] };
    const recaps = buildPosters({ ...data, daily: { ...data.daily, yesterday } }).filter((p) => p.kind === "recap");
    expect(recaps.map((p) => [p.id, p.pageIndex, p.pageCount])).toEqual([["yesterday", 0, 3], ["yesterday:2", 1, 3], ["yesterday:3", 2, 3]]);
    const shown = recaps.flatMap((p) => p.edition.boards[0].entries.slice(p.pageIndex * RECAP_ROWS_PER_PAGE, (p.pageIndex + 1) * RECAP_ROWS_PER_PAGE));
    expect(shown.map((entry) => [entry.userId, entry.rank])).toEqual(entries.map((entry) => [entry.userId, entry.rank]));
  });

  it("stays the same size with two hundred members", () => {
    const blowUp = (board: LeaderboardData["boards"][number]) => ({
      ...board,
      entries: Array.from({ length: 200 }, (_, i) => ({ ...board.entries[0], userId: `m${i}`, displayName: `Member ${i}`, rank: i + 1 })),
    });
    const crowded: LeaderboardData = {
      ...data,
      boards: data.boards.map(blowUp),
      week: { ...data.week, boards: data.week.boards.map(blowUp) },
      daily: {
        today: { ...data.daily.today, memberCount: 200, boards: data.daily.today.boards.map(blowUp) },
        yesterday: { ...data.daily.yesterday, memberCount: 200, boards: data.daily.yesterday.boards.map(blowUp) },
      },
    };
    const posters = buildPosters(crowded);
    for (const p of posters) {
      if (p.kind !== "poster") continue;
      expect(p.rows).toHaveLength(MAX_ROWS);
    }
  });
});
