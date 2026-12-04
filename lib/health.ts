/**
 * Minimal client for the Google Health API (v4).
 * Verified against https://developers.google.com/health/reference/rest (July 2026).
 *
 * Endpoint shapes:
 *   POST /v4/users/me/dataTypes/{type}/dataPoints:dailyRollUp   — civil-time daily aggregates
 *   GET  /v4/users/me/dataTypes/{type}/dataPoints:reconcile     — single reconciled stream
 *                                                                  across all data sources
 *
 * Payloads are read loosely on purpose — the same keys with the same
 * fallbacks the live API was verified against — but as `unknown` narrowed by
 * `field` and `pickNumber`, never `any`.
 */

import { upstreamSignal } from "./http";

const BASE = "https://health.googleapis.com/v4";

export type Json = Record<string, unknown>;

export const isRecord = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** `obj[key]` when `obj` is an object, else undefined. Tolerates every missing level. */
export const field = (obj: unknown, key: string): unknown => (isRecord(obj) ? obj[key] : undefined);

export interface CivilDate {
  year: number;
  month: number;
  day: number;
}

/** CivilDateTime per the discovery doc: `{ date: { year, month, day }, time? }`. */
export function toCivilDateTime(isoDate: string): { date: CivilDate } {
  const [year, month, day] = isoDate.split("-").map(Number);
  return { date: { year, month, day } };
}

export function civilToIso(d: CivilDate): string {
  return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}

/** An ISO date from a civil-date object, or null when the shape is not one. */
export function civilFieldToIso(value: unknown): string | null {
  return isRecord(value) ? civilToIso(value as unknown as CivilDate) : null;
}

async function healthFetch(accessToken: string, path: string, init?: RequestInit): Promise<Json> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    const res = await fetch(`${BASE}${path}`, {
      ...init,
      signal: upstreamSignal(),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...init?.headers,
      },
    });
    if (res.ok) {
      const json: unknown = await res.json();
      return isRecord(json) ? json : {};
    }
    const body = await res.text();
    lastError = new Error(`Health API ${res.status} on ${path}: ${body.slice(0, 500)}`);
    // Retry only on rate limiting / transient server errors.
    if (res.status !== 429 && res.status < 500) throw lastError;
  }
  throw lastError;
}

const records = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const pageTokenOf = (json: Json): string | undefined => (typeof json.nextPageToken === "string" ? json.nextPageToken : undefined);

/**
 * Daily civil-time roll-up for interval data types (steps, active-zone-minutes, …).
 * `start`/`endExclusive` are ISO dates; the range is closed-open per the docs.
 */
export async function dailyRollUp(accessToken: string, dataType: string, start: string, endExclusive: string): Promise<Json[]> {
  const points: Json[] = [];
  let pageToken: string | undefined;
  do {
    const body: Json = {
      range: { start: toCivilDateTime(start), end: toCivilDateTime(endExclusive) },
      windowSizeDays: 1,
    };
    if (pageToken) body.pageToken = pageToken;
    const json = await healthFetch(accessToken, `/users/me/dataTypes/${dataType}/dataPoints:dailyRollUp`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    points.push(...records(json.rollupDataPoints));
    pageToken = pageTokenOf(json);
  } while (pageToken);
  return points;
}

/**
 * Reconciled data points for a data type, optionally filtered (AIP-160 syntax).
 * Falls back to an unfiltered request if the filter expression is rejected —
 * callers must then filter client-side.
 */
export async function reconcile(accessToken: string, dataType: string, filter?: string): Promise<Json[]> {
  const points: Json[] = [];
  let pageToken: string | undefined;
  let useFilter = Boolean(filter);
  do {
    const params = new URLSearchParams();
    if (useFilter && filter) params.set("filter", filter);
    if (pageToken) params.set("pageToken", pageToken);
    const qs = params.toString();
    let json: Json;
    try {
      json = await healthFetch(accessToken, `/users/me/dataTypes/${dataType}/dataPoints:reconcile${qs ? `?${qs}` : ""}`);
    } catch (e) {
      // If the server rejects our filter expression (400), retry without it once.
      if (useFilter && String(e).includes("400")) {
        useFilter = false;
        pageToken = undefined;
        points.length = 0;
        continue;
      }
      throw e;
    }
    points.push(...records(json.dataPoints));
    pageToken = pageTokenOf(json);
  } while (pageToken);
  return points;
}

/** Digs the first numeric value out of an object trying several key spellings. */
export function pickNumber(obj: unknown, keys: string[]): number | null {
  if (!isRecord(obj)) return null;
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "number") return v;
    if (typeof v === "string" && v !== "" && !Number.isNaN(Number(v))) return Number(v);
  }
  return null;
}
