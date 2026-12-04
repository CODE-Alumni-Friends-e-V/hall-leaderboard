import Avatar from "@/components/Avatar";
import Icon, { PillarTag } from "@/components/Icon";
import { Rings } from "@/components/Ring";
import type { OauthTokenRow, User } from "@/db/schema";
import { type BoardKey, inDisplayOrder } from "@/lib/boards";
import { boardDateLabel, dateRangeLabel } from "@/lib/daily-boards";
import type { LeaderboardData } from "@/lib/leaderboards";
import { type MemberView, nameSourceLabel } from "@/lib/me";
import { NAME_MAX } from "@/lib/names";
import { ordinal } from "@/lib/ordinal";
import { PROVIDER_LABELS } from "@/lib/providers/types";
import { METRIC } from "@/lib/theme";
import ConnectionPanel from "./ConnectionPanel";
import ProfileCard from "./ProfileCard";
import Trend from "./Trend";
import YourDay from "./YourDay";

/** Spans that let the last row of number cards fill the width: 2 columns on small screens, 3 (of a 6-column grid) on large. */
function numberSpan(i: number, n: number): string {
  const sm = n % 2 === 1 && i === n - 1 ? "sm:col-span-2" : "";
  const lg = i < n - (n % 3) ? "lg:col-span-2" : n % 3 === 1 ? "lg:col-span-6" : "lg:col-span-3";
  return `${sm} ${lg}`;
}

