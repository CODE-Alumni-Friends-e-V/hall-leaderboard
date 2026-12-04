import { sign, verifySignature } from "./crypto";

/**
 * The session cookie's format and its signature check, with nothing from Next
 * or the database: worker.ts imports this to key the page limiter by session
 * without a lookup (lib/worker-rate-limit.ts). lib/session.ts re-exports it
 * and owns the database side.
 */

export const SESSION_COOKIE = "fl_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 90;
const VERSION = "3";
const CLOCK_SKEW_MS = 60_000;

/** The signed opaque ID is useful only while its database session exists. */
export function sessionCookieValue(sessionId: string, issuedAt = Date.now()): string {
  const body = `${VERSION}.${sessionId}.${issuedAt}`;
  return `${body}.${sign(body)}`;
}

/**
 * The session ID when the cookie is well formed, correctly signed and not
 * expired; null otherwise. It does not prove the session still exists.
 * Old member-ID cookies deliberately require one fresh sign-in on upgrade.
 */
export function sessionIdFromCookie(raw: string | undefined, now = Date.now()): string | null {
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 4) return null;
  const [version, sessionId, issuedRaw, signature] = parts;
  if (version !== VERSION || !/^[a-f0-9]{64}$/.test(sessionId) || !/^\d{1,16}$/.test(issuedRaw)) return null;
  try {
    if (!verifySignature(`${version}.${sessionId}.${issuedRaw}`, signature)) return null;
  } catch {
    return null;
  }
  const issuedAt = Number(issuedRaw);
  if (issuedAt > now + CLOCK_SKEW_MS || now - issuedAt >= SESSION_MAX_AGE_SECONDS * 1000) return null;
  return sessionId;
}

/**
 * The first `fl_session` value in a raw Cookie header, split the way Next
 * splits it (`; *`). With duplicates Next keeps the last value (and
 * URI-decodes it), so the two can differ. That is harmless: this value only
 * picks the rate limiter's bucket, and a session bucket still needs a valid
 * signature; the page cache's bypass is a substring check on the raw header.
 */
export function sessionCookieFromHeader(header: string | null): string | undefined {
  if (!header) return undefined;
  for (const pair of header.split(/; */)) {
    const eq = pair.indexOf("=");
    if (eq > 0 && pair.slice(0, eq) === SESSION_COOKIE) return pair.slice(eq + 1);
  }
  return undefined;
}
