import { emitHttpHealth, emitReaderResource } from '@/lib/telemetry/http';
import type { ComparisonEvent } from './readerComparison';
import { createReaderTrafficFlagResolver, type ReaderTrafficResolver } from './readerTrafficFlag';
import type { DataStore } from './store';
import { TtlCache } from './cache';
import { createReaderDataStore } from './apiStore';
import { createSelectedDataStore, type SourceContext } from './sourceSelection';
import { createReaderTransport, readerOrigin, type ReaderResponse, type ReaderFailureReason } from './readerTransport';

/** Evaluated only on the server. A disabled reader is never constructed or probed. */
export function configuredDataStore(options: {
  espn: DataStore;
  fallback: (context: SourceContext) => DataStore;
  env: {
    SCOREARC_DATA_SOURCE?: string;
    SCOREARC_READER_ORIGIN?: string;
    SCOREARC_READER_API_KEY?: string;
    SCOREARC_READER_COMPARE_PERCENT?: string;
    FLAGS?: string;
    NODE_ENV?: string;
  };
  fetch?: typeof fetch;
  now?: () => number;
  resolveReaderFlag?: ReaderTrafficResolver;
  onComparison?: (event: ComparisonEvent) => void;
  onFallback?: (reason: ReaderFailureReason) => void;
}): DataStore {
  const source = options.env.SCOREARC_DATA_SOURCE;
  const flagsKey = options.env.FLAGS?.trim();
  if (source === 'espn') return options.espn;
  const useFlag = source === 'flag' || ((source === undefined || source === '') && Boolean(flagsKey));
  if (!useFlag && (source === undefined || source === '')) return options.espn;
  if (!useFlag && source !== 'reader' && source !== 'compare') throw new Error('Invalid SCOREARC_DATA_SOURCE');
  if (useFlag && !flagsKey && !options.resolveReaderFlag) throw new Error('FLAGS is required when SCOREARC_DATA_SOURCE=flag');
  if (flagsKey && /\s/.test(flagsKey)) throw new Error('Invalid FLAGS');
  const percent = source === 'compare' ? options.env.SCOREARC_READER_COMPARE_PERCENT ?? '10' : '100';
  if (!/^(?:100|[1-9]?\d)$/.test(percent)) throw new Error('Invalid SCOREARC_READER_COMPARE_PERCENT');
  if (!useFlag && percent === '0') return options.espn;
  const origin = readerOrigin(options.env.SCOREARC_READER_ORIGIN, options.env.NODE_ENV === 'production');
  const readerApiKey = options.env.SCOREARC_READER_API_KEY;
  if (readerApiKey && /\s/.test(readerApiKey)) throw new Error('Invalid SCOREARC_READER_API_KEY');
  const cache = new TtlCache<ReaderResponse>(options.now);
  const resolveReader = useFlag
    ? (options.resolveReaderFlag ?? createReaderTrafficFlagResolver({ sdkKey: flagsKey }))
    : undefined;
  return createSelectedDataStore({
    source: useFlag ? 'flag' : source as 'reader' | 'compare',
    resolveReader,
    comparePercent: Number(percent),
    readerApiKey,
    espn: options.espn,
    fallback: options.fallback,
    fetch: options.fetch,
    onFallback: options.onFallback,
    onComparison: options.onComparison,
    onHttp: emitHttpHealth,
    onReaderResource: emitReaderResource,
    reader: ({ signal, budget }) => createReaderDataStore({
      read: createReaderTransport(origin, budget, signal), cache, cacheNamespace: origin,
      now: options.now, signal, news: options.espn.getNews,
    }),
  });
}
