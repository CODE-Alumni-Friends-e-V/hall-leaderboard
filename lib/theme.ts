import type { BoardKey } from "./boards";

/**
 * The palette, in one place. Tailwind (tailwind.config.ts) and every component
 * read from here; no other file may contain a colour hex except globals.css
 * (the neutral tokens), public/icon.svg, and QrJoinBadge (a QR must be dark on
 * white whatever the theme, because phone cameras decode inverted codes badly).
 *
 * Light-mode rules, checked by scripts/check-palette.sh and the smoke suite:
 *   • Lime, mint and rose are FILLS. Text on them is ON_ACCENT (black).
 *     As text on the page background they fail contrast in light mode, so
 *     text uses the theme-aware tokens `text-accent`, `text-up`, `text-down`
 *     (CSS variables that are the brand colour in dark and a darker relative
 *     in light) — never `text-brass`, `text-forest` or `text-brick`.
 *   • Orchid and rose are the only brand colours dark enough to be text on
 *     white; pumpkin is a fill only.
 *   • `--text-3` (55% alpha) is for 11 px caps and decoration; sentences use
 *     `--text-2`.
 */

/** The five CODE Berlin brand colours. */
export const CODE = {
  lime: "#C9FE6E",
  mint: "#33DE7B",
  rose: "#FD73C6",
  orchid: "#8170EF",
  pumpkin: "#ED6D2D",
} as const;

/** Slightly darker shades for hover and pressed states of the fills. */
export const SOFT = {
  lime: "#B8F259",
  mint: "#2BC46C",
  orchid: "#6E5CE0",
} as const;

/** Text colour on any CODE fill. Black on every one of the five. */
export const ON_ACCENT = "#000000";

/** Neutrals are CSS variables so [data-theme] swaps them. */
export const NEUTRAL = {
  bg: "var(--bg)",
  surface: "var(--surface)",
  surface2: "var(--surface-2)",
  text: "var(--text)",
  text2: "var(--text-2)",
  text3: "var(--text-3)",
  line: "var(--line)",
  wash: "var(--wash)",
  accentText: "var(--accent-text)",
  upText: "var(--up-text)",
  downText: "var(--down-text)",
} as const;

/** One colour per pillar; the TV posters and the board cards agree by construction. */
export const METRIC: Record<BoardKey, string> = {
  strain: CODE.pumpkin,
  sleep: CODE.orchid,
  recovery: CODE.mint,
  health: CODE.lime,
};

/** Device tiles on the join page carry their maker's colour. */
export const DEVICE_TILE = { fitbit: "#00B0B9" } as const;

/** Highlights, CTAs, champions. */
export const ACCENT = CODE.lime;

/** Recovery bands: mint ≥ 67, lime 34–66, rose below. Every ring and value on a 0–100 recovery score uses this. */
export function bandColor(score: number): string {
  return score >= 67 ? CODE.mint : score >= 34 ? CODE.lime : CODE.rose;
}

/** localStorage key for the light-mode choice; read before paint in app/layout.tsx. */
export const THEME_STORAGE_KEY = "fl-theme";
