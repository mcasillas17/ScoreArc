import { httpHealthEnabled, withHealthContext, type HealthContext } from '@/lib/telemetry/http';
import type { CompetitionSeason } from './competitions';
import type { ReaderTrafficResolver } from './readerTrafficFlag';
import type { DataStore } from './store';
import { abortable } from './scoreboardWindow';
import { createRequestBudget, ReaderFailure, type ReaderFailureReason, type RequestBudget } from './readerTransport';

export interface SourceContext { signal: AbortSignal; budget: RequestBudget }
interface SelectionDependencies {
  source?: 'espn' | 'reader' | 'flag';
  resolveReader?: ReaderTrafficResolver;
  espn: DataStore;
  reader: (ctx: SourceContext) => DataStore;
  fallback?: (ctx: SourceContext) => DataStore;
  readerApiKey?: string;
  fetch?: typeof fetch;
  readerTimeoutMs?: number;
  totalTimeoutMs?: number;
  onFallback?: (reason: ReaderFailureReason) => void;
  onReaderResource?: HealthContext['onReaderResource'];
}
type Endpoint = Exclude<keyof DataStore, 'getNews'>;
type Read = <T>(method: Endpoint, rc: CompetitionSeason, args: (string | number | undefined)[],
  load: (source: DataStore) => Promise<T>, signal?: AbortSignal) => Promise<T>;
type Runner = <T>(callback: (store: DataStore) => Promise<T>, signal?: AbortSignal, maxConcurrent?: number) => Promise<T>;
const operations = new WeakMap<object, Runner>();
const readerOperations = new WeakSet<object>();
const selectedAttempts = new WeakSet<object>();
export const isReaderOperationStore = (store: object): boolean => readerOperations.has(store);
/** Required collections must preserve failures in both controlled attempts. */
export const isSelectedDataStore = (store: object): boolean => operations.has(store) || selectedAttempts.has(store);

function bindDataReads(read: Read, news: DataStore['getNews']): DataStore {
  return {
    getMatches: (rc, range, signal) => read('getMatches', rc, [range], s => s.getMatches(rc, range, signal), signal),
    getFixtures: (rc, range, signal) => read('getFixtures', rc, [range], s => s.getFixtures(rc, range, signal), signal),
    getLiveWindow: (rc, signal) => read('getLiveWindow', rc, [], s => s.getLiveWindow(rc, signal), signal),
    getUpcoming: (rc, limit, signal) => read('getUpcoming', rc, [limit], s => s.getUpcoming(rc, limit, signal), signal),
    getEditionTeams: rc => read('getEditionTeams', rc, [], s => s.getEditionTeams(rc)),
    getStandings: rc => read('getStandings', rc, [], s => s.getStandings(rc)),
    getBracket: rc => read('getBracket', rc, [], s => s.getBracket(rc)),
    getMatchSummary: (rc, id, home, away, signal) => read('getMatchSummary', rc, [id, home, away], s => s.getMatchSummary(rc, id, home, away, signal), signal),
    getLeaders: rc => read('getLeaders', rc, [], s => s.getLeaders(rc)),
    getNews: news,
    getTeam: (rc, id) => read('getTeam', rc, [id], s => s.getTeam(rc, id)),
    getSquad: (rc, id, freshness) => read('getSquad', rc, [id, freshness], s => s.getSquad(rc, id, freshness)),
    getPlayer: (rc, id, rosterTeamId, signal, onOverview) => read('getPlayer', rc, [id, rosterTeamId],
      s => onOverview ? s.getPlayer(rc, id, rosterTeamId, signal, onOverview) : s.getPlayer(rc, id, rosterTeamId, signal), signal),
  };
}

// ESPN-only pages can render individual empty sections. A selected source
// failure must reach the operation immediately so its siblings can be aborted.
export function pageSection<T>(source: DataStore, read: Promise<T>, empty: T): Promise<T> {
  return isSelectedDataStore(source) ? read : read.catch(() => empty);
}

/** A bound store keeps nested helpers in the same attempt and fallback budget. */
export async function runDataOperation<S extends object, T>(store: S, callback: (source: S) => Promise<T>, signal?: AbortSignal, maxConcurrent?: number): Promise<T> {
  signal?.throwIfAborted();
  const run = operations.get(store);
  return run ? run(source => callback(source as S & DataStore), signal, maxConcurrent) : callback(store);
}

export function createSelectedDataStore(deps: SelectionDependencies): DataStore {
  if (deps.source !== 'reader' && deps.source !== 'flag') return deps.espn;
  if (deps.source === 'flag' && !deps.resolveReader) throw new Error('resolveReader is required for flag source');
  const run: Runner = async (callback, caller, maxConcurrent) => {
    caller?.throwIfAborted();
    if (deps.source === 'flag') {
      const useReader = await deps.resolveReader!(caller);
      caller?.throwIfAborted();
      if (!useReader) {
        return await (caller ? abortable(callback(deps.espn), caller) : callback(deps.espn));
      }
    }
    const operationId = crypto.randomUUID();
    const total = new AbortController();
    const timer = setTimeout(() => total.abort(new ReaderFailure('timeout')), deps.totalTimeoutMs ?? 25_000);
    const signal = caller ? AbortSignal.any([caller, total.signal]) : total.signal;
    const budget = createRequestBudget({ fetch: deps.fetch, signal, maxConcurrent, readerApiKey: deps.readerApiKey });
    const attempt = new AbortController();
    const readerTimer = setTimeout(() => attempt.abort(new ReaderFailure('timeout')), deps.readerTimeoutMs ?? 5_000);
    const readerSignal = AbortSignal.any([signal, attempt.signal]);
    const health = {
      operationId,
      ...(httpHealthEnabled() && deps.onReaderResource ? { onReaderResource: deps.onReaderResource } : {}),
    };
    return withHealthContext(health, async () => {
      try {
        const reader = deps.reader({ signal: readerSignal, budget });
        readerOperations.add(reader);
        selectedAttempts.add(reader);
        try {
          return await abortable(callback(reader), readerSignal);
        } catch (error) {
          caller?.throwIfAborted();
          signal.throwIfAborted();
          const failure = attempt.signal.aborted ? new ReaderFailure('timeout') : error;
          if (!(failure instanceof ReaderFailure) || !failure.fallback) throw failure;
          attempt.abort(failure);
          clearTimeout(readerTimer);
          deps.onFallback?.(failure.reason);
          // Keep this attempt's strict required-read policy off the shared ESPN
          // instance. Optional ESPN enrichment still uses its existing policy.
          const fallback = { ...(deps.fallback?.({ signal, budget }) ?? deps.espn) };
          selectedAttempts.add(fallback);
          return await abortable(callback(fallback), signal);
        }
      } finally {
        clearTimeout(readerTimer); clearTimeout(timer);
        attempt.abort(); total.abort();
      }
    });
  };
  const store = bindDataReads((_method, _scope, _args, read, signal) => run(read, signal), deps.espn.getNews);
  operations.set(store, run);
  return store;
}
