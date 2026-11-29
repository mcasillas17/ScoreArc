import { expect, it, vi } from 'vitest';
import { mapConcurrent } from './mapConcurrent';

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
