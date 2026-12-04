import { describe, expect, it } from "vitest";
import { identityFromIdToken } from "./google";

const token = (claims: Record<string, unknown>) =>
  ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");

describe("identityFromIdToken", () => {
  it("takes the first name from given_name only", () => {
    expect(identityFromIdToken(token({ sub: "g1", given_name: " Min-jun ", name: "Kim Min-jun" }))).toEqual({
      googleUserId: "g1", givenName: "Min-jun", firstName: "Min-jun",
    });
    // Without given_name the full name still seeds the display name, but it is not a first name.
    expect(identityFromIdToken(token({ sub: "g1", name: "Kim Min-jun" }))).toEqual({
      googleUserId: "g1", givenName: "Kim Min-jun", firstName: null,
    });
  });

  it("refuses a token without a subject", () => {
    expect(() => identityFromIdToken(token({ given_name: "Ada" }))).toThrow();
  });
});
