import { describe, expect, it, vi } from "vitest";
import { buildEnvironment, ensurePreviewOrigin } from "../scripts/cloudflare.mjs";

const input = { accountId: "account", workerName: "leaderboard", branch: "fix/login", token: "test-token" };
const url = "https://fix-login-leaderboard.team.workers.dev";
const found = () => Response.json({ success: true, result: { urls: [url] } });

describe("Cloudflare deployment setup", () => {
  it("supplies only a loopback emulator URL and preserves explicit local configuration", () => {
    const key = "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE";
    expect(new URL(buildEnvironment({})[key]).hostname).toBe("127.0.0.1");
    expect(buildEnvironment({ [key]: "explicit" })[key]).toBe("explicit");
    expect(buildEnvironment({ DATABASE_URL: "private" }).DATABASE_URL).toBe("private");
  });

  it("uses the platform-issued URL and encodes branch names", async () => {
    const request = vi.fn().mockResolvedValue(found());
    await expect(ensurePreviewOrigin({ ...input, request })).resolves.toBe(url);
    expect(request.mock.calls[0][0]).toMatch(/previews\/fix%2Flogin$/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("creates a missing preview before resolving its callback origin", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ success: false, errors: [{ code: 10025 }] }, { status: 404 }))
      .mockResolvedValueOnce(found());
    await expect(ensurePreviewOrigin({ ...input, request })).resolves.toBe(url);
    expect(request.mock.calls[1][1]).toMatchObject({ method: "POST", body: JSON.stringify({ name: input.branch }) });
  });

  it.each(["main", "HEAD", ""])("never previews the production branch or missing branch: %s", async branch => {
    const request = vi.fn();
    await expect(ensurePreviewOrigin({ ...input, branch, request })).rejects.toThrow("feature branch");
    expect(request).not.toHaveBeenCalled();
  });

  it("does not recreate a missing parent or echo upstream errors and credentials", async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ success: false, errors: [{ code: 10007, message: "private" }] }, { status: 404 }));
    await expect(ensurePreviewOrigin({ ...input, request })).rejects.toThrow("HTTP 404");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([[], ["https://other.example"], ["http://team.workers.dev"], ["https://secret@team.workers.dev"], ["https://team.workers.dev/callback"], ["not-a-url"]].map(urls => ({ urls })))("rejects missing or unsuitable preview origins: $urls", async ({ urls }) => {
    const request = vi.fn().mockResolvedValue(Response.json({ success: true, result: { urls } }));
    await expect(ensurePreviewOrigin({ ...input, request })).rejects.toThrow("No active");
  });
});
