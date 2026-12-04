import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
const fake = vi.hoisted(() => ({
  refreshes: 0,
  fetches: [] as string[],
  fetchArgs: [] as { scopes: string[]; dates: string[] }[],
  refreshDelayMs: 0,
  beforeRefreshResolves: null as null | (() => Promise<void>),
}));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("@/lib/whoop", async (orig) => ({
  ...(await orig<typeof import("@/lib/whoop")>()),
  refreshAccessToken: async () => {
    fake.refreshes += 1;
    await new Promise((r) => setTimeout(r, fake.refreshDelayMs));
    if (fake.beforeRefreshResolves) await fake.beforeRefreshResolves();
    return { access_token: `access-${fake.refreshes}`, refresh_token: `refresh-${fake.refreshes}`, expires_in: 3600, token_type: "bearer", scope: "offline" };
  },
}));
vi.mock("@/lib/providers/whoop", () => ({
  fetchWhoopDaily: async (accessToken: string, scopes: string[], dates: string[]) => {
    fake.fetches.push(accessToken);
    fake.fetchArgs.push({ scopes, dates });
    return { perDate: new Map([[dates[dates.length - 1], { sleepMinutes: 400 }]]), errors: [] };
  },
}));
vi.mock("@/lib/providers/google", () => ({
  fetchGoogleDaily: async () => {
    throw new Error("Fitbit is down");
  },
}));

import { db, schema } from "@/db";
import { decrypt, encrypt } from "./crypto";
import { todayIso } from "./clock";
import { SCOPE } from "./whoop";
import {
  claimConnections, LEASE_MINUTES, rewrapStaleTokens, syncAllUsers, syncDue, syncModeFor, syncNow, syncUser,
  WHOOP_PULLS_PER_RUN, whoopStrainMinutes, writeMetrics,
} from "./sync";

const tdb = () => holder.db as TestDb;
const ada = { id: "u1", displayName: "Ada" };
const tokenRow = (over: Partial<typeof schema.oauthTokens.$inferInsert> = {}) => ({
  userId: "u1",
  provider: "whoop" as const,
  refreshToken: encrypt("r0"),
  accessToken: null,
  tokenExpiresAt: null,
  ...over,
});
const readToken = async (provider: "whoop" | "google" = "whoop") =>
  (await tdb().select().from(schema.oauthTokens).where(and(eq(schema.oauthTokens.userId, "u1"), eq(schema.oauthTokens.provider, provider))))[0];

beforeAll(async () => {
  holder.db = await makeTestDb();
});
beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789");
  fake.refreshes = 0;
  fake.fetches.length = 0;
  fake.fetchArgs.length = 0;
  fake.refreshDelayMs = 0;
  fake.beforeRefreshResolves = null;
  await tdb().delete(schema.users);
  await tdb().insert(schema.users).values(ada);
});
afterEach(() => vi.unstubAllEnvs());

describe("writeMetrics", () => {
  it("upserts per (user, date, source) and never nulls out a previously synced value", async () => {
    const first = await writeMetrics("u1", "google", new Map([["2026-09-01", { steps: 100, sleepMinutes: 400 }]]), ["2026-09-01"]);
    expect(first).toEqual(["2026-09-01"]);

    // A later run that failed to fetch steps (null) must keep the old steps.
    await writeMetrics("u1", "google", new Map([["2026-09-01", { steps: null, restingHeartRate: 55 }]]), ["2026-09-01"]);
    const [row] = await db().select().from(schema.dailyMetrics);
    expect(row).toMatchObject({ steps: 100, sleepMinutes: 400, restingHeartRate: 55 });
  });

  it("writes a whole window in one statement and keeps sources apart", async () => {
    const dates = ["2026-09-01", "2026-09-02", "2026-09-03"];
    const perDate = new Map(dates.map((d, i) => [d, { steps: i + 1 }]));
    expect(await writeMetrics("u1", "whoop", perDate, dates)).toEqual(dates);
    await writeMetrics("u1", "google", new Map([["2026-09-01", { steps: 100 }]]), ["2026-09-01"]);
    const rows = await db().select().from(schema.dailyMetrics);
    expect(rows.map((r) => [r.source, r.date, r.steps]).sort()).toEqual([
      ["google", "2026-09-01", 100],
      ["whoop", "2026-09-01", 1],
      ["whoop", "2026-09-02", 2],
      ["whoop", "2026-09-03", 3],
    ]);
  });

  it("writes nothing for an empty batch", async () => {
    expect(await writeMetrics("u1", "google", new Map(), [])).toEqual([]);
  });
});

