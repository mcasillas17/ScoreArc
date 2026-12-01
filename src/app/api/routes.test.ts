import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { dataStore } from '@/server/data/store';
import * as competitions from '@/server/data/competitions';
import { currentWeekRange } from '@/server/data/dateRange';
import { trackAPIRequestFailure } from '@/lib/telemetry/server';
import { ogUrl } from '@/lib/ogUrl';

vi.mock('@/server/data/store', async (orig) => {
  const mod = (await orig()) as typeof import('@/server/data/store');
  return { ...mod, dataStore: { ...mod.dataStore } };
});

vi.mock('@/lib/telemetry/server', () => ({ trackAPIRequestFailure: vi.fn() }));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

vi.mock('next/og', () => ({
  ImageResponse: class ImageResponse extends Response {
    constructor(
      public element: React.ReactElement,
      public options: { width: number; height: number },
    ) { super(renderToStaticMarkup(element), { headers: { 'content-type': 'image/png' } }); }
  },
}));

const route = () => import('./[comp]/[season]/matches/route');
const wc = { comp: 'world-cup', season: '2026' };
const mx = { comp: 'liga-mx', season: '2026-apertura' };
const get = async (query: string, params = mx) =>
  (await route()).GET(new Request(`http://x/api/matches${query}`), { params: Promise.resolve(params) });

const getBothBoards = async (params = mx) => (await import('./[comp]/[season]/leaders/route')).GET(
  new Request('http://x/api/leaders'), { params: Promise.resolve(params) },
);

it('serves both boards from one leaders read and one slug lookup under the standard CDN policy', async () => {
  const row = { rank: 1, player: 'Test player', athleteId: '11', teamId: null, teamAbbr: 'FC', teamName: 'Test FC',
    teamCrestUrl: null, value: 4, matches: 2 };
  const board = vi.spyOn(dataStore, 'getLeaders').mockResolvedValue({ scorers: [row], assists: [{ ...row, value: 2 }] });
  const teams = vi.spyOn(dataStore, 'getEditionTeams').mockResolvedValue([]);
  const response = await getBothBoards();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=300');
  expect(await response.json()).toEqual({ scorers: [{ ...row, playerSlug: null }], assists: [{ ...row, value: 2, playerSlug: null }] });
  expect(board).toHaveBeenCalledOnce();
  expect(teams).toHaveBeenCalledOnce();
});

it('requires the edition leaders resource before requesting the combined boards', async () => {
  const read = vi.spyOn(dataStore, 'getLeaders');
  const scope = competitions.resolveSeason(mx.comp, mx.season)!;
  vi.spyOn(competitions, 'resolveSeason').mockReturnValueOnce({ ...scope, season: { ...scope.season, resources: ['scores'] } });
  expect((await getBothBoards()).status).toBe(404);
  expect(read).not.toHaveBeenCalled();
});

it('returns the unknown-season response for an unpublished scope or unsupported resource without a source read', async () => {
  const { GET } = await import('./[comp]/[season]/top-scorers/route');
  const read = vi.spyOn(dataStore, 'getLeaders');
  const request = (comp: string, season: string) => GET(new Request('http://x/'), { params: Promise.resolve({ comp, season }) });
  const missing = await request('missing', '2023');
  const hidden = await request('womens-world-cup', '2023');
  const scope = competitions.resolveSeason(wc.comp, wc.season)!;
  vi.spyOn(competitions, 'resolveSeason').mockReturnValueOnce({ ...scope, season: { ...scope.season, resources: ['scores'] } });
  const unsupported = await request(wc.comp, wc.season);
  expect([missing.status, hidden.status, unsupported.status]).toEqual([404, 404, 404]);
  const unknown = await missing.json();
  expect(await hidden.json()).toEqual(unknown);
  expect(await unsupported.json()).toEqual(unknown);
  expect(read).not.toHaveBeenCalled();
});

const sensitiveProviderFailure = new Error(
  'upstream unavailable: sensitive provider detail',
);

