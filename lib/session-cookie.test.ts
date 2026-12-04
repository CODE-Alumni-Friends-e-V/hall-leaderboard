import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionCookieFromHeader, sessionCookieValue, sessionIdFromCookie } from "./session-cookie";

const ID = "c".repeat(64);
const DAY = 86_400_000;

beforeEach(() => { vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789"); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("session cookie without Next or the database", () => {
  it("round-trips a signed value", () => {
    expect(sessionIdFromCookie(sessionCookieValue(ID))).toBe(ID);
  });

  it("rejects a tampered, malformed, expired or future value", () => {
    const value = sessionCookieValue(ID);
    expect(sessionIdFromCookie(value.replace(ID, "d".repeat(64)))).toBeNull();
    expect(sessionIdFromCookie(`${value}x`)).toBeNull();
    expect(sessionIdFromCookie("3.x.1.y")).toBeNull();
    expect(sessionIdFromCookie(undefined)).toBeNull();
    expect(sessionIdFromCookie(sessionCookieValue(ID, Date.now() - 90 * DAY))).toBeNull();
    expect(sessionIdFromCookie(sessionCookieValue(ID, Date.now() + 2 * 60_000))).toBeNull();
  });

  it("answers null rather than throwing when no secret is set", () => {
    const value = sessionCookieValue(ID);
    vi.stubEnv("AUTH_SECRET", "");
    expect(sessionIdFromCookie(value)).toBeNull();
  });

  it("reads the first fl_session from a Cookie header split the way Next splits it (Next keeps the last)", () => {
    expect(sessionCookieFromHeader("a=b;fl_session=v1")).toBe("v1");
    expect(sessionCookieFromHeader("a=b; fl_session=v1; fl_session=v2")).toBe("v1");
    expect(sessionCookieFromHeader("fl_session")).toBeUndefined();
    expect(sessionCookieFromHeader("FL_SESSION=v1")).toBeUndefined();
    expect(sessionCookieFromHeader("x_fl_session=v1")).toBeUndefined();
    expect(sessionCookieFromHeader(null)).toBeUndefined();
  });
});
