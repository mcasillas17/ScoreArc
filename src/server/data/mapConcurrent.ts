/** Bounds concurrent reads while retaining input order for tied matches and stories. */
export async function mapConcurrent<T, R>(items: readonly T[], limit: number, read: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  async function worker() {
    try {
      while (next < items.length) {
        const index = next++;
        results[index] = await read(items[index]);
      }
    } catch (error) {
      // A failed read can trigger a source fallback while other workers finish.
      next = items.length;
      throw error;
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
