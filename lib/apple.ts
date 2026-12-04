import { createHash, randomBytes } from "crypto";
import { db, schema } from "@/db";
import { shiftIso, todayIso } from "./clock";
import type { PartialMetrics } from "./providers/types";

/**
 * Apple Watch ingest.
 *
 * Apple runs no server we can ask for data — HealthKit lives on the phone — so
 * this provider is the only push-shaped one: the phone posts days to
 * /api/ingest/apple and this module turns whatever it sent into the same
 * normalized metrics every other provider produces.
 */

/**
 * Apple exercise minutes are not Fitbit Active Zone Minutes. Apple counts any
 * minute at brisk-walk intensity or above; AZM weights moderate effort once and
 * vigorous effort twice. This constant is the bridge, and it is a PLACEHOLDER —
 * compare median weekly values per source once real Apple data exists and set it
 * from that, rather than trusting this number.
 */
export const EXERCISE_MINUTES_TO_AZM = 1.4;

/** Ambiguous characters removed: someone reads this off a screen and types it. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

export const PAIR_CODE_TTL_MIN = 15;

/** Opens a pairing for a member: a short code the phone redeems once for its bearer token. */
export async function startPairing(userId: string): Promise<string> {
  const pairCode = newPairCode();
  await db()
    .insert(schema.applePairings)
    .values({ id: crypto.randomUUID(), userId, pairCode, pairCodeExpiresAt: new Date(Date.now() + PAIR_CODE_TTL_MIN * 60_000) });
  return pairCode;
}

export function newPairCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Ranges a real human body produces. Anything outside is dropped with a warning
 * rather than stored: unlike Fitbit and WHOOP, Apple data is whatever the phone
 * chose to send, so it is the one source that can be typed by hand.
 */
const LIMITS = {
  steps: [0, 200_000],
  exerciseMinutes: [0, 1440],
  restingHeartRate: [25, 200],
  sleepMinutes: [0, 1200],
  sleepEfficiency: [0, 100],
  deepMinutes: [0, 1200],
  remMinutes: [0, 1200],
  hrvSdnn: [1, 500],
  breathingRate: [3, 60],
  vo2max: [10, 95],
} as const satisfies Record<string, readonly [number, number]>;

type Field = keyof typeof LIMITS;
const FIELDS = Object.keys(LIMITS) as Field[];

/**
 * One day as received. Every metric is `unknown` until `accept()` has looked
 * at it: this is the untrusted edge, and the types say so.
 */
export interface AppleDay extends Partial<Record<Field, unknown>> {
  date?: unknown;
}

export interface ParseResult {
  perDate: Map<string, PartialMetrics>;
  warnings: string[];
}

/** Loose JSON access without `any`: absent, wrong-shaped and null all read as undefined. */
type Loose = Record<string, unknown>;
const isRecord = (v: unknown): v is Loose => typeof v === "object" && v !== null && !Array.isArray(v);
const prop = (v: unknown, key: string): unknown => (isRecord(v) ? v[key] : undefined);

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Accepts the loose date formats exporters emit — "2026-08-08",
 * "2026-08-08 23:30:00 +0200", ISO instants — and returns the calendar day the
 * wearer experienced. Offsets are honoured rather than converted to UTC, since
 * a workout at 23:30 local belongs to that local day.
 */
export function localDayOf(value: string): string | null {
  const trimmed = value.trim();
  const plain = /^(\d{4}-\d{2}-\d{2})(?:[T ]|$)/.exec(trimmed);
  const offset = /([+-]\d{2}:?\d{2})$/.exec(trimmed);
  if (plain && !offset) return plain[1];
  if (plain && offset) return plain[1]; // already written in local time
  const t = Date.parse(trimmed);
  return Number.isNaN(t) ? null : isoDate(new Date(t));
}

function accept(field: Field, value: unknown, date: string, warnings: string[]): number | null {
  if (value == null) return null;
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) {
    warnings.push(`${date}: ${field} was not a number, ignored`);
    return null;
  }
  const [lo, hi] = LIMITS[field];
  if (n < lo || n > hi) {
    warnings.push(`${date}: ${field}=${n} is outside ${lo}–${hi}, ignored`);
    return null;
  }
  return n;
}

