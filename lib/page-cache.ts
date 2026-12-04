import { DISPLAY_ORDER } from "./boards";
import { newNonce } from "./csp";
import { SESSION_COOKIE } from "./session-cookie";
import { limitPageRequest } from "./worker-rate-limit";

/**
 * The Worker's page path: a short shared cache for anonymous views of `/` and
 * `/tv`, and the page limiter for every render. worker.ts only wires it up.
 *
 * Why: a page render is the expensive thing a flood can buy (CPU on Workers
 * Paid, and the database behind it). A cache hit still invokes and bills the
 * Worker, but it skips the render. Only the edge rule stops the billing
 * (scripts/cloudflare/rate-limit-rules.json, README "Deployment requirements").
 *
 * Invariants, each with a test in page-cache.test.ts:
 * - Nothing per-member is cached. A request whose Cookie header contains
 *   the session cookie's name (SESSION_COOKIE) anywhere, in any case, or that has an Authorization header,
 *   neither reads nor writes the cache. A response with Set-Cookie is never
 *   stored.
 * - Only a canonical query is cacheable (QUERY below). Next writes the
 *   request's whole query string into the page it renders, so a request with
 *   anything else must never share an entry with one without it.
 * - A response is stored only if it carries a CSP header with a nonce. That
 *   proves the middleware ran and gives the nonce to replace.
 * - A nonce is never served twice: every hit gets a fresh one, in the body
 *   and in every header, and an entry whose nonce cannot be read is a miss.
 * - A document and an RSC payload for the same URL never share an entry, and
 *   neither do two deployments (the version id is in the key).
 */

/** How long one render is shared. Board changes and hidden members show within this plus the 60 s memo (lib/memo.ts). */
export const PAGE_CACHE_TTL_SECONDS = 20;
/** Reports what the page cache did, for scripts/check-worker-db.mjs and for debugging in the browser. */
export const PAGE_CACHE_HEADER = "x-page-cache";
/** Same origin, a path no route serves: keys can never collide with a real URL's own cache entry. */
const KEY_PREFIX = "/__page-cache/";
const SAVED_CACHE_CONTROL = "x-page-cache-cache-control";
const SAVED_VARY = "x-page-cache-vary";

type Shape = "document" | "rsc";

const VIEWS = new Set(["yesterday", "week", "progress"]);
const BOARDS = new Set<string>(DISPLAY_ORDER);
const SECONDS = /^\d{1,4}$/;
/** Next's cache-busting hash of the router headers: base64url, 16 characters (5 in the legacy form). Next checks it and redirects on a mismatch. */
const RSC_HASH = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * The query parameters each cached page reads, and the values it accepts.
 * The default view (`/` with no `view`) needs no parameter.
 */
const QUERY: Record<string, Record<string, (value: string) => boolean>> = {
  "/": { view: (v) => VIEWS.has(v), all: (v) => BOARDS.has(v) },
  "/tv": { interval: (v) => SECONDS.test(v), refresh: (v) => SECONDS.test(v), theme: (v) => v === "light" || v === "dark" },
};

/** Request headers that change what Next renders for the same URL. Always in the key, present or not. */
const RSC_KEY_HEADERS = ["rsc", "next-router-state-tree", "next-url"] as const;

/** Prefetches carry no rendered page and no CSP (middleware.ts skips them): never cached. */
function isPrefetch(headers: Headers): boolean {
  return headers.has("next-router-prefetch") || headers.has("next-router-segment-prefetch") || headers.get("purpose") === "prefetch";
}

const SESSION_NAME = SESSION_COOKIE.toLowerCase();

/** Raw substring, any case, no parsing: over-bypassing is the safe direction. */
function mayBeSignedIn(headers: Headers): boolean {
  return headers.has("authorization") || (headers.get("cookie") ?? "").toLowerCase().includes(SESSION_NAME);
}

/**
 * True when every parameter is known, appears once, has an accepted value
 * and is written plainly (no percent-encoding or `+`, so what Next reads is
 * exactly what was checked). `_rsc` only on RSC requests.
 */
