/**
 * The app's one civil clock.
 *
 * Every "today", window boundary and cron decision uses the calendar in
 * APP_TIMEZONE, not UTC: the hall is in Berlin, and between midnight and
 * 02:00 local time the UTC date is still yesterday, which used to shift the
 * seven-day window and the "has tonight's sleep landed" check by a day.
 * Provider rows are already keyed by the member's own local day
 * (see localDateOf in lib/providers/types.ts); this only decides what today is.
 */
const APP_TIMEZONE = "Europe/Berlin";

const civil = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** ISO calendar date (YYYY-MM-DD) of `now` in APP_TIMEZONE. */
export function todayIso(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD; formatToParts avoids relying on that.
  const parts = civil.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Calendar arithmetic on ISO dates, independent of any timezone. */
export function shiftIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** ISO date `days` before today in APP_TIMEZONE. */
export function isoDaysAgo(days: number, now: Date = new Date()): string {
  return shiftIso(todayIso(now), -days);
}

/** The last `n` civil dates, oldest first, ending today. */
export function lastNDates(n: number, now: Date = new Date()): string[] {
  const today = todayIso(now);
  return Array.from({ length: n }, (_, i) => shiftIso(today, i - (n - 1)));
}

const civilHourFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: APP_TIMEZONE,
  hour: "2-digit",
  hourCycle: "h23",
});

/** The hour (0–23) of `now` in APP_TIMEZONE. */
export function civilHour(now: Date = new Date()): number {
  return Number(civilHourFormat.formatToParts(now).find((p) => p.type === "hour")!.value);
}
