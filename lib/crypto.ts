import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";

/**
 * Secrets at rest and signed values, from one configured secret.
 *
 * Two subkeys are derived from AUTH_SECRET, one for encrypting stored OAuth
 * tokens and one for signing cookies, so a weakness or leak in one use never
 * touches the other. Ciphertext carries a version so the format can change;
 * a rotation sets AUTH_SECRET to the new value and AUTH_SECRET_PREVIOUS to
 * the old one, and everything written under the old secret keeps working
 * until it is rewritten, instead of every sync and every session failing at
 * once. Version 0 (no prefix) is the pre-rotation format, read only.
 *
 * Derivation is HMAC-SHA256(secret, purpose): with a high-entropy secret this
 * is the HKDF extract step, and it uses nothing beyond what every runtime the
 * app targets provides.
 */

export const MIN_SECRET_LENGTH = 32;
const VERSION = "1";

export type Purpose = "fl/tokens" | "fl/session";

function secret(name: "AUTH_SECRET" | "AUTH_SECRET_PREVIOUS"): string | null {
  const value = process.env[name]?.trim();
  if (!value) {
    if (name === "AUTH_SECRET") throw new Error("AUTH_SECRET is not set");
    return null;
  }
  if (value.length < MIN_SECRET_LENGTH) throw new Error(`${name} must be at least ${MIN_SECRET_LENGTH} characters`);
  return value;
}

/** Current secret first, then the previous one during a rotation window. */
function secrets(): string[] {
  const current = secret("AUTH_SECRET")!;
  const previous = secret("AUTH_SECRET_PREVIOUS");
  return previous && previous !== current ? [current, previous] : [current];
}

/** The subkey for one purpose under one secret. Exported for tests and audits. */
export function keyFor(purpose: Purpose, from: string = secrets()[0]): Buffer {
  return createHmac("sha256", from).update(purpose).digest();
}

/** The single key every value was written with before version 1. */
function legacyKey(from: string): Buffer {
  return createHash("sha256").update(from).digest();
}

// OAuth tokens are encrypted at rest so a leaked DB dump alone can't read Google data.
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor("fl/tokens"), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(".");
}

function open(key: Buffer, iv: Buffer, tag: Buffer, ct: Buffer): string {
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

/**
 * The plaintext, and whether the ciphertext was written under the current
 * secret in the current format. `current: false` means it must be rewritten
 * before AUTH_SECRET_PREVIOUS is dropped (lib/sync.ts rewrapStaleTokens).
 */
export function decryptDetailed(stored: string): { plain: string; current: boolean } {
  const parts = stored.split(".");
  let keys: Buffer[];
  let encoded: string[];
  const versioned = parts.length === 4 && parts[0] === VERSION;
  if (versioned) {
    keys = secrets().map((s) => keyFor("fl/tokens", s));
    encoded = parts.slice(1);
  } else if (parts.length === 3) {
    keys = secrets().map(legacyKey);
    encoded = parts;
  } else {
    throw new Error("unrecognised ciphertext format");
  }
  const [iv, tag, ct] = encoded.map((p) => Buffer.from(p, "base64"));
  let lastError: unknown = null;
  for (const [i, key] of keys.entries()) {
    try {
      return { plain: open(key, iv, tag, ct), current: versioned && i === 0 };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("decryption failed");
}

export function decrypt(stored: string): string {
  return decryptDetailed(stored).plain;
}

function hmac(key: Buffer, value: string): string {
  return createHmac("sha256", key).update(value).digest("base64url");
}

export function sign(value: string): string {
  return hmac(keyFor("fl/session"), value);
}

/** True under the current secret or, during a rotation, the previous one. */
export function verifySignature(value: string, signature: string): boolean {
  const actual = Buffer.from(signature);
  return secrets().some((s) => {
    const expected = Buffer.from(hmac(keyFor("fl/session", s), value));
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  });
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
