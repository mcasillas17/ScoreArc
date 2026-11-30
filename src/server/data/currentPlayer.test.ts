import { expect, it, vi } from 'vitest';
import { healthContext, withHealthContext } from '@/lib/telemetry/http';
import { resolveSeason } from './competitions';
import { createDataStore } from './store';
import { TtlCache } from './cache';
import { mapSummaryLineups } from './providers/espn-summary';
import { loadPlayerGameLog } from './providers/espn-player-log';
import { mapTeamRoster } from './providers/espn-team';

const rc = resolveSeason('uefa-nations-league', '2026-27')!;
const belgium = { id: '459', name: 'Belgium', abbr: 'BEL', crestUrl: null };
const france = { id: '478', name: 'France', abbr: 'FRA', crestUrl: null };
const base = 'http://sports.core.api.espn.com/v2/sports/soccer/leagues/uefa.nations';
const athleteId = '283672';
const sharedCache = vi.hoisted(() => new Map<string, { json: string; saved: number }>());
vi.mock('next/cache', () => ({
  unstable_cache: (fetch: () => Promise<unknown>, keys: string[], { revalidate }: { revalidate: number }) => async () => {
    const key = JSON.stringify(keys);
    const cached = sharedCache.get(key);
    const refresh = async () => {
      const result = await withHealthContext({ logicalEndpoint: 'nested-cache-callback' }, fetch);
      sharedCache.set(key, { json: JSON.stringify(result), saved: Date.now() });
      return result;
    };
    if (!cached) return refresh();
    if (Date.now() - cached.saved >= revalidate * 1000) void refresh().catch(() => {});
    return JSON.parse(cached.json);
  },
}));
const date = '2026-11-15T19:45:00Z';
const season = { year: 2026 };
const sides = [belgium, france].map((team, i) => ({ id: team.id, homeAway: i ? 'away' : 'home', team: { ...team, displayName: team.name, abbreviation: team.abbr }, score: { displayValue: '0' } }));
const match = (id: string) => ({ id, date, league: { slug: 'uefa.nations' }, season,
  competitions: [{ id, date, competitors: sides, status: { type: { state: 'post', completed: true } } }] });

function setup(wrongLeague = false, missing?: 'bio' | 'athlete', cacheProfiles = false) {
  const cache = new TtlCache<unknown>();
  cache.set('uefa-nations-league:2026-27:edition-teams', [france, belgium], 60_000);
  const loadSquad = vi.fn(async (_scope, teamId: string) => teamId === '459' ? mapTeamRoster({ athletes: [{
    id: athleteId, displayName: 'Jérémy Doku', position: { abbreviation: 'F' }, jersey: '11', statistics: {
      splits: { categories: [{ stats: [{ name: 'appearances', value: 1 }, { name: 'subIns', value: 0 }, { name: 'totalGoals', value: 1 }] }] },
    },
  }] }) : []);
  const fetchJson = vi.fn(async (address: string) => {
    const url = new URL(address);
    if (url.pathname.endsWith('/standings')) return { season, league: { slug: 'uefa.nations' }, children: [{
      name: 'Group 1', standings: { entries: [france, belgium].map(team => ({ team: { ...team, displayName: team.name, abbreviation: team.abbr } })) },
    }] };
    if (missing === 'bio' && url.pathname.endsWith('/bio')) return null;
    if (missing === 'athlete' && url.pathname.endsWith('/athletes/' + athleteId)) return {};
    if (url.pathname.endsWith('/eventlog')) return {
      $ref: base.replace('uefa.nations', wrongLeague ? 'eng.1' : 'uefa.nations') + '/seasons/2026/athletes/' + athleteId + '/eventlog',
      events: { pageIndex: 1, pageCount: 1, count: 2, items: ['101', '102'].map(id =>
        ({ event: { $ref: base + '/events/' + id }, teamId: belgium.id, played: true })) },
    };
    if (url.pathname.includes('/competitors/')) return {
      $ref: url.toString(), starter: url.pathname.includes('/events/101/'),
      subbedIn: { didSub: false }, subbedOut: { didSub: false },
    };
    if (url.pathname.endsWith('/schedule')) return { team: { id: belgium.id }, requestedSeason: season, events: ['101', '102'].map(match) };
    if (url.pathname.endsWith('/summary')) {
      const game = match(url.searchParams.get('event')!);
      return { header: { ...game, league: { slug: 'uefa.nations' } }, rosters: [belgium, france].map(team => ({
        team, roster: [{ athlete: { id: team === belgium ? athleteId : '2' }, starter: true, stats: [{ name: 'totalGoals', value: 1 }] }],
      })) };
    }
    if (url.pathname.endsWith('/bio')) return { teamHistory: [{ id: '999990', displayName: 'Former club', seasons: '2024', logo: 'https://a.espncdn.com/club.png' }] };
    if (url.pathname.endsWith('/overview')) return { statistics: { splits: [
      { leagueSlug: 'eng.1', teamId: '382' }, { leagueSlug: 'uefa.nations', teamId: '459' },
    ] } };
    if (url.pathname.endsWith('/athletes/' + athleteId)) return { athlete: {
      id: athleteId, displayName: 'Jérémy Doku', jersey: '7', team: { id: '382', displayName: 'Manchester City' },
      statsSummary: { statistics: [{ name: 'totalGoals', value: 8 }] },
    } };
    throw new Error('Unexpected test endpoint');
  });
  return { store: createDataStore({ fetchJson, loadSquad, cache, cacheProfiles }), fetchJson, loadSquad, cache };
}

