import { createClient } from '@vercel/flags-core';
import { abortable } from './scoreboardWindow';

export const READER_TRAFFIC_FLAG_KEY = 'use-scorearc-reader';
const DEFAULT_FLAG_TIMEOUT_MS = 250;

export interface ReaderTrafficEntities {
  operation: { id: string };
}

export type ReaderTrafficEvaluate = (
  flagKey: string,
  defaultValue: boolean,
  entities: ReaderTrafficEntities,
) => Promise<{ value?: boolean }>;

export type ReaderTrafficResolver = (signal?: AbortSignal) => Promise<boolean>;

/**
 * Evaluates the server-side `use-scorearc-reader` Vercel Flag once per logical
 * operation using a fresh `operation.id` so Vercel Flags' 0–100% split routes
 * operations directly to ScoreArc Reader (`true`) or ESPN (`false`).
 * Any timeout, SDK error, or non-boolean result fails safe to `false` (ESPN).
 */
export function createReaderTrafficFlagResolver(options: {
  sdkKey?: string;
  evaluate?: ReaderTrafficEvaluate;
  timeoutMs?: number;
}): ReaderTrafficResolver {
  const timeoutMs = options.timeoutMs ?? DEFAULT_FLAG_TIMEOUT_MS;
  const runEvaluate: ReaderTrafficEvaluate = options.evaluate ?? (() => {
    if (!options.sdkKey?.trim()) throw new Error('FLAGS SDK key is required');
    const client = createClient<ReaderTrafficEntities>(options.sdkKey);
    return (key, defaultValue, entities) => client.evaluate<boolean>(key, defaultValue, entities);
  })();

  return async (signal?: AbortSignal): Promise<boolean> => {
    signal?.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const pending = runEvaluate(READER_TRAFFIC_FLAG_KEY, false, {
        operation: { id: crypto.randomUUID() },
      });
      // Prevent an unhandled rejection if the timeout or abort wins first.
      void pending.catch(() => {});
      const timed = new Promise<{ value: boolean }>((resolve) => {
        timer = setTimeout(() => resolve({ value: false }), timeoutMs);
      });
      const result = await (signal
        ? abortable(Promise.race([pending, timed]), signal)
        : Promise.race([pending, timed]));
      return typeof result?.value === 'boolean' ? result.value : false;
    } catch (error) {
      if (signal?.aborted) throw error;
      return false;
    } finally {
      clearTimeout(timer);
    }
  };
}
