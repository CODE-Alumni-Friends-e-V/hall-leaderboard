import { randomBytes } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import { cookies } from "next/headers";
import { db, schema } from "@/db";
import { SESSION_COOKIE as COOKIE, SESSION_MAX_AGE_SECONDS as MAX_AGE_SECONDS, sessionCookieValue, sessionIdFromCookie } from "./session-cookie";

// The cookie format and signature check live in lib/session-cookie.ts, which
// worker.ts can import without Next or the database.
export { sessionCookieValue, sessionIdFromCookie };

/** Rotates this browser's session, preserving sessions on other devices. */
export async function setSession(userId: string): Promise<void> {
  const jar = await cookies();
  const now = new Date();
  const sessionId = randomBytes(32).toString("hex");
  const value = sessionCookieValue(sessionId, now.getTime());
  const previous = sessionIdFromCookie(jar.get(COOKIE)?.value);
  await db().transaction(async (tx) => {
    // Indexed cleanup on login bounds expired session retention without a job.
    await tx.delete(schema.sessions).where(lte(schema.sessions.expiresAt, now));
    if (previous) await tx.delete(schema.sessions).where(eq(schema.sessions.id, previous));
    await tx.insert(schema.sessions).values({
      id: sessionId,
      userId,
      expiresAt: new Date(now.getTime() + MAX_AGE_SECONDS * 1000),
    });
  });
  jar.set(COOKIE, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}

/** Revoke first: a failed database write must not report a successful logout. */
export async function clearSession(): Promise<void> {
  const jar = await cookies();
  const sessionId = sessionIdFromCookie(jar.get(COOKIE)?.value);
  if (sessionId) await db().delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
  jar.delete(COOKIE);
}

/** Live session lookup is also the authorization boundary for admin routes. */
export async function currentUserId(): Promise<string | null> {
  const sessionId = sessionIdFromCookie((await cookies()).get(COOKIE)?.value);
  if (!sessionId) return null;
  const [session] = await db().select({ userId: schema.sessions.userId }).from(schema.sessions)
    .where(and(eq(schema.sessions.id, sessionId), gt(schema.sessions.expiresAt, new Date())));
  return session?.userId ?? null;
}
