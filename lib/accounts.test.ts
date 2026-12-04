import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
const revoked = vi.hoisted(() => ({ google: [] as string[], whoop: [] as string[], freshWhoop: null as string | null }));
const session = vi.hoisted(() => ({ current: null as string | null }));
const supabase = vi.hoisted(() => ({ deleted: [] as string[], fail: false }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("@/lib/google", async (orig) => ({
  ...(await orig<typeof import("@/lib/google")>()),
  revokeToken: async (t: string) => {
    revoked.google.push(t);
  },
}));
vi.mock("@/lib/whoop", async (orig) => ({
  ...(await orig<typeof import("@/lib/whoop")>()),
  revokeToken: async (t: string) => {
    revoked.whoop.push(t);
  },
  refreshAccessToken: async () => {
    if (!revoked.freshWhoop) throw new Error("offline in tests");
    return { access_token: revoked.freshWhoop, refresh_token: "n", expires_in: 3600, token_type: "bearer", scope: "" };
  },
}));
vi.mock("@/lib/session", () => ({ currentUserId: async () => session.current }));
vi.mock("@/lib/supabase", () => ({
  deleteAuthUser: async (id: string) => {
    supabase.deleted.push(id);
    return !supabase.fail;
  },
}));

import { db, schema } from "@/db";
import {
  appleEnabled,
  deleteMember,
  DeviceOwnedError,
  hasConnection,
  MembershipRequiredError,
  needsCodeSignIn,
  replaceOtherSources,
  resolveAccount,
  resolveUniversityAccount,
  universityStatus,
} from "./accounts";
import { encrypt } from "./crypto";
import { NAME_MAX } from "./names";

const tdb = () => holder.db as TestDb;

function university() {
  vi.stubEnv("SUPABASE_URL", "https://x.supabase.co");
  vi.stubEnv("SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("ELIGIBLE_DOMAIN", "code.berlin");
}

/** A member with a Google device: token, identity and a week of history. */
async function googleMember(id = "u1") {
  await tdb().insert(schema.users).values({ id, displayName: "Ada", primarySource: "google" });
  await tdb().insert(schema.identities).values({ provider: "google", providerUserId: `g-${id}`, userId: id });
  await tdb()
    .insert(schema.oauthTokens)
    .values({ userId: id, provider: "google", refreshToken: encrypt("g-refresh") });
  await tdb()
    .insert(schema.dailyMetrics)
    .values([
      { userId: id, date: "2026-09-01", source: "google", steps: 8000 },
      { userId: id, date: "2026-09-02", source: "google", steps: 9000 },
    ]);
}

beforeAll(async () => {
  holder.db = await makeTestDb();
});
beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789");
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_ANON_KEY", "");
  vi.stubEnv("ELIGIBLE_DOMAIN", "");
  vi.stubEnv("APPLE_ENABLED", "");
  session.current = null;
  supabase.deleted.length = 0;
  supabase.fail = false;
  revoked.google.length = 0;
  revoked.whoop.length = 0;
  revoked.freshWhoop = null;
  await tdb().delete(schema.users);
});
afterEach(() => vi.unstubAllEnvs());

describe("universityStatus", () => {
  it("is off with nothing configured and on with everything", () => {
    expect(universityStatus()).toBe("off");
    university();
    expect(universityStatus()).toBe("on");
  });

  it("refuses to guess when only part of the configuration is present", () => {
    vi.stubEnv("SUPABASE_URL", "https://x.supabase.co");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(universityStatus()).toBe("misconfigured");
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/missing SUPABASE_ANON_KEY, ELIGIBLE_DOMAIN/));
    log.mockRestore();
  });

  it("treats whitespace as unset", () => {
    university();
    vi.stubEnv("ELIGIBLE_DOMAIN", "   ");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(universityStatus()).toBe("misconfigured");
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/missing ELIGIBLE_DOMAIN$/));
    log.mockRestore();
  });
});