it('publishes the verified roster header while enrichment is still pending, including for a page joining an API read', async () => {
  const { store, fetchJson } = setup();
  const fetch = fetchJson.getMockImplementation()!;
  const bio = Promise.withResolvers<void>();
  fetchJson.mockImplementation(async address => {
    if (address.endsWith('/bio')) await bio.promise;
    return fetch(address);
  });
  const first = store.getPlayer(rc, athleteId, belgium.id);
  const overview = vi.fn();
  const second = store.getPlayer(rc, athleteId, belgium.id, undefined, overview);
  try {
    await new Promise(resolve => setImmediate(resolve));
    expect(overview).toHaveBeenCalledOnce();
    expect(overview.mock.calls[0][0]).toMatchObject({ name: 'Jérémy Doku', team: belgium, jersey: '11' });
  } finally {
    bio.resolve();
  }
  const [a, b] = await Promise.all([first, second]);
  expect(a).toEqual(b);
  expect(a?.career).toHaveLength(1);
  expect(a).toMatchObject(overview.mock.calls[0][0]);
  expect(fetchJson.mock.calls.filter(([url]) => url.endsWith('/bio'))).toHaveLength(1);
});

it('withholds the header if athlete identity contradicts the verified roster', async () => {
  const { store, fetchJson } = setup();
  const fetch = fetchJson.getMockImplementation()!;
  fetchJson.mockImplementation(async address => address.endsWith('/athletes/' + athleteId)
    ? { athlete: { ...(await fetch(address))!.athlete!, id: '99999', displayName: 'Other athlete' } } : fetch(address));
  const overview = vi.fn();
  await expect(store.getPlayer(rc, athleteId, belgium.id, undefined, overview)).resolves.toBeNull();
  expect(overview).not.toHaveBeenCalled();
});

