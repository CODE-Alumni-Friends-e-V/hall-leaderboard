import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
const session = vi.hoisted(() => ({ current: null as string | null, set: [] as string[] }));
const provider = vi.hoisted(() => ({ finish: null as null | ((code: string, verifier?: string) => Promise<unknown>) }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("@/lib/session", () => ({
  currentUserId: async () => session.current,
  setSession: async (id: string) => {
    session.set.push(id);
  },
}));
vi.mock("@/lib/sync", () => ({ syncUser: async () => ({ userId: "", source: "whoop", updatedDates: [], errors: [] }) }));

import { schema } from "@/db";
import { decrypt } from "./crypto";
import { ConnectError, type Connected, finishConnection, type ProviderAdapter, startConnection } from "./connect-flow";
import { INVITE_COOKIE, newState, PKCE_COOKIE, stateCookie } from "./oauth-state";

const ORIGIN = "https://board.example";
const tdb = () => holder.db as TestDb;

const connected = (over: Partial<Connected> = {}): Connected => ({
  providerUserId: "w-77",
  givenName: "Ada",
  firstName: "Ada",
  tokens: { accessToken: "a1", refreshToken: "r1", expiresIn: 3600, grantedScopes: ["offline"] },
  ...over,
});

const FAKE: ProviderAdapter = {
  provider: "whoop",
  configured: () => true,
  start: (state) => ({ url: `https://provider.example/authorize?state=${state}` }),
  finish: (code, verifier) => provider.finish!(code, verifier) as Promise<Connected>,
};

/** `null` means a link with no `?invite=` at all, which is what university mode sends. */
const start = (invite: string | null = "SECRET") =>
  startConnection(new NextRequest(`${ORIGIN}/api/auth/whoop/login${invite === null ? "" : `?invite=${invite}`}`), FAKE);

function university() {
  vi.stubEnv("SUPABASE_URL", "https://x.supabase.co");
  vi.stubEnv("SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("ELIGIBLE_DOMAIN", "code.berlin");
}

function callback(query: string, cookies: Record<string, string>) {
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return finishConnection(new NextRequest(`${ORIGIN}/api/auth/whoop/callback?${query}`, { headers: { cookie } }), FAKE);
}
const location = (res: Response) => res.headers.get("location");
const cleared = (res: Response, name: string) => res.headers.get("set-cookie")?.includes(`${name}=;`) ?? false;

beforeAll(async () => {
  holder.db = await makeTestDb();
});
beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789");
  vi.stubEnv("APP_URL", ORIGIN);
  vi.stubEnv("INVITE_CODE", "SECRET");
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_ANON_KEY", "");
  vi.stubEnv("ELIGIBLE_DOMAIN", "");
  session.current = null;
  session.set.length = 0;
  provider.finish = async () => connected();
  await tdb().delete(schema.users);
});
afterEach(() => vi.unstubAllEnvs());

describe("startConnection", () => {
  it("refuses a wrong invite in legacy mode and sends a right one to the provider with a signed state", async () => {
    expect(location(await start("nope"))).toBe(`${ORIGIN}/connect?error=invite`);
    const res = await start();
    const url = new URL(location(res)!);
    expect(url.origin).toBe("https://provider.example");
    const state = url.searchParams.get("state")!;
    expect(res.cookies.get(stateCookie("whoop"))?.value).toBe(state);
    expect(res.cookies.get(INVITE_COOKIE)?.value).toBe("SECRET");
    expect(res.cookies.get(PKCE_COOKIE)).toBeUndefined();
  });

  it("sends a signed-out visitor to the CODE sign-in first in university mode", async () => {
    university();
    expect(location(await start(null))).toBe(`${ORIGIN}/connect?error=code_first`);
  });

  it("asks a signed-in member for no invite code in university mode, and carries none", async () => {
    university();
    session.current = "u1";
    await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada", authId: "auth-1" });
    const res = await start(null);
    expect(new URL(location(res)!).origin).toBe("https://provider.example");
    expect(res.cookies.get(INVITE_COOKIE)).toBeUndefined();
    // A wrong code in an old link is ignored rather than refused: it is not a gate here.
    expect(new URL(location(await start("nope"))!).origin).toBe("https://provider.example");
  });
});

describe("finishConnection", () => {
  const withState = (over: Record<string, string> = {}) => {
    const state = newState("whoop", session.current);
    return { query: `code=abc&state=${state}`, cookies: { [stateCookie("whoop")]: state, [INVITE_COOKIE]: "SECRET", ...over } };
  };

  it("creates the member, stores the tokens, signs them in and clears the flow", async () => {
    const { query, cookies } = withState();
    const res = await callback(query, cookies);
    expect(location(res)).toBe(`${ORIGIN}/me?welcome=1`);
    const [user] = await tdb().select().from(schema.users);
    expect(user.displayName).toBe("Ada");
    const [token] = await tdb().select().from(schema.oauthTokens);
    expect(token).toMatchObject({ userId: user.id, provider: "whoop", grantedScopes: ["offline"] });
    expect(decrypt(token.refreshToken)).toBe("r1");
    expect(session.set).toEqual([user.id]);
    expect(cleared(res, stateCookie("whoop"))).toBe(true);
    expect(cleared(res, INVITE_COOKIE)).toBe(true);
  });

  it("refuses a state that does not match, was minted for another session, or is missing", async () => {
    const { query } = withState();
    expect(location(await callback(query, { [INVITE_COOKIE]: "SECRET" }))).toBe(`${ORIGIN}/connect?error=state&invite=SECRET`);
    session.current = "someone";
    const foreign = withState();
    session.current = null;
    expect(location(await callback(foreign.query, foreign.cookies))).toContain("error=state");
    expect(await tdb().select().from(schema.users)).toHaveLength(0);
  });

  it("names the provider's own failures and keeps the invite", async () => {
    const { query, cookies } = withState();
    expect(location(await callback("error=access_denied", cookies))).toBe(`${ORIGIN}/connect?error=denied&invite=SECRET`);
    provider.finish = async () => {
      throw new ConnectError("no_refresh_token");
    };
    expect(location(await callback(query, cookies))).toBe(`${ORIGIN}/connect?error=no_refresh_token&invite=SECRET`);
    // Anything that is not the provider's own failure is ours: no bare 500,
    // the flow's cookies are dropped, and the member can try again.
    provider.finish = async () => {
      throw new Error("provider exploded");
    };
    const res = await callback(query, cookies);
    expect(location(res)).toBe(`${ORIGIN}/connect?error=error&invite=SECRET`);
    expect(cleared(res, stateCookie("whoop"))).toBe(true);
    expect(await tdb().select().from(schema.users)).toHaveLength(0);
  });

  it("rejects a still-valid anonymous legacy OAuth state after CODE mode is enabled", async () => {
    await tdb().insert(schema.users).values({ id: "owner", displayName: "Owner" });
    await tdb().insert(schema.identities).values({ provider: "whoop", providerUserId: "w-77", userId: "owner" });
    const { query, cookies } = withState();
    university();
    const res = await callback(query, cookies);
    expect(location(res)).toBe(`${ORIGIN}/connect?error=code_first`);
    expect(session.set).toEqual([]);
    expect(await tdb().select().from(schema.oauthTokens)).toHaveLength(0);
  });

  it("maps the membership and ownership refusals to their messages, with no invite in university mode", async () => {
    university();
    // The cookie is there from a legacy link; university mode must not put it
    // back into the URL it sends people to.
    const anon = withState();
    expect(location(await callback(anon.query, anon.cookies))).toBe(`${ORIGIN}/connect?error=code_first`);

    await tdb().insert(schema.users).values([{ id: "owner", displayName: "Owner", authId: "auth-owner" }, { id: "other", displayName: "Other", authId: "auth-other" }]);
    await tdb().insert(schema.identities).values({ provider: "whoop", providerUserId: "w-77", userId: "owner" });
    session.current = "other";
    const taken = withState();
    expect(location(await callback(taken.query, taken.cookies))).toBe(`${ORIGIN}/connect?error=device_taken`);
    expect(session.set).toEqual([]);
  });
});
