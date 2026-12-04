import { NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sign } from "./crypto";
import { clearFlowCookies, INVITE_COOKIE, newState, PKCE_COOKIE, setFlowCookies, stateCookie, stateIsValid } from "./oauth-state";

const START = new Date("2026-09-21T12:00:00Z");
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789");
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("state", () => {
  it("round-trips for the flow and session that minted it", () => {
    const s = newState("google", "u1");
    expect(stateIsValid("google", s, s, "u1")).toBe(true);
  });

  it("works for anonymous starts", () => {
    const s = newState("whoop", null);
    expect(stateIsValid("whoop", s, s, null)).toBe(true);
    expect(stateIsValid("whoop", s, s, "u1")).toBe(false);
  });

  it("is bound to the browser session", () => {
    const s = newState("google", "u1");
    expect(stateIsValid("google", s, s, "u2")).toBe(false);
    expect(stateIsValid("google", s, s, null)).toBe(false);
  });

  it("cannot cross flows", () => {
    const s = newState("google", "u1");
    expect(stateIsValid("whoop", s, s, "u1")).toBe(false);
  });

  it("must match the cookie exactly and carry a valid signature", () => {
    const s = newState("google", "u1");
    const other = newState("google", "u1");
    expect(stateIsValid("google", s, other, "u1")).toBe(false);
    expect(stateIsValid("google", s, undefined, "u1")).toBe(false);
    expect(stateIsValid("google", null, s, "u1")).toBe(false);
    const tampered = `${s.slice(0, -1)}${s.endsWith("a") ? "b" : "a"}`;
    expect(stateIsValid("google", tampered, tampered, "u1")).toBe(false);
    expect(stateIsValid("google", "nodot", "nodot", "u1")).toBe(false);
  });

  it.each(["google", "whoop"] as const)("rejects restored %s state cookies once ten minutes old", (flow) => {
    const state = newState(flow, null);
    vi.setSystemTime(START.getTime() + 599_999);
    expect(stateIsValid(flow, state, state, null)).toBe(true);
    vi.setSystemTime(START.getTime() + 600_000);
    expect(stateIsValid(flow, state, state, null)).toBe(false);
    vi.setSystemTime(START.getTime() + 86_400_000);
    expect(stateIsValid(flow, state, state, null)).toBe(false);
  });

  it("allows a small clock skew but refuses a state minted farther in the future", () => {
    vi.setSystemTime(START.getTime() + 60_000);
    const withinSkew = newState("google", "u1");
    vi.setSystemTime(START.getTime() + 60_001);
    const future = newState("google", "u1");
    vi.setSystemTime(START);
    expect(stateIsValid("google", withinSkew, withinSkew, "u1")).toBe(true);
    expect(stateIsValid("google", future, future, "u1")).toBe(false);
  });

  it("authenticates the version and timestamp, and refuses old unversioned states", () => {
    const state = newState("google", "u1");
    const [version, nonce, issuedRaw, signature] = state.split(".");
    const tamperedTime = `${version}.${nonce}.${Number(issuedRaw) + 1000}.${signature}`;
    const tamperedVersion = `2.${nonce}.${issuedRaw}.${signature}`;
    const legacy = `${nonce}.${sign(`google|${nonce}|u1`)}`;
    for (const invalid of [tamperedTime, tamperedVersion, legacy])
      expect(stateIsValid("google", invalid, invalid, "u1")).toBe(false);
  });

  it.each(["NaN", "Infinity", "-1", "1e12", "9007199254740992"])("rejects a signed malformed timestamp %s", (issuedRaw) => {
    const [, nonce] = newState("google", "u1").split(".");
    const body = `1.${nonce}.${issuedRaw}`;
    const state = `${body}.${sign(`google|${body}|u1`)}`;
    expect(stateIsValid("google", state, state, "u1")).toBe(false);
  });

  it("is unique per start", () => {
    expect(newState("google", "u1")).not.toBe(newState("google", "u1"));
  });
});

describe("flow cookies", () => {
  it("sets the state, invite and verifier as short-lived HttpOnly cookies", () => {
    const res = NextResponse.next();
    setFlowCookies(res, "google", "STATE", { invite: "SECRET", pkceVerifier: "VERIFIER" });
    const state = res.cookies.get(stateCookie("google"))!;
    expect(state.value).toBe("STATE");
    expect(state.httpOnly).toBe(true);
    expect(state.sameSite).toBe("lax");
    expect(state.maxAge).toBe(600);
    expect(res.cookies.get(INVITE_COOKIE)?.value).toBe("SECRET");
    expect(res.cookies.get(PKCE_COOKIE)?.value).toBe("VERIFIER");
  });

  it("leaves out what a flow does not use", () => {
    const res = NextResponse.next();
    setFlowCookies(res, "whoop", "STATE");
    expect(res.cookies.get(stateCookie("whoop"))?.value).toBe("STATE");
    expect(res.cookies.get(INVITE_COOKIE)).toBeUndefined();
    expect(res.cookies.get(PKCE_COOKIE)).toBeUndefined();
  });

  it("clears everything the flow set", () => {
    const res = NextResponse.next();
    setFlowCookies(res, "google", "STATE", { invite: "SECRET", pkceVerifier: "VERIFIER" });
    clearFlowCookies(res, "google");
    for (const name of [stateCookie("google"), INVITE_COOKIE, PKCE_COOKIE]) {
      expect(res.cookies.get(name)?.value, name).toBe("");
    }
  });
});
