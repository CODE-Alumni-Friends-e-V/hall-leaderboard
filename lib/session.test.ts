import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
const store = vi.hoisted(() => new Map<string, string>());
const options = vi.hoisted(() => new Map<string, Record<string, unknown>>());
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => (store.has(name) ? { name, value: store.get(name)! } : undefined),
    set: (name: string, value: string, opts?: Record<string, unknown>) => {
      store.set(name, value);
      if (opts) options.set(name, opts);
    },
    delete: (name: string) => store.delete(name),
  }),
}));

import { schema } from "@/db";
import { sign } from "./crypto";
import { POST as logout } from "@/app/api/auth/logout/route";
import { clearSession, currentUserId, sessionCookieValue, sessionIdFromCookie, setSession } from "./session";

const DAY = 24 * 60 * 60 * 1000;
const ID = "a".repeat(64);
const tdb = () => holder.db as TestDb;
const replay = (value: string) => store.set("fl_session", value);

beforeAll(async () => { holder.db = await makeTestDb(); });
beforeEach(async () => {
  store.clear();
  options.clear();
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_ANON_KEY", "");
  vi.stubEnv("ELIGIBLE_DOMAIN", "");
  vi.stubEnv("APP_URL", "http://localhost:3000");
  vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789");
  await tdb().delete(schema.users);
  await tdb().insert(schema.users).values([{ id: "u1", displayName: "Ada" }, { id: "u2", displayName: "Bob" }]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("revocable session", () => {
  it("is empty with no cookie", async () => {
    expect(await currentUserId()).toBeNull();
  });

  it("sets the cookie HttpOnly, Lax, site-wide, for ninety days, and Secure in production", async () => {
    await setSession("u1");
    expect(options.get("fl_session")).toEqual({ httpOnly: true, secure: false, sameSite: "lax", path: "/", maxAge: 90 * 24 * 60 * 60 });
    vi.stubEnv("NODE_ENV", "production");
    await setSession("u1");
    expect(options.get("fl_session")).toMatchObject({ httpOnly: true, secure: true });
  });

  it("rejects a copied cookie after logout while keeping another device signed in", async () => {
    await setSession("u1");
    const first = store.get("fl_session")!;
    store.clear();
    await setSession("u1");
    const other = store.get("fl_session")!;
    replay(first);
    expect(await currentUserId()).toBe("u1");
    await clearSession();
    replay(first);
    expect(await currentUserId()).toBeNull();
    replay(other);
    expect(await currentUserId()).toBe("u1");
  });

  it("rotates and revokes this browser's old cookie when switching account", async () => {
    await setSession("u1");
    const old = store.get("fl_session")!;
    await setSession("u2");
    expect(await currentUserId()).toBe("u2");
    replay(old);
    expect(await currentUserId()).toBeNull();
    expect(await tdb().select().from(schema.sessions)).toHaveLength(1);
  });

  it("deleting a member immediately invalidates all their sessions", async () => {
    await setSession("u1");
    await tdb().delete(schema.users).where(eq(schema.users.id, "u1"));
    expect(await currentUserId()).toBeNull();
    expect(await tdb().select().from(schema.sessions)).toHaveLength(0);
  });

  it("checks database expiry and removes expired rows on the next login", async () => {
    await tdb().insert(schema.sessions).values({ id: ID, userId: "u1", expiresAt: new Date(Date.now() - DAY) });
    replay(sessionCookieValue(ID));
    expect(await currentUserId()).toBeNull();
    await setSession("u1");
    expect(await tdb().select().from(schema.sessions)).toHaveLength(1);
  });

  it("cannot create authorization for a nonexistent member or a missing session row", async () => {
    replay(sessionCookieValue(ID));
    expect(await currentUserId()).toBeNull();
    store.clear();
    await expect(setSession("gone")).rejects.toThrow();
    expect(store.has("fl_session")).toBe(false);
  });

  it("does not claim logout succeeded if database revocation fails", async () => {
    await setSession("u1");
    const old = store.get("fl_session")!;
    vi.spyOn(tdb(), "delete").mockImplementationOnce(() => { throw new Error("database offline"); });
    await expect(clearSession()).rejects.toThrow("database offline");
    expect(store.get("fl_session")).toBe(old);
    expect(await currentUserId()).toBe("u1");
  });
  it("the logout route revokes replay and rejects cross-origin attempts", async () => {
    await setSession("u1");
    const copied = store.get("fl_session")!;
    const request = (origin: string) => new NextRequest("http://localhost:3000/api/auth/logout", { method: "POST", headers: { origin } });
    const context = { params: Promise.resolve({}) };
    expect((await logout(request("https://foreign.example"), context)).status).toBe(403);
    expect(await currentUserId()).toBe("u1");
    expect((await logout(request("http://localhost:3000"), context)).status).toBe(303);
    replay(copied);
    expect(await currentUserId()).toBeNull();
  });

  it("the logout route propagates a revocation failure instead of redirecting as success", async () => {
    await setSession("u1");
    vi.spyOn(tdb(), "delete").mockImplementationOnce(() => { throw new Error("database offline"); });
    const request = new NextRequest("http://localhost:3000/api/auth/logout", { method: "POST", headers: { origin: "http://localhost:3000" } });
    await expect(logout(request, { params: Promise.resolve({}) })).rejects.toThrow("database offline");
    expect(await currentUserId()).toBe("u1");
  });

});

describe("signed session envelope", () => {
  it("expires at ninety days regardless of browser retention", () => {
    const issued = Date.parse("2026-06-01T00:00:00Z");
    const value = sessionCookieValue(ID, issued);
    expect(sessionIdFromCookie(value, issued + 89 * DAY)).toBe(ID);
    expect(sessionIdFromCookie(value, issued + 90 * DAY)).toBeNull();
  });

  it("refuses future and edited issue times", () => {
    const now = Date.parse("2026-09-04T12:00:00Z");
    expect(sessionIdFromCookie(sessionCookieValue(ID, now + 5 * 60_000), now)).toBeNull();
    const [v, id, issued, sig] = sessionCookieValue(ID, now - 100 * DAY).split(".");
    expect(sessionIdFromCookie([v, id, String(Number(issued) + 50 * DAY), sig].join("."), now)).toBeNull();
  });

  it("rejects forged, malformed and previous member-ID cookies", async () => {
    const old = `2.u1.${Date.now()}`;
    for (const raw of ["nodot", ".sig", `u1.${sign("u1")}`, `${old}.${sign(old)}`, `3.${ID}.notanumber.sig`, `3.short.${Date.now()}.sig`]) {
      replay(raw);
      expect(await currentUserId(), raw).toBeNull();
    }
    const [v, , issued, sig] = sessionCookieValue(ID).split(".");
    replay([v, "b".repeat(64), issued, sig].join("."));
    expect(await currentUserId()).toBeNull();
  });

  it("supports old signing secrets only during the configured rotation window", async () => {
    await setSession("u1");
    const old = process.env.AUTH_SECRET!;
    vi.stubEnv("AUTH_SECRET", "another-secret-that-is-also-long-enough-987654321");
    expect(await currentUserId()).toBeNull();
    vi.stubEnv("AUTH_SECRET_PREVIOUS", old);
    expect(await currentUserId()).toBe("u1");
    vi.stubEnv("AUTH_SECRET_PREVIOUS", "");
    expect(await currentUserId()).toBeNull();
  });
});