describe("syncModeFor", () => {
  const now = new Date("2026-09-04T10:00:00Z"); // 12:00 in Berlin
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  const t = (over: Partial<Parameters<typeof syncModeFor>[0]>) => ({ provider: "google" as const, syncRequestedAt: null, lastSyncAt: null, ...over });
  const opts = { hasTonight: false, strainMinutes: 15, now };

  it("pulls Fitbit every 20 minutes, a minute early so a cron tick never just misses", () => {
    expect(syncModeFor(t({ lastSyncAt: minutesAgo(18) }), opts)).toBeNull();
    expect(syncModeFor(t({ lastSyncAt: minutesAgo(19) }), opts)).toBe("full");
    expect(syncModeFor(t({}), opts)).toBe("full");
  });

  it("pulls WHOOP in full while tonight's sleep is missing, then polls only its strain", () => {
    const w = (m: number) => t({ provider: "whoop", lastSyncAt: minutesAgo(m) });
    expect(syncModeFor(w(28), opts)).toBeNull();
    expect(syncModeFor(w(29), opts)).toBe("full");
    expect(syncModeFor(w(13), { ...opts, hasTonight: true })).toBeNull();
    expect(syncModeFor(w(14), { ...opts, hasTonight: true })).toBe("strain");
    expect(syncModeFor(w(60), { ...opts, hasTonight: true, strainMinutes: null })).toBeNull();
  });

  it("rests overnight except for a webhook flag, and never polls Apple", () => {
    const night = new Date("2026-09-04T01:00:00Z"); // 03:00 in Berlin
    expect(syncModeFor(t({}), { ...opts, now: night })).toBeNull();
    expect(syncModeFor(t({ provider: "whoop", syncRequestedAt: night }), { ...opts, now: night })).toBe("full");
    expect(syncModeFor(t({ provider: "whoop", lastSyncAt: minutesAgo(1), syncRequestedAt: now }), { ...opts, hasTonight: true })).toBe("full");
    expect(syncModeFor(t({ provider: "apple", syncRequestedAt: now }), opts)).toBeNull();
  });
});

describe("whoopStrainMinutes", () => {
  it("polls every 15 minutes until the strain polls would pass half of WHOOP's daily limit", () => {
    expect(whoopStrainMinutes(1)).toBe(15);
    expect(whoopStrainMinutes(27)).toBe(15);
    expect(whoopStrainMinutes(100)).toBe(54);
    // 100 members × (1,080 active minutes / 54) polls × 2.5 calls stays inside 5,000.
    expect(100 * Math.floor(1080 / 54) * 2.5).toBeLessThanOrEqual(5000);
  });
});

describe("claimConnections", () => {
  it("hands each connection to exactly one of two overlapping runs, and clears the webhook flag", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow({ syncRequestedAt: new Date() }));
    const keys = [{ userId: "u1", provider: "whoop" as const }];
    const [a, b] = await Promise.all([claimConnections(keys), claimConnections(keys)]);
    expect(a.length + b.length).toBe(1);
    const stored = await readToken();
    expect(stored.syncLeaseUntil).not.toBeNull();
    expect(stored.syncRequestedAt).toBeNull();
  });

  it("reclaims a lease once it has expired", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow({ syncLeaseUntil: new Date(Date.now() + 60_000) }));
    const keys = [{ userId: "u1", provider: "whoop" as const }];
    expect(await claimConnections(keys)).toHaveLength(0);
    const later = new Date(Date.now() + LEASE_MINUTES * 60_000 + 1);
    expect(await claimConnections(keys, later)).toHaveLength(1);
  });

  it("returns nothing for nothing", async () => {
    expect(await claimConnections([])).toEqual([]);
  });
});

