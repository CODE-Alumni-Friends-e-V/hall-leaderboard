import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  billingPeriod, CHECK_EVERY_MS, chunks, fetchUsage, forgetUsage, INCLUDED, knownUsage, pausedResponse, refreshUsage,
  stateOf, usageState,
} from "./usage-budget";

const env = { CF_USAGE_TOKEN: "token", CF_ACCOUNT_ID: "acct", BILLING_DAY: "2" };
const now = new Date("2026-10-20T12:00:00Z");

/** A GraphQL answer that splits `requests` and `cpuMs` evenly over whatever ranges were asked. */
const analytics = (requests: number, cpuMs: number) =>
  vi.fn<typeof fetch>(async (_url, init) => {
    const query = JSON.parse(String(init?.body)).query as string;
    const n = (query.match(/workersInvocationsAdaptive/g) ?? []).length;
    const row = { sum: { requests: requests / n, cpuTimeUs: (cpuMs * 1000) / n } };
    return Response.json({ data: { viewer: { accounts: [Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, [row]]))] } } });
  });

beforeEach(() => forgetUsage());

describe("billingPeriod", () => {
  it("runs from the billing day to the same day next month, across a year end", () => {
    expect(billingPeriod(now, 2)).toEqual({ start: new Date("2026-10-02T00:00:00Z"), end: new Date("2026-11-02T00:00:00Z") });
    expect(billingPeriod(new Date("2026-10-01T23:00:00Z"), 2).start).toEqual(new Date("2026-09-02T00:00:00Z"));
    expect(billingPeriod(new Date("2027-01-01T00:00:00Z"), 2).start).toEqual(new Date("2026-12-02T00:00:00Z"));
    expect(billingPeriod(now, Number(undefined)).start).toEqual(new Date("2026-10-01T00:00:00Z"));
  });
});

describe("chunks", () => {
  it("covers the range exactly in pieces Cloudflare accepts", () => {
    const start = new Date("2026-10-02T00:00:00Z");
    const pieces = chunks(start, now);
    expect(pieces[0][0]).toEqual(start);
    expect(pieces.at(-1)![1]).toEqual(now);
    for (const [from, to] of pieces) expect(to.getTime() - from.getTime()).toBeLessThan(7 * 24 * 3_600_000);
    for (let i = 1; i < pieces.length; i++) expect(pieces[i][0]).toEqual(pieces[i - 1][1]);
  });
});

describe("stateOf", () => {
  it("lets whichever allowance runs out first decide", () => {
    expect(stateOf({ requests: 0, cpuMs: INCLUDED.cpuMs * 0.79 })).toBe("ok");
    expect(stateOf({ requests: INCLUDED.requests * 0.8, cpuMs: 0 })).toBe("economy");
    expect(stateOf({ requests: 0, cpuMs: INCLUDED.cpuMs * 0.95 })).toBe("paused");
  });
});

describe("fetchUsage", () => {
  it("sums the whole billing month account-wide in one call", async () => {
    const fetchImpl = analytics(1200, 900_000);
    const usage = await fetchUsage(env, now, fetchImpl);
    expect(usage).toMatchObject({ requests: 1200, cpuMs: 900_000, periodEnd: new Date("2026-11-02T00:00:00Z") });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.cloudflare.com/client/v4/graphql");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer token");
    expect(JSON.parse(String(init?.body)).variables).toEqual({ account: "acct" });
  });

  it("fails on HTTP and GraphQL errors", async () => {
    await expect(fetchUsage(env, now, async () => new Response("no", { status: 403 }))).rejects.toThrow("HTTP 403");
    await expect(fetchUsage(env, now, async () => Response.json({ errors: [{ message: "bad token" }] }))).rejects.toThrow("bad token");
  });
});

describe("refreshUsage and usageState", () => {
  it("stays ok and never calls out without a token", async () => {
    const fetchImpl = analytics(0, INCLUDED.cpuMs);
    expect(refreshUsage({}, now, fetchImpl)).toBeNull();
    expect(await usageState({ CF_ACCOUNT_ID: "acct" }, now, fetchImpl)).toBe("ok");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("checks at most every ten minutes per isolate and pauses with the date it resumes", async () => {
    const fetchImpl = analytics(0, INCLUDED.cpuMs * 0.96);
    expect(await usageState(env, now, fetchImpl)).toBe("paused");
    expect(knownUsage().resumesAt).toEqual(new Date("2026-11-02T00:00:00Z"));
    expect(refreshUsage(env, new Date(now.getTime() + CHECK_EVERY_MS - 1), fetchImpl)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("keeps the last state when a check fails, so a broken meter changes nothing", async () => {
    expect(await usageState(env, now, analytics(0, INCLUDED.cpuMs * 0.85))).toBe("economy");
    const later = new Date(now.getTime() + CHECK_EVERY_MS);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await usageState(env, later, async () => { throw new Error("network down"); })).toBe("economy");
  });
});

describe("pausedResponse", () => {
  it("is a small 503 that says when the board is back", async () => {
    const res = pausedResponse(new Date("2026-11-02T00:00:00Z"), now);
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("Back on 2 November");
    expect(Number(res.headers.get("retry-after"))).toBe(12 * 86_400 + 12 * 3_600);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
