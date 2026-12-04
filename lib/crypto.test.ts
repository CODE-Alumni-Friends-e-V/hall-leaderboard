import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decrypt, decryptDetailed, encrypt, keyFor, randomToken, sign, verifySignature } from "./crypto";

const SECRET_A = "unit-test-secret-that-is-long-enough-0123456789";
const SECRET_B = "another-secret-that-is-also-long-enough-987654321";

/** What every token looked like before ciphertext carried a version. */
function legacyEncrypt(plain: string, secret: string): string {
  const key = createHash("sha256").update(secret).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(".");
}

describe("crypto", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", SECRET_A);
    vi.stubEnv("AUTH_SECRET_PREVIOUS", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("round-trips, never repeats a ciphertext, and writes the current version", () => {
    const a = encrypt("refresh-token");
    const b = encrypt("refresh-token");
    expect(decrypt(a)).toBe("refresh-token");
    expect(decrypt(b)).toBe("refresh-token");
    expect(a).not.toBe(b);
    expect(a.startsWith("1.")).toBe(true);
    expect(a.split(".")).toHaveLength(4);
  });

  it("detects tampering with the version, the tag or the ciphertext", () => {
    const stored = encrypt("secret");
    const [v, iv, tag, ct] = stored.split(".");
    const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
    expect(() => decrypt([v, iv, flip(tag), ct].join("."))).toThrow();
    expect(() => decrypt([v, iv, tag, flip(ct)].join("."))).toThrow();
    expect(() => decrypt(["9", iv, tag, ct].join("."))).toThrow(/unrecognised/);
    expect(() => decrypt("garbage")).toThrow();
  });

  it("still reads ciphertext written before versioning", () => {
    expect(decrypt(legacyEncrypt("old-token", SECRET_A))).toBe("old-token");
  });

  it("keeps reading and verifying under the previous secret during a rotation", () => {
    const stored = encrypt("token");
    const legacy = legacyEncrypt("older", SECRET_A);
    const sig = sign("u1");
    vi.stubEnv("AUTH_SECRET", SECRET_B);
    vi.stubEnv("AUTH_SECRET_PREVIOUS", SECRET_A);
    expect(decrypt(stored)).toBe("token");
    expect(decrypt(legacy)).toBe("older");
    expect(verifySignature("u1", sig)).toBe(true);
    // New writes use the new secret only.
    vi.stubEnv("AUTH_SECRET_PREVIOUS", "");
    expect(() => decrypt(stored)).toThrow();
    expect(verifySignature("u1", sig)).toBe(false);
    expect(decrypt(encrypt("fresh"))).toBe("fresh");
  });

  it("derives different keys for tokens and sessions", () => {
    expect(keyFor("fl/tokens").equals(keyFor("fl/session"))).toBe(false);
    expect(keyFor("fl/tokens").equals(keyFor("fl/tokens", SECRET_B))).toBe(false);
    expect(keyFor("fl/tokens")).toHaveLength(32);
  });

  it("signs deterministically and verifies in constant time", () => {
    const sig = sign("u1");
    expect(sign("u1")).toBe(sig);
    expect(verifySignature("u1", sig)).toBe(true);
    expect(verifySignature("u2", sig)).toBe(false);
    expect(verifySignature("u1", sig.slice(1))).toBe(false); // length mismatch
    expect(verifySignature("u1", (sig[0] === "A" ? "B" : "A") + sig.slice(1))).toBe(false);
  });

  it("refuses to work without a secret or with a short one", () => {
    vi.stubEnv("AUTH_SECRET", "");
    expect(() => encrypt("x")).toThrow(/AUTH_SECRET/);
    expect(() => sign("x")).toThrow(/AUTH_SECRET/);
    vi.stubEnv("AUTH_SECRET", "too-short");
    expect(() => encrypt("x")).toThrow(/at least 32/);
    vi.stubEnv("AUTH_SECRET", SECRET_A);
    vi.stubEnv("AUTH_SECRET_PREVIOUS", "short");
    expect(() => decrypt(encrypt("x"))).toThrow(/AUTH_SECRET_PREVIOUS/);
  });

  it("makes url-safe random tokens of the requested size", () => {
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken(24)).toHaveLength(32);
  });
});

describe("decryptDetailed", () => {
  it("says whether a value needs rewriting under the current secret", () => {
    const OLD = "old-secret-that-is-long-enough-0123456789abcdef";
    const NEW = "new-secret-that-is-long-enough-0123456789abcdef";
    vi.stubEnv("AUTH_SECRET", OLD);
    const underOld = encrypt("t");
    vi.stubEnv("AUTH_SECRET", NEW);
    vi.stubEnv("AUTH_SECRET_PREVIOUS", OLD);
    expect(decryptDetailed(underOld)).toEqual({ plain: "t", current: false });
    expect(decryptDetailed(encrypt("t"))).toEqual({ plain: "t", current: true });
  });
});
