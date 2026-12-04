import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({ db: null as unknown }));
const deletedAuth = vi.hoisted(() => [] as string[]);
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));
vi.mock("@/lib/google", () => ({ revokeToken: async () => {} }));
vi.mock("@/lib/whoop", () => ({ revokeToken: async () => {}, refreshAccessToken: async () => ({ access_token: "fake" }) }));
vi.mock("@/lib/session", () => ({ currentUserId: async () => null }));
vi.mock("@/lib/supabase", () => ({ deleteAuthUser: async (id: string) => { deletedAuth.push(id); return true; } }));

import * as schema from "@/db/schema";
import { deleteMember, DeviceOwnedError, resolveAccount, resolveUniversityAccount } from "./accounts";
import { encrypt } from "./crypto";

const url = process.env.ACCOUNT_TEST_DATABASE_URL;

/**
 * Optional real-Postgres contention suite. PGlite serializes one connection and
 * cannot prove lock behavior. Never point this destructive fixture at app data.
 */
describe.skipIf(!url)("account ownership across concurrent database connections", () => {
  let pool: ReturnType<typeof postgres>;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) || target.pathname !== "/account_tests") {
      throw new Error("ACCOUNT_TEST_DATABASE_URL must name the disposable loopback account_tests database");
    }
    const migration = postgres(url!, { max: 1, ssl: false });
    const directory = join(process.cwd(), "db/migrations");
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
      // 0001 converts the pre-migration schema, so only apply it once.
      if (file.startsWith("0001")) {
        const [result] = await migration`select to_regclass('public.identities') as existing`;
        if (result.existing) continue;
      }
      await migration.unsafe(readFileSync(join(directory, file), "utf8"));
    }
    await migration.end();
    pool = postgres(url!, { max: 6, ssl: false, connection: { application_name: "account_contention_test" } });
    holder.db = drizzle(pool, { schema });
  });
  beforeEach(async () => {
    vi.stubEnv("AUTH_SECRET", "local-contention-test-only-long-fake-secret");
    vi.stubEnv("SUPABASE_URL", "https://fake.supabase.co");
    vi.stubEnv("SUPABASE_ANON_KEY", "fake");
    vi.stubEnv("ELIGIBLE_DOMAIN", "code.berlin");
    deletedAuth.length = 0;
    await pool`delete from users`;
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => { if (pool) await pool.end(); });

  async function legacyWithFreshMembers() {
    await pool`insert into users(id, display_name, auth_id) values ('legacy', 'Ada', null), ('fresh-a', 'Ada', 'auth-a'), ('fresh-b', 'Bob', 'auth-b')`;
    await pool`insert into identities(provider, provider_user_id, user_id) values ('whoop', 'watch', 'legacy')`;
    await pool`insert into daily_metrics(user_id,date,source,steps) values ('legacy','2026-09-20','whoop',1234)`;
  }
  const claim = (sessionUserId: string) => resolveAccount({ provider: "whoop", providerUserId: "watch", sessionUserId });

  async function waitForRowLock(minimum = 1) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const rows = await pool`select 1 from pg_stat_activity where application_name = 'account_contention_test' and wait_event_type = 'Lock'`;
      if (rows.length >= minimum) return;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    throw new Error("Expected a real concurrent row-lock wait");
  }

  it("keeps the losing fresh account when a legacy owner's auth claim changes while adoption waits", async () => {
    await legacyWithFreshMembers();
    let release!: () => void;
    let ready!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const locked = new Promise<void>((resolve) => { ready = resolve; });
    const writer = pool.begin(async (tx) => {
      await tx`update users set auth_id = 'claimed-elsewhere' where id = 'legacy'`;
      ready();
      await gate;
    });
    await locked;
    const pending = claim("fresh-a").then((result) => result, (error: unknown) => error);
    try { await waitForRowLock(); } finally { release(); }
    await writer;
    expect(await pending).toBeInstanceOf(DeviceOwnedError);
    expect(await pool`select id from users order by id`).toHaveLength(3);
    expect(await pool`select auth_id from users where id = 'fresh-a'`).toEqual([{ auth_id: "auth-a" }]);
    expect(await pool`select steps from daily_metrics`).toEqual([{ steps: 1234 }]);
  });

  it("rolls back the fresh-row deletion if the final legacy claim updates no row", async () => {
    await legacyWithFreshMembers();
    await pool.unsafe(`
      create function suppress_legacy_claim() returns trigger language plpgsql as $$
      begin if new.id = 'legacy' then return null; end if; return new; end $$;
      create trigger suppress_legacy_claim before update of auth_id on users
      for each row execute function suppress_legacy_claim();
    `);
    try {
      await expect(claim("fresh-a")).rejects.toBeInstanceOf(DeviceOwnedError);
      expect(await pool`select auth_id from users where id = 'fresh-a'`).toEqual([{ auth_id: "auth-a" }]);
      expect(await pool`select id from users`).toHaveLength(3);
    } finally {
      await pool.unsafe("drop trigger suppress_legacy_claim on users; drop function suppress_legacy_claim()");
    }
  });

  it("lets only one of two CODE accounts adopt a legacy history", async () => {
    await legacyWithFreshMembers();
    const results = await Promise.allSettled([claim("fresh-a"), claim("fresh-b")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected");
    expect(lost?.status === "rejected" && lost.reason).toBeInstanceOf(DeviceOwnedError);
    expect(await pool`select id from users`).toHaveLength(2);
    expect(await pool`select steps from daily_metrics`).toEqual([{ steps: 1234 }]);
  });

  it("does not delete a newly attached device while adoption waits for another member lock", async () => {
    await legacyWithFreshMembers();
    // 'fresh-a' sorts before 'legacy', so block the first lock acquisition.
    let release!: () => void;
    let ready!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const locked = new Promise<void>((resolve) => { ready = resolve; });
    const writer = pool.begin(async (tx) => {
      await tx`select id from users where id = 'fresh-a' for update`;
      await tx`insert into identities(provider,provider_user_id,user_id) values ('google','new-device','fresh-a')`;
      ready();
      await gate;
    });
    await locked;
    const pending = claim("fresh-a").then((result) => result, (error: unknown) => error);
    try { await waitForRowLock(); } finally { release(); }
    await writer;
    expect(await pending).toBeInstanceOf(DeviceOwnedError);
    expect(await pool`select user_id from identities where provider_user_id = 'new-device'`).toEqual([{ user_id: "fresh-a" }]);
    expect(await pool`select id from users`).toHaveLength(3);
  });

  it("never steals a provider identity under simultaneous CODE claims", async () => {
    await pool`insert into users(id,display_name,auth_id) values ('a','Ada','auth-a'),('b','Bob','auth-b')`;
    const results = await Promise.allSettled([claim("a"), claim("b")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const [identity] = await pool`select user_id from identities`;
    const winner = results.find((r) => r.status === "fulfilled");
    expect(winner?.status === "fulfilled" && winner.value.user.id).toBe(identity.user_id);
    expect(await pool`select id from users`).toHaveLength(2);
  });

  it("creates a single legacy member when the same new identity arrives twice", async () => {
    vi.stubEnv("SUPABASE_URL", ""); vi.stubEnv("SUPABASE_ANON_KEY", ""); vi.stubEnv("ELIGIBLE_DOMAIN", "");
    const accounts = await Promise.all([claim(""), claim("")]);
    expect(accounts[0].user.id).toBe(accounts[1].user.id);
    expect(await pool`select id from users`).toHaveLength(1);
  });

  it("keeps tokens and identity on the same winning source under concurrent replacement", async () => {
    await pool`insert into users(id,display_name,auth_id) values ('a','Ada','auth-a')`;
    const tokens = { refreshToken: encrypt("fake-r"), accessToken: encrypt("fake-a"), tokenExpiresAt: new Date(Date.now() + 60_000), grantedScopes: [] };
    await Promise.all([
      resolveAccount({ provider: "google", providerUserId: "g", sessionUserId: "a", tokens }),
      resolveAccount({ provider: "whoop", providerUserId: "w", sessionUserId: "a", tokens }),
    ]);
    const identities = await pool`select provider from identities`;
    const connections = await pool`select provider from oauth_tokens`;
    expect(identities).toHaveLength(1);
    expect(connections).toEqual(identities);
    expect(await pool`select primary_source from users`).toEqual([{ primary_source: identities[0].provider }]);
  });

  it("resolves simultaneous sign-ins for one CODE ID to one account", async () => {
    const input = { authId: "auth-a", givenName: "Ada", sessionUserId: null };
    const accounts = await Promise.all([resolveUniversityAccount(input), resolveUniversityAccount(input)]);
    expect(accounts[0].user.id).toBe(accounts[1].user.id);
    expect(await pool`select id from users`).toHaveLength(1);
  });

  it("deletes the newly linked CODE Auth account when an anchor claim wins before deletion", async () => {
    await pool`insert into users(id,display_name) values ('legacy','Ada')`;
    let release!: () => void;
    let ready!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const locked = new Promise<void>((resolve) => { ready = resolve; });
    const writer = pool.begin(async (tx) => {
      await tx`select id from users where id = 'legacy' for update`;
      ready();
      await gate;
    });
    await locked;
    const anchor = resolveUniversityAccount({ authId: "new-auth", givenName: "Ada", sessionUserId: "legacy" });
    await waitForRowLock();
    const deletion = deleteMember("legacy");
    try { await waitForRowLock(2); } finally { release(); }
    await Promise.all([writer, anchor, deletion]);
    expect(await pool`select id from users`).toHaveLength(0);
    expect(deletedAuth).toEqual(["new-auth"]);
  });

  it("never overwrites a legacy member's auth anchor during competing CODE links", async () => {
    await pool`insert into users(id,display_name) values ('legacy','Ada')`;
    const accounts = await Promise.all([
      resolveUniversityAccount({ authId: "auth-a", givenName: "Ada", sessionUserId: "legacy" }),
      resolveUniversityAccount({ authId: "auth-b", givenName: "Bob", sessionUserId: "legacy" }),
    ]);
    expect(new Set(accounts.map((account) => account.user.id)).size).toBe(2);
    const [legacy] = await pool`select auth_id from users where id = 'legacy'`;
    expect(accounts.find((account) => account.user.id === "legacy")?.user.authId).toBe(legacy.auth_id);
  });
});
