import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appUrl,
  assertSameOrigin,
  connectRedirect,
  fail,
  FORM_MAX_BYTES,
  handler,
  HttpError,
  inviteIsValid,
  readFormBounded,
  readJsonBounded,
  readTextBounded,
  redirectTo,
  timingSafeEqualStrings,
  toResponse,
} from "./http";

const post = (headers: Record<string, string> = {}, body?: string) =>
  new NextRequest("https://board.example/api/x", { method: "POST", headers, body });

beforeEach(() => vi.stubEnv("APP_URL", "https://board.example/"));
afterEach(() => vi.unstubAllEnvs());

describe("appUrl", () => {
  it("comes from APP_URL without a trailing slash", () => {
    expect(appUrl()).toBe("https://board.example");
  });

  it("defaults for development but refuses to guess in production", () => {
    vi.stubEnv("APP_URL", "");
    expect(appUrl()).toBe("http://localhost:3000");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => appUrl()).toThrow(HttpError);
  });
});

describe("assertSameOrigin", () => {
  it("accepts the app's own origin and nothing else", () => {
    expect(() => assertSameOrigin(post({ origin: "https://board.example" }))).not.toThrow();
    expect(() => assertSameOrigin(post({ origin: "https://evil.example" }))).toThrow(HttpError);
    expect(() => assertSameOrigin(post({ origin: "http://board.example" }))).toThrow(/cross-origin/);
  });

  it("falls back to the referer and refuses a request with neither", () => {
    expect(() => assertSameOrigin(post({ referer: "https://board.example/me" }))).not.toThrow();
    expect(() => assertSameOrigin(post({ referer: "https://evil.example/me" }))).toThrow(HttpError);
    expect(() => assertSameOrigin(post({ referer: "not a url" }))).toThrow(HttpError);
    expect(() => assertSameOrigin(post())).toThrow(HttpError);
  });

  it("reports 403", () => {
    try {
      assertSameOrigin(post());
    } catch (e) {
      expect((e as HttpError).status).toBe(403);
    }
  });
});

describe("timingSafeEqualStrings", () => {
  it("compares whole strings, including length", () => {
    expect(timingSafeEqualStrings("abc", "abc")).toBe(true);
    expect(timingSafeEqualStrings("abc", "abd")).toBe(false);
    expect(timingSafeEqualStrings("abc", "ab")).toBe(false);
    expect(timingSafeEqualStrings("", "")).toBe(true);
  });
});

describe("redirectTo and connectRedirect", () => {
  it("land on the app's own origin whatever the request said", () => {
    const res = redirectTo("/me", 303);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://board.example/me");
    expect(redirectTo("/?disconnected=1").headers.get("location")).toBe("https://board.example/?disconnected=1");
  });

  it("names the error and keeps the invite", () => {
    const res = connectRedirect("state", "SECRET");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://board.example/connect?error=state&invite=SECRET");
  });

  it("drops the invite when there is none and escapes what it keeps", () => {
    expect(connectRedirect("denied").headers.get("location")).toBe("https://board.example/connect?error=denied");
    expect(connectRedirect("denied", "a&b=c").headers.get("location")).toBe("https://board.example/connect?error=denied&invite=a%26b%3Dc");
  });
});

describe("inviteIsValid", () => {
  it("admits the exact code and nothing else, and nobody when unset", () => {
    vi.stubEnv("INVITE_CODE", "SECRET");
    expect(inviteIsValid("SECRET")).toBe(true);
    expect(inviteIsValid("secret")).toBe(false);
    expect(inviteIsValid("")).toBe(false);
    expect(inviteIsValid(null)).toBe(false);
    vi.stubEnv("INVITE_CODE", "");
    expect(inviteIsValid("")).toBe(false);
  });
});

