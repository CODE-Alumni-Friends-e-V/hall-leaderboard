import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
const pulls = vi.hoisted(() => [] as [string, string][]);
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("@/lib/sync", () => ({
  syncNow: async (userId: string, provider: string) => {
    pulls.push([userId, provider]);
    return [];
  },
}));

import { schema } from "@/db";
import { POST } from "./route";

const SECRET = "whoop-secret";
const tdb = () => holder.db as TestDb;
const sign = (timestamp: string, body: string) => createHmac("sha256", SECRET).update(timestamp + body).digest("base64");
const post = (body: string, headers: Record<string, string> = {}) =>
  POST(new NextRequest("https://board.example/api/webhooks/whoop", { method: "POST", body, headers }));
const signed = (body: string, at = Date.now()) => {
  const ts = String(at);
  return post(body, { "x-whoop-signature": sign(ts, body), "x-whoop-signature-timestamp": ts });
};

beforeAll(async () => {
  holder.db = await makeTestDb();
  await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada" });
  await tdb().insert(schema.identities).values({ provider: "whoop", providerUserId: "77", userId: "u1" });
  await tdb().insert(schema.oauthTokens).values({ userId: "u1", provider: "whoop", refreshToken: "x" });
});
beforeEach(() => {
  pulls.length = 0;
  vi.stubEnv("WHOOP_CLIENT_ID", "id");
  vi.stubEnv("WHOOP_CLIENT_SECRET", SECRET);
  vi.stubEnv("DATABASE_URL", "postgres://test");
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/webhooks/whoop", () => {
  it("refuses a request without both signature headers before reading the body", async () => {
    const partial: Record<string, string>[] = [{}, { "x-whoop-signature": "x" }, { "x-whoop-signature-timestamp": String(Date.now()) }];
    for (const headers of partial) {
      let reads = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          reads++;
          controller.enqueue(new TextEncoder().encode('{"type":"sleep.updated","user_id":77}'));
          controller.close();
        },
      }, { highWaterMark: 0 });
      const response = await POST(new NextRequest("https://board.example/api/webhooks/whoop", { method: "POST", body, headers }));
      expect(response.status).toBe(401);
      expect(reads).toBe(0);
    }
    expect(pulls).toEqual([]);
  });

  it("refuses an oversized body before reading or verifying it", async () => {
    const res = await post("{}", { "content-length": String(1024 * 1024), "x-whoop-signature": "x", "x-whoop-signature-timestamp": String(Date.now()) });
    expect(res.status).toBe(413);
    const big = await signed(JSON.stringify({ pad: "x".repeat(70 * 1024) }));
    expect(big.status).toBe(413);
  });

  it("rejects a bad signature and a timestamp from the future", async () => {
    expect((await post('{"type":"sleep.updated"}')).status).toBe(401);
    const future = await signed('{"type":"sleep.updated","user_id":77}', Date.now() + 2 * 60_000);
    expect(future.status).toBe(401);
  });

  it("cancels an oversized stream before reading the remainder or touching the database", async () => {
    let reads = 0;
    const cancel = vi.fn();
    const before = await tdb().select().from(schema.oauthTokens);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads++;
        if (reads > 10) controller.close();
        else controller.enqueue(new Uint8Array(32 * 1024));
      },
      cancel,
    }, { highWaterMark: 0 });
    const response = await POST(new NextRequest("https://board.example/api/webhooks/whoop", {
      method: "POST", body, headers: { "x-whoop-signature": "x", "x-whoop-signature-timestamp": String(Date.now()) },
    }));
    expect(response.status).toBe(413);
    expect(reads).toBe(3);
    expect(cancel).toHaveBeenCalledOnce();
    expect(await tdb().select().from(schema.oauthTokens)).toEqual(before);
  });

  it("accepts a signed chunked body without changing whitespace or split UTF-8", async () => {
    const raw = '{ "type": "sleep.updated", "user_id": 77, "note": "🌙" }\n';
    const bytes = new TextEncoder().encode(raw);
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset === bytes.length) controller.close();
        else controller.enqueue(bytes.slice(offset, ++offset));
      },
    });
    const timestamp = String(Date.now());
    const response = await POST(new NextRequest("https://board.example/api/webhooks/whoop", {
      method: "POST", body,
      headers: { "x-whoop-signature": sign(timestamp, raw), "x-whoop-signature-timestamp": timestamp },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ action: "sync started" });
  });

  it("pulls the member straight after answering, with the flag as the fallback", async () => {
    const res = await signed('{"type":"sleep.updated","user_id":77}');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ action: "sync started" });
    expect(pulls).toEqual([["u1", "whoop"]]);
    const [token] = await tdb().select().from(schema.oauthTokens);
    expect(token.syncRequestedAt).not.toBeNull();
  });

  it("acknowledges events it does not act on", async () => {
    expect(await (await signed('{"type":"user.deleted","user_id":77}')).json()).toMatchObject({ action: "none" });
    expect(await (await signed('{"type":"sleep.updated","user_id":99}')).json()).toMatchObject({ action: "unknown member" });
    expect(pulls).toEqual([]);
  });
});
