import Icon, { PILLAR_ICON, PILLAR_TEXT } from "@/components/Icon";
import { Rings } from "@/components/Ring";
import type { BoardKey } from "@/lib/boards";
import { METRIC } from "@/lib/theme";
import type { PersonRow, PosterSpec } from "./posters";

export type PosterProps = { spec: Extract<PosterSpec, { kind: "poster" }> };

/** Every slide heads itself the same way: what it is on the left, when on the right. */
export function TvHeader({ pillar, icon, label, period }: { pillar?: BoardKey; icon?: Parameters<typeof Icon>[0]["name"]; label: string; period?: { label: string; detail: string; live?: boolean } }) {
  return (
    <header className="tv-header">
      <p className={`tv-pillar ${pillar ? PILLAR_TEXT[pillar] : ""}`}>
        <Icon name={pillar ? PILLAR_ICON[pillar] : icon ?? "sparkles"} />
        {label}
      </p>
      {period && (
        <p className="tv-when">
          {period.live && <i className="tv-live" aria-hidden="true" />}
          {period.label && <b>{period.label}</b>}
          <span>{period.detail}</span>
        </p>
      )}
    </header>
  );
}

function PosterRow({ row, rank, leader, pillar, showMovement }: { row: PersonRow; rank: number; leader: boolean; pillar: BoardKey; showMovement: boolean }) {
  const tint = METRIC[pillar];
  return (
    <li className={`tv-row ${leader ? "tv-row-leader" : ""}`} style={leader ? { background: `color-mix(in srgb, ${tint} 16%, transparent)` } : undefined}>
      <span className={`tv-rank ${leader ? PILLAR_TEXT[pillar] : ""}`}>{rank}</span>
      <span className="tv-avatar" style={leader ? { background: tint } : undefined} aria-hidden="true">{Array.from(row.name)[0]?.toUpperCase()}</span>
      <span className="tv-name" title={row.name}>{row.name}</span>
      <span className="tv-meter" aria-hidden="true"><span style={{ width: `${Math.max(2, row.meter * 100)}%`, background: tint }} /></span>
      {showMovement && (
        <span className={`tv-move ${row.delta ? (row.delta > 0 ? "text-up" : "text-down") : "text-label-3"}`}>
          {row.delta ? (
            <>
              <Icon name={row.delta > 0 ? "arrow-up" : "arrow-down"} strokeWidth={2.5} />
              {Math.abs(row.delta)}
            </>
          ) : "–"}
        </span>
      )}
      <span className={`tv-value ${leader ? PILLAR_TEXT[pillar] : ""}`}>{row.value}</span>
    </li>
  );
}

/**
 * One question per slide, answered in three seconds from ten metres: the
 * answer as a sentence, the number, then the standings for anyone looking
 * for themselves.
 */
export default function Poster({ spec }: PosterProps) {
  const { pillar, lead, value, scaleHint, caption, rows, coverage } = spec;
  return (
    <>
      <TvHeader pillar={pillar} label={spec.title} period={spec.period} />
      {rows.length === 0 ? (
        <div className="tv-waiting">
          <Rings size={360} stroke={34} gap={8} rings={[{ value: 0, color: METRIC.sleep }, { value: 0, color: METRIC.recovery }, { value: 0, color: METRIC.strain }]} />
          <div className="tv-waiting-text">
            <h1>{lead}</h1>
            <p>{spec.fallback ?? "Scores appear here as watches sync."}</p>
          </div>
        </div>
      ) : (
        <div className="tv-body">
          <div className="tv-answer">
            <h1 className="tv-headline">{lead}</h1>
            <p className="tv-score">
              <span className={`tv-score-value ${PILLAR_TEXT[pillar]}`}>{value}</span>
              {scaleHint && <span className="tv-score-scale">{scaleHint}</span>}
            </p>
            <p className="tv-caption">{caption}</p>
          </div>
          <div className="tv-standings">
            <ol aria-label={`${spec.title} standings`}>
              {rows.map((row, i) => (
                <PosterRow key={row.userId} row={row} rank={row.rank ?? i + 1} leader={(row.rank ?? i + 1) === 1} pillar={pillar} showMovement={spec.showMovement === true} />
              ))}
            </ol>
            {coverage && <p className="tv-coverage">{coverage}</p>}
          </div>
        </div>
      )}
    </>
  );
}
