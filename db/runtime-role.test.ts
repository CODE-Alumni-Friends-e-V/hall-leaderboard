import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeTestDbWithClient } from "@/test/db";

const migration = readFileSync("db/migrations/20260922130834_leaderboard_runtime_role.sql", "utf8");

describe("server runtime role", () => {
  it("permits app transactions but denies DDL, retired data and API-role access", async () => {
    const { client } = await makeTestDbWithClient();
    try {
      await client.exec(`
        create role anon;
        create role authenticated;
        create schema auth;
        create table auth.private_fixture(id text);
        revoke create on schema public from public;
      `);
      await client.exec(migration);
      await client.exec(migration);
      expect((await client.query(`select rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls
        from pg_roles where rolname = 'friends_app'`)).rows).toEqual([
        { rolcanlogin: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false },
      ]);
      await client.exec("alter role friends_app login");
      await client.exec(migration);
      expect((await client.query("select rolcanlogin from pg_roles where rolname='friends_app'")).rows)
        .toEqual([{ rolcanlogin: true }]);
      expect((await client.query(`select
        has_table_privilege('friends_app', 'sessions', 'select,insert,update,delete') as crud,
        has_table_privilege('friends_app', 'users', 'truncate') as truncate,
        has_table_privilege('friends_app', 'weekly_honors', 'select') as retired,
        has_schema_privilege('friends_app', 'auth', 'usage') as auth_access,
        has_table_privilege('anon', 'users', 'select') as anon_access,
        has_table_privilege('authenticated', 'users', 'select') as member_access
      `)).rows).toEqual([{ crud: true, truncate: false, retired: false, auth_access: false, anon_access: false, member_access: false }]);
      await client.exec(`set role friends_app;
        begin;
        insert into users(id, display_name) values ('role-test', 'Local fixture');
        insert into sessions values ('session-test', 'role-test', now() + interval '1 day');
        insert into oauth_tokens(user_id, provider, refresh_token, granted_scopes)
          values ('role-test', 'whoop', 'fixture', array['scope,comma', 'scope"quote']);
        update users set display_name = 'Updated' where id = 'role-test';
        commit;
      `);
      expect((await client.query("select display_name from users")).rows).toEqual([{ display_name: "Updated" }]);
      // Even an accidental future table grant must not widen the server policy
      // to a browser API role.
      await client.exec("reset role; grant usage on schema public to anon; grant select on users to anon; set role anon");
      expect((await client.query("select * from users")).rows).toEqual([]);
      await client.exec("reset role; set role friends_app");
      await expect(client.exec("create table public.forbidden(id text)")).rejects.toThrow(/permission denied/);
      await expect(client.exec("truncate users cascade")).rejects.toThrow(/permission denied/);
      await expect(client.exec("select * from auth.private_fixture")).rejects.toThrow(/permission denied/);
      await client.exec("delete from users where id = 'role-test'");
      expect((await client.query("select * from sessions")).rows).toEqual([]);
      expect((await client.query("select * from oauth_tokens")).rows).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it("refuses to reuse a role with membership in another role", async () => {
    const { client } = await makeTestDbWithClient();
    try {
      await client.exec("create role friends_app noinherit; create role unrelated_owner; grant unrelated_owner to friends_app");
      await expect(client.exec(migration)).rejects.toThrow(/must not own objects, inherit roles/);
      await client.exec("rollback");
      expect((await client.query("select has_table_privilege('friends_app', 'users', 'select') as allowed")).rows)
        .toEqual([{ allowed: false }]);
    } finally {
      await client.close();
    }
  });

  it("can be applied by a non-superuser migration owner", async () => {
    const { client } = await makeTestDbWithClient();
    try {
      await client.exec(`
        create role migration_owner createrole;
        grant all on schema public to migration_owner with grant option;
        do $$ begin
          execute format('grant connect on database %I to migration_owner with grant option', current_database());
        end $$;
        alter table users owner to migration_owner;
        alter table identities owner to migration_owner;
        alter table oauth_tokens owner to migration_owner;
        alter table daily_metrics owner to migration_owner;
        alter table apple_pairings owner to migration_owner;
        alter table sessions owner to migration_owner;
        set role migration_owner;
      `);
      await client.exec(migration);
      await client.exec(migration);
      expect((await client.query("select rolcanlogin, rolsuper, rolbypassrls from pg_roles where rolname='friends_app'")).rows)
        .toEqual([{ rolcanlogin: false, rolsuper: false, rolbypassrls: false }]);
      expect((await client.query("select has_table_privilege('friends_app', 'users', 'select') as allowed")).rows)
        .toEqual([{ allowed: true }]);
    } finally {
      await client.close();
    }
  });
});
