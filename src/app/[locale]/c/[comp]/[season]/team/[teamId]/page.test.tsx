import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '@/i18n/I18nProvider';
import { dataStore } from '@/server/data/store';
import type { Match, TeamProfile } from '@/server/data/types';
import { competitionPlayerIndex } from '@/server/data/playerIndex';
import * as registry from '@/server/data/competitions';
import TeamPage, { generateMetadata } from './page';

vi.mock('@/server/data/playerIndex', () => ({
  competitionPlayerIndex: vi.fn(async () => ({ byProvider: new Map(), bySlug: new Map() })),
}));

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }),
  usePathname: () => '/es/c/liga-mx/2026-apertura/team/mex-america',
  useRouter: () => ({ push: vi.fn() }),
}));

const america = { id: '227', name: 'América', abbr: 'AME', crestUrl: null };
const atlas = { id: '213', name: 'Atlas', abbr: 'ATL', crestUrl: null };

const nextMatch: Match = {
  id: 'next-match',
  kickoff: '2026-08-22T02:00:00.000Z',
  state: 'scheduled',
  minute: null,
  statusDetail: '',
  statusName: 'STATUS_SCHEDULED',
  home: america,
  away: atlas,
  homeScore: null,
  awayScore: null,
  winnerId: null,
  note: null,
  scorers: [],
  cards: [],
  shootout: null,
  shootoutDetail: null,
  stats: null,
  winProbability: null,
};

const profile: TeamProfile = {
  team: america,
  location: 'América',
  color: '#ffff91',
  altColor: null,
  record: null,
  standing: null,
  standingSummary: null,
  squad: [],
  schedule: [nextMatch],
};

afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

it.each(['en', 'es'])('gives the two América teams their own edition share and canonical in %s', async locale => {
  vi.spyOn(dataStore, 'getTeam').mockImplementation(async (_rc, id) => ({ ...profile, team: { ...america, id } }));
  for (const [comp, teamId] of [['liga-mx', 'mex-america'], ['liga-mx-femenil', 'mex-w-america']]) {
    const meta = await generateMetadata({ params: { locale, comp, season: '2026-apertura', teamId } });
    expect(meta.alternates?.canonical).toBe(`/${locale}/c/${comp}/2026-apertura/team/${teamId}`);
    expect(meta.openGraph?.images).toEqual([expect.objectContaining({ url: expect.stringContaining(`compId=${comp}&`) })]);
    expect(meta.title).toContain(comp === 'liga-mx' ? 'Liga MX Apertura 2026' : 'Liga MX Femenil Apertura 2026');
  }
});

it('renders a supported team without requesting an unsupported player directory or squad', async () => {
  const scope = registry.resolveSeason('liga-mx', '2026-apertura')!;
  vi.spyOn(registry, 'resolveSeason').mockReturnValue({ ...scope, season: { ...scope.season, resources: ['teams', 'scores'] } });
  vi.spyOn(dataStore, 'getTeam').mockResolvedValue(profile);
  vi.mocked(competitionPlayerIndex).mockRejectedValueOnce(new Error('unsupported'));
  const node = await TeamPage({ params: { locale: 'es', comp: 'liga-mx', season: '2026-apertura', teamId: 'mex-america' } });
  const html = renderToStaticMarkup(<I18nProvider locale="es">{node}</I18nProvider>);
  expect(competitionPlayerIndex).not.toHaveBeenCalled();
  expect(html).not.toContain('Plantel');
  expect(html).toContain('América');
});

it('skips the edition player index when there are no squad links to resolve', async () => {
  vi.spyOn(dataStore, 'getTeam').mockResolvedValue(profile);
  await TeamPage({ params: { locale: 'en', comp: 'liga-mx', season: '2026-apertura', teamId: 'mex-america' } });
  expect(competitionPlayerIndex).not.toHaveBeenCalled();
});

describe('Spanish team page', () => {
  it('uses the translated short-versus label for the next match', async () => {
    vi.spyOn(dataStore, 'getTeam').mockResolvedValue(profile);

    const node = await TeamPage({
      params: {
        locale: 'es',
        comp: 'liga-mx',
        season: '2026-apertura',
        teamId: 'mex-america',
      },
    });
    const html = renderToStaticMarkup(<I18nProvider locale="es">{node}</I18nProvider>);

    expect(html).toContain('AME vs ATL');
    expect(html).not.toContain('AME v ATL');
  });
});

describe('Team page header and schedule notice', () => {
  async function render(
    locale: 'en' | 'es',
    team: TeamProfile,
    scope: { comp: string; season: string; teamId: string } = { comp: 'liga-mx', season: '2026-apertura', teamId: 'mex-america' },
  ) {
    vi.spyOn(dataStore, 'getTeam').mockResolvedValue(team);
    const node = await TeamPage({ params: { locale, ...scope } });
    return renderToStaticMarkup(<I18nProvider locale={locale}>{node}</I18nProvider>);
  }

  it('names the competition by its display name and labels the record', async () => {
    const html = await render('en', {
      ...profile,
      record: { summary: '9-6-2', gamesPlayed: 17, points: 33, goalDifference: 12 },
      standing: { rank: 1, competition: 'Mexican Liga BBVA MX' },
      standingSummary: '1st in Mexican Liga BBVA MX',
    });
    expect(html).toContain('1st in Liga MX');
    expect(html).not.toContain('Mexican Liga BBVA MX');
    expect(html).toContain('<strong>9W · 6D · 2L</strong>');
  });

  it.each([
    ['en', 'world-cup', '2026', 'nat-mex', 'Group A', '1st in Group A'],
    ['es', 'world-cup', '2026', 'nat-mex', 'Group A', '1.º en Grupo A'],
    ['en', 'mls', '2026', 'can-cf-montreal', 'Eastern Conference', '1st in Eastern Conference'],
    ['es', 'mls', '2026', 'can-cf-montreal', 'Eastern Conference', '1.º en Conferencia Este'],
  ] as const)('keeps and localizes the group or conference name as the standing label (%s %s)', async (locale, comp, season, teamId, table, expected) => {
    const html = await render(locale, {
      ...profile,
      standing: { rank: 1, competition: table },
      standingSummary: `1st in ${table}`,
    }, { comp, season, teamId });
    expect(html).toMatch(new RegExp(`<span class="tm-standing">${expected}</span>`));
  });

  it.each([
    ['en', 'Retry', 'Some schedule data is unavailable'],
    ['es', 'Reintentar', 'Parte del calendario no está disponible'],
  ] as const)('offers a retry beside the partial-schedule notice in %s', async (locale, retry, notice) => {
    const html = await render(locale, { ...profile, scheduleAvailability: { results: 'available', upcoming: 'unavailable' } });
    expect(html).toContain(notice);
    expect(html).toMatch(new RegExp(`<button type="button" class="tp-retry"[^>]*>${retry}</button>`));
  });

  it('shows no retry when the schedule is complete', async () => {
    const html = await render('en', { ...profile, scheduleAvailability: { results: 'available', upcoming: 'available' } });
    expect(html).not.toContain('tp-retry');
  });
});