it('shares verified current profiles between workers, refreshes once at expiry, and rolls ages over at midnight UTC', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    sharedCache.clear();
    vi.setSystemTime(new Date('2026-11-29T23:57:30Z'));
    const first = setup(false, undefined, true), warm = setup(false, undefined, true);
    const profile = await first.store.getPlayer(rc, athleteId, belgium.id);
    expect(profile?.team).toEqual(belgium);
    expect(await warm.store.getPlayer(rc, athleteId, belgium.id)).toEqual(profile);
    expect(warm.fetchJson).not.toHaveBeenCalled();
    vi.setSystemTime(new Date('2026-11-29T23:59:31Z'));
    const reads = await Promise.all([1, 2].map(() => warm.store.getPlayer(rc, athleteId, belgium.id)));
    expect(reads[0]).toEqual(profile);
    expect(warm.fetchJson.mock.calls.filter(([url]) => url.endsWith('/bio'))).toHaveLength(1);
    vi.setSystemTime(new Date('2026-11-30T00:00:01Z'));
    await warm.store.getPlayer(rc, athleteId, belgium.id);
    expect(warm.fetchJson.mock.calls.filter(([url]) => url.endsWith('/bio'))).toHaveLength(2);
  } finally { vi.useRealTimers(); }
});

it('keeps partial and abandoned profiles out of the cross-worker cache', async () => {
  sharedCache.clear();
  const partial = setup(false, 'bio', true);
  const fault = vi.fn();
  await withHealthContext({ onDependencyFailure: fault }, () => partial.store.getPlayer(rc, athleteId, belgium.id));
  expect(fault).toHaveBeenCalledWith('espn', { code: 'partial' });
  expect(sharedCache.size).toBe(0);
  const { store, loadSquad } = setup(false, undefined, true);
  const fetch = loadSquad.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  loadSquad.mockImplementationOnce(async (scope, team) => { await gate; return fetch(scope, team); });
  const caller = new AbortController();
  const read = store.getPlayer(rc, athleteId, belgium.id, caller.signal);
  await new Promise(resolve => setImmediate(resolve));
  caller.abort();
  release();
  await expect(read).rejects.toThrow(/abort/i);
  await new Promise(resolve => setImmediate(resolve));
  expect(sharedCache.size).toBe(0);
});

it('keeps an active page read when the initiating API caller leaves, with source reads in request scope', async () => {
  sharedCache.clear();
  const { store, loadSquad } = setup(false, undefined, true);
  const original = loadSquad.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const contexts: (string | undefined)[] = [];
  loadSquad.mockImplementationOnce(async (scope, team) => {
    contexts.push(healthContext().logicalEndpoint);
    await gate;
    return original(scope, team);
  });
  const caller = new AbortController();
  const leaving = withHealthContext({ logicalEndpoint: 'playerProfile' }, () => store.getPlayer(rc, athleteId, belgium.id, caller.signal));
  const active = store.getPlayer(rc, athleteId, belgium.id);
  await new Promise(resolve => setImmediate(resolve));
  caller.abort();
  release();
  await expect(leaving).rejects.toThrow(/abort/i);
  expect((await active)?.team).toEqual(belgium);
  expect(contexts).toEqual(['playerProfile']);
  expect(sharedCache.size).toBe(1);
});

it('keeps strict attempts and unhinted player identities independent of the persistent entry', async () => {
  sharedCache.clear();
  const { store } = setup(false, undefined, true);
  await store.getPlayer(rc, athleteId, belgium.id);
  expect(sharedCache.size).toBe(1);
  const { fetchJson, loadSquad, cache } = setup(false, 'bio');
  const strict = createDataStore({ fetchJson, loadSquad, cache, cacheProfiles: true, propagateUnavailable: true });
  const fault = vi.fn();
  await withHealthContext({ onDependencyFailure: fault }, () => strict.getPlayer(rc, athleteId, belgium.id));
  expect(fetchJson).toHaveBeenCalled();
  expect(fault).toHaveBeenCalledWith('espn', { code: 'partial' });
  const direct = setup(false, undefined, true);
  await direct.store.getPlayer(rc, athleteId);
  expect(direct.fetchJson).toHaveBeenCalled();
  expect(sharedCache.size).toBe(1);
});

