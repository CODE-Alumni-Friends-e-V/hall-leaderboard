import { existsSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ASSET_PREFIXES } from "../lib/page-cache";

/**
 * wrangler.jsonc is policy, not only plumbing: a deploy writes its `vars`
 * over the dashboard's, and three of them decide who may join
 * (ELIGIBLE_DOMAIN), who vouches for a sign-in and receives the service-role
 * key (SUPABASE_URL), and where every OAuth redirect lands (APP_URL). The
 * preview switches decide whether a branch's code can ever run with
 * production's bindings.
 *
 * So a change to any of them has to be made twice, here and there, and shows
 * up in review as what it is. A fork sets its own values in both files.
 */
const parsed = ts.parseConfigFileTextToJson("wrangler.jsonc", readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
const config = parsed.config;
const production = config.env.production;

describe("wrangler.jsonc", () => {
  it("parses", () => {
    expect(parsed.error).toBeUndefined();
  });

  it("names the membership gate, the identity broker and the public origin", () => {
    expect(production.vars).toMatchObject({
      APP_URL: "https://leaderboard.code-alumni.de",
      SUPABASE_URL: "https://dldvlkzymttsodyqzvqf.supabase.co",
      ELIGIBLE_DOMAIN: "code.berlin",
    });
  });

  it("serves production from the one custom domain APP_URL names, and from nowhere else", () => {
    expect(production.routes).toEqual([{ pattern: new URL(production.vars.APP_URL).hostname, custom_domain: true }]);
    expect(production.workers_dev).toBe(false);
  });

  it("keeps preview URLs off, and gives a preview neither a database nor a real origin", () => {
    expect(config.preview_urls).toBe(false);
    expect(production.preview_urls).toBe(false);
    expect(production.previews.hyperdrive).toBeUndefined();
    for (const name of ["APP_URL", "SUPABASE_URL"]) expect(new URL(production.previews.vars[name]).hostname).toMatch(/\.invalid$/);
  });

  it("holds no secret: only names the README lists as plain variables", () => {
    const plain = ["APP_URL", "SUPABASE_URL", "ELIGIBLE_DOMAIN", "OPERATOR_CONTACT", "CF_ACCOUNT_ID", "BILLING_DAY"];
    expect(Object.keys(production.vars).filter((name) => !plain.includes(name))).toEqual([]);
    expect(Object.keys(production.previews.vars).filter((name) => !plain.includes(name))).toEqual([]);
  });

  it("gives pages their own limiter, in 10 s windows, with namespaces no other binding shares", () => {
    type Limiter = { name: string; namespace_id: string; simple: { limit: number; period: number } };
    const page = (list: Limiter[]) => list.find((r) => r.name === "PAGE_RATE_LIMITER")!;
    for (const list of [production.ratelimits, production.previews.ratelimits]) {
      expect(page(list).simple).toEqual({ limit: 100, period: 10 });
    }
    const ids = [...production.ratelimits, ...production.previews.ratelimits].map((r: Limiter) => r.namespace_id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("binds the version metadata the page cache keys on, in production and previews", () => {
    expect(production.version_metadata).toEqual({ binding: "CF_VERSION_METADATA" });
    expect(production.previews.version_metadata).toEqual({ binding: "CF_VERSION_METADATA" });
  });

  it("hands every asset path to the asset layer, found or not, so a missing file never runs the Worker", () => {
    // Wrangler refuses a list of negative patterns only, hence "/*": every
    // other path runs the Worker first, as it did when no file matched.
    expect(config.assets.run_worker_first).toEqual(["/*", ...ASSET_PREFIXES.map((prefix) => `!${prefix}*`)]);
    // OpenNext's build requires it with run_worker_first.
    expect(config.assets.html_handling).toBe("none");
    expect(production.assets).toBeUndefined();
  });

  it("names only asset paths that exist: Next's build output and files in public/", () => {
    for (const prefix of ASSET_PREFIXES) {
      if (prefix === "/_next/static/") continue;
      expect(existsSync(new URL(`../public${prefix}`, import.meta.url)), prefix).toBe(true);
    }
  });

  it("does not switch on Workers Caching, which would bill static assets", () => {
    expect(config.cache).toBeUndefined();
    expect(production.cache).toBeUndefined();
  });
});
