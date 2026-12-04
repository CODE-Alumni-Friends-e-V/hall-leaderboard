import { DAY_LOAD_K } from "../scores";
import { SCOPE, whoopCollect } from "../whoop";
import { addDays, localDateOf, type PartialMetrics, type ProviderFetch } from "./types";

/**
 * WHOOP → daily_metrics mapper.
 *
 * Date attribution follows the rules the Google provider already established,
 * because the boards compare across providers and an off-by-one day is silent:
 *   • sleep is attributed to the LOCAL WAKE-UP date, naps excluded, longest wins
 *   • cycles and recoveries are attributed to the day the cycle's sleep WOKE UP
 *     on (see `cycleDay`), which is the day WHOOP's own app files them under
 * Everything uses each record's own `timezone_offset`, never the server's clock.
 */

/** WHOOP scores that are still computing, or that it could not score at all. */
const SCORED = "SCORED";

/**
 * The slices of WHOOP's v2 records this mapper reads. Everything is optional
 * because the API omits fields on unscored or partial records; the guards
 * below are the same ones the untyped version had.
 */
interface WhoopCycle {
  id: number;
  start?: string;
  timezone_offset?: string;
  score_state?: string;
  score?: { strain?: number | null };
}
interface WhoopRecovery {
  cycle_id: number;
  score_state?: string;
  score?: {
    resting_heart_rate?: number | null;
    hrv_rmssd_milli?: number | null;
    recovery_score?: number | null;
  };
}
interface WhoopStageSummary {
  total_in_bed_time_milli?: number | null;
  total_awake_time_milli?: number | null;
  total_slow_wave_sleep_time_milli?: number | null;
  total_rem_sleep_time_milli?: number | null;
}
interface WhoopSleep {
  cycle_id?: number;
  nap?: boolean;
  score_state?: string;
  end?: string;
  timezone_offset?: string;
  score?: {
    stage_summary?: WhoopStageSummary | null;
    sleep_efficiency_percentage?: number | null;
    respiratory_rate?: number | null;
  };
}

/** Time asleep = in bed minus awake, as WHOOP defines it. */
const asleepMs = (st: WhoopStageSummary): number =>
  (st.total_in_bed_time_milli ?? 0) - (st.total_awake_time_milli ?? 0);

/**
 * WHOOP's strain is a 0–21 logarithmic scale — the same shape as `dayStrain()`
 * in lib/scores/strain.ts, which is modelled on it. Inverting that curve gives the day
 * load whose day strain is exactly the number WHOOP showed, so a WHOOP member
 * sees their own figure on the board.
 *
 * The arithmetic is exact; the EQUIVALENCE is an assumption. WHOOP derives strain
 * from all-day cardiovascular load while Fitbit's zones count elevated-heart-rate
 * minutes, so treat this like the Apple constant: calibrate against per-source
 * medians once there is real data from both.
 */
export function loadFromStrain(strain: number, k = DAY_LOAD_K): number {
  const s = Math.max(0, Math.min(20.99, strain)); // 21 would divide by zero
  return -k * Math.log(1 - s / 21) || 0; // `|| 0` turns the -0 at strain 0 into +0
}

/** Whole minutes for the integer AZM column; `loadFromStrain` keeps the exact value. */
export function strainToAzm(strain: number, k = DAY_LOAD_K): number {
  return Math.round(loadFromStrain(strain, k)) || 0;
}

/**
 * WHOOP's docs show `hrv_rmssd_milli` in the tens (their published member
 * average is ~64 ms), but several community wrappers report v1 returning
 * seconds (0.0709). Rather than hardcode a guess that fails silently — a 1000×
 * error would poison every recovery baseline invisibly — detect the unit and
 * throw on anything that is neither.
 */
export function normalizeHrv(raw: number): number {
  if (raw >= 5 && raw <= 300) return raw; // already milliseconds
  if (raw > 0 && raw < 1) return raw * 1000; // seconds
  throw new Error(`WHOOP HRV out of every plausible range: ${raw}`);
}

const minutes = (milli: number | null | undefined): number | null =>
  milli == null ? null : Math.round(milli / 60000);

const HALF_DAY_MS = 12 * 60 * 60 * 1000;

/**
 * The day a WHOOP cycle counts for: the local date its member woke up on.
 *
 * A cycle runs from falling asleep to falling asleep again, so for anyone in
 * bed before midnight it STARTS the evening before the day it covers. Dating
 * it by that start put today's strain and this morning's recovery on
 * yesterday's board and left today's empty. `wokeOn` is the wake-up date of
 * the sleep that opened the cycle, the same date that sleep is filed under.
 * Without it (the sleep is not in yet, or the sleep scope was declined), a
 * bedtime from noon onwards rolls into the next day and one after midnight
 * stays put.
 */
export function cycleDay(start: string, timezoneOffset: string | undefined, wokeOn?: string): string {
  return wokeOn ?? localDateOf(new Date(Date.parse(start) + HALF_DAY_MS).toISOString(), timezoneOffset);
}

