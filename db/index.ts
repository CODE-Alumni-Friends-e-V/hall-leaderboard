import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { after } from "next/server";
import * as schema from "./schema";
import { cloudflareRequest, hyperdriveUrl } from "./binding";
import { sslOptionsFor } from "./ssl.mjs";

export { databaseConfigured } from "./binding";
export { sslOptionsFor } from "./ssl.mjs";

/** What `db()` will open: the URL and the client options, decided once per call. */
export function connectionFor(envUrl: string | undefined, ca?: string | null) {
  if (!envUrl?.trim()) throw new Error("No database: set DATABASE_URL");
  return {
    url: envUrl,
    options: {
      max: 1,
      // Supabase's transaction pooler does not support prepared statements.
      prepare: false,
      fetch_types: false,
      connect_timeout: 10,
      idle_timeout: 20,
      ssl: sslOptionsFor(envUrl, ca),
    } as const,
  };
}

type Db = ReturnType<typeof drizzle<typeof schema>>;

// Outside Workers, one lazy client per process, so `next build` never needs
// DATABASE_URL and a Node server does not reconnect per request.
let processDb: Db | null = null;
const requestDbs = new WeakMap<object, Db>();
// Next reloads modules during development. Keep the local pool across those
// reloads, otherwise each edit leaves another live session in the DB pooler.
const devGlobal = globalThis as typeof globalThis & { friendsLeaderboardDb?: Db };

/**
 * Workers cannot share TCP sockets across requests. Reuse a single client
 * within this request, then close it after the response finishes streaming.
 */
export function db(): Db {
  const request = cloudflareRequest();
  if (request) {
    const existing = requestDbs.get(request);
    if (existing) return existing;
    // Origin TLS belongs to Hyperdrive (verify-full with the Supabase CA).
    // Its generated endpoint is the Workers-local proxy, not the origin.
    const client = postgres(hyperdriveUrl(request.env), {
      max: 1,
      prepare: true,
      fetch_types: false,
      connect_timeout: 10,
      idle_timeout: 20,
    });
    const requestDb = drizzle(client, { schema });
    after(async () => {
      requestDbs.delete(request);
      await client.end({ timeout: 5 });
    });
    requestDbs.set(request, requestDb);
    return requestDb;
  }
  if (process.env.NODE_ENV === "development" && devGlobal.friendsLeaderboardDb) {
    return devGlobal.friendsLeaderboardDb;
  }
  if (!processDb) {
    const { url, options } = connectionFor(process.env.DATABASE_URL, process.env.DATABASE_SSL_CA);
    processDb = drizzle(postgres(url, options), { schema });
    if (process.env.NODE_ENV === "development") devGlobal.friendsLeaderboardDb = processDb;
  }
  return processDb;
}

export { schema };
