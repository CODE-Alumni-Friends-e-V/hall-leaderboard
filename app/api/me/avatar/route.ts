import { NextResponse } from "next/server";
import { assertSameOrigin, handler, HttpError, readJsonBounded } from "@/lib/http";
import { updateAvatar } from "@/lib/members";
import { currentUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

export const POST = handler(async (req) => {
  assertSameOrigin(req);
  const userId = await currentUserId();
  if (!userId) throw new HttpError(401, "unauthorized");
  const options = await updateAvatar(userId, await readJsonBounded(req, 8 * 1024));
  return NextResponse.json({ ok: true, options });
});