const migratedRouteCases = [
  {
    name: 'bracket',
    telemetry: 'bracket',
    comp: wc.comp,
    season: wc.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getBracket').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => (await import('./[comp]/[season]/bracket/route')).GET(
      new Request('http://x/api/world-cup/2026/bracket'),
      { params: Promise.resolve(wc) },
    ),
    getMissing: async () => (await import('./[comp]/[season]/bracket/route')).GET(
      new Request('http://x/api/nope/2026/bracket'),
      { params: Promise.resolve({ comp: 'nope', season: '2026' }) },
    ),
  },
  {
    name: 'match summary',
    telemetry: 'match-summary',
    comp: wc.comp,
    season: wc.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getMatchSummary').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => (await import('./[comp]/[season]/match/[id]/route')).GET(
      new Request('http://x/api/world-cup/2026/match/401?home=MEX&away=USA'),
      { params: Promise.resolve({ ...wc, id: '401' }) },
    ),
    getMissing: async () => (await import('./[comp]/[season]/match/[id]/route')).GET(
      new Request('http://x/api/nope/2026/match/401'),
      { params: Promise.resolve({ comp: 'nope', season: '2026', id: '401' }) },
    ),
  },
  {
    name: 'matches',
    telemetry: 'matches',
    comp: wc.comp,
    season: wc.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getFixtures').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => get('', wc),
    getMissing: async () => get('', { comp: 'nope', season: '2026' }),
  },
  {
    name: 'news',
    telemetry: 'news',
    comp: wc.comp,
    season: wc.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getNews').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => (await import('./[comp]/[season]/news/route')).GET(
      new Request('http://x/api/world-cup/2026/news'),
      { params: Promise.resolve(wc) },
    ),
    getMissing: async () => (await import('./[comp]/[season]/news/route')).GET(
      new Request('http://x/api/nope/2026/news'),
      { params: Promise.resolve({ comp: 'nope', season: '2026' }) },
    ),
  },
  {
    name: 'standings form',
    telemetry: 'standings-form',
    comp: wc.comp,
    season: wc.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getStandings').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => (await import('./[comp]/[season]/standings/form/route')).GET(
      new Request('http://x/api/world-cup/2026/standings/form'),
      { params: Promise.resolve(wc) },
    ),
    getMissing: async () => (await import('./[comp]/[season]/standings/form/route')).GET(
      new Request('http://x/api/nope/2026/standings/form'),
      { params: Promise.resolve({ comp: 'nope', season: '2026' }) },
    ),
  },
  {
    name: 'standings',
    telemetry: 'standings',
    comp: wc.comp,
    season: wc.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getStandings').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => (await import('./[comp]/[season]/standings/route')).GET(
      new Request('http://x/api/world-cup/2026/standings'),
      { params: Promise.resolve(wc) },
    ),
    getMissing: async () => (await import('./[comp]/[season]/standings/route')).GET(
      new Request('http://x/api/nope/2026/standings'),
      { params: Promise.resolve({ comp: 'nope', season: '2026' }) },
    ),
  },
  {
    name: 'player',
    telemetry: 'player',
    comp: mx.comp,
    season: mx.season,
    // Unavailable membership cannot establish that a bookmarked player is absent.
    rejectProvider: () => vi.spyOn(dataStore, 'getEditionTeams').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => (await import('./[comp]/[season]/player/[playerSlug]/route')).GET(
      new Request('http://x/api/liga-mx/2026-apertura/player/ali-avila'),
      { params: Promise.resolve({ ...mx, playerSlug: 'ali-avila' }) },
    ),
    getMissing: async () => (await import('./[comp]/[season]/player/[playerSlug]/route')).GET(
      new Request('http://x/api/nope/2026/player/ali-avila'),
      { params: Promise.resolve({ comp: 'nope', season: '2026', playerSlug: 'ali-avila' }) },
    ),
  },
  {
    name: 'team',
    telemetry: 'team',
    comp: mx.comp,
    season: mx.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getTeam').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => (await import('./[comp]/[season]/team/[teamId]/route')).GET(
      new Request('http://x/api/liga-mx/2026-apertura/team/mex-america'),
      { params: Promise.resolve({ ...mx, teamId: 'mex-america' }) },
    ),
    getMissing: async () => (await import('./[comp]/[season]/team/[teamId]/route')).GET(
      new Request('http://x/api/nope/2026/team/mex-america'),
      { params: Promise.resolve({ comp: 'nope', season: '2026', teamId: 'mex-america' }) },
    ),
  },
  {
    name: 'both leaderboards',
    telemetry: 'leaders',
    comp: mx.comp,
    season: mx.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getLeaders').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: () => getBothBoards(),
    getMissing: () => getBothBoards({ comp: 'nope', season: '2026' }),
  },
  {
    name: 'top assists',
    telemetry: 'top-assists',
    comp: wc.comp,
    season: wc.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getLeaders').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => (await import('./[comp]/[season]/top-assists/route')).GET(
      new Request('http://x/api/world-cup/2026/top-assists'),
      { params: Promise.resolve(wc) },
    ),
    getMissing: async () => (await import('./[comp]/[season]/top-assists/route')).GET(
      new Request('http://x/api/nope/2026/top-assists'),
      { params: Promise.resolve({ comp: 'nope', season: '2026' }) },
    ),
  },
  {
    name: 'top scorers',
    telemetry: 'top-scorers',
    comp: wc.comp,
    season: wc.season,
    rejectProvider: () => vi.spyOn(dataStore, 'getLeaders').mockRejectedValueOnce(sensitiveProviderFailure),
    getValid: async () => (await import('./[comp]/[season]/top-scorers/route')).GET(
      new Request('http://x/api/world-cup/2026/top-scorers'),
      { params: Promise.resolve(wc) },
    ),
    getMissing: async () => (await import('./[comp]/[season]/top-scorers/route')).GET(
      new Request('http://x/api/nope/2026/top-scorers'),
      { params: Promise.resolve({ comp: 'nope', season: '2026' }) },
    ),
  },
] as const;

describe.each(migratedRouteCases)('stable API errors — $name', (routeCase) => {
  it('returns an exact code-only 404 without provider access or telemetry', async () => {
    const provider = routeCase.rejectProvider();

    const response = await routeCase.getMissing();

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: 'NOT_FOUND' } });
    expect(provider).not.toHaveBeenCalled();
    expect(trackAPIRequestFailure).not.toHaveBeenCalled();
  });

  it('returns an exact code-only 502 and preserves route telemetry', async () => {
    routeCase.rejectProvider();

    const response = await routeCase.getValid();
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body).toEqual({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(JSON.stringify(body)).not.toContain('sensitive provider detail');
    expect(trackAPIRequestFailure).toHaveBeenCalledOnce();
    expect(trackAPIRequestFailure).toHaveBeenCalledWith(
      routeCase.telemetry,
      502,
      routeCase.comp,
      routeCase.season,
    );
  });
});


