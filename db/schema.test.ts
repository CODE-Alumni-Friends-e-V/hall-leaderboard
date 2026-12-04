import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import * as schema from "./schema";
import { makeTestDb, type TestDb } from "@/test/db";

let db: TestDb;
beforeAll(async () => {
  db = await makeTestDb();
});

describe("schema on PGlite", () => {
  it("creates every table and enforces the cascades", async () => {
    await db.insert(schema.users).values({ id: "u1", displayName: "Ada" });
    await db.insert(schema.identities).values({ provider: "google", providerUserId: "g1", userId: "u1" });
    await db
      .insert(schema.oauthTokens)
      .values({ userId: "u1", provider: "google", refreshToken: "enc", grantedScopes: ["a", "b"] });
    await db.insert(schema.dailyMetrics).values({ userId: "u1", date: "2026-09-01", source: "google", steps: 10 });

    const tokens = await db.select().from(schema.oauthTokens);
    expect(tokens[0].grantedScopes).toEqual(["a", "b"]);

    await db.delete(schema.users).where(eq(schema.users.id, "u1"));
    expect(await db.select().from(schema.identities)).toHaveLength(0);
    expect(await db.select().from(schema.oauthTokens)).toHaveLength(0);
    expect(await db.select().from(schema.dailyMetrics)).toHaveLength(0);
  });

  it("keeps auth_id unique", async () => {
    await db.insert(schema.users).values({ id: "a", displayName: "A", authId: "same" });
    await expect(
      db.insert(schema.users).values({ id: "b", displayName: "B", authId: "same" }),
    ).rejects.toThrow();
  });
});
