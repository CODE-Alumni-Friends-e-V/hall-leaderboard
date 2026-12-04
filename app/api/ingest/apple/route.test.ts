import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));

import { schema } from "@/db";
import { hashToken, MAX_DAYS_PER_POST } from "@/lib/apple";
import { shiftIso, todayIso } from "@/lib/clock";
import { POST } from "./route";

const TOKEN = "phone-token";
const tdb = () => holder.db as TestDb;
const post = (body: string, headers: Record<string, string> = {}) =>
  POST(
    new NextRequest("https://board.example/api/ingest/apple", {
      method: "POST",
      body,
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...headers },
    }),
  );

beforeAll(async () => {
  holder.db = await makeTestDb();
  await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada" });
  await tdb().insert(schema.applePairings).values({ id: "p1", userId: "u1", tokenHash: hashToken(TOKEN) });
});
beforeEach(async () => {
  vi.stubEnv("APPLE_ENABLED", "1");
  await tdb().delete(schema.dailyMetrics);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/ingest/apple", () => {
  it("is not there while Apple is switched off", async () => {
    vi.stubEnv("APPLE_ENABLED", "");
    expect((await post('{"sleep":420}')).status).toBe(404);
  });

  it("needs a known bearer token", async () => {
    expect((await post('{"sleep":420}', { authorization: "" })).status).toBe(401);
    expect((await post('{"sleep":420}', { authorization: "Bearer nope" })).status).toBe(401);
  });

  it("refuses an oversized body", async () => {
    const res = await post(JSON.stringify({ sleep: 420, pad: "x".repeat(600 * 1024) }));
    expect(res.status).toBe(413);
  });

  it("stores a Shortcut's single day for today", async () => {
    const res = await post('{"sleep":420,"hrv":45,"rhr":55}');
    expect(res.status).toBe(200);
    const [row] = await tdb().select().from(schema.dailyMetrics);
    expect(row).toMatchObject({ userId: "u1", source: "apple", date: todayIso(), sleepMinutes: 420, hrvSdnn: 45, restingHeartRate: 55 });
  });

  it("caps a long history at the day limit and says so", async () => {
    const today = todayIso();
    const days = Array.from({ length: MAX_DAYS_PER_POST + 30 }, (_, i) => ({ date: shiftIso(today, -i), steps: 1000 + i }));
    const res = await post(JSON.stringify({ days }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accepted: number; warnings: string[] };
    expect(body.warnings).toContain(`only the first ${MAX_DAYS_PER_POST} days were read`);
    expect(body.accepted).toBeLessThanOrEqual(MAX_DAYS_PER_POST);
    expect(await tdb().select().from(schema.dailyMetrics)).toHaveLength(body.accepted);
  });
});
