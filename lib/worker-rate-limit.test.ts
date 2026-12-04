import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionCookieValue } from "./session-cookie";
import { addressBucket, limitApiRequest, limitPageRequest, pageLimitKey, tooManyPagesResponse } from "./worker-rate-limit";

describe("Worker API burst protection", () => {
  it.each(["/", "/tv", "/_next/static/app.js", "/api/webhooks/whoop"])("leaves %s outside the API bucket", async path => {
    const limit = vi.fn();
    expect(await limitApiRequest(new Request(`https://board.example${path}`), { limit })).toBeNull();
    expect(limit).not.toHaveBeenCalled();
  });

  it.each(["/api/webhooks/nope", "/api/webhooks/", "/api/webhooks/whoop/x", "/api/webhooks/WHOOP"])("limits %s, which has no route, like the rest of /api/", async path => {
    const limit = vi.fn().mockResolvedValue({ success: false });
    const response = await limitApiRequest(new Request(`https://board.example${path}`, { headers: { "cf-connecting-ip": "192.0.2.1" } }), { limit });
    expect(response?.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: "leaderboard-api:192.0.2.1" });
  });

  it("uses Cloudflare's client address across API routes, ignoring spoofed identity inputs", async () => {
    const limit = vi.fn().mockResolvedValue({ success: true });
    for (const path of ["/api/auth/code/login?ip=fake", "/api/sync/nudge"]) {
      const request = new Request(`https://board.example${path}`, {
        headers: { "cf-connecting-ip": "192.0.2.1", "x-forwarded-for": "192.0.2.99", cookie: "user=fake" },
      });
      expect(await limitApiRequest(request, { limit })).toBeNull();
    }
    expect(limit.mock.calls).toEqual([[{ key: "leaderboard-api:192.0.2.1" }], [{ key: "leaderboard-api:192.0.2.1" }]]);
  });

  it("buckets IPv6 clients by /64, unwraps IPv4-mapped addresses, and falls back to unknown", async () => {
    const limit = vi.fn().mockResolvedValue({ success: true });
    for (const ip of ["2001:db8:1:2:aaaa::1", "2001:DB8:0001:0002:bbbb:cccc:dddd:eeee", "2001:db8:1:3::1", "::ffff:192.0.2.7", "   "]) {
      const request = new Request("https://board.example/api/me", { headers: { "cf-connecting-ip": ip } });
      expect(await limitApiRequest(request, { limit })).toBeNull();
    }
    expect(limit.mock.calls).toEqual([
      [{ key: "leaderboard-api:2001:db8:1:2::/64" }],
      [{ key: "leaderboard-api:2001:db8:1:2::/64" }],
      [{ key: "leaderboard-api:2001:db8:1:3::/64" }],
      [{ key: "leaderboard-api:192.0.2.7" }],
      [{ key: "leaderboard-api:unknown" }],
    ]);
  });

  it("returns a non-cacheable 429 with retry guidance when the burst limit is reached", async () => {
    const limit = vi.fn().mockResolvedValue({ success: false });
    const response = await limitApiRequest(new Request("https://board.example/api/me"), { limit });
    expect(response?.status).toBe(429);
    expect(response?.headers.get("Retry-After")).toBe("10");
    expect(response?.headers.get("Cache-Control")).toBe("no-store");
    expect(limit).toHaveBeenCalledWith({ key: "leaderboard-api:unknown" });
  });

  it("does not bypass protection or expose an upstream error when the limiter fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await limitApiRequest(new Request("https://board.example/api/auth/code/login"), {
        limit: vi.fn().mockRejectedValue(new Error("private upstream detail")),
      });
      expect(response?.status).toBe(503);
      expect(await response?.text()).not.toContain("private upstream detail");
      expect(log).toHaveBeenCalledWith(JSON.stringify({ event: "api_rate_limiter_unavailable" }));
    } finally { log.mockRestore(); }
  });
});

