import { describe, expect, it } from "vitest";
import { HAIR, sanitizeAvatarOptions } from "./avatar";

describe("sanitizeAvatarOptions", () => {
  it("keeps only known fields with values from the fixed pools", () => {
    const out = sanitizeAvatarOptions({
      hair: HAIR[0],
      hairColor: "e5d7a3",
      skinColor: "not-a-colour",
      eyes: "variant01",
      glasses: "none",
      unknownField: "x",
      backgroundColor: "<script>",
    });
    expect(out).toEqual({ hair: HAIR[0], hairColor: "e5d7a3", eyes: "variant01", glasses: "none" });
  });

  it("returns an empty object for anything that is not an object", () => {
    expect(sanitizeAvatarOptions(null)).toEqual({});
    expect(sanitizeAvatarOptions("hair")).toEqual({});
    expect(sanitizeAvatarOptions([1, 2])).toEqual({});
  });
});
