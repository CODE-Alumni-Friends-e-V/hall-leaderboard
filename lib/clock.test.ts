import { describe, expect, it } from "vitest";
import { isoDaysAgo, lastNDates, shiftIso, todayIso } from "./clock";

describe("clock", () => {
  it("reports the Berlin calendar day, not the UTC one", () => {
    expect(todayIso(new Date("2026-09-04T23:30:00Z"))).toBe("2026-09-05"); // CEST, +2
    expect(todayIso(new Date("2026-09-04T21:59:59Z"))).toBe("2026-09-04");
    expect(todayIso(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01"); // CET, +1
    expect(todayIso(new Date("2026-12-31T22:59:59Z"))).toBe("2026-12-31");
  });

  it("handles the DST switches", () => {
    // Clocks go forward on 2026-03-29 and back on 2026-10-25.
    expect(todayIso(new Date("2026-03-29T00:30:00Z"))).toBe("2026-03-29");
    expect(todayIso(new Date("2026-03-28T23:30:00Z"))).toBe("2026-03-29");
    expect(todayIso(new Date("2026-10-25T22:30:00Z"))).toBe("2026-10-25");
    expect(todayIso(new Date("2026-10-25T23:30:00Z"))).toBe("2026-10-26");
  });

  it("does calendar arithmetic on ISO dates", () => {
    expect(shiftIso("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(isoDaysAgo(7, new Date("2026-09-04T23:30:00Z"))).toBe("2026-08-29");
  });

  it("lists the last n days oldest first, ending today", () => {
    expect(lastNDates(3, new Date("2026-09-04T12:00:00Z"))).toEqual(["2026-09-02", "2026-09-03", "2026-09-04"]);
  });
});
