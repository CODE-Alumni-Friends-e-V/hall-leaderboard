import { afterEach, describe, expect, it, vi } from "vitest";
import { revokeToken } from "./google";

describe("revokeToken", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sends the token in an x-www-form-urlencoded POST body with an upstream signal, not the URL", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    const secret = "1//secret+refresh&token=value";

    await revokeToken(secret);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://oauth2.googleapis.com/revoke");
    expect(String(url)).not.toContain(secret);
    expect(String(url)).not.toContain("token=");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(init?.body).toBeDefined();
    expect(String(init?.body)).toBe(new URLSearchParams({ token: secret }).toString());
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("treats 400 (already revoked or expired) as success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"error":"invalid_token"}', { status: 400 }));
    await expect(revokeToken("expired-token")).resolves.toBeUndefined();
  });

  it("throws on other upstream failures without including the token in the error", async () => {
    const secret = "1//super-secret-refresh-token";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(`upstream failed for token=${secret}`, { status: 503 }),
    );

    const error = await revokeToken(secret).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("503");
    expect((error as Error).message).not.toContain(secret);
  });
});
