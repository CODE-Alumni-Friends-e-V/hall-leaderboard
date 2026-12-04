import type { User } from "@/db/schema";
import { firstNameOf, NAME_MAX } from "@/lib/names";

/**
 * The display name and first name as an editable grouped list, the way
 * Settings edits a field in place. One form, one Save. Other people see
 * only the first name, so the hint says so, and a first
 * name that is a guess (`firstNameCheck`) asks the member to confirm it.
 */
export default function ProfileCard({ user }: { user: User }) {
  const shown = firstNameOf(user.displayName, user.firstName);
  return (
    <form method="post" action="/api/me/profile" className="flex flex-col gap-2.5" id="profile">
      <div className="flex items-center justify-between px-1">
        <h3 className="text-[17px] font-semibold">Profile</h3>
        <button className="text-[17px] font-semibold text-label hover:opacity-80">Save</button>
      </div>
      {user.firstNameCheck && (
        <p role="status" className="rounded-[14px] bg-elevated px-4 py-3 text-[15px] leading-relaxed">
          Is &ldquo;{shown}&rdquo; your first name? It&apos;s the only part of your name other people see. Correct it below if not, then Save.
        </p>
      )}
      <div className="rows grouped !rounded-[18px]">
        <label className="flex h-[52px] items-center gap-4 px-5">
          <span className="shrink-0 text-[17px]">Display name</span>
          <input name="displayName" defaultValue={user.displayName} maxLength={NAME_MAX} required className="input" aria-label="Display name" />
        </label>
        <label className="flex h-[52px] items-center gap-4 px-5">
          <span className="shrink-0 text-[17px]">First name</span>
          <input name="firstName" defaultValue={shown} maxLength={NAME_MAX} required className="input" aria-label="First name" />
        </label>
      </div>
      <p className="px-1 text-[13px] leading-relaxed text-label-2">
        Other members and visitors, on the boards and the hall screen, see only your first name, exactly as you type it: &ldquo;{shown}&rdquo;, with the initial of your last name added if someone else has the same first name. Your display name is for you and the admins. {NAME_MAX} letters at most.
      </p>
    </form>
  );
}
