import Icon, { PILLAR_ICON, PILLAR_TEXT } from "@/components/Icon";
import type { BoardKey } from "@/lib/boards";
import { SITE_TITLE } from "@/lib/copy";
import { CODE, METRIC } from "@/lib/theme";

export const metadata = { title: `How it works — ${SITE_TITLE}` };
/** Rendered per request like every page: the root layout reads the request's nonce and session. */
export const dynamic = "force-dynamic";

/**
 * Every number the boards show, explained once so no board has to explain
 * itself. The weights, bands and examples below are the ones lib/scores/*,
 * lib/baselines.ts and lib/daily-boards.ts actually use: when a weight or a
 * threshold changes there, it changes here in the same commit.
 */
type Pillar = {
  key: BoardKey;
  name: string;
  range: string;
  lead: string;
  body: string;
  /** What goes into the score, and each part's weight in percent. */
  parts?: [string, number][];
  /** How to read the number: name, range, share of the bar, colour. */
  bands?: [string, string, number, string][];
  /** Heart-rate-up minutes and the strain they earn. */
  examples?: [string, string][];
};

const PILLARS: Pillar[] = [
  {
    key: "sleep",
    name: "Sleep",
    range: "0 to 100",
    lead: "How well last night covered what your body needed.",
    body: "Your sleep need starts at eight hours and moves towards your own average. Sleeping longer than you need is never penalised.",
    parts: [["Time asleep against your need", 50], ["Deep and REM sleep", 25], ["Efficiency against your normal", 25]],
  },
  {
    key: "recovery",
    name: "Recovery",
    range: "0 to 100",
    lead: "How ready your body is today, compared with your last 30 days.",
    body: "A high number means your heart is calmer and more variable than usual, which is when hard training pays off.",
    parts: [["Heart rate variability", 60], ["Resting heart rate", 25], ["Last night's sleep", 15]],
    bands: [["Run down", "below 34", 34, CODE.rose], ["Moderate", "34 to 66", 33, CODE.lime], ["Recovered", "67 and above", 33, CODE.mint]],
  },
  {
    key: "strain",
    name: "Strain",
    range: "0 to 21",
    lead: "What the day asked of your body.",
    body: "Minutes with your heart rate up, weighted by zone, on a curve that gets harder to climb. An all-out minute counts three times a gentle one.",
    examples: [["15 min", "4.6"], ["30 min", "8.3"], ["1 hour", "13.3"], ["2 hours", "18.2"], ["3 hours", "20.0"]],
  },
  {
    key: "health",
    name: "Fitness",
    range: "100 is the group average",
    lead: "The strength of your engine, and whether it is improving.",
    body: "Your VO₂ max is only compared with people wearing the same kind of watch. Your own 90-day trend counts as much as where you stand today.",
    parts: [["VO₂ max, same device", 35], ["Resting heart rate", 30], ["Your 90-day trend", 35]],
    bands: [["Below the group", "under 90", 40, "var(--label-3)"], ["Around average", "90 to 110", 20, "var(--label-2)"], ["Above the group", "over 110", 40, CODE.lime]],
  },
];

const SHADES = [1, 0.7, 0.4];

function Label({ children }: { children: React.ReactNode }) {
  return <p className="text-[15px] font-semibold">{children}</p>;
}

export default function AboutPage() {
  return (
    <div>
      <header className="pb-12">
        <h1 className="large-title">How it works</h1>
        <p className="mt-3.5 max-w-[760px] text-[19px] leading-relaxed text-label-2 sm:text-[21px]">
          Four scores, each worked out from the one daily summary your watch already keeps. Personal signals are judged against your own normal, so different watches stay fair.
        </p>
      </header>

      {PILLARS.map((p) => (
        <section key={p.key} aria-labelledby={`${p.key}-title`} className="grid grid-cols-1 gap-6 border-t border-separator py-11 md:grid-cols-[360px_minmax(0,1fr)] md:gap-16">
          <div className="flex items-center gap-4 md:flex-col md:items-start md:gap-3.5">
            <span className="grid h-14 w-14 place-items-center rounded-[14px]" style={{ background: `color-mix(in srgb, ${METRIC[p.key]} 15%, transparent)` }}>
              <Icon name={PILLAR_ICON[p.key]} size={28} className={PILLAR_TEXT[p.key]} />
            </span>
            <div>
              <h2 id={`${p.key}-title`} className="font-display text-[30px] font-bold tracking-[-0.013em]">{p.name}</h2>
              <p className={`text-[17px] font-medium ${PILLAR_TEXT[p.key]}`}>{p.range}</p>
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-6">
            <div className="flex flex-col gap-2.5">
              <p className="text-[22px] font-semibold leading-snug">{p.lead}</p>
              <p className="text-[17px] leading-relaxed text-label-2">{p.body}</p>
            </div>

            {p.parts && (
              <div className="flex flex-col gap-3">
                <Label>What goes into it</Label>
                <div className="flex h-3 gap-[3px]" role="img" aria-label={p.parts.map(([n, w]) => `${n} ${w}%`).join(", ")}>
                  {p.parts.map(([n, w], i) => (
                    <span key={n} className="h-3 rounded-full" style={{ flexGrow: w, flexBasis: 0, background: METRIC[p.key], opacity: SHADES[i] }} />
                  ))}
                </div>
                <ul className="flex max-w-[420px] flex-col gap-2.5">
                  {p.parts.map(([n, w], i) => (
                    <li key={n} className="flex items-center gap-2 text-[15px]">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: METRIC[p.key], opacity: SHADES[i] }} />
                      <span className="flex-1 text-label-2">{n}</span>
                      <span className="font-semibold">{w}%</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {p.bands && (
              <div className="flex flex-col gap-3">
                <Label>How to read it</Label>
                <div className="flex gap-[3px]">
                  {p.bands.map(([n, range, w, color]) => (
                    <div key={n} className="flex min-w-0 flex-col gap-2.5" style={{ flexGrow: w, flexBasis: 0 }}>
                      <span className="h-3 rounded-full" style={{ background: color }} />
                      <span>
                        <span className="block text-[15px] font-semibold">{n}</span>
                        <span className="block text-[13px] text-label-2">{range}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {p.examples && (
              <div className="flex flex-col gap-3">
                <Label>Heart-rate-up minutes and the strain they earn</Label>
                <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
                  {p.examples.map(([minutes, strain]) => (
                    <li key={minutes} className="flex flex-col gap-1 rounded-[14px] bg-grouped px-4 py-3.5">
                      <span className={`num text-[28px] ${PILLAR_TEXT[p.key]}`}>{strain}</span>
                      <span className="text-[13px] text-label-2">{minutes}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      ))}

      <p className="flex items-center gap-3.5 border-t border-separator pt-8 text-[17px] text-label-2">
        <Icon name="info" size={20} />
        A friendly competition, not a medical measurement. Every day follows Berlin time.
      </p>
    </div>
  );
}
