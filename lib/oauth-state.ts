import type { NextResponse } from "next/server";
import { randomToken, sign, verifySignature } from "./crypto";

/**
 * OAuth `state` for the device connections, one cookie per flow, bound to the
 * browser session that started it.
 *
 * The signed body carries a version, nonce and issue time. The signature also
 * binds the flow and member (or "anon"). Callbacks require an exact cookie
 * match, a valid signature and a fresh issue time: restoring an old cookie
 * cannot extend the flow past its ten-minute lifetime. The invite rides in
 * its own cookie so an error can send the member back to where they started.
 */
export type Flow = "google" | "whoop";

const VERSION = "1";
const TTL_SECONDS = 600;
const CLOCK_SKEW_MS = 60_000;

export const stateCookie = (flow: Flow) => `fl_oauth_state_${flow}`;
export const PKCE_COOKIE = "fl_pkce_verifier";
export const INVITE_COOKIE = "fl_invite";

function payload(flow: Flow, body: string, sessionUserId: string | null): string {
  return `${flow}|${body}|${sessionUserId ?? "anon"}`;
}

export function newState(flow: Flow, sessionUserId: string | null): string {
  const body = `${VERSION}.${randomToken(24)}.${Date.now()}`;
  return `${body}.${sign(payload(flow, body, sessionUserId))}`;
}

export function stateIsValid(
  flow: Flow,
  state: string | null,
  stored: string | undefined,
  sessionUserId: string | null,
): boolean {
  if (!state || !stored || state !== stored) return false;
  const parts = state.split(".");
  if (parts.length !== 4) return false;
  const [version, nonce, issuedRaw, signature] = parts;
  if (version !== VERSION || !/^[A-Za-z0-9_-]{32}$/.test(nonce) || !/^\d{1,16}$/.test(issuedRaw)) return false;
  const issuedAt = Number(issuedRaw);
  const now = Date.now();
  if (!Number.isSafeInteger(issuedAt) || issuedAt > now + CLOCK_SKEW_MS || now - issuedAt >= TTL_SECONDS * 1000) return false;
  try {
    return verifySignature(payload(flow, `${version}.${nonce}.${issuedRaw}`, sessionUserId), signature);
  } catch {
    return false;
  }
}

export const flowCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: TTL_SECONDS,
});

export function setFlowCookies(
  res: NextResponse,
  flow: Flow,
  state: string,
  extras: { invite?: string; pkceVerifier?: string } = {},
): void {
  res.cookies.set(stateCookie(flow), state, flowCookieOptions());
  if (extras.invite) res.cookies.set(INVITE_COOKIE, extras.invite, flowCookieOptions());
  if (extras.pkceVerifier) res.cookies.set(PKCE_COOKIE, extras.pkceVerifier, flowCookieOptions());
}

/** Every exit from a callback, success or failure, drops the flow's cookies. */
export function clearFlowCookies(res: NextResponse, flow: Flow): void {
  res.cookies.delete(stateCookie(flow));
  res.cookies.delete(INVITE_COOKIE);
  if (flow === "google") res.cookies.delete(PKCE_COOKIE);
}
