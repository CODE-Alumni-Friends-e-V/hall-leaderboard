import type { AvatarOptions } from "@/lib/avatar";
import { BOARD_META, type Board, type BoardEntry, type BoardKey } from "@/lib/boards";
import type { DailyEdition } from "@/lib/daily-boards";
import { dateRangeLabel } from "@/lib/daily-boards";
import type { LeaderboardData, Newcomer } from "@/lib/leaderboards";

/**
 * The TV as data. buildPosters turns one board read into an ordered list of
 * poster specs; the page maps them to slides in rotation order.
 * Every value and unit comes from the board contract (lib/boards.ts);
 * nothing here parses a formatted string.
 */

export interface PersonRow {
  rank?: number;
  userId: string;
  name: string;
  charm: string;
  options: AvatarOptions | null;
  delta: number | null;
  value: string;
  /** 0..1 against the board's scale, for the row's meter. */
  meter: number;
}

export type PosterSpec =
  | { kind: "welcome"; id: string; newcomer: Newcomer; scores: { key: BoardKey; title: string; value: string; fill: number }[] }
  | { kind: "recap"; id: string; title: string; edition: DailyEdition; pageIndex: number; pageCount: number }
  | {
      kind: "poster";
      id: string;
      title: string;
      pillar: BoardKey;
      /** The answer, as a sentence: "Mira slept best". */
      lead: string;
      value: string;
      unit: string;
      /** What the number is out of: "out of 100". */
      scaleHint?: string;
      caption: string;
      rows: PersonRow[];
      /** Under the list: how many are on it, or what the arrows mean. */
      coverage?: string;
      /** For an empty board: yesterday's answer, so the screen still says something. */
      fallback?: string;
      period?: { label: string; detail: string; live?: boolean };
      showMovement?: boolean;
    };

/** TV copy per board, not board metadata: what the number is out of, and the one-line caption. */
export const TV_COPY: Record<BoardKey, { hint: string; caption: string }> = {
  strain: { hint: "out of 21", caption: "Average daily effort over the last seven days." },
  sleep: { hint: "out of 100", caption: "Average sleep score over the last seven days." },
  recovery: { hint: "out of 100", caption: "Average recovery over the last seven days." },
  health: { hint: "100 is average", caption: "Engine and heart: VO₂ max, resting heart rate and the 90-day trend." },
};

/** What leading means, as the second half of a sentence about the leader. */
const TODAY_VERB: Record<string, string> = { sleep: "slept best", recovery: "is most recovered", strain: "has pushed hardest" };
const YESTERDAY_VERB: Record<string, string> = { sleep: "slept best", recovery: "was most recovered", strain: "pushed hardest" };
const WEEK_VERB: Record<string, string> = { sleep: "slept best this week", recovery: "recovered best this week", strain: "worked hardest this week" };
const TODAY_CAPTION: Record<string, string> = {
  sleep: "Last night's sleep, scored against what each person's body needed.",
  recovery: "How ready each body is today, against its own 30-day normal.",
  strain: "Effort so far today, weighted by heart-rate zone.",
};

/** At most this many rows on any poster; ten fit at the sizes the TV uses. */
export const MAX_ROWS = 10;
/** A recap card shows its winner and five more; extra pages rotate in. */
export const RECAP_ROWS_PER_PAGE = 6;

const rowOf = (e: BoardEntry): PersonRow => ({
  rank: e.rank,
  userId: e.userId,
  name: e.displayName,
  charm: e.avatarEmoji,
  options: e.avatarOptions,
  delta: e.delta,
  value: e.value,
  meter: Math.max(0, Math.min(1, e.ringPct / 100)),
});

/** "Mira slept best", or "Mira shares the lead" when the top score is tied. */
function leadOf(name: string, tied: boolean, verb: string): string {
  return tied ? `${name} shares the lead` : `${name} ${verb}`;
}

function answer(board: Board, verb: string): string | null {
  const [top, next] = board.entries;
  return top ? leadOf(top.displayName, next?.rank === 1, verb) : null;
}

