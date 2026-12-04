/**
 * A per-process cache with a time to live.
 *
 * The TV re-renders itself every 30 seconds and the boards need three queries
 * plus a scoring pass each time; the answer does not change between two
 * refreshes. One isolate on Workers, or one Node process, serves many of those
 * renders in a row, so a memo in front of the read path removes most of the
 * database traffic without any infrastructure. Writes that should show up at
 * once (a sync, a profile edit, a new member) call clearMemo().
 *
 * Concurrent callers share one in-flight promise, so a burst of TV refreshes
 * after a cold start costs one query, not a dozen. A rejected promise is not
 * cached.
 */
/** How long a board render may be reused. The TV refreshes every 30 s. */
export const MEMO_TTL_MS = 60_000;

const store = new Map<string, { until: number; value: Promise<unknown> }>();

export async function memoTtl<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.until > now) return hit.value as Promise<T>;
  const value = fn();
  store.set(key, { until: now + ttlMs, value });
  try {
    return await value;
  } catch (e) {
    if (store.get(key)?.value === value) store.delete(key);
    throw e;
  }
}

/** Drops every entry, or only those whose key starts with `prefix`. */
export function clearMemo(prefix?: string): void {
  if (prefix === undefined) {
    store.clear();
    return;
  }
  for (const key of [...store.keys()]) if (key.startsWith(prefix)) store.delete(key);
}