function canonicalQuery(rawUrl: string, path: string, shape: Shape): boolean {
  const at = rawUrl.indexOf("?");
  if (at === -1) return true;
  const raw = rawUrl.slice(at + 1);
  if (raw === "") return false;
  const allowed = QUERY[path];
  const seen = new Set<string>();
  for (const pair of raw.split("&")) {
    const match = /^([A-Za-z_]+)=([A-Za-z0-9_-]+)$/.exec(pair);
    if (!match) return false;
    const [, name, value] = match;
    if (seen.has(name)) return false;
    seen.add(name);
    // Own keys only: `constructor` or `__proto__` must not reach Object.prototype.
    const ok = name === "_rsc" ? shape === "rsc" && RSC_HASH.test(value) : Object.hasOwn(allowed, name) && allowed[name](value);
    if (!ok) return false;
  }
  return true;
}

function shapeOf(headers: Headers): Shape | null {
  const rsc = headers.get("rsc");
  if (rsc === null) return "document";
  return rsc === "1" ? "rsc" : null;
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The cache key for a request that may be served from the cache, or null.
 * The key is a fresh Request with no client headers, so nothing the client
 * sends (Range, If-None-Match) changes what the cache answers.
 */
export async function pageCacheKey(request: Request, version: string | undefined): Promise<{ key: Request; shape: Shape } | null> {
  if (!version || request.method !== "GET") return null;
  const url = new URL(request.url);
  if (!(url.pathname in QUERY)) return null;
  const { headers } = request;
  if (mayBeSignedIn(headers) || isPrefetch(headers)) return null;
  const shape = shapeOf(headers);
  if (!shape || !canonicalQuery(request.url, url.pathname, shape)) return null;
  const material = JSON.stringify([shape, url.pathname, url.search, ...RSC_KEY_HEADERS.map((name) => headers.get(name))]);
  const digest = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material)));
  return { key: new Request(`${url.origin}${KEY_PREFIX}${encodeURIComponent(version)}/${digest}`), shape };
}

const CSP_HEADERS = ["content-security-policy", "content-security-policy-report-only"];

/** The nonce in the response's CSP header, or null: the storage invariant. */
export function nonceOf(headers: Headers): string | null {
  for (const name of CSP_HEADERS) {
    const match = /'nonce-([A-Za-z0-9+/=_-]{16,})'/.exec(headers.get(name) ?? "");
    if (match) return match[1];
  }
  return null;
}

function contentTypeFits(headers: Headers, shape: Shape): boolean {
  const type = (headers.get("content-type") ?? "").toLowerCase();
  return shape === "rsc" ? type.startsWith("text/x-component") : type.startsWith("text/html");
}

/** Whether a rendered response may be shared with other anonymous visitors. */
export function storable(response: Response, shape: Shape): boolean {
  const { headers } = response;
  return response.status === 200 && response.body !== null && !headers.has("set-cookie") && !headers.has("content-encoding")
    && contentTypeFits(headers, shape) && nonceOf(headers) !== null;
}

/**
 * The stored copy's headers: its own Cache-Control for the cache, Next's
 * original (private, no-store) kept aside for the way out; no validators,
 * since clients must never revalidate against a shared copy; no Vary, since
 * the key already holds everything Next varies on.
 */
function storedHeaders(original: Headers): Headers {
  const headers = new Headers(original);
  for (const [name, saved] of [["cache-control", SAVED_CACHE_CONTROL], ["vary", SAVED_VARY]] as const) {
    const value = headers.get(name);
    headers.delete(name);
    if (value !== null) headers.set(saved, value);
  }
  headers.delete("etag");
  headers.delete("last-modified");
  headers.set("cache-control", `public, max-age=${PAGE_CACHE_TTL_SECONDS}`);
  return headers;
}

/**
 * A stored entry, ready to serve: a fresh nonce everywhere the old one was,
 * Next's own headers back, the cache's removed. Null when the entry is not
 * usable (wrong content type for the request, or no readable nonce).
 */
