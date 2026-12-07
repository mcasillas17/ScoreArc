export interface ConcurrencyPool {
  run<T>(task: () => Promise<T>): Promise<T>;
}

/**
 * Shared semaphore so independent sections (matches, leaders, news) stay
 * within one global in-flight cap while dynamically reusing slots freed when
 * faster sections finish.
 */
export function createConcurrencyPool(limit: number): ConcurrencyPool {
  let active = 0;
  const queue: (() => void)[] = [];
  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (active < limit) {
        active++;
      } else {
        await new Promise<void>(resolve => queue.push(resolve));
      }
      try {
        return await task();
      } finally {
        const next = queue.shift();
        if (next) next();
        else active--;
      }
    },
  };
}

/** Bounds concurrent reads while retaining input order for tied matches and stories. */
export async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  read: (item: T) => Promise<R>,
  pool?: ConcurrencyPool,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  async function worker() {
    try {
      while (next < items.length) {
        const index = next++;
        const item = items[index];
        results[index] = pool ? await pool.run(() => read(item)) : await read(item);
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
