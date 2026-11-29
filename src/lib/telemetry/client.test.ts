// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { track } from '@vercel/analytics';
import { timeInteraction, trackFeatureClick, campaignUrl, withoutQuery } from './client';

vi.mock('@vercel/analytics', () => ({ track: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

it('accepts only annotated product controls and omits text and destinations', () => {
  const link = document.createElement('a');
  link.href = '/teams?q=private';
  link.innerHTML = '<span>private player name</span>';
  link.dataset.uxAction = 'view-women';
  trackFeatureClick(link.firstElementChild!);
  link.dataset.uxAction = 'unknown private string';
  trackFeatureClick(link);
  link.removeAttribute('data-ux-action');
  trackFeatureClick(link);
  expect(vi.mocked(track).mock.calls).toEqual([['Feature used', { action: 'view-women' }]]);
});

it('removes query and hash from browser events and keeps route dimensions', () => {
  expect(withoutQuery({ type: 'vital', route: '/[locale]/teams', url: 'https://www.scorearc.futbol/en/teams?q=secret#fragment' }))
    .toEqual({ type: 'vital', route: '/[locale]/teams', url: 'https://www.scorearc.futbol/en/teams' });
});

it('keeps standard Web Analytics campaign attribution while removing private URL state', () => {
  const event = { url: '/en/teams?q=private&utm_source=club&utm_campaign=matchday#private' };
  expect(campaignUrl(event).url).toBe('/en/teams?utm_source=club&utm_campaign=matchday');
  expect(withoutQuery(event).url).toBe('/en/teams');
});

it.each([[249, '<250ms'], [250, '250-999ms'], [1000, '1-2.5s'], [2500, '2.5-5s'], [5000, '5s+']] as const)(
  'groups %i milliseconds as %s without sending raw timing', (duration, elapsed) => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(duration);
    const request = new AbortController();
    const finish = timeInteraction('calendar-month', 'match-calendar', request.signal);
    finish('success');
    request.abort();
    expect(vi.mocked(track).mock.calls).toEqual([['Interaction response', {
      action: 'calendar-month', surface: 'match-calendar', outcome: 'success', elapsed,
    }]]);
  });
