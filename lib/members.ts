import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { type AvatarOptions, sanitizeAvatarOptions } from "./avatar";
import { HttpError } from "./http";
import { clearMemo } from "./memo";
import { normalizeDisplayName, normalizeFirstName } from "./names";

/**
 * Who appears on a public surface.
 *
 * One filter for the boards, the Hall, the trends and the newcomer slide:
 * members an admin has hidden are left out everywhere, except that a member
 * always sees themself on their own page. The board reads are memoised on the
 * full member list (lib/memo.ts), so the filter runs in memory on that list
 * rather than as a second query per viewer.
 */
export function visibleTo<T extends { id: string; publicDisplay: boolean }>(
  users: readonly T[],
  viewerId: string | null | undefined,
): T[] {
  return users.filter((u) => u.publicDisplay || u.id === viewerId);
}

/** Some emoji are several code points; eight covers every one. */
export const EMOJI_MAX_LEN = 8;

/** The display rule as a boundary: a refused name is a 400 that names the field. */
export function requireDisplayName(raw: string): string {
  const displayName = normalizeDisplayName(raw);
  if (!displayName) throw new HttpError(400, "name");
  return displayName;
}

/** The same for the first name others see, where one letter is enough. */
export function requireFirstName(raw: string): string {
  const firstName = normalizeFirstName(raw);
  if (!firstName) throw new HttpError(400, "first_name");
  return firstName;
}

/**
 * The member's own edits: name under the display rule. Accept the legacy
 * portrait seed from older clients; the current form omits it and preserves
 * the stored value.
 * A refused name is a 400 that names the field; nothing is written.
 */
export async function updateProfile(
  userId: string,
  input: { displayName: string; avatarEmoji: string | null; firstName?: string | null },
): Promise<void> {
  const displayName = requireDisplayName(input.displayName);
  // The first name others see, checked by the same rule.
  // Saving it is the member's confirmation, so the check flag clears. Older
  // forms send no first name and leave it as it is.
  const firstName = input.firstName == null ? undefined : requireFirstName(input.firstName);
  const avatarEmoji = input.avatarEmoji == null ? undefined : input.avatarEmoji.trim().slice(0, EMOJI_MAX_LEN) || "🙂";
  await db()
    .update(schema.users)
    .set({
      displayName,
      ...(firstName === undefined ? {} : { firstName, firstNameCheck: false }),
      ...(avatarEmoji === undefined ? {} : { avatarEmoji }),
    })
    .where(eq(schema.users.id, userId));
  clearMemo();
}

/** Saves character-builder picks; unknown fields and values are dropped, no picks means the seeded portrait. */
export async function updateAvatar(userId: string, body: unknown): Promise<AvatarOptions> {
  const options = sanitizeAvatarOptions(body);
  await db()
    .update(schema.users)
    .set({ avatarOptions: Object.keys(options).length ? options : null })
    .where(eq(schema.users.id, userId));
  clearMemo();
  return options;
}
