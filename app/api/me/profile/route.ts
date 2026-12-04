import { assertSameOrigin, handler, HttpError, readFormBounded, redirectTo } from "@/lib/http";
import { updateProfile } from "@/lib/members";
import { currentUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

export const POST = handler(async (req) => {
  assertSameOrigin(req);
  const userId = await currentUserId();
  if (!userId) throw new HttpError(401, "unauthorized");

  const form = await readFormBounded(req);
  try {
    await updateProfile(userId, {
      displayName: form.get("displayName") ?? "",
      firstName: form.get("firstName"),
      avatarEmoji: form.get("avatarEmoji"),
    });
  } catch (e) {
    if (e instanceof HttpError && e.status === 400) return redirectTo(`/me?error=${e.message === "first_name" ? "first_name" : "name"}`, 303);
    throw e;
  }
  return redirectTo("/me", 303);
});
