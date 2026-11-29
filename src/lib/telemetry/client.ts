'use client';

import { track } from '@vercel/analytics';

type EventProperties = Record<string, string | number | boolean | null | undefined>;

export function trackEvent(name: string, properties?: EventProperties) {
  track(name, properties);
}

export function trackFeedFailure(feed: string, status?: number) {
  trackEvent('Live feed unavailable', { feed, status });
}

export function trackFeedRecovery(feed: string) {
  trackEvent('Live feed recovered', { feed });
}

export type MatchDetailSurface = 'bracket' | 'digest' | 'match-calendar' | 'match-wheel'
  | 'matches-now' | 'player-game-log' | 'standings-form' | 'team-page';

/** Time the foreground read through body parsing. A close, replacement or
 *  unmount ends the sample even if the transport never resolves. */
export function timeInteraction(action: 'match-summary' | 'calendar-month', surface: MatchDetailSurface, signal: AbortSignal) {
  const start = performance.now();
  let ended = false;
  const cancel = () => finish('cancelled');
  function finish(outcome: 'success' | 'error' | 'cancelled') {
    if (ended) return;
    ended = true;
    signal.removeEventListener('abort', cancel);
    const ms = performance.now() - start;
    const elapsed = ms < 250 ? '<250ms' : ms < 1000 ? '250-999ms' : ms < 2500 ? '1-2.5s' : ms < 5000 ? '2.5-5s' : '5s+';
    trackEvent('Interaction response', { action, surface, outcome, elapsed });
  }
  signal.addEventListener('abort', cancel, { once: true });
  return finish;
}

// Only explicit labels can leave the DOM. Never inspect text, hrefs, input
// values, predicted scores or stored team selections.
const clickActions = new Set([
  'view-all', 'view-women', 'view-men', 'match-view-now', 'match-view-calendar', 'season-select',
  'locale-en', 'locale-es', 'team-follow', 'team-unfollow', 'followed-team-open',
  'team-filter', 'player-group', 'scorer-board', 'leaders-goals', 'leaders-assists', 'squad-sort',
  'game-log-toggle', 'team-compare', 'match-commentary', 'highlight-play', 'calendar-prev', 'calendar-next',
  'bracket-live', 'bracket-predict', 'bracket-reset', 'bracket-zoom-in', 'bracket-zoom-out',
  'bracket-zoom-reset', 'page-retry',
]);

export function trackFeatureClick(target: EventTarget | null) {
  if (!(target instanceof Element)) return;
  const control = target.closest('[data-ux-action]');
  const action = control?.getAttribute('data-ux-action');
  if (action && clickActions.has(action) && !control?.matches(':disabled')) {
    trackEvent('Feature used', { action });
  }
}

export function withoutQuery<T extends { url: string }>(event: T): T {
  return { ...event, url: event.url.split(/[?#]/, 1)[0] };
}

// Web Analytics uses standard campaign parameters for acquisition reports.
export function campaignUrl<T extends { url: string }>(event: T): T {
  const clean = withoutQuery(event);
  if (event.url[clean.url.length] !== '?') return clean;
  const query = new URLSearchParams(event.url.slice(clean.url.length + 1).split('#', 1)[0]);
  const campaign = new URLSearchParams();
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
    const value = query.get(key);
    if (value) campaign.set(key, value);
  }
  return campaign.size ? { ...clean, url: clean.url + '?' + campaign } : clean;
}
