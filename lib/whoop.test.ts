import { createHmac } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isConfigured, verifyWebhookSignature } from "./whoop";

const SECRET = "whoop-client-secret";
const sign = (timestamp: string, body: string) =>
  createHmac("sha256", SECRET).update(timestamp + body).digest("base64");

describe("verifyWebhookSignature", () => {
  beforeEach(() => {
    vi.stubEnv("WHOOP_CLIENT_ID", "id");
    vi.stubEnv("WHOOP_CLIENT_SECRET", SECRET);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("accepts a fresh, correctly signed body", () => {
    const ts = String(Date.now());
    const body = '{"type":"sleep.updated","user_id":1}';
    expect(verifyWebhookSignature(body, sign(ts, body), ts)).toBe(true);
  });

  it("rejects a wrong signature, a modified body, and missing headers", () => {
    const ts = String(Date.now());
    const body = '{"type":"sleep.updated"}';
    expect(verifyWebhookSignature(body, sign(ts, body + " "), ts)).toBe(false);
    expect(verifyWebhookSignature(body + " ", sign(ts, body), ts)).toBe(false);
    expect(verifyWebhookSignature(body, null, ts)).toBe(false);
    expect(verifyWebhookSignature(body, sign(ts, body), null)).toBe(false);
  });

  it("rejects a replay older than five minutes", () => {
    const ts = String(Date.now() - 10 * 60_000);
    const body = "{}";
    expect(verifyWebhookSignature(body, sign(ts, body), ts)).toBe(false);
  });

  it("rejects a timestamp more than thirty seconds in the future", () => {
    const ts = String(Date.now() + 2 * 60_000);
    const body = "{}";
    expect(verifyWebhookSignature(body, sign(ts, body), ts)).toBe(false);
  });
});

describe("isConfigured", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("needs both credentials, trimmed", () => {
    vi.stubEnv("WHOOP_CLIENT_ID", " ");
    vi.stubEnv("WHOOP_CLIENT_SECRET", "s");
    expect(isConfigured()).toBe(false);
    vi.stubEnv("WHOOP_CLIENT_ID", "id");
    expect(isConfigured()).toBe(true);
  });
});
