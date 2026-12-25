import { openAsBlob } from "node:fs";
import { createRequire } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";
import { emptyCluster } from "./db-cluster";

/**
 * A real Postgres (PGlite, WASM) with the current `db/schema.ts` pushed into
 * it. Each call is a fresh, isolated database, started from a copy of an
 * empty one (see test/db-cluster.ts); tests inject it with
 *
 *   const holder = vi.hoisted(() => ({ db: null as unknown }));
 *   vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
 *   beforeAll(async () => { holder.db = await makeTestDb(); });
 *
 * `drizzle-kit/api` is loaded through its CommonJS entry: the ESM build
 * shims `require` in a way that throws under any ESM loader, Vitest included.
 * The hand-written SQL migrations stay the production path.
 */
const require = createRequire(import.meta.url);
const { pushSchema } = require("drizzle-kit/api") as typeof import("drizzle-kit/api");

export type TestDb = ReturnType<typeof drizzle<typeof schema>>;

/** The database plus its raw client, for tests that run SQL files. */
export async function makeTestDbWithClient(): Promise<{ db: TestDb; client: PGlite }> {
  const client = new PGlite({ loadDataDir: await openAsBlob(emptyCluster) });
  const db = drizzle(client, { schema });
  // drizzle-kit types its parameter as a schema-less PgDatabase; the PGlite
  // instance is one at runtime, so the cast only bridges the generic.
  const { apply } = await pushSchema(schema, db as unknown as Parameters<typeof pushSchema>[1]);
  await apply();
  return { db, client };
}

export async function makeTestDb(): Promise<TestDb> {
  return (await makeTestDbWithClient()).db;
}