export async function servedFromCache(cached: Response, shape: Shape): Promise<Response | null> {
  const old = nonceOf(cached.headers);
  if (!old || !contentTypeFits(cached.headers, shape)) return null;
  const fresh = newNonce();
  const body = (await cached.text()).split(old).join(fresh);
  const headers = new Headers();
  cached.headers.forEach((value, name) => headers.set(name, value.split(old).join(fresh)));
  for (const [name, saved] of [["cache-control", SAVED_CACHE_CONTROL], ["vary", SAVED_VARY]] as const) {
    headers.delete(name);
    const value = headers.get(saved);
    headers.delete(saved);
    if (value !== null) headers.set(name, value);
  }
  headers.delete("content-length");
  headers.delete("age");
  headers.delete("cf-cache-status");
  headers.set(PAGE_CACHE_HEADER, "hit");
  return new Response(body, { status: cached.status, headers });
}

/**
 * Static files live under these paths. wrangler.jsonc hands every request
 * under them to the asset layer (`run_worker_first`, one `!<prefix>*` pattern
 * each), found or not, so none of them invokes the Worker, and the edge rule
 * does not count them (scripts/cloudflare/rate-limit-rules.json). Both are
 * tested against this list. Should one reach the Worker anyway (a config
 * that drops the patterns), it gets a plain 404, not a rendered not-found page.
 */
export const ASSET_PREFIXES = ["/_next/static/", "/brand/", "/icon.svg"] as const;

function missingAsset(): Response {
  return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

/** The parts of the Worker the page path needs; tests pass fakes. */
export interface PageDeps {
  /** OpenNext's handler. */
  render(request: Request): Promise<Response>;
  /** caches.default, or null where there is none. */
  cache: Pick<Cache, "match" | "put"> | null;
  limiter: RateLimit | undefined;
  /** The deployed version's id (version_metadata binding). No id, no caching. */
  version: string | undefined;
  waitUntil(promise: Promise<unknown>): void;
}

/**
 * Requests that skip the middleware (prefetches) reach the pages with
 * whatever nonce headers the client sent, and the layout and /tv put
 * `x-nonce` on their inline scripts. Drop them before the handler sees them.
 */
export function withoutClientNonce(request: Request): Request {
  const names = [...request.headers.keys()].filter((name) => name === "x-nonce" || name.startsWith("content-security-policy"));
  if (names.length === 0) return request;
  const headers = new Headers(request.headers);
  for (const name of names) headers.delete(name);
  return new Request(request, { headers });
}

/**
 * Everything outside /api/ (the API has its own limiter, lib/worker-rate-limit.ts):
 * a cache hit for anonymous `/` and `/tv`; otherwise the page limiter, the
 * render, and storing it when it may be shared.
 */
export async function servePage(request: Request, deps: PageDeps): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path.startsWith("/api/")) return deps.render(request);
  if (ASSET_PREFIXES.some((prefix) => path.startsWith(prefix))) return missingAsset();

  const cacheable = deps.cache ? await pageCacheKey(request, deps.version) : null;
  if (cacheable && deps.cache) {
    let hit: Response | null = null;
    try {
      // Reading the body can fail after match() succeeded: the same miss.
      const cached = await deps.cache.match(cacheable.key);
      hit = cached ? await servedFromCache(cached, cacheable.shape) : null;
    } catch (e) {
      console.error(JSON.stringify({ event: "page_cache_read_failed", message: e instanceof Error ? e.message : String(e) }));
    }
    if (hit) return hit;
  }

  const limited = await limitPageRequest(request, deps.limiter);
  if (limited) return limited;
  const response = await deps.render(request);
  if (!cacheable || !deps.cache || !storable(response, cacheable.shape)) return response;

  const [toClient, toCache] = response.body!.tee();
  const cache = deps.cache;
  deps.waitUntil(
    cache.put(cacheable.key, new Response(toCache, { status: 200, headers: storedHeaders(response.headers) })).catch((e: unknown) => {
      console.error(JSON.stringify({ event: "page_cache_write_failed", message: e instanceof Error ? e.message : String(e) }));
    }),
  );
  const headers = new Headers(response.headers);
  headers.set(PAGE_CACHE_HEADER, "miss");
  return new Response(toClient, { status: response.status, statusText: response.statusText, headers });
}