describe("syncUser", () => {
  it("refreshes, stores the rotated WHOOP token before fetching, writes, and records the attempt", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow({ syncLeaseUntil: new Date(Date.now() + 60_000) }));
    const before = await readToken();
    const result = await syncUser(ada as never, before);
    expect(result.errors).toEqual([]);
    expect(result.updatedDates).toEqual([todayIso()]);
    expect(fake.refreshes).toBe(1);
    expect(fake.fetches).toEqual(["access-1"]);
    const after = await readToken();
    expect(decrypt(after.refreshToken)).toBe("refresh-1");
    expect(after.lastSyncAt).not.toBeNull();
    expect(after.lastSyncError).toBeNull();
    expect(after.syncLeaseUntil).toBeNull();
  });

  it("reuses a live access token instead of refreshing", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow({ accessToken: encrypt("live"), tokenExpiresAt: new Date(Date.now() + 3_600_000) }));
    await syncUser(ada as never, await readToken());
    expect(fake.refreshes).toBe(0);
    expect(fake.fetches).toEqual(["live"]);
  });

  it("never throws: a provider failure becomes an error on the result and on the row", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow({ provider: "google", accessToken: encrypt("g"), tokenExpiresAt: new Date(Date.now() + 3_600_000) }));
    const result = await syncUser(ada as never, await readToken("google"));
    expect(result.errors).toEqual(["Fitbit is down"]);
    const after = await readToken("google");
    expect(after.lastSyncError).toBe("Fitbit is down");
    expect(after.lastSyncAt).not.toBeNull();
  });

  it("does not overwrite a refresh token another run rotated first", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow());
    const stale = await readToken();
    // While our refresh is in flight, "another run" stores a newer token pair.
    fake.beforeRefreshResolves = async () => {
      await tdb()
        .update(schema.oauthTokens)
        .set({ refreshToken: encrypt("theirs-refresh"), accessToken: encrypt("theirs-access"), tokenExpiresAt: new Date(Date.now() + 3_600_000) })
        .where(eq(schema.oauthTokens.userId, "u1"));
    };
    const result = await syncUser(ada as never, stale);
    expect(result.errors).toEqual([]);
    expect(fake.fetches).toEqual(["theirs-access"]);
    expect(decrypt((await readToken()).refreshToken)).toBe("theirs-refresh");
  });
});

describe("syncDue", () => {
  // Midday in Berlin, so the run is inside the active hours whenever the suite runs.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-04T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());
  const fresh = () => ({ accessToken: encrypt("a"), tokenExpiresAt: new Date("2026-09-04T11:00:00Z") });
  const tonight = (userId: string) =>
    tdb().insert(schema.dailyMetrics).values({ userId, date: todayIso(), source: "whoop", sleepMinutes: 420 });

  it("refreshes a WHOOP member exactly once when two nudges overlap", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow());
    fake.refreshDelayMs = 20;
    const [a, b] = await Promise.all([syncDue(), syncDue()]);
    expect(a.length + b.length).toBe(1);
    expect(fake.refreshes).toBe(1);
  });

  it("skips members that are not due and pulls nobody because someone else is stale", async () => {
    await tdb().insert(schema.users).values({ id: "u2", displayName: "Bob" });
    await tdb().insert(schema.oauthTokens).values([
      tokenRow({ userId: "u1", lastSyncAt: new Date(Date.now() - 5 * 60_000), accessToken: encrypt("a1"), tokenExpiresAt: new Date(Date.now() + 3_600_000) }),
      tokenRow({ userId: "u2", accessToken: encrypt("a2"), tokenExpiresAt: new Date(Date.now() + 3_600_000) }),
    ]);
    const results = await syncDue();
    expect(results.map((r) => r.userId)).toEqual(["u2"]);
  });

  it("polls a WHOOP member's strain from the cron only, reading cycles and sleep for two days", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow({ ...fresh(), lastSyncAt: new Date("2026-09-04T09:45:00Z") }));
    await tonight("u1");
    expect(await syncDue()).toEqual([]); // an open screen adds no WHOOP calls
    const [result] = await syncDue(new Date(), { strainPolling: true });
    expect(result.errors).toEqual([]);
    expect(fake.fetchArgs).toEqual([{ scopes: [SCOPE.cycles, SCOPE.sleep], dates: ["2026-09-03", "2026-09-04"] }]);
  });

  it("caps the WHOOP pulls of one run, flagged first and then the longest waiting", async () => {
    const ids = Array.from({ length: WHOOP_PULLS_PER_RUN + 2 }, (_, i) => `w${i}`);
    await tdb().insert(schema.users).values(ids.map((id) => ({ id, displayName: id })));
    await tdb().insert(schema.oauthTokens).values(ids.map((userId, i) => tokenRow({
      userId, ...fresh(),
      lastSyncAt: new Date(Date.parse("2026-09-04T09:00:00Z") + i * 60_000),
      syncRequestedAt: userId === ids[ids.length - 1] ? new Date() : null,
    })));
    const pulled = (await syncDue()).map((r) => r.userId);
    expect(pulled).toHaveLength(WHOOP_PULLS_PER_RUN);
    expect(pulled).toContain(ids[ids.length - 1]);
    expect(pulled).not.toContain(ids[ids.length - 2]);
  });
});

