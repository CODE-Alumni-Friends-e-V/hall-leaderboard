import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import type { OauthTokenRow, Source, User } from "@/db/schema";
import { decrypt } from "./crypto";
import { revokeToken as revokeGoogle } from "./google";
import { clearMemo } from "./memo";
import { defaultDisplayName, firstNameFrom } from "./names";
import { currentUserId } from "./session";
import { deleteAuthUser } from "./supabase";
import { refreshAccessToken as refreshWhoop, revokeToken as revokeWhoop } from "./whoop";

/**
 * Membership policy, in one place.
 *
 * Two modes. Legacy: any provider sign-in is the login, a signed-in member
 * can add devices, anyone with the invite code can join. University (the hall
 * deployment): the CODE Google account, brokered by Supabase
 * Auth, is the membership and the only gate — there is no invite code in this
 * mode; a device can only ever attach to a signed-in member; and one member
 * has one source — connecting a new device replaces the previous one's tokens
 * and identity but keeps its history.
 *
 * Every route asks these functions; none re-derives the policy.
 */

const UNIVERSITY_VARS = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "ELIGIBLE_DOMAIN"] as const;

export type UniversityStatus = "on" | "off" | "misconfigured";

/**
 * All three variables set → on. None → off. Some → misconfigured, not a mode:
 * a partial configuration used to fall back silently to the legacy flow, with
 * no domain check and anonymous account creation. Pages
 * and routes that must not crash read this and fail closed.
 */
export function universityStatus(): UniversityStatus {
  const set = UNIVERSITY_VARS.filter((name) => process.env[name]?.trim());
  if (set.length === UNIVERSITY_VARS.length) return "on";
  if (set.length === 0) return "off";
  const missing = UNIVERSITY_VARS.filter((name) => !process.env[name]?.trim());
  console.error(`University mode is partially configured; missing ${missing.join(", ")}`);
  return "misconfigured";
}

/**
 * Apple Watch is off; the flag keeps the code without exposing
 * it. Not ready for a public deployment: pairing tokens never expire, and the
 * only way to revoke one is to remove the member or, in university mode,
 * connect a non-Apple device.
 */
export function appleEnabled(): boolean {
  return process.env.APPLE_ENABLED?.trim() === "1";
}

/**
 * The gate every device connection starts with. In university mode a device
 * attaches only to a signed-in member; a misconfigured deployment refuses
 * every device flow, signed in or not, and the join page says why.
 */
export async function needsCodeSignIn(): Promise<boolean> {
  const status = universityStatus();
  if (status === "misconfigured") return true;
  if (status === "off") return false;
  const userId = await currentUserId();
  return !userId || !isUniversityMember(await memberById(userId));
}

function isUniversityMember(member: User | null | undefined): member is User {
  return Boolean(member?.authId);
}

/** Thrown when a device tries to create a member without a university account. */
export class MembershipRequiredError extends Error {
  constructor() {
    super("Sign in with the university account before connecting a device");
    this.name = "MembershipRequiredError";
  }
}

/**
 * Thrown in university mode when a signed-in member completes a device flow
 * for a device that belongs to a different member. Legacy mode treats the
 * device as the login and switches; the university account never does.
 */
export class DeviceOwnedError extends Error {
  constructor() {
    super("That device is connected to another member");
    this.name = "DeviceOwnedError";
  }
}

export interface ResolvedAccount {
  user: User;
  isNew: boolean;
}

/** The one place a member row is created. The name follows lib/names.ts. */
type MemberInput = {
  givenName?: string | null;
  familyName?: string | null;
  /** The provider's given name only; without one the first name is a guess to confirm on /me. */
  firstName?: string | null;
  primarySource?: Source | null;
  googleUserId?: string | null;
  authId?: string | null;
};

async function createMember(tx: Queryable, input: MemberInput): Promise<User> {
  const firstName = firstNameFrom(input.firstName, input.familyName);
  const [user] = await tx
    .insert(schema.users)
    .values({
      id: crypto.randomUUID(),
      displayName: defaultDisplayName(input.givenName, input.familyName),
      firstName,
      firstNameCheck: firstName === null,
      avatarEmoji: "🐣",
      primarySource: input.primarySource ?? null,
      googleUserId: input.googleUserId ?? null,
      authId: input.authId ?? null,
    })
    .returning();
  return user;
}

