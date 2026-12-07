import { describe, it, expect } from 'vitest';
import { TtlCache } from './cache';

describe('TtlCache', () => {
  it('returns a value before it expires', () => {
    let t = 0;
    const c = new TtlCache<number>(() => t);
    c.set('k', 42, 100);
    t = 50;
    expect(c.get('k')).toBe(42);
  });

  it('returns undefined after expiry', () => {
    let t = 0;
    const c = new TtlCache<number>(() => t);
    c.set('k', 42, 100);
    t = 150;
    expect(c.get('k')).toBeUndefined();
  });

  it('returns undefined for an unknown key', () => {
    const c = new TtlCache<number>(() => 0);
    expect(c.get('missing')).toBeUndefined();
  });

  it('returns a value when now() equals expires (boundary)', () => {
    let t = 0;
    const c = new TtlCache<number>(() => t);
    c.set('k', 42, 100);
    t = 100; // expires = 0 + 100 = 100; now() === expires → NOT expired (impl uses >)
    expect(c.get('k')).toBe(42);
  });

  it('evicts the least recently used entry at its capacity', () => {
    const c = new TtlCache<number>(() => 0);
    c.set('oldest', 0, 100);
    for (let i = 1; i < 500; i++) c.set(`k${i}`, i, 100);
    expect(c.get('oldest')).toBe(0);

    c.set('new', 500, 100);

    expect(c.get('k1')).toBeUndefined();
    expect(c.get('oldest')).toBe(0);
    expect(c.get('new')).toBe(500);
  });

  it('coalesces concurrent cold misses into one upstream load (singleflight)', async () => {
    let calls = 0;
    const gate = Promise.withResolvers<number>();
    const c = new TtlCache<number>(() => 0);

    const a = c.load('k', async () => { calls++; return { value: await gate.promise, ttlMs: 100 }; });
    const b = c.load('k', async () => { calls++; return { value: 999, ttlMs: 100 }; });
    gate.resolve(42);

    expect(await Promise.all([a, b])).toEqual([42, 42]);
    expect(calls).toBe(1);
    expect(c.get('k')).toBe(42);
  });

  it('serves stale values immediately during SWR while refreshing once in the background', async () => {
    let t = 0;
    let calls = 0;
    const refresh = Promise.withResolvers<number>();
    const c = new TtlCache<number>(() => t);
    c.set('k', 1, 100, 200);

    t = 150; // past fresh (100), inside staleUntil (300)
    expect(c.get('k')).toBeUndefined();
    const first = await c.load('k', async () => {
      calls++;
      return { value: await refresh.promise, ttlMs: 100, staleMs: 200 };
    }, { allowStale: true });
    const second = await c.load('k', async () => {
      calls++;
      return { value: 999, ttlMs: 100, staleMs: 200 };
    }, { allowStale: true });

    expect(first).toBe(1);
    expect(second).toBe(1);
    expect(calls).toBe(1);

    refresh.resolve(2);
    await Promise.resolve();
    await Promise.resolve();
    expect(c.get('k')).toBe(2);
  });

  it('preserves the stale entry when a background refresh fails', async () => {
    let t = 0;
    const c = new TtlCache<number>(() => t);
    c.set('k', 7, 100, 200);
    t = 150;

    const value = await c.load('k', async () => { throw new Error('upstream down'); }, { allowStale: true });
    await Promise.resolve();
    expect(value).toBe(7);
    expect(c.getSWR('k')).toEqual({ value: 7, stale: true });
  });
});
