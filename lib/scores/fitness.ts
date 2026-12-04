import type { DailyMetricRow, Source } from "@/db/schema";
import { avg, clamp, present } from "../stats";

/**
 * How many index points one percent of 90-day engine improvement is worth.
 * A 5% resting-HR drop over a season maps to +40 — a big, earned move.
 */
const TREND_SLOPE = 8;

/**
 * Health composite: VO₂ max level (35%) + resting HR level (30%) + the 90-day
 * engine TREND (35%) — the direction of the member's own VO₂ max and resting
 * HR, each measured against their own past.
 *
 * The trend carries the largest weight deliberately: consumer VO₂ estimates
 * are often inaccurate in ABSOLUTE terms, but their errors are systematic per
 * device — a watch that flatters you today flattered you last month too, so
 * improvement is real even where the level is not trustworthy. Levels keep
 * their guards (VO₂ compared only within same-device peers, resting HR club-
 * wide); weights renormalize over whatever a member actually has.
 */
export function healthScores(
  entries: {
    userId: string;
    rhr: number | null;
    vo2: number | null;
    vo2Source?: Source | null;
    /** 90-day engine improvement, percent. Null = not enough history yet. */
    trendPct?: number | null;
  }[],
): Map<string, number> {
  const out = new Map<string, number>();
  // Index scale: 100 = group average (readable at a glance, nobody pinned).
  // Null when nobody has a resting heart rate; the other components still score.
  const rhrMean = avg(present(entries.map((e) => e.rhr)));
  const clampIndex = (v: number) => clamp(v, 10, 200);

  /**
   * VO₂ max is a vendor estimate, not a measurement — Apple derives it from
   * outdoor walks and runs, Fitbit from its own model, and the two disagree on
   * the same body. Comparing them directly ranks the algorithm as much as the
   * person, so each member is measured against the average of people wearing
   * the SAME device. Resting heart rate stays group-wide: it is an actual
   * reading and comparable to within a couple of beats.
   */
  const vo2MeanBySource = new Map<string, number>();
  for (const e of entries) {
    if (e.vo2 == null) continue;
    const key = e.vo2Source ?? "unknown";
    const peers = entries.filter((o) => o.vo2 != null && (o.vo2Source ?? "unknown") === key);
    // One person on a device is their own average, which tells us nothing.
    if (peers.length > 1) {
      vo2MeanBySource.set(key, peers.reduce((a, o) => a + o.vo2!, 0) / peers.length);
    }
  }

  for (const e of entries) {
    let total = 0;
    let weight = 0;
    if (e.rhr != null && rhrMean) {
      total += 0.3 * clampIndex((rhrMean / e.rhr) * 100); // lower HR = higher score
      weight += 0.3;
    }
    const peerMean = e.vo2 != null ? vo2MeanBySource.get(e.vo2Source ?? "unknown") : undefined;
    if (e.vo2 != null && peerMean) {
      total += 0.35 * clampIndex((e.vo2 / peerMean) * 100);
      weight += 0.35;
    }
    if (e.trendPct != null) {
      total += 0.35 * clampIndex(100 + e.trendPct * TREND_SLOPE);
      weight += 0.35;
    }
    // Renormalized like every other score here: a missing signal shrinks the
    // divisor, it never counts as zero.
    if (weight > 0) out.set(e.userId, Math.round(total / weight));
  }
  return out;
}

/** Fewer prior days than this and the trend stays null rather than guessed. */
const TREND_MIN_PRIOR_DAYS = 7;

/**
 * 90-day engine trend per member: how their own resting HR and VO₂ max moved,
 * the rows on or after `splitIso` versus the rows before it. Self-relative on
 * purpose — a device that flatters VO₂ today flattered it last month too, so
 * the direction is honest even where the absolute number is not. Members
 * with too little prior history get null and their fitness score
 * renormalizes over its level components.
 */
export function engineTrends(
  allByUser: Map<string, DailyMetricRow[]>,
  splitIso: string,
): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const mean = (rows: DailyMetricRow[], pick: (r: DailyMetricRow) => number | null) =>
    avg(present(rows.map(pick)));
  for (const [userId, all] of allByUser) {
    const recent = all.filter((r) => r.date >= splitIso);
    const before = all.filter((r) => r.date < splitIso);
    if (before.length < TREND_MIN_PRIOR_DAYS) {
      out.set(userId, null);
      continue;
    }
    const rhrNow = mean(recent, (r) => r.restingHeartRate);
    const rhrThen = mean(before, (r) => r.restingHeartRate);
    const vo2Now = mean(recent, (r) => r.vo2maxEstimate);
    const vo2Then = mean(before, (r) => r.vo2maxEstimate);
    const parts: number[] = [];
    if (rhrNow != null && rhrThen) parts.push(((rhrThen - rhrNow) / rhrThen) * 100); // lower is better
    if (vo2Now != null && vo2Then) parts.push(((vo2Now - vo2Then) / vo2Then) * 100);
    out.set(userId, avg(parts));
  }
  return out;
}
