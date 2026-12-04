import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTestDbWithClient } from "@/test/db";

const migration = readFileSync(join(process.cwd(), "db/migrations/20261203120000_first_name.sql"), "utf8");

type Client = Awaited<ReturnType<typeof makeTestDbWithClient>>["client"];

/** The users table as before the migration: the schema push already has both columns. */
async function withoutFirstName(): Promise<{ client: Client; pushed: unknown[] }> {
  const { client } = await makeTestDbWithClient();
  const pushed = await userColumns(client);
  await client.exec("alter table users drop column first_name, drop column first_name_check");
  return { client, pushed };
}

const userColumns = async (client: Client) =>
  (await client.query(`select column_name, data_type, is_nullable, column_default
                         from information_schema.columns
                        where table_schema = 'public' and table_name = 'users'
                        order by column_name`)).rows;

const rows = async (client: Client) =>
  (await client.query("select id, first_name, first_name_check from users order by id")).rows;

/**
 * The migration adds the columns exactly as db/schema.ts
 * declares them, stores Google's given name where Supabase Auth has a usable
 * one, leaves everyone else's first name empty (the boards fall back to the
 * first word until a sign-in fills it), and flags the names that look family
 * name first. Re-running changes nothing.
 */
describe("first-name migration", () => {
  it("adds the columns as the schema declares them, backfills, flags, and is repeatable", async () => {
    const { client, pushed } = await withoutFirstName();
    try {
      await client.exec(`
        create schema auth;
        create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
        insert into auth.users values
          ('00000000-0000-0000-0000-000000000001', '{"given_name": "Anna", "family_name": "Kowalski"}'),
          ('00000000-0000-0000-0000-000000000002', '{"given_name": "Min-jun", "family_name": "Kim"}'),
          ('00000000-0000-0000-0000-000000000003', '{"given_name": "Maximilian"}'),
          ('00000000-0000-0000-0000-000000000004', '{"given_name": "Anna Lena", "family_name": "Schulz"}'),
          ('00000000-0000-0000-0000-000000000005', '{"given_name": "Jonas Weber"}'),
          ('00000000-0000-0000-0000-000000000006', '{"given_name": "明", "family_name": "王"}');
        insert into users (id, display_name, auth_id) values
          ('a-given', 'Anna Kowalski', '00000000-0000-0000-0000-000000000001'),
          ('b-family-first', 'Kim Min-jun', '00000000-0000-0000-0000-000000000002'),
          ('c-nickname', 'Maxi S.', '00000000-0000-0000-0000-000000000003'),
          ('d-two-word-given', 'Anna Lena Schulz', '00000000-0000-0000-0000-000000000004'),
          ('e-whole-name-given', 'Jonas Weber', '00000000-0000-0000-0000-000000000005'),
          ('f-one-letter', '王 明', '00000000-0000-0000-0000-000000000006');
        insert into users (id, display_name) values
          ('g-legacy', 'Jonas Weber'),
          ('h-cjk', '王小明'),
          ('i-caps', 'NGUYEN Van An'),
          ('j-surname-first', 'Nguyễn Văn An'),
          ('k-hungarian', 'Nagy Péter');
      `);
      await client.exec(migration);
      expect(await userColumns(client)).toEqual(pushed);
      await client.exec("update users set first_name = 'Lea', first_name_check = false where id = 'g-legacy'");
      const once = await rows(client);
      expect(once).toEqual([
        { id: "a-given", first_name: "Anna", first_name_check: false },
        { id: "b-family-first", first_name: "Min-jun", first_name_check: false },
        { id: "c-nickname", first_name: null, first_name_check: true },
        { id: "d-two-word-given", first_name: "Anna Lena", first_name_check: false },
        // A given-name field holding the whole name is not stored.
        { id: "e-whole-name-given", first_name: null, first_name_check: true },
        { id: "f-one-letter", first_name: "明", first_name_check: false },
        // Set after the first run, as a member would on /me: a re-run leaves it.
        { id: "g-legacy", first_name: "Lea", first_name_check: false },
        { id: "h-cjk", first_name: null, first_name_check: true },
        { id: "i-caps", first_name: null, first_name_check: true },
        { id: "j-surname-first", first_name: null, first_name_check: true },
        { id: "k-hungarian", first_name: null, first_name_check: true },
      ]);
      await client.exec(migration);
      expect(await rows(client)).toEqual(once);
    } finally {
      await client.close();
    }
  });

  it("leaves ordinary names unflagged and runs where there is no Supabase Auth schema", async () => {
    const { client, pushed } = await withoutFirstName();
    try {
      await client.exec("insert into users (id, display_name) values ('u1', 'Ada Lovelace'), ('u2', 'Lea.Hoffmann')");
      await client.exec(migration);
      expect(await userColumns(client)).toEqual(pushed);
      expect(await rows(client)).toEqual([
        { id: "u1", first_name: null, first_name_check: false },
        { id: "u2", first_name: null, first_name_check: false },
      ]);
    } finally {
      await client.close();
    }
  });
});
