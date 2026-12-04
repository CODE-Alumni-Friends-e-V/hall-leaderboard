import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTestDbWithClient } from "@/test/db";

const migration = readFileSync(join(process.cwd(), "db/migrations/20260921133425_revocable_sessions.sql"), "utf8");

describe("private session migration", () => {
  it("is repeatable, revokes Data API access, preserves active rows, and cascades member deletion", async () => {
    const { client } = await makeTestDbWithClient();
    try {
      await client.exec(`
        create role anon;
        create role authenticated;
        grant usage on schema public to anon, authenticated;
        grant all on sessions to anon, authenticated;
        insert into users(id, display_name) values ('u1', 'Ada');
        insert into sessions(id, user_id, expires_at) values ('opaque', 'u1', now() + interval '1 day');
      `);
      await client.exec(migration);
      await client.exec(migration);
      const { rows } = await client.query(`select
        (select relrowsecurity from pg_class where oid = 'sessions'::regclass) as rls,
        has_table_privilege('anon', 'sessions', 'select') as anon_select,
        has_table_privilege('authenticated', 'sessions', 'select') as authenticated_select,
        has_table_privilege('authenticated', 'sessions', 'insert') as authenticated_insert,
        (select count(*)::int from sessions) as session_count`);
      expect(rows).toEqual([{ rls: true, anon_select: false, authenticated_select: false, authenticated_insert: false, session_count: 1 }]);
      await client.exec("delete from users where id = 'u1'");
      expect((await client.query("select * from sessions")).rows).toEqual([]);
    } finally {
      await client.close();
    }
  });
});
