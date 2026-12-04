import { describe, expect, it } from "vitest";
import { mapWithConcurrency } from "./async";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("mapWithConcurrency", () => {
  it("preserves order whatever finishes first", async () => {
    const out = await mapWithConcurrency([30, 5, 15], 3, async (ms) => {
      await sleep(ms);
      return ms * 2;
    });
    expect(out).toEqual([60, 10, 30]);
  });

  it("never runs more than the limit at once, and reaches it", async () => {
    let inFlight = 0;
    let peak = 0;
    await mapWithConcurrency(Array.from({ length: 10 }, (_, i) => i), 4, async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await sleep(5);
      inFlight -= 1;
    });
    expect(peak).toBe(4);
  });

  it("handles an empty list and a limit larger than the list", async () => {
    expect(await mapWithConcurrency([], 4, async (x: number) => x)).toEqual([]);
    expect(await mapWithConcurrency([1, 2], 10, async (x) => x + 1)).toEqual([2, 3]);
  });

  it("passes the index and rejects a bad limit", async () => {
    expect(await mapWithConcurrency(["a", "b"], 1, async (x, i) => `${x}${i}`)).toEqual(["a0", "b1"]);
    await expect(mapWithConcurrency([1], 0, async (x) => x)).rejects.toThrow(RangeError);
  });
});
