interface SyncConfig {
  APP_URL: string;
  CRON_SECRET: string;
}

interface SyncCounts {
  synced: number;
  withErrors: number;
}

/** The daily full sync at 05:30 UTC: 07:30 Berlin in summer, 06:30 in winter. Must match a cron in wrangler.jsonc. */
export const DAILY_CRON = "30 5 * * *";
/** Every 15 minutes: only what is due (lib/sync.ts syncDue). Must match a cron in wrangler.jsonc. */
export const DUE_CRON = "*/15 * * * *";

/** A scheduled invocation must fail when the HTTP call or any connection failed. */
export async function runScheduledSync(
  fetchSync: (request: Request) => Promise<Response>,
  config: SyncConfig,
  path = "/api/sync",
): Promise<SyncCounts> {
  if (!config.APP_URL || !config.CRON_SECRET?.trim()) {
    throw new Error("Scheduled sync requires APP_URL and CRON_SECRET");
  }
  const origin = new URL(config.APP_URL);
  if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error("Scheduled sync requires an HTTP(S) APP_URL without credentials");
  }
  const response = await fetchSync(new Request(new URL(path, origin), {
    headers: { authorization: `Bearer ${config.CRON_SECRET}` },
  }));
  if (!response.ok) throw new Error(`Scheduled sync returned HTTP ${response.status}`);

  const body: unknown = await response.json();
  if (!isSyncCounts(body)) throw new Error("Scheduled sync returned invalid counts");
  if (body.withErrors > 0) {
    throw new Error(`Scheduled sync failed for ${body.withErrors} of ${body.synced} connections`);
  }
  // Do not retain/log provider response text or credentials at this boundary.
  return { synced: body.synced, withErrors: body.withErrors };
}

function isSyncCounts(value: unknown): value is SyncCounts {
  return typeof value === "object" && value !== null &&
    "synced" in value && typeof value.synced === "number" &&
    Number.isSafeInteger(value.synced) && value.synced >= 0 &&
    "withErrors" in value && typeof value.withErrors === "number" &&
    Number.isSafeInteger(value.withErrors) && value.withErrors >= 0 &&
    value.withErrors <= value.synced;
}
