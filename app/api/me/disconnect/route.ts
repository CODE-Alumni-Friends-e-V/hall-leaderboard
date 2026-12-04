import { deleteMember } from "@/lib/accounts";
import { assertSameOrigin, handler, HttpError, redirectTo } from "@/lib/http";
import { clearSession, currentUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Full disconnect: revokes every provider, removes the Supabase Auth user
 * where configured, and deletes the member row with everything that cascades
 * from it. See deleteMember in lib/accounts.ts.
 */
export const POST = handler(async (req) => {
  assertSameOrigin(req);
  const userId = await currentUserId();
  if (!userId) throw new HttpError(401, "unauthorized");
  await deleteMember(userId);
  await clearSession();
  return redirectTo("/?disconnected=1", 303);
});
