import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";
import { dailyRows } from "@/test/fixtures";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));

import { schema } from "@/db";
import { buildPosters } from "@/app/tv/posters";
import { todayIso } from "./clock";
import { getLeaderboardData } from "./leaderboards";
import { clearMemo } from "./memo";

const tdb = () => holder.db as TestDb;

/**
 * Nobody but the member themself (on their own account pages)
 * and admins sees a last name. Boards, profiles, the TV and everything else
 * built from getLeaderboardData show first names, with the last-name initial
 * where two members share a first name. Checked on the whole data the pages
 * are built from, not on what a component happens to render.
 */
describe("names on the public reads", () => {
  const today = todayIso();
  const SURNAMES = ["Schulz", "Weber", "Lovelace", "Hidden-Person", "Neumann", "Dubois", "Park"];
  const metrics = (i: number) => ({
    sleepMinutes: 440 - i, sleepEfficiency: 90, deepMinutes: 80, remMinutes: 90,
    hrvDailyRmssd: 60, restingHeartRate: 52, breathingRate: 14,
    dayLoad: 50, activeZoneMinutes: 50, steps: 9000, vo2maxEstimate: 45,
  });

  beforeAll(async () => {
    holder.db = await makeTestDb();
    await tdb().insert(schema.users).values([
      { id: "max-s", displayName: "Max Schulz", createdAt: new Date() },
      { id: "max-w", displayName: "Max Weber", createdAt: new Date() },
      { id: "ada", displayName: "Ada Lovelace", createdAt: new Date() },
      // Hidden from public view, so its first name must not force initials on anyone.
      { id: "hidden", displayName: "Ada Hidden-Person", publicDisplay: false, createdAt: new Date() },
      // Joined, no data yet: on no board, but on the welcome slide, so in the count.
      { id: "lea-n", displayName: "Lea Neumann", createdAt: new Date() },
      { id: "lea-d", displayName: "Léa Dubois", createdAt: new Date() },
      // Family name first, with the first name stored.
      { id: "mj", displayName: "Park Min-jun", firstName: "Min-jun", createdAt: new Date() },
    ]);
    await tdb().insert(schema.dailyMetrics).values(
      ["max-s", "max-w", "ada", "hidden"].flatMap((userId, n) => dailyRows(10, today, (i) => ({ userId, ...metrics(i + n) }))),
    );
  });
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgres://test");
    vi.stubEnv("DEMO_MODE", "");
    clearMemo();
  });
  afterEach(() => vi.unstubAllEnvs());

  // Anonymous visitors and the TV (null, undefined), a signed-in member, and a
  // hidden member, who still sees the boards with themself on them.
  it.each([null, undefined, "ada", "max-s", "hidden"])("carries no last name anywhere for viewer %s", async (viewer) => {
    const data = (await getLeaderboardData(viewer))!;
    const names = new Set([
      ...data.boards.flatMap((b) => b.entries.map((e) => e.displayName)),
      ...[data.daily.today, data.daily.yesterday].flatMap((d) => d.boards.flatMap((b) => b.entries.map((e) => e.displayName))),
      ...data.newcomers.map((n) => n.displayName),
    ]);
    // The same names for every viewer; a hidden member sees themself with an
    // initial, since their first name is Ada's, without changing Ada's.
    const everyone = ["Ada", "Lea N.", "Léa D.", "Max S.", "Max W.", "Min-jun"];
    expect([...names].sort()).toEqual(viewer === "hidden" ? ["Ada", "Ada H.", ...everyone.slice(1)] : everyone);
    expect(data.newcomers.length).toBeGreaterThan(0);
    // Everything a page could serialise, the TV's slides included.
    const payload = JSON.stringify([data, buildPosters(data)]);
    for (const surname of SURNAMES) expect(payload).not.toContain(surname);
  });
});
