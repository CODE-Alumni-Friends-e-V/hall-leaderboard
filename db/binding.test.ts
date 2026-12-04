import { afterEach, describe, expect, it, vi } from "vitest";
import { databaseConfigured, cloudflareRequest } from "./binding";

const context = vi.hoisted(() => vi.fn<() => { env: { HYPERDRIVE?: { connectionString: string } } }>(() => { throw new Error("No request context"); }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: context }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  context.mockReset().mockImplementation(() => { throw new Error("No request context"); });
});

describe("databaseConfigured", () => {
  it("requires a nonempty DATABASE_URL", () => {
    vi.stubEnv("DATABASE_URL", "postgres://u:p@db.example/db");
    expect(databaseConfigured()).toBe(true);
    vi.stubEnv("DATABASE_URL", "  ");
    expect(databaseConfigured()).toBe(false);
    expect(cloudflareRequest()).toBeNull();
  });

  it("propagates missing context inside Workers instead of opening a Node pool", () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    vi.stubEnv("DATABASE_URL", "postgres://origin/fixture");
    expect(() => cloudflareRequest()).toThrow("No request context");
    expect(() => databaseConfigured()).toThrow("No request context");
  });

  it("requires Hyperdrive whenever an OpenNext context exists", () => {
    context.mockImplementation(() => ({ env: {} }));
    vi.stubEnv("DATABASE_URL", "postgres://origin/fixture");
    expect(() => databaseConfigured()).toThrow("HYPERDRIVE");
    context.mockImplementation(() => ({ env: { HYPERDRIVE: { connectionString: "postgres://hyperdrive/fixture" } } }));
    vi.stubEnv("DATABASE_URL", "");
    expect(databaseConfigured()).toBe(true);
  });
});
