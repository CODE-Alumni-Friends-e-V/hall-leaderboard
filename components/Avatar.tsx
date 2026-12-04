/**
 * A member's initial in a circle. Leaders take their pillar's colour with a
 * black initial; the viewer's own row uses a lighter grey so it still reads
 * against the row highlight.
 */
export default function Avatar({
  name,
  size = 28,
  fill,
  tone = "default",
  className = "",
}: {
  name: string;
  size?: number;
  /** A pillar colour for a leader. */
  fill?: string;
  tone?: "default" | "you" | "inverse";
  className?: string;
}) {
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  const toneClass = fill ? "text-black" : tone === "you" ? "bg-[var(--you-avatar)] text-label" : tone === "inverse" ? "bg-label text-on-label" : "bg-elevated text-label";
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full font-semibold leading-none ${toneClass} ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42), ...(fill ? { background: fill } : {}) }}
    >
      {initial}
    </span>
  );
}