function Section({ id, title, sub, children }: { id?: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id ?? title}-title`} className="flex scroll-mt-24 flex-col gap-4">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
        <h2 id={`${id ?? title}-title`} className="section-title">{title}</h2>
        {sub && <p className="text-[17px] text-label-2">{sub}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * The member's own page, given everything it shows. The page loads; this
 * draws, so the layout can be previewed and tested without a database.
 */
export default function MeView({ user, tokens, view, boards, university, today, welcome, error, trend }: {
  user: User;
  tokens: OauthTokenRow[];
  view: MemberView;
  boards: LeaderboardData | null;
  university: boolean;
  today: string;
  welcome: boolean;
  error: string | undefined;
  trend: string | undefined;
}) {
  const todayPlaces: { key: BoardKey; title: string; value: string; rank: number }[] = boards?.daily.today.boards.flatMap((b) => {
    const entry = b.entries.find((e) => e.userId === user.id);
    return entry ? [{ key: b.key, title: b.title, value: entry.value, rank: entry.rank }] : [];
  }) ?? [];
  const provider = tokens[0] ? PROVIDER_LABELS[tokens[0].provider] : "Your device";

  return (
    <div className="flex flex-col gap-10 sm:gap-12">
      {welcome && (
        <section className="grouped flex flex-col items-center gap-6 px-6 py-10 text-center sm:px-12">
          <Rings
            size={200}
            stroke={24}
            gap={5}
            className="h-[160px] w-[160px] sm:h-[200px] sm:w-[200px]"
            rings={[
              { value: (view.day?.sleepScore ?? 0) / 100, color: METRIC.sleep },
              { value: (view.day?.recoveryPct ?? 0) / 100, color: METRIC.recovery },
              { value: (view.day?.strain ?? 0) / 21, color: METRIC.strain },
            ]}
          />
          <div className="max-w-md">
            <h1 className="large-title !text-[34px]">You&apos;re on the boards</h1>
            <p className="mt-3 text-[17px] leading-relaxed text-label-2">
              {todayPlaces.length
                ? `${provider} is connected and your first scores are in. Look up: your name is on the hall screen.`
                : `${provider} is connected. Your first scores appear after the next sync, usually within a few minutes.`}
            </p>
          </div>
          {todayPlaces.length > 0 && (
            <div className="flex w-full max-w-md justify-around rounded-[18px] bg-elevated px-2 py-4">
              {todayPlaces.map((p) => (
                <div key={p.key} className="flex flex-col items-center gap-0.5">
                  <PillarTag pillar={p.key} label={p.title} size={13} />
                  <span className="num text-[28px]">{p.value}</span>
                  <span className="text-xs text-label-2">{ordinal(p.rank)} today</span>
                </div>
              ))}
            </div>
          )}
          <a href="#profile" className="btn-secondary !bg-transparent !text-[15px] !font-medium">
            Change how my name appears
          </a>
          <p className="-mt-3 text-[13px] text-label-2">We took your name from {nameSourceLabel(university, tokens)}.</p>
        </section>
      )}

      {(error === "name" || error === "first_name") && (
        <p role="alert" className="flex items-start gap-3 rounded-[14px] bg-down-wash px-4 py-3.5 text-[15px]">
          <Icon name="circle-alert" size={20} className="mt-px text-down" />
          <span>
            {error === "first_name"
              ? `That first name can't be shown. Use up to ${NAME_MAX} letters, spaces, hyphens, apostrophes or dots. Your previous names are kept.`
              : <>That name can&apos;t be shown on the wall. Use 2 to {NAME_MAX} letters, spaces, hyphens, apostrophes or dots. Your previous name is kept.</>}
          </span>
        </p>
      )}

      <header className="flex items-end justify-between gap-5 sm:items-center">
        <div className="flex min-w-0 items-center gap-5">
          <Avatar name={user.displayName} size={72} className="!text-[28px] max-sm:!hidden" />
          <div>
            {welcome ? <p className="large-title !text-[34px] sm:!text-[48px]">{user.displayName}</p> : <h1 className="large-title !text-[34px] sm:!text-[48px]">{user.displayName}</h1>}
            <p className="mt-1.5 flex items-center gap-2 text-[15px] text-label-2">
              <Icon name="lock" size={15} />
              Only you can see this page
            </p>
          </div>
        </div>
        <a href="#profile" className="btn-secondary btn-small max-sm:!bg-transparent max-sm:!px-0 max-sm:!text-[17px] max-sm:!font-normal"><span className="sm:hidden">Edit</span><span className="hidden sm:inline">Edit profile</span></a>
      </header>

      {view.day && <YourDay day={view.day} baseline={view.baseline} today={today} date={boardDateLabel(today)} />}

      <Section title="Your ranks this week" sub={boards ? dateRangeLabel(boards.week.start, boards.week.end) : undefined}>
        {view.standings.length === 0 ? (
          <p className="grouped px-6 py-8 text-[15px] text-label-2">No ranks yet. They appear after your first sync.</p>
        ) : (
          <ul className="-mx-4 flex gap-2.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-4 sm:overflow-visible sm:px-0 lg:grid-cols-4">
            {inDisplayOrder(view.standings).map((s) => (
              <li key={s.key} className="grouped flex w-[140px] shrink-0 flex-col gap-2 !rounded-2xl px-3.5 py-3 sm:w-auto sm:gap-2.5 sm:!rounded-[22px] sm:px-5 sm:py-5">
                <PillarTag pillar={s.key} label={s.board} />
                <p className="flex items-end gap-2">
                  <span className="num text-[28px] leading-[1.05] sm:text-[40px]">{ordinal(s.rank)}</span>
                  <span className="pb-1.5 text-[15px] font-medium text-label-2">of {s.total}</span>
                </p>
                <p className={`flex items-center gap-1 text-[13px] font-medium ${s.delta ? (s.delta > 0 ? "text-up" : "text-down") : "text-label-2"}`}>
                  {s.delta ? <Icon name={s.delta > 0 ? "arrow-up" : "arrow-down"} size={13} strokeWidth={2.5} /> : null}
                  {s.delta ? `${s.delta > 0 ? "Up" : "Down"} ${Math.abs(s.delta)} since last week` : "Same as last week"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="This week in numbers" sub="Seven-day averages">
        {view.numbers.length === 0 ? (
          <p className="grouped px-6 py-8 text-[15px] text-label-2">No data yet. Your first sync is on its way.</p>
        ) : (
          <div className="grouped overflow-hidden">
          <dl className="-ml-px -mt-px grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6">
            {view.numbers.map((n, i) => (
              <div key={n.label} className={`${numberSpan(i, view.numbers.length)} flex items-center gap-2 px-4 py-3 [box-shadow:inset_1px_1px_0_var(--separator)] sm:flex-col sm:items-start sm:gap-1.5 sm:px-6 sm:py-[22px]`}>
                <dt className="flex-1 text-[15px] text-label sm:flex-none sm:font-medium sm:text-label-2">{n.label}</dt>
                <dd className="num order-3 text-[17px] sm:order-2 sm:text-[30px]">{n.value}</dd>
                <dd className={`order-2 items-center gap-1 text-[13px] font-medium sm:order-3 sm:flex ${n.delta ? "flex" : "hidden"} ${n.delta && n.delta > 0 ? "text-up" : n.delta && n.delta < 0 ? "text-down" : "text-label-2"}`}>
                  {n.delta ? (
                    <>
                      <Icon name={n.delta > 0 ? "arrow-up-right" : "arrow-down-right"} size={14} />
                      {Math.abs(n.delta)}%<span className="hidden sm:inline"> {n.delta > 0 ? "more" : "less"} than your month</span>
                    </>
                  ) : (
                    n.note ?? " "
                  )}
                </dd>
              </div>
            ))}
          </dl>
          </div>
        )}
      </Section>

      <Section id="trend" title="Last 30 days">
        <Trend trends={view.trends} selected={trend ?? "sleep"} />
      </Section>

      <Section title="Profile and device">
        <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-2 lg:gap-6">
          <ProfileCard user={user} />
          <ConnectionPanel user={user} tokens={tokens} university={university} newestDay={view.newestDay} staleDays={view.staleDays} />
        </div>
      </Section>
    </div>
  );
}
