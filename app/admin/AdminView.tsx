import Avatar from "@/components/Avatar";
import Icon from "@/components/Icon";
import type { MemberRow } from "@/lib/admin";
import { todayIso } from "@/lib/clock";
import { STALE_AFTER_DAYS } from "@/lib/leaderboards";
import { containsName, NAME_MAX } from "@/lib/names";
import { PROVIDER_LABELS } from "@/lib/providers/types";

const first = (v: string | string[] | undefined): string => (typeof v === "string" ? v : "");

const joinedOn = (at: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(at);

/** Days between a member's newest data and today. */
function daysBehind(newest: string, today: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${newest}T00:00:00Z`)) / 86_400_000);
}

function newestLabel(days: number): string {
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;
}

/** The members table, given the rows: every lever is a form to a route that checks again. */
export default function AdminView({ members, adminId, params }: { members: MemberRow[]; adminId: string; params: Record<string, string | string[] | undefined> }) {
  const query = first(params.q).trim().toLowerCase();
  // The first name others see is searchable too: it is what the wall shows.
  const shown = query
    ? members.filter((m) => `${m.user.displayName} ${m.user.firstName ?? ""}`.toLowerCase().includes(query))
    : members;
  const today = todayIso();
  const notice =
    first(params.error) === "name"
      ? { tone: "down" as const, text: `That name can't be shown. Use 2 to ${NAME_MAX} letters, spaces, hyphens, apostrophes or dots.` }
      : first(params.removed)
        ? { tone: "done" as const, text: "Member removed. Their tokens were revoked and every row deleted." }
        : null;

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <h1 className="large-title">Members</h1>
          <p className="mt-2.5 max-w-[720px] text-[17px] leading-relaxed text-label-2">
            {members.length} {members.length === 1 ? "member" : "members"}, newest first. Hiding takes someone off the hall screen and boards; they keep their page and history.
          </p>
        </div>
        <form method="get" role="search" className="flex w-full items-center gap-2 rounded-[10px] bg-elevated px-3.5 py-2.5 sm:w-[280px]">
          <Icon name="search" size={16} className="text-label-2" />
          <input name="q" defaultValue={first(params.q)} placeholder="Search members" aria-label="Search members" className="w-full bg-transparent text-[15px] placeholder:text-label-2 focus:outline-none" />
        </form>
      </header>

      {notice && (
        <p role="status" className={`flex items-center gap-3 rounded-[14px] px-4 py-3.5 text-[15px] ${notice.tone === "down" ? "bg-down-wash" : "bg-grouped"}`}>
          <Icon name={notice.tone === "down" ? "circle-alert" : "check"} size={20} className={notice.tone === "down" ? "text-down" : "text-up"} />
          {notice.text}
        </p>
      )}

      <div className="grouped">
        <div className="hidden gap-4 px-6 py-3.5 text-[13px] font-semibold text-label-2 md:flex">
          <span className="flex-1">Member</span>
          <span className="w-[200px]">Device</span>
          <span className="w-[180px]">Newest data</span>
          <span className="w-[140px]">Joined</span>
          <span className="w-[120px]">On the wall</span>
          <span className="w-11" />
        </div>
        <ul className="rows border-t border-separator md:border-t">
          {shown.map(({ user, sources, newestDay }) => {
            const behind = newestDay ? daysBehind(newestDay, today) : null;
            const stale = behind != null && behind >= STALE_AFTER_DAYS;
            const shownOnWall = user.publicDisplay;
            return (
              <li key={user.id} className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
                <span className={`flex min-w-0 flex-1 items-center gap-3 ${shownOnWall ? "" : "opacity-50"}`}>
                  <Avatar name={user.displayName} size={32} />
                  <span className="truncate text-[15px] font-semibold">{user.displayName}</span>
                  {user.firstName && !containsName(user.displayName, user.firstName) && (
                    <span className="truncate text-[13px] text-label-2">shown as &ldquo;{user.firstName}&rdquo;</span>
                  )}
                  {user.isAdmin && <span className="rounded-md bg-elevated px-2 py-0.5 text-xs font-semibold text-label-2">Admin</span>}
                  {!shownOnWall && <span className="rounded-md bg-elevated px-2 py-0.5 text-xs font-semibold text-label-2">Hidden</span>}
                </span>
                <span className="hidden w-[200px] text-[15px] md:block">{sources.length ? sources.map((s) => PROVIDER_LABELS[s]).join(", ") : "No device"}</span>
                <span className={`flex w-auto items-center gap-1.5 text-[15px] md:w-[180px] ${stale ? "font-semibold text-down" : "text-label-2"}`}>
                  {stale && <Icon name="triangle-alert" size={14} />}
                  {behind == null ? "None yet" : newestLabel(behind)}
                </span>
                <span className="hidden w-[140px] text-[15px] text-label-2 md:block">{joinedOn(user.createdAt)}</span>
                <form method="post" action={`/api/admin/members/${user.id}/display`} className="w-auto md:w-[120px]">
                  <input type="hidden" name="value" value={shownOnWall ? "hide" : "show"} />
                  <button
                    role="switch"
                    aria-checked={shownOnWall}
                    aria-label={`Show ${user.displayName} on the wall`}
                    className={`flex h-[31px] w-[51px] items-center rounded-full p-0.5 transition-colors ${shownOnWall ? "justify-end bg-[var(--switch-on)]" : "justify-start bg-[var(--switch-off)]"}`}
                  >
                    <span className="h-[27px] w-[27px] rounded-full bg-white shadow" />
                  </button>
                </form>
                <details className="group relative w-11">
                  <summary className="grid h-8 w-11 place-items-center rounded-lg text-label-2 hover:bg-elevated group-open:bg-elevated" aria-label={`More for ${user.displayName}`}>
                    <Icon name="ellipsis" size={20} />
                  </summary>
                  <div className="absolute right-0 top-10 z-20 w-[280px] overflow-hidden rounded-[14px] bg-elevated shadow-2xl">
                    <form method="post" action={`/api/admin/members/${user.id}/name`} className="flex items-center gap-2 border-b border-separator px-4 py-3">
                      <input name="displayName" defaultValue={user.displayName} maxLength={NAME_MAX} required aria-label="Display name" className="min-w-0 flex-1 rounded-lg bg-grouped px-3 py-2 text-[15px] focus:outline-none" />
                      <button className="flex items-center gap-1.5 text-[15px] font-semibold">
                        <Icon name="pencil" size={15} />
                        Rename
                      </button>
                    </form>
                    {user.id !== adminId && (
                      <details className="group/remove">
                        <summary className="flex h-11 items-center justify-between px-4 text-[15px] text-down">
                          Remove and delete data
                          <Icon name="trash" size={17} />
                        </summary>
                        <form method="post" action={`/api/admin/members/${user.id}/remove`} className="px-4 pb-4">
                          <p className="mb-3 text-[13px] leading-relaxed text-label-2">Revokes their tokens and deletes every row, as if they deleted themselves.</p>
                          <button className="w-full rounded-xl bg-[var(--down-text)] px-3 py-2.5 text-[15px] font-semibold text-white">Yes, remove {user.displayName}</button>
                        </form>
                      </details>
                    )}
                  </div>
                </details>
              </li>
            );
          })}
          {shown.length === 0 && <li className="px-6 py-10 text-center text-[15px] text-label-2">No member matches &ldquo;{first(params.q)}&rdquo;.</li>}
        </ul>
      </div>
    </div>
  );
}
