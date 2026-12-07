import type { ResolvingMetadata } from 'next';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToReadableStream } from 'react-dom/server';
import type { ReactNode } from 'react';
import { dataStore } from '@/server/data/store';
import { getCompetition, ongoingCompetitions, resolveSeason, type CompetitionSeason } from '@/server/data/competitions';
import type { Match, NewsArticle, StatLeader } from '@/server/data/types';
import Home from './page';
import * as registry from '@/server/data/competitions';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { Locale } from '@/i18n/config';

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }),
  usePathname: () => '/en',
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/server/data/store', async (orig) => {
  const mod = (await orig()) as typeof import('@/server/data/store');
  return { ...mod, dataStore: { ...mod.dataStore } };
});

const NOW = new Date('2026-08-18T12:00:00Z');
const H = 3600_000;

const team = (id: string, abbr: string) => ({ id, name: abbr, abbr, crestUrl: null });

function match(id: string, kickoffHours: number, state: Match['state'] = 'scheduled'): Match {
  return {
    id,
    kickoff: new Date(NOW.getTime() + kickoffHours * H).toISOString(),
    state,
    minute: null,
    statusDetail: state === 'finished' ? 'FT' : '',
    statusName: '',
    home: team(`${id}-h`, 'AAA'),
    away: team(`${id}-a`, 'BBB'),
    homeScore: state === 'scheduled' ? null : 1,
    awayScore: state === 'scheduled' ? null : 0,
    winnerId: null,
    note: null,
    scorers: [],
    cards: [],
    shootout: null,
    shootoutDetail: null,
    stats: null,
    winProbability: null,
  };
}

const leader = (rank: number, player: string): StatLeader => ({
  rank,
  player,
  athleteId: null,
  teamId: 't',
  teamAbbr: 'AAA',
  teamName: 'A',
  teamCrestUrl: null,
  value: 10 - rank,
  matches: 5,
});

const article = (id: string, published = '2026-08-18T10:00:00Z'): NewsArticle => ({
  id,
  headline: `Headline ${id}`,
  description: '',
  published,
  image: null,
  url: `https://example.test/${id}`,
  byline: 'ESPN',
});

// The home page fans out over ongoingCompetitions(), not every competition —
// a concluded season (world-cup/2026) is excluded, so the fixtures below use
// the same set the page actually reads.
const ONGOING = ongoingCompetitions();
const FIRST = ONGOING[0].id;
const SECOND = ONGOING[1].id;

/** Per-competition feeds, keyed by competition id; anything unlisted is empty. */
function byCompetition<T>(map: Record<string, T[]>) {
  return async (rc: CompetitionSeason): Promise<T[]> => map[rc.competition.id] ?? [];
}

