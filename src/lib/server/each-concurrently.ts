/**
 * Runs `work` over `items`, at most `limit` at a time, in their order. A failure is the item's own: `work` catches it, and one
 * that escapes stops only its lane's next items, never the others.
 */
export async function eachConcurrently<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  const lanes = Array.from({ length: Math.max(0, Math.min(Math.trunc(limit) || 1, items.length)) }, async () => {
    while (next < items.length) await work(items[next++]);
  });
  await Promise.allSettled(lanes);
}
