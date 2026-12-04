/**
 * The display-name rule. What appears on the wall is a name,
 * never a payload: letters from any script, marks, spaces, apostrophes,
 * hyphens and dots; two to twenty-four graphemes. Format characters (bidi
 * overrides, zero-width joiners) are stripped before the check so they can
 * neither hide inside a name nor pad it. Names are not unique: identity is
 * the account, the TV always shows the avatar, and two "Anna K." are
 * harmless.
 */
export const NAME_MIN = 2;
export const NAME_MAX = 24;
/**
 * Marks a single grapheme may carry. Real scripts stack two or three (a
 * Devanagari syllable with a nukta, a virama and a vowel sign; Vietnamese
 * tone plus quality); "Zalgo" text stacks dozens and spills over every line
 * above and below it on the wall.
 */
export const MARKS_PER_GRAPHEME_MAX = 4;

const ALLOWED = /^[\p{L}\p{M} '\-.]+$/u;
const MARK = /\p{M}/u;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const graphemes = (s: string): string[] => [...segmenter.segment(s)].map((g) => g.segment);
const overMarked = (g: string): boolean => [...g].filter((ch) => MARK.test(ch)).length > MARKS_PER_GRAPHEME_MAX;

/** Cleaned name, or null when it cannot be shown. */
export function normalizeDisplayName(raw: string, min = NAME_MIN): string | null {
  const cleaned = raw.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
  if (!cleaned || !ALLOWED.test(cleaned)) return null;
  const parts = graphemes(cleaned);
  if (parts.some(overMarked)) return null;
  return parts.length >= min && parts.length <= NAME_MAX ? cleaned : null;
}

/**
 * A first name by the same rule, but one grapheme is enough: "明" is a
 * whole given name in Chinese, as "J" can be in English.
 */
export function normalizeFirstName(raw: string): string | null {
  return normalizeDisplayName(raw, 1);
}

/**
 * "Anna K." when the family name starts with a letter, "Anna" otherwise,
 * null without a usable given name. A one-letter family name still gives
 * its initial.
 */
function composeName(given: string | null | undefined, family: string | null | undefined): string | null {
  const first = given ? normalizeDisplayName(graphemes(given.trim()).slice(0, NAME_MAX).join("")) : null;
  if (!first) return null;
  const [initial] = family ? graphemes(family.normalize("NFKC").replace(/\p{Cf}/gu, "").trim()) : [];
  return (initial && /^\p{L}/u.test(initial) && normalizeDisplayName(`${first} ${initial}.`)) || first;
}

/**
 * The name a new member starts with: "Anna K." when both names are known,
 * "Anna" otherwise, "New Member" when nothing usable came through. Long
 * names are cut to the limit rather than refused — this is a default, and
 * the member can edit it.
 */
export function defaultDisplayName(given: string | null | undefined, family?: string | null): string {
  return composeName(given, family) ?? "New Member";
}

/**
 * A display name's words, after the same clean-up the name rule applies.
 * A dot between two letters separates words too, so "Anna.Kowalski" is two
 * words, as a handle would be, and so does a dot inside a run of
 * punctuation ("Anna..Kowalski", "Anna-.Kowalski"); a letter may end in a
 * vowel sign, as in Devanagari. "Anna K." and "J. R." are unchanged.
 */
const wordsOf = (name: string): string[] =>
  name
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .trim()
    .split(/\s+|(?<=[\p{L}\p{M}])[.'\-]*\.[.'\-]*(?=\p{L})/u)
    .filter((word) => word.length > 0);

/**
 * How two first names compare: "max", "Max", "Max." and "Mäx" are the same
 * name to a reader, and so are "İsmail" and "Ismail". Only accents on
 * Latin, Greek and Cyrillic letters are dropped: elsewhere a mark can be
 * what tells two names apart (राम and रमा, ガク and カク).
 */
const sameFirstKey = (first: string): string =>
  first
    .normalize("NFKD")
    .replace(/(?<=[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{Mn}+/gu, "")
    .replace(/[.'’]/gu, "")
    .toLowerCase();

/** "Jr.", "Sr.", "II" to "IV": not the last name, so not where the initial comes from. */
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;

/**
 * The word of a display name that holds the family name, next to the first
 * name `first`: the last word after it ("Anna Kowalski" → "Kowalski",
 * skipping "Jr." and the like), or the first word when the first name comes
 * later ("Kim Min-jun" with first name "Min-jun" → "Kim"). Null when the
 * display name has nothing besides the first name.
 */
function familyWord(words: string[], first: string): string | null {
  const length = wordsOf(first).length;
  const at = indexOfName(words, first);
  // Family name first: the first name ends the display name ("Kim Min-jun").
  if (at > 0 && at + length === words.length) return words[0];
  const rest = at >= 0 ? words.slice(at + length) : words.slice(1);
  while (rest.length > 1 && SUFFIX.test(rest[rest.length - 1])) rest.pop();
  return rest[rest.length - 1] ?? (at > 0 ? words[0] : null);
}

/** Where the words of `name` start among `words`, ignoring case, accents and hyphens; -1 when absent. */
function indexOfName(words: string[], name: string): number {
  const key = (word: string) => sameFirstKey(word).replace(/-/g, "");
  const keys = words.map(key);
  const nameKeys = wordsOf(name).map(key);
  if (nameKeys.length === 0) return -1;
  for (let i = 0; i + nameKeys.length <= keys.length; i++) {
    if (nameKeys.every((k, j) => keys[i + j] === k)) return i;
  }
  return -1;
}

/** Whether a display name contains a first name as whole words ("Kim Min-jun" contains "Min-jun"). */
export function containsName(displayName: string, firstName: string): boolean {
  return indexOfName(wordsOf(displayName), firstName) >= 0;
}

/**
 * The first name a member shows: the stored one, or the
 * display name's first word while none is stored. The one rule every
 * reader uses, so the boards, /me and the demo agree.
 */
export function firstNameOf(displayName: string, stored: string | null): string {
  return (stored ? wordsOf(stored).join(" ") : "") || wordsOf(displayName)[0] || "";
}

/** A word's capital initial, one grapheme, or null when the word does not start with a letter. */
function initialOf(word: string | null): string | null {
  const [head] = word ? graphemes(word) : [];
  if (!head || !/^\p{L}/u.test(head)) return null;
  // toUpperCase can return more than one letter ("ß" is "SS"): keep the
  // first, unless that is not a letter ("ŉ" starts with an apostrophe).
  const [upper] = graphemes(head.toUpperCase());
  return upper && /^[\p{Lu}\p{Lt}\p{Lo}]/u.test(upper) ? upper : null;
}

/**
 * The names other people see, signed in or not. A member's
 * first name is the one stored for them (users.first_name: their given name
 * from sign-in, or what they set on /me); without one, the first word of
 * the display name, so "Anna Kowalski" and "Anna K." are both "Anna".
 * Where two people in the same set share a first name, each of them gets
 * the initial of their family name, "Anna K.", when the display name has
 * one; otherwise it stays the first name, since names are not unique
 * anyway. Nothing else of the display name leaves this function. Keys are
 * whatever identifies a person in the set; null names stay null, and every
 * key of the input is a key of the result.
 */
export function publicNames<K>(
  people: Iterable<readonly [key: K, displayName: string | null, firstName: string | null]>,
): Map<K, string | null> {
  const split = [...people].map(([key, name, stored]) =>
    name === null ? { key, words: null, first: "" } : { key, words: wordsOf(name), first: firstNameOf(name, stored) });
  const count = new Map<string, number>();
  for (const { first } of split) if (first) count.set(sameFirstKey(first), (count.get(sameFirstKey(first)) ?? 0) + 1);
  return new Map(
    split.map(({ key, words, first }): [K, string | null] => {
      if (words === null) return [key, null];
      if (!first) return [key, ""];
      const initial = (count.get(sameFirstKey(first)) ?? 0) > 1 ? initialOf(familyWord(words, first)) : null;
      return [key, initial ? `${first} ${initial}.` : first];
    }),
  );
}

/**
 * A provider's given name as a stored first name, cleaned
 * and cut to the name rule like the default display name; null when it
 * cannot be used. A given name of several words is kept only when the
 * family name is known and none of them is it ("Anna Lena" with family
 * name "Schulz"): a given-name field holding the whole name ("Anna
 * Kowalski", no family name) would otherwise put the family name on the
 * boards, so then nothing is stored and the member is asked on /me.
 */
export function firstNameFrom(given: string | null | undefined, family?: string | null): string | null {
  const name = given?.trim() ? normalizeFirstName(graphemes(given.trim()).slice(0, NAME_MAX).join("")) : null;
  if (!name || wordsOf(name).length === 1) return name;
  const familyName = family?.trim() ? wordsOf(family) : [];
  if (familyName.length === 0) return null;
  return familyName.some((word) => containsName(name, word)) ? null : name;
}