describe('API CDN cache headers', () => {
  it('extends CDN freshness only for a settled concluded bracket with a finished final', async () => {
    const { GET } = await import('./[comp]/[season]/bracket/route');
    const { mapBracket } = await import('@/server/data/providers/espn-bracket');
    const { default: scoreboard } = await import('@/server/data/__fixtures__/espn-bracket-2022.json');
    const bracket = mapBracket(scoreboard);
    const read = vi.spyOn(dataStore, 'getBracket').mockResolvedValue(bracket);
    const request = () => GET(new Request('http://x/api/world-cup/2026/bracket'), { params: Promise.resolve(wc) });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-07-21T23:59:59Z'));
      expect((await request()).headers.get('cache-control')).toContain('s-maxage=10,');
      await vi.advanceTimersByTimeAsync(1_000);
      expect((await request()).headers.get('cache-control')).toBe('public, max-age=60, s-maxage=3600, must-revalidate');
      read.mockResolvedValue(bracket.filter(round => round.slug !== 'final'));
      expect((await request()).headers.get('cache-control')).toContain('s-maxage=10,');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sets s-maxage=10 for live routes, s-maxage=60 for standard routes, and s-maxage=3600 for archives', async () => {
    vi.spyOn(dataStore, 'getBracket').mockResolvedValueOnce([]);
    const liveRes = await (await import('./[comp]/[season]/bracket/route')).GET(
      new Request('http://x/api/world-cup/2026/bracket'),
      { params: Promise.resolve(wc) },
    );
    expect(liveRes.status).toBe(200);
    expect(liveRes.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=10, stale-while-revalidate=30');

    vi.spyOn(dataStore, 'getStandings').mockResolvedValueOnce([]);
    const stdRes = await (await import('./[comp]/[season]/standings/route')).GET(
      new Request('http://x/api/world-cup/2026/standings'),
      { params: Promise.resolve(wc) },
    );
    expect(stdRes.status).toBe(200);
    expect(stdRes.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=300');

    vi.spyOn(dataStore, 'getStandings').mockResolvedValueOnce([]);
    const archiveRes = await (await import('./[comp]/[season]/standings/route')).GET(
      new Request('http://x/api/world-cup/2022/standings'),
      { params: Promise.resolve({ comp: 'world-cup', season: '2022' }) },
    );
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
  });
});

describe('player route slug resolution', () => {
  it('404s an unknown slug without an athlete request', async () => {
    vi.spyOn(dataStore, 'getEditionTeams').mockResolvedValueOnce([]);
    const getPlayer = vi.spyOn(dataStore, 'getPlayer');
    const response = await (await import('./[comp]/[season]/player/[playerSlug]/route')).GET(
      new Request('http://x/api/liga-mx/2026-apertura/player/nobody-here'),
      { params: Promise.resolve({ ...mx, playerSlug: 'nobody-here' }) },
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: { code: 'NOT_FOUND' } });
    expect(getPlayer).not.toHaveBeenCalled();
    expect(trackAPIRequestFailure).not.toHaveBeenCalled();
  });

  it.each(['../etc', 'UPPER', 'foo_bar', 'a'.repeat(101)])(
    '404s malformed playerSlug %s before touching rosters or players',
    async (badSlug) => {
      const getEditionTeams = vi.spyOn(dataStore, 'getEditionTeams');
      const getPlayer = vi.spyOn(dataStore, 'getPlayer');
      const response = await (await import('./[comp]/[season]/player/[playerSlug]/route')).GET(
        new Request(`http://x/api/liga-mx/2026-apertura/player/${encodeURIComponent(badSlug)}`),
        { params: Promise.resolve({ ...mx, playerSlug: badSlug }) },
      );

      expect(response.status).toBe(404);
      expect(getEditionTeams).not.toHaveBeenCalled();
      expect(getPlayer).not.toHaveBeenCalled();
    },
  );
});

// The summary route's player-slug enrichment (docs/PRODUCT_ROADMAP.md E5's
// leftover): lineup and scorer entries gain playerSlug from the competition's
// roster index, best-effort so a broken index costs only the links.
describe('match summary route — player slug enrichment', () => {
  beforeEach(() => vi.restoreAllMocks());

  const summaryFixture = {
    scorers: [
      { teamId: '222', player: 'Alí Ávila', minute: "10'", penalty: false, shootout: false, ownGoal: false, athleteId: '297287' },
    ],
    cards: [],
    stats: null,
    winProbability: null,
    lineups: {
      home: {
        formation: '4-3-3',
        players: [{ name: 'Alí Ávila', number: 9, position: 'F', jersey: null, starter: true, stats: null, athleteId: '297287' }],
      },
      away: { formation: '4-3-3', players: [] },
    },
    videos: [],
    shootoutDetail: null,
    info: null,
    form: null,
    commentary: [],
    h2h: [],
  };

  it('fills playerSlug on scorers and lineup players from the roster index', async () => {
    vi.spyOn(dataStore, 'getMatchSummary').mockResolvedValueOnce(summaryFixture as never);
    vi.spyOn(dataStore, 'getEditionTeams').mockResolvedValueOnce([
      { id: '222', name: 'QRO', abbr: 'QRO', crestUrl: null },
    ] as never);
    vi.spyOn(dataStore, 'getSquad').mockImplementation(async (_rc, teamId) =>
      (teamId === '222'
        ? [{ id: '297287', name: 'Alí Ávila', jersey: 9, position: 'F', age: null, nationality: null, headshotUrl: null, stats: null }]
        : []) as never,
    );

    const response = await (await import('./[comp]/[season]/match/[id]/route')).GET(
      new Request('http://x/api/liga-mx/2026-apertura/match/401?home=222&away=227'),
      { params: Promise.resolve({ ...mx, id: '401' }) },
    );
    const body = await response.json();
    expect(body.scorers[0].playerSlug).toBe('ali-avila');
    expect(body.lineups.home.players[0].playerSlug).toBe('ali-avila');
  });

  it('degrades to unenriched slugs (never a failed response) when the index cannot build', async () => {
    vi.spyOn(dataStore, 'getMatchSummary').mockResolvedValueOnce(summaryFixture as never);
    vi.spyOn(dataStore, 'getEditionTeams').mockRejectedValueOnce(new Error('upstream unavailable'));

    const response = await (await import('./[comp]/[season]/match/[id]/route')).GET(
      new Request('http://x/api/liga-mx/2026-apertura/match/401?home=222&away=227'),
      { params: Promise.resolve({ ...mx, id: '401' }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.scorers[0].playerSlug).toBeUndefined();
    expect(body.lineups.home.players[0].playerSlug).toBeUndefined();
  });

  // withSummaryPlayerSlugs only catches a REJECTED index build -- a
  // slow-but-not-failing upstream never rejects, it just hangs. The route
  // races enrichment against an 800ms fallback so a hung roster fetch cannot
  // hang the popup.
  it('falls back to the unenriched summary if the index has not resolved after 800ms', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(dataStore, 'getMatchSummary').mockResolvedValueOnce(summaryFixture as never);
      // Membership finishes after the popup's deadline. Do not then launch rosters.
      let finish!: (teams: Awaited<ReturnType<typeof dataStore.getEditionTeams>>) => void;
      vi.spyOn(dataStore, 'getEditionTeams').mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
      const squad = vi.spyOn(dataStore, 'getSquad').mockResolvedValue([]);

      const responsePromise = (await import('./[comp]/[season]/match/[id]/route')).GET(
        new Request('http://x/api/liga-mx/2026-apertura/match/401?home=222&away=227'),
        { params: Promise.resolve({ ...mx, id: '401' }) },
      );
      await vi.advanceTimersByTimeAsync(800);
      const response = await responsePromise;
      finish([{ id: '222', name: 'QRO', abbr: 'QRO', crestUrl: null }]);
      await vi.advanceTimersByTimeAsync(0);
      expect(squad).not.toHaveBeenCalled();

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.scorers[0].playerSlug).toBeUndefined();
      expect(body.lineups.home.players[0].playerSlug).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('match summary route — rejected input', () => {
  it.each([
    ['an event id carrying a second query parameter', '401&lang=xx', 'home=222&away=227'],
    ['a side id carrying a path', '401', 'home=../x&away=227'],
  ])('400s %s without a source read', async (_name, id, query) => {
    const spy = vi.spyOn(dataStore, 'getMatchSummary');
    const { GET } = await import('./[comp]/[season]/match/[id]/route');
    const res = await GET(
      new Request(`http://x/api/liga-mx/2026-apertura/match/${encodeURIComponent(id)}?${query}`),
      { params: Promise.resolve({ comp: 'liga-mx', season: '2026-apertura', id }) },
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { code: 'INVALID_REQUEST' } });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('team route not-found result', () => {
  it('returns an exact code-only 404 when the provider has no team', async () => {
    vi.spyOn(dataStore, 'getTeam').mockResolvedValueOnce(null);
    const response = await (await import('./[comp]/[season]/team/[teamId]/route')).GET(
      new Request('http://x/api/liga-mx/2026-apertura/team/mex-america'),
      { params: Promise.resolve({ ...mx, teamId: 'mex-america' }) },
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: 'NOT_FOUND' } });
    expect(trackAPIRequestFailure).not.toHaveBeenCalled();
  });
});

describe('competition/season resolution', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('resolves the competition + season', async () => {
    const spy = vi.spyOn(dataStore, 'getFixtures').mockResolvedValueOnce([]);
    const res = await get('', { comp: 'leagues-cup', season: '2026' });
    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        competition: expect.objectContaining({ id: 'leagues-cup' }),
        season: expect.objectContaining({ id: '2026' }),
      }),
      expect.any(String),
      expect.any(AbortSignal),
    );
  });

  it('404s an unknown competition', async () => {
    const res = await get('', { comp: 'nope', season: '2026' });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'NOT_FOUND' } });
    expect(trackAPIRequestFailure).not.toHaveBeenCalled();
  });

  it('404s an unknown season', async () => {
    const res = await get('', { comp: 'world-cup', season: '1999' });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'NOT_FOUND' } });
    expect(trackAPIRequestFailure).not.toHaveBeenCalled();
  });

  it('tracks an upstream failure', async () => {
    vi.spyOn(dataStore, 'getFixtures').mockRejectedValueOnce(
      new Error('upstream unavailable: sensitive provider detail'),
    );
    const res = await get('', wc);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
    expect(trackAPIRequestFailure).toHaveBeenCalledWith('matches', 502, 'world-cup', '2026');
  });
});

