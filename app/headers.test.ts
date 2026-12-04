import { describe, expect, it } from "vitest";
import nextConfig, { securityHeaders } from "../next.config.mjs";

describe("next.config headers", () => {
  it("sends the seven static security headers on every path", async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toEqual([
      { source: "/:path*", headers: securityHeaders },
      { source: "/_global-error", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
    ]);
    expect(securityHeaders.map((h) => h.key)).toEqual([
      "X-Frame-Options",
      "X-Content-Type-Options",
      "Referrer-Policy",
      "Permissions-Policy",
      "X-Robots-Tag",
      "Strict-Transport-Security",
    ]);
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
