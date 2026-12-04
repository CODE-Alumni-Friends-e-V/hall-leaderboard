import { describe, expect, it } from "vitest";
import { connectionFor, sslOptionsFor } from "./index";
import { SUPABASE_ROOT_CA } from "./supabase-ca.mjs";

describe("sslOptionsFor", () => {
  it("skips TLS only on the loopback", () => {
    expect(sslOptionsFor("postgres://u:p@localhost:5432/db")).toBe(false);
    expect(sslOptionsFor("postgres://u:p@127.0.0.1/db")).toBe(false);
  });

  it("verifies the certificate and host name everywhere else", () => {
    expect(sslOptionsFor("postgres://u:p@db.example.org:5432/db")).toEqual({ rejectUnauthorized: true });
    expect(sslOptionsFor("postgres://u:p@host/db", "-----BEGIN CERTIFICATE-----\nx\n")).toEqual({
      rejectUnauthorized: true,
      ca: "-----BEGIN CERTIFICATE-----\nx",
    });
  });

  it("trusts Supabase's own root for Supabase hosts without anyone downloading it", () => {
    expect(sslOptionsFor("postgres://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres")).toEqual({ rejectUnauthorized: true, ca: SUPABASE_ROOT_CA });
    expect(sslOptionsFor("postgres://u:p@db.abc.supabase.co:5432/postgres")).toEqual({ rejectUnauthorized: true, ca: SUPABASE_ROOT_CA });
    expect(SUPABASE_ROOT_CA).toMatch(/^-----BEGIN CERTIFICATE-----\n[\s\S]+-----END CERTIFICATE-----\n$/);
    // A caller's own CA still wins, and a look-alike host gets nothing for free.
    expect(sslOptionsFor("postgres://u:p@db.abc.supabase.co/db", "-----BEGIN CERTIFICATE-----\nmine\n")).toEqual({
      rejectUnauthorized: true,
      ca: "-----BEGIN CERTIFICATE-----\nmine",
    });
    expect(sslOptionsFor("postgres://u:p@supabase.co.evil.example/db")).toEqual({ rejectUnauthorized: true });
  });

  it("is not fooled by 'localhost' in the password or the database name", () => {
    expect(sslOptionsFor("postgres://u:localhost@db.example:5432/db")).toEqual({ rejectUnauthorized: true });
    expect(sslOptionsFor("postgres://u:p@db.example:5432/localhost")).toEqual({ rejectUnauthorized: true });
  });
});

describe("connectionFor", () => {
  it("uses DATABASE_URL with verified TLS and transaction-pooler-safe settings", () => {
    const c = connectionFor("postgres://u:p@db.example/db");
    expect(c.url).toBe("postgres://u:p@db.example/db");
    expect(c.options).toMatchObject({ max: 1, prepare: false, fetch_types: false, ssl: { rejectUnauthorized: true } });
  });

  it("refuses to guess an absent database URL", () => {
    expect(() => connectionFor(undefined)).toThrow(/set DATABASE_URL/);
    expect(() => connectionFor("  ")).toThrow(/set DATABASE_URL/);
  });
});
