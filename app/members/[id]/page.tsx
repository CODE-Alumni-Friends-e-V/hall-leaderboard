import Link from "next/link";
import { notFound } from "next/navigation";
import Avatar from "@/components/Avatar";
import Icon, { PILLAR_ICON, PILLAR_TEXT } from "@/components/Icon";
import Ring from "@/components/Ring";
import { BOARD_META, type BoardEntry, type BoardKey, inDisplayOrder } from "@/lib/boards";
import { dateRangeLabel } from "@/lib/daily-boards";
import { getLeaderboardData, memberJoinedAt } from "@/lib/leaderboards";
import { ordinal } from "@/lib/ordinal";
import { currentUserId } from "@/lib/session";
import { METRIC } from "@/lib/theme";

export const dynamic = "force-dynamic";

/** "May", or "May 2025" once it is not this year. */
async function joinedLabel(userId: string): Promise<string | null> {
  try {
    const createdAt = await memberJoinedAt(userId);
    if (!createdAt) return null;
    const sameYear = createdAt.getUTCFullYear() === new Date().getUTCFullYear();
    return new Intl.DateTimeFormat("en-GB", { month: "long", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" }).format(createdAt);
  } catch {
    return null;
  }
}

/**
 * A member as everyone else sees them: today's three scores and this week's
 * four ranks. Built only from the public boards, so it can never show more
 * than the boards already do — no raw numbers, and a hidden member is not here.
 */
export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewerId = await currentUserId();
  const data = await getLeaderboardData(viewerId);
  if (!data) notFound();

  const find = (entries: BoardEntry[]) => entries.find((e) => e.userId === id);
  const person = [...data.boards, ...data.daily.today.boards, ...data.daily.yesterday.boards].flatMap((b) => b.entries).find((e) => e.userId === id);
  if (!person) notFound();

  const joined = await joinedLabel(id);
  const today = data.daily.today.boards.map((b) => ({ key: b.key, title: b.title, entry: find(b.entries) }));
  const week = inDisplayOrder(BOARD_META).map((meta) => {
    const board = data.boards.find((b) => b.key === meta.key);
    return { key: meta.key as BoardKey, title: meta.title, entry: board ? find(board.entries) : undefined, total: board?.entries.length ?? 0 };
  });
  const firstName = person.displayName;
  const scale: Partial<Record<BoardKey, number>> = { sleep: 100, recovery: 100, strain: 21 };

  return (
    <div className="flex flex-col gap-8 sm:gap-10">
      <Link prefetch={false} href="/" className="-mb-4 inline-flex items-center gap-1 self-start text-[15px] font-medium text-label-2 hover:text-label">
        <Icon name="chevron-left" size={18} />
        Boards
      </Link>
      <header className="flex flex-col items-center gap-3 text-center sm:flex-row sm:gap-6 sm:text-left">
        <Avatar name={person.displayName} size={96} className="!h-[88px] !w-[88px] !text-[36px] sm:!h-24 sm:!w-24 sm:!text-[40px]" />
        <div className="min-w-0 max-w-full">
          <h1 className="large-title truncate !text-[30px] sm:!text-[56px]">{person.displayName}</h1>
          {joined && <p className="mt-1 text-[15px] text-label-2 sm:text-[17px]">On the boards since {joined}</p>}
        </div>
      </header>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_520px]">
        <section aria-labelledby="today-title" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
            <h2 id="today-title" className="section-title">Today</h2>
            <p className="text-[17px] text-label-2">{data.daily.today.dateLabel}</p>
          </div>
          <div className="grouped flex justify-around gap-2 px-3 py-7 sm:px-6 sm:py-9">
            {today.map(({ key, title, entry }) => (
              <div key={key} className="flex flex-col items-center gap-3.5">
                <Ring value={entry ? (entry.score / (scale[key] ?? 100)) * 100 : 0} color={METRIC[key]} size={140} stroke={15} className="h-[88px] w-[88px] sm:h-[140px] sm:w-[140px]">
                  <span className="num text-2xl sm:text-[40px]">{entry?.value ?? "–"}</span>
                  <span className="mt-1 hidden text-xs font-medium text-label-2 sm:block">out of {scale[key]}</span>
                </Ring>
                <div className="text-center">
                  <p className={`text-[13px] font-semibold sm:text-[17px] ${PILLAR_TEXT[key]}`}>{title}</p>
                  <p className="text-xs text-label-2 sm:text-[15px]">{entry ? `${ordinal(entry.rank)} today` : "No score yet"}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="week-title" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
            <h2 id="week-title" className="section-title">This week</h2>
            <p className="text-[17px] text-label-2">{dateRangeLabel(data.week.start, data.week.end)}</p>
          </div>
          <ul className="rows grouped">
            {week.map(({ key, title, entry, total }) => (
              <li key={key} className="flex h-[60px] items-center gap-3 px-5 sm:px-6">
                <Icon name={PILLAR_ICON[key]} size={20} className={PILLAR_TEXT[key]} />
                <span className="min-w-0 flex-1 truncate text-[17px] font-medium">{title}</span>
                {entry ? (
                  <>
                    <span className={`flex items-center gap-1 text-[15px] ${entry.delta ? (entry.delta > 0 ? "text-up" : "text-down") : "text-label-2"}`}>
                      {entry.delta ? <Icon name={entry.delta > 0 ? "arrow-up" : "arrow-down"} size={13} strokeWidth={2.5} /> : null}
                      <span className="text-label-2">{ordinal(entry.rank)} of {total}</span>
                    </span>
                    <span className="num w-14 text-right text-xl">{entry.value}</span>
                  </>
                ) : (
                  <span className="text-[15px] text-label-2">Not ranked</span>
                )}
              </li>
            ))}
          </ul>
          <p className="px-1 text-[13px] leading-relaxed text-label-2">Everyone sees scores and ranks. {firstName}&apos;s raw health numbers stay private.</p>
        </section>
      </div>
    </div>
  );
}