describe("appleEnabled", () => {
  it("is on only for the literal 1", () => {
    expect(appleEnabled()).toBe(false);
    vi.stubEnv("APPLE_ENABLED", "true");
    expect(appleEnabled()).toBe(false);
    vi.stubEnv("APPLE_ENABLED", "1");
    expect(appleEnabled()).toBe(true);
  });
});

describe("needsCodeSignIn", () => {
  it("gates device connections on a session only in university mode", async () => {
    expect(await needsCodeSignIn()).toBe(false);
    university();
    expect(await needsCodeSignIn()).toBe(true);
    session.current = "u1";
    expect(await needsCodeSignIn()).toBe(true);
    await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada" });
    expect(await needsCodeSignIn()).toBe(true);
    await tdb().update(schema.users).set({ authId: "auth-1" }).where(eq(schema.users.id, "u1"));
    expect(await needsCodeSignIn()).toBe(false);
  });

  it("refuses every device flow on a half-configured deployment, signed in or not", async () => {
    vi.stubEnv("SUPABASE_URL", "https://x.supabase.co");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    session.current = "u1";
    expect(await needsCodeSignIn()).toBe(true);
    await expect(resolveAccount({ provider: "whoop", providerUserId: "w1", sessionUserId: null })).rejects.toBeInstanceOf(
      MembershipRequiredError,
    );
    log.mockRestore();
  });
});

