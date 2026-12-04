import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DAILY_CRON, DUE_CRON, runScheduledSync } from "./scheduled-sync";

const config = { APP_URL: "https://board.example/", CRON_SECRET: "local-test-cron-secret" };

describe("scheduled sync", () => {
  it("calls the internal sync endpoint with authentication and returns counts only", async () => {
    const fetchSync = vi.fn<(request: Request) => Promise<Response>>(async () => Response.json({
      synced: 2, withErrors: 0, results: [{ source: "whoop", ok: true }],
    }));
    await expect(runScheduledSync(fetchSync, config)).resolves.toEqual({ synced: 2, withErrors: 0 });
    const request = fetchSync.mock.calls[0][0];
    expect(request.url).toBe("https://board.example/api/sync");
    expect(request.headers.get("authorization")).toBe(`Bearer ${config.CRON_SECRET}`);
  });

  it("calls the path it is given, for the 15-minute due run", async () => {
    const fetchSync = vi.fn<(request: Request) => Promise<Response>>(async () => Response.json({ synced: 0, withErrors: 0 }));
    await runScheduledSync(fetchSync, config, "/api/sync?mode=due&strain=1");
    expect(fetchSync.mock.calls[0][0].url).toBe("https://board.example/api/sync?mode=due&strain=1");
  });

  it("names exactly the crons wrangler.jsonc schedules, or the daily run would be taken for a due one", () => {
    const crons = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").match(/"crons":\s*\[([^\]]*)\]/)![1];
    expect(crons.match(/"([^"]+)"/g)!.map((c) => c.slice(1, -1)).sort()).toEqual([DAILY_CRON, DUE_CRON].sort());
  });

  it("accepts an empty run", async () => {
    await expect(runScheduledSync(async () => Response.json({ synced: 0, withErrors: 0 }), config))
      .resolves.toEqual({ synced: 0, withErrors: 0 });
  });

  it.each([401, 429, 500, 503])("fails an invocation on HTTP %i without exposing its body", async (status) => {
    await expect(runScheduledSync(async () => new Response("private provider error", { status }), config))
      .rejects.toThrow(`Scheduled sync returned HTTP ${status}`);
  });

  it("fails a 200 response with partial connection failures", async () => {
    await expect(runScheduledSync(async () => Response.json({ synced: 4, withErrors: 1 }), config))
      .rejects.toThrow("Scheduled sync failed for 1 of 4 connections");
  });

  it.each([null, {}, { synced: 1 }, { synced: "1", withErrors: 0 },
    { synced: -1, withErrors: 0 }, { synced: 1.5, withErrors: 0 },
    { synced: 1, withErrors: -1 }, { synced: 1, withErrors: 2 }])("rejects invalid counts: %j", async (body) => {
    await expect(runScheduledSync(async () => Response.json(body), config)).rejects.toThrow("invalid counts");
  });

  it("fails malformed JSON and network errors", async () => {
    await expect(runScheduledSync(async () => new Response("not JSON"), config)).rejects.toThrow();
    await expect(runScheduledSync(async () => { throw new Error("network unavailable"); }, config))
      .rejects.toThrow("network unavailable");
  });

  it.each([
    { APP_URL: "", CRON_SECRET: "secret" },
    { APP_URL: config.APP_URL, CRON_SECRET: "" },
    { APP_URL: "file:///tmp/board", CRON_SECRET: "secret" },
    { APP_URL: "https://user:secret@board.example", CRON_SECRET: "secret" },
  ])("rejects invalid configuration before fetching", async (invalid) => {
    const fetchSync = vi.fn();
    await expect(runScheduledSync(fetchSync, invalid)).rejects.toThrow();
    expect(fetchSync).not.toHaveBeenCalled();
  });
});
