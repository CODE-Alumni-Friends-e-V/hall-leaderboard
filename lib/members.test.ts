import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";
import { dailyRows } from "@/test/fixtures";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));

import { schema } from "@/db";
import { todayIso } from "./clock";
import { getLeaderboardData } from "./leaderboards";
import { updateAvatar, updateProfile, visibleTo } from "./members";
import { clearMemo } from "./memo";

const tdb = () => holder.db as TestDb;

describe("visibleTo", () => {
  const users = [
    { id: "a", publicDisplay: true },
    { id: "b", publicDisplay: false },
  ];
  it("drops hidden members except for themselves", () => {
    expect(visibleTo(users, null).map((u) => u.id)).toEqual(["a"]);
    expect(visibleTo(users, "a").map((u) => u.id)).toEqual(["a"]);
    expect(visibleTo(users, "b").map((u) => u.id)).toEqual(["a", "b"]);
  });
});

describe("hidden members on the public reads", () => {
  const today = todayIso();
  const metrics = (i: number) => ({
    sleepMinutes: 440 - i, sleepEfficiency: 90, deepMinutes: 80, remMinutes: 90,
    hrvDailyRmssd: 60, restingHeartRate: 52, breathingRate: 14,
    dayLoad: 50, activeZoneMinutes: 50, steps: 9000, vo2maxEstimate: 45,
  });

  beforeAll(async () => {
    holder.db = await makeTestDb();
    await tdb().insert(schema.users).values([
      { id: "shown", displayName: "Ada", createdAt: new Date() },
      { id: "hidden", displayName: "Bob", publicDisplay: false, createdAt: new Date() },
    ]);
    await tdb().insert(schema.dailyMetrics).values([
      ...dailyRows(10, today, (i) => ({ userId: "shown", ...metrics(i) })),
      ...dailyRows(10, today, (i) => ({ userId: "hidden", ...metrics(i) })),
    ]);
  });
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgres://test");
    vi.stubEnv("DEMO_MODE", "");
    clearMemo();
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([null, "shown"])("keeps hidden members out of boards and daily series for viewer %s", async (viewer) => {
    const data = (await getLeaderboardData(viewer))!;
    const ids = new Set(data.boards.flatMap((b) => b.entries.map((e) => e.userId)));
    expect(ids.has("shown")).toBe(true);
    expect(ids.has("hidden")).toBe(false);
    for (const edition of [data.daily.today, data.daily.yesterday]) {
      expect(edition.memberCount).toBe(1);
      expect(edition.boards.flatMap((b) => b.entries).some((e) => e.userId === "hidden")).toBe(false);
    }
    expect(data.newcomers.map((n) => n.userId)).toEqual(["shown"]);
    expect(Object.keys(data.week.series)).toEqual(["shown"]);
  });

  it("still shows a hidden member their own standings", async () => {
    const data = (await getLeaderboardData("hidden"))!;
    const ids = new Set(data.boards.flatMap((b) => b.entries.map((e) => e.userId)));
    expect(ids.has("hidden")).toBe(true);
    expect(Object.keys(data.week.series).sort()).toEqual(["hidden", "shown"]);
    expect(data.week.series.hidden.sleep).toHaveLength(7);
    expect(data.week.series.hidden.sleep.every((score) => score != null)).toBe(true);
  });
});

describe("member writes", () => {
  beforeEach(async () => {
    holder.db = holder.db ?? (await makeTestDb());
    await tdb().delete(schema.users);
    await tdb().insert(schema.users).values({ id: "w1", displayName: "Ada", avatarEmoji: "🐣" });
  });

  it("applies the name rule and the emoji cap", async () => {
    await updateProfile("w1", { displayName: " Ada​ Lovelace ", avatarEmoji: "🦊🦊🦊🦊" });
    let [u] = await tdb().select().from(schema.users);
    expect(u).toMatchObject({ displayName: "Ada Lovelace", avatarEmoji: "🦊🦊🦊🦊" });

    await expect(updateProfile("w1", { displayName: "🔥", avatarEmoji: null })).rejects.toMatchObject({ status: 400 });
    [u] = await tdb().select().from(schema.users);
    expect(u.displayName).toBe("Ada Lovelace");

    // An absent seed keeps what is stored.
    await updateProfile("w1", { displayName: "Ada", avatarEmoji: null });
    [u] = await tdb().select().from(schema.users);
    expect(u).toMatchObject({ displayName: "Ada", avatarEmoji: "🦊🦊🦊🦊" });
  });

  it("saves the first name others see, which confirms it", async () => {
    await tdb().update(schema.users).set({ displayName: "Kim Min-jun", firstName: "Kim", firstNameCheck: true });
    await updateProfile("w1", { displayName: "Kim Min-jun", firstName: " Min-jun ", avatarEmoji: null });
    let [u] = await tdb().select().from(schema.users);
    expect(u).toMatchObject({ firstName: "Min-jun", firstNameCheck: false });

    // The same name rule applies; a refused first name changes nothing.
    await expect(updateProfile("w1", { displayName: "Kim Min-jun", firstName: "🔥", avatarEmoji: null })).rejects.toMatchObject({ status: 400 });
    // A form without the field (an older page) leaves the first name alone.
    await updateProfile("w1", { displayName: "Min-jun Kim", avatarEmoji: null });
    [u] = await tdb().select().from(schema.users);
    expect(u).toMatchObject({ displayName: "Min-jun Kim", firstName: "Min-jun" });
  });

  it("keeps only allow-listed portrait picks and clears back to the seed", async () => {
    const kept = await updateAvatar("w1", { hair: "long01", nonsense: "x" });
    expect(Object.keys(kept)).toEqual(["hair"]);
    expect((await tdb().select().from(schema.users))[0].avatarOptions).toEqual({ hair: "long01" });
    await updateAvatar("w1", {});
    expect((await tdb().select().from(schema.users))[0].avatarOptions).toBeNull();
  });
});