it.each([undefined, '459'])('serves the competition roster and verified appearances with roster hint %s', async hint => {
  const { store, fetchJson, loadSquad } = setup();
  const profile = await store.getPlayer(rc, athleteId, hint);
  expect(profile).toMatchObject({ team: belgium, jersey: '11', seasonLabel: '2026-27 UEFA Nations League Stats',
    totals: [{ name: 'starts-subIns', display: '1 (0)' }, { name: 'totalGoals', value: 1 }],
    career: [{ teamId: null, teamName: 'Former club', crestUrl: 'https://a.espncdn.com/club.png' }],
    gameLog: [{ eventId: '101', appearance: 'Started', teamId: '459', opponent: { id: '478' }, stats: { totalGoals: 1 } }],
  });
  expect(loadSquad.mock.calls.map(([, team]) => team)).toEqual(['459']);
  expect(fetchJson.mock.calls.filter(([address]) => address.includes('/summary?')).map(([address]) => new URL(address).searchParams.get('event'))).toEqual(['101']);
  const calls = fetchJson.mock.calls.length;
  expect(await store.getPlayer(rc, athleteId, hint)).toBe(profile);
  expect(fetchJson).toHaveBeenCalledTimes(calls);
});

it('starts independent player and season reads while membership is pending', async () => {
  const { store, fetchJson, loadSquad } = setup();
  const read = loadSquad.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  loadSquad.mockImplementationOnce(async (scope, team) => { await gate; return read(scope, team); });
  const profile = store.getPlayer(rc, athleteId, belgium.id);
  try {
    await new Promise(resolve => setImmediate(resolve));
    const paths = fetchJson.mock.calls.map(([url]) => new URL(url).pathname.split('/').at(-1));
    expect(paths).toEqual(expect.arrayContaining([athleteId, 'bio', 'eventlog', 'schedule']));
    expect(paths).not.toContain('summary');
  } finally {
    release();
    await profile;
  }
});

it('shares simultaneous profiles and reports partial evidence to each caller', async () => {
  const { store, fetchJson } = setup(false, 'bio');
  const observers = [vi.fn(), vi.fn()];
  const [first, second] = await Promise.all(observers.map(onDependencyFailure =>
    withHealthContext({ onDependencyFailure }, () => store.getPlayer(rc, athleteId, belgium.id))));
  expect(second).toBe(first);
  const urls = fetchJson.mock.calls.map(([url]) => url);
  expect(urls.length).toBe(new Set(urls).size);
  for (const observe of observers) expect(observe).toHaveBeenCalledWith('espn', { code: 'partial' });
});

it('releases a failed shared read so a later request can recover', async () => {
  const { store, fetchJson, loadSquad } = setup();
  const read = fetchJson.getMockImplementation()!;
  let available = false;
  loadSquad.mockResolvedValue([]);
  fetchJson.mockImplementation(async url => {
    if (!available && new URL(url).pathname.endsWith('/athletes/' + athleteId)) throw new Error('Athlete lookup unavailable');
    return read(url);
  });
  const observers = [vi.fn(), vi.fn()];
  const results = await Promise.all(observers.map(onDependencyFailure =>
    withHealthContext({ onDependencyFailure }, () => store.getPlayer(rc, athleteId, belgium.id))));
  expect(results).toEqual([null, null]);
  for (const observe of observers) expect(observe).toHaveBeenCalled();
  available = true;
  expect(await store.getPlayer(rc, athleteId, belgium.id)).toMatchObject({ name: 'Jérémy Doku' });
});

