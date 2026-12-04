/**
 * Keeps the Cloudflare account inside what Workers Paid includes, so the bill
 * stays at the flat $5.
 *
 * Cloudflare has no spending cap, so this is ours. It reads the account's
 * Workers usage for the current billing month from Cloudflare's analytics
 * (every Worker on the account counts, not only this one) and answers:
 *
 *   ok       everything runs
 *   economy  from 80% of either allowance: WHOOP strain polling stops;
 *            webhooks and the daily full sync keep the boards current
 *   paused   from 95%: the leaderboard answers every request with a short
 *            "back on <date>" page and syncs nothing until the month turns
 *
 * A paused request still counts as a request and costs about a millisecond of
 * CPU, so this is a ceiling in practice rather than a guarantee.
 *
 * It needs CF_USAGE_TOKEN, a Cloudflare API token with Account Analytics:
 * Read, and CF_ACCOUNT_ID. Without them, or when the analytics call fails,
 * the state stays where it was ("ok" at first): a broken meter must never
 * take the site down.
 */

/** What Workers Paid includes per billing month. */
export const INCLUDED = { requests: 10_000_000, cpuMs: 30_000_000 } as const;
export const THRESHOLDS = { economy: 0.8, paused: 0.95 } as const;

export type UsageState = "ok" | "economy" | "paused";

export interface UsageEnv {
  CF_USAGE_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  /** Day of the month (1–28) the Workers Paid billing period starts; 1 if unset. */
  BILLING_DAY?: string;
}

export interface Usage {
  requests: number;
  cpuMs: number;
  periodStart: Date;
  periodEnd: Date;
}

/** The billing month containing `now`: from `day` of one month to the same day of the next, UTC. */
export function billingPeriod(now: Date, day = 1): { start: Date; end: Date } {
  const d = Math.min(28, Math.max(1, Math.floor(day) || 1));
  let start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), d));
  if (start > now) start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, d));
  return { start, end: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, d)) };
}

/** Cloudflare answers at most a week per range, so a month is read in pieces just under that. */
const CHUNK_MS = 7 * 24 * 3_600_000 - 3_600_000;

export function chunks(start: Date, end: Date): [Date, Date][] {
  const out: [Date, Date][] = [];
  for (let t = start.getTime(); t < end.getTime(); t += CHUNK_MS) {
    out.push([new Date(t), new Date(Math.min(t + CHUNK_MS, end.getTime()))]);
  }
  return out;
}

/** The larger of the two shares decides: running out of either one starts the meter. */
export function stateOf(usage: Pick<Usage, "requests" | "cpuMs">): UsageState {
  const share = Math.max(usage.requests / INCLUDED.requests, usage.cpuMs / INCLUDED.cpuMs);
  if (share >= THRESHOLDS.paused) return "paused";
  if (share >= THRESHOLDS.economy) return "economy";
  return "ok";
}

interface GraphQlBody {
  data?: { viewer?: { accounts?: Record<string, { sum?: { requests?: number; cpuTimeUs?: number } }[]>[] } };
  errors?: { message: string }[] | null;
}