// This endpoint replaced three that differed only by hidden defaults. Each
// case below pins one of those defaults to an explicit parameter, so a future
// refactor cannot quietly re-merge them.
describe('GET /api/[comp]/[season]/matches — window selection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-18T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('defaults to the current week, unenriched', async () => {
    const fixtures = vi.spyOn(dataStore, 'getFixtures').mockResolvedValueOnce([]);
    const enriched = vi.spyOn(dataStore, 'getMatches');
    const res = await get('');
    expect(res.status).toBe(200);
    expect(fixtures).toHaveBeenCalledWith(expect.anything(), currentWeekRange(new Date()), expect.any(AbortSignal));
    expect(enriched).not.toHaveBeenCalled();
  });

  // detail=summary is the old /matches route: one upstream request per match.
  it('uses the enriching store method only for detail=summary', async () => {
    const enriched = vi.spyOn(dataStore, 'getMatches').mockResolvedValueOnce([]);
    const fixtures = vi.spyOn(dataStore, 'getFixtures');
    const res = await get('?detail=summary');
    expect(res.status).toBe(200);
    expect(enriched).toHaveBeenCalledWith(expect.anything(), currentWeekRange(new Date()), expect.any(AbortSignal));
    expect(fixtures).not.toHaveBeenCalled();
  });

  it('passes a validated range through', async () => {
    const fixtures = vi.spyOn(dataStore, 'getFixtures').mockResolvedValueOnce([]);
    const res = await get('?range=20260801-20260831');
    expect(res.status).toBe(200);
    expect(fixtures).toHaveBeenCalledWith(
      expect.objectContaining({ competition: expect.objectContaining({ id: 'liga-mx' }) }),
      '20260801-20260831',
      expect.any(AbortSignal),
    );
  });

  // state=scheduled with no range is the old /upcoming route: the forward
  // feed, deliberately NOT the current week, which is empty most days.
  it('uses the forward feed for state=scheduled without a range', async () => {
    const upcoming = vi.spyOn(dataStore, 'getUpcoming').mockResolvedValueOnce([]);
    const fixtures = vi.spyOn(dataStore, 'getFixtures');
    const res = await get('?state=scheduled&limit=12');
    expect(res.status).toBe(200);
    expect(upcoming).toHaveBeenCalledWith(expect.anything(), 12, expect.any(AbortSignal));
    expect(fixtures).not.toHaveBeenCalled();
  });

  it('filters within the window when state=scheduled is combined with a range', async () => {
    const rows = [
      { id: '1', state: 'scheduled' },
      { id: '2', state: 'post' },
      { id: '3', state: 'scheduled' },
    ] as never[];
    vi.spyOn(dataStore, 'getFixtures').mockResolvedValueOnce(rows);
    const upcoming = vi.spyOn(dataStore, 'getUpcoming');
    const res = await get('?range=20260801-20260831&state=scheduled');
    expect(await res.json()).toEqual([{ id: '1', state: 'scheduled' }, { id: '3', state: 'scheduled' }]);
    expect(upcoming).not.toHaveBeenCalled();
  });

  it('applies limit to a windowed read', async () => {
    vi.spyOn(dataStore, 'getFixtures').mockResolvedValueOnce([{ id: '1' }, { id: '2' }, { id: '3' }] as never[]);
    const res = await get('?range=20260801-20260831&limit=2');
    expect(await res.json()).toHaveLength(2);
  });
});