export const fetchWhoopDaily: ProviderFetch = async (accessToken, grantedScopes, dates) => {
  const errors: string[] = [];
  const startDate = dates[0];
  const endDate = dates[dates.length - 1];
  const has = (s: string) => grantedScopes.length === 0 || grantedScopes.includes(s);

  // WHOOP filters on instants. Start a day early: the first date's cycle, and
  // the sleep that opened it, began the evening before it.
  const start = `${addDays(startDate, -1)}T00:00:00.000Z`;
  const end = `${endDate}T23:59:59.999Z`;
  const window = (d: string) => d >= startDate && d <= endDate;

  const perDate = new Map<string, PartialMetrics>();
  const metric = (date: string): PartialMetrics => {
    if (!perDate.has(date)) perDate.set(date, {});
    return perDate.get(date)!;
  };

  const attempt = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // Sleep goes first because it dates the cycles: cycle id -> the local date
  // the sleep that opened it woke up on.
  const wokeOn = new Map<number, string>();

  if (has(SCOPE.sleep)) {
    await attempt("whoop-sleep", async () => {
      const sleeps = await whoopCollect<WhoopSleep>(accessToken, "/activity/sleep", { start, end });
      const mainByDate = new Map<string, { sleep: WhoopSleep; st: WhoopStageSummary }>();
      for (const s of sleeps) {
        if (s?.nap === true || !s?.end) continue;
        const date = localDateOf(s.end, s.timezone_offset);
        // Unscored sleeps still date their cycle; the earliest wake-up is the one that opened it.
        if (s.cycle_id != null) {
          const seen = wokeOn.get(s.cycle_id);
          if (!seen || date < seen) wokeOn.set(s.cycle_id, date);
        }
        const st = s.score?.stage_summary;
        if (s.score_state !== SCORED || !st) continue;
        if (!window(date)) continue;
        const asleep = asleepMs(st);
        const prev = mainByDate.get(date);
        const prevAsleep = prev ? asleepMs(prev.st) : -1;
        if (asleep > prevAsleep) mainByDate.set(date, { sleep: s, st });
      }

      for (const [date, { sleep, st }] of mainByDate) {
        const m = metric(date);
        m.sleepMinutes = minutes(asleepMs(st));
        m.sleepEfficiency = sleep.score?.sleep_efficiency_percentage ?? null;
        m.deepMinutes = minutes(st.total_slow_wave_sleep_time_milli);
        m.remMinutes = minutes(st.total_rem_sleep_time_milli);
        if (sleep.score?.respiratory_rate != null) m.breathingRate = sleep.score.respiratory_rate;
      }
    });
  }

  // cycle id -> the day it counts for, so recoveries (which reference a cycle) can be dated.
  const cycleDate = new Map<number, string>();

  if (has(SCOPE.cycles)) {
    await attempt("whoop-cycles", async () => {
      const cycles = await whoopCollect<WhoopCycle>(accessToken, "/cycle", { start, end });
      // day -> start of the cycle whose strain it holds
      const strainFrom = new Map<string, number>();
      for (const c of cycles) {
        if (!c?.start) continue;
        const date = cycleDay(c.start, c.timezone_offset, wokeOn.get(c.id));
        cycleDate.set(c.id, date);
        if (!window(date)) continue;
        /*
         * Today's cycle is still open and its strain is still climbing. Record
         * it anyway.
         *
         * This used to skip open cycles, on the reasoning that a partial value
         * would undercount the day. That was wrong twice over: every sync
         * overwrites the value, so it corrects itself as the day goes on and
         * settles when the cycle closes; and skipping meant a WHOOP member's
         * app showed today while ours showed yesterday, which reads as broken
         * rather than cautious. It also matches Fitbit, whose Active Zone
         * Minutes for today have always been a partial figure.
         */
        if (c.score_state !== SCORED || c.score?.strain == null) continue;
        // Two cycles on one day is a night WHOOP split in two; the later one is the day.
        const startedAt = Date.parse(c.start);
        if ((strainFrom.get(date) ?? -Infinity) > startedAt) continue;
        strainFrom.set(date, startedAt);
        const m = metric(date);
        m.strainNative = c.score.strain;
        m.activeZoneMinutes = strainToAzm(c.score.strain);
        // Unrounded, so dayStrain() gives a WHOOP member back exactly the
        // number their own app shows.
        m.dayLoad = loadFromStrain(c.score.strain);
      }
    });
  }

  if (has(SCOPE.recovery)) {
    await attempt("whoop-recovery", async () => {
      const recoveries = await whoopCollect<WhoopRecovery>(accessToken, "/recovery", { start, end });
      for (const r of recoveries) {
        if (r?.score_state !== SCORED || !r.score) continue;
        const date = cycleDate.get(r.cycle_id);
        if (!date || !window(date)) continue;
        const m = metric(date);
        if (r.score.resting_heart_rate != null) {
          m.restingHeartRate = Math.round(r.score.resting_heart_rate);
        }
        if (r.score.hrv_rmssd_milli != null) {
          m.hrvDailyRmssd = Math.round(normalizeHrv(r.score.hrv_rmssd_milli) * 10) / 10;
        }
        if (r.score.recovery_score != null) m.recoveryNative = Math.round(r.score.recovery_score);
      }
    });
  }

  return { perDate, errors };
};
