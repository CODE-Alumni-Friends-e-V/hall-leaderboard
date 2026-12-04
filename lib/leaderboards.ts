import { gte } from "drizzle-orm";
import { db, schema } from "@/db";
import { databaseConfigured } from "@/db/binding";
import type { DailyMetricRow, Identity, User } from "@/db/schema";
import { prioritiesFor, resolveByUser } from "./resolve";
import { EMPTY_BASELINE, memberBaselines, type MemberBaseline } from "./baselines";
import { BOARD_META, ringPctOf, type Board, type BoardEntry, type BoardKey, type Person } from "./boards";
import { isoDaysAgo, lastNDates, shiftIso, todayIso } from "./clock";
import { buildDailyEdition, DAILY_KEYS, dailySeries, rowsInWindow, type DailyEdition, type DailyKey } from "./daily-boards";
import { demoData, demoMode } from "./demo";
import { visibleTo } from "./members";
import { MEMO_TTL_MS, memoTtl } from "./memo";
import { publicNames } from "./names";
import { engineTrends, healthScores, windowStats } from "./scores";
import { meanOf, present } from "./stats";

export type { Board, BoardEntry, BoardKey, Person } from "./boards";

/** Below this a gap is just "this morning's data has not landed yet". */
export const STALE_AFTER_DAYS = 2;

/**
 * How far behind each member's newest data is.
 *
 * Deliberately measured on the newest DAY of data, not the last sync attempt. A
 * sync that runs, succeeds and returns nothing new still updates its own
 * timestamp, so "last synced" can look healthy while a member has been frozen
 * for a week.
 */