/** The account's Workers requests and CPU so far this billing month, in one GraphQL call. */
export async function fetchUsage(env: UsageEnv, now = new Date(), fetchImpl: typeof fetch = fetch): Promise<Usage> {
  const token = env.CF_USAGE_TOKEN?.trim();
  const account = env.CF_ACCOUNT_ID?.trim();
  if (!token || !account) throw new Error("CF_USAGE_TOKEN and CF_ACCOUNT_ID are required");
  const { start, end } = billingPeriod(now, Number(env.BILLING_DAY ?? 1));
  const ranges = chunks(start, now);
  // The ranges are ISO strings this code produced, never input.
  const fields = ranges
    .map(([from, to], i) =>
      `c${i}: workersInvocationsAdaptive(limit: 1, filter: { datetime_geq: "${from.toISOString()}", datetime_lt: "${to.toISOString()}" }) { sum { requests cpuTimeUs } }`)
    .join("\n");
  const res = await fetchImpl("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      query: `query($account: String!) { viewer { accounts(filter: { accountTag: $account }) { ${fields} } } }`,
      variables: { account },
    }),
    // Not lib/http's upstreamSignal: worker.ts imports this file, and lib/http would drag Next into it.
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Cloudflare analytics returned HTTP ${res.status}`);
  const body = (await res.json()) as GraphQlBody;
  if (body.errors?.length) throw new Error(`Cloudflare analytics: ${body.errors[0].message}`);
  const sums = body.data?.viewer?.accounts?.[0];
  if (!sums) throw new Error("Cloudflare analytics returned no account");
  let requests = 0;
  let cpuUs = 0;
  ranges.forEach((_, i) => {
    for (const row of sums[`c${i}`] ?? []) {
      requests += row.sum?.requests ?? 0;
      cpuUs += row.sum?.cpuTimeUs ?? 0;
    }
  });
  return { requests, cpuMs: cpuUs / 1000, periodStart: start, periodEnd: end };
}

/** How often one isolate asks Cloudflare again. */
export const CHECK_EVERY_MS = 10 * 60_000;

let known: { state: UsageState; resumesAt: Date | null; checkedAt: number } | null = null;
let inFlight: Promise<void> | null = null;

/** The last answer, without waiting; "ok" until the first check lands. */
export function knownUsage(): { state: UsageState; resumesAt: Date | null } {
  return known ?? { state: "ok", resumesAt: null };
}

/**
 * Asks Cloudflare again when the last answer is older than CHECK_EVERY_MS.
 * One check per isolate at a time; returns it so a caller can wait or hand
 * it to waitUntil, or null when nothing needs doing.
 */
export function refreshUsage(env: UsageEnv, now = new Date(), fetchImpl: typeof fetch = fetch): Promise<void> | null {
  if (!env.CF_USAGE_TOKEN?.trim() || !env.CF_ACCOUNT_ID?.trim()) return null;
  if (known && now.getTime() - known.checkedAt < CHECK_EVERY_MS) return null;
  if (inFlight) return inFlight;
  inFlight = fetchUsage(env, now, fetchImpl)
    .then((usage) => {
      const state = stateOf(usage);
      if (state !== (known?.state ?? "ok")) {
        // eslint-disable-next-line no-console -- deliberate log line: the state changed
        console.log(JSON.stringify({ usage: state, requests: usage.requests, cpuMs: Math.round(usage.cpuMs) }));
      }
      known = { state, resumesAt: usage.periodEnd, checkedAt: now.getTime() };
    })
    .catch((e) => {
      console.error("Usage check failed; keeping the last state:", e instanceof Error ? e.message : e);
      known = { ...knownUsage(), checkedAt: now.getTime() };
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** The state after any due check: for the cron, which can afford to wait. */
export async function usageState(env: UsageEnv, now = new Date(), fetchImpl: typeof fetch = fetch): Promise<UsageState> {
  await refreshUsage(env, now, fetchImpl);
  return knownUsage().state;
}

/** For tests: forget the isolate's last answer. */
export function forgetUsage(): void {
  known = null;
  inFlight = null;
}

/** The whole response while paused: a few hundred bytes, no app, no database. */
export function pausedResponse(resumesAt: Date | null, now = new Date()): Response {
  const when = resumesAt
    ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "Europe/Berlin" }).format(resumesAt)
    : "the start of next month";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Leaderboard</title></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#000;color:#fff;font:17px/1.5 system-ui,sans-serif;text-align:center"><main><h1 style="margin:0 0 8px;font-size:28px">Back on ${when}</h1><p style="margin:0;color:#ffffff99">The leaderboard has used this month's allowance and is taking a break.</p></main></body></html>`;
  const headers: Record<string, string> = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    "x-robots-tag": "noindex, nofollow",
  };
  if (resumesAt) headers["retry-after"] = String(Math.max(60, Math.ceil((resumesAt.getTime() - now.getTime()) / 1000)));
  return new Response(html, { status: 503, headers });
}
