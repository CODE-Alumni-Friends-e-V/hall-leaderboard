import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  syncDue: vi.fn<(now: Date, opts: { strainPolling?: boolean }) => Promise<unknown[]>>(),
  syncAllUsers: vi.fn<() => Promise<unknown[]>>(),
  db: vi.fn(),
}));
vi.mock("@/lib/sync", () => ({ syncDue: mocks.syncDue, syncAllUsers: mocks.syncAllUsers }));
vi.mock("@/db", async () => ({ db: mocks.db, schema: await import("@/db/schema") }));

import { GET } from "./route";

const SECRET = "cron-secret-for-tests";
const get = (query: string, auth = `Bearer ${SECRET}`) =>
  GET(new NextRequest(`https://board.example/api/sync${query}`, { headers: { authorization: auth } }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", SECRET);
  mocks.syncDue.mockResolvedValue([{ userId: "u1", source: "whoop", updatedDates: [], errors: [] }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/sync?mode=due", () => {
  it("runs only what is due, with strain polls exactly when the Worker allows them", async () => {
    const on = await get("?mode=due&strain=1");
    expect(await on.json()).toEqual({ mode: "due", synced: 1, withErrors: 0 });
    expect(mocks.syncDue.mock.calls[0][1]).toEqual({ strainPolling: true });

    await get("?mode=due&strain=0");
    expect(mocks.syncDue.mock.calls[1][1]).toEqual({ strainPolling: false });
    expect(mocks.syncAllUsers).not.toHaveBeenCalled();
    expect(mocks.db).not.toHaveBeenCalled(); // no calibration read every 15 minutes
  });

  it("is behind the same secret as the daily run", async () => {
    expect((await get("?mode=due&strain=1", "Bearer wrong")).status).toBe(401);
    expect(mocks.syncDue).not.toHaveBeenCalled();
  });
});