/** A first name not yet confirmed: none stored, or one flagged for the member to check. */
const unconfirmed = (user: User): boolean => user.firstName === null || user.firstNameCheck;

/**
 * Stores the first name from a sign-in when the member's is not confirmed
 * yet. One the member saved on /me, or an earlier sign-in
 * stored, stays.
 */
async function fillFirstName(tx: Queryable, user: User, given: string | null | undefined, family?: string | null): Promise<User> {
  const firstName = firstNameFrom(given, family);
  if (!firstName || !unconfirmed(user)) return user;
  const [filled] = await tx.update(schema.users).set({ firstName, firstNameCheck: false })
    .where(and(eq(schema.users.id, user.id), or(isNull(schema.users.firstName), eq(schema.users.firstNameCheck, true)))).returning();
  return filled ?? user;
}

async function memberById(id: string): Promise<User | null> {
  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, id));
  return user ?? null;
}

/** Best-effort upstream revocation; local removal must never depend on it. */
export async function revokeUpstream(token: OauthTokenRow): Promise<void> {
  try {
    if (token.provider === "whoop") {
      // WHOOP revokes by access token, not refresh token, and answers 401 to
      // an expired one as if the grant were gone. Fetch a live token first
      // when the stored one has lapsed; fall back to it if that fails.
      let access = token.accessToken ? decrypt(token.accessToken) : null;
      const lapsed = (token.tokenExpiresAt?.getTime() ?? 0) <= Date.now();
      if (!access || lapsed) {
        try {
          access = (await refreshWhoop(decrypt(token.refreshToken))).access_token;
        } catch (e) {
          console.error(`whoop token refresh before revocation failed for ${token.userId} (using the stored token):`, e);
        }
      }
      if (access) await revokeWhoop(access);
    } else if (token.provider === "google") {
      await revokeGoogle(decrypt(token.refreshToken));
    }
  } catch (e) {
    console.error(`${token.provider} revocation failed for ${token.userId} (continuing):`, e);
  }
}

/** Any Postgres-flavoured drizzle handle: the pool, a transaction, or the test database. */
type Queryable = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * One member, one source: removes every source except `keep` — tokens,
 * identities and Apple pairings — inside the caller's transaction, and
 * promotes `keep` to primary. Metric rows stay: history is the member's,
 * not the device's. Upstream revocation is the caller's job after the
 * transaction, via revokeUpstream.
 */
export async function replaceOtherSources(tx: Queryable, userId: string, keep: Source): Promise<void> {
  await tx
    .delete(schema.oauthTokens)
    .where(and(eq(schema.oauthTokens.userId, userId), ne(schema.oauthTokens.provider, keep)));
  await tx
    .delete(schema.identities)
    .where(and(eq(schema.identities.userId, userId), ne(schema.identities.provider, keep)));
  if (keep !== "apple") {
    await tx.delete(schema.applePairings).where(eq(schema.applePairings.userId, userId));
  }
  await tx.update(schema.users).set({ primarySource: keep }).where(eq(schema.users.id, userId));
}

/**
 * Turns "someone just authorized provider X" into a user id.
 *
 * Three cases, in priority order:
 *
 *  1. The identity is already known → that member is signing in again.
 *  2. Nobody owns the identity but the request carries a valid session → the
 *     signed-in member is ADDING a device. In university mode the new device
 *     REPLACES the previous one (tokens and identity, not history).
 *  3. Otherwise → legacy mode creates a member; university mode refuses,
 *     because the membership is the university account, never a watch.
 *
 * Identities are never matched on email: it is unreliable across providers and
 * a poor thing to key accounts on. Being signed in is the only link signal.
 */
type AccountInput = {
  provider: Source;
  providerUserId: string;
  givenName?: string | null;
  familyName?: string | null;
  firstName?: string | null;
  sessionUserId?: string | null;
};

/** Already-encrypted provider credentials, persisted with their identity claim. */
export type ConnectionTokens = Pick<OauthTokenRow,
  "refreshToken" | "accessToken" | "tokenExpiresAt" | "grantedScopes">;

/**
 * Serialize rare account-ownership changes across Workers/processes. Keeping the
 * entire claim in one short transaction avoids conflicting lock orders between
 * auth IDs, device IDs and adoption. No provider requests run under this lock.
 */
