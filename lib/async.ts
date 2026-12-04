/**
 * Runs `fn` over `items` with at most `limit` in flight, preserving order.
 *
 * The sync path is I/O-bound (a token refresh plus a few provider calls per
 * member), so waiting on members one at a time is pure latency; running all
 * hundred at once trips the runtime's outgoing-connection cap. Four in flight
 * keeps the daily cron fast and leaves headroom for the database connection.
 *
 * `fn` is expected not to throw: `syncUser` folds its own failures into the
 * result it returns, so one member's bad day never aborts the batch. A `fn`
 * that does throw rejects the whole call, by design — swallowing it here
 * would hide a programming error.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`limit must be a positive integer, got ${limit}`);
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