describe("resolveAccount", () => {
  it("returns the owner of a known identity without touching anything", async () => {
    await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada" });
    await tdb().insert(schema.identities).values({ provider: "google", providerUserId: "g1", userId: "u1" });
    const r = await resolveAccount({ provider: "google", providerUserId: "g1", sessionUserId: "someone-else" });
    expect(r.user.id).toBe("u1");
    expect(r.isNew).toBe(false);
  });

  it("attaches a new identity to the signed-in member instead of creating a second account", async () => {
    await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada" });
    const r = await resolveAccount({ provider: "whoop", providerUserId: "w1", sessionUserId: "u1" });
    expect(r.user.id).toBe("u1");
    expect(r.isNew).toBe(false);
    const ids = await tdb().select().from(schema.identities);
    expect(ids).toMatchObject([{ provider: "whoop", providerUserId: "w1", userId: "u1" }]);
    expect(await tdb().select().from(schema.users)).toHaveLength(1);
  });

  it("switches to a device's owner in legacy mode, where the device is the login", async () => {
    await googleMember();
    await tdb().insert(schema.users).values({ id: "u2", displayName: "Bob" });
    const r = await resolveAccount({ provider: "google", providerUserId: "g-u1", sessionUserId: "u2" });
    expect(r.user.id).toBe("u1");
  });

  it("fills a legacy member's missing first name from the device's sign-in", async () => {
    await googleMember();
    const r = await resolveAccount({ provider: "google", providerUserId: "g-u1", firstName: "Ada", sessionUserId: null });
    expect(r.user).toMatchObject({ id: "u1", firstName: "Ada", firstNameCheck: false });
  });

  it("does not store a device's given name of several words without a family name", async () => {
    const r = await resolveAccount({ provider: "whoop", providerUserId: "w9", givenName: "Anna Kowalski", firstName: "Anna Kowalski", sessionUserId: null });
    expect(r.user).toMatchObject({ firstName: null, firstNameCheck: true });
  });

  it("keeps both devices when a legacy member adds a second", async () => {
    await googleMember();
    await resolveAccount({ provider: "whoop", providerUserId: "w1", sessionUserId: "u1" });
    expect((await tdb().select().from(schema.identities)).map((i) => i.provider).sort()).toEqual(["google", "whoop"]);
    expect((await tdb().select().from(schema.oauthTokens)).map((t) => t.provider)).toEqual(["google"]);
    expect(revoked.google).toEqual([]);
  });

  it("creates a member with the given name, the provider as primary source, and the identity", async () => {
    const r = await resolveAccount({
      provider: "google",
      providerUserId: "g9",
      givenName: "A".repeat(50),
      sessionUserId: null,
    });
    expect(r.isNew).toBe(true);
    const [u] = await tdb().select().from(schema.users).where(eq(schema.users.id, r.user.id));
    expect(u.displayName).toHaveLength(NAME_MAX);
    expect(u.primarySource).toBe("google");
    expect(u.googleUserId).toBe("g9");
    const ids = await tdb().select().from(schema.identities);
    expect(ids).toMatchObject([{ provider: "google", providerUserId: "g9", userId: r.user.id }]);
  });

  it("falls back to a placeholder name", async () => {
    const r = await resolveAccount({ provider: "whoop", providerUserId: "w2", givenName: "  " });
    const [u] = await tdb().select().from(schema.users).where(eq(schema.users.id, r.user.id));
    expect(u.displayName).toBe("New Member");
  });

  it("ignores a session that names a member who no longer exists", async () => {
    const r = await resolveAccount({ provider: "whoop", providerUserId: "w3", sessionUserId: "gone" });
    expect(r.isNew).toBe(true);
    expect(await tdb().select().from(schema.users)).toHaveLength(1);
  });

  describe("in university mode", () => {
    beforeEach(university);

    it("refuses to create a member from a device alone", async () => {
      await expect(resolveAccount({ provider: "whoop", providerUserId: "w1", sessionUserId: null })).rejects.toBeInstanceOf(
        MembershipRequiredError,
      );
      expect(await tdb().select().from(schema.users)).toHaveLength(0);
      expect(await tdb().select().from(schema.identities)).toHaveLength(0);
    });

    it("refuses a device that belongs to another anchored member while someone else is signed in", async () => {
      await googleMember();
      await tdb().update(schema.users).set({ authId: "auth-1" }).where(eq(schema.users.id, "u1"));
      await tdb().insert(schema.users).values({ id: "u2", displayName: "Bob", authId: "auth-2" });
      await expect(resolveAccount({ provider: "google", providerUserId: "g-u1", sessionUserId: "u2" })).rejects.toBeInstanceOf(
        DeviceOwnedError,
      );
      expect((await tdb().select().from(schema.identities)).map((i) => i.userId)).toEqual(["u1"]);
      expect(await tdb().select().from(schema.users)).toHaveLength(2);
    });

    it("moves a fresh CODE account onto the pre-launch member who owns the device, keeping their history", async () => {
      await googleMember(); // joined before university mode: history, no auth id, no usable session
      await tdb().insert(schema.users).values({ id: "u2", displayName: "Ada L.", authId: "auth-2" });
      const r = await resolveAccount({ provider: "google", providerUserId: "g-u1", sessionUserId: "u2" });
      expect(r).toMatchObject({ isNew: false, user: { id: "u1", authId: "auth-2", displayName: "Ada" } });
      expect((await tdb().select().from(schema.users)).map((u) => u.id)).toEqual(["u1"]);
      expect(await tdb().select().from(schema.dailyMetrics)).toHaveLength(2);
      expect((await tdb().select().from(schema.oauthTokens)).map((t) => t.userId)).toEqual(["u1"]);
    });

    it("carries Google's given name onto the adopted member unless they confirmed their own", async () => {
      await googleMember();
      await tdb().update(schema.users).set({ displayName: "Weber Jonas", firstNameCheck: true });
      await tdb().insert(schema.users).values({ id: "u2", displayName: "Jonas W.", authId: "auth-2", firstName: "Jonas" });
      const r = await resolveAccount({ provider: "google", providerUserId: "g-u1", sessionUserId: "u2" });
      expect(r.user).toMatchObject({ id: "u1", firstName: "Jonas", firstNameCheck: false });

      await tdb().delete(schema.users);
      await googleMember();
      await tdb().update(schema.users).set({ firstName: "Addy" });
      await tdb().insert(schema.users).values({ id: "u2", displayName: "Ada L.", authId: "auth-2", firstName: "Ada" });
      const kept = await resolveAccount({ provider: "google", providerUserId: "g-u1", sessionUserId: "u2" });
      expect(kept.user).toMatchObject({ id: "u1", firstName: "Addy" });
    });

    it("never lets a CODE account that already holds a device absorb another member's row", async () => {
      await googleMember();
      await tdb().insert(schema.users).values({ id: "u2", displayName: "Bob", authId: "auth-2" });
      await tdb().insert(schema.oauthTokens).values({ userId: "u2", provider: "whoop", refreshToken: encrypt("w") });
      await expect(resolveAccount({ provider: "google", providerUserId: "g-u1", sessionUserId: "u2" })).rejects.toBeInstanceOf(
        DeviceOwnedError,
      );
      expect(await tdb().select().from(schema.users)).toHaveLength(2);
    });

    it.each([null, "gone", "u1"])("requires a current CODE anchor even for a known device (session %s)", async (sessionUserId) => {
      await googleMember();
      await expect(resolveAccount({ provider: "google", providerUserId: "g-u1", sessionUserId })).rejects.toBeInstanceOf(MembershipRequiredError);
      expect(await tdb().select().from(schema.users)).toHaveLength(1);
      expect(await tdb().select().from(schema.dailyMetrics)).toHaveLength(2);
    });

    it("lets a CODE member reconnect their own known device", async () => {
      await googleMember();
      await tdb().update(schema.users).set({ authId: "auth-1" }).where(eq(schema.users.id, "u1"));
      const result = await resolveAccount({ provider: "google", providerUserId: "g-u1", sessionUserId: "u1" });
      expect(result.user.id).toBe("u1");
    });

    it("replaces the old device when a member connects a new one, and keeps their history", async () => {
      await googleMember();
      await tdb().update(schema.users).set({ authId: "auth-1" }).where(eq(schema.users.id, "u1"));
      const r = await resolveAccount({ provider: "whoop", providerUserId: "w1", sessionUserId: "u1" });
      expect(r.user.id).toBe("u1");
      expect(r.isNew).toBe(false);
      expect(revoked.google).toEqual(["g-refresh"]);
      expect((await tdb().select().from(schema.oauthTokens)).map((t) => t.provider)).toEqual([]);
      expect((await tdb().select().from(schema.identities)).map((i) => i.provider)).toEqual(["whoop"]);
      expect(await tdb().select().from(schema.dailyMetrics)).toHaveLength(2);
      const [u] = await tdb().select().from(schema.users);
      expect(u.primarySource).toBe("whoop");
    });
  });
});

