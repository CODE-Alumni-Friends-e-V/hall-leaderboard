import { PILLAR_TEXT } from "@/components/Icon";
import { Rings } from "@/components/Ring";
import type { BoardKey } from "@/lib/boards";
import { boardDateLabel } from "@/lib/daily-boards";
import type { Newcomer } from "@/lib/leaderboards";
import { METRIC } from "@/lib/theme";
import { todayIso } from "@/lib/clock";
import { TvHeader } from "./Poster";

/**
 * The welcome moment: someone who joined minutes ago is still standing in
 * front of the screen, and their name appearing is the proof it worked. Only
 * members with numbers behind their name get here (app/tv/posters.ts).
 */
export default function WelcomeSlide({ newcomer, scores }: { newcomer: Newcomer; scores: { key: BoardKey; title: string; value: string; fill: number }[] }) {
  const fill = (key: BoardKey) => scores.find((s) => s.key === key)?.fill ?? 0;
  return (
    <>
      <TvHeader icon="sparkles" label="Just joined" period={{ label: "Now", detail: boardDateLabel(todayIso()) }} />
      <div className="tv-welcome">
        <div className="tv-welcome-rings">
          <Rings size={440} stroke={40} gap={8} rings={[{ value: fill("sleep"), color: METRIC.sleep }, { value: fill("recovery"), color: METRIC.recovery }, { value: fill("strain"), color: METRIC.strain }]} />
          <span className="tv-welcome-avatar" aria-hidden="true">{Array.from(newcomer.displayName)[0]?.toUpperCase()}</span>
        </div>
        <div className="tv-welcome-text">
          <p className="tv-welcome-greeting">Welcome to the boards</p>
          <h1 className="tv-welcome-name">{newcomer.displayName}</h1>
          <p className="tv-welcome-proof">First scores are in, on {newcomer.boardsLanded} of {newcomer.boardsTotal} boards.</p>
          {scores.length > 0 && (
            <div className="tv-welcome-legend">
              {scores.map((s) => (
                <div key={s.key}>
                  <p className={PILLAR_TEXT[s.key]}>{s.title}</p>
                  <strong>{s.value}</strong>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
