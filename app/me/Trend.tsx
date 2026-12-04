import Link from "next/link";
import { isoDaysAgo } from "@/lib/clock";
import type { TrendSeries } from "@/lib/me";
import { METRIC } from "@/lib/theme";

const thousands = new Intl.NumberFormat("en-US");

/** The metrics the picker offers, mapped onto the series lib/me.ts builds. */
export const TRENDS = [
  { key: "sleep", label: "Sleep", series: "Sleep score", summary: "Average sleep score", color: METRIC.sleep, format: (v: number) => String(Math.round(v)) },
  { key: "hrv", label: "Heart rate variability", series: "Recovery (HRV)", summary: "Average heart rate variability", color: METRIC.recovery, format: (v: number) => `${Math.round(v)} ms` },
  { key: "rhr", label: "Resting heart rate", series: "Resting HR", summary: "Average resting heart rate", color: METRIC.health, format: (v: number) => `${Math.round(v)} bpm` },
  { key: "steps", label: "Steps", series: "Steps", summary: "Average steps a day", color: METRIC.strain, format: (v: number) => thousands.format(Math.round(v)) },
  { key: "zone", label: "Zone minutes", series: "Active Zone Minutes", summary: "Average zone minutes a day", color: METRIC.strain, format: (v: number) => `${Math.round(v)} min` },
] as const;

const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

/**
 * Thirty days as bars, one metric at a time, the way Health shows a trend.
 * The picker is plain links, so it works without JavaScript.
 */
export default function Trend({ trends, selected }: { trends: TrendSeries[]; selected: string }) {
  const pick = TRENDS.find((t) => t.key === selected) ?? TRENDS[0];
  const values = trends.find((t) => t.label === pick.series)?.values ?? [];
  const present = values.filter((v): v is number => v != null);
  const max = present.length ? Math.max(...present) : 0;
  const min = present.length ? Math.min(...present) : 0;
  const floor = Math.max(0, min - (max - min));
  const average = present.length ? present.reduce((a, b) => a + b, 0) / present.length : null;
  const ticks = [29, 22, 15, 8].map((ago) => dayLabel(isoDaysAgo(ago)));

  return (
    <div className="grouped flex flex-col gap-6 px-5 pb-6 pt-5 sm:px-7 sm:pb-7 sm:pt-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[15px] font-medium text-label-2">{pick.summary}</p>
          <p className="mt-0.5 flex items-end gap-2">
            <span className="num text-[40px] leading-[1.05]">{average != null ? pick.format(average) : "–"}</span>
            <span className="pb-1.5 text-[15px] font-medium text-label-2">{dayLabel(isoDaysAgo(29))} – {dayLabel(isoDaysAgo(0))}</span>
          </p>
        </div>
        <nav aria-label="Trend metric" className="segmented !rounded-[10px] overflow-x-auto">
          {TRENDS.map((t) => (
            <Link key={t.key} href={`/me?trend=${t.key}#trend`} prefetch={false} scroll={false} aria-current={t.key === pick.key ? "page" : undefined} className="!px-3.5 !text-[13px]">
              {t.label}
            </Link>
          ))}
        </nav>
      </div>
      {present.length < 2 ? (
        <p className="py-12 text-center text-[15px] text-label-2">Not enough days yet. A trend appears after a few syncs.</p>
      ) : (
        <div className="flex h-[180px] items-end gap-[3px] sm:gap-2" role="img" aria-label={`${pick.label}, last 30 days, average ${average != null ? pick.format(average) : "unknown"}`}>
          {values.map((v, i) => (
            <span
              key={i}
              className="flex-1 rounded-[4px]"
              style={{
                height: v == null ? 4 : `${Math.max(4, ((v - floor) / (max - floor || 1)) * 100)}%`,
                background: v == null ? "var(--elevated)" : pick.color,
                opacity: v == null ? 1 : i === values.length - 1 ? 1 : 0.4,
              }}
            />
          ))}
        </div>
      )}
      <div className="flex justify-between text-[13px] text-label-2" aria-hidden="true">
        {ticks.map((t) => <span key={t}>{t}</span>)}
        <span>Today</span>
      </div>
    </div>
  );
}