it('cancels outstanding strict profile dependencies when identity and membership are unavailable', async () => {
  const cache = new TtlCache<unknown>();
  cache.set('uefa-nations-league:2026-27:edition-teams', [], 60_000);
  const optionalSignals: AbortSignal[] = [];
  const store = createDataStore({ cache, propagateUnavailable: true, fetchJson: async (url, options) => {
    if (new URL(url).pathname.endsWith('/athletes/' + athleteId)) throw new Error('Athlete lookup unavailable');
    const signal = options!.signal;
    optionalSignals.push(signal);
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  await expect(store.getPlayer(rc, athleteId, belgium.id)).rejects.toThrow('Athlete lookup unavailable');
  expect(optionalSignals).toHaveLength(2);
  expect(optionalSignals.every(signal => signal.aborted)).toBe(true);
});

it('rejects a club event index returned for a national-team request and preserves partial evidence on cache hits', async () => {
  const { store, fetchJson } = setup(true);
  const onDependencyFailure = vi.fn();
  const read = () => withHealthContext({ onDependencyFailure }, () => store.getPlayer(rc, athleteId, '459'));
  expect(await read()).toMatchObject({ team: belgium, gameLog: [] });
  expect(await read()).toMatchObject({ team: belgium, gameLog: [] });
  expect(onDependencyFailure).toHaveBeenCalledTimes(2);
  expect(onDependencyFailure).toHaveBeenCalledWith('espn', expect.objectContaining({ code: 'scope_mismatch' }));
  expect(fetchJson.mock.calls.some(([address]) => address.includes('/summary?'))).toBe(false);
});

it.each(['bio', 'athlete'] as const)('retains roster evidence and reports a malformed 200 %s as partial', async missing => {
  const { store } = setup(false, missing);
  const onDependencyFailure = vi.fn();
  const get = () => withHealthContext({ onDependencyFailure }, () => store.getPlayer(rc, athleteId, '459'));
  expect(await get()).toMatchObject({ name: 'Jérémy Doku', team: belgium });
  await get();
  expect(onDependencyFailure).toHaveBeenCalledTimes(2);
  expect(onDependencyFailure).toHaveBeenCalledWith('espn', expect.objectContaining({ code: 'partial' }));
});

it.each([false, true])('checks the provider year for both Apertura stages and explicit opposite-phase evidence (unknown=%s)', async unknown => {
  const scope = resolveSeason('liga-mx-femenil', '2026-apertura')!;
  const core = base.replace('uefa.nations', 'mex.w.1');
  const ids = ['101', '102', '103'];
  const phase = ['Torneo Apertura', 'Apertura - Quarterfinals', unknown ? 'Unlabeled round' : 'Torneo Clausura'];
  const fetchJson = vi.fn(async (url: string) => {
    if (url.includes('/eventlog')) return { $ref: core + '/seasons/2026/athletes/' + athleteId + '/eventlog',
      events: { pageIndex: 1, pageCount: 1, count: ids.length, items: ids.map(id => ({ event: { $ref: core + '/events/' + id }, teamId: belgium.id, played: true })) } };
    if (url.includes('/schedule')) {
      expect(new URL(url).searchParams.has('seasontype')).toBe(false);
      return { team: { id: belgium.id }, requestedSeason: season, events: ids.map((id, i) => ({
        ...match(id), league: { slug: 'mex.w.1' }, seasonType: { name: phase[i] },
        date: ['2026-10-11T20:00Z', '2026-11-11T20:00Z', '2027-02-11T20:00Z'][i],
      })) };
    }
    return { $ref: url, starter: true, subbedIn: { didSub: false }, subbedOut: { didSub: false } };
  });
  const summary = vi.fn(async () => ({ lineups: mapSummaryLineups({ rosters: [belgium, france].map(team => ({
    team, roster: [{ athlete: { id: athleteId }, starter: true, stats: [{ name: 'totalGoals', value: 0 }] }],
  })) }, belgium.id, france.id) }));
  const result = loadPlayerGameLog(scope, athleteId, fetchJson, null, summary);
  if (unknown) {
    await expect(result).rejects.toMatchObject({ issue: 'partial' });
    expect(summary).not.toHaveBeenCalled();
  } else {
    expect((await result).map(row => row.eventId)).toEqual(['102', '101']);
    expect(summary).toHaveBeenCalledTimes(2);
  }
});

it.each(['100', '105'])('checks only the latest five and fails closed when transfer match %s could change them', async duplicate => {
  const ids = ['100', '101', '102', '103', '104', '105'];
  const entries = [...ids.map(id => [id, belgium.id]), [duplicate, france.id]];
  const fetchJson = vi.fn(async (url: string) => {
    if (url.includes('/eventlog')) return {
      $ref: base + '/seasons/2026/athletes/' + athleteId + '/eventlog',
      events: { pageIndex: 1, pageCount: 1, count: entries.length, items: entries.map(([id, teamId]) =>
        ({ event: { $ref: base + '/events/' + id }, teamId, played: true })) },
    };
    if (url.includes('/schedule')) return { team: { id: belgium.id }, requestedSeason: season, events: ids.map(match) };
    throw new Error('Regular starters should not require separate lineup-entry requests');
  });
  const summary = vi.fn(async () => ({ lineups: mapSummaryLineups({ rosters: [belgium, france].map(team => ({
    team, roster: [{ athlete: { id: athleteId }, starter: true, stats: [{ name: 'totalGoals', value: 0 }] }],
  })) }, belgium.id, france.id) }));
  const result = loadPlayerGameLog(rc, athleteId, fetchJson, { teamId: belgium.id, appearances: 5 }, summary);
  if (duplicate === '105') {
    await expect(result).rejects.toMatchObject({ issue: 'partial' });
    expect(summary).not.toHaveBeenCalled();
  } else {
    expect((await result).map(row => row.eventId)).toEqual(['105', '104', '103', '102', '101']);
    expect(summary).toHaveBeenCalledTimes(5);
    expect(fetchJson).toHaveBeenCalledTimes(2);
  }
});

it('reuses a completed team schedule for a teammate and refreshes it for a newly indexed match', async () => {
  const teammates = [athleteId, '1234'];
  const cache = new TtlCache<unknown>();
  const events = ['101'];
  let live = false;
  const fetchJson = vi.fn(async (url: string) => {
    if (url.includes('/eventlog')) return { $ref: url, events: { count: events.length, pageIndex: 1, pageCount: 1,
      items: events.map(id => ({ event: { $ref: base + '/events/' + id }, teamId: belgium.id, played: true })) } };
    if (url.includes('/schedule')) return { team: belgium, requestedSeason: season, events: events.map(id => {
      const event = match(id);
      if (live) event.competitions[0].status.type = { state: 'in', completed: false };
      return event;
    }) };
    throw new Error('Unexpected lineup entry');
  });
  const summary = vi.fn(async () => ({ lineups: mapSummaryLineups({ rosters: [belgium, france].map(team => ({
    team, roster: teammates.map(id => ({ athlete: { id }, starter: true, stats: [{ name: 'totalGoals', value: 0 }] })),
  })) }, belgium.id, france.id) }));
  const read = (id: string) => loadPlayerGameLog(rc, id, fetchJson, { teamId: belgium.id, appearances: 5 }, summary, undefined, cache);
  expect((await read(teammates[0])).map(row => row.eventId)).toEqual(['101']);
  expect((await read(teammates[1])).map(row => row.eventId)).toEqual(['101']);
  const schedules = () => fetchJson.mock.calls.filter(([url]) => url.includes('/schedule'));
  expect(schedules()).toHaveLength(1);
  live = true;
  events.push('102');
  expect((await read(teammates[1]))[0]).toMatchObject({ eventId: '102', liveMatch: { state: 'live' } });
  expect(schedules()).toHaveLength(2);
  events.pop();
  expect((await read(teammates[0]))[0]).toMatchObject({ eventId: '101', liveMatch: { state: 'live' } });
  live = false;
  expect((await read(teammates[0]))[0]).not.toHaveProperty('liveMatch');
  expect(schedules()).toHaveLength(4);
});
