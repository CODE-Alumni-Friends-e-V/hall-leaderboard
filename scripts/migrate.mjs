#!/usr/bin/env node
/**
 * Runs db/migrations/*.sql in filename order against DATABASE_URL, one
 * connection, printing each file. This is the fresh/disposable database
 * bootstrap path. On a populated production database, apply only outstanding
 * reviewed SQL files: schema replay tests do not prove historical data
 * migrations should be reapplied. 0001 assumes the pre-history
 * schema and is skipped on a database that was created with `db:push`.
 *
 *   npm run db:migrate            # localhost only
 *   npm run db:migrate -- --yes   # required for any other host
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { sslOptionsFor } from "../db/ssl.mjs";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const host = new URL(url).hostname;
const local = host === "localhost" || host === "127.0.0.1";
if (!local && !process.argv.includes("--yes")) {
  console.error(`Refusing to migrate ${host} without --yes`);
  process.exit(1);
}
console.log(`Migrating ${host}`);

const dir = join(process.cwd(), "db", "migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
// Idempotent guards raise NOTICEs on a database that is already past them; those are not news.
const sql = postgres(url, { max: 1, ssl: sslOptionsFor(url, process.env.DATABASE_SSL_CA), onnotice: () => {} });

try {
  const [{ exists }] = await sql`select to_regclass('public.identities') is not null as exists`;
  for (const file of files) {
    if (file.startsWith("0001") && exists) {
      console.log(`skip    ${file} (schema already past it)`);
      continue;
    }
    process.stdout.write(`apply   ${file} … `);
    await sql.unsafe(readFileSync(join(dir, file), "utf8"));
    console.log("ok");
  }
} finally {
  await sql.end();
}
