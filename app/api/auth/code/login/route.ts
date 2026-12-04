import { NextResponse } from "next/server";
import { universityStatus } from "@/lib/accounts";
import { appUrl, connectRedirect } from "@/lib/http";
import { eligibleDomain, supabaseServer } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/**
 * Starts the university sign-in: a Google OAuth roundtrip brokered by
 * Supabase Auth, restricted to the university Workspace domain. This is the
 * account members return with — the wearable is only a data source. The CODE
 * account is the whole gate in this mode: no invite code is asked for here or
 * anywhere else, so the link on the TV and the link a friend forwards are the
 * same link.
 */
export async function GET() {
  if (universityStatus() !== "on") return connectRedirect("code_unconfigured");

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      // The bare path, so Supabase's redirect allow list can name it exactly.
      redirectTo: `${appUrl()}/api/auth/code/callback`,
      skipBrowserRedirect: true,
      queryParams: {
        // Chooser hint only — the callback verifies the domain server-side.
        hd: eligibleDomain(),
        prompt: "select_account",
      },
    },
  });
  if (error || !data?.url) {
    console.error("Supabase sign-in start failed:", error);
    return connectRedirect("code_start");
  }
  return NextResponse.redirect(data.url);
}
