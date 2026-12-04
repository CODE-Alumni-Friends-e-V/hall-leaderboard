import { redirect } from "next/navigation";
import { listMembers, requireAdmin } from "@/lib/admin";
import { HttpError } from "@/lib/http";
import AdminView from "./AdminView";

export const dynamic = "force-dynamic";

/**
 * The admin's three levers: rename, hide or show, remove. Every action is a
 * form to a route that checks the origin and the admin flag again; nothing
 * here is trusted on its own. Removing sits behind a second confirmation in
 * the row's menu so a stray tap cannot delete a member.
 */
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  let adminId: string;
  try {
    adminId = (await requireAdmin()).id;
  } catch (e) {
    // Only "not you" sends the visitor home; a real failure must surface.
    if (e instanceof HttpError) redirect("/");
    throw e;
  }
  const [members, params] = await Promise.all([listMembers(), searchParams]);
  return <AdminView members={members} adminId={adminId} params={params} />;
}
