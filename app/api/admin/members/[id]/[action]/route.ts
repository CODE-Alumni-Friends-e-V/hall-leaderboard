import type { User } from "@/db/schema";
import { removeMember, renameMember, requireAdmin, setPublicDisplay } from "@/lib/admin";
import { assertSameOrigin, handler, HttpError, readFormBounded, redirectTo } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Each admin action: run it, say where the admin lands afterwards. */
type Action = (admin: User, memberId: string, form: URLSearchParams) => Promise<string>;

const ACTIONS = new Map<string, Action>([
  [
    "name",
    async (admin, id, form) => {
      try {
        await renameMember(admin, id, form.get("displayName") ?? "");
      } catch (e) {
        if (e instanceof HttpError && e.status === 400) return "/admin?error=name";
        throw e;
      }
      return "/admin";
    },
  ],
  [
    "display",
    async (admin, id, form) => {
      const value = form.get("value");
      if (value !== "show" && value !== "hide") throw new HttpError(400, "value must be show or hide");
      await setPublicDisplay(admin, id, value === "show");
      return "/admin";
    },
  ],
  [
    "remove",
    async (admin, id) => {
      await removeMember(admin, id);
      return "/admin?removed=1";
    },
  ],
]);

/** Origin first, then the action must exist, then the admin, then the form. */
export const POST = handler<{ params: Promise<{ id: string; action: string }> }>(async (req, { params }) => {
  assertSameOrigin(req);
  const { id, action } = await params;
  const run = ACTIONS.get(action);
  if (!run) throw new HttpError(404, "no such action");
  const admin = await requireAdmin();
  return redirectTo(await run(admin, id, await readFormBounded(req)), 303);
});