const matchIds = (html: string) =>
  (html.match(/data-match-id="[^"]+"/g) ?? []).map((a) => a.slice(15, -1));
const count = (html: string, needle: string) => html.split(needle).length - 1;

async function renderLocalized(node: ReactNode, locale: Locale = 'en') {
  const stream = await renderToReadableStream(<I18nProvider locale={locale}>{node}</I18nProvider>);
  await stream.allReady;
  return new Response(stream).text();
}

describe('Home digest', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.spyOn(dataStore, 'getLeaders').mockResolvedValue({ scorers: [], assists: [] });
    vi.spyOn(dataStore, 'getNews').mockResolvedValue([]);
  });
  afterEach(() => vi.useRealTimers());

  it('streams news while match data is still pending', async () => {
    vi.useRealTimers();
    const matches = Promise.withResolvers<Match[]>();
    vi.spyOn(dataStore, 'getLiveWindow').mockReturnValue(matches.promise);
    vi.spyOn(dataStore, 'getNews').mockResolvedValue([article('early')]);
    const page = await Home({ params: { locale: 'en' } });
    const stream = await renderToReadableStream(<I18nProvider locale="en">{page}</I18nProvider>);
    let html = '';
    let sawEarlyNews = false;
    for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
      html += chunk;
      if (!sawEarlyNews && html.includes('Headline early')) {
        expect(html).toContain('Loading…');
        expect(matchIds(html)).toEqual([]);
        sawEarlyNews = true;
        matches.resolve([{ ...match('later', 2), kickoff: new Date(Date.now() + 2 * H).toISOString() }]);
      }
    }
    expect(sawEarlyNews).toBe(true);
    expect(matchIds(html)).toEqual(['later']);
  });

  it('sends the status headline and match cards before ESPN leaderboards finish', async () => {
    const leaders = Promise.withResolvers<Awaited<ReturnType<typeof dataStore.getLeaders>>>();
    vi.spyOn(dataStore, 'getLeaders').mockReturnValue(leaders.promise);
    vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([match('early', 0, 'live')]);

    const page = await Home({ params: { locale: 'en' } });
    const stream = await renderToReadableStream(<I18nProvider locale="en">{page}</I18nProvider>);
    let html = '';
    for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
      html += chunk;
      if (html.includes('1 match live right now.') && matchIds(html).includes('early')) {
        leaders.resolve({ scorers: [leader(1, 'Late Scorer')], assists: [] });
      }
    }
    expect(html.indexOf('1 match live right now.')).toBeLessThan(html.indexOf('Late Scorer'));
    expect(html).toContain('Late Scorer');
  });

  // One render used to cost 95 upstream ESPN requests, 77 of them per-match
  // /summary calls bought by getMatches and then discarded -- the digest reads
  // only what the scoreboard already carries.
  it('never uses the enriching match read', async () => {
    const enriching = vi.spyOn(dataStore, 'getMatches');
    const cheap = vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);

    await renderLocalized(await Home({ params: { locale: 'en' } }));

    expect(enriching).not.toHaveBeenCalled();
    expect(cheap).toHaveBeenCalled();
  });

  it("reads each competition's window exactly once", async () => {
    const cheap = vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
    await renderLocalized(await Home({ params: { locale: 'en' } }));
    expect(cheap).toHaveBeenCalledTimes(ONGOING.length);
  });

  // A dead feed must cost that competition's rows, not the page.
  it('renders when every feed throws', async () => {
    vi.spyOn(dataStore, 'getLiveWindow').mockRejectedValue(new Error('upstream unavailable'));
    vi.spyOn(dataStore, 'getLeaders').mockRejectedValue(new Error('upstream unavailable'));
    vi.spyOn(dataStore, 'getNews').mockRejectedValue(new Error('upstream unavailable'));
    const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
    expect(html).toContain('<h1 class="dg-title dg-lead">');
  });

  it('renders Spanish digest copy and locale-prefixed internal links in the first response', async () => {
    vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
    vi.spyOn(dataStore, 'getLeaders').mockResolvedValue({ scorers: [], assists: [] });
    vi.spyOn(dataStore, 'getNews').mockResolvedValue([]);

    const html = await renderLocalized(await Home({ params: { locale: 'es' } }), 'es');

    expect(html).toContain('<h1 class="dg-title dg-lead">Nada en vivo');
    expect(html).toContain('href="/es/news"');
    expect(html).not.toContain('href="/news"');
  });

  // The defect this page was redesigned to remove: the old home page showed
  // the same match in the live band, in the results/next columns, and again in
  // the competition tile beneath them.
  it('renders no match more than once', async () => {
    vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([
      match('m1', 2),
      match('m2', 3),
      match('m3', -4, 'finished'),
    ]);
    const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
    const ids = matchIds(html);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // The world-cup/2026 season is marked concluded (its final was played);
  // the digest must not promote it as though it were still current.
  it('excludes a competition whose current season has concluded from every block', async () => {
    const wc = getCompetition('world-cup')!;
    vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(
      byCompetition({ [wc.id]: [match('wc-match', 0, 'live')] }),
    );
    vi.spyOn(dataStore, 'getLeaders').mockImplementation(async (rc: CompetitionSeason) =>
      rc.competition.id === wc.id
        ? { scorers: [leader(1, 'Concluded Scorer')], assists: [] }
        : { scorers: [], assists: [] },
    );
    vi.spyOn(dataStore, 'getNews').mockImplementation(
      byCompetition({ [wc.id]: [article('wc-story')] }),
    );
    const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
    expect(matchIds(html)).not.toContain('wc-match');
    expect(html).not.toContain('Concluded Scorer');
    expect(html).not.toContain('Headline wc-story');
    expect(html).not.toContain(`<span class="dg-bname">${wc.shortName}</span>`);
  });

  describe('the heading counts what the body shows', () => {
    // Every competition returning the same provider event id is the real case:
    // a club plays in a league and a cup and both scoreboards carry the tie.
    // The count used to come from the raw entry list, so the heading claimed
    // nine live matches above one card.
    it('counts one when nine competitions return the same live match', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([match('shared', 0, 'live')]);
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toEqual(['shared']);
      expect(html).toContain('1 match live right now.');
    });

    // Eight distinct live matches, six cards: the heading must quote the cap,
    // not the pool.
    it('counts the cap, not the pool, when more are live than fit', async () => {
      const live = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => match(`live${n}`, 0, 'live'));
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(byCompetition({ [FIRST]: live }));
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toHaveLength(6);
      expect(html).toContain('6 matches live right now.');
      expect(html).not.toContain('8 matches live right now.');
    });
  });

  // The grid is two columns and a full-width lead card spans both, so one lead
  // plus an even number of paired cards is the only shape without an orphan.
  describe('the match grid cap', () => {
    const moreLink = (html: string) => html.match(/<a[^>]*class="dg-more dg-more-matches"[^>]*>[^<]*<\/a>/)?.[0];

    it('shows 5 cards (1 lead + 4 paired) on scheduled matchdays and links to more matches when pool overflows', async () => {
      const scheduled = [1, 2, 3, 4, 5, 6, 7].map((n) => match(`sched${n}`, n));
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(
        byCompetition({ [FIRST]: scheduled.slice(0, 5), [SECOND]: scheduled.slice(5) }),
      );
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toEqual(['sched1', 'sched2', 'sched3', 'sched4', 'sched5']);
      const seasonId = resolveSeason(SECOND)!.season.id;
      const link = moreLink(html);
      expect(link).toContain(`href="/en/c/${SECOND}/${seasonId}/matches"`);
      expect(link).toContain('+2 more matches');
      expect(html.indexOf('data-match-id="sched5"')).toBeLessThan(html.indexOf('dg-more-matches'));
    });

    it('localizes the overflow link', async () => {
      const scheduled = [1, 2, 3, 4, 5, 6].map((n) => match(`sched${n}`, n));
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(byCompetition({ [FIRST]: scheduled }));
      const html = await renderLocalized(await Home({ params: { locale: 'es' } }), 'es');
      const link = moreLink(html);
      expect(link).toContain(`href="/es/c/${FIRST}/${resolveSeason(FIRST)!.season.id}/matches"`);
      expect(link).toContain('+1 partido más');
    });

    it('says "+1 more match" in the singular', async () => {
      const scheduled = [1, 2, 3, 4, 5, 6].map((n) => match(`sched${n}`, n));
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(byCompetition({ [FIRST]: scheduled }));
      expect(moreLink(await renderLocalized(await Home({ params: { locale: 'en' } })))).toContain('+1 more match<');
    });

    it('links to the competitions index when the overflow spans competitions', async () => {
      const scheduled = [1, 2, 3, 4, 5, 6, 7].map((n) => match(`sched${n}`, n));
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(
        byCompetition({ [FIRST]: scheduled.slice(0, 6), [SECOND]: scheduled.slice(6) }),
      );
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toHaveLength(5);
      const link = moreLink(html);
      expect(link).toContain('href="/en/competitions"');
      expect(link).toContain('+2 more matches');
    });

    it('keeps the category filter on the competitions index link', async () => {
      const [a, b, c, d, e, f, g] = [1, 2, 3, 4, 5, 6, 7].map((n) => match(`sched${n}`, n));
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(
        byCompetition({ nwsl: [a, c, e, f], wsl: [b, d, g] }),
      );
      const html = await renderLocalized(await Home({ params: { locale: 'en' }, searchParams: { view: 'women' } }));
      expect(matchIds(html)).toHaveLength(5);
      expect(moreLink(html)).toContain('href="/en/competitions?view=women"');
    });

    it('shows no overflow link when every match fits', async () => {
      const scheduled = [1, 2, 3, 4, 5].map((n) => match(`sched${n}`, n));
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(byCompetition({ [FIRST]: scheduled }));
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toHaveLength(5);
      expect(html).not.toContain('dg-more-matches');
    });

    it('keeps 6 cards (2 live leads + 4 paired) and links to the rest when 2+ are live', async () => {
      const live = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => match(`live${n}`, 0, 'live'));
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(byCompetition({ [FIRST]: live }));
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toHaveLength(6);
      expect(count(html, 'dg-card--lead')).toBe(2);
      expect(moreLink(html)).toContain('+2 more matches');
    });
  });

  describe('the mode ladder', () => {
    it('shows live matches ahead of imminent kickoffs', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(
        byCompetition({ [FIRST]: [match('inplay', 0, 'live')], [SECOND]: [match('soon', 2)] }),
      );
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toEqual(['inplay']);
      expect(html).toContain('1 match live right now.');
    });

    // The dead-day bug: getLiveWindow reads +14 days and every scheduled match
    // in it counts as upcoming, so this page showed a fixture nine days out and
    // said "next kickoff in about 9 days" while a result from four hours ago
    // sat unused in the very same payload.
    it('prefers a four-hour-old result to a nine-day-away fixture', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(
        byCompetition({ [FIRST]: [match('faraway', 9 * 24)], [SECOND]: [match('done', -4, 'finished')] }),
      );
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toEqual(['done']);
      expect(html).toContain('latest results');
      expect(html).not.toContain('in about 9 days');
    });

    // The horizon bounds which bucket wins, and it has to bound what goes into
    // it as well. getLiveWindow reads +14 days, so with one kickoff two hours
    // away the upcoming bucket also carries next week's fixtures -- and the
    // block rendered all six of them under a heading that says "What's on".
    it('shows only the fixtures inside the horizon, not the whole bucket', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(
        byCompetition({ [FIRST]: [match('soon', 2), match('sameday', 9), match('nextweek', 7 * 24)] }),
      );
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toEqual(['soon', 'sameday']);
      expect(html).toContain('next kickoff in about 2 hours');
    });

    // With no results either, a distant fixture still beats an empty block.
    it('falls back to a distant fixture when there is no result to show', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([match('faraway', 9 * 24)]);
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(matchIds(html)).toEqual(['faraway']);
      expect(html).toContain('next kickoff in about 9 days');
    });
  });

  // With nothing live and nothing scheduled in the window, an empty block reads
  // as a broken site -- so the digest leads with results and says so.
  it('falls back to recent results and names them', async () => {
    vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([match('done', -4, 'finished')]);
    const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
    expect(html).toContain('latest results');
    expect(html).toContain('data-match-id="done"');
  });

  it('says how far off the next kickoff is when nothing is live', async () => {
    vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([match('next', 4)]);
    const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
    expect(html).toContain('next kickoff in about 4 hours');
  });

  // The countdown has to be the nearest kickoff anywhere, not whichever
  // competition's feed happened to be merged first.
  it('counts down to the nearest kickoff across competitions', async () => {
    vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(
      byCompetition({ [FIRST]: [match('later', 9)], [SECOND]: [match('sooner', 4)] }),
    );
    const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
    expect(html).toContain('next kickoff in about 4 hours');
    expect(html).not.toContain('in about 9 hours');
  });

  describe('matchday category', () => {
    const home = (view: string | string[]) => Home({ params: { locale: 'en' }, searchParams: { view } });
    it('ranks and counts unique matches within the selected field before cutting the cards', async () => {
      const domestic = Array.from({ length: 6 }, (_, i) => match('men-' + i, -3 + i / 10, 'live'));
      const early = match('women-early', -1, 'live');
      const late = match('women-late', -0.5, 'live');
      const windows = vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(byCompetition({
        'liga-mx': domestic, nwsl: [late, early], wsl: [late],
      }));
      const html = await renderLocalized(await home('women'));
      expect(matchIds(html)).toEqual(['women-early', 'women-late']);
      expect(html).toContain('2 matches live right now.');
      expect(html).toContain('href="/en/competitions?view=women"');
      expect(html).toContain('href="/en/news?view=women"');
      for (const read of [windows, vi.mocked(dataStore.getLeaders), vi.mocked(dataStore.getNews)]) {
        expect(read.mock.calls.length).toBeGreaterThan(0);
        expect(read.mock.calls.every(([rc]) => rc.competition.category === 'women')).toBe(true);
      }
      expect(html.indexOf('class="dg-mcomp"')).toBeLessThan(html.indexOf('class="dg-mrow"'));
      expect(matchIds(await renderLocalized(await home('men')))).toEqual(domestic.map(m => m.id));
      expect(matchIds(await renderLocalized(await home(['women', 'men'])))).toEqual(domestic.map(m => m.id));
    });

    it('shows both América matches in All and the correct club in each filtered matchday', async () => {
      const americaMatch = (id: string, club: string) => ({
        ...match(id, 1), home: { ...team(club, 'AME'), name: 'América' },
      });
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(byCompetition({
        'liga-mx': [americaMatch('men-america', 'mex-america')],
        'liga-mx-femenil': [americaMatch('women-america', 'mex-w-america')],
      }));
      expect(matchIds(await renderLocalized(await home('all'))).sort()).toEqual(['men-america', 'women-america']);
      expect(matchIds(await renderLocalized(await home('women')))).toEqual(['women-america']);
      expect(matchIds(await renderLocalized(await home('men')))).toEqual(['men-america']);
    });

    it('keeps the good match when one eligible feed fails', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(async rc => {
        if (rc.competition.id === 'wsl') throw new Error('offline');
        return [match('one', -1, 'live')];
      });
      const html = await renderLocalized(await home('women'));
      expect(matchIds(html)).toEqual(['one']);
      expect(html).toContain('Some match results are unavailable');
    });

    it('does not claim there are no live matches while a feed is unavailable', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(async rc => {
        if (rc.competition.id === 'wsl') throw new Error('offline');
        return [match('next', 2)];
      });
      const html = await renderLocalized(await home('women'));
      expect(matchIds(html)).toEqual(['next']);
      expect(html).not.toContain('Nothing live right now');
    });

    it('does not call an incomplete or failed window empty', async () => {
      const read = vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(async rc => {
        if (rc.competition.id === 'wsl') throw new Error('offline');
        return [];
      });
      const partial = await renderLocalized(await home('women'));
      expect(partial).toContain('Some match results are unavailable');
      expect(partial).not.toContain('window is empty');
      read.mockRejectedValue(new Error('offline'));
      const failed = await renderLocalized(await home('women'));
      expect(failed).toContain('Matches are unavailable right now');
      expect(failed).not.toContain('window is empty');
      read.mockResolvedValue([]);
      const quiet = await renderLocalized(await home('women'));
      expect(quiet).toContain('No matches in the current window.');
      expect(quiet).toContain('href="/en/competitions?view=women"');
    });

    it('offers the 2023 archive in All and Women only after publication, without a feed read', async () => {
      const read = vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      const archiveId = 'womens-world-cup';
      expect(await renderLocalized(await home('women'))).not.toContain('From the archive');
      const resolve = registry.resolveSeason;
      const world = resolve('world-cup', '2022')!;
      vi.spyOn(registry, 'resolveSeason').mockImplementation((id, season) => id === archiveId && season === '2023'
        ? { competition: { ...world.competition, id, name: 'FIFA Women’s World Cup', category: 'women' },
            season: { ...world.season, id: '2023', label: '2023', publication: 'archive' } } : resolve(id, season));
      for (const view of ['women', 'all']) {
        const html = await renderLocalized(await home(view));
        expect(html).toContain('From the archive');
        expect(html).toContain('href="/en/c/womens-world-cup/2023"');
      }
      expect(await renderLocalized(await home('men'))).not.toContain('From the archive');
      for (const feed of [read, vi.mocked(dataStore.getLeaders), vi.mocked(dataStore.getNews)]) {
        expect(feed.mock.calls.some(([rc]) => rc.competition.id === archiveId)).toBe(false);
      }
    });

    it('keeps at most four feed reads in flight across the entire matchday', async () => {
      let active = 0, peak = 0;
      const observe = async () => { peak = Math.max(peak, ++active); await Promise.resolve(); active--; };
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(async () => { await observe(); return []; });
      vi.mocked(dataStore.getNews).mockImplementation(async () => { await observe(); return []; });
      vi.mocked(dataStore.getLeaders).mockImplementation(async () => { await observe(); return { scorers: [], assists: [] }; });
      await renderLocalized(await home('all'));
      expect(peak).toBeLessThanOrEqual(4);
    });
  });

  describe('empty states', () => {
    it('says so in every block when nothing is available', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(html).toContain('No matches in the current window.');
      expect(html).toContain('No scoring boards are published yet.');
      expect(html).toContain('News is unavailable right now.');
    });

    // The heading fell through to the recent-results wording with nothing to
    // show, so the page said "here are the latest results" directly above "No
    // matches in the current window."
    it('does not promise results above an empty block', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(html).toContain('window is empty');
      expect(html).not.toContain('latest results');
    });
  });

  describe('leading scorers', () => {
    it('shows the top five of the chosen competition board', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      vi.spyOn(dataStore, 'getLeaders').mockResolvedValue({
        scorers: [1, 2, 3, 4, 5, 6].map((r) => leader(r, `Player ${r}`)),
        assists: [],
      });
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(html).toContain('Player 5');
      expect(html).not.toContain('Player 6');
    });

    // Six boards used to fill the page; now one card is switched between them,
    // with the first four labelled and the rest behind a "+N more" toggle.
    it('renders one card with four labelled pills and a toggle for the rest', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      vi.spyOn(dataStore, 'getLeaders').mockResolvedValue({ scorers: [leader(1, 'Solo')], assists: [] });
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(ONGOING.length).toBeGreaterThan(4);
      expect(count(html, 'class="dg-board"')).toBe(1);
      expect(count(html, 'class="dg-pick" aria-pressed')).toBe(4);
      expect(count(html, 'class="dg-pick" aria-pressed="true"')).toBe(1);
      for (const comp of ONGOING.slice(0, 4)) expect(html).toContain(`<span class="dg-pick-label">${comp.shortName}</span>`);
      expect(html).not.toContain(`<span class="dg-pick-label">${ONGOING[4].shortName}</span>`);
      expect(count(html, 'dg-pick-more')).toBe(1);
      expect(html).toContain(`+${ONGOING.length - 4} more</button>`);
      expect(html).toContain('aria-expanded="false"');
    });

    it('links the board header to the full players leaderboard', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      vi.spyOn(dataStore, 'getLeaders').mockResolvedValue({ scorers: [leader(1, 'Solo')], assists: [] });
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      const seasonId = resolveSeason(FIRST)!.season.id;
      expect(html).toContain(`class="dg-blink" href="/en/c/${FIRST}/${seasonId}/players">All leaders →</a>`);
    });

    // The card opens on its first board, so the competition playing now has to
    // lead; idle competitions keep registry order behind it.
    it('orders scorer boards with competitions playing today ahead of idle ones', async () => {
      const [first, second] = [FIRST, SECOND].map((id) => getCompetition(id)!);
      vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(
        byCompetition({ [SECOND]: [match('second-live', 0, 'live')] }),
      );
      vi.spyOn(dataStore, 'getLeaders').mockImplementation(async (rc: CompetitionSeason) =>
        [FIRST, SECOND].includes(rc.competition.id)
          ? { scorers: [leader(1, `Scorer ${rc.competition.id}`)], assists: [] }
          : { scorers: [], assists: [] },
      );
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(html.match(/<span class="dg-bname">([^<]*)<\/span>/)?.[1]).toBe(second.shortName);
      expect(html).toContain(`Scorer ${SECOND}`);
      expect(html.indexOf(`title="${second.name}"`)).toBeLessThan(html.indexOf(`title="${first.name}"`));
    });

    // A board saying only "WORLD CUP" beside in-progress league boards gives
    // the reader nothing to tell a concluded tournament from a live race.
    it('names the season each board is for', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      vi.spyOn(dataStore, 'getLeaders').mockResolvedValue({ scorers: [leader(1, 'Solo')], assists: [] });
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      const label = resolveSeason(FIRST)!.season.label;
      expect(html).toContain(`<span class="dg-bseason">${label}</span>`);
    });
  });

  describe('news', () => {
    it('lists news across competitions', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      vi.spyOn(dataStore, 'getNews').mockResolvedValue([article('a'), article('b'), article('c')]);
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(html).toContain('Headline a');
      // Two per competition, so the third from one feed never crowds out another
      // competition's lead story.
      expect(html).not.toContain('Headline c');
    });

    // ESPN publishes the same wire story under several leagues. Asserting only
    // that the headline is present passes whether the dedupe runs or not.
    it('shows a syndicated story exactly once', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      vi.spyOn(dataStore, 'getNews').mockResolvedValue([article('shared')]);
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(count(html, 'Headline shared')).toBe(1);
      expect(count(html, 'class="dg-nw"')).toBe(1);
    });

    it('orders stories newest first across competitions', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      vi.spyOn(dataStore, 'getNews').mockImplementation(
        byCompetition({
          [FIRST]: [article('old', '2026-08-18T06:00:00Z')],
          [SECOND]: [article('newest', '2026-08-18T11:30:00Z')],
          [ONGOING[2].id]: [article('middle', '2026-08-18T09:00:00Z')],
        }),
      );
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(html.indexOf('Headline newest')).toBeLessThan(html.indexOf('Headline middle'));
      expect(html.indexOf('Headline middle')).toBeLessThan(html.indexOf('Headline old'));
    });

    it('caps the number of stories', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      vi.spyOn(dataStore, 'getNews').mockImplementation(async (rc: CompetitionSeason) => [
        article(`${rc.competition.id}-1`),
        article(`${rc.competition.id}-2`),
      ]);
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(ONGOING.length * 2).toBeGreaterThan(6);
      expect(count(html, 'class="dg-nw"')).toBe(6);
    });

    // The competition label was wrong on most rows -- ESPN's per-league /news
    // is mostly generic -- and arbitrary besides, since the dedupe keeps
    // whichever copy sorted first. A row says how old it is instead.
    it('dates a story rather than attributing it to a competition feed', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      vi.spyOn(dataStore, 'getNews').mockImplementation(
        byCompetition({ [FIRST]: [article('a', '2026-08-18T10:00:00Z')] }),
      );
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(html).toContain('2 hr. ago');
      expect(html).not.toContain(`<span class="dg-nwsrc">${ONGOING[0].shortName}</span>`);
    });

    // Every row leaves for ESPN in a new tab; without this the block led
    // nowhere inside ScoreArc at all.
    it('offers a way into the app', async () => {
      vi.spyOn(dataStore, 'getLiveWindow').mockResolvedValue([]);
      const html = await renderLocalized(await Home({ params: { locale: 'en' } }));
      expect(html).toContain('href="/en/news"');
    });
  });
});

