import { sessionCookieFromHeader, sessionIdFromCookie } from "./session-cookie";

/** The one provider webhook route (app/api/webhooks/whoop/route.ts). */
export const WHOOP_WEBHOOK_PATH = "/api/webhooks/whoop";

/** Reject API bursts before they reach Next.js or the database. */
export async function limitApiRequest(request: Request, limiter: RateLimit): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  // The WHOOP sender shares addresses and every request is signature-checked.
  // Only that route: any other path under /api/webhooks/ has no route, renders
  // Next's not-found page, and is limited like the rest of /api/.
  if (!path.startsWith("/api/") || path === WHOOP_WEBHOOK_PATH) return null;

  // Cloudflare supplies this header at the public ingress. Forwarded headers,
  // query parameters and unsigned cookies must not let a caller choose a bucket.
  const key = `leaderboard-api:${addressBucket(request.headers.get("cf-connecting-ip")) || "unknown"}`;
  try {
    if ((await limiter.limit({ key })).success) return null;
  } catch {
    console.error(JSON.stringify({ event: "api_rate_limiter_unavailable" }));
    return Response.json({ error: "Please try again shortly." }, {
      status: 503, headers: { "Retry-After": "10", "Cache-Control": "no-store" },
    });
  }
  return Response.json({ error: "Too many requests. Please wait a moment." }, {
    status: 429, headers: { "Retry-After": "10", "Cache-Control": "no-store" },
  });
}

/**
 * The bucket for one client address. IPv6 is cut to its /64: a single
 * subscriber usually holds a whole /64, so per-address buckets would give
 * one attacker billions of them. IPv4-mapped IPv6 counts as the IPv4 address.
 */
export function addressBucket(ip: string | null): string {
  if (!ip) return "unknown";
  const value = ip.trim().toLowerCase();
  if (!value.includes(":")) return value;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value);
  if (mapped) return mapped[1];
  const [head, tail] = value.split("::");
  const left = head ? head.split(":") : [];
  const right = tail === undefined ? [] : tail ? tail.split(":") : [];
  // A dotted IPv4 tail fills two groups; the /64 prefix never reaches it.
  const width = (groups: string[]) => groups.reduce((n, g) => n + (g.includes(".") ? 2 : 1), 0);
  const fill = value.includes("::") ? Array(Math.max(0, 8 - width(left) - width(right))).fill("0") : [];
  const groups = [...left, ...fill, ...right];
  if (groups.length < 4 || groups.slice(0, 4).some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return value;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** Seconds a refused page asks the browser to wait; its meta refresh uses the same. */
export const PAGE_RETRY_AFTER_SECONDS = 15;

/**
 * The page a refused render gets. No script, so it needs no nonce and runs
 * under its own closed policy like the paused page (lib/usage-budget.ts). The
 * meta refresh brings an unattended screen (the hall TV) back by itself: a 429
 * on the TV's background refresh makes Next load /tv as a document, and if
 * that is refused too, this page reloads it after the wait.
 */
export function tooManyPagesResponse(): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="${PAGE_RETRY_AFTER_SECONDS}"><title>Leaderboard</title></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#000;color:#fff;font:17px/1.5 system-ui,sans-serif;text-align:center"><main><h1 style="margin:0 0 8px;font-size:28px">One moment</h1><p style="margin:0;color:#ffffff99">Lots of people are looking right now. This page reloads by itself in a few seconds.</p></main></body></html>`;
  return new Response(html, {
    status: 429,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": String(PAGE_RETRY_AFTER_SECONDS),
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

/**
 * The page limiter's key: the session when the cookie's signature verifies
 * (no database lookup), else the client address from Cloudflare's ingress
 * header. A signed-in member behind the campus address then has a bucket of
 * their own; a forged or expired cookie falls back to the address.
 * Each validly signed cookie is its own bucket, also after logout or account
 * deletion until it expires, so one address holding several of them gets
 * several buckets: the edge rule, counted per address, is what bounds that.
 */
export function pageLimitKey(request: Request, now = Date.now()): string {
  const session = sessionIdFromCookie(sessionCookieFromHeader(request.headers.get("cookie")), now);
  return session ? `page:session:${session}` : `page:ip:${addressBucket(request.headers.get("cf-connecting-ip"))}`;
}

/**
 * Counts one page render (every request outside /api/ that the page cache did
 * not answer) and refuses it once the client's bucket is full.
 *
 * Unlike the API limiter this fails open: a limiter outage must not take the
 * boards and the hall TV down with it, and the usage guard and the edge rule
 * still stand behind it. The API fails closed because its routes write and
 * call providers; a page only reads.
 */
export async function limitPageRequest(request: Request, limiter: RateLimit | undefined): Promise<Response | null> {
  if (!limiter) {
    // A deploy without the binding: the same outage, logged once per isolate
    // since it stays missing for the isolate's life.
    if (!missingLimiterLogged) logLimiterUnavailable();
    missingLimiterLogged = true;
    return null;
  }
  try {
    if ((await limiter.limit({ key: pageLimitKey(request) })).success) return null;
  } catch {
    logLimiterUnavailable();
    return null;
  }
  return tooManyPagesResponse();
}

let missingLimiterLogged = false;

function logLimiterUnavailable(): void {
  console.error(JSON.stringify({ event: "page_rate_limiter_unavailable" }));
}
