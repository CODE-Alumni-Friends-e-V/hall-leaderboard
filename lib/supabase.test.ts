import type { User as AuthUser } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { universityIdentityOf, workspaceDomainOf } from "./supabase";

/** What Supabase hands back for a CODE Workspace account signed in through Google. */
const student = (over: Record<string, unknown> = {}) =>
  ({
    id: "auth-1",
    email: "ada@code.berlin",
    email_confirmed_at: "2026-01-01T00:00:00Z",
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: { given_name: "Ada", family_name: "Lovelace", name: "Ada Lovelace" },
    identities: [{ provider: "google", identity_data: { custom_claims: { hd: "code.berlin" } } }],
    ...over,
  }) as unknown as AuthUser;

describe("workspaceDomainOf", () => {
  it("reads the hd claim from Google identities only, wherever Supabase filed it", () => {
    expect(workspaceDomainOf(student())).toBe("code.berlin");
    expect(workspaceDomainOf(student({ identities: [{ provider: "google", identity_data: { hd: "CODE.berlin" } }] }))).toBe("code.berlin");
    expect(workspaceDomainOf(student({ identities: [{ provider: "github", identity_data: { custom_claims: { hd: "code.berlin" } } }] }))).toBeNull();
    expect(workspaceDomainOf(student({ identities: [] }))).toBeNull();
  });
});

describe("universityIdentityOf", () => {
  it("accepts a confirmed Google account on the domain with the Workspace claim, composing the name", () => {
    expect(universityIdentityOf(student(), "code.berlin")).toEqual({ authId: "auth-1", givenName: "Ada", familyName: "Lovelace", firstName: "Ada" });
  });

  it("falls back to the full name without an initial when there is no given name", () => {
    const only = student({ user_metadata: { name: "Ada Lovelace", family_name: "Lovelace" } });
    expect(universityIdentityOf(only, "code.berlin")).toEqual({ authId: "auth-1", givenName: "Ada Lovelace", familyName: null, firstName: null });
    expect(universityIdentityOf(student({ user_metadata: {} }), "code.berlin")).toEqual({ authId: "auth-1", givenName: null, familyName: null, firstName: null });
  });

  it("refuses a look-alike address, a foreign domain, a non-Google sign-in and an unconfirmed address", () => {
    expect(universityIdentityOf(student({ identities: [{ provider: "google", identity_data: {} }] }), "code.berlin")).toBeNull();
    expect(
      universityIdentityOf(
        student({ email: "ada@other.example", identities: [{ provider: "google", identity_data: { custom_claims: { hd: "other.example" } } }] }),
        "code.berlin",
      ),
    ).toBeNull();
    expect(universityIdentityOf(student({ app_metadata: { provider: "email", providers: ["email"] } }), "code.berlin")).toBeNull();
    expect(universityIdentityOf(student({ email_confirmed_at: null }), "code.berlin")).toBeNull();
    expect(universityIdentityOf(student({ email: "ada@code.berlin.evil.example" }), "code.berlin")).toBeNull();
  });
});