describe("replaceOtherSources", () => {
  it("removes every other source, keeps the metrics, and promotes the kept one", async () => {
    await googleMember();
    await tdb().insert(schema.identities).values({ provider: "whoop", providerUserId: "w1", userId: "u1" });
    await tdb()
      .insert(schema.oauthTokens)
      .values({ userId: "u1", provider: "whoop", refreshToken: encrypt("w-refresh"), accessToken: encrypt("w-access") });
    await tdb().insert(schema.applePairings).values({ id: "p1", userId: "u1" });

    await replaceOtherSources(tdb(), "u1", "whoop");

    expect((await db().select().from(schema.oauthTokens)).map((t) => t.provider)).toEqual(["whoop"]);
    expect((await db().select().from(schema.identities)).map((i) => i.provider)).toEqual(["whoop"]);
    expect(await db().select().from(schema.applePairings)).toHaveLength(0);
    expect(await db().select().from(schema.dailyMetrics)).toHaveLength(2);
    const [u] = await db().select().from(schema.users);
    expect(u.primarySource).toBe("whoop");
  });

  it("keeps the Apple pairing when Apple is the source being kept", async () => {
    await googleMember();
    await tdb().insert(schema.applePairings).values({ id: "p1", userId: "u1" });
    await replaceOtherSources(tdb(), "u1", "apple");
    expect(await db().select().from(schema.applePairings)).toHaveLength(1);
    expect(await db().select().from(schema.oauthTokens)).toHaveLength(0);
  });
});

