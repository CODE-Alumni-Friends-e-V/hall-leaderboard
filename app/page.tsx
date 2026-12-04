import Link from "next/link";
import BoardRefresh from "@/components/BoardRefresh";
import Avatar from "@/components/Avatar";
import Icon, { PillarTag, PILLAR_TEXT } from "@/components/Icon";
import LeaderboardCard from "@/components/LeaderboardCard";
import ProgressBoards from "@/components/ProgressBoards";
import SyncNudge from "@/components/SyncNudge";
import { type Board, inDisplayOrder } from "@/lib/boards";
import { dateRangeLabel } from "@/lib/daily-boards";
import { getLeaderboardData } from "@/lib/leaderboards";
import { ordinal } from "@/lib/ordinal";
import { currentUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The board views, in the order the segmented control shows them. */
const VIEWS = [
  { view: "today", label: "Today", short: "Today", href: "/" },
  { view: "yesterday", label: "Yesterday", short: "Yesterday", href: "/?view=yesterday" },
  { view: "week", label: "This week", short: "Week", href: "/?view=week" },
  { view: "progress", label: "Progress", short: "Progress", href: "/?view=progress" },
] as const;

type View = (typeof VIEWS)[number]["view"];

/** Old month links now show the remaining long-term boards. */
function viewOf(raw: string | undefined): View {
  if (raw === "month") return "progress";
  return VIEWS.some((v) => v.view === raw) ? (raw as View) : "today";
}

const SCALE: Record<string, string> = { sleep: "out of 100", recovery: "out of 100", strain: "out of 21" };

/** "2nd in sleep, 1st in recovery, 3rd in strain." for the signed-in member. */
function YourPlaces({ boards, viewerId, lead }: { boards: Board[]; viewerId: string; lead: string }) {
  const places = boards.flatMap((board) => {
    const entry = board.entries.find((e) => e.userId === viewerId);
    return entry ? [{ key: board.key, text: `${ordinal(entry.rank)} in ${board.title.toLowerCase()}` }] : [];
  });
  if (places.length === 0) return null;
  const tiles = boards.flatMap((board) => {
    const entry = board.entries.find((e) => e.userId === viewerId);
    return entry ? [{ key: board.key, title: board.title, place: ordinal(entry.rank) }] : [];
  });
  return (
    <>
      <Link prefetch={false} href="/me" className="grouped flex flex-col gap-3 !rounded-2xl p-4 sm:hidden">
        <span className="flex items-center justify-between">
          <span className="text-[15px] font-semibold">{lead.replace(":", "")}</span>
          <span className="flex items-center gap-0.5 text-[15px] text-label-2">Dashboard<Icon name="chevron-right" size={16} className="text-label-3" /></span>
        </span>
        <span className="grid gap-2" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
          {tiles.map((t) => (
            <span key={t.key} className="flex flex-col gap-1 rounded-xl bg-elevated px-3 py-2.5">
              <PillarTag pillar={t.key} label={t.title} size={12} />
              <span className="num text-2xl">{t.place}</span>
            </span>
          ))}
        </span>
      </Link>
      <Link prefetch={false} href="/me" className="grouped hidden items-center gap-4 !rounded-[18px] px-6 py-4 transition-opacity hover:opacity-90 sm:flex">
        <Avatar name={boards.flatMap((b) => b.entries).find((e) => e.userId === viewerId)?.displayName ?? "Me"} size={36} tone="you" />
        <p className="min-w-0 flex-1 text-[17px] leading-snug">
          <span className="font-semibold">{lead} </span>
          {places.map((place, i) => (
            <span key={place.key} className={`font-medium ${PILLAR_TEXT[place.key]}`}>
              {place.text}
              {i < places.length - 1 ? ", " : "."}
            </span>
          ))}
        </p>
        <span className="text-[15px] font-semibold text-label-2">Your dashboard</span>
        <Icon name="chevron-right" size={18} className="text-label-3" />
      </Link>
    </>
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<{ view?: string; all?: string }> }) {
  const params = await searchParams;
  const view = viewOf(params.view);
  const expand = typeof params.all === "string" ? params.all : null;
  const userId = await currentUserId();
  const data = await getLeaderboardData(userId);
  if (!data) {
    return (
      <div className="empty-state">
        <h1 className="section-title">The boards are getting ready</h1>
        <p>Check back soon for the first scores.</p>
      </div>
    );
  }

  const today = view === "today";
  const edition = view === "yesterday" ? data.daily.yesterday : data.daily.today;
  const title = VIEWS.find((v) => v.view === view)!.label;
  const viewHref = VIEWS.find((v) => v.view === view)!.href;
  const allHref = (key: string) => `${viewHref}${viewHref.includes("?") ? "&" : "?"}all=${key}`;
  const subtitle =
    view === "week" ? `${dateRangeLabel(data.week.start, data.week.end)}, averaged over the days each member scored`
    : view === "progress" ? "Slow-moving scores from your recent readings"
    : edition.dateLabel;
  const boards = inDisplayOrder(view === "week" ? data.week.boards : view === "progress" ? data.boards.filter((b) => b.key === "health") : edition.boards);
  const lead = view === "today" ? "Your day so far:" : view === "yesterday" ? "Your yesterday:" : view === "week" ? "Your week:" : "Where you stand:";

  return (
    <div className="flex flex-col gap-6 sm:gap-8">
      {userId ? <SyncNudge /> : null}
      <BoardRefresh />
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-5">
        <div className="min-w-0">
          <p className="mb-0.5 text-[13px] font-semibold text-label-2 sm:hidden">{view === "week" ? dateRangeLabel(data.week.start, data.week.end) : view === "progress" ? "Recent readings" : edition.dateLabel}</p>
          <h1 className="large-title">{title}</h1>
          <p className="mt-2 hidden flex-wrap items-center gap-x-2.5 text-[19px] text-label-2 sm:flex">
            <span>{subtitle}</span>
            {today && (
              <>
                <span className="h-2 w-2 rounded-full bg-metric-recovery" aria-hidden="true" />
                <span>Updating as watches sync</span>
              </>
            )}
          </p>
        </div>
        <nav aria-label="Board timeframe" className="segmented">
          {VIEWS.map((item) => (
            <Link prefetch={false} key={item.view} href={item.href} aria-current={item.view === view ? "page" : undefined}>
              <span className="sm:hidden">{item.short}</span>
              <span className="hidden sm:inline">{item.label}</span>
            </Link>
          ))}
        </nav>
      </header>
      {data.demo && <p className="-mt-3 text-[13px] text-label-2">Preview with sample members and scores.</p>}
      {userId && <YourPlaces boards={boards} viewerId={userId} lead={lead} />}
      {view === "progress" ? (
        <ProgressBoards data={data} viewerId={userId} expand={expand} />
      ) : (
        <section aria-label={`${title} scores`} className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
          {boards.map((board) => (
            <LeaderboardCard
              key={board.key}
              board={board}
              // The week's numbers are averages, not a day: say so right under them.
              scale={view === "week" ? "7-day average" : SCALE[board.key]}
              viewerId={userId}
              showAllHref={allHref(board.key)}
              expanded={expand === board.key}
              movement={view === "week"}
              missing={view === "week" ? undefined : Math.max(0, edition.memberCount - board.entries.length)}
              emptyText={view === "week" ? "The first scores are on their way. Check back after a sync." : today ? "No scores yet today. They appear as watches sync, usually by 8:00." : "No scores for this date."}
            />
          ))}
        </section>
      )}
    </div>
  );
}
