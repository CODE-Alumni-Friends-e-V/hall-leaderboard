import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
const session = vi.hoisted(() => ({ current: null as string | null, set: [] as string[] }));
const supa = vi.hoisted(() => ({ user: null as unknown, error: null as unknown, signedOut: 0, deleted: [] as string[] }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("@/lib/session", () => ({
  currentUserId: async () => session.current,
  setSession: async (id: string) => {
    session.set.push(id);
  },
}));
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  deleteAuthUser: async (id: string) => {
    supa.deleted.push(id);
    return true;
  },
  supabaseServer: async () => ({
    auth: {
      exchangeCodeForSession: async () => ({ data: { user: supa.user }, error: supa.error }),
      signOut: async () => {
        supa.signedOut += 1;
        return { error: null };
      },
    },
  }),
}));

import { schema } from "@/db";
import { encrypt } from "@/lib/crypto";
import { GET } from "./route";

const tdb = () => holder.db as TestDb;

/** What Supabase hands back for a CODE Workspace account signed in through Google. */
const student = (over: Record<string, unknown> = {}) => ({
  id: "auth-1",
  email: "ada@code.berlin",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  app_metadata: { provider: "google", providers: ["google"] },
  user_metadata: { given_name: "Ada", name: "Ada Lovelace" },
  identities: [{ provider: "google", identity_data: { custom_claims: { hd: "code.berlin" } } }],
  ...over,
});

/** `stale` is a leftover legacy invite cookie: university mode must ignore it. */
const call = (query = "code=abc", stale: string | null = null) =>
  GET(new NextRequest(`https://board.example/api/auth/code/callback?${query}`, { headers: stale ? { cookie: `fl_invite=${stale}` } : {} }));
const location = (res: Response) => res.headers.get("location");

beforeAll(async () => {
  holder.db = await makeTestDb();
});
beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789");
  vi.stubEnv("APP_URL", "https://board.example");
  vi.stubEnv("SUPABASE_URL", "https://x.supabase.co");
  vi.stubEnv("SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("ELIGIBLE_DOMAIN", "code.berlin");
  // Configured on purpose: university mode must not consult it.
  vi.stubEnv("INVITE_CODE", "SECRET");
  session.current = null;
  session.set.length = 0;
  supa.user = student();
  supa.error = null;
  supa.signedOut = 0;
  supa.deleted.length = 0;
  await tdb().delete(schema.users);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/auth/code/callback", () => {
  it("creates the member from a verified Workspace account alone and sends them to pick a device", async () => {
    const res = await call();
    // The account is the whole gate: nothing was asked for and nothing rides along.
    expect(location(res)).toBe("https://board.example/connect");
    const [u] = await tdb().select().from(schema.users);
    expect(u).toMatchObject({ authId: "auth-1", displayName: "Ada" });
    expect(u.displayName).not.toContain("@");
    expect(session.set).toEqual([u.id]);
    // The Supabase session has done its job; only the app's own cookie remains.
    expect(supa.signedOut).toBe(1);
  });

  it("recognises a returning member and lands them on their page once a device is connected", async () => {
    await call();
    const [u] = await tdb().select().from(schema.users);
    await tdb().insert(schema.oauthTokens).values({ userId: u.id, provider: "whoop", refreshToken: encrypt("r") });
    const res = await call();
    expect(location(res)).toBe("https://board.example/me");
    expect(await tdb().select().from(schema.users)).toHaveLength(1);
  });

  it("asks for no invite code at all, and never puts one back into the URL", async () => {
    // An invite code is configured, an old link carries a wrong one, a stale
    // cookie holds another: none of it is a gate, and none of it travels.
    const res = await call("code=abc&invite=WRONG", "WRONG");
    expect(location(res)).toBe("https://board.example/connect");
    expect(await tdb().select().from(schema.users)).toHaveLength(1);
    expect(supa.deleted).toEqual([]);
  });

  it("admits a member on a deployment with no invite code configured", async () => {
    vi.stubEnv("INVITE_CODE", "");
    expect(location(await call())).toBe("https://board.example/connect");
    expect(await tdb().select().from(schema.users)).toHaveLength(1);
  });

  it("refuses a consumer account with a look-alike address (no Workspace claim)", async () => {
    supa.user = student({ identities: [{ provider: "google", identity_data: {} }] });
    const res = await call();
    expect(location(res)).toBe("https://board.example/connect?error=not_member_domain");
    expect(supa.signedOut).toBe(1);
    expect(supa.deleted).toEqual(["auth-1"]);
    expect(await tdb().select().from(schema.users)).toHaveLength(0);
    expect(session.set).toEqual([]);
  });

  it("refuses an existing member whose account stops passing the check, but keeps their Auth user", async () => {
    // A wrong ELIGIBLE_DOMAIN, or a claim Google left out, refuses real members
    // too. Their Auth user is the only way back to their row, so it stays.
    await call();
    const [member] = await tdb().select().from(schema.users);
    session.set.length = 0;
    vi.stubEnv("ELIGIBLE_DOMAIN", "code.example");
    const res = await call();
    expect(location(res)).toBe("https://board.example/connect?error=not_member_domain");
    expect(supa.deleted).toEqual([]);
    expect(supa.signedOut).toBe(2);
    expect(await tdb().select().from(schema.users)).toEqual([member]);
    expect(session.set).toEqual([]);
  });

  it("keeps a refused account when it cannot tell whether it is a member's", async () => {
    supa.user = student({ identities: [{ provider: "google", identity_data: {} }] });
    const working = holder.db;
    holder.db = { select: () => { throw new Error("database unreachable"); } };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await call();
      expect(location(res)).toBe("https://board.example/connect?error=not_member_domain");
      expect(supa.signedOut).toBe(1);
      expect(supa.deleted).toEqual([]);
      expect(logged).toHaveBeenCalledOnce();
    } finally {
      holder.db = working;
      logged.mockRestore();
    }
  });

  it("refuses an account on another domain even with a Workspace claim", async () => {
    supa.user = student({
      email: "ada@other.example",
      identities: [{ provider: "google", identity_data: { custom_claims: { hd: "other.example" } } }],
    });
    expect(location(await call())).toContain("error=not_member_domain");
  });

  it("refuses sign-ins that did not come through Google", async () => {
    supa.user = student({ app_metadata: { provider: "email", providers: ["email"] } });
    expect(location(await call())).toContain("error=not_member_domain");
    expect(supa.signedOut).toBe(1);
  });

  it("refuses an unconfirmed address", async () => {
    supa.user = student({ email_confirmed_at: null });
    expect(location(await call())).toContain("error=not_member_domain");
  });

  it("reports a failed exchange and a missing code without creating anything", async () => {
    supa.error = { message: "bad code" };
    expect(location(await call())).toBe("https://board.example/connect?error=code_exchange");
    expect(location(await call(""))).toBe("https://board.example/connect?error=code_denied");
    expect(await tdb().select().from(schema.users)).toHaveLength(0);
  });

  it("is not a way in when university mode is off or half configured", async () => {
    vi.stubEnv("SUPABASE_ANON_KEY", "");
    expect(location(await call())).toContain("error=code_unconfigured");
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("ELIGIBLE_DOMAIN", "");
    expect(location(await call())).toContain("error=code_unconfigured");
    expect(await tdb().select().from(schema.users)).toHaveLength(0);
  });
});
