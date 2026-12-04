import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMemo, memoTtl } from "./memo";

beforeEach(() => {
  clearMemo();
  vi.useFakeTimers({ now: new Date("2026-09-04T12:00:00Z"), toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("memoTtl", () => {
  it("runs the function once inside the window and again after it", async () => {
    let calls = 0;
    const fn = async () => ++calls;
    expect(await memoTtl("k", 1000, fn)).toBe(1);
    expect(await memoTtl("k", 1000, fn)).toBe(1);
    vi.setSystemTime(new Date("2026-09-04T12:00:01.001Z"));
    expect(await memoTtl("k", 1000, fn)).toBe(2);
  });

  it("shares one in-flight promise between concurrent callers", async () => {
    let calls = 0;
    const fn = () =>
      new Promise<number>((resolve) => {
        calls += 1;
        setTimeout(() => resolve(calls), 0);
      });
    vi.useRealTimers();
    const [a, b] = await Promise.all([memoTtl("burst", 1000, fn), memoTtl("burst", 1000, fn)]);
    expect([a, b]).toEqual([1, 1]);
  });

  it("does not cache a failure", async () => {
    let calls = 0;
    const fn = async () => {
      calls += 1;
      if (calls === 1) throw new Error("db down");
      return "ok";
    };
    await expect(memoTtl("f", 1000, fn)).rejects.toThrow("db down");
    expect(await memoTtl("f", 1000, fn)).toBe("ok");
  });

  it("clears everything or by prefix", async () => {
    let calls = 0;
    const fn = async () => ++calls;
    await memoTtl("boards:a", 1000, fn);
    await memoTtl("hall:b", 1000, fn);
    clearMemo("boards:");
    expect(await memoTtl("boards:a", 1000, fn)).toBe(3);
    expect(await memoTtl("hall:b", 1000, fn)).toBe(2);
    clearMemo();
    expect(await memoTtl("hall:b", 1000, fn)).toBe(4);
  });
});
