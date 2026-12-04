/** Legacy portrait preferences retained for existing records and older clients.
 * No image generation or rendering runs in the application. */

const range = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(2, "0")}`);

export const HAIR_LONG = range("long", 26);
export const HAIR_SHORT = range("short", 19);
export const HAIR = [...HAIR_SHORT, ...HAIR_LONG];
export const HAIR_COLORS = ["e5d7a3", "b9a05f", "ac6511", "ab2a18", "6a4e35", "562306", "0e0e0e"];
// The full range: members pick their own.
export const SKIN_COLORS = ["ffdbb4", "f2d3b1", "ecad80", "d08b5b", "ae5d29", "9e5622", "763900", "614335"];
export const EYES = range("variant", 26);
export const EYEBROWS = range("variant", 15);
export const MOUTH = range("variant", 30);
export const GLASSES = range("variant", 5);
export const EARRINGS = range("variant", 6);
export const FEATURES = ["freckles", "blush", "birthmark", "mustache"];
export const BACKGROUNDS = ["ffd5dc", "cdeaf7", "d1f4d9", "ffe6b3", "e6dbff", "ffd9c0", "d9f1ee", "1B2328"];

export const NONE = "none";
export const BALD = "bald";

export interface AvatarOptions {
  hair?: string;
  hairColor?: string;
  skinColor?: string;
  eyes?: string;
  eyebrows?: string;
  mouth?: string;
  glasses?: string;
  earrings?: string;
  features?: string;
  backgroundColor?: string;
}

/** Field → allowed values. Anything outside these is dropped, never rendered. */
const POOLS: Record<keyof AvatarOptions, string[]> = {
  hair: [...HAIR, BALD],
  hairColor: HAIR_COLORS,
  skinColor: SKIN_COLORS,
  eyes: EYES,
  eyebrows: EYEBROWS,
  mouth: MOUTH,
  glasses: [...GLASSES, NONE],
  earrings: [...EARRINGS, NONE],
  features: [...FEATURES, NONE],
  backgroundColor: [...BACKGROUNDS, NONE],
};

/** Keeps only known fields with whitelisted values — the trust boundary. */
export function sanitizeAvatarOptions(input: unknown): AvatarOptions {
  if (!input || typeof input !== "object") return {};
  const out: AvatarOptions = {};
  for (const [field, pool] of Object.entries(POOLS) as [keyof AvatarOptions, string[]][]) {
    const value = (input as Record<string, unknown>)[field];
    if (typeof value === "string" && pool.includes(value)) out[field] = value;
  }
  return out;
}
