import { universityStatus } from "@/lib/accounts";
import { assertSameOrigin, handler, redirectTo } from "@/lib/http";
import { clearSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/** Ends the app session and, in university mode, the Supabase one it came from. */
export const POST = handler(async (req) => {
  assertSameOrigin(req);
  try {
    if (universityStatus() === "on") await (await supabaseServer()).auth.signOut();
  } catch (e) {
    console.error("Supabase sign-out failed (app session cleared anyway):", e);
  }
  await clearSession();
  return redirectTo("/", 303);
});
