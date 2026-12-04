import type { DailyMetricRow, Source, User } from "@/db/schema";
import { isoDaysAgo, todayIso } from "./clock";
import { firstNameOf } from "./names";
import { dayStrain, zoneLoad } from "./scores";

/**
 * Deterministic fake data for DEMO_MODE=1 — lets you preview the UI with no
 * database or Google connection. Seeded PRNG so every render looks the same.
 * Generates 10 weeks of history with per-friend trajectories so the trends
 * have something to chew on.
 */
function lcg(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 2 ** 32;
    return s / 2 ** 32;
  };
}

// `trend` = how much this friend improves (+) or slips (-) over the 10 weeks.
// `source` spreads the demo group across devices so mixed-hardware rendering
// (and the SDNN-vs-RMSSD split) is visible without owning three watches.
// Full names on purpose: other people see first names only,
// two Miras show the last-name initial, and the e2e suite checks the raw
// responses for these last names.
const FRIENDS: {
  name: string;
  emoji: string;
  fitness: number;
  trend: number;
  source: Source;
}[] = [
  { name: "Mira Schulz", emoji: "🦊", fitness: 0.9, trend: 0.15, source: "google" },
  { name: "Jonas Weber", emoji: "🐻", fitness: 0.45, trend: 0.9, source: "whoop" }, // comeback story
  { name: "Lea Hoffmann", emoji: "🦉", fitness: 0.8, trend: -0.5, source: "apple" },
  { name: "Mira Becker", emoji: "🐸", fitness: 0.4, trend: 0.3, source: "google" },
  { name: "Nadia Okafor", emoji: "🐬", fitness: 0.65, trend: -0.15, source: "whoop" },
];

// Ten weeks of sample history exercise the fitness trend and weekly comparisons.
const DAYS = 70; // 10 weeks

/**
 * Demo mode shows fake friends instead of the database. It is a preview
 * tool, so a production build ignores it: a hall TV must never show Mira
 * and Jonas because someone left DEMO_MODE=1 in the dashboard.
 */
export function demoMode(): boolean {
  return process.env.DEMO_MODE === "1" && process.env.NODE_ENV !== "production";
}

export interface DemoData {
  users: User[];
  rows: DailyMetricRow[]; // current 7-day window
  prevRows: DailyMetricRow[]; // the 7 days before that
  allRows: DailyMetricRow[]; // full history for trends
}

/**
 * Built once per calendar day per process: the data depends on "today", and
 * four call sites used to regenerate 350 rows each on every render. Callers
 * must treat the result as read-only.
 */
let cached: { day: string; data: DemoData } | null = null;

export function demoData(): DemoData {
  const day = todayIso();
  if (cached?.day !== day) cached = { day, data: buildDemoData() };
  return cached.data;
}

function buildDemoData(): DemoData {
  const users: User[] = FRIENDS.map((f, i) => ({
    id: `demo-${i}`,
    displayName: f.name,
    firstName: firstNameOf(f.name, null),
    firstNameCheck: false,
    avatarEmoji: f.emoji,
    avatarOptions: null,
    googleUserId: f.source === "google" ? `demo-google-${i}` : null,
    primarySource: f.source,
    birthDate: null,
    authId: null,
    isAdmin: i === 0,
    publicDisplay: true,
    publicDisplayAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
  }));

  const allRows: DailyMetricRow[] = [];
  for (let i = 0; i < FRIENDS.length; i++) {
    const f = FRIENDS[i];
    const rand = lcg(42 + i * 7);
    for (let d = 0; d < DAYS; d++) {
      const date = isoDaysAgo(d);
      // 0 for the oldest day, 1 for today — drives the per-friend trajectory.
      const progress = (DAYS - 1 - d) / (DAYS - 1);
      const level = Math.min(1.1, Math.max(0.15, f.fitness + f.trend * 0.35 * progress));
      const sleepMin = Math.round(360 + level * 90 + rand() * 90);
      const azm = Math.round(10 + level * 60 + rand() * 30);
      const hrv = Math.round((25 + level * 45 + rand() * 15) * 10) / 10;
      // Fitter friends spend more of their zone time up high, mirroring how
      // each provider really feeds the unified day load: Fitbit a zone split,
      // WHOOP its inverted native strain, Apple converted exercise minutes.
      const peak = Math.round(azm * (0.05 + level * 0.15));
      const cardio = Math.round(azm * 0.35);
      const fatBurn = Math.max(0, azm - cardio - peak);
      // WHOOP and Apple carry no zone split, so their load is the flat minutes.
      const dayLoad = f.source === "google" ? zoneLoad(fatBurn, cardio, peak) : azm;
      const row: DailyMetricRow = {
        userId: users[i].id,
        date,
        source: f.source,
        steps: Math.round(4000 + level * 9000 + rand() * 4000),
        activeZoneMinutes: azm,
        dayLoad,
        zoneFatBurnMinutes: f.source === "google" ? fatBurn : null,
        zoneCardioMinutes: f.source === "google" ? cardio : null,
        zonePeakMinutes: f.source === "google" ? peak : null,
        restingHeartRate: Math.round(72 - level * 16 + rand() * 4),
        sleepMinutes: sleepMin,
        sleepEfficiency: Math.round((85 + level * 8 + rand() * 5) * 10) / 10,
        deepMinutes: Math.round(sleepMin * (0.12 + level * 0.06)),
        remMinutes: Math.round(sleepMin * (0.16 + level * 0.06)),
        // Apple reports SDNN, everyone else RMSSD — never both.
        hrvDailyRmssd: f.source === "apple" ? null : hrv,
        hrvSdnn: f.source === "apple" ? Math.round(hrv * 1.6 * 10) / 10 : null,
        breathingRate: Math.round((13 + rand() * 3) * 10) / 10,
        vo2maxEstimate: Math.round((35 + level * 18 + rand() * 2) * 10) / 10,
        strainNative: f.source === "whoop" ? dayStrain(azm) : null,
        recoveryNative: f.source === "whoop" ? Math.round(30 + level * 55 + rand() * 10) : null,
        syncedAt: new Date(),
      };
      // The fourth friend declined heart-rate scopes — demos the partial-grant path.
      if (i === 3) {
        row.restingHeartRate = null;
        row.hrvDailyRmssd = null;
        row.vo2maxEstimate = null;
      }
      allRows.push(row);
    }
  }

  const today = Date.parse(`${todayIso()}T00:00:00Z`);
  const daysAgo = (r: DailyMetricRow) => Math.round((today - Date.parse(`${r.date}T00:00:00Z`)) / 86_400_000);
  return {
    users,
    rows: allRows.filter((r) => daysAgo(r) < 7),
    prevRows: allRows.filter((r) => daysAgo(r) >= 7 && daysAgo(r) < 14),
    allRows,
  };
}
