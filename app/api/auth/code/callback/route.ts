import type { NextRequest } from "next/server";
import { anchorsMember, hasConnection, resolveUniversityAccount, universityStatus } from "@/lib/accounts";
import { connectRedirect, redirectTo } from "@/lib/http";
import { currentUserId, setSession } from "@/lib/session";
import { deleteAuthUser, supabaseServer, universityIdentityOf } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/**
 * Finishes the university sign-in: exchange the code, accept the identity
 * only if lib/supabase.ts says it is a university one, resolve the member,
 * sign them in. A confirmed Workspace account is the only thing that admits
 * anyone — there is no invite code in this mode. Supabase keeps the email;
 * only the opaque auth id lands in users. The Supabase session itself is
 * dropped on every exit — the app's own cookie is the session from here on —
 * and an account that was refused is removed from Supabase Auth too, so its
 * address does not linger. A refused account that is already a member's
 * sign-in is kept, because deleting it would cut the member off from their
 * own row for good; so is one whose membership could not be looked up.
 */
export async function GET(req: NextRequest) {
  if (universityStatus() !== "on") return connectRedirect("code_unconfigured");

  const code = req.nextUrl.searchParams.get("code");
  if (!code) return connectRedirect("code_denied");

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data?.user) {
    console.error("Supabase code exchange failed:", error);
    return connectRedirect("code_exchange");
  }

  const identity = universityIdentityOf(data.user);
  if (!identity) {
    await supabase.auth.signOut();
    // Deleting is the one step here that cannot be undone, so a failed lookup keeps the account as well.
    let member: boolean;
    try {
      member = await anchorsMember(data.user.id);
    } catch (e) {
      console.error("University sign-in refused and the membership lookup failed; its Auth user was kept and may need removing by hand:", data.user.id, e);
      return connectRedirect("not_member_domain");
    }
    if (member) console.error("University sign-in refused for a member's account; its Auth user was kept:", data.user.id);
    else await deleteAuthUser(data.user.id);
    return connectRedirect("not_member_domain");
  }

  let userId: string;
  try {
    const { user } = await resolveUniversityAccount({ ...identity, sessionUserId: await currentUserId() });
    userId = user.id;
  } finally {
    // The exchange is done; nothing after this reads the Supabase session.
    await supabase.auth.signOut().catch(() => undefined);
  }

  await setSession(userId);
  // A member with a device lands on their page; anyone else picks one.
  return redirectTo((await hasConnection(userId)) ? "/me" : "/connect");
}