it('the quiet-day destination lists only published competitions in the requested view', async () => {
  const { default: Directory } = await import('./competitions/page');
  const html = await renderLocalized(await Directory({ params: { locale: 'es' }, searchParams: { view: 'women' } }), 'es');
  expect(html).toContain('href="/es/c/liga-mx-femenil/2026-apertura"');
  expect(html).not.toContain('href="/es/c/liga-mx/2026-apertura"');
  expect(html).not.toContain('/womens-world-cup/2023');
});

it('shares the scoped matchday and quiet-day directory with their own titles, URLs and brand image', async () => {
  const home = await import('./page');
  const directory = await import('./competitions/page');
  const parent = Promise.resolve({ openGraph: { images: ['/brand/og.png'] }, twitter: { card: 'summary_large_image', images: ['/brand/og.png'] } }) as unknown as ResolvingMetadata;
  const props = { params: { locale: 'es' }, searchParams: { view: 'women' } };
  for (const [page, path] of [[home, '/es?view=women'], [directory, '/es/competitions?view=women']] as const) {
    const meta = await page.generateMetadata(props, parent);
    expect(meta.title).toContain('Femenil');
    expect(meta.openGraph).toMatchObject({ url: path, title: meta.title, images: ['/brand/og.png'] });
    expect(meta.alternates?.canonical).toBe(path);
  }
});
