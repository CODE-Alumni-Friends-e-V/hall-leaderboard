import { describe, expect, it } from "vitest";
import { addDays, localDateOf } from "./types";

describe("localDateOf", () => {
  it("shifts an instant into the wearer's local calendar day", () => {
    expect(localDateOf("2026-08-08T23:30:00Z", "+02:00")).toBe("2026-08-09");
    expect(localDateOf("2026-08-08T03:30:00Z", "-05:00")).toBe("2026-08-07");
    expect(localDateOf("2026-08-08T23:30:00Z", "Z")).toBe("2026-08-08");
    expect(localDateOf("2026-08-08T23:30:00Z", null)).toBe("2026-08-08");
  });

  it("treats a malformed offset as UTC and refuses an unparseable instant", () => {
    expect(localDateOf("2026-08-08T23:30:00Z", "abc")).toBe("2026-08-08");
    expect(() => localDateOf("yesterday", "+02:00")).toThrow(/Unparseable/);
  });
});

describe("date helpers", () => {
  it("adds days across month ends", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});