// The range is interpolated into a URL called against a third-party API, so a
// bad parameter must stop before the provider is touched.
describe('GET /api/[comp]/[season]/matches — rejected input', () => {
  beforeEach(() => vi.restoreAllMocks());

  const bad = [
    ['a malformed range', '?range=2026-08-01'],
    ['a reversed range', '?range=20260831-20260801'],
    ['a range beyond the span cap', '?range=20260101-20261231'],
    ['an unknown state', '?state=finished'],
    ['an unknown detail level', '?detail=everything'],
    ['an enriched window beyond the summary cap', '?range=20260801-20260901&detail=summary'],
    ['a non-numeric limit', '?limit=abc'],
    ['a limit out of range', '?limit=0'],
  ] as const;

  for (const [name, query] of bad) {
    it(`400s on ${name} without calling the provider`, async () => {
      const fixtures = vi.spyOn(dataStore, 'getFixtures').mockResolvedValue([]);
      const enriched = vi.spyOn(dataStore, 'getMatches').mockResolvedValue([]);
      const upcoming = vi.spyOn(dataStore, 'getUpcoming').mockResolvedValue([]);
      const res = await get(query);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { code: 'INVALID_REQUEST' } });
      expect(fixtures).not.toHaveBeenCalled();
      expect(enriched).not.toHaveBeenCalled();
      expect(upcoming).not.toHaveBeenCalled();
      expect(trackAPIRequestFailure).not.toHaveBeenCalled();
    });
  }

  it('404s an unknown competition before validating anything', async () => {
    const fixtures = vi.spyOn(dataStore, 'getFixtures').mockResolvedValue([]);
    const res = await get('?range=20260801-20260831', { comp: 'nope', season: '2026-27' });
    expect(res.status).toBe(404);
    expect(fixtures).not.toHaveBeenCalled();
  });
});

const ogRoute = () => import('./og/route');
// The renderer mock serializes the card tree so we can check the selected assets and copy.
const png = readFileSync(new URL('../../../public/brand/scorearc-mark-512.png', import.meta.url));
const raster = () => new Response(png, { headers: { 'content-type': 'image/png' } });
const inlineRaster = 'data:image/png;base64,';
const ogMarkup = async (
  query: string,
  imageFetch: (url: string) => Promise<Response> = async () => raster(),
) => {
  const fetchImage = vi.fn((url: string, _init: RequestInit) => imageFetch(url));
  vi.stubGlobal('fetch', fetchImage);
  const mark = readFileSync(new URL('../../../public/brand/scorearc-mark-dark.svg', import.meta.url)).toString('base64');
  vi.stubEnv('SCOREARC_OG_MARK', `data:image/svg+xml;base64,${mark}`);
  try {
    const response = await (await ogRoute()).GET(new NextRequest(`http://x/api/og${query}`));
    return {
      status: response.status,
      html: await response.text(),
      cache: response.headers.get('Cache-Control'),
      cdn: response.headers.get('Vercel-CDN-Cache-Control'),
      requests: fetchImage.mock.calls.map(([url, init]) => [url, init.method ?? 'GET']),
    };
  } finally {
    vi.unstubAllGlobals();
  }
};

