import { afterEach, describe, expect, it, vi } from "vitest";

const opened = vi.hoisted(() => ({ count: 0 }));
vi.mock("postgres", () => ({ default: () => ({ id: ++opened.count }) }));
vi.mock("drizzle-orm/postgres-js", () => ({ drizzle: (client: unknown) => client }));

afterEach(() => {
  delete (globalThis as Record<string, unknown>).friendsLeaderboardDb;
  opened.count = 0;
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("development connection lifetime", () => {
  it("reuses the same connection after Next reloads the database module", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "postgres://localhost/fixture");
    const first = (await import("./index")).db();
    vi.resetModules();
    const reloaded = (await import("./index")).db();
    expect(reloaded).toBe(first);
    expect(opened.count).toBe(1);
  });

  it("does not reuse the development global in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgres://localhost/fixture");
    const staleDevPool = {};
    (globalThis as Record<string, unknown>).friendsLeaderboardDb = staleDevPool;
    const production = (await import("./index")).db();
    expect(production).not.toBe(staleDevPool);
    expect((await import("./index")).db()).toBe(production);
    expect(opened.count).toBe(1);
  });
});
