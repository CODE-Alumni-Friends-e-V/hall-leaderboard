import { desc, eq, max } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Source, User } from "@/db/schema";
import { deleteMember } from "./accounts";
import { HttpError } from "./http";
import { requireDisplayName } from "./members";
import { clearMemo } from "./memo";
import { containsName } from "./names";
import { currentUserId } from "./session";

/**
 * What an admin can do: rename, hide or show, remove. Each action is one
 * function used by exactly one route, logs who did what to whom, and clears
 * the board memo so the wall reflects it on its next refresh. The first
 * admin is set by hand (README, "First admin"); there is no self-service.
 */

export async function requireAdmin(): Promise<User> {
  const userId = await currentUserId();
  if (!userId) throw new HttpError(401, "unauthorized");
  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, userId));
  if (!user?.isAdmin) throw new HttpError(403, "admin only");
  return user;
}

async function target(userId: string): Promise<User> {
  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, userId));
  if (!user) throw new HttpError(404, "no such member");
  return user;
}

/** The audit trail is the server log; there is no audit table. */
function log(admin: User, action: string, member: User, detail = ""): void {
  // eslint-disable-next-line no-console -- deliberate audit line, not debugging output
  console.info(`admin ${admin.id} ${action} ${member.id}${detail ? ` ${detail}` : ""}`);
}

export async function renameMember(admin: User, userId: string, raw: string): Promise<string> {
  const member = await target(userId);
  const displayName = requireDisplayName(raw);
  // The first name others see stays when it is still part of
  // the new name ("Kim Minjun" → "Kim Min-jun" keeps "Min-jun"). Otherwise it
  // is cleared, so the boards fall back to the new name's first word, and
  // the member is asked to confirm on /me: a rename also moderates it.
  const keep = member.firstName !== null && containsName(displayName, member.firstName);
  await db().update(schema.users)
    .set({ displayName, ...(keep ? {} : { firstName: null, firstNameCheck: true }) })
    .where(eq(schema.users.id, userId));
  clearMemo();
  log(admin, "renamed", member, `"${member.displayName}" → "${displayName}"`);
  return displayName;
}

export async function setPublicDisplay(admin: User, userId: string, publicDisplay: boolean): Promise<void> {
  const member = await target(userId);
  await db()
    .update(schema.users)
    .set({ publicDisplay, publicDisplayAt: new Date() })
    .where(eq(schema.users.id, userId));
  clearMemo();
  log(admin, publicDisplay ? "showed" : "hid", member);
}

/** The same deletion a member performs on themself. */
export async function removeMember(admin: User, userId: string): Promise<void> {
  const member = await target(userId);
  if (member.id === admin.id) throw new HttpError(400, "remove yourself from your own page");
  await deleteMember(userId);
  log(admin, "removed", member);
}

export interface MemberRow {
  user: User;
  sources: Source[];
  newestDay: string | null;
}

/** Everything the admin page lists, in three queries. */
export async function listMembers(): Promise<MemberRow[]> {
  const [users, tokens, newest] = await Promise.all([
    db().select().from(schema.users).orderBy(desc(schema.users.createdAt)),
    db().select({ userId: schema.oauthTokens.userId, provider: schema.oauthTokens.provider }).from(schema.oauthTokens),
    db()
      .select({ userId: schema.dailyMetrics.userId, newest: max(schema.dailyMetrics.date) })
      .from(schema.dailyMetrics)
      .groupBy(schema.dailyMetrics.userId),
  ]);
  const newestBy = new Map(newest.map((r) => [r.userId, r.newest]));
  return users.map((user) => ({
    user,
    sources: tokens.filter((t) => t.userId === user.id).map((t) => t.provider),
    newestDay: newestBy.get(user.id) ?? null,
  }));
}