describe("readFormBounded", () => {
  it("parses a small url-encoded form and refuses a large one", async () => {
    const form = await readFormBounded(post({}, "displayName=Ada&avatarEmoji=%F0%9F%A6%8A"));
    expect(form.get("displayName")).toBe("Ada");
    await expect(readFormBounded(post({ "content-length": String(FORM_MAX_BYTES + 1) }, "a=b"))).rejects.toMatchObject({ status: 413 });
    await expect(readFormBounded(post({}, `a=${"x".repeat(FORM_MAX_BYTES)}`))).rejects.toMatchObject({ status: 413 });
  });
});

describe("handler", () => {
  const ctx = { params: Promise.resolve({}) };
  it("turns an HttpError into its response and lets other errors propagate", async () => {
    const guarded = handler(async () => {
      throw new HttpError(403, "no");
    });
    const res = await guarded(post(), ctx);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "no" });
    const broken = handler(async () => {
      throw new TypeError("bug");
    });
    await expect(broken(post(), ctx)).rejects.toThrow(TypeError);
  });
});

describe("readJsonBounded", () => {
  it("parses a small body", async () => {
    expect(await readJsonBounded(post({}, '{"a":1}'), 100)).toEqual({ a: 1 });
  });

  it("refuses oversized bodies by declared and by actual length", async () => {
    const big = JSON.stringify({ pad: "x".repeat(200) });
    await expect(readJsonBounded(post({ "content-length": "5000" }, "{}"), 100)).rejects.toMatchObject({ status: 413 });
    await expect(readJsonBounded(post({}, big), 100)).rejects.toMatchObject({ status: 413 });
  });

  it("reports malformed JSON as a 400", async () => {
    await expect(readJsonBounded(post({}, "{nope"), 100)).rejects.toMatchObject({ status: 400 });
  });
});

describe("streamed request limits", () => {
  it.each([undefined, "1"])("stops and cancels at the byte limit with Content-Length %s", async (length) => {
    let reads = 0;
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads++;
        if (reads > 10) controller.close();
        else controller.enqueue(new Uint8Array(4));
      },
      cancel,
    }, { highWaterMark: 0 });
    const req = new NextRequest("https://board.example/api/x", {
      method: "POST", body, headers: length ? { "content-length": length } : {},
    });
    await expect(readTextBounded(req, 8)).rejects.toMatchObject({ status: 413 });
    expect(reads).toBe(3);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it("rejects a declared oversized body without pulling from its stream", async () => {
    const pull = vi.fn();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 });
    const req = new NextRequest("https://board.example/api/x", {
      method: "POST", body, headers: { "content-length": "9" },
    });
    await expect(readTextBounded(req, 8)).rejects.toMatchObject({ status: 413 });
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(["reject", "hang"])("preserves a prompt 413 when cancellation can %s", async (mode) => {
    const body = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(9)); },
      cancel() {
        return mode === "reject" ? Promise.reject(new Error("cancel failed")) : new Promise<void>(() => {});
      },
    }, { highWaterMark: 0 });
    const req = new NextRequest("https://board.example/api/x", { method: "POST", body });
    await expect(readTextBounded(req, 8)).rejects.toMatchObject({ status: 413 });
    expect(body.locked).toBe(false);
  });

  it("preserves UTF-8 split across chunks and accepts exactly the byte limit", async () => {
    const text = "a🌙z";
    const bytes = new TextEncoder().encode(text);
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset === bytes.length) controller.close();
        else controller.enqueue(bytes.slice(offset, ++offset));
      },
    });
    const req = new NextRequest("https://board.example/api/x", { method: "POST", body });
    expect(await readTextBounded(req, bytes.length)).toBe(text);
    expect(await readTextBounded(post(), 8)).toBe("");
  });
});

describe("fail and toResponse", () => {
  it("turn an HttpError into a JSON error and leave other errors alone", async () => {
    const res = toResponse(new HttpError(418, "teapot"))!;
    expect(res.status).toBe(418);
    expect(await res.json()).toEqual({ error: "teapot" });
    expect(toResponse(new Error("other"))).toBeNull();
    expect(fail(401, "unauthorized").status).toBe(401);
  });
});
