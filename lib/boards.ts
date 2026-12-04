import type { AvatarOptions } from "./avatar";
import { clamp } from "./stats";

/**
 * What a board is, independent of how it is scored: its key, its copy, the
 * unit its value carries, and the scale a ring fills against. Consumers read
 * `value`, `unit` and `ringPct` from entries and never parse a formatted
 * string; the scale lives here once instead of in every component.
 */

/** Ring fill is (score − min) / (max − min), clamped to 0..1. */
export interface BoardScale {
  min: number;
  max: number;
}

export interface BoardMeta {
  key: string;
  title: string;
  emoji: string;
  /** One line, for /about and the TV. Never printed on a board card. */
  subtitle: string;
  /** What the number is out of, for the mono card label ("SLEEP · 0–100"). */
  range: string;
  /** Shown after the value; empty when the number stands alone. */
  unit: string;
  scale: BoardScale;
  /** The number only, never the unit. */
  format: (score: number) => string;
}

export const BOARD_META = [
  {
    key: "strain",
    title: "Strain",
    emoji: "🔥",
    subtitle: "Zone-weighted effort across the whole day.",
    range: "0–21",
    unit: "",
    scale: { min: 0, max: 21 },
    format: (s: number) => s.toFixed(1),
  },
  {
    key: "sleep",
    title: "Sleep",
    emoji: "😴",
    subtitle: "How well the night covered your own sleep need.",
    range: "0–100",
    unit: "",
    scale: { min: 0, max: 100 },
    format: (s: number) => `${Math.round(s)}`,
  },
  {
    key: "recovery",
    title: "Recovery",
    emoji: "🔋",
    subtitle: "How ready you are against your own 30-day normal.",
    range: "0–100",
    unit: "",
    scale: { min: 0, max: 100 },
    format: (s: number) => `${Math.round(s)}`,
  },
  {
    key: "health",
    title: "Fitness",
    emoji: "❤️",
    subtitle: "Engine, heart and the 90-day trend.",
    range: "100 = average",
    unit: "",
    // 100 is the group average, so the ring is half full at average.
    scale: { min: 50, max: 150 },
    format: (s: number) => `${Math.round(s)}`,
  },
] as const satisfies readonly BoardMeta[];

export type BoardKey = (typeof BOARD_META)[number]["key"];

/** The order people read the pillars in: the night, the morning, the day, then the long view. */
export const DISPLAY_ORDER: readonly BoardKey[] = ["sleep", "recovery", "strain", "health"];

/** Sorts anything keyed by board into DISPLAY_ORDER. */
export function inDisplayOrder<T extends { key: BoardKey }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => DISPLAY_ORDER.indexOf(a.key) - DISPLAY_ORDER.indexOf(b.key));
}

export function boardMeta(key: BoardKey): BoardMeta {
  return BOARD_META.find((m) => m.key === key)!;
}

export function ringPctOf(scale: BoardScale, score: number): number {
  return clamp((score - scale.min) / (scale.max - scale.min), 0, 1) * 100;
}

/** Anyone who appears on a public surface. `userId` is the identity; the name is display only. */
export interface Person {
  userId: string;
  displayName: string;
  avatarEmoji: string;
  avatarOptions: AvatarOptions | null;
}

export interface BoardEntry extends Person {
  rank: number;
  /** Sort key, higher = better. Raw scale of the board. */
  score: number;
  /** The formatted number only, e.g. "78", "12.4". */
  value: string;
  /** Shown after the value; empty when the number stands alone. */
  unit: string;
  /** 0..100 against the board's scale, for rings. */
  ringPct: number;
  /** Raw numbers behind the score — only ever set on the viewer's own row. */
  selfDetail: string | null;
  /** Previous-window rank minus current rank (positive = climbed). */
  delta: number | null;
  prevRank: number | null;
  /**
   * Days since this member's newest data. Null when current. Set once their
   * watch has stopped reaching us, so a frozen number is visibly frozen rather
   * than quietly wrong.
   */
  staleDays: number | null;
}

export interface Board {
  key: BoardKey;
  title: string;
  emoji: string;
  subtitle: string;
  /** What the number is out of ("0–100"), for the card's mono label. */
  range: string;
  unit: string;
  entries: BoardEntry[];
}

/** Value and unit as one string, for prose and rows ("12.4"; the unit follows when there is one). */
export const formatEntry = (e: { value: string; unit: string }) => (e.unit ? `${e.value} ${e.unit}` : e.value);
