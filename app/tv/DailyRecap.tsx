import Icon, { PILLAR_ICON, PILLAR_TEXT } from "@/components/Icon";
import type { DailyEdition } from "@/lib/daily-boards";
import { TvHeader } from "./Poster";
import { RECAP_ROWS_PER_PAGE } from "./posters";

const SCALE: Record<string, string> = { sleep: "out of 100", recovery: "out of 100", strain: "out of 21" };

/** Yesterday's winners: three cards, each with its winner up top and the next five below. */
export default function DailyRecap({ edition, pageIndex, pageCount }: { edition: DailyEdition; pageIndex: number; pageCount: number }) {
  const start = pageIndex * RECAP_ROWS_PER_PAGE;
  return (
    <>
      <TvHeader icon="calendar-check" label={pageCount > 1 ? `Yesterday's winners, ${pageIndex + 1} of ${pageCount}` : "Yesterday's winners"} period={{ label: "", detail: edition.dateLabel }} />
      <div className="tv-recap">
        {edition.boards.map((board) => {
          const entries = board.entries.slice(start, start + RECAP_ROWS_PER_PAGE);
          const [winner, ...rest] = pageIndex === 0 ? entries : [undefined, ...entries];
          return (
            <section key={board.key} className="tv-recap-card" aria-label={`${board.title} standings`}>
              <p className={`tv-pillar ${PILLAR_TEXT[board.key]}`}>
                <Icon name={PILLAR_ICON[board.key]} />
                {board.title}
              </p>
              {winner && (
                <div className="tv-recap-winner">
                  <p className="tv-recap-name" title={winner.displayName}>{winner.displayName}</p>
                  <p className="tv-score">
                    <span className={`tv-score-value ${PILLAR_TEXT[board.key]}`}>{winner.value}</span>
                    <span className="tv-score-scale">{SCALE[board.key]}</span>
                  </p>
                </div>
              )}
              {rest.length === 0 ? (
                <p className="tv-recap-missing">{board.entries.length === 0 ? "No scores for this date." : winner ? "Nobody else scored." : "No more scores on this board."}</p>
              ) : (
                <ol start={start + (pageIndex === 0 ? 2 : 1)}>
                  {rest.map((entry) => entry && (
                    <li key={entry.userId} className="tv-recap-row">
                      <span className="tv-rank">{entry.rank}</span>
                      <span className="tv-name" title={entry.displayName}>{entry.displayName}</span>
                      <span className="tv-value">{entry.value}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