async function lockAccountClaims(tx: Queryable): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('friends-leaderboard/account-claims'))`);
}

export function resolveAccount(opts: AccountInput): Promise<ResolvedAccount>;
export function resolveAccount(opts: AccountInput & { tokens: ConnectionTokens }): Promise<ResolvedAccount & { token: OauthTokenRow }>;
export async function resolveAccount(opts: AccountInput & { tokens?: ConnectionTokens }): Promise<ResolvedAccount & { token: OauthTokenRow | null }> {
  const status = universityStatus();
  if (status === "misconfigured") throw new MembershipRequiredError();
  const university = status === "on";
  const { provider, providerUserId } = opts;
  const result = await db().transaction(async (tx) => {
    await lockAccountClaims(tx);
    const account = await claimDevice(tx, opts, university);
    const removed = university
      ? await tx.select().from(schema.oauthTokens).where(and(eq(schema.oauthTokens.userId, account.user.id), ne(schema.oauthTokens.provider, provider)))
      : [];
    if (university) await replaceOtherSources(tx, account.user.id, provider);
    // Never update identity ownership on conflict: all claims are serialized,
    // and the unique key is the final guard against an unexpected writer.
    await tx.insert(schema.identities).values({ provider, providerUserId, userId: account.user.id }).onConflictDoNothing();
    const [identity] = await tx.select().from(schema.identities)
      .where(and(eq(schema.identities.provider, provider), eq(schema.identities.providerUserId, providerUserId)));
    if (identity.userId !== account.user.id) throw new DeviceOwnedError();

    let token: OauthTokenRow | null = null;
    if (opts.tokens) {
      const values = { ...opts.tokens, userId: account.user.id, provider, connectedAt: new Date(), syncRequestedAt: null };
      [token] = await tx.insert(schema.oauthTokens).values(values)
        .onConflictDoUpdate({ target: [schema.oauthTokens.userId, schema.oauthTokens.provider], set: values }).returning();
    }
    const user = university ? { ...account.user, primarySource: provider } : account.user;
    return { ...account, user, token, removed };
  });
  clearMemo();
  await Promise.all(result.removed.map(revokeUpstream));
  return { user: result.user, isNew: result.isNew, token: result.token };
}

async function claimDevice(tx: Queryable, opts: AccountInput, university: boolean): Promise<ResolvedAccount> {
  const [identity] = await tx.select().from(schema.identities)
    .where(and(eq(schema.identities.provider, opts.provider), eq(schema.identities.providerUserId, opts.providerUserId)));
  // FOR UPDATE also excludes foreign-key inserts into a fresh member while
  // adoption checks eligibility and deletes it. Ordered locks avoid deadlocks.
  const ids = [identity?.userId, opts.sessionUserId].filter((id): id is string => Boolean(id));
  const members = ids.length
    ? await tx.select().from(schema.users).where(inArray(schema.users.id, ids)).orderBy(asc(schema.users.id)).for("update")
    : [];
  const owner = members.find((member) => member.id === identity?.userId);
  const signedIn = members.find((member) => member.id === opts.sessionUserId);
  // Re-check current membership here, even for a known watch: signed OAuth
  // state can predate a deployment switching from legacy to university mode.
  if (university && !isUniversityMember(signedIn)) throw new MembershipRequiredError();
  if (owner) {
    if (university && opts.sessionUserId && opts.sessionUserId !== owner.id) {
      return { user: await adoptLegacyMember(tx, owner, signedIn), isNew: false };
    }
    // Only outside university mode is a device the sign-in, and its name the member's.
    return { user: university ? owner : await fillFirstName(tx, owner, opts.firstName, opts.familyName), isNew: false };
  }
  if (signedIn) return { user: signedIn, isNew: false };
  if (university) throw new MembershipRequiredError();
  return {
    user: await createMember(tx, {
      givenName: opts.givenName,
      familyName: opts.familyName,
      firstName: opts.firstName,
      primarySource: opts.provider,
      googleUserId: opts.provider === "google" ? opts.providerUserId : null,
    }),
    isNew: true,
  };
}

/** Move a fresh CODE anchor onto its legacy history, or roll back everything. */
async function adoptLegacyMember(tx: Queryable, owner: User, fresh: User | undefined): Promise<User> {
  if (owner.authId || !fresh?.authId || fresh.isAdmin) throw new DeviceOwnedError();
  const [state] = await tx.select({
    occupied: sql<boolean>`exists (select 1 from oauth_tokens where user_id = ${fresh.id})
      or exists (select 1 from identities where user_id = ${fresh.id})
      or exists (select 1 from apple_pairings where user_id = ${fresh.id})
      or exists (select 1 from daily_metrics where user_id = ${fresh.id})`,
  }).from(schema.users).where(eq(schema.users.id, fresh.id));
  if (state.occupied) throw new DeviceOwnedError();
  await tx.delete(schema.users).where(eq(schema.users.id, fresh.id));
  // The fresh account carries Google's given name; the legacy row keeps a
  // first name only once the member has confirmed it.
  const firstName = unconfirmed(owner) && fresh.firstName ? { firstName: fresh.firstName, firstNameCheck: fresh.firstNameCheck } : {};
  const [adopted] = await tx.update(schema.users).set({ authId: fresh.authId, ...firstName })
    .where(and(eq(schema.users.id, owner.id), isNull(schema.users.authId))).returning();
  if (!adopted) throw new DeviceOwnedError();
  return adopted;
}

/** The verified CODE auth ID is the membership anchor, never an email match. */
export async function resolveUniversityAccount(opts: {
  authId: string;
  givenName: string | null;
  familyName?: string | null;
  firstName?: string | null;
  sessionUserId: string | null;
}): Promise<ResolvedAccount> {
  const result = await db().transaction(async (tx) => {
    await lockAccountClaims(tx);
    const [byAuth] = await tx.select().from(schema.users).where(eq(schema.users.authId, opts.authId)).for("update");
    if (byAuth) return { user: await fillFirstName(tx, byAuth, opts.firstName, opts.familyName), isNew: false };
    if (opts.sessionUserId) {
      const [member] = await tx.select().from(schema.users).where(eq(schema.users.id, opts.sessionUserId)).for("update");
      if (member && member.authId === null) {
        const [user] = await tx.update(schema.users).set({ authId: opts.authId })
          .where(and(eq(schema.users.id, member.id), isNull(schema.users.authId))).returning();
        if (!user) throw new DeviceOwnedError();
        return { user: await fillFirstName(tx, user, opts.firstName, opts.familyName), isNew: false };
      }
    }
    return { user: await createMember(tx, opts), isNew: true };
  });
  clearMemo();
  return result;
}

/**
 * Whether a Supabase Auth user is a member's sign-in. The callback asks
 * before it deletes a refused account: a member's Auth user is the only way
 * back to their row, so a refusal that comes from a wrong ELIGIBLE_DOMAIN or
 * a claim Google left out must not remove it.
 */
export async function anchorsMember(authId: string): Promise<boolean> {
  const [member] = await db().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.authId, authId)).limit(1);
  return Boolean(member);
}

/** Whether a member has any device connected — decides where a sign-in lands. */
export async function hasConnection(userId: string): Promise<boolean> {
  const [row] = await db()
    .select({ userId: schema.oauthTokens.userId })
    .from(schema.oauthTokens)
    .where(eq(schema.oauthTokens.userId, userId))
    .limit(1);
  return Boolean(row);
}

/**
 * Remove the current member and all private data atomically, then perform
 * best-effort provider/Auth cleanup. The same ownership lock as sign-in keeps
 * the cleanup snapshot consistent with a concurrent CODE anchor or device claim.
 */
export async function deleteMember(userId: string): Promise<void> {
  const { user, tokens } = await db().transaction(async (tx) => {
    await lockAccountClaims(tx);
    const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, userId)).for("update");
    const tokens = await tx.select().from(schema.oauthTokens).where(eq(schema.oauthTokens.userId, userId));
    await tx.delete(schema.users).where(eq(schema.users.id, userId));
    return { user, tokens };
  });
  clearMemo();
  await Promise.all(tokens.map(revokeUpstream));

  // If upstream cleanup fails, local deletion still stands. The Auth user is
  // then an operator task, identified in the server log without email/tokens.
  if (user?.authId) {
    if (universityStatus() !== "on") console.warn(`Supabase not configured; auth user ${user.authId} kept`);
    else if (!(await deleteAuthUser(user.authId))) {
      console.error(`Supabase Auth user ${user.authId} still exists after member ${userId} was deleted; remove it by hand`);
    }
  }
}
