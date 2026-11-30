// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { mapScoreboard } from '@/server/data/providers/espn-matches';
import scoreboard from '@/server/data/__fixtures__/espn-scoreboard.json';
import MatchesNow from './MatchesNow';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/c/world-cup/2026/matches', useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('polls the rolling Now URL, updates the live score, and retains the score through a failed refresh', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-29T17:30Z'));
  const game = { ...mapScoreboard(scoreboard)[0], state: 'live' as const, homeScore: 1, awayScore: 0 };
  const apiBase = '/api/world-cup/2026';
  const fetch = vi.fn().mockResolvedValueOnce(Response.json([{ ...game, homeScore: 2 }]))
    .mockResolvedValueOnce(new Response(null, { status: 502 }));
  vi.stubGlobal('fetch', fetch);
  render(<I18nProvider locale="en"><MatchesNow initialMatches={[game]} apiBase={apiBase} calendarHref="?view=calendar" /></I18nProvider>);
  expect(screen.getByRole('button').getAttribute('aria-label')).toContain(game.home.name + ' 1,');
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(fetch).toHaveBeenCalledWith(apiBase + '/matches?range=now', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(screen.getByRole('button').getAttribute('aria-label')).toContain(game.home.name + ' 2,');
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(screen.getByRole('button').getAttribute('aria-label')).toContain(game.home.name + ' 2,');
});
