import { NextRequest, NextResponse } from "next/server";
import { DeviceOwnedError, MembershipRequiredError, needsCodeSignIn, resolveAccount, universityStatus } from "./accounts";
import { encrypt } from "./crypto";
import * as google from "./google";
import { connectRedirect, inviteIsValid, redirectTo } from "./http";
import {
  clearFlowCookies,
  type Flow,
  INVITE_COOKIE,
  newState,
  PKCE_COOKIE,
  setFlowCookies,
  stateCookie,
  stateIsValid,
} from "./oauth-state";
import { currentUserId, setSession } from "./session";
import { syncUser } from "./sync";
import * as whoop from "./whoop";

/**
 * Connecting a device is one flow with two providers. The flow — the gate
 * (the invite code in legacy mode, the signed-in CODE member in university
 * mode), signed state, exchange, account resolution, token storage, inline
 * sync, session, cookies — lives here once; what differs
 * per provider is an adapter: how to build the authorize URL, how to
 * exchange the code, and how to identify the account. The route files are
 * one line each, and the next provider is another adapter.
 */

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  grantedScopes: string[];
}

export interface Connected {
  providerUserId: string;
  givenName: string | null;
  /** The provider's given name only. */
  firstName: string | null;
  tokens: TokenSet;
}

/** A failure the flow reports to /connect by name (see errorMessages there). */
export class ConnectError extends Error {
  constructor(
    public readonly reason: string,
    public readonly cause?: unknown,
  ) {
    super(reason);
    this.name = "ConnectError";
  }
}

export interface ProviderAdapter {
  provider: Flow;
  configured(): boolean;
  /** The provider's authorize URL for this state; Google also hands back the PKCE verifier to keep. */
  start(state: string): { url: string; pkceVerifier?: string };
  /** Exchanges the code and identifies the account, throwing ConnectError for the flow's own failure modes. */
  finish(code: string, pkceVerifier: string | undefined): Promise<Connected>;
}

const attempt = async <T>(reason: string, run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (e) {
    throw new ConnectError(reason, e);
  }
};

export const GOOGLE: ProviderAdapter = {
  provider: "google",
  configured: () => Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()),
  start(state) {
    const { verifier, challenge } = google.makePkce();
    return { url: google.buildAuthUrl(state, challenge), pkceVerifier: verifier };
  },
  async finish(code, verifier) {
    if (!verifier) throw new ConnectError("state");
    const tokens = await attempt("exchange", () => google.exchangeCode(code, verifier));
    if (!tokens.refresh_token) throw new ConnectError("no_refresh_token");
    if (!tokens.id_token) throw new ConnectError("no_id_token");
    let identity: ReturnType<typeof google.identityFromIdToken>;
    try {
      identity = google.identityFromIdToken(tokens.id_token);
    } catch {
      throw new ConnectError("no_id_token");
    }
    return {
      providerUserId: identity.googleUserId,
      givenName: identity.givenName,
      firstName: identity.firstName,
      tokens: {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresIn: tokens.expires_in,
        grantedScopes: tokens.scope.split(" ").filter((s) => s.startsWith("https://")),
      },
    };
  },
};

export const WHOOP: ProviderAdapter = {
  provider: "whoop",
  configured: () => whoop.isConfigured(),
  start: (state) => ({ url: whoop.buildAuthUrl(state) }),
  async finish(code) {
    const tokens = await attempt("exchange", () => whoop.exchangeCode(code));
    // Without `offline` there is no refresh token and the connection dies at
    // the first expiry — better to fail now, while the member is here to retry.
    if (!tokens.refresh_token) throw new ConnectError("no_refresh_token");
    const profile = await attempt("whoop_profile", () => whoop.fetchProfile(tokens.access_token));
    return {
      providerUserId: String(profile.user_id),
      givenName: profile.first_name ?? null,
      firstName: profile.first_name ?? null,
      tokens: {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresIn: tokens.expires_in,
        grantedScopes: tokens.scope ? tokens.scope.split(" ").filter(Boolean) : [],
      },
    };
  },
};

