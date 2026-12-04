import { and, eq, getTableColumns, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { METRIC_COLUMNS, type MetricColumn } from "@/db/metrics";
import type { DailyMetricRow, OauthTokenRow, Source, User } from "@/db/schema";
import { mapWithConcurrency } from "./async";
import { civilHour, lastNDates, todayIso } from "./clock";
import { decrypt, decryptDetailed, encrypt } from "./crypto";
import * as google from "./google";
import { clearMemo } from "./memo";
import { fetchGoogleDaily } from "./providers/google";
import { fetchWhoopDaily } from "./providers/whoop";
import type { PartialMetrics, ProviderFetch } from "./providers/types";
import * as whoop from "./whoop";

/**
 * Devices sync late. Google's rollup calls are range queries and WHOOP pages
 * in 25s, so a week costs the same as three days and catches a watch that
 * only reached its phone on Thursday.
 */
export const SYNC_DAYS = 7;

/** Members in flight at once; see lib/async.ts for why four. */
export const SYNC_CONCURRENCY = 4;

/** How long a claimed connection stays claimed if the run never reports back. */
export const LEASE_MINUTES = 2;

/**
 * Full-pull cadence per provider, in minutes, per member. Fitbit has no push,
 * so it is polled: someone who wakes at 09:00 has no sleep data when an early-morning
 * job looks. WHOOP pushes sleep, recovery and workouts by webhook and is
 * pulled the moment one arrives, so a full WHOOP pull is only repeated while
 * tonight's sleep is missing (a webhook that never came). WHOOP sends nothing
 * for strain, so once the night is in, the day's strain is polled on its own
 * (`whoopStrainMinutes`).
 */
export const CADENCE_MINUTES = {
  google: 20,
  whoopAwaitingNight: 30,
} as const;

/**
 * Polls run from 06:00 to midnight, Berlin time. Overnight nothing moves; a
 * webhook still pulls at once, and the daily full sync (05:30 UTC) is the morning backstop.
 */
export const ACTIVE_HOURS = { from: 6, to: 24 } as const;

/**
 * A scheduled run lands a few seconds after the last one finished, so a
 * connection is due this much early. Without it a 15-minute cadence on a
 * 15-minute cron would wait for every second tick.
 */
const DUE_SLACK_MS = 60_000;

/**
 * WHOOP allows an app 100 requests a minute and 10,000 a day. Strain polling
 * may use half the day; webhook pulls, the morning sync and token refreshes
 * share the rest. A strain poll reads cycles and sleep (which dates the
 * cycle) and refreshes the token about every fourth time; a full pull also
 * reads recovery.
 */
export const WHOOP_LIMITS = { perMinute: 100, perDay: 10_000 } as const;
const CALLS_PER_STRAIN_POLL = 2.5;
const CALLS_PER_FULL_PULL = 4;
const STRAIN_POLL_SHARE = 0.5;

/** The fastest strain poll, one per 15-minute cron tick. */
export const STRAIN_POLL_MINUTES = 15;

/**
 * Minutes between strain polls per WHOOP member: every 15 minutes up to
 * about 27 WHOOP members, then slower, so the whole app stays inside
 * WHOOP's daily limit however many join.
 */
export function whoopStrainMinutes(whoopMembers: number): number {
  const activeMinutes = (ACTIVE_HOURS.to - ACTIVE_HOURS.from) * 60;
  const budget = WHOOP_LIMITS.perDay * STRAIN_POLL_SHARE;
  return Math.max(STRAIN_POLL_MINUTES, Math.ceil((whoopMembers * CALLS_PER_STRAIN_POLL * activeMinutes) / budget));
}

/**
 * WHOOP connections one run may pull, oldest first, so members who fell due
 * together spread over the next runs instead of bursting past the
 * per-minute limit.
 */
export const WHOOP_PULLS_PER_RUN = Math.floor((WHOOP_LIMITS.perMinute * 0.8) / CALLS_PER_FULL_PULL);

/** A full pull of every metric and the last week, or just today's WHOOP strain. */
export type SyncMode = "full" | "strain";

/** What a strain poll reads: cycles for the strain, sleep to date the cycle. */
const STRAIN_SCOPES = [whoop.SCOPE.cycles, whoop.SCOPE.sleep];

export interface SyncResult {
  userId: string;
  source: Source;
  updatedDates: string[];
  errors: string[];
}

export interface Connection {
  user: User;
  token: OauthTokenRow;
}

const FETCHERS: Partial<Record<Source, ProviderFetch>> = {
  google: fetchGoogleDaily,
  whoop: fetchWhoopDaily,
  // apple is push-only: data arrives at /api/ingest/apple and calls writeMetrics().
};

/**
 * Returns a fresh access token, refreshing (and persisting) if near expiry.
 *
 * WHOOP rotates the refresh token on every refresh and invalidates the old one
 * immediately, so the new one is written BEFORE the access token is handed
 * out, and only if the stored refresh token is still the one this call used:
 * a second run that refreshed first has already stored the live token, and
 * overwriting it with ours would kill the connection. In that case the other
 * run's access token is used, or the sync gives up for now.
 */
async function validAccessToken(token: OauthTokenRow): Promise<string> {
  const expiresAt = token.tokenExpiresAt?.getTime() ?? 0;
  if (token.accessToken && expiresAt > Date.now() + 5 * 60_000) {
    return decrypt(token.accessToken);
  }

  const refreshed =
    token.provider === "whoop"
      ? await whoop.refreshAccessToken(decrypt(token.refreshToken))
      : await google.refreshAccessToken(decrypt(token.refreshToken));

  const update: Partial<OauthTokenRow> = {
    accessToken: encrypt(refreshed.access_token),
    tokenExpiresAt: new Date(Date.now() + refreshed.expires_in * 1000),
  };
  // Google rotates occasionally; WHOOP always (and its client throws if absent).
  if (refreshed.refresh_token) update.refreshToken = encrypt(refreshed.refresh_token);

  const won = await db()
    .update(schema.oauthTokens)
    .set(update)
    .where(
      and(
        eq(schema.oauthTokens.userId, token.userId),
        eq(schema.oauthTokens.provider, token.provider),
        eq(schema.oauthTokens.refreshToken, token.refreshToken),
      ),
    )
    .returning({ userId: schema.oauthTokens.userId });
  if (won.length > 0) return refreshed.access_token;

  const [current] = await db()
    .select()
    .from(schema.oauthTokens)
    .where(and(eq(schema.oauthTokens.userId, token.userId), eq(schema.oauthTokens.provider, token.provider)));
  if (current?.accessToken && (current.tokenExpiresAt?.getTime() ?? 0) > Date.now()) {
    return decrypt(current.accessToken);
  }
  throw new Error("token refresh lost a race with another sync; will retry next run");
}

const DB_COLUMNS = getTableColumns(schema.dailyMetrics);

/** `excluded.<col>` for every metric column plus synced_at, generated from the one list. */
const UPSERT_SET = Object.fromEntries(
  [...METRIC_COLUMNS, "syncedAt" as const].map((c) => [c, sql`excluded.${sql.identifier(DB_COLUMNS[c].name)}`]),
) as Record<MetricColumn | "syncedAt", SQL>;

/**
 * Merges fresh metrics into `daily_metrics` for one (user, source), in one
 * statement however many days.
 *
 * Merging with the existing row means a metric that failed this run never nulls
 * out previously synced data. Rows are keyed by source, so two devices never
 * overwrite each other — `lib/resolve.ts` decides which one wins at read time.
 */
export async function writeMetrics(
  userId: string,
  source: Source,
  perDate: Map<string, PartialMetrics>,
  dates: string[],
): Promise<string[]> {
  if (perDate.size === 0) return [];

  const existing = await db()
    .select()
    .from(schema.dailyMetrics)
    .where(
      and(
        eq(schema.dailyMetrics.userId, userId),
        eq(schema.dailyMetrics.source, source),
        inArray(schema.dailyMetrics.date, dates),
      ),
    );
  const existingByDate = new Map(existing.map((r) => [r.date, r]));

  const syncedAt = new Date();
  const rows = [...perDate].map(([date, fresh]) => {
    const prev = existingByDate.get(date);
    const metrics = Object.fromEntries(
      METRIC_COLUMNS.map((c) => [c, fresh[c] ?? prev?.[c] ?? null]),
    ) as Pick<DailyMetricRow, MetricColumn>;
    return { userId, date, source, ...metrics, syncedAt };
  });

  await db()
    .insert(schema.dailyMetrics)
    .values(rows)
    .onConflictDoUpdate({
      target: [schema.dailyMetrics.userId, schema.dailyMetrics.date, schema.dailyMetrics.source],
      set: UPSERT_SET,
    });
  clearMemo();
  return rows.map((r) => r.date);
}

/** Writes the outcome of an attempt on the token row and releases the lease. */
async function recordAttempt(token: OauthTokenRow, errors: string[]): Promise<void> {
  try {
    await db()
      .update(schema.oauthTokens)
      .set({
        lastSyncAt: new Date(),
        lastSyncError: errors.length ? errors.join("; ").slice(0, 500) : null,
        syncLeaseUntil: null,
      })
      .where(and(eq(schema.oauthTokens.userId, token.userId), eq(schema.oauthTokens.provider, token.provider)));
  } catch (e) {
    console.error(`Could not record sync attempt for ${token.provider}/${token.userId}:`, e);
  }
}

/**
 * After a secret rotation, rewrites a connection's tokens under the current
 * secret. Google rotates its refresh token rarely, so without this a row
 * could stay under the old secret forever and die the day
 * AUTH_SECRET_PREVIOUS is removed. Conditional on the stored ciphertext, so
 * a concurrent refresh is never overwritten; a row that cannot be read at
 * all is returned untouched for validAccessToken to report.
 */
export async function rewrapStaleTokens(token: OauthTokenRow): Promise<OauthTokenRow> {
  let refresh: { plain: string; current: boolean };
  let access: { plain: string; current: boolean } | null;
  try {
    refresh = decryptDetailed(token.refreshToken);
    access = token.accessToken ? decryptDetailed(token.accessToken) : null;
  } catch {
    return token;
  }
  if (refresh.current && (access?.current ?? true)) return token;
  const [updated] = await db()
    .update(schema.oauthTokens)
    .set({ refreshToken: encrypt(refresh.plain), accessToken: access ? encrypt(access.plain) : null })
    .where(
      and(
        eq(schema.oauthTokens.userId, token.userId),
        eq(schema.oauthTokens.provider, token.provider),
        eq(schema.oauthTokens.refreshToken, token.refreshToken),
      ),
    )
    .returning();
  return updated ?? token;
}

/**
 * Pulls one connected provider for one member. Never throws: every failure
 * lands in `errors` and on the token row, so a batch of a hundred members is
 * a hundred results however many of them had a bad day.
 */
export async function syncUser(user: User, token: OauthTokenRow, mode: SyncMode = "full"): Promise<SyncResult> {
  const source = token.provider;
  const result: SyncResult = { userId: user.id, source, updatedDates: [], errors: [] };
  const fetcher = FETCHERS[source];
  if (!fetcher) {
    result.errors.push(`no fetcher for ${source}`);
    return result;
  }
  // A strain poll reads yesterday and today only; an empty grant list means
  // "everything" to the providers, so it is spelled out here.
  const strain = mode === "strain" && source === "whoop";
  const scopes = strain
    ? STRAIN_SCOPES.filter((s) => token.grantedScopes.length === 0 || token.grantedScopes.includes(s))
    : token.grantedScopes;
  if (strain && scopes.length === 0) {
    await recordAttempt(token, []); // nothing to read; release the claim and wait out the cadence
    return result;
  }
  try {
    const dates = lastNDates(strain ? 2 : SYNC_DAYS);
    token = await rewrapStaleTokens(token);
    const accessToken = await validAccessToken(token);
    const { perDate, errors } = await fetcher(accessToken, scopes, dates);
    result.updatedDates = await writeMetrics(user.id, source, perDate, dates);
    result.errors.push(...errors);
  } catch (e) {
    result.errors.push(e instanceof Error ? e.message : String(e));
  }
  await recordAttempt(token, result.errors);
  return result;
}

/**
 * What a connection is due, if anything. A webhook flag jumps the queue at
 * any hour; everything else waits for ACTIVE_HOURS. A connection never tried
 * is due; Apple is push-only and never due. A WHOOP member whose night is in
 * gets strain polls, and only when the caller allows them.
 */
export function syncModeFor(
  token: Pick<OauthTokenRow, "provider" | "syncRequestedAt" | "lastSyncAt">,
  opts: { hasTonight: boolean; strainMinutes: number | null; now?: Date },
): SyncMode | null {
  if (token.provider === "apple") return null;
  if (token.syncRequestedAt) return "full";
  const now = opts.now ?? new Date();
  const hour = civilHour(now);
  if (hour < ACTIVE_HOURS.from || hour >= ACTIVE_HOURS.to) return null;
  const elapsed = now.getTime() - (token.lastSyncAt?.getTime() ?? 0) + DUE_SLACK_MS;
  const due = (minutes: number) => elapsed >= minutes * 60_000;
  if (token.provider === "google") return due(CADENCE_MINUTES.google) ? "full" : null;
  if (!opts.hasTonight) return due(CADENCE_MINUTES.whoopAwaitingNight) ? "full" : null;
  return opts.strainMinutes != null && due(opts.strainMinutes) ? "strain" : null;
}

/**
 * Claims connections for this run with one conditional update and returns
 * only the ones it won. Two overlapping runs cannot both get the same row:
 * the second sees the first's lease and skips it. The webhook flag is cleared
 * in the same statement, so a webhook that arrives during the sync raises it
 * again for the next run rather than being lost.
 */
export async function claimConnections(
  keys: { userId: string; provider: Source }[],
  now = new Date(),
): Promise<Connection[]> {
  if (keys.length === 0) return [];
  const claimed = await db()
    .update(schema.oauthTokens)
    .set({ syncLeaseUntil: new Date(now.getTime() + LEASE_MINUTES * 60_000), syncRequestedAt: null })
    .where(
      and(
        or(...keys.map((k) => and(eq(schema.oauthTokens.userId, k.userId), eq(schema.oauthTokens.provider, k.provider)))),
        or(isNull(schema.oauthTokens.syncLeaseUntil), lt(schema.oauthTokens.syncLeaseUntil, now)),
      ),
    )
    .returning();
  if (claimed.length === 0) return [];

  const users = await db()
    .select()
    .from(schema.users)
    .where(inArray(schema.users.id, [...new Set(claimed.map((t) => t.userId))]));
  const byId = new Map(users.map((u) => [u.id, u]));
  return claimed.flatMap((token) => {
    const user = byId.get(token.userId);
    return user ? [{ user, token }] : [];
  });
}

/** Claims what it can of `keys` and syncs the winners, a few at a time. */
async function syncClaimed(
  keys: { userId: string; provider: Source; mode?: SyncMode }[],
  now = new Date(),
): Promise<SyncResult[]> {
  const claimed = await claimConnections(keys, now);
  const modeOf = new Map(keys.map((k) => [`${k.userId}:${k.provider}`, k.mode ?? "full"]));
  return mapWithConcurrency(claimed, SYNC_CONCURRENCY, ({ user, token }) =>
    syncUser(user, token, modeOf.get(`${token.userId}:${token.provider}`)),
  );
}

/**
 * Pulls one connection now: a WHOOP webhook's member, straight after the
 * reply. If another run holds the connection, nothing happens here and the
 * webhook flag stays raised for the next run.
 */
export async function syncNow(userId: string, provider: Source): Promise<SyncResult[]> {
  return syncClaimed([{ userId, provider }]);
}

/**
 * Syncs every pull-based connection this run can claim. A member with two
 * devices yields two results. `only` limits the run to one provider.
 */
export async function syncAllUsers(only?: Source): Promise<SyncResult[]> {
  const keys = await db()
    .select({ userId: schema.oauthTokens.userId, provider: schema.oauthTokens.provider })
    .from(schema.oauthTokens)
    .where(only ? eq(schema.oauthTokens.provider, only) : undefined);
  return syncClaimed(keys);
}

/**
 * Syncs only the connections that are due by their own cadence, whatever
 * anyone else's freshness: the 15-minute cron and the nudge from open
 * screens both call this. Two queries to decide (the token rows and which
 * WHOOP members already have tonight's sleep), one to claim, then the work.
 * Nobody is pulled because someone else is stale. `strainPolling` is the
 * cron's alone, so open screens never add WHOOP calls on top of it.
 */
export async function syncDue(now = new Date(), opts: { strainPolling?: boolean } = {}): Promise<SyncResult[]> {
  const tokens = await db().select().from(schema.oauthTokens);
  if (tokens.length === 0) return [];

  const landed = await db()
    .select({ userId: schema.dailyMetrics.userId })
    .from(schema.dailyMetrics)
    .where(
      and(
        eq(schema.dailyMetrics.source, "whoop"),
        eq(schema.dailyMetrics.date, todayIso(now)),
        isNotNull(schema.dailyMetrics.sleepMinutes),
      ),
    );
  const hasTonight = new Set(landed.map((r) => r.userId));
  const strainMinutes = opts.strainPolling
    ? whoopStrainMinutes(tokens.filter((t) => t.provider === "whoop").length)
    : null;

  const due = tokens.flatMap((t) => {
    const mode = syncModeFor(t, { hasTonight: hasTonight.has(t.userId), strainMinutes, now });
    return mode ? [{ token: t, mode }] : [];
  });
  // Flagged first, then whoever waited longest; the rest wait for the next run.
  const whoopDue = due
    .filter((d) => d.token.provider === "whoop")
    .sort((a, b) =>
      Number(!a.token.syncRequestedAt) - Number(!b.token.syncRequestedAt) ||
      (a.token.lastSyncAt?.getTime() ?? 0) - (b.token.lastSyncAt?.getTime() ?? 0),
    )
    .slice(0, WHOOP_PULLS_PER_RUN);
  const picked = [...due.filter((d) => d.token.provider !== "whoop"), ...whoopDue];
  return syncClaimed(
    picked.map(({ token, mode }) => ({ userId: token.userId, provider: token.provider, mode })),
    now,
  );
}