/** Health Auto Export metric names → our fields. */
const HAE_METRICS: Record<string, Field> = {
  step_count: "steps",
  apple_exercise_time: "exerciseMinutes",
  resting_heart_rate: "restingHeartRate",
  heart_rate_variability: "hrvSdnn",
  respiratory_rate: "breathingRate",
  vo2_max: "vo2max",
};

/** Health Auto Export points read per post; a year of daily metrics is a few thousand. */
export const MAX_HAE_POINTS = 20_000;

/** Pulls `{ data: { metrics: [...] } }` exports into our per-day shape. */
function fromHealthAutoExport(body: unknown, warnings: string[]): AppleDay[] {
  const metrics = prop(prop(body, "data"), "metrics");
  if (!Array.isArray(metrics)) return [];
  const byDate = new Map<string, AppleDay>();
  const day = (date: string): AppleDay => {
    if (!byDate.has(date)) byDate.set(date, { date });
    return byDate.get(date)!;
  };

  let budget = MAX_HAE_POINTS;
  const take = (data: unknown): unknown[] => {
    const all: unknown[] = Array.isArray(data) ? data : [];
    const points = all.slice(0, budget);
    budget -= points.length;
    if (points.length < all.length) warnings.push(`stopped after ${MAX_HAE_POINTS} data points`);
    return points;
  };

  for (const metric of metrics as unknown[]) {
    const points = take(prop(metric, "data"));
    const name = prop(metric, "name");

    if (name === "sleep_analysis") {
      for (const p of points) {
        // Attribute to the wake-up day, matching every other provider.
        const date = localDayOf(String(prop(p, "sleepEnd") ?? prop(p, "date") ?? ""));
        if (!date) continue;
        const d = day(date);
        const hours = (v: unknown) => (typeof v === "number" ? Math.round(v * 60) : null);
        const totalSleep = prop(p, "totalSleep");
        const asleep =
          hours(prop(p, "asleep")) ??
          (typeof totalSleep === "number" ? Math.round(totalSleep * 60) : null);
        const inBed = hours(prop(p, "inBed"));
        d.sleepMinutes = asleep;
        // Apple's "core" is light sleep; deep must not absorb it.
        d.deepMinutes = hours(prop(p, "deep"));
        d.remMinutes = hours(prop(p, "rem"));
        if (asleep != null && inBed && inBed > 0) {
          d.sleepEfficiency = Math.round((asleep / inBed) * 1000) / 10;
        }
      }
      continue;
    }

    const field = typeof name === "string" ? HAE_METRICS[name] : undefined;
    if (!field) continue;
    for (const p of points) {
      const date = localDayOf(String(prop(p, "date") ?? ""));
      if (!date) continue;
      const qty = prop(p, "qty") ?? prop(p, "Avg") ?? prop(p, "avg");
      if (qty == null) continue;
      day(date)[field] = qty;
    }
  }
  return [...byDate.values()];
}

/**
 * Shorter names for the same fields.
 *
 * Every one of these is an action a person has to add by hand in Shortcuts, so
 * being forgiving about names is worth more than being tidy about them.
 */
const ALIASES: Record<string, keyof AppleDay> = {
  sleep: "sleepMinutes",
  asleep: "sleepMinutes",
  deep: "deepMinutes",
  rem: "remMinutes",
  efficiency: "sleepEfficiency",
  hrv: "hrvSdnn",
  rhr: "restingHeartRate",
  restingHR: "restingHeartRate",
  exercise: "exerciseMinutes",
  breathing: "breathingRate",
  respiratoryRate: "breathingRate",
  vo2Max: "vo2max",
};

function applyAliases(day: Loose): AppleDay {
  const out: Loose = { ...day };
  for (const [from, to] of Object.entries(ALIASES)) {
    if (out[from] != null && out[to] == null) out[to] = out[from];
  }
  return out as AppleDay;
}

export const MAX_DAYS_PER_POST = 120;

/**
 * Normalizes any accepted body into days.
 *
 * Deliberately permissive. The realistic free route on iOS is a hand-built
 * Shortcut, where every field is another action to add and every date has to be
 * formatted by hand, so a single day with no date at all is accepted and treated
 * as today.
 */
