import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));

import { schema } from "@/db";
import { GET } from "./route";

const tdb = () => holder.db as TestDb;
const call = (code: string) =>
  GET(new NextRequest(`http://localhost:3000/api/pair/${code}`), { params: Promise.resolve({ code }) });

beforeAll(async () => {
  holder.db = await makeTestDb();
  await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada" });
});

beforeEach(async () => {
  vi.stubEnv("APPLE_ENABLED", "1");
  vi.stubEnv("APP_URL", "https://board.example/");
  await tdb().delete(schema.applePairings);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/pair/[code]", () => {
  it("redeems a live code exactly once, even when two phones race", async () => {
    await tdb().insert(schema.applePairings).values({
      id: "p1",
      userId: "u1",
      pairCode: "ABCD2345",
      pairCodeExpiresAt: new Date(Date.now() + 60_000),
    });
    const [a, b] = await Promise.all([call("abcd2345"), call("ABCD2345")]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 404]);
    const winner = a.status === 200 ? a : b;
    const body = (await winner.json()) as { token: string; endpoint: string };
    expect(body.token).toHaveLength(43);
    // The endpoint comes from APP_URL, never from the request's own host.
    expect(body.endpoint).toBe("https://board.example/api/ingest/apple");
    // The token never expires, so no cache may keep either answer.
    expect(winner.headers.get("cache-control")).toBe("no-store");
    expect((a.status === 200 ? b : a).headers.get("cache-control")).toBe("no-store");

    const [row] = await tdb().select().from(schema.applePairings);
    expect(row.pairCode).toBeNull();
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses expired, revoked, already-redeemed and unknown codes", async () => {
    await tdb().insert(schema.applePairings).values([
      { id: "expired", userId: "u1", pairCode: "EXPIRED2", pairCodeExpiresAt: new Date(Date.now() - 1) },
      { id: "revoked", userId: "u1", pairCode: "REVOKED2", pairCodeExpiresAt: new Date(Date.now() + 60_000), revokedAt: new Date() },
      { id: "used", userId: "u1", pairCode: "USEDUSED", pairCodeExpiresAt: new Date(Date.now() + 60_000), tokenHash: "x" },
    ]);
    for (const code of ["EXPIRED2", "REVOKED2", "USEDUSED", "NOPE"]) {
      const res = await call(code);
      expect(res.status, code).toBe(404);
      expect(res.headers.get("cache-control"), code).toBe("no-store");
    }
    const empty = await call("");
    expect(empty.status).toBe(400);
    expect(empty.headers.get("cache-control")).toBe("no-store");
  });

  it("is not there at all while Apple Watch is switched off", async () => {
    vi.stubEnv("APPLE_ENABLED", "");
    await tdb().insert(schema.applePairings).values({
      id: "p2",
      userId: "u1",
      pairCode: "LIVECODE",
      pairCodeExpiresAt: new Date(Date.now() + 60_000),
    });
    expect((await call("LIVECODE")).status).toBe(404);
    const [row] = await tdb().select().from(schema.applePairings);
    expect(row.pairCode).toBe("LIVECODE");
  });
});
