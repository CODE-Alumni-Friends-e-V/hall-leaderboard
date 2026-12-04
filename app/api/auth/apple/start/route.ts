import { appleEnabled, MembershipRequiredError, needsCodeSignIn, resolveAccount, universityStatus } from "@/lib/accounts";
import { startPairing } from "@/lib/apple";
import { assertSameOrigin, connectRedirect, fail, handler, inviteIsValid, readFormBounded, redirectTo } from "@/lib/http";
import { currentUserId, setSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/** A destructive action is never a GET: links cannot start a pairing. */
export async function GET() {
  return fail(405, "method not allowed");
}

/**
 * Starts an Apple Watch pairing from the form on /apple.
 *
 * There is no Apple OAuth to sign in with — HealthKit has no server side at all
 * — so the account is created here and identified by a bearer token the phone
 * claims with a short code. The member is signed in immediately, so they can set
 * their name while the phone side is still being set up.
 */
export const POST = handler(async (req) => {
  if (!appleEnabled()) return fail(404, "not found");
  assertSameOrigin(req);

  // The invite code gates legacy mode only; in university mode the signed-in
  // CODE member is the whole gate, exactly as for the OAuth device flows.
  const legacy = universityStatus() === "off";
  const invite = legacy ? ((await readFormBounded(req)).get("invite") ?? "") : "";
  if (legacy && !inviteIsValid(invite)) return connectRedirect("invite");
  if (await needsCodeSignIn()) return connectRedirect("code_first", invite);

  let userId: string;
  try {
    ({ user: { id: userId } } = await resolveAccount({
      provider: "apple",
      providerUserId: crypto.randomUUID(),
      sessionUserId: await currentUserId(),
    }));
  } catch (e) {
    if (e instanceof MembershipRequiredError) return connectRedirect("code_first", invite);
    throw e;
  }

  const pairCode = await startPairing(userId);
  await setSession(userId);
  return redirectTo(`/apple?code=${pairCode}`, 303);
});
