import { expect, it, vi } from 'vitest';
import { createConcurrencyPool, mapConcurrent } from './mapConcurrent';

it('stops scheduling queued work after a required read fails', async () => {
  let finish!: () => void;
  const running = new Promise<void>(resolve => { finish = resolve; });
  const read = vi.fn(async (i: number) => {
    if (i === 0) throw new Error('unavailable');
    await running;
  });
  await expect(mapConcurrent([0, 1, 2, 3], 2, read)).rejects.toThrow('unavailable');
  finish();
  await running;
  await Promise.resolve();
  expect(read.mock.calls.flat()).toEqual([0, 1]);
});

it('does not start another read when a sibling has already rejected in the same turn', async () => {
  const read = vi.fn(async (i: number) => {
    if (i === 0) throw new Error('unavailable');
  });
  await expect(mapConcurrent([0, 1, 2, 3], 2, read)).rejects.toThrow('unavailable');
  expect(read.mock.calls.flat()).toEqual([0, 1]);
});

it('bounds total concurrency across independent callers sharing one pool without leaking slots', async () => {
  const pool = createConcurrencyPool(4);
  let active = 0;
  let peak = 0;
  const work = async (value: number) => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    return value * 2;
  };
  const [a, b, c] = await Promise.all([
    mapConcurrent([1, 2, 3, 4, 5], 3, work, pool),
    mapConcurrent([6, 7, 8, 9, 10], 2, work, pool),
    mapConcurrent([11, 12, 13, 14, 15], 2, work, pool),
  ]);
  expect(peak).toBeLessThanOrEqual(4);
  expect(active).toBe(0);
  expect(a).toEqual([2, 4, 6, 8, 10]);
  expect(b).toEqual([12, 14, 16, 18, 20]);
  expect(c).toEqual([22, 24, 26, 28, 30]);
});