describe("resolveUniversityAccount", () => {
  // The confirmed Workspace account is the whole gate in university mode: no
  // invite code is passed in, because there is none to pass.
  it("creates the member on first sign-in from the account alone, anchored on the auth id", async () => {
    const r = await resolveUniversityAccount({ authId: "auth-1", givenName: "Ada", sessionUserId: null });
    expect(r.isNew).toBe(true);
    const [u] = await tdb().select().from(schema.users);
    expect(u).toMatchObject({ id: r.user.id, authId: "auth-1", displayName: "Ada", primarySource: null });
  });

  it("finds the same member on every later sign-in", async () => {
    const first = await resolveUniversityAccount({ authId: "auth-1", givenName: "Ada", sessionUserId: null });
    const again = await resolveUniversityAccount({ authId: "auth-1", givenName: "Someone Else", sessionUserId: null });
    expect(again.user.id).toBe(first.user.id);
    expect(again.isNew).toBe(false);
    expect(await tdb().select().from(schema.users)).toHaveLength(1);
  });

  it("attaches the auth id to a signed-in member who joined before university mode", async () => {
    await googleMember();
    const r = await resolveUniversityAccount({ authId: "auth-1", givenName: "Ada", sessionUserId: "u1" });
    expect(r.user).toMatchObject({ id: "u1", authId: "auth-1" });
    expect(r.isNew).toBe(false);
  });

  it("admits a new account even where an invite code is configured — it is not a gate here", async () => {
    vi.stubEnv("INVITE_CODE", "SECRET");
    const r = await resolveUniversityAccount({ authId: "auth-9", givenName: "Ada", sessionUserId: null });
    expect(r.isNew).toBe(true);
    expect(await tdb().select().from(schema.users)).toHaveLength(1);
  });

  // The first name others see comes from Google's given name.
  it("stores the given name as the first name, and flags a member without one", async () => {
    const named = await resolveUniversityAccount({ authId: "auth-1", givenName: "Min-jun", familyName: "Kim", firstName: "Min-jun", sessionUserId: null });
    expect(named.user).toMatchObject({ firstName: "Min-jun", firstNameCheck: false });
    const unnamed = await resolveUniversityAccount({ authId: "auth-2", givenName: "Kim Min-jun", firstName: null, sessionUserId: null });
    expect(unnamed.user).toMatchObject({ displayName: "Kim Min-jun", firstName: null, firstNameCheck: true });
  });

  it("fills a missing first name at a later sign-in, and never overwrites one", async () => {
    await tdb().insert(schema.users).values([
      { id: "u1", displayName: "Kim Min-jun", authId: "auth-1", firstNameCheck: true },
      { id: "u2", displayName: "Maxi S.", authId: "auth-2", firstName: "Maxi" },
    ]);
    const filled = await resolveUniversityAccount({ authId: "auth-1", givenName: "Min-jun", firstName: "Min-jun", sessionUserId: null });
    expect(filled.user).toMatchObject({ id: "u1", firstName: "Min-jun", firstNameCheck: false });
    const kept = await resolveUniversityAccount({ authId: "auth-2", givenName: "Maximilian", firstName: "Maximilian", sessionUserId: null });
    expect(kept.user).toMatchObject({ id: "u2", firstName: "Maxi" });
  });

  it("replaces a first name flagged as a guess, and stores a two-word given name only beside its family name", async () => {
    await tdb().insert(schema.users).values([
      { id: "u1", displayName: "Nguyen Van An", authId: "auth-1", firstName: "Nguyen", firstNameCheck: true },
      { id: "u2", displayName: "Anna Lena Schulz", authId: "auth-2", firstNameCheck: true },
    ]);
    const replaced = await resolveUniversityAccount({ authId: "auth-1", givenName: "An", familyName: "Nguyen", firstName: "An", sessionUserId: null });
    expect(replaced.user).toMatchObject({ id: "u1", firstName: "An", firstNameCheck: false });
    const whole = await resolveUniversityAccount({ authId: "auth-2", givenName: "Anna Lena Schulz", firstName: "Anna Lena Schulz", sessionUserId: null });
    expect(whole.user).toMatchObject({ id: "u2", firstName: null, firstNameCheck: true });
    const twoWord = await resolveUniversityAccount({ authId: "auth-2", givenName: "Anna Lena", familyName: "Schulz", firstName: "Anna Lena", sessionUserId: null });
    expect(twoWord.user).toMatchObject({ id: "u2", firstName: "Anna Lena", firstNameCheck: false });
  });

  it("never re-anchors a member who already has a different auth id", async () => {
    await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada", authId: "auth-1" });
    const r = await resolveUniversityAccount({ authId: "auth-2", givenName: "Bob", sessionUserId: "u1" });
    expect(r.isNew).toBe(true);
    expect(r.user.id).not.toBe("u1");
    const [u1] = await tdb().select().from(schema.users).where(eq(schema.users.id, "u1"));
    expect(u1.authId).toBe("auth-1");
  });
});

