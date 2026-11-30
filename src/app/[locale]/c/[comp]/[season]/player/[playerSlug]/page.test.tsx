import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { PlayerProfile } from '@/server/data/types';
import { loadPlayerBySlug } from '@/server/data/playerIndex';
import { I18nProvider } from '@/i18n/I18nProvider';
import Page, { generateMetadata } from './page';

vi.mock('@/server/data/playerIndex', () => ({ loadPlayerBySlug: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ prefetch, children, ...props }: React.ComponentProps<'a'> & { prefetch?: boolean }) =>
  <a {...props} data-prefetch={String(prefetch)}>{children}</a> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/es/c/liga-mx-femenil/2026-apertura/player/sarah-luebbert', useRouter: () => ({ push: vi.fn() }), notFound: () => { throw new Error('NEXT_NOT_FOUND'); } }));
afterEach(() => vi.clearAllMocks());

const overview = {
  id: 'test-player', name: 'Sarah Luebbert', headshotUrl: null, age: null, position: '', jersey: null,
  nationality: null, flagUrl: null, seasonLabel: 'Apertura 2026', totals: [{ name: 'totalGoals', label: 'Goals', display: '9', value: 9 }],
  team: { id: '22415', name: 'América', abbr: 'AME', crestUrl: null },
};
const profile: PlayerProfile = {
  ...overview, gameLogLabel: '', gameLog: [],
  career: [{ teamId: null, teamName: 'Previous club', seasons: '2020–2024', crestUrl: null }],
};
const route = { locale: 'es', comp: 'liga-mx-femenil', season: '2026-apertura', playerSlug: 'sarah-luebbert' };

it.each(['en', 'es'] as const)('preserves the edition and canonical women’s team when the player has no portrait in %s', async locale => {
  vi.mocked(loadPlayerBySlug).mockResolvedValue(profile);
  const params = { ...route, locale };
  const html = renderToStaticMarkup(<I18nProvider locale={locale}>{await Page({ params })}</I18nProvider>);
  expect(html).toContain('class="ph-initials">SL');
  expect(html).not.toContain('ph-headshot');
  const teamLinks = html.match(/<a [^>]*team\/mex-w-america[^>]*>/g) ?? [];
  expect(teamLinks).toHaveLength(2);
  for (const link of teamLinks) {
    expect(link).toContain(`href="/${locale}/c/liga-mx-femenil/2026-apertura/team/mex-w-america"`);
    expect(link).toContain('data-prefetch="false"');
  }
  expect(html).toContain('Previous club');
  expect(html).toContain(locale === 'en' ? 'No recent matches.' : 'Sin partidos recientes.');
  const metadata = await generateMetadata({ params });
  expect(metadata.title).toBe('Sarah Luebbert · Liga MX Femenil Apertura 2026');
  expect(metadata.alternates?.canonical).toBe(`/${locale}/c/liga-mx-femenil/2026-apertura/player/sarah-luebbert`);
  expect(metadata.openGraph?.images).toEqual([expect.objectContaining({ url: expect.stringContaining('compId=liga-mx-femenil&') })]);
});

it('renders the verified identity and totals while history is still pending', async () => {
  const full = Promise.withResolvers<PlayerProfile>();
  vi.mocked(loadPlayerBySlug).mockImplementation((_rc, _slug, _store, _signal, onOverview) => {
    onOverview?.(overview);
    return full.promise;
  });
  const pendingPage = Page({ params: route });
  const pendingMetadata = generateMetadata({ params: route });
  const result = await Promise.race([
    Promise.all([pendingPage, pendingMetadata]),
    new Promise<null>(resolve => setImmediate(() => resolve(null))),
  ]);
  expect(result, 'history must not block the page or its metadata').not.toBeNull();
  const [page, metadata] = result!;
  expect(metadata.title).toBe('Sarah Luebbert · Liga MX Femenil Apertura 2026');

  const stream = await renderToReadableStream(<I18nProvider locale="es">{page}</I18nProvider>);
  let html = '';
  let released = false;
  for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
    html += chunk;
    if (!released && html.includes('Cargando…')) {
      expect(html).toContain('class="ph-name">Sarah Luebbert');
      expect(html).toContain('>América</a>');
      expect(html).toContain('<strong>9</strong><span>Goles</span>');
      expect(html).not.toContain('Sin partidos recientes.');
      expect(html).not.toContain('Previous club');
      expect(html).toContain('href="?history=1#player-history"');
      released = true;
      full.resolve({
        ...profile,
        gameLog: [{
          eventId: '1', appearance: 'Started', stats: { totalGoals: 1 }, date: null, atVs: 'vs',
          opponent: { id: '2', name: 'Pachuca', abbr: 'PAC', crestUrl: null }, score: '2-1',
          result: 'W', homeTeamId: '22415', awayTeamId: '2', teamId: '22415', teamAbbr: 'AME',
        }],
      });
    }
  }
  expect(released).toBe(true);
  expect(html).toContain('Últimos 1 partidos');
  expect(html).toContain('PAC');
  expect(html).toContain('2-1');
  expect(html).toContain('Trayectoria');
  expect(html).toContain('Previous club');
});

it('serves the full history as ordinary HTML when following the no-script link', async () => {
  const full = Promise.withResolvers<PlayerProfile>();
  vi.mocked(loadPlayerBySlug).mockImplementation((_rc, _slug, _store, _signal, onOverview) => {
    onOverview?.(overview);
    return full.promise;
  });
  const page = Page({ params: route, searchParams: Promise.resolve({ history: '1' }) });
  // Give the overview time to arrive while the full read is still pending.
  await new Promise(resolve => setImmediate(resolve));
  full.resolve(profile);
  const html = renderToStaticMarkup(<I18nProvider locale="es">{await page}</I18nProvider>);
  expect(html).toContain('id="player-history"');
  expect(html).toContain('Previous club');
  expect(html).not.toContain('Cargando…');
});

it('throws notFound on an unknown slug and preserves errors from unavailable sources', async () => {
  vi.mocked(loadPlayerBySlug).mockResolvedValue(null);
  await expect(Page({ params: route })).rejects.toThrow('NEXT_NOT_FOUND');
  expect((await generateMetadata({ params: route })).title).toBe('Jugadora');
  const unavailable = new Error('roster unavailable');
  vi.mocked(loadPlayerBySlug).mockRejectedValue(unavailable);
  await expect(Page({ params: route })).rejects.toBe(unavailable);
  expect((await generateMetadata({ params: route })).title).toBe('Jugadora');
});