export function stalenessByUser(rows: DailyMetricRow[], today = new Date()): Map<string, number> {
  const newest = new Map<string, string>();
  for (const r of rows) {
    if (!newest.has(r.userId) || r.date > newest.get(r.userId)!) newest.set(r.userId, r.date);
  }
  const todayStr = todayIso(today);
  const out = new Map<string, number>();
  for (const [userId, date] of newest) {
    const days = Math.floor(
      (Date.parse(`${todayStr}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000,
    );
    if (days >= STALE_AFTER_DAYS) out.set(userId, days);
  }
  return out;
}

/**
 * Someone who joined minutes ago. Drives the TV's welcome moment: they scan the
 * QR while standing in front of the screen, and their name should appear on it
 * before they walk away.
 */
export interface Newcomer extends Person {
  /** Boards they already appear on — proof the connection actually worked. */
  boardsLanded: number;
  boardsTotal: number;
}

/** How long after joining someone still counts as "just joined". */
export const NEWCOMER_WINDOW_MIN = 10;

export interface LeaderboardData {
  daily: { today: DailyEdition; yesterday: DailyEdition };
  /** The rolling seven days: the three daily pillars, averaged. */
  week: {
    start: string;
    end: string;
    /** The seven dates, oldest first. */
    dates: string[];
    boards: Board[];
    /** Each member's daily score per pillar across `dates`, oldest first. */
    series: Record<string, Record<DailyKey, (number | null)[]>>;
  };
  /**
   * All four boards over the same seven days. `week.boards` is the first
   * three; Fitness is only on here, and only the progress view shows it.
   */
  boards: Board[];
  newcomers: Newcomer[];
  demo: boolean;
}

type RawBoard = { userId: string; score: number }[];

function buildBoardScores(
  users: User[],
  rowsByUser: Map<string, DailyMetricRow[]>,
  baselines: Map<string, MemberBaseline>,
  series: ReturnType<typeof dailySeries>,
  trend: Map<string, number | null> = new Map(),
) {
  const stats = new Map(
    users.map((u) => [u.id, windowStats(rowsByUser.get(u.id) ?? [], baselines.get(u.id) ?? EMPTY_BASELINE)]),
  );

  // Average the exact daily scores used by the day board and week chart.
  // Strain still requires three reported days; missing readings are not zero.
  const daily: Record<DailyKey, RawBoard> = { sleep: [], recovery: [], strain: [] };
  for (const u of users) {
    for (const key of DAILY_KEYS) {
      const score = meanOf(present(series[u.id]?.[key] ?? []), key === "strain" ? 3 : 1);
      if (score != null) daily[key].push({ userId: u.id, score });
    }
  }

  const health: RawBoard = [];
  const healthMap = healthScores(
    users.map((u) => ({
      userId: u.id,
      rhr: stats.get(u.id)!.avgRestingHr,
      vo2: stats.get(u.id)!.avgVo2max,
      vo2Source: stats.get(u.id)!.vo2Source,
      trendPct: trend.get(u.id) ?? null,
    })),
  );
  for (const [userId, score] of healthMap) {
    health.push({ userId, score });
  }

  return { ...daily, health } satisfies Record<BoardKey, RawBoard>;
}

/**
 * Ranks a board. Equal scores share a rank (1, 1, 3), as the daily boards
 * do, and the order among equals is by id rather than by whatever order the
 * rows came back in, so two reads of the same data never disagree — the
 * deltas derive from this.
 */
function rank(raw: RawBoard): Map<string, { rank: number; score: number; n: number }> {
  const sorted = [...raw].sort((a, b) => b.score - a.score || a.userId.localeCompare(b.userId));
  const out = new Map<string, { rank: number; score: number; n: number }>();
  let current = 0;
  sorted.forEach((e, i) => {
    if (i === 0 || e.score !== sorted[i - 1].score) current = i + 1;
    out.set(e.userId, { rank: current, score: e.score, n: sorted.length });
  });
  return out;
}

export function formatHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h} h ${String(m).padStart(2, "0")} m`;
}

/** Raw numbers behind a board's score — shown only to the owner of the row. */
function selfDetails(stats: ReturnType<typeof windowStats>): Record<string, string | null> {
  const parts = {
    sleep:
      stats.avgSleepMinutes != null
        ? [
            formatHours(stats.avgSleepMinutes),
            stats.avgDeepMinutes != null && stats.avgRemMinutes != null && stats.avgSleepMinutes > 0
              ? `${Math.round(((stats.avgDeepMinutes + stats.avgRemMinutes) / stats.avgSleepMinutes) * 100)}% deep+REM`
              : null,
            stats.avgSleepEfficiency != null ? `${Math.round(stats.avgSleepEfficiency)}% efficient` : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : null,
    health:
      stats.avgRestingHr != null
        ? [
            `${Math.round(stats.avgRestingHr)} bpm resting`,
            stats.avgVo2max != null ? `VO₂ ${stats.avgVo2max.toFixed(1)}` : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : null,
    recovery: stats.avgHrv != null ? `${Math.round(stats.avgHrv)} ms HRV` : null,
  };
  return { strain: null, ...parts };
}

interface Source {
  users: User[];
  identities: Identity[];
  /** History for the board windows, baselines and trends. */
  baselineRows: DailyMetricRow[];
  viewerUserId: string | null;
}

/** Demo mode pretends the first fake member is "you" so the self-detail UI is visible. */
function demoSource(viewerUserId: string | null): Source {
  const { users, allRows } = demoData();
  return { users, identities: [], baselineRows: allRows, viewerUserId: viewerUserId ?? users[0]?.id ?? null };
}

/**
 * The same three queries serve every viewer and every TV refresh for a
 * minute (lib/memo.ts); what differs per viewer is computed afterwards.
 */
async function dbSource(viewerUserId: string | null): Promise<Source> {
  const { users, baselineRows, identities } = await memoTtl("leaderboard:source", MEMO_TTL_MS, fetchSourceRows);
  return { users, identities, baselineRows, viewerUserId };
}

/**
 * When a member joined, from the rows the boards already hold (the same
 * minute-long memo), so a member's page costs no query of its own. Ask only
 * for a member the boards show: this does not check who may be seen.
 */
export async function memberJoinedAt(userId: string): Promise<Date | null> {
  const users = demoMode() ? demoData().users : (await memoTtl("leaderboard:source", MEMO_TTL_MS, fetchSourceRows)).users;
  return users.find((u) => u.id === userId)?.createdAt ?? null;
}

export async function getLeaderboardData(viewer?: string | null): Promise<LeaderboardData | null> {
  const demo = demoMode();
  if (!demo && !databaseConfigured()) return null;
  const source = demo ? demoSource(viewer ?? null) : await dbSource(viewer ?? null);
  const { identities, baselineRows, viewerUserId } = source;

  // A member an admin has hidden is off every public surface; they still see
  // themself on their own page (lib/members.ts). Every name is a first name
  // before anything is built from it, whoever is looking, so
  // no page or payload built from this data can carry a last name.
  const users = withPublicNames(visibleTo(source.users, viewerUserId), viewerUserId);
  const visibleIds = new Set(users.map((user) => user.id));
  const visibleHistory = baselineRows.filter((row) => visibleIds.has(row.userId));

  // One member can wear several devices, so collapse per-source rows into one
  // row per day before anything scores them (see lib/resolve.ts).
  const priorities = prioritiesFor(users, identities);
  const allByUser = resolveByUser(visibleHistory, priorities);
  const today = todayIso();
  const rowsByUser = new Map([...allByUser].map(([id, rows]) => [id, rowsInWindow(rows, today)]));
  const prevByUser = new Map([...allByUser].map(([id, rows]) => [id, rowsInWindow(rows, shiftIso(today, -7))]));
  // Baselines stay 30-day — "your normal" should track the recent you, not
  // the you of a whole semester ago. The wider 90-day pull exists for trends.
  const iso30 = isoDaysAgo(30);
  const rows30 = [...allByUser.values()].flat().filter((r) => r.date >= iso30);
  const baselines = memberBaselines(rows30);
  const trend = engineTrends(allByUser, iso30);
  // Computed from the full history window, so a member frozen for a week is
  // caught even though the 7-day board window contains nothing of theirs.
  const stale = stalenessByUser(visibleHistory);
  const weekDates = lastNDates(7);
  const weekSeries = dailySeries(allByUser, weekDates);
  const previousSeries = dailySeries(allByUser, weekDates.map((date) => shiftIso(date, -7)));
  const current = buildBoardScores(users, rowsByUser, baselines, weekSeries, trend);
  const previous = buildBoardScores(users, prevByUser, baselines, previousSeries, trend);
  const userById = new Map(users.map((u) => [u.id, u]));
  const viewerStats = viewerUserId
    ? windowStats(rowsByUser.get(viewerUserId) ?? [], baselines.get(viewerUserId) ?? EMPTY_BASELINE)
    : null;
  const viewerDetails = viewerStats ? selfDetails(viewerStats) : null;

  const boards = BOARD_META.map((meta) =>
    boardOf(meta, rank(current[meta.key]), rank(previous[meta.key]), {
      userById,
      stale,
      selfDetail: (userId) => (userId === viewerUserId ? viewerDetails?.[meta.key] ?? null : null),
    }),
  );

  const newcomers = findNewcomers(users, boards);

  return {
    daily: {
      today: buildDailyEdition(users, allByUser, today),
      yesterday: buildDailyEdition(users, allByUser, isoDaysAgo(1)),
    },
    week: {
      start: weekDates[0],
      end: today,
      dates: weekDates,
      boards: boards.filter((b) => b.key !== "health"),
      series: weekSeries,
    },
    boards,
    newcomers,
    demo,
  };
}

/**
 * The members with their public names (lib/names.ts).
 * Shared first names are counted among the members everyone sees, so a
 * member's name is the same for every viewer and on every board; a hidden
 * member looking at their own standings is counted in for their own row
 * only. A name that is somehow missing comes out empty, never in full.
 */
function withPublicNames(users: User[], viewerUserId: string | null): User[] {
  const pairs = (list: User[]) => list.map((u) => [u.id, u.displayName, u.firstName] as const);
  const shown = users.filter((u) => u.publicDisplay);
  const names = publicNames(pairs(shown));
  const self = users.find((u) => u.id === viewerUserId && !u.publicDisplay);
  if (self) names.set(self.id, publicNames(pairs([...shown, self])).get(self.id) ?? null);
  return users.map((u) => ({ ...u, displayName: names.get(u.id) ?? "" }));
}

/** One board's entries from its ranked scores, with movement against the previous window. */
function boardOf(
  meta: (typeof BOARD_META)[number],
  curr: ReturnType<typeof rank>,
  prev: ReturnType<typeof rank>,
  ctx: { userById: Map<string, User>; stale: Map<string, number>; selfDetail: (userId: string) => string | null },
): Board {
  const entries: BoardEntry[] = [];
  for (const [userId, r] of curr) {
    const u = ctx.userById.get(userId);
    if (!u) continue;
    const prevRank = prev.get(userId)?.rank ?? null;
    entries.push({
      userId,
      displayName: u.displayName,
      avatarEmoji: u.avatarEmoji,
      avatarOptions: u.avatarOptions ?? null,
      rank: r.rank,
      value: meta.format(r.score),
      unit: meta.unit,
      ringPct: ringPctOf(meta.scale, r.score),
      selfDetail: ctx.selfDetail(userId),
      score: r.score,
      delta: prevRank == null ? null : prevRank - r.rank,
      prevRank,
      staleDays: ctx.stale.get(userId) ?? null,
    });
  }
  entries.sort((a, b) => a.rank - b.rank);
  return { key: meta.key, title: meta.title, emoji: meta.emoji, subtitle: meta.subtitle, range: meta.range, unit: meta.unit, entries };
}

/** Members who joined within the welcome window, with where they landed. */
function findNewcomers(users: User[], boards: Board[]): Newcomer[] {
  const freshSince = Date.now() - NEWCOMER_WINDOW_MIN * 60_000;
  return users
    .filter((u) => u.createdAt.getTime() >= freshSince)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
    .map((u) => ({
      userId: u.id,
      displayName: u.displayName,
      avatarEmoji: u.avatarEmoji,
      avatarOptions: u.avatarOptions ?? null,
      boardsLanded: boards.filter((b) => b.entries.some((e) => e.userId === u.id)).length,
      boardsTotal: boards.length,
    }));
}

/**
 * One query each for members, identities and 90 days of metrics — wide enough
 * for the board windows, the 30-day baselines and the fitness trend's look-back.
 */
async function fetchSourceRows(): Promise<{ users: User[]; baselineRows: DailyMetricRow[]; identities: Identity[] }> {
  const [users, baselineRows, identities] = await Promise.all([
    db().select().from(schema.users),
    db().select().from(schema.dailyMetrics).where(gte(schema.dailyMetrics.date, isoDaysAgo(90))),
    db().select().from(schema.identities),
  ]);
  return { users, baselineRows, identities };
}