describe("syncNow", () => {
  it("pulls one member in full and leaves a connection someone else holds alone", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow({ accessToken: encrypt("a"), tokenExpiresAt: new Date(Date.now() + 3_600_000) }));
    expect((await syncNow("u1", "whoop")).map((r) => r.errors)).toEqual([[]]);
    expect(fake.fetchArgs[0].dates).toHaveLength(7);

    await tdb().update(schema.oauthTokens).set({ syncLeaseUntil: new Date(Date.now() + 60_000), syncRequestedAt: new Date() });
    expect(await syncNow("u1", "whoop")).toEqual([]);
    expect((await readToken()).syncRequestedAt).not.toBeNull();
  });
});

describe("syncAllUsers", () => {
  it("claims every connection of the requested provider and syncs them in parallel", async () => {
    await tdb().insert(schema.users).values({ id: "u2", displayName: "Bob" });
    await tdb().insert(schema.oauthTokens).values([
      tokenRow({ userId: "u1", accessToken: encrypt("a1"), tokenExpiresAt: new Date(Date.now() + 3_600_000) }),
      tokenRow({ userId: "u2", accessToken: encrypt("a2"), tokenExpiresAt: new Date(Date.now() + 3_600_000) }),
      tokenRow({ userId: "u1", provider: "google", accessToken: encrypt("g"), tokenExpiresAt: new Date(Date.now() + 3_600_000) }),
    ]);
    const results = await syncAllUsers("whoop");
    expect(results.map((r) => [r.userId, r.source]).sort()).toEqual([
      ["u1", "whoop"],
      ["u2", "whoop"],
    ]);
    expect((await readToken("google")).lastSyncAt).toBeNull();
  });
});

describe("rewrapStaleTokens", () => {
  const OLD = "old-secret-that-is-long-enough-0123456789abcdef";
  const NEW = "new-secret-that-is-long-enough-0123456789abcdef";

  it("rewrites tokens written under the previous secret so the old secret can be retired", async () => {
    vi.stubEnv("AUTH_SECRET", OLD);
    const stale = encrypt("r0");
    const staleAccess = encrypt("a0");
    vi.stubEnv("AUTH_SECRET", NEW);
    vi.stubEnv("AUTH_SECRET_PREVIOUS", OLD);
    await tdb().insert(schema.oauthTokens).values(tokenRow({ refreshToken: stale, accessToken: staleAccess }));

    const row = await rewrapStaleTokens(await readToken());
    expect(row.refreshToken).not.toBe(stale);
    expect(await readToken()).toMatchObject({ refreshToken: row.refreshToken });
    // Already current: nothing is rewritten.
    expect((await rewrapStaleTokens(row)).refreshToken).toBe(row.refreshToken);

    vi.stubEnv("AUTH_SECRET_PREVIOUS", "");
    expect(decrypt(row.refreshToken)).toBe("r0");
    expect(decrypt(row.accessToken!)).toBe("a0");
  });

  it("leaves a row it cannot read for the sync to report", async () => {
    await tdb().insert(schema.oauthTokens).values(tokenRow({ refreshToken: "1.not.real.ciphertext" }));
    const before = await readToken();
    expect(await rewrapStaleTokens(before)).toEqual(before);
  });
});