export function readPayload(body: unknown, today = new Date()): { days: AppleDay[]; warnings: string[] } {
  const warnings: string[] = [];
  // Sliced BEFORE mapping, so a huge array costs what a bounded one does.
  const withDefaults = (raw: unknown[]) => {
    if (raw.length > MAX_DAYS_PER_POST) warnings.push(`only the first ${MAX_DAYS_PER_POST} days were read`);
    const days = raw.slice(0, MAX_DAYS_PER_POST).map((d) => {
      const day = applyAliases(isRecord(d) ? d : {});
      return day.date ? day : { ...day, date: todayIso(today) };
    });
    return { days, warnings };
  };

  if (Array.isArray(body)) return withDefaults(body);
  const days = prop(body, "days");
  if (Array.isArray(days)) return withDefaults(days);

  const hae = fromHealthAutoExport(body, warnings);
  if (hae.length > 0) return { days: hae, warnings };

  // A bare object is one day, which is all a Shortcut sends.
  if (isRecord(body)) {
    const day = applyAliases(body);
    const hasAnyMetric = FIELDS.some((k) => day[k] != null);
    if (hasAnyMetric) return withDefaults([day]);
  }

  throw new Error(
    'Unrecognised body. Send {"sleep":420,"hrv":45} for today, {"days":[…]} for several, ' +
      "or a Health Auto Export payload.",
  );
}

const MAX_AGE_DAYS = 90;

/**
 * Validates and converts days into the same metric shape the pull-based
 * providers produce. Bad values are dropped with a warning instead of failing
 * the whole post, so one nonsense field never costs a friend their whole week.
 */
export function parseAppleDays(days: AppleDay[], today = new Date()): ParseResult {
  const warnings: string[] = [];
  const perDate = new Map<string, PartialMetrics>();

  const todayStr = todayIso(today);
  const oldest = shiftIso(todayStr, -MAX_AGE_DAYS);

  for (const raw of days.slice(0, MAX_DAYS_PER_POST)) {
    const date = raw?.date ? localDayOf(String(raw.date)) : null;
    if (!date) {
      warnings.push(`skipped an entry with no usable date`);
      continue;
    }
    if (date > todayStr) {
      warnings.push(`${date}: in the future, ignored`);
      continue;
    }
    if (date < oldest) {
      warnings.push(`${date}: older than ${MAX_AGE_DAYS} days, ignored`);
      continue;
    }

    const v = (f: Field) => accept(f, raw[f], date, warnings);
    const sleepMinutes = v("sleepMinutes");
    let deep = v("deepMinutes");
    let rem = v("remMinutes");
    // Stages cannot exceed the night that contains them.
    if (sleepMinutes != null && deep != null && deep > sleepMinutes) {
      warnings.push(`${date}: deep sleep exceeded total sleep, ignored`);
      deep = null;
    }
    if (sleepMinutes != null && rem != null && rem > sleepMinutes) {
      warnings.push(`${date}: REM sleep exceeded total sleep, ignored`);
      rem = null;
    }

    const exercise = v("exerciseMinutes");
    // Apple has no zone split, so the day load is the flat AZM-equivalent minutes.
    const azm = exercise == null ? null : Math.round(exercise * EXERCISE_MINUTES_TO_AZM);
    const metrics: PartialMetrics = {
      steps: v("steps"),
      activeZoneMinutes: azm,
      dayLoad: azm,
      restingHeartRate: v("restingHeartRate"),
      sleepMinutes,
      sleepEfficiency: v("sleepEfficiency"),
      deepMinutes: deep,
      remMinutes: rem,
      // SDNN — deliberately never written to hrvDailyRmssd, which is RMSSD.
      hrvSdnn: v("hrvSdnn"),
      breathingRate: v("breathingRate"),
      vo2maxEstimate: v("vo2max"),
    };

    const hasAnything = Object.values(metrics).some((x) => x != null);
    if (hasAnything) perDate.set(date, metrics);
    else warnings.push(`${date}: no usable values`);
  }

  if (days.length > MAX_DAYS_PER_POST) {
    warnings.push(`only the first ${MAX_DAYS_PER_POST} days of this post were read`);
  }
  return { perDate, warnings };
}
