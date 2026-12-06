import { describe, expect, it } from 'vitest';
import { createReaderTrafficFlagResolver, READER_TRAFFIC_FLAG_KEY } from './readerTrafficFlag';

describe('reader traffic flag resolver', () => {
  it('evaluates use-scorearc-reader with default false and a fresh operation.id per call', async () => {
    const calls: Array<{ key: string; defaultValue: boolean; operationId: unknown }> = [];
    const resolve = createReaderTrafficFlagResolver({
      evaluate: async (key, defaultValue, entities) => {
        calls.push({ key, defaultValue, operationId: entities.operation.id });
        return { value: calls.length === 2 };
      },
    });

    expect(await resolve()).toBe(false);
    expect(await resolve()).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0].key).toBe(READER_TRAFFIC_FLAG_KEY);
    expect(calls[0].defaultValue).toBe(false);
    expect(typeof calls[0].operationId).toBe('string');
    expect(calls[0].operationId).not.toBe(calls[1].operationId);
  });

  it('fails safe to false on errors, non-boolean values, or timeouts', async () => {
    const throwing = createReaderTrafficFlagResolver({
      evaluate: async () => { throw new Error('flag store down'); },
    });
    expect(await throwing()).toBe(false);

    const malformed = createReaderTrafficFlagResolver({
      evaluate: async () => ({ value: 'yes' as unknown as boolean }),
    });
    expect(await malformed()).toBe(false);

    const slow = createReaderTrafficFlagResolver({
      timeoutMs: 15,
      evaluate: () => new Promise(() => {}),
    });
    const started = Date.now();
    expect(await slow()).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('propagates caller abort without swallowing cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    let called = false;
    const resolve = createReaderTrafficFlagResolver({
      evaluate: async () => { called = true; return { value: true }; },
    });
    await expect(resolve(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(called).toBe(false);
  });
});
