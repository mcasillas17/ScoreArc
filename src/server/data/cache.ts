const MAX_ENTRIES = 500;

interface CacheEntry<T> {
  value: T;
  expires: number;
  staleUntil: number;
}

export class TtlCache<T> {
  private store = new Map<string, CacheEntry<T>>();
  private pending = new Map<string, Promise<T>>();

  constructor(private now: () => number = () => Date.now()) {}

  delete(key: string): void {
    this.store.delete(key);
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    const t = this.now();
    if (t > entry.expires) {
      if (t > entry.staleUntil) this.store.delete(key);
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  /**
   * Read an entry including its stale-while-revalidate window when configured.
   * Fresh entries return `stale: false`; entries past `expires` but within
   * `staleUntil` return `stale: true` so callers can serve immediately while
   * refreshing in the background.
   */
  getSWR(key: string): { value: T; stale: boolean } | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    const t = this.now();
    if (t > entry.staleUntil) {
      this.store.delete(key);
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return { value: entry.value, stale: t > entry.expires };
  }

  set(key: string, value: T, ttlMs: number, staleMs = 0): void {
    this.store.delete(key);
    while (this.store.size >= MAX_ENTRIES) {
      const oldestKey = this.store.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
    const expires = this.now() + ttlMs;
    this.store.set(key, { value, expires, staleUntil: expires + Math.max(0, staleMs) });
  }

  /**
   * Coalesce concurrent misses for the same key (singleflight) and optionally
   * serve stale values while triggering one background refresh.
   */
  load<V extends T>(
    key: string,
    loader: () => Promise<{ value: V; ttlMs: number; staleMs?: number }>,
    options?: { allowStale?: boolean; signal?: AbortSignal },
  ): Promise<V> {
    options?.signal?.throwIfAborted();
    if (options?.allowStale) {
      const hit = this.getSWR(key);
      if (hit) {
        if (hit.stale && !this.pending.has(key)) {
          void this.startLoad(key, loader).catch(() => {
            // Keep the last known good value on a failed background refresh.
          });
        }
        return Promise.resolve(hit.value as V);
      }
    } else {
      const hit = this.get(key);
      if (hit !== undefined) return Promise.resolve(hit as V);
    }

    const existing = this.pending.get(key) as Promise<V> | undefined;
    const inflight = existing ?? this.startLoad(key, loader);
    if (!options?.signal) return inflight;
    const signal = options.signal;
    return new Promise<V>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      inflight.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  private startLoad<V extends T>(
    key: string,
    loader: () => Promise<{ value: V; ttlMs: number; staleMs?: number }>,
  ): Promise<V> {
    const read = loader()
      .then(({ value, ttlMs, staleMs }) => {
        if (ttlMs > 0 || (staleMs ?? 0) > 0) this.set(key, value, ttlMs, staleMs);
        return value;
      })
      .finally(() => {
        if (this.pending.get(key) === read) this.pending.delete(key);
      });
    this.pending.set(key, read);
    return read;
  }
}
