import { createServerClient } from "@supabase/ssr";
import { createClient, type User as AuthUser } from "@supabase/supabase-js";
import { cookies } from "next/headers";

/**
 * Supabase is the university sign-in broker, nothing more: it runs the Google
 * OAuth for @<ELIGIBLE_DOMAIN> accounts and stores that one identity. App
 * sessions stay the app's own signed cookie; wearable connections stay in our
 * tables. Whether the mode is on at all is decided by universityStatus() in
 * lib/accounts.ts; this file knows how to talk to Supabase and what a valid
 * university identity looks like.
 */

function required(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

export function eligibleDomain(): string {
  return required("ELIGIBLE_DOMAIN").toLowerCase();
}

/**
 * Server client bound to the request's cookies (PKCE state lives there).
 *
 * The cookies exist only to carry the PKCE verifier out and the session back
 * in; the callback signs out of Supabase as soon as the member is resolved,
 * which is what ends them (the library pins its own max-age). Until then
 * they are HttpOnly and Secure in production, rather than the default of a
 * JavaScript-readable session holding a refresh token and the Google
 * provider token.
 */
export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(required("SUPABASE_URL"), required("SUPABASE_ANON_KEY"), {
    cookieOptions: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (toSet) => {
        for (const { name, value, options } of toSet) {
          store.set(name, value, options);
        }
      },
    },
  });
}

/**
 * The Google Workspace domain Google itself asserted for this account (the
 * `hd` claim), read only from Google identities. Supabase files Google's
 * non-standard claims under `identity_data.custom_claims`; older records had
 * them at the top level. Null when Google made no such claim, which is what
 * every consumer Gmail account looks like.
 */
export function workspaceDomainOf(user: AuthUser): string | null {
  for (const identity of user.identities ?? []) {
    if (identity.provider !== "google") continue;
    const data = (identity.identity_data ?? {}) as Record<string, unknown>;
    const custom = (data.custom_claims ?? {}) as Record<string, unknown>;
    const hd = custom.hd ?? data.hd;
    if (typeof hd === "string" && hd) return hd.toLowerCase();
  }
  return null;
}

export interface UniversityIdentity {
  authId: string;
  /** For the default display name: the given name, or Google's full name without one. */
  givenName: string | null;
  familyName: string | null;
  /** Google's given name only, never the full name. */
  firstName: string | null;
}

const asString = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * The identity a Supabase user is allowed to join with, or null.
 *
 * Three signals must agree, on what Google asserted rather than what the
 * chooser was told: the sign-in came through Google, the address is
 * confirmed and on the eligible domain, AND Google marked the account as
 * managed by that Workspace (the `hd` claim). A Gmail address that merely
 * looks right fails the third. The name is "given" plus "family" when both
 * came through, the full name only when Google sent nothing better.
 */
export function universityIdentityOf(user: AuthUser, domain = eligibleDomain()): UniversityIdentity | null {
  const viaGoogle = user.app_metadata?.provider === "google";
  const onDomain = (user.email ?? "").toLowerCase().endsWith(`@${domain}`) && workspaceDomainOf(user) === domain;
  if (!viaGoogle || !user.email_confirmed_at || !onDomain) return null;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const given = asString(meta.given_name);
  return {
    authId: user.id,
    givenName: given ?? asString(meta.name),
    familyName: given ? asString(meta.family_name) : null,
    firstName: given,
  };
}

/**
 * Removes the Supabase Auth user so a deleted member's email does not outlive
 * their membership. Needs the service-role key, which never reaches the
 * browser; without it this logs and returns false, and the privacy copy must
 * not promise the deletion.
 */
export async function deleteAuthUser(authId: string): Promise<boolean> {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) {
    console.warn("SUPABASE_SERVICE_ROLE_KEY not set; Supabase Auth user kept");
    return false;
  }
  const admin = createClient(required("SUPABASE_URL"), key, { auth: { persistSession: false } });
  const { error } = await admin.auth.admin.deleteUser(authId);
  if (error) {
    console.error("Supabase Auth user deletion failed:", error.message);
    return false;
  }
  return true;
}
