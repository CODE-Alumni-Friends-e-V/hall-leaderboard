import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  currentUserId: vi.fn<() => Promise<string | null>>(),
  databaseConfigured: vi.fn<() => boolean>(),
  syncDue: vi.fn<() => Promise<unknown[]>>(),
}));
vi.mock("@/lib/session", () => ({ currentUserId: mocks.currentUserId }));
vi.mock("@/db/binding", () => ({ databaseConfigured: mocks.databaseConfigured }));
vi.mock("@/lib/sync", () => ({ syncDue: mocks.syncDue }));

const post = async (origin = "https://board.example") => {
  const { POST } = await import("./route");
  return POST(new NextRequest("https://board.example/api/sync/nudge", {
    method: "POST", headers: { origin },
  }), { params: Promise.resolve({}) });
};

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("APP_URL", "https://board.example");
  mocks.currentUserId.mockResolvedValue(null);
  mocks.databaseConfigured.mockReturnValue(true);
  mocks.syncDue.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/sync/nudge", () => {
  it("rejects anonymous requests even with the correct Origin", async () => {
    expect((await post()).status).toBe(401);
    expect(mocks.databaseConfigured).not.toHaveBeenCalled();
    expect(mocks.syncDue).not.toHaveBeenCalled();
  });

  it("still rejects a cross-site request from a signed-in browser", async () => {
    mocks.currentUserId.mockResolvedValue("u1");
    expect((await post("https://foreign.example")).status).toBe(403);
    expect(mocks.currentUserId).not.toHaveBeenCalled();
    expect(mocks.syncDue).not.toHaveBeenCalled();
  });

  it("lets a member sync, throttles duplicates, and rechecks the session before the shortcut", async () => {
    mocks.currentUserId.mockResolvedValue("u1");
    const first = await post();
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ attempted: 0, errors: 0 });
    expect(await (await post()).json()).toEqual({ skipped: "recent" });
    mocks.currentUserId.mockResolvedValue(null);
    expect((await post()).status).toBe(401);
    expect(mocks.syncDue).toHaveBeenCalledOnce();
  });

  it("does not let an anonymous request consume a member's throttle window", async () => {
    expect((await post()).status).toBe(401);
    mocks.currentUserId.mockResolvedValue("u1");
    expect(await (await post()).json()).toEqual({ attempted: 0, errors: 0 });
    expect(mocks.syncDue).toHaveBeenCalledOnce();
  });

  it("fails closed when session validation fails", async () => {
    mocks.currentUserId.mockRejectedValue(new Error("session lookup failed"));
    await expect(post()).rejects.toThrow("session lookup failed");
    expect(mocks.syncDue).not.toHaveBeenCalled();
  });
});
