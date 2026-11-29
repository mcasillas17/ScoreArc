import { track } from '@vercel/analytics/server';

type APIEndpoint =
  | 'bracket'
  | 'leaders'
  | 'match-summary'
  | 'matches'
  | 'news'
  | 'player'
  | 'standings'
  | 'team'
  | 'top-assists'
  | 'standings-form'
  | 'top-scorers';

const eventIntervalMs = 60_000;
const lastTrackedAt = new Map<string, number>();

export function trackAPIRequestFailure(
  endpoint: APIEndpoint,
  status: number,
  competition?: string,
  season?: string,
) {
  const key = `${endpoint}:${status}:${competition ?? ''}:${season ?? ''}`;
  const now = Date.now();
  if ((lastTrackedAt.get(key) ?? 0) + eventIntervalMs > now) return;
  lastTrackedAt.set(key, now);

  void track('API request failed', {
    endpoint,
    status,
    competition,
    season,
  }, { headers: {} });
}

// Finite reason vocabulary and one event per reason/minute; never dependency text.
export function trackReaderFallback(reason: import('@/server/data/readerTransport').ReaderFailureReason) {
  const key = `reader-fallback:${reason}`;
  const now = Date.now();
  if ((lastTrackedAt.get(key) ?? 0) + eventIntervalMs > now) return;
  lastTrackedAt.set(key, now);
  void track('Reader fallback', { group: 'core', reason }, { headers: {} });
}
