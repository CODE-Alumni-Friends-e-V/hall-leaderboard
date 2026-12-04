import { SUPABASE_ROOT_CA } from "./supabase-ca.mjs";

/**
 * TLS for a direct database URL: none on the loopback, verified everywhere
 * else. `ssl: "require"` in postgres.js turns certificate checking OFF
 * — the connection is encrypted to whoever answers. With
 * `rejectUnauthorized` the chain and the host name are checked.
 *
 * Supabase signs its servers with its own root rather than a public one, so
 * that root ships with the app and is used automatically for Supabase hosts;
 * nobody downloads a certificate to run the app. DATABASE_SSL_CA overrides it
 * for any other private CA in Node. Workers' native TCP transport validates
 * TLS with the platform trust store. "Local" is decided by parsing the URL, not by a
 * substring test a password could satisfy.
 *
 * Plain ESM so scripts/migrate.mjs shares the decision with the app.
 *
 * @param {string} url
 * @param {string | null | undefined} [ca]
 * @returns {false | { rejectUnauthorized: true; ca?: string }}
 */
export function sslOptionsFor(url, ca) {
  const host = new URL(url).hostname;
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return false;
  const trusted = ca?.trim() || (/\.supabase\.(co|com)$/.test(host) ? SUPABASE_ROOT_CA : null);
  return trusted ? { rejectUnauthorized: true, ca: trusted } : { rejectUnauthorized: true };
}
