import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown, userId: null as string | null }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("@/lib/session", () => ({ currentUserId: async () => holder.userId }));

import { schema } from "@/db";
import { POST } from "./route";

const tdb = () => holder.db as TestDb;

const post = (body: Record<string, string>) =>
  POST(
    new NextRequest("https://board.example/api/me/profile", {
      method: "POST",
      headers: { origin: "https://board.example", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    }),
    { params: Promise.resolve({}) },
  );

beforeAll(async () => {
  holder.db = await makeTestDb();
});
beforeEach(async () => {
  vi.stubEnv("APP_URL", "https://board.example");
  holder.userId = "p1";
  await tdb().delete(schema.users);
  await tdb().insert(schema.users).values({ id: "p1", displayName: "Ada", avatarEmoji: "🐣", birthDate: "1999-03-14" });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/me/profile", () => {
  it("saves the name and ignores a birthday an old form still sends", async () => {
    const res = await post({ displayName: "Ada Lovelace", birthDate: "2001-08-30" });
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/me");
    const [u] = await tdb().select().from(schema.users);
    // The stored value is neither replaced nor cleared: the route no longer writes it.
    expect(u).toMatchObject({ displayName: "Ada Lovelace", birthDate: "1999-03-14" });
  });

  it("does not error on a birthday that is empty or not a date", async () => {
    for (const birthDate of ["", "not a date", "2000-02-31"]) {
      expect((await post({ displayName: "Ada", birthDate })).status).toBe(303);
    }
    const [u] = await tdb().select().from(schema.users);
    expect(u.birthDate).toBe("1999-03-14");
  });

  it("still refuses a name the display rule rejects", async () => {
    const res = await post({ displayName: "🔥" });
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).search).toBe("?error=name");
    const [u] = await tdb().select().from(schema.users);
    expect(u.displayName).toBe("Ada");
  });
});