describe("hasConnection", () => {
  it("is true once any token exists", async () => {
    const id = "u1";
    await tdb().insert(schema.users).values({ id, displayName: "Ada" });
    expect(await hasConnection(id)).toBe(false);
    await tdb().insert(schema.oauthTokens).values({ userId: id, provider: "whoop", refreshToken: encrypt("r") });
    expect(await hasConnection(id)).toBe(true);
  });
});

describe("deleteMember", () => {
  it("revokes WHOOP with a live token when the stored one has lapsed", async () => {
    await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada" });
    await tdb().insert(schema.oauthTokens).values({
      userId: "u1",
      provider: "whoop",
      refreshToken: encrypt("w-refresh"),
      accessToken: encrypt("w-stale"),
      tokenExpiresAt: new Date(Date.now() - 60_000),
    });
    revoked.freshWhoop = "w-fresh";
    await deleteMember("u1");
    expect(revoked.whoop).toEqual(["w-fresh"]);
  });

  it("revokes every provider and removes the member with everything attached", async () => {
    await googleMember();
    await tdb()
      .insert(schema.oauthTokens)
      .values({ userId: "u1", provider: "whoop", refreshToken: encrypt("w-refresh"), accessToken: encrypt("w-access") });
    await deleteMember("u1");
    expect(revoked.google).toEqual(["g-refresh"]);
    expect(revoked.whoop).toEqual(["w-access"]);
    expect(await tdb().select().from(schema.users)).toHaveLength(0);
    expect(await tdb().select().from(schema.identities)).toHaveLength(0);
    expect(await tdb().select().from(schema.oauthTokens)).toHaveLength(0);
    expect(await tdb().select().from(schema.dailyMetrics)).toHaveLength(0);
    expect(supabase.deleted).toEqual([]);
  });

  it("removes the Supabase Auth user too in university mode", async () => {
    university();
    await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada", authId: "auth-1" });
    await deleteMember("u1");
    expect(supabase.deleted).toEqual(["auth-1"]);
    expect(await tdb().select().from(schema.users)).toHaveLength(0);
  });

  it("keeps local deletion committed when provider and Supabase cleanup fail", async () => {
    university();
    await tdb().insert(schema.users).values({ id: "u1", displayName: "Ada", authId: "auth-1" });
    await tdb().insert(schema.oauthTokens).values({ userId: "u1", provider: "google", refreshToken: "cannot-decrypt" });
    await tdb().insert(schema.sessions).values({ id: "session", userId: "u1", expiresAt: new Date(Date.now() + 60_000) });
    supabase.fail = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await deleteMember("u1");
      expect(await tdb().select().from(schema.users)).toHaveLength(0);
      expect(await tdb().select().from(schema.oauthTokens)).toHaveLength(0);
      expect(await tdb().select().from(schema.sessions)).toHaveLength(0);
      expect(supabase.deleted).toEqual(["auth-1"]);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("still exists after member u1 was deleted"));
    } finally { log.mockRestore(); }
  });

  it("does not call Supabase for a member who never signed in through it", async () => {
    university();
    await googleMember();
    await deleteMember("u1");
    expect(supabase.deleted).toEqual([]);
  });
});
