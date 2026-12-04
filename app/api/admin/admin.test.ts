import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
const session = vi.hoisted(() => ({ current: null as string | null }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("@/lib/session", () => ({ currentUserId: async () => session.current }));

import { schema } from "@/db";
import { POST } from "./members/[id]/[action]/route";

const tdb = () => holder.db as TestDb;
const ORIGIN = "https://board.example";

function post(path: string, form: Record<string, string>, origin = ORIGIN) {
  const body = new URLSearchParams(form);
  return new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    body,
    headers: { origin, "content-type": "application/x-www-form-urlencoded" },
  });
}
const call = (action: string) => (req: NextRequest, { params }: { params: Promise<{ id: string }> }) =>
  POST(req, { params: params.then(({ id }) => ({ id, action })) });
const rename = call("name");
const display = call("display");
const remove = call("remove");
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const member = async (id: string) => (await tdb().select().from(schema.users)).find((u) => u.id === id);

beforeAll(async () => {
  holder.db = await makeTestDb();
});
beforeEach(async () => {
  vi.stubEnv("APP_URL", ORIGIN);
  vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789");
  session.current = "admin";
  await tdb().delete(schema.users);
  await tdb().insert(schema.users).values([
    { id: "admin", displayName: "Root", isAdmin: true },
    { id: "u1", displayName: "Ada" },
    { id: "plain", displayName: "Bob" },
  ]);
});
afterEach(() => vi.unstubAllEnvs());

describe("admin routes", () => {
  it("refuse a foreign origin before looking at who is asking", async () => {
    session.current = null;
    const res = await rename(post("/api/admin/members/u1/name", { displayName: "Eve" }, "https://evil.example"), params("u1"));
    expect(res.status).toBe(403);
    expect((await member("u1"))!.displayName).toBe("Ada");
  });

  it("refuse anonymous and non-admin members", async () => {
    session.current = null;
    expect((await display(post("/api/admin/members/u1/display", { value: "hide" }), params("u1"))).status).toBe(401);
    session.current = "plain";
    expect((await display(post("/api/admin/members/u1/display", { value: "hide" }), params("u1"))).status).toBe(403);
    expect((await remove(post("/api/admin/members/u1/remove", {}), params("u1"))).status).toBe(403);
    expect(await member("u1")).toBeDefined();
  });

  it("rename applies the name rule", async () => {
    const ok = await rename(post("/api/admin/members/u1/name", { displayName: "  Ada​   Lovelace " }), params("u1"));
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe(`${ORIGIN}/admin`);
    expect((await member("u1"))!.displayName).toBe("Ada Lovelace");

    const bad = await rename(post("/api/admin/members/u1/name", { displayName: "🔥🔥🔥" }), params("u1"));
    expect(bad.headers.get("location")).toBe(`${ORIGIN}/admin?error=name`);
    expect((await member("u1"))!.displayName).toBe("Ada Lovelace");
  });

  it("hide and show flip the switch and stamp the time", async () => {
    await display(post("/api/admin/members/u1/display", { value: "hide" }), params("u1"));
    let u = (await member("u1"))!;
    expect(u.publicDisplay).toBe(false);
    expect(u.publicDisplayAt).not.toBeNull();
    await display(post("/api/admin/members/u1/display", { value: "show" }), params("u1"));
    u = (await member("u1"))!;
    expect(u.publicDisplay).toBe(true);
    expect((await display(post("/api/admin/members/u1/display", { value: "maybe" }), params("u1"))).status).toBe(400);
  });

  it("answers 404 for an action that does not exist, after the origin check", async () => {
    expect((await call("nuke")(post("/api/admin/members/u1/nuke", {}), params("u1"))).status).toBe(404);
    expect((await call("nuke")(post("/api/admin/members/u1/nuke", {}, "https://evil.example"), params("u1"))).status).toBe(403);
  });

  it("refuses an oversized form", async () => {
    const res = await rename(post("/api/admin/members/u1/name", { displayName: "x".repeat(20_000) }), params("u1"));
    expect(res.status).toBe(413);
  });

  it("remove deletes the member and refuses the admin's own row", async () => {
    const res = await remove(post("/api/admin/members/u1/remove", {}), params("u1"));
    expect(res.status).toBe(303);
    expect(await member("u1")).toBeUndefined();
    expect((await remove(post("/api/admin/members/admin/remove", {}), params("admin"))).status).toBe(400);
    expect((await remove(post("/api/admin/members/ghost/remove", {}), params("ghost"))).status).toBe(404);
  });
});
