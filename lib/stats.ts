/** Small numeric helpers shared by the scoring modules. Pure, no I/O. */

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function avg(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Mean of at least `min` readings, else null. The scoring code treats fewer
 * readings than that as "no normal yet" rather than as a normal.
 */
export function meanOf(values: number[], min: number): number | null {
  return values.length >= min ? avg(values) : null;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Keeps the numbers out of a nullable list. */
export function present(values: (number | null | undefined)[]): number[] {
  return values.filter((v): v is number => v != null);
}
