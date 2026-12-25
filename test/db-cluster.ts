import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * A copy of a brand-new, empty PGlite cluster. Running `initdb` is most of a
 * test database's start and gives the same result every time, so test/db.ts
 * loads this copy instead.
 * It holds no tables and no rows; each test database still gets the current
 * `db/schema.ts` pushed into it. Only the PGlite version decides its content,
 * so that is the file's name, and `npm ci` clears it with node_modules.
 */
const pglite = createRequire(import.meta.url).resolve("@electric-sql/pglite"); // <package>/dist/index.cjs
const { version } = JSON.parse(readFileSync(join(dirname(pglite), "..", "package.json"), "utf8")) as { version: string };
export const emptyCluster = join(process.cwd(), "node_modules", ".cache", `pglite-${version}-empty.tar`);

/** Vitest global setup: makes the copy once, before any test file starts. */
export default async function setup() {
  if (existsSync(emptyCluster)) return;
  const client = new PGlite();
  const dump = await client.dumpDataDir("none");
  await client.close();
  await mkdir(dirname(emptyCluster), { recursive: true });
  // Renamed into place, so a parallel or interrupted run never leaves half a file.
  const partial = `${emptyCluster}.${process.pid}`;
  await writeFile(partial, Buffer.from(await dump.arrayBuffer()));
  await rename(partial, emptyCluster);
}