/**
 * Step one: the gate, then off to the provider with a signed state.
 *
 * The invite code is the legacy mode's gate and only its gate. University
 * mode neither asks for one nor carries one: membership is the CODE account,
 * so `needsCodeSignIn` is the single check, and a link without a code is a
 * working link.
 */
export async function startConnection(req: NextRequest, adapter: ProviderAdapter): Promise<NextResponse> {
  const legacy = universityStatus() === "off";
  const invite = legacy ? (req.nextUrl.searchParams.get("invite") ?? "") : "";
  if (legacy && !inviteIsValid(invite)) return connectRedirect("invite");
  if (!adapter.configured()) return connectRedirect(`${adapter.provider}_unconfigured`, invite);
  if (await needsCodeSignIn()) return connectRedirect("code_first", invite);

  const state = newState(adapter.provider, await currentUserId());
  const { url, pkceVerifier } = adapter.start(state);
  const res = NextResponse.redirect(url);
  setFlowCookies(res, adapter.provider, state, { invite, pkceVerifier });
  return res;
}

/**
 * Step two: back from the provider. Every exit, success or failure, drops the
 * flow's cookies; every failure names its reason for /connect and keeps the
 * legacy invite, where there is one, so the member lands on the page they
 * came from.
 */
export async function finishConnection(req: NextRequest, adapter: ProviderAdapter): Promise<NextResponse> {
  const { provider } = adapter;
  const params = req.nextUrl.searchParams;
  const sessionUserId = await currentUserId();
  // Legacy mode only: university mode never sets the cookie, and a stale one
  // must not put an invite code back into a URL that has no use for it.
  const invite = universityStatus() === "off" ? req.cookies.get(INVITE_COOKIE)?.value : undefined;
  const fail = (reason: string) => {
    const res = connectRedirect(reason, invite);
    clearFlowCookies(res, provider);
    return res;
  };

  if (params.get("error")) return fail("denied");
  const code = params.get("code");
  const stateOk = stateIsValid(provider, params.get("state"), req.cookies.get(stateCookie(provider))?.value, sessionUserId);
  if (!code || !stateOk) return fail("state");

  try {
    let connected: Connected;
    try {
      connected = await adapter.finish(code, req.cookies.get(PKCE_COOKIE)?.value);
    } catch (e) {
      if (!(e instanceof ConnectError)) throw e;
      if (e.cause) console.error(`${provider} ${e.reason} failed:`, e.cause);
      return fail(e.reason);
    }

    let account;
    try {
      account = await resolveAccount({
        provider,
        providerUserId: connected.providerUserId,
        givenName: connected.givenName,
        firstName: connected.firstName,
        sessionUserId,
        tokens: {
          refreshToken: encrypt(connected.tokens.refreshToken),
          accessToken: encrypt(connected.tokens.accessToken),
          tokenExpiresAt: new Date(Date.now() + connected.tokens.expiresIn * 1000),
          grantedScopes: connected.tokens.grantedScopes,
        },
      });
    } catch (e) {
      if (e instanceof MembershipRequiredError) return fail("code_first");
      if (e instanceof DeviceOwnedError) return fail("device_taken");
      throw e;
    }

    // Inline, so their data is on the boards the moment they land; syncUser
    // never throws, and the cron catches up if it failed.
    await syncUser(account.user, account.token);

    await setSession(account.user.id);
    const res = redirectTo(account.isNew ? "/me?welcome=1" : "/me");
    clearFlowCookies(res, provider);
    return res;
  } catch (e) {
    // A database or network failure after the exchange is a bug or an outage,
    // never the member's doing: log it, drop the flow's cookies, and land them
    // on the join page with a way to try again rather than a bare 500.
    console.error(`${provider} connection failed after the exchange:`, e);
    return fail("error");
  }
}
