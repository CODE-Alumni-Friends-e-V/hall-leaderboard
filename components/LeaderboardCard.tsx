import Link from "next/link";
import Avatar from "./Avatar";
import Icon, { PillarTag, PILLAR_TEXT } from "./Icon";
import { type Board, type BoardEntry } from "@/lib/boards";
import { METRIC } from "@/lib/theme";

/** How many members a card lists before "All N" takes over. */
export const CARD_ROWS = 8;

/** Places gained or lost since the previous window, or a quiet dash. */
export function Movement({ delta, size = 13 }: { delta: number | null; size?: number }) {
  if (delta == null || delta === 0) return <span className="text-label-3" style={{ fontSize: size }} aria-label="No change">–</span>;
  const up = delta > 0;
  return (
    <span className={`inline-flex items-center gap-0.5 font-semibold ${up ? "text-up" : "text-down"}`} style={{ fontSize: size }} aria-label={`${up ? "Up" : "Down"} ${Math.abs(delta)}`}>
      <Icon name={up ? "arrow-up" : "arrow-down"} size={size - 1} strokeWidth={2.5} />
      {Math.abs(delta)}
    </span>
  );
}

export function EntryRow({ entry, you, showMovement, profile = true }: { entry: BoardEntry; you: boolean; showMovement: boolean; profile?: boolean }) {
  const name = (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className={`truncate text-[15px] ${you ? "font-bold" : "font-medium"}`} title={entry.displayName}>{entry.displayName}</span>
      {you && <span className="rounded-md bg-label px-2 py-px text-xs font-bold text-on-label">You</span>}
      {entry.staleDays != null && (
        <span className="shrink-0 rounded-md bg-elevated px-1.5 py-px text-xs text-label-2" title={`No new data for ${entry.staleDays} days`}>
          {entry.staleDays} days old
        </span>
      )}
    </span>
  );
  return (
    <li className={`flex h-12 items-center gap-3 px-4 sm:px-6 ${you ? "bg-highlight" : ""}`}>
      <span className="w-5 shrink-0 text-right text-[15px] font-medium text-label-2">{entry.rank}</span>
      <Avatar name={entry.displayName} size={28} tone={you ? "you" : "default"} />
      {profile ? <Link prefetch={false} href={`/members/${entry.userId}`} className="flex min-w-0 flex-1 items-center hover:underline">{name}</Link> : name}
      {showMovement && <span className="w-9 shrink-0 text-right"><Movement delta={entry.delta} /></span>}
      <span className="num shrink-0 text-lg">{entry.value}</span>
    </li>
  );
}

export default function LeaderboardCard({
  board,
  scale,
  viewerId,
  showAllHref,
  expanded = false,
  movement = false,
  missing,
  emptyText,
}: {
  board: Board;
  /** The line under the leader's number: "out of 100", "7-day average". */
  scale: string;
  viewerId: string | null;
  /** Where "All N" goes; the card is already expanded when `expanded`. */
  showAllHref: string;
  expanded?: boolean;
  movement?: boolean;
  /** Members without a score on this board (daily views). */
  missing?: number;
  emptyText: string;
}) {
  const [leader, ...rest] = board.entries;
  const visible = expanded ? rest : rest.slice(0, CARD_ROWS - 1);
  const hidden = rest.length - visible.length;
  // With two hundred members the viewer is still findable: their row follows the top.
  const you = viewerId ? rest.find((e) => e.userId === viewerId) : undefined;
  const pinned = you && !visible.includes(you) ? you : undefined;

  return (
    <section className="grouped min-w-0 overflow-hidden" aria-label={board.title}>
      <header className="px-4 pt-5 sm:px-6 sm:pt-[22px]">
        <PillarTag pillar={board.key} label={board.title} size={17} />
      </header>
      {!leader ? (
        <p className="px-4 pb-8 pt-6 text-[15px] leading-relaxed text-label-2 sm:px-6">{emptyText}</p>
      ) : (
        <>
          <div className="flex items-center gap-4 px-4 pb-[22px] pt-5 sm:px-6">
            <Avatar name={leader.displayName} size={52} fill={METRIC[board.key]} />
            <div className="min-w-0 flex-1">
              <Link prefetch={false} href={`/members/${leader.userId}`} className="block truncate text-[22px] font-bold hover:underline" title={leader.displayName}>
                {leader.displayName}
                {leader.userId === viewerId && <span className="sr-only"> (you)</span>}
              </Link>
              {leader.staleDays != null && <p className="text-[13px] text-label-2">Last data {leader.staleDays} days ago</p>}
            </div>
            <div className="shrink-0 text-right">
              <p className={`num text-[48px] leading-none ${PILLAR_TEXT[board.key]}`}>{leader.value}</p>
              <p className="mt-1 text-[13px] font-medium text-label-2">{scale}</p>
            </div>
          </div>
          {(visible.length > 0 || pinned) && (
            <ol className="rows border-t border-separator" aria-label={`${board.title} standings`}>
              {visible.map((entry) => <EntryRow key={entry.userId} entry={entry} you={entry.userId === viewerId} showMovement={movement} />)}
              {pinned && <EntryRow entry={pinned} you showMovement={movement} />}
            </ol>
          )}
          <footer className="flex items-center justify-between gap-3 border-t border-separator px-4 pb-[18px] pt-3.5 sm:px-6">
            <span className="text-[13px] text-label-2">
              {missing ? `${missing} without a score yet` : `${board.entries.length} ${board.entries.length === 1 ? "member" : "members"}`}
            </span>
            {hidden > 0 && (
              <Link prefetch={false} href={showAllHref} className="inline-flex items-center gap-1 text-[15px] font-semibold hover:underline" scroll={false}>
                All {board.entries.length}
                <Icon name="chevron-right" size={16} className="text-label-2" />
              </Link>
            )}
          </footer>
        </>
      )}
    </section>
  );
}
