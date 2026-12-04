import { describe, expect, it } from "vitest";
import { avg, clamp, meanOf, median, present } from "./stats";

describe("stats", () => {
  it("averages and clamps", () => {
    expect(avg([])).toBeNull();
    expect(avg([1, 2, 3])).toBe(2);
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
  });

  it("requires a minimum number of readings for a mean", () => {
    expect(meanOf([1, 2], 3)).toBeNull();
    expect(meanOf([1, 2, 3], 3)).toBe(2);
  });

  it("takes the median of odd and even counts", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("drops nulls", () => {
    expect(present([1, null, undefined, 2])).toEqual([1, 2]);
  });
});
