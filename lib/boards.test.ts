import { describe, expect, it } from "vitest";
import { BOARD_META, boardMeta, formatEntry, ringPctOf } from "./boards";

describe("boards", () => {
  it("lists the four boards in display order with a scale and a range each", () => {
    expect(BOARD_META.map((m) => m.key)).toEqual(["strain", "sleep", "recovery", "health"]);
    for (const m of BOARD_META) {
      expect(m.scale.max).toBeGreaterThan(m.scale.min);
      expect(m.range).not.toBe("");
    }
  });

  it("calls the recovery board Recovery, never Battery", () => {
    expect(boardMeta("recovery").title).toBe("Recovery");
    for (const m of BOARD_META) {
      expect(`${m.title} ${m.subtitle}`).not.toMatch(/batter/i);
    }
  });

  it("states what each number is out of", () => {
    expect(BOARD_META.map((m) => m.range)).toEqual(["0\u201321", "0\u2013100", "0\u2013100", "100 = average"]);
  });

  it("fills rings against each board's own scale", () => {
    expect(ringPctOf(boardMeta("strain").scale, 21)).toBe(100);
    expect(ringPctOf(boardMeta("strain").scale, 10.5)).toBe(50);
    expect(ringPctOf(boardMeta("recovery").scale, 99)).toBe(99);
    expect(ringPctOf(boardMeta("health").scale, 100)).toBe(50); // group average is half a ring
    expect(ringPctOf(boardMeta("health").scale, 200)).toBe(100); // clamped
    expect(ringPctOf(boardMeta("health").scale, 0)).toBe(0); // clamped
  });

  it("formats the number only, and formatEntry adds the unit", () => {
    expect(boardMeta("strain").format(12.345)).toBe("12.3");
    expect(boardMeta("sleep").format(83.6)).toBe("84");
    expect(boardMeta("health").format(104.4)).toBe("104");
    expect(BOARD_META.map((m) => m.unit)).toEqual(["", "", "", ""]);
    expect(formatEntry({ value: "12.3", unit: "" })).toBe("12.3");
    expect(formatEntry({ value: "12.3", unit: "x" })).toBe("12.3 x");
  });
});