export function buildPosters(data: LeaderboardData): PosterSpec[] {
  const posters: PosterSpec[] = [];
  const today = data.daily.today;
  const yesterday = data.daily.yesterday;

  // Welcome: someone who joined minutes ago is still standing in front of the
  // screen. Only once they have numbers behind their name — a name with no
  // data has no business on the wall.
  const newcomer = data.newcomers.find((n) => n.boardsLanded > 0);
  if (newcomer) {
    const scores = today.boards.flatMap((b) => {
      const entry = b.entries.find((e) => e.userId === newcomer.userId);
      return entry ? [{ key: b.key, title: b.title, value: entry.value, fill: entry.ringPct / 100 }] : [];
    });
    posters.push({ kind: "welcome", id: "welcome", newcomer, scores });
  }

  for (const board of today.boards) {
    const top = board.entries[0];
    const noun = board.title.toLowerCase();
    const lastLead = answer(yesterday.boards.find((b) => b.key === board.key) ?? { ...board, entries: [] }, YESTERDAY_VERB[board.key]);
    posters.push({
      kind: "poster", id: `today:${board.key}`, title: board.title, pillar: board.key,
      lead: answer(board, TODAY_VERB[board.key]) ?? `No ${noun} scores yet today`,
      value: top?.value ?? "—", unit: top?.unit ?? "", scaleHint: TV_COPY[board.key].hint,
      caption: TODAY_CAPTION[board.key], rows: board.entries.slice(0, MAX_ROWS).map(rowOf),
      coverage: board.key === "strain"
        ? `${board.entries.length} of ${today.memberCount} members have moved enough to score`
        : `${board.entries.length} of ${today.memberCount} members have a ${noun} score today`,
      fallback: `Scores appear as watches sync, usually by 8:00.${lastLead ? ` Yesterday, ${lastLead.replace(" shares the lead", " shared the lead")}.` : ""}`,
      period: { label: "Today", detail: today.dateLabel, live: true }, showMovement: false,
    });
  }
  const recapPages = Math.max(1, Math.ceil(Math.max(0, ...yesterday.boards.map((board) => board.entries.length)) / RECAP_ROWS_PER_PAGE));
  for (let pageIndex = 0; pageIndex < recapPages; pageIndex++) {
    posters.push({
      kind: "recap", id: pageIndex === 0 ? "yesterday" : `yesterday:${pageIndex + 1}`,
      title: recapPages > 1 ? `Yesterday ${pageIndex + 1}` : "Yesterday",
      edition: yesterday, pageIndex, pageCount: recapPages,
    });
  }

  // The rolling week, one slide per pillar, with places gained or lost.
  const weekDetail = dateRangeLabel(data.week.start, data.week.end);
  for (const board of data.week.boards) {
    const top = board.entries[0];
    posters.push({
      kind: "poster", id: `week:${board.key}`, title: board.title, pillar: board.key,
      lead: answer(board, WEEK_VERB[board.key]) ?? "Waiting for this week's scores",
      value: top?.value ?? "—", unit: top?.unit ?? "", scaleHint: TV_COPY[board.key].hint,
      caption: TV_COPY[board.key].caption,
      rows: board.entries.slice(0, MAX_ROWS).map(rowOf),
      coverage: "Arrows show places gained or lost since last week",
      period: { label: "This week", detail: weekDetail },
      showMovement: true,
    });
  }

  // Daily scores lead the rotation. Slower measures live in their own section.
  for (const meta of BOARD_META.filter((meta) => meta.key === "health")) {
    const board: Board | undefined = data.boards.find((b) => b.key === meta.key);
    const top = board?.entries[0];
    if (!board || !top) continue;
    posters.push({
      kind: "poster",
      id: `board:${meta.key}`,
      title: meta.title,
      pillar: meta.key,
      lead: answer(board, "is the fittest")!,
      value: top.value,
      unit: "",
      scaleHint: TV_COPY[meta.key].hint,
      caption: TV_COPY[meta.key].caption,
      rows: board.entries.slice(0, MAX_ROWS).map(rowOf),
      coverage: `${board.entries.length} members have a fitness reading`,
      period: { label: "Long term", detail: "Recent readings and the 90-day trend" },
      showMovement: false,
    });
  }

  return posters;
}

export const titleOf = (p: PosterSpec): string => (p.kind === "welcome" ? "Welcome" : p.title);
