// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Match } from '@/server/data/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { mapTeamSchedule } from '@/server/data/providers/espn-team';
import raw from '@/server/data/__fixtures__/espn-team-schedule.json';
import TeamPerformance from './TeamPerformance';
import TeamSchedule from './TeamSchedule';
import ScheduleUnavailableNotice from './ScheduleUnavailableNotice';
import * as registry from '@/server/data/competitions';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ usePathname: () => '/en', useRouter: () => ({ push: vi.fn(), refresh }) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const scope = { competitionId: 'liga-mx', seasonId: '2026-apertura' };
const base = mapTeamSchedule(raw)[0];
function view(count: number, locale: 'en' | 'es' = 'en', next: Match | null = null) {
  const matches = Array.from({ length: count }, (_, i) => ({ ...base, id: String(i), scope,
    kickoff: `2026-08-${String(i + 1).padStart(2, '0')}T12:00:00Z`, homeScore: i < 5 ? 2 : 0, awayScore: 0,
    state: 'finished' as const, statusName: 'STATUS_FULL_TIME' }));
  return render(<I18nProvider locale={locale}><TeamPerformance matches={matches} teamId={base.home.id}
    scope={scope} next={next} teamStyle="crest"
    availability={{ results: 'available', upcoming: 'available' }} /></I18nProvider>);
}

it.each(['performance', 'schedule'])('keeps %s match facts readable without unsupported entity links', async surface => {
  const rc = registry.resolveSeason(scope.competitionId, scope.seasonId)!;
  vi.spyOn(registry, 'resolveSeason').mockReturnValue({ ...rc, season: { ...rc.season, resources: ['scores'] } });
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  if (surface === 'performance') view(1);
  else render(<I18nProvider locale="en"><TeamSchedule matches={[base]} competitionId={scope.competitionId} seasonId={scope.seasonId} teamStyle="crest" /></I18nProvider>);
  fireEvent.click(screen.getAllByRole('button')[0]);
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain(base.home.abbr);
  expect(within(dialog).queryAllByRole('link')).toHaveLength(0);
  expect(fetcher).not.toHaveBeenCalled();
});

it('shows recent rates for a small actual sample without a comparison', () => {
  view(4);
  expect(document.querySelector('.tp-figures')?.textContent).toBe('Goals scored 8Goals conceded 0Clean sheets 4');
  expect(screen.queryByRole('table')).toBeNull();
});

it('shows both periods’ counts and rate changes with ten matches', () => {
  view(10);
  const table = screen.getByRole('table', { hidden: true });
  for (const [label, cells] of [
    ['Wins', ['5', '0 (−5)']], ['Draws', ['0', '5 (+5)']], ['Losses', ['0', '0 (0)']],
    ['Goals scored', ['10', '0 (−10)']], ['Goals conceded', ['0', '0 (0)']],
    ['Clean sheets', ['5', '5 (0)']], ['Goals scored / match', ['2.0', '0.0 (−2.0)']],
  ] as const) {
    const row = within(table).getByRole('rowheader', { name: label, hidden: true }).closest('tr')!;
    // Intl may use the ASCII or typographic minus; the quantity/sign must agree.
    expect(within(row).getAllByRole('cell', { hidden: true }).map((cell) => cell.textContent?.replaceAll('-', '−'))).toEqual(cells);
  }
});

it('localizes the compare disclosure in Spanish', () => {
  view(1, 'es');
  expect(screen.getByText('Comparar con los cinco anteriores')).toBeTruthy();
});

it('titles the section for what it shows: form alone, or form and the next match', () => {
  view(2);
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Recent form');
  cleanup();
  view(2, 'en', { ...base, id: 'next', state: 'scheduled', statusName: 'STATUS_SCHEDULED', homeScore: null, awayScore: null, kickoff: '2026-09-01T12:00:00Z' });
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Form and next match');
  cleanup();
  view(2, 'es');
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Forma reciente');
});

it('rings only the newest form chip', () => {
  const played = (id: string, day: string, homeScore: number) => ({ ...base, id, scope, kickoff: `2026-08-${day}T12:00:00Z`,
    homeScore, awayScore: 0, state: 'finished' as const, statusName: 'STATUS_FULL_TIME' });
  // Listed oldest first on purpose: the newest match is the drawn one on the 3rd.
  const matches = [played('a', '01', 2), played('b', '02', 2), played('c', '03', 0)];
  render(<I18nProvider locale="en"><TeamPerformance matches={matches} teamId={base.home.id} scope={scope} next={null}
    teamStyle="crest" availability={{ results: 'available', upcoming: 'available' }} /></I18nProvider>);
  const chips = [...document.querySelectorAll('.tp-form-button')];
  expect(chips.map((chip) => chip.textContent)).toEqual(['D', 'W', 'W']);
  expect(chips.map((chip) => chip.classList.contains('tp-form-button--latest'))).toEqual([true, false, false]);
});

it('offers a localized retry that refreshes the page data', () => {
  render(<I18nProvider locale="es"><ScheduleUnavailableNotice /></I18nProvider>);
  expect(screen.getByRole('status').textContent).toContain('Parte del calendario no está disponible');
  const retry = screen.getByRole('button', { name: 'Reintentar' });
  expect(retry.getAttribute('type')).toBe('button');
  fireEvent.click(retry);
  expect(refresh).toHaveBeenCalledTimes(1);
});
