import Icon, { PillarTag } from "@/components/Icon";
import { Rings } from "@/components/Ring";
import type { MemberBaseline } from "@/lib/baselines";
import { formatHours } from "@/lib/leaderboards";
import { type DayCard, shortDay } from "@/lib/me";
import { METRIC } from "@/lib/theme";

/** What today's recovery means, in words a person can act on. */
export function recoveryWords(pct: number | null): string {
  if (pct == null) return "Needs a few days of data to learn your normal.";
  if (pct >= 67) return "Fully charged. A good day to go hard.";
  if (pct >= 34) return "Ready for a normal day, not a max effort.";
  return "Your body wants an easy day.";
}

function Change({ pct, noun }: { pct: number | null; noun: string }) {
  if (pct == null || pct === 0) return null;
  const up = pct > 0;
  return (
    <p className={`flex items-center gap-1.5 text-[15px] ${up ? "text-up" : "text-down"}`}>
      <Icon name={up ? "arrow-up-right" : "arrow-down-right"} size={16} />
      {Math.abs(pct)}% {up ? "more" : "less"} than your {noun}
    </p>
  );
}

/**
 * The day at a glance: three rings, and beside each number the one sentence
 * that says what it means. Every relative claim is against the member's own
 * 30-day normal, the same baseline the boards use.
 */
export default function YourDay({ day, baseline, today, date }: { day: DayCard; baseline: MemberBaseline; today: string; date: string }) {
  const heart = [
    day.hrvNow != null && baseline.hrv ? `Heart rate variability ${Math.round(day.hrvNow)} ms, usually ${Math.round(baseline.hrv)}.` : null,
    day.rhrNow != null && baseline.restingHr ? `Resting pulse ${Math.round(day.rhrNow)}, usually ${Math.round(baseline.restingHr)}.` : null,
  ].filter(Boolean).join(" ") || "Building your baseline from the first nights.";
  const strainToday = day.strainDate === today;
  const readings = [
    {
      key: "sleep" as const,
      value: day.sleepScore != null ? String(day.sleepScore) : "–",
      scale: "out of 100",
      line: day.sleepMinutes != null
        ? `You slept ${formatHours(day.sleepMinutes)}. Aim for ${formatHours(day.sleepNeedTonight)} tonight.`
        : `Aim for ${formatHours(day.sleepNeedTonight)} of sleep tonight.`,
      detail: <Change pct={day.sleepDelta} noun="usual night" />,
    },
    {
      key: "recovery" as const,
      value: day.recoveryPct != null ? String(day.recoveryPct) : "–",
      scale: "out of 100",
      line: recoveryWords(day.recoveryPct),
      detail: <p className="text-[15px] text-label-2">{heart}</p>,
    },
    {
      key: "strain" as const,
      value: day.strain != null ? day.strain.toFixed(1) : "–",
      scale: "out of 21",
      line: day.strain != null
        ? `${day.strainMinutes} minutes with your heart rate up ${strainToday ? "so far" : `on ${shortDay(day.strainDate)}`}.`
        : "No activity recorded yet today.",
      detail: <Change pct={day.strainDelta} noun="daily average" />,
    },
  ];
  const titles = { sleep: "Sleep", recovery: "Recovery", strain: "Strain" };

  return (
    <section aria-labelledby="your-day" className="flex flex-col gap-3 sm:gap-4">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
        <h2 id="your-day" className="section-title">Your day</h2>
        <p className="text-[17px] text-label-2">{date}</p>
      </div>
      <div className="grouped overflow-hidden sm:hidden">
        <div className="flex items-center gap-5 px-5 pb-[18px] pt-5">
          <Rings
            size={140}
            stroke={17}
            gap={3}
            rings={[
              { value: (day.sleepScore ?? 0) / 100, color: METRIC.sleep },
              { value: (day.recoveryPct ?? 0) / 100, color: METRIC.recovery },
              { value: (day.strain ?? 0) / 21, color: METRIC.strain },
            ]}
          />
          <ul className="flex min-w-0 flex-1 flex-col gap-2">
            {readings.map((r) => (
              <li key={r.key}>
                <PillarTag pillar={r.key} label={titles[r.key]} size={13} />
                <p className="flex items-end gap-1">
                  <span className="num text-[26px] leading-[1.1]">{r.value}</span>
                  <span className="pb-1 text-[13px] font-medium text-label-2">/{r.key === "strain" ? 21 : 100}</span>
                </p>
              </li>
            ))}
          </ul>
        </div>
        <ul className="rows border-t border-separator">
          <li className="flex items-center gap-3 px-5 py-3">
            <Icon name="heart-pulse" size={20} className="text-pillar-recovery" />
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold">{readings[1].line}</span>
              {day.hrvNow != null && baseline.hrv ? <span className="block text-[13px] text-label-2">HRV {Math.round(day.hrvNow)} ms, usually {Math.round(baseline.hrv)}</span> : null}
            </span>
          </li>
          <li className="flex items-center gap-3 px-5 py-3">
            <Icon name="moon" size={20} className="text-pillar-sleep" />
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold">Aim for {formatHours(day.sleepNeedTonight)} of sleep tonight.</span>
              {day.sleepMinutes != null && <span className="block text-[13px] text-label-2">You slept {formatHours(day.sleepMinutes)} last night</span>}
            </span>
          </li>
        </ul>
      </div>
      <div className="grouped hidden items-center gap-10 p-12 sm:flex lg:gap-16">
        <Rings
          size={300}
          stroke={34}
          gap={6}
          className="h-[240px] w-[240px] shrink-0 lg:h-[300px] lg:w-[300px]"
          label={`Sleep ${readings[0].value}, recovery ${readings[1].value}, strain ${readings[2].value}`}
          rings={[
            { value: (day.sleepScore ?? 0) / 100, color: METRIC.sleep },
            { value: (day.recoveryPct ?? 0) / 100, color: METRIC.recovery },
            { value: (day.strain ?? 0) / 21, color: METRIC.strain },
          ]}
        />
        <ul className="rows w-full min-w-0 flex-1">
          {readings.map((r) => (
            <li key={r.key} className="flex flex-col gap-3 py-6 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-8">
              <div className="w-[200px] shrink-0">
                <PillarTag pillar={r.key} label={titles[r.key]} />
                <p className="mt-1 flex items-end gap-2">
                  <span className="num text-[52px] leading-[1.05]">{r.value}</span>
                  <span className="pb-2 text-[15px] font-medium text-label-2">{r.scale}</span>
                </p>
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-[19px] font-semibold leading-snug">{r.line}</p>
                {r.detail}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
