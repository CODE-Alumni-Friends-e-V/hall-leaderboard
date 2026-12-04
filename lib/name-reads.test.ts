import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Other members' names reach a page only through
 * getLeaderboardData, which keeps first names. These are the files that
 * read the users table directly, each for a reason that keeps full names
 * away from other people. A new one fails here: before adding it, make
 * sure it shows a name only to its owner or to admins, or goes through
 * publicNames in lib/names.ts.
 */
const READERS: Record<string, string> = {
  "app/connect/page.tsx": "the viewer's own name",
  "app/layout.tsx": "the viewer's own initial, nothing more",
  "app/me/page.tsx": "the viewer's own row",
  "lib/accounts.ts": "sign-up, merges and deletes; returns no names to pages",
  "lib/admin.ts": "admin tools",
  "lib/leaderboards.ts": "the board data, renamed by withPublicNames",
  "lib/members.ts": "the member's own name and avatar writes; reads no names",
  "lib/sync.ts": "sync jobs; no names leave it",
};

/** Any use of the users table: the query builder, joins, the relational API, a direct import, raw SQL. */
const READS = [
  /\bschema\.users\b/,
  /\bquery\.users\b/,
  /import\s*(type\s*)?\{[^}]*\busers\b[^}]*\}\s*from\s*["']@\/db\/schema["']/,
  /sql`[^`]*\b(users|display_name)\b/,
];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("who reads members' names", () => {
  it("is only the reviewed files", () => {
    const files = [...["app", "components", "lib"].flatMap(sources), "worker.ts", "middleware.ts"];
    const readers = files.filter((path) => READS.some((read) => read.test(readFileSync(path, "utf8"))));
    expect(readers.sort()).toEqual(Object.keys(READERS).sort());
  });
});
