/**
 * Activity-style rings: each score is an arc starting at twelve o'clock and
 * running clockwise over a track of its own colour, with round ends. One ring
 * is a gauge; three concentric ones are the day rings (sleep, recovery,
 * strain) used on Me, the TV welcome and the join flow.
 */
export interface RingSpec {
  /** 0..1 of the way round. */
  value: number;
  color: string;
}

export function Rings({ rings, size, stroke, gap = 4, className = "", label }: { rings: RingSpec[]; size: number; stroke: number; gap?: number; className?: string; label?: string }) {
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      width={size}
      height={size}
      className={`-rotate-90 ${className}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {rings.map((ring, i) => {
        const r = size / 2 - stroke / 2 - i * (stroke + gap);
        if (r <= stroke / 2) return null;
        const c = 2 * Math.PI * r;
        const v = Math.max(0, Math.min(1, ring.value));
        return (
          <g key={i}>
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={ring.color} strokeOpacity={0.2} strokeWidth={stroke} />
            {v > 0 && (
              <circle
                className="ring-arc"
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={ring.color}
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeDasharray={`${c * v} ${c}`}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** A single ring with content in the middle. `className` can size it responsively instead of `size`. */
export default function Ring({
  value,
  color,
  size = 84,
  stroke = 10,
  className,
  children,
}: {
  /** 0–100 fill of the arc. */
  value: number;
  color: string;
  size?: number;
  stroke?: number;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <span className={`relative inline-block shrink-0 ${className ?? ""}`} style={className ? undefined : { width: size, height: size }}>
      <Rings rings={[{ value: value / 100, color }]} size={size} stroke={stroke} className="h-full w-full" />
      <span className="absolute inset-0 flex flex-col items-center justify-center leading-none">{children}</span>
    </span>
  );
}
