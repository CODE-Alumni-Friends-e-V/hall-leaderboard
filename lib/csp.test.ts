import { describe, expect, it } from "vitest";
import { buildCsp, cspHeaderName, newNonce } from "./csp";

describe("buildCsp", () => {
  it("allows only nonced scripts in production and never inline ones", () => {
    const csp = buildCsp("abc123");
    const script = csp.split("; ").find((d) => d.startsWith("script-src"))!;
    expect(script).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    const formAction = csp.split("; ").find((d) => d.startsWith("form-action"));
    expect(formAction).toBe("form-action 'self' https://accounts.google.com https://api.prod.whoop.com https://id.whoop.com https://*.supabase.co");
  });

  it("only loosens for the dev server", () => {
    const csp = buildCsp("n", { dev: true });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' ws: wss:");
  });

  it("names the header by mode and mints distinct base64 nonces", () => {
    expect(cspHeaderName(true)).toBe("Content-Security-Policy-Report-Only");
    expect(cspHeaderName(false)).toBe("Content-Security-Policy");
    const a = newNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(newNonce()).not.toBe(a);
  });
});