describe("page render limiter", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each([
    ["192.0.2.1", "192.0.2.1"],
    [" 192.0.2.1 ", "192.0.2.1"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:DB8:0001:0002:ffff::1", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["2001:db8:1:2::", "2001:db8:1:2::/64"],
    ["::1", "0:0:0:0::/64"],
    ["::ffff:192.0.2.7", "192.0.2.7"],
    [null, "unknown"],
    ["", "unknown"],
  ])("buckets %s as %s", (ip, bucket) => {
    expect(addressBucket(ip)).toBe(bucket);
  });

  it("puts every address of one /64 in one bucket", () => {
    expect(addressBucket("2001:db8:1:2:aaaa::1")).toBe(addressBucket("2001:db8:1:2:bbbb:cccc:dddd:eeee"));
    expect(addressBucket("2001:db8:1:2::1")).not.toBe(addressBucket("2001:db8:1:3::1"));
  });

  it("keys by verified session, else by address, and ignores spoofable inputs", () => {
    vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789");
    const id = "b".repeat(64);
    const signed = (cookie: string) => new Request("https://board.example/", { headers: { "cf-connecting-ip": "192.0.2.1", "x-forwarded-for": "192.0.2.99", cookie } });
    expect(pageLimitKey(signed(`theme=dark;fl_session=${sessionCookieValue(id)}`))).toBe(`page:session:${id}`);
    expect(pageLimitKey(signed(`fl_session=${sessionCookieValue(id)}x`))).toBe("page:ip:192.0.2.1");
    expect(pageLimitKey(signed(`FL_SESSION=${sessionCookieValue(id)}`))).toBe("page:ip:192.0.2.1");
    expect(pageLimitKey(signed(`fl_session=${sessionCookieValue(id, Date.now() - 91 * 86_400_000)}`))).toBe("page:ip:192.0.2.1");
    expect(pageLimitKey(new Request("https://board.example/?ip=1"))).toBe("page:ip:unknown");
  });

  it("falls back to the address when no secret is configured", () => {
    vi.stubEnv("AUTH_SECRET", "");
    const request = new Request("https://board.example/", { headers: { "cf-connecting-ip": "192.0.2.1", cookie: "fl_session=3.x.1.y" } });
    expect(pageLimitKey(request)).toBe("page:ip:192.0.2.1");
  });

  it("refuses with a page that reloads itself, needs no script and is never cached", async () => {
    const response = await limitPageRequest(new Request("https://board.example/tv"), { limit: vi.fn().mockResolvedValue({ success: false }) });
    expect(response?.status).toBe(429);
    expect(response?.headers.get("retry-after")).toBe("15");
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(response?.headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
    const html = await response!.text();
    expect(html).toContain('<meta http-equiv="refresh" content="15">');
    expect(html).not.toContain("<script");
  });

  it("lets the render through under the limit", async () => {
    expect(await limitPageRequest(new Request("https://board.example/"), { limit: vi.fn().mockResolvedValue({ success: true }) })).toBeNull();
  });

  it("fails open and logs every failure when the limiter is down", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = { limit: vi.fn().mockRejectedValue(new Error("private upstream detail")) };
    expect(await limitPageRequest(new Request("https://board.example/"), down)).toBeNull();
    expect(await limitPageRequest(new Request("https://board.example/"), down)).toBeNull();
    expect(log.mock.calls).toEqual([
      [JSON.stringify({ event: "page_rate_limiter_unavailable" })],
      [JSON.stringify({ event: "page_rate_limiter_unavailable" })],
    ]);
  });

  it("fails open when the binding is missing, logging it once per isolate", async () => {
    vi.resetModules();
    const fresh = await import("./worker-rate-limit");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await fresh.limitPageRequest(new Request("https://board.example/"), undefined)).toBeNull();
    expect(await fresh.limitPageRequest(new Request("https://board.example/tv"), undefined)).toBeNull();
    expect(log.mock.calls).toEqual([[JSON.stringify({ event: "page_rate_limiter_unavailable" })]]);
  });

  it("gives each refusal its own response", () => {
    expect(tooManyPagesResponse()).not.toBe(tooManyPagesResponse());
  });
});
