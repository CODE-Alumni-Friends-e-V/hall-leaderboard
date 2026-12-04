import type { DailyMetricRow, User } from "@/db/schema";

/**
 * Builders for the two row shapes most tests need. Every metric defaults to
 * null so a test states only what it cares about; dates default to a fixed
 * day so assertions do not drift with the calendar.
 */
export function metricRow(overrides: Partial<DailyMetricRow> = {}): DailyMetricRow {
  return {
    userId: "u1",
    date: "2026-09-01",
    source: "google",
    steps: null,
    activeZoneMinutes: null,
    dayLoad: null,
    zoneFatBurnMinutes: null,
    zoneCardioMinutes: null,
    zonePeakMinutes: null,
    restingHeartRate: null,
    sleepMinutes: null,
    sleepEfficiency: null,
    deepMinutes: null,
    remMinutes: null,
    hrvDailyRmssd: null,
    hrvSdnn: null,
    breathingRate: null,
    vo2maxEstimate: null,
    strainNative: null,
    recoveryNative: null,
    syncedAt: new Date("2026-09-01T06:00:00Z"),
    ...overrides,
  };
}

export function user(overrides: Partial<User> = {}): User {
  return {
    id: "u1",
    displayName: "Test Member",
    firstName: null,
    firstNameCheck: false,
    avatarEmoji: "🐣",
    avatarOptions: null,
    googleUserId: null,
    primarySource: "google",
    birthDate: null,
    authId: null,
    isAdmin: false,
    publicDisplay: true,
    publicDisplayAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  };
}

/** ISO date `days` before a fixed anchor, so windows are deterministic. */
export function daysBefore(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** `n` consecutive daily rows ending on `endIso`, each shaped by `make(i)` (i = 0 is the newest). */
export function dailyRows(
  n: number,
  endIso: string,
  make: (i: number) => Partial<DailyMetricRow>,
): DailyMetricRow[] {
  return Array.from({ length: n }, (_, i) => metricRow({ date: daysBefore(endIso, i), ...make(i) }));
}
