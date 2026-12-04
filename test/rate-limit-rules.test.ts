import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ASSET_PREFIXES } from "../lib/page-cache";

/**
 * scripts/cloudflare/rate-limit-rules.json holds two request bodies for
 * `PUT /zones/{zone}/rulesets/phases/http_ratelimit/entrypoint`, one per zone
 * plan. Nothing here talks to Cloudflare: this checks the bodies against the
 * plan limits as documented (developers.cloudflare.com/waf/rate-limiting-rules/,
 * "Availability"), so a body that would be refused, or would quietly need a
 * higher plan, fails here first. README "Deployment requirements" has the
 * trial run that lets Cloudflare validate them without enforcing.
 */
type Rule = {
  description: string;
  expression: string;
  action: string;
  action_parameters?: { response: { status_code: number; content_type: string; content: string } };
  ratelimit: { characteristics: string[]; period: number; requests_per_period: number; mitigation_timeout: number };
  enabled: boolean;
};
const spec = JSON.parse(readFileSync(new URL("../scripts/cloudflare/rate-limit-rules.json", import.meta.url), "utf8")) as Record<string, { rules: Rule[] }>;
const wrangler = ts.parseConfigFileTextToJson("wrangler.jsonc", readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")).config;
const HOST = new URL(wrangler.env.production.vars.APP_URL).hostname;

/** Fields each plan may use in a rate limiting rule's expression. */
const FIELDS = {
  free: ["http.request.uri.path"],
  pro: ["http.host", "http.request.uri", "http.request.uri.path", "http.request.full_uri", "http.request.uri.query"],
};
const LIMITS = {
  free: { rules: 1, periods: [10], timeouts: [10] },
  pro: { rules: 2, periods: [10, 15, 20, 30, 40, 45, 60], timeouts: [10, 15, 20, 30, 40, 45, 60, 90, 120, 180, 240, 300, 480, 600, 900, 1200, 1800, 2400, 3600] },
};
/** The paths wrangler.jsonc hands to the asset layer: free, never the Worker, so never counted. */
const ASSETS = ASSET_PREFIXES.map((prefix) => `not starts_with(http.request.uri.path, "${prefix}")`);

/** Every identifier that looks like a field (dotted, outside string literals). */
function fieldsIn(expression: string): string[] {
  return [...expression.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/\b[a-z_]+(?:\.[a-z_]+)+\b/g)].map((m) => m[0]);
}

describe("Cloudflare rate limiting rule bodies", () => {
  it("has exactly a Free and a Pro body, each only a rules list", () => {
    expect(Object.keys(spec).sort()).toEqual(["free", "pro"]);
    for (const body of Object.values(spec)) expect(Object.keys(body)).toEqual(["rules"]);
  });

  for (const plan of ["free", "pro"] as const) {
    describe(plan, () => {
      const rules = spec[plan].rules;

      it("stays within the plan's rule count", () => {
        expect(rules.length).toBe(LIMITS[plan].rules);
      });

      it.each(rules.map((rule, i) => [i, rule] as const))("rule %i uses only what the plan allows", (_, rule) => {
        // Only Pro and above may customise a rate limiting rule's block response:
        // https://developers.cloudflare.com/waf/rate-limiting-rules/create-zone-dashboard/
        // ("Configure a custom response for blocked requests": "This feature is
        // only available on Pro plans and above").
        const keys = ["action", ...(plan === "pro" ? ["action_parameters"] : []), "description", "enabled", "expression", "ratelimit"];
        expect(Object.keys(rule).sort()).toEqual(keys);
        expect(Object.keys(rule.ratelimit).sort()).toEqual(["characteristics", "mitigation_timeout", "period", "requests_per_period"]);
        expect(rule.action).toBe("block");
        expect(rule.enabled).toBe(true);
        expect(rule.ratelimit.characteristics).toEqual(["cf.colo.id", "ip.src"]);
        expect(LIMITS[plan].periods).toContain(rule.ratelimit.period);
        expect(LIMITS[plan].timeouts).toContain(rule.ratelimit.mitigation_timeout);
        expect(Number.isInteger(rule.ratelimit.requests_per_period) && rule.ratelimit.requests_per_period > 0).toBe(true);
        for (const field of fieldsIn(rule.expression)) expect(FIELDS[plan]).toContain(field);
        expect(rule.expression).not.toMatch(/\bmatches\b|~|\bwildcard\b|cf\.colo\.id/);
        expect(rule.description.length).toBeGreaterThan(20);
        expect(rule.description.length).toBeLessThanOrEqual(500);
        expect(rule.description).toContain(String(rule.ratelimit.requests_per_period));
      });

      it("carries no ids or refs, so a PUT creates the rules rather than pointing at old ones", () => {
        for (const rule of rules) for (const key of ["id", "ref", "version", "last_updated"]) expect(rule).not.toHaveProperty(key);
      });
    });
  }

  it.each(spec.pro.rules.map((rule, i) => [i, rule] as const))("Pro rule %i answers a block with a page that reloads itself and runs no script", (_, rule) => {
    const { response } = rule.action_parameters!;
    expect(Object.keys(rule.action_parameters!)).toEqual(["response"]);
    expect(Object.keys(response).sort()).toEqual(["content", "content_type", "status_code"]);
    expect(response.status_code).toBe(429);
    expect(response.content_type).toBe("text/html");
    expect(response.content).toMatch(/^<!doctype html>/);
    expect(response.content).toContain('<meta http-equiv="refresh" content="15">');
    expect(response.content).not.toMatch(/<script|\bon[a-z]+=|javascript:/i);
    expect(new TextEncoder().encode(response.content).length).toBeLessThanOrEqual(30 * 1024);
  });

  it("Free leaves the block response to Cloudflare, which is all the plan allows", () => {
    for (const rule of spec.free.rules) expect(rule).not.toHaveProperty("action_parameters");
  });

  it("Free counts every non-asset path on the zone, with no host field", () => {
    const [rule] = spec.free.rules;
    expect(rule.expression).toBe(ASSETS.join(" and "));
    expect(rule.expression).not.toContain("http.host");
  });

  it("Pro scopes rule 1 to the leaderboard's own host (wrangler.jsonc APP_URL) and rule 2 to every other host", () => {
    const [own, others] = spec.pro.rules;
    expect(own.expression).toBe([`http.host eq "${HOST}"`, ...ASSETS].join(" and "));
    expect(others.expression).toBe(`http.host ne "${HOST}"`);
  });

  it("each leaderboard rule's rate is above the page and API limiters' rates added together", () => {
    const limiters = [...wrangler.env.production.ratelimits] as { name: string; simple: { limit: number; period: number } }[];
    expect(limiters.map((l) => l.name).sort()).toEqual(["API_RATE_LIMITER", "PAGE_RATE_LIMITER"]);
    const worker = limiters.reduce((sum, l) => sum + l.simple.limit / l.simple.period, 0);
    for (const rule of [...spec.free.rules, spec.pro.rules[0]]) {
      expect(rule.ratelimit.requests_per_period / rule.ratelimit.period).toBeGreaterThan(worker);
    }
  });
});
