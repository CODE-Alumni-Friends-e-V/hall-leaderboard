import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  request: null as { env: { HYPERDRIVE?: { connectionString: string } } } | null,
  clients: [] as Array<{ end: ReturnType<typeof vi.fn>; url: string; options: unknown }>,
  afterResponse: [] as Array<() => Promise<void>>,
}));

vi.mock("./binding", async (original) => ({
  ...await original<typeof import("./binding")>(),
  cloudflareRequest: () => state.request,
}));
vi.mock("next/server", () => ({
  after: (callback: () => Promise<void>) => state.afterResponse.push(callback),
}));
vi.mock("postgres", () => ({ default: (url: string, options: unknown) => {
  const client = { end: vi.fn().mockResolvedValue(undefined), url, options };
  state.clients.push(client);
  return client;
} }));
vi.mock("drizzle-orm/postgres-js", () => ({ drizzle: (client: unknown) => client }));

afterEach(() => {
  state.request = null;
  state.clients.length = 0;
  state.afterResponse.length = 0;
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("Worker database connection lifetime", () => {
  it("never falls back to origin credentials when the binding is missing", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://origin/fixture");
    state.request = { env: {} };
    const { db } = await import("./index");
    expect(() => db()).toThrow("HYPERDRIVE");
    expect(state.clients).toHaveLength(0);
  });

  it("shares a connection within a request and closes it only after the response", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://localhost/fixture");
    state.request = { env: { HYPERDRIVE: { connectionString: "postgres://hyperdrive/fixture" } } };
    const { db } = await import("./index");
    expect(db()).toBe(db());
    expect(state.clients).toHaveLength(1);
    expect(state.clients[0].url).toBe("postgres://hyperdrive/fixture");
    expect(state.clients[0].options).toMatchObject({ max: 1, prepare: true });
    expect(state.clients[0].options).not.toHaveProperty("ssl");
    expect(state.clients[0].end).not.toHaveBeenCalled();
    expect(state.afterResponse).toHaveLength(1);
    await state.afterResponse[0]();
    expect(state.clients[0].end).toHaveBeenCalledWith({ timeout: 5 });
  });

  it("keeps overlapping requests on independent connections", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://localhost/fixture");
    const { db } = await import("./index");
    const requestA = { env: { HYPERDRIVE: { connectionString: "postgres://hyperdrive/fixture" } } };
    state.request = requestA;
    const connectionA = db();
    state.request = { env: { HYPERDRIVE: { connectionString: "postgres://hyperdrive/fixture" } } };
    const connectionB = db();
    expect(connectionA).not.toBe(connectionB);
    state.request = requestA;
    expect(db()).toBe(connectionA);
    await state.afterResponse[0]();
    expect(state.clients[1].end).not.toHaveBeenCalled();
    await state.afterResponse[1]();
    expect(state.clients[1].end).toHaveBeenCalledOnce();
  });

  it("does not reuse a Node process pool inside a Worker request", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://localhost/fixture");
    const { db } = await import("./index");
    const nodePool = db();
    state.request = { env: { HYPERDRIVE: { connectionString: "postgres://hyperdrive/fixture" } } };
    expect(db()).not.toBe(nodePool);
    expect(state.afterResponse).toHaveLength(1);
  });
});