describe('GET /api/og — card variants', () => {
  const CREST = 'https://a.espncdn.com/i/teamlogos/soccer/500/227.png';

  it('embeds the brand and fetches the player crest once', async () => {
    const result = await ogMarkup(`?compId=liga-mx&subject=Player&crest=${encodeURIComponent(CREST)}`);
    expect(result.requests).toEqual([[CREST, 'GET']]);
    expect(result.html).toContain('data:image/svg+xml;base64,');
    expect(result.html).toContain(inlineRaster);
    expect(result.html).not.toContain(CREST);
    expect(result.cdn).toBe('public, s-maxage=86400, stale-while-revalidate=604800');
    expect(result.cache).toBe('public, max-age=300');
  });

  it('caches the canonical default card without requesting any external assets', async () => {
    const result = await ogMarkup('?locale=es');
    expect(result.html).toContain('Fútbol en vivo');
    expect(result.requests).toEqual([]);
    expect(result.cdn).toContain('s-maxage=86400');
  });

  it('stops reading oversized images even without a content length', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(64 * 1024)); },
      cancel,
    });
    const result = await ogMarkup('?compId=liga-mx', async () => new Response(body, { headers: { 'content-type': 'image/png' } }));
    expect(result.status).toBe(200);
    expect(result.html).not.toContain(inlineRaster);
    expect(result.cdn).toBe('no-store');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([
    ['image/svg+xml', '<svg></svg>'],
    ['image/png', '<html>invalid file</html>'],
    ['image/png', '\x89PNG'],
  ])('drops unsupported or malformed %s bytes and keeps the fallback out of caches', async (mediaType, body) => {
    const result = await ogMarkup('?compId=liga-mx', async () => new Response(body, { headers: { 'content-type': mediaType } }));
    expect(result.html).toContain('Liga MX');
    expect(result.html).not.toContain(inlineRaster);
    expect(result.cache).toBe('no-store');
    expect(result.cdn).toBe('no-store');
  });

  it.each([
    ['image/gif', 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='],
    ['image/webp', 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA=='],
  ])('falls back for %s, which the Edge PNG renderer silently leaves transparent', async (type, base64) => {
    const result = await ogMarkup('?compId=liga-mx', async () => new Response(Buffer.from(base64, 'base64'), {
      headers: { 'content-type': type },
    }));
    expect(result.html).not.toContain(`data:${type};base64,`);
    expect(result.cdn).toBe('no-store');
  });

  it('loads a fallback crest only when the preferred flag fails, and retries the flag on the next request', async () => {
    const link = `?champ=MEX&compId=world-cup&crest=${encodeURIComponent(CREST)}`;
    const flag = 'https://flagcdn.com/w160/mx.png';
    const degraded = await ogMarkup(link, async url => url === flag ? new Response(null, { status: 503 }) : raster());
    expect(degraded.requests).toEqual([[flag, 'GET'], [CREST, 'GET']]);
    expect(degraded.html).toContain(inlineRaster);
    expect(degraded.cdn).toBe('no-store');
    const recovered = await ogMarkup(link);
    expect(recovered.requests).toEqual([[flag, 'GET']]);
    expect(recovered.cdn).toContain('s-maxage=86400');
  });

  it('recovers from a late asset render failure without publishing a shared cache entry', async () => {
    vi.spyOn(Response.prototype, 'arrayBuffer').mockRejectedValueOnce(new Error('invalid image data'));
    const result = await ogMarkup('?compId=liga-mx');
    expect(result.status).toBe(200);
    expect(result.html).toContain('Liga MX');
    expect(result.html).not.toContain(inlineRaster);
    expect(result.cdn).toBe('no-store');
  });

  it('uses the team crest if a downloaded national flag cannot render', async () => {
    vi.spyOn(Response.prototype, 'arrayBuffer').mockRejectedValueOnce(new Error('invalid flag'));
    const result = await ogMarkup(`?champ=MEX&compId=world-cup&crest=${encodeURIComponent(CREST)}`);
    expect(result.requests).toEqual([['https://flagcdn.com/w160/mx.png', 'GET'], [CREST, 'GET']]);
    expect(result.html).toContain(inlineRaster);
    expect(result.cdn).toBe('no-store');
  });

  it('returns an uncacheable error when the renderer cannot finish the image', async () => {
    vi.spyOn(Response.prototype, 'arrayBuffer').mockRejectedValue(new Error('render failed'));
    const result = await ogMarkup('?compId=liga-mx');
    expect(result.status).toBe(500);
    expect(result.cache).toBe('no-store');
    expect(result.cdn).toBe('no-store');
  });

  it.each([
    ['en', 'liga-mx', 'MY PREDICTED CHAMPION'],
    ['en', 'liga-mx-femenil', 'MY PREDICTED CHAMPION'],
    ['es', 'liga-mx', 'MI CAMPEÓN PRONOSTICADO'],
    ['es', 'liga-mx-femenil', 'MIS CAMPEONAS PRONOSTICADAS'],
  ])('renders category-aware champion copy for %s/%s', async (locale, comp, title) => {
    const { html } = await ogMarkup(`?locale=${locale}&compId=${comp}&champ=AME&name=Am%C3%A9rica`);
    expect(html).toContain(title);
  });

  it('keeps the two América cards distinct when neither crest can load', async () => {
    const men = await ogMarkup('?subject=Am%C3%A9rica&compId=liga-mx&comp=Liga+MX+Apertura+2026', async () => new Response(null, { status: 404 }));
    const women = await ogMarkup('?subject=Am%C3%A9rica&compId=liga-mx-femenil&comp=Liga+MX+Femenil+Apertura+2026', async () => new Response(null, { status: 404 }));
    expect(men.html).toContain('Liga MX Apertura 2026');
    expect(women.html).toContain('Liga MX Femenil Apertura 2026');
    expect(men.html).not.toContain(inlineRaster);
    expect(women.html).not.toContain(inlineRaster);
  });

  it('renders the same generic card for hidden and unknown competitions without loading assets', async () => {
    const fetchImage = vi.fn(async () => raster());
    const query = '&subject=Demo&comp=Tournament&crest=' + encodeURIComponent(CREST);
    const hidden = await ogMarkup('?compId=womens-world-cup' + query, fetchImage);
    const missing = await ogMarkup('?compId=unknown-competition' + query, fetchImage);
    expect(hidden).toEqual(missing);
    expect(hidden.html).not.toContain('Tournament');
    expect(fetchImage).not.toHaveBeenCalled();
  });

  // A plain-object lookup of a prototype member returned truthy and crashed
  // the accent read — a public, unauthenticated 500 on every prototype key.
  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'survives compId=%s with the default card',
    async (key) => {
      const result = await ogMarkup(`?compId=${key}&locale=en`);
      expect(result.status).toBe(200);
      expect(result.html).toContain('Live Football');
    },
  );

  it('renders a subject card with a whitelisted crest', async () => {
    const result = await ogMarkup(
      `?subject=Am%C3%A9rica&crest=${encodeURIComponent(CREST)}&compId=liga-mx&comp=Liga%20MX&locale=es`,
    );
    expect(result.status).toBe(200);
    expect(result.html).toContain('América');
    expect(result.requests).toEqual([[CREST, 'GET']]);
    expect(result.html).toContain(inlineRaster);
    expect(result.html).toContain('Resultados en vivo');
  });

  // Portland is POR — also Portugal's FIFA code. A club competition must
  // never dress its champion in a national flag.
  it('gives a club champion its crest, never a colliding flag', async () => {
    const result = await ogMarkup(
      `?champ=POR&name=Portland+Timbers&crest=${encodeURIComponent(CREST)}&compId=mls&locale=en`,
    );
    expect(result.status).toBe(200);
    expect(result.requests).toEqual([[CREST, 'GET']]);
    expect(result.html).toContain(inlineRaster);
    expect(result.html).not.toContain('flagcdn');
  });

  it('keeps the flag for national champions, with or without compId', async () => {
    for (const query of ['?champ=MEX&name=M%C3%A9xico&compId=world-cup', '?champ=MEX&name=M%C3%A9xico']) {
      const result = await ogMarkup(`${query}&locale=en`);
      expect(result.status).toBe(200);
      expect(result.requests).toEqual([['https://flagcdn.com/w160/mx.png', 'GET']]);
      expect(result.html).toContain(inlineRaster);
    }
  });

  it('renders a crest mirrored on the ScoreArc CDN', async () => {
    const result = await ogMarkup(
      `?subject=Am%C3%A9rica&crest=${encodeURIComponent('https://cdn.scorearc.futbol/teams/mex-america')}&compId=liga-mx&locale=es`,
    );
    expect(result.status).toBe(200);
    expect(result.requests).toEqual([['https://cdn.scorearc.futbol/teams/mex-america', 'GET']]);
    expect(result.html).toContain(inlineRaster);
  });

  it.each([
    ['off-list host', 'https://evil.example/hostile.png'],
    ['lookalike host', 'https://a.espncdn.com.evil.example/hostile.png'],
    ['CDN lookalike host', 'https://cdn.scorearc.futbol.evil.example/hostile.png'],
    ['http downgrade', 'http://a.espncdn.com/hostile.png'],
    ['CDN on a non-default port', 'https://cdn.scorearc.futbol:8443/hostile.png'],
    ['not a URL', '::::'],
  ])('rejects a hostile crest (%s)', async (_label, crest) => {
    const result = await ogMarkup(
      `?subject=X&crest=${encodeURIComponent(crest)}&compId=liga-mx&locale=en`,
    );
    // The card renders (degraded, no image) — the hostile URL must not.
    expect(result.status).toBe(200);
    expect(result.requests).toEqual([]);
    expect(result.cdn).toBe('no-store');
    expect(result.html).not.toContain(inlineRaster);
    expect(result.html).not.toContain('evil.example');
  });

  it('strips credentials from an otherwise-valid crest', async () => {
    const result = await ogMarkup(
      `?subject=X&crest=${encodeURIComponent('https://user:pw@a.espncdn.com/i/x.png')}&locale=en`,
    );
    expect(result.status).toBe(200);
    expect(result.requests).toEqual([['https://a.espncdn.com/i/x.png', 'GET']]);
    expect(result.html).toContain(inlineRaster);
    expect(result.html).not.toContain('user:pw');
  });

  it('scales the type down continuously for long names instead of clipping', async () => {
    const short = await ogMarkup('?subject=Ame&compId=liga-mx&locale=en');
    // 30 chars -> round(68 * 22 / 30) = 50
    const long = await ogMarkup(
      '?subject=Santiago+Gael+Camarena+Rosales&compId=liga-mx&locale=en',
    );
    // 44 chars -> round(68 * 22 / 44) = 34
    const longest = await ogMarkup(
      `?subject=${encodeURIComponent('Municipal Deportivo Iztacalco Reserva Threep')}&compId=liga-mx&locale=en`,
    );
    expect(short.html).toContain('font-size:68px');
    expect(long.html).toContain('font-size:50px');
    expect(longest.html).toContain('font-size:34px');
  });

  // Satori aborts the whole render when an <img> URL fails to fetch, so a
  // rotted crest in an old share link must drop the crest, not the card.
  it('drops a crest whose URL no longer answers', async () => {
    const result = await ogMarkup(
      `?subject=Am%C3%A9rica&crest=${encodeURIComponent(CREST)}&compId=liga-mx&locale=es`,
      async () => new Response(null, { status: 404 }),
    );
    expect(result.status).toBe(200);
    expect(result.html).toContain('América');
    expect(result.html).not.toContain(inlineRaster);
    expect(result.cdn).toBe('no-store');
  });

  it('renders the competition logo, not an emoji, on a competition card', async () => {
    const result = await ogMarkup('?compId=liga-mx&comp=Liga%20MX&locale=es');
    expect(result.status).toBe(200);
    expect(result.requests[0][0]).toContain('thesportsdb.com');
    expect(result.html).toContain(inlineRaster);
    expect(result.html).not.toContain('🇲🇽');
  });
});

