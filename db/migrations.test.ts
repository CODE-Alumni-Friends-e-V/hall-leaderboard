import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTestDbWithClient } from "@/test/db";

/**
 * The SQL migrations are the production path and must be safe to re-run on a
 * database that already matches `db/schema.ts`. 0001 assumes the pre-history
 * schema (legacy `google_user_id not null`) and is skipped; every later file
 * guards with `if not exists` and must leave the pushed schema unchanged.
 */
const MIGRATIONS_DIR = join(process.cwd(), "db", "migrations");
const files = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith(".sql") && !f.startsWith("0001"))
  .sort();

async function columns(client: { query: (q: string) => Promise<{ rows: unknown[] }> }) {
  const { rows } = await client.query(
    `select table_name, column_name, data_type, is_nullable
       from information_schema.columns
      where table_schema = 'public'
      order by table_name, column_name`,
  );
  return rows;
}

describe("db/migrations", () => {
  it("re-run on an up-to-date schema without changing it", async () => {
    const { client } = await makeTestDbWithClient();
    const before = await columns(client);
    for (const file of files) {
      await client.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    }
    const after = await columns(client);
    expect(after).toEqual(before);
    expect(files.length).toBeGreaterThanOrEqual(4);
  }, 30_000); // PGlite boots a second database here; slow on a loaded CI runner
});
