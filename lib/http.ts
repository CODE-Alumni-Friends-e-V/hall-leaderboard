import { timingSafeEqual } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { cloudflareRequest } from "@/db/binding";

/**
 * The few HTTP rules every route handler shares: where the app lives, who is
 * allowed to POST to it, how secrets are compared, how bodies are bounded,
 * how errors become responses, and how a request is sent back to /connect
 * without losing the invite.
 */

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The public origin, from APP_URL only. A request's own Host header is never
 * used, because whoever controls the Host controls every URL derived from it
 * (OAuth redirects, the address a paired phone posts to, where a redirect
 * lands). Local development gets a default; production without APP_URL is a
 * misconfiguration and fails.
 */
export function appUrl(): string {
  const raw = process.env.APP_URL?.trim().replace(/\/$/, "");
  if (raw) return raw;
  if (process.env.NODE_ENV !== "production") return "http://localhost:3000";
  throw new HttpError(500, "APP_URL is not set");
}

/** A redirect to one of the app's own paths, on the app's own origin. */
export function redirectTo(path: string, status: 302 | 303 | 307 = 307): NextResponse {
  return NextResponse.redirect(new URL(path, `${appUrl()}/`), { status });
}

/**
 * Rejects cross-site state-changing requests. Browsers send `Origin` on every
 * POST and on fetch(); it must equal the app's own origin. `SameSite=Lax` on
 * the session cookie already blocks cross-site POSTs in current browsers;
 * this makes the property one the code guarantees rather than the cookie.
 */
export function assertSameOrigin(req: NextRequest): void {
  const expected = new URL(appUrl()).origin;
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  const actual = origin ?? (referer ? safeOrigin(referer) : null);
  if (actual !== expected) throw new HttpError(403, "cross-origin request refused");
}

function safeOrigin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * How long any call to Google, WHOOP or Supabase may take. A hung upstream
 * socket must not stall an OAuth callback or eat the cron's CPU budget.
 */
export const UPSTREAM_TIMEOUT_MS = 15_000;

/** A fresh abort signal for one upstream request; a call nobody waits on can afford less. */
export const upstreamSignal = (ms = UPSTREAM_TIMEOUT_MS): AbortSignal => AbortSignal.timeout(ms);

/**
 * Runs `task` after the response has gone out. On Workers that is
 * waitUntil, which keeps the request alive for it for up to 30 seconds; in
 * Node the process simply carries on. A failure is logged, never thrown at
 * the caller, whose response is already sent.
 */
export function afterResponse(task: () => Promise<unknown>): void {
  const run = task().catch((e) => console.error("Background task failed:", e));
  cloudflareRequest()?.ctx.waitUntil(run);
}

/** Constant-time string comparison for secrets and invite codes. */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The invite gate every join starts with. Unset INVITE_CODE admits nobody. */
export function inviteIsValid(invite: string | null | undefined): boolean {
  const expected = process.env.INVITE_CODE;
  return Boolean(expected) && Boolean(invite) && timingSafeEqualStrings(invite!, expected!);
}

/** JSON error body with the status the caller chose. */
export function fail(status: number, error: string): NextResponse {
  return NextResponse.json({ error }, { status });
}

/**
 * The only way an auth route sends someone back to /connect: the error names
 * the message shown there, and the invite rides along so the page can offer
 * the next step instead of an empty invite box.
 */
export function connectRedirect(error: string, invite?: string | null): NextResponse {
  const params = new URLSearchParams({ error });
  if (invite) params.set("invite", invite);
  return redirectTo(`/connect?${params}`);
}

/**
 * Enforces the byte limit while reading, even without a truthful
 * Content-Length. Takes a request's body, or an upstream response's.
 */
export async function readTextBounded(req: Pick<Request, "headers" | "body">, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) {
    void req.body?.cancel().catch(() => {});
    throw new HttpError(413, `body over ${maxBytes} bytes`);
  }
  if (!req.body) return "";

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new HttpError(413, `body over ${maxBytes} bytes`);
      chunks.push(value);
    }
    // Decode once so a UTF-8 character split across chunks stays intact.
    return new TextDecoder().decode(Buffer.concat(chunks, size));
  } catch (error) {
    // Refuse promptly even if cancellation hangs or rejects; preserve the error.
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Reads a JSON body no larger than `maxBytes`. */
export async function readJsonBounded(req: NextRequest, maxBytes: number): Promise<unknown> {
  const text = await readTextBounded(req, maxBytes);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "malformed JSON");
  }
}

/** Every form in the app is a few short fields; nothing legitimate comes near this. */
export const FORM_MAX_BYTES = 16 * 1024;

/**
 * Reads a url-encoded form no larger than `maxBytes`. The app's forms carry
 * no files, so url-encoding is the only shape accepted.
 */
export async function readFormBounded(req: NextRequest, maxBytes = FORM_MAX_BYTES): Promise<URLSearchParams> {
  return new URLSearchParams(await readTextBounded(req, maxBytes));
}

/** Turns an HttpError into its response and lets anything else propagate. */
export function toResponse(e: unknown): NextResponse | null {
  return e instanceof HttpError ? fail(e.status, e.message) : null;
}

type RouteContext = { params: Promise<Record<string, string>> };

/**
 * Wraps a route so its body can throw HttpError (from assertSameOrigin, the
 * bounded readers, requireAdmin, …) and the client gets the matching status.
 * Anything that is not an HttpError propagates as a 500, which is right: it
 * is a bug, not a request problem.
 */
export function handler<Ctx extends RouteContext = RouteContext>(
  fn: (req: NextRequest, ctx: Ctx) => Promise<NextResponse>,
): (req: NextRequest, ctx: Ctx) => Promise<NextResponse> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (e) {
      const res = toResponse(e);
      if (!res) throw e;
      return res;
    }
  };
}