describe('GET /api/og — validated locale', () => {
  it.each([
    ['en', 'MY PREDICTED CHAMPION'],
    ['es', 'MI CAMPEÓN PRONOSTICADO'],
  ])('renders predicted-champion copy in %s', async (locale, copy) => {
    const result = await ogMarkup(
      `?locale=${locale}&champ=MEX&name=M%C3%A9xico&comp=World%20Cup%202026`,
    );
    expect(result.status).toBe(200);
    expect(result.html).toContain(`lang="${locale}"`);
    expect(result.html).toContain(copy);
  });

  it('defaults an arbitrary locale to English without reflecting it', async () => {
    const result = await ogMarkup('?locale=%3Cscript%3Ebad%3C%2Fscript%3E');
    expect(result.status).toBe(200);
    expect(result.html).toContain('lang="en"');
    expect(result.html).toContain('Live Football');
    expect(result.html).toContain('Live scores · standings · brackets');
    expect(result.html).not.toContain('script');
    expect(result.html).not.toContain('Fútbol en vivo');
  });

  it('keeps existing query rendering escaped', async () => {
    const result = await ogMarkup('?locale=es&comp=%3Cb%3EFinal%3C%2Fb%3E');
    expect(result.html).toContain('&lt;b&gt;Final&lt;/b&gt;');
    expect(result.html).not.toContain('<b>Final</b>');
  });

  it('rejects arbitrary ?comp= spoofing on a known compId and caps legacy ?comp= / ?champ=', async () => {
    const spoofed = await ogMarkup('?compId=liga-mx&comp=Free+Crypto+Giveaway&locale=en');
    expect(spoofed.status).toBe(200);
    expect(spoofed.html).toContain('Liga MX');
    expect(spoofed.html).not.toContain('Free Crypto Giveaway');

    const capped = await ogMarkup(`?comp=${'X'.repeat(90)}&champ=NOTAVALIDCODE&locale=en`);
    expect(capped.status).toBe(200);
    expect(capped.html).toContain('X'.repeat(60));
    expect(capped.html).not.toContain('X'.repeat(61));
    expect(capped.html).not.toContain('NOTAVALIDCODE');
  });

  it('drops off-allowlist crest redirects even when comparison mode is disabled', async () => {
    const result = await ogMarkup(
      `?subject=Am%C3%A9rica&crest=${encodeURIComponent('https://a.espncdn.com/i/teamlogos/soccer/500/227.png')}&compId=liga-mx&locale=en`,
      async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/evil.png' } }),
    );
    expect(result.status).toBe(200);
    expect(result.html).not.toContain(inlineRaster);
    expect(result.cdn).toBe('no-store');
    expect(result.html).not.toContain('evil.example');
  });

  it('enforces HMAC signature verification when OG_SIGNING_SECRET is configured', async () => {
    vi.stubEnv('OG_SIGNING_SECRET', 'test-secret-with-at-least-16-chars');
    const signedPath = ogUrl({ compId: 'world-cup', comp: "Men's World Cup 2026", locale: 'en' });
    const fetchMock = vi.fn(async () => raster());
    vi.stubGlobal('fetch', fetchMock);
    try {
      const { GET } = await ogRoute();
      const okRes = await GET(new NextRequest(`http://x${signedPath}`));
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('Vercel-CDN-Cache-Control')).toContain('s-maxage=86400');
      expect(fetchMock).toHaveBeenCalled();

      fetchMock.mockClear();
      const unsignedRes = await GET(new NextRequest('http://x/api/og?compId=world-cup&locale=en'));
      expect(unsignedRes.status).toBe(403);
      expect(unsignedRes.headers.get('Cache-Control')).toBe('no-store');
      expect(fetchMock).not.toHaveBeenCalled();

      const tamperedRes = await GET(new NextRequest(`http://x${signedPath.replace('world-cup', 'liga-mx')}`));
      expect(tamperedRes.status).toBe(403);
      expect(tamperedRes.headers.get('Cache-Control')).toBe('no-store');
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
