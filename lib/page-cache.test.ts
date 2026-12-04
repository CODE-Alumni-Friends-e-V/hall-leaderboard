import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newNonce } from "./csp";
import { ASSET_PREFIXES, nonceOf, pageCacheKey, PAGE_CACHE_TTL_SECONDS, servedFromCache, servePage, withoutClientNonce, type PageDeps } from "./page-cache";
import { SESSION_COOKIE, sessionCookieValue } from "./session-cookie";

const ORIGIN = "https://board.example";
const NEXT_CACHE_CONTROL = "private, no-cache, no-store, max-age=0, must-revalidate";
const VERSION = "version-a";

/** What Next answers: a fresh nonce per render, in the CSP header, the script tags and a Link header. */
function nextPage(request: Request, init: { status?: number; headers?: Record<string, string>; csp?: boolean } = {}): Response {
  const nonce = newNonce();
  const rsc = request.headers.get("rsc") === "1";
  const url = new URL(request.url);
  const body = rsc
    ? `0:{"c":["","${url.pathname.slice(1)}${url.search}"],"nonce":"${nonce}"}\n`
    : `<!doctype html><html><head><script nonce="${nonce}">init()</script></head><body data-url="${url.pathname}${url.search}"><script nonce="${nonce}">self.__next_f.push([1,"${nonce}"])</script></body></html>`;
  const headers = new Headers({
    "content-type": rsc ? "text/x-component" : "text/html; charset=utf-8",
    "cache-control": NEXT_CACHE_CONTROL,
    vary: "rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch, Accept-Encoding",
    etag: '"abc"',
    link: `</_next/static/a.css>; rel=preload; as=style; nonce="${nonce}"`,
    ...init.headers,
  });
  if (init.csp !== false) headers.set("content-security-policy", `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
  return new Response(body, { status: init.status ?? 200, headers });
}

/** caches.default in memory: what was put under which key URL. */
function fakeCache() {
  const entries = new Map<string, { status: number; headers: [string, string][]; body: string }>();
  const cache = {
    match: vi.fn(async (key: Request) => {
      const hit = entries.get(key.url);
      return hit ? new Response(hit.body, { status: hit.status, headers: hit.headers }) : undefined;
    }),
    put: vi.fn(async (key: Request, response: Response) => {
      entries.set(key.url, { status: response.status, headers: [...response.headers], body: await response.text() });
    }),
  };
  return { cache, entries };
}

let store: ReturnType<typeof fakeCache>;
let pending: Promise<unknown>[];
let render: ReturnType<typeof vi.fn<(r: Request) => Promise<Response>>>;
let limit: ReturnType<typeof vi.fn>;

function deps(overrides: Partial<PageDeps> = {}): PageDeps {
  return {
    render,
    cache: store.cache,
    limiter: { limit } as unknown as RateLimit,
    version: VERSION,
    waitUntil: (p) => { pending.push(p); },
    ...overrides,
  };
}

async function get(path: string, headers: Record<string, string> = {}, overrides: Partial<PageDeps> = {}, method = "GET") {
  const response = await servePage(new Request(ORIGIN + path, { method, headers: { "cf-connecting-ip": "192.0.2.1", ...headers } }), deps(overrides));
  await Promise.all(pending.splice(0));
  return response;
}

const cspNonce = (r: Response) => nonceOf(r.headers);

beforeEach(() => {
  store = fakeCache();
  pending = [];
  render = vi.fn(async (r: Request) => nextPage(r));
  limit = vi.fn().mockResolvedValue({ success: true });
  vi.stubEnv("AUTH_SECRET", "unit-test-secret-that-is-long-enough-0123456789");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("page cache: anonymous / and /tv", () => {
  it("renders once, then serves the stored page with a fresh nonce everywhere the old one was", async () => {
    const first = await get("/");
    const firstBody = await first.text();
    const firstNonce = cspNonce(first)!;
    expect(first.headers.get("x-page-cache")).toBe("miss");
    expect(firstBody).toContain(firstNonce);
    expect(store.cache.put).toHaveBeenCalledOnce();

    const second = await get("/");
    const body = await second.text();
    const nonce = cspNonce(second)!;
    expect(render).toHaveBeenCalledOnce();
    expect(second.headers.get("x-page-cache")).toBe("hit");
    expect(nonce).not.toBe(firstNonce);
    expect(body.match(/nonce="([^"]+)"/g)).toEqual([`nonce="${nonce}"`, `nonce="${nonce}"`]);
    expect(body).toContain(`push([1,"${nonce}"])`);
    expect(body).not.toContain(firstNonce);
    for (const [, value] of second.headers) expect(value).not.toContain(firstNonce);
    expect(second.headers.get("link")).toContain(`nonce="${nonce}"`);

    const third = await get("/");
    expect(cspNonce(third)).not.toBe(nonce);
    expect(cspNonce(third)).not.toBe(firstNonce);
  });

  it("gives the browser Next's own Cache-Control and Vary, never the cache's, and no validators", async () => {
    await get("/tv");
    const [, stored] = store.cache.put.mock.calls[0];
    expect(stored.headers.get("cache-control")).toBe(`public, max-age=${PAGE_CACHE_TTL_SECONDS}`);
    expect(stored.headers.get("etag")).toBeNull();
    expect(stored.headers.get("vary")).toBeNull();
    const hit = await get("/tv");
    expect(hit.headers.get("cache-control")).toBe(NEXT_CACHE_CONTROL);
    expect(hit.headers.get("vary")).toContain("next-router-state-tree");
    expect(hit.headers.get("etag")).toBeNull();
    expect([...hit.headers.keys()].filter((name) => name.startsWith("x-page-cache-"))).toEqual([]);
  });

  it("does not count cache hits against the page limiter", async () => {
    await get("/");
    await get("/");
    await get("/");
    expect(limit).toHaveBeenCalledTimes(1);
    expect(limit).toHaveBeenCalledWith({ key: "page:ip:192.0.2.1" });
  });

  it("keys the cache with a fresh request that carries no client header", async () => {
    await get("/", { range: "bytes=0-10", "if-none-match": '"abc"' });
    const [key] = store.cache.put.mock.calls[0];
    expect([...key.headers]).toEqual([]);
    expect(new URL(key.url).origin).toBe(ORIGIN);
    expect(new URL(key.url).pathname).toMatch(/^\/__page-cache\/version-a\/[0-9a-f]{64}$/);
    const hit = await get("/", { range: "bytes=0-10", "if-none-match": '"abc"' });
    expect(hit.status).toBe(200);
    expect(hit.headers.get("x-page-cache")).toBe("hit");
  });
});

describe("page cache: nothing per-member", () => {
  const SECRET = "unit-test-secret-that-is-long-enough-0123456789";
  const signed = () => {
    const previous = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = SECRET;
    try { return `${SESSION_COOKIE}=${sessionCookieValue("a".repeat(64))}`; } finally { process.env.AUTH_SECRET = previous; }
  };
  const forged = `${SESSION_COOKIE}=3.aaaa.1.forged`;
  it.each([
    ["no space before it", { cookie: `theme=dark;${SESSION_COOKIE}=3.x.1.y` }],
    ["bare name", { cookie: SESSION_COOKIE }],
    ["upper case", { cookie: `${SESSION_COOKIE.toUpperCase()}=3.x.1.y` }],
    ["a prefixed name", { cookie: `__Host-${SESSION_COOKIE}=3.x.1.y` }],
    ["after another cookie", { cookie: `theme=dark; ${signed()}` }],
    ["invalid signature", { cookie: forged }],
    ["an Authorization header", { authorization: "Bearer x" }],
  ])("bypasses the cache both ways with %s", async (_, headers) => {
    await get("/");
    store.cache.match.mockClear();
    store.cache.put.mockClear();
    const response = await get("/", headers);
    expect(response.headers.get("x-page-cache")).toBeNull();
    expect(store.cache.match).not.toHaveBeenCalled();
    expect(store.cache.put).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("counts a forged session under the address, a verified one under its session", async () => {
    await get("/", { cookie: forged });
    await get("/", { cookie: signed() });
    expect(limit.mock.calls).toEqual([[{ key: "page:ip:192.0.2.1" }], [{ key: `page:session:${"a".repeat(64)}` }]]);
  });

  it("never stores a response that sets a cookie", async () => {
    render.mockImplementation(async (r) => nextPage(r, { headers: { "set-cookie": "x=1; Path=/" } }));
    await get("/");
    await get("/");
    expect(store.cache.put).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe("page cache: only a canonical query", () => {
  it("never serves a page rendered for /?x=secret to /", async () => {
    await get("/?x=secret");
    expect(store.cache.put).not.toHaveBeenCalled();
    const plain = await get("/");
    expect(await plain.text()).not.toContain("secret");
    expect(render).toHaveBeenCalledTimes(2);
  });

  it.each([
    "/?x=secret", "/?view=week&view=week", "/?view=%77eek", "/?view=today", "/?view=month", "/?all=anything",
    "/?all=sleep+x", "/?", "/?view", "/?view=", "/?view=week&", "/?interval=20", "/?_rsc=abc",
    "/tv?interval=12345", "/tv?refresh=1.5", "/tv?theme=blue", "/tv?view=week", "/tv?interval=20&interval=30",
    "/tv/", "/members/abc", "/connect", "/about",
    "/?__proto__=1", "/?constructor=x", "/?toString=x", "/?hasOwnProperty=view", "/tv?__proto__=1", "/tv?valueOf=1",
  ])("does not cache %s", async (path) => {
    expect(await pageCacheKey(new Request(ORIGIN + path), VERSION)).toBeNull();
  });

  it.each([
    "/", "/?view=yesterday", "/?view=week", "/?view=progress", "/?all=sleep", "/?view=progress&all=health", "/?all=strain&view=week",
    "/tv", "/tv?interval=20", "/tv?refresh=30&theme=light", "/tv?interval=8&refresh=15&theme=dark",
  ])("caches %s", async (path) => {
    expect(await pageCacheKey(new Request(ORIGIN + path), VERSION)).not.toBeNull();
  });

  it("caches every view link the home page offers", async () => {
    const source = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
    const hrefs = [...source.matchAll(/href: "(\/[^"]*)"/g)].map((m) => m[1]);
    // Every view entry must spell its href as a literal, or the scrape would miss it.
    expect(hrefs.length).toBe([...source.matchAll(/\bview: "/g)].length);
    for (const href of hrefs) expect(await pageCacheKey(new Request(ORIGIN + href), VERSION), href).not.toBeNull();
  });

  it("keeps the query order Next will render in the key", async () => {
    const a = await pageCacheKey(new Request(`${ORIGIN}/?view=week&all=sleep`), VERSION);
    const b = await pageCacheKey(new Request(`${ORIGIN}/?all=sleep&view=week`), VERSION);
    expect(a!.key.url).not.toBe(b!.key.url);
  });
});

describe("page cache: request shapes", () => {
  const rsc = { rsc: "1", "next-router-state-tree": "%5B%22%22%5D" };

  it("never serves a document for an RSC request or the other way round", async () => {
    const doc = await get("/tv");
    expect(doc.headers.get("content-type")).toContain("text/html");
    const payload = await get("/tv", rsc);
    expect(payload.headers.get("x-page-cache")).toBe("miss");
    expect(payload.headers.get("content-type")).toBe("text/x-component");
    const again = await get("/tv", rsc);
    expect(again.headers.get("x-page-cache")).toBe("hit");
    expect(again.headers.get("content-type")).toBe("text/x-component");
    expect(await again.text()).toContain(`"nonce":"${cspNonce(again)}"`);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("refuses an entry whose content type does not fit the request", async () => {
    const stored = new Response("<html></html>", { headers: { "content-type": "text/html", "content-security-policy": `script-src 'nonce-${newNonce()}'` } });
    expect(await servedFromCache(stored, "rsc")).toBeNull();
  });

  it("keys on the router state, the Next-Url and the RSC flag, present or not", async () => {
    const keys = await Promise.all([
      {}, rsc, { ...rsc, "next-router-state-tree": "%5B%22other%22%5D" }, { ...rsc, "next-url": "/tv" },
    ].map(async (headers) => (await pageCacheKey(new Request(`${ORIGIN}/tv`, { headers }), VERSION))!.key.url));
    expect(new Set(keys).size).toBe(4);
  });

  it("accepts Next's _rsc hash only on RSC requests", async () => {
    expect(await pageCacheKey(new Request(`${ORIGIN}/tv?_rsc=AbC_d-123456789012`, { headers: rsc }), VERSION)).not.toBeNull();
    expect(await pageCacheKey(new Request(`${ORIGIN}/tv?_rsc=AbC_d-123456789012`), VERSION)).toBeNull();
    expect(await pageCacheKey(new Request(`${ORIGIN}/tv?_rsc=${"a".repeat(33)}`, { headers: rsc }), VERSION)).toBeNull();
  });

  it.each([
    ["a router prefetch", { ...rsc, "next-router-prefetch": "1" }],
    ["a segment prefetch", { ...rsc, "next-router-segment-prefetch": "/_tree" }],
    ["a browser prefetch", { purpose: "prefetch" }],
    ["an unknown RSC flag", { rsc: "2" }],
  ])("bypasses the cache for %s", async (_, headers) => {
    expect(await pageCacheKey(new Request(`${ORIGIN}/tv`, { headers }), VERSION)).toBeNull();
  });

  it("does not cache HEAD", async () => {
    expect(await pageCacheKey(new Request(`${ORIGIN}/`, { method: "HEAD" }), VERSION)).toBeNull();
  });
});

describe("page cache: storage invariant and deployments", () => {
  it("stores only a response whose CSP header carries a nonce", async () => {
    render.mockImplementation(async (r) => nextPage(r, { csp: false }));
    await get("/");
    render.mockImplementation(async (r) => nextPage(r, { csp: false, headers: { "content-security-policy": "default-src 'self'" } }));
    await get("/");
    expect(store.cache.put).not.toHaveBeenCalled();
  });

  it.each([
    ["an error status", { status: 500 }],
    ["a compressed body", { headers: { "content-encoding": "gzip" } }],
    ["a non-HTML document", { headers: { "content-type": "application/json" } }],
  ])("does not store %s", async (_, init) => {
    render.mockImplementation(async (r) => nextPage(r, init));
    await get("/");
    expect(store.cache.put).not.toHaveBeenCalled();
  });

  it("treats a stored entry without a readable nonce as a miss", async () => {
    const stored = new Response("<html></html>", { headers: { "content-type": "text/html", "content-security-policy": "default-src 'self'" } });
    expect(await servedFromCache(stored, "document")).toBeNull();
    await get("/");
    const [key] = store.cache.put.mock.calls[0];
    store.entries.set(key.url, { status: 200, headers: [["content-type", "text/html"]], body: "<html>stale</html>" });
    const response = await get("/");
    expect(response.headers.get("x-page-cache")).toBe("miss");
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("never shares an entry between two deployed versions", async () => {
    await get("/", {}, { version: "version-a" });
    const b = await get("/", {}, { version: "version-b" });
    expect(b.headers.get("x-page-cache")).toBe("miss");
    expect(render).toHaveBeenCalledTimes(2);
    const keys = store.cache.put.mock.calls.map(([key]) => key.url);
    expect(keys[0]).not.toBe(keys[1]);
    expect(await pageCacheKey(new Request(`${ORIGIN}/`), undefined)).toBeNull();
  });

  it("renders as before when the cache cannot be read, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    store.cache.match.mockRejectedValue(new Error("boom"));
    const response = await get("/");
    expect(response.status).toBe(200);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("page_cache_read_failed"));
  });

  it("renders an inherited property name as a query parameter instead of throwing", async () => {
    const response = await get("/?__proto__=1");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-page-cache")).toBeNull();
    expect(limit).toHaveBeenCalledOnce();
  });

  it("treats a stored entry whose body cannot be read as a miss, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await get("/");
    const nonce = newNonce();
    const broken = new ReadableStream({ pull(controller) { controller.error(new Error("cache body read failed")); } });
    store.cache.match.mockResolvedValueOnce(new Response(broken, {
      headers: { "content-type": "text/html", "content-security-policy": `script-src 'nonce-${nonce}'` },
    }));
    const response = await get("/");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-page-cache")).toBe("miss");
    expect(render).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("page_cache_read_failed"));
  });

  it("runs without a cache at all", async () => {
    const response = await get("/", {}, { cache: null });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-page-cache")).toBeNull();
    expect(limit).toHaveBeenCalledOnce();
  });
});

describe("page limiter in the page path", () => {
  it.each(["/connect", "/members/abc", "/no-such-page", "/about", "/?x=1", "/_next/data/x.json"])("counts %s", async (path) => {
    await get(path);
    expect(limit).toHaveBeenCalledWith({ key: "page:ip:192.0.2.1" });
  });

  it.each(ASSET_PREFIXES.map((prefix) => `${prefix}${prefix.endsWith("/") ? "missing.js" : ""}`))("answers %s, should the asset layer pass it on, with a plain 404, no render and no count", async (path) => {
    const response = await get(path);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(render).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
  });

  it("leaves /api/ to the API limiter", async () => {
    await get("/api/me");
    expect(limit).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledOnce();
  });

  it("answers a refused render with the self-reloading 429 page and does not render", async () => {
    limit.mockResolvedValue({ success: false });
    const response = await get("/tv", { rsc: "1" });
    expect(response.status).toBe(429);
    expect(render).not.toHaveBeenCalled();
    expect(await response.text()).toContain('<meta http-equiv="refresh" content="15">');
  });

  it("fails open when the limiter is down", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    limit.mockRejectedValue(new Error("down"));
    const response = await get("/connect");
    expect(response.status).toBe(200);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: "page_rate_limiter_unavailable" }));
  });
});

describe("withoutClientNonce", () => {
  it("drops nonce and policy headers a client sent, keeping the rest", () => {
    const request = withoutClientNonce(new Request(`${ORIGIN}/`, {
      headers: { "x-nonce": "evil", "content-security-policy": "x", "content-security-policy-report-only": "y", rsc: "1" },
    }));
    expect([...request.headers]).toEqual([["rsc", "1"]]);
  });

  it("returns the same request when there is nothing to drop", () => {
    const request = new Request(`${ORIGIN}/`);
    expect(withoutClientNonce(request)).toBe(request);
  });
});
