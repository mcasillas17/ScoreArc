import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resolveSeason } from './competitions';
import { competitionPlayerIndex, loadPlayerBySlug } from './playerIndex';
import { espnIndexSources, rosterObservedAt } from './playerIndexCache';
import { createSelectedDataStore } from './sourceSelection';
import { createDataStore } from './store';
import { TtlCache } from './cache';
import { withHealthContext } from '@/lib/telemetry/http';
import { ReaderFailure } from './readerTransport';
import type { DataStore } from './store';
import type { PlayerProfile, SquadPlayer } from './types';

// Like the Data Cache, share only serialized successful results between instances.
const dataCache = vi.hoisted(() => new Map<string, string>());
const writtenAt = vi.hoisted(() => new Map<string, number>());
vi.mock('next/cache', async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks');
  const scope = new AsyncLocalStorage<boolean>();
  return {
  unstable_cache: (load: (...args: unknown[]) => Promise<unknown>, key: unknown, options: { revalidate: number }) => async (...args: unknown[]) => {
    const address = JSON.stringify([load.toString(), key, args]);
    const update = async () => {
      const value = await scope.run(true, load, ...args);
      dataCache.set(address, JSON.stringify(value));
      writtenAt.set(address, Date.now());
      return value;
    };
    const hit = dataCache.get(address);
    if (!hit || scope.getStore()) return update();
    if (Date.now() - writtenAt.get(address)! > options.revalidate * 1000) void update().catch(() => {});
    return JSON.parse(hit);
  },
};
});

const rc = resolveSeason('premier-league')!;
const clubs = ['1', '2'].map(id => ({ id, name: 'Club ' + id, abbr: 'C' + id, crestUrl: null }));
const athlete = (id: string, name: string): SquadPlayer => ({
  id, name, jersey: 7, position: 'FW', age: 25, headshotUrl: 'omit-this-photo', stats: null, nationality: null,
});
function espn() {
  const squads: Record<string, SquadPlayer[]> = { '1': [athlete('11', 'Alex'), athlete('12', 'Transfer')], '2': [athlete('21', 'Álex'), athlete('12', 'Transfer')] };
  const store = {
    getEditionTeams: vi.fn(async () => clubs),
    getSquad: vi.fn(async (_rc: typeof rc, id: string) => squads[id]),
    getPlayer: vi.fn(async () => null as PlayerProfile | null),
  };
  const source = store as unknown as DataStore;
  espnIndexSources.add(source);
  return { store, source };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-29T23:59:10Z'));
  dataCache.clear();
  writtenAt.clear();
});
afterEach(() => vi.useRealTimers());

it('reuses verified entrants on another worker only until the original minute expires', async () => {
  const start = Date.now();
  let club = clubs[0];
  let unavailable = false;
  const fetcher = vi.fn(async () => unavailable ? new Response(null, { status: 503 }) : Response.json({
    league: { slug: 'eng.1' }, season: { year: 2026 },
    children: [{ standings: { entries: [{ team: { id: club.id, displayName: club.name, abbreviation: club.abbr } }] } }],
  }));
  vi.stubGlobal('fetch', fetcher);
  const worker = async () => {
    vi.resetModules();
    return (await import('./store')).espnDataStore;
  };
  try {
    expect(await (await worker()).getEditionTeams(rc)).toEqual([clubs[0]]);
    vi.setSystemTime(start + 59_000);
    const site = await worker();
    expect(await site.getEditionTeams(rc)).toEqual([clubs[0]]);
    expect(fetcher).toHaveBeenCalledOnce();
    vi.setSystemTime(start + 60_001);
    unavailable = true;
    await expect(site.getEditionTeams(rc)).rejects.toMatchObject({ status: 503 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    unavailable = false;
    club = clubs[1];
    expect(await site.getEditionTeams(rc)).toEqual([clubs[1]]);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(await (await worker()).getEditionTeams(rc)).toEqual([clubs[1]]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  } finally { vi.unstubAllGlobals(); }
});

it('keeps shared entrants scoped to the edition and ordinary ESPN source', async () => {
  const edition = resolveSeason('world-cup', '2026')!;
  const archive = resolveSeason('world-cup', '2022')!;
  const table = (year: number, club: typeof clubs[number]) => ({
    league: { slug: 'fifa.world' }, season: { year },
    children: [{ standings: { entries: [{ team: { id: club.id, displayName: club.name, abbreviation: club.abbr } }] } }],
  });
  const fetcher = vi.fn(async () => Response.json(table(2026, clubs[0])));
  vi.stubGlobal('fetch', fetcher);
  try {
    vi.resetModules();
    const { espnDataStore, createDataStore } = await import('./store');
    const control = createSelectedDataStore({ source: 'compare', comparePercent: 0, espn: espnDataStore,
      reader: () => { throw Error('control opened a reader'); } });
    expect(await control.getEditionTeams(edition)).toEqual([clubs[0]]);
    await expect(espnDataStore.getEditionTeams(archive)).rejects.toThrow();
    fetcher.mockResolvedValueOnce(Response.json(table(2022, clubs[1])));
    expect(await espnDataStore.getEditionTeams(archive)).toEqual([clubs[1]]);
    expect(fetcher).toHaveBeenCalledTimes(3);
    // A budgeted ESPN attempt must still see its own source, even when the
    // control recently published a successful answer to the same question.
    const strict = createDataStore({ cache: new TtlCache(), propagateUnavailable: true,
      fetchJson: async () => table(2026, clubs[1]) });
    const reader = { ...strict, getEditionTeams: async () => { throw new ReaderFailure('unavailable'); } };
    for (const source of ['compare', 'reader'] as const) {
      const selected = createSelectedDataStore({ source, espn: espnDataStore, comparePercent: 100,
        reader: () => reader, fallback: () => strict });
      expect(await selected.getEditionTeams(edition)).toEqual([clubs[1]]);
    }
  } finally { vi.unstubAllGlobals(); }
});

it('shares the directory with another instance’s unsampled profile lookup and rechecks the entrants', async () => {
  const first = espn(), second = espn();
  const directory = await competitionPlayerIndex(rc, first.source);
  expect(first.store.getSquad).toHaveBeenCalledTimes(2);
  expect(directory.byProvider.get('11')).toBe('alex-c1');
  expect(directory.byProvider.get('21')).toBe('alex-c2');
  expect(directory.directory.players).toHaveLength(3);
  const control = createSelectedDataStore({ source: 'compare', espn: second.source, reader: () => { throw Error('unexpected'); }, comparePercent: 0 });
  await loadPlayerBySlug(rc, 'transfer', control);
  expect(second.store.getEditionTeams).toHaveBeenCalledOnce();
  expect(second.store.getSquad).not.toHaveBeenCalled();
  expect(second.store.getPlayer).toHaveBeenCalledWith(rc, '12', '1', undefined);
  expect([...dataCache.values()].join('')).not.toContain('omit-this-photo');

  second.store.getEditionTeams.mockResolvedValue([clubs[1]]);
  expect((await competitionPlayerIndex(rc, second.source)).byProvider.get('21')).toBe('alex');
  expect(second.store.getSquad).toHaveBeenCalledTimes(1);
});

it('serves known stale links immediately and joins one refresh for a new signing and true misses', async () => {
  const first = espn(), next = espn();
  await competitionPlayerIndex(rc, first.source);
  vi.setSystemTime(new Date('2026-11-30T00:05:00Z'));
  let finish!: () => void;
  const hold = new Promise<void>(resolve => { finish = resolve; });
  next.store.getSquad.mockImplementation(async (_rc, id) => {
    await hold;
    return [id === '2' ? athlete('42', 'New Signing') : athlete('12', 'Transfer')];
  });
  await loadPlayerBySlug(rc, 'transfer', next.source);
  expect(next.store.getPlayer).toHaveBeenCalledWith(rc, '12', '1', undefined);
  next.store.getPlayer.mockResolvedValue({ id: '42', name: 'New Signing' } as PlayerProfile);
  const requests = Promise.allSettled(['new-signing', 'missing-one', 'missing-two'].map(slug => loadPlayerBySlug(rc, slug, next.source)));
  const caller = new AbortController();
  const cancelled = Promise.allSettled([loadPlayerBySlug(rc, 'cancelled', next.source, caller.signal)]);
  await vi.advanceTimersByTimeAsync(0);
  caller.abort();
  const [stopped] = await cancelled;
  finish();
  expect(stopped).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } });
  expect(next.store.getSquad).toHaveBeenCalledTimes(2);
  expect(await requests).toEqual([
    { status: 'fulfilled', value: { id: '42', name: 'New Signing' } },
    { status: 'fulfilled', value: null },
    { status: 'fulfilled', value: null },
  ]);
  expect(next.store.getPlayer).toHaveBeenCalledWith(rc, '42', '2', undefined);
  expect(next.store.getSquad).toHaveBeenCalledTimes(2);
});

it('propagates the refresh outage for an unverified miss and leaves the last good snapshot intact', async () => {
  const first = espn(), next = espn();
  await competitionPlayerIndex(rc, first.source);
  const snapshots = [...dataCache.values()];
  vi.setSystemTime(new Date('2026-11-30T00:05:00Z'));
  const outage = new Error('roster provider offline');
  next.store.getSquad.mockRejectedValue(outage);
  await expect(loadPlayerBySlug(rc, 'missing', next.source)).rejects.toBe(outage);
  expect([...dataCache.values()]).toEqual(snapshots);
  expect(next.store.getSquad).toHaveBeenCalledTimes(2);
});

it('retries incomplete directories and retains the cause of an unverified missing slug', async () => {
  const first = espn(), second = espn();
  const outage = new Error('squad unavailable');
  first.store.getSquad.mockRejectedValueOnce(outage);
  await expect(loadPlayerBySlug(rc, 'unknown', first.source)).rejects.toBe(outage);
  expect(dataCache.size).toBe(0);
  first.store.getSquad.mockResolvedValueOnce([]);
  const partial = await competitionPlayerIndex(rc, first.source);
  expect(partial.directory.teamsWithRoster).toBe(1);
  expect(dataCache.size).toBe(0);
  expect((await competitionPlayerIndex(rc, second.source)).directory.teamsWithRoster).toBe(2);
  expect(second.store.getSquad).toHaveBeenCalledTimes(2);
});

it('isolates unregistered stores from the persistent ESPN index', async () => {
  const first = espn(), other = espn();
  espnIndexSources.delete(other.source);
  await competitionPlayerIndex(rc, first.source);
  other.store.getSquad.mockResolvedValue([athlete('99', 'Reader')]);
  expect((await competitionPlayerIndex(rc, other.source)).bySlug.has('reader')).toBe(true);
  expect(other.store.getSquad).toHaveBeenCalledTimes(2);
});

it('acknowledges release publication only for a verified miss across all canonical ESPN rosters', async () => {
  const publisher = espn(), visitor = espn();
  const verified = vi.fn();
  const probe = () => loadPlayerBySlug(rc, 'scorearc-index-publication-probe', publisher.source, undefined, undefined, verified);
  publisher.store.getSquad.mockResolvedValueOnce([]);
  await expect(probe()).rejects.toThrow(/roster/);
  expect(verified).not.toHaveBeenCalled();
  publisher.store.getEditionTeams.mockResolvedValueOnce([]);
  await expect(probe()).resolves.toBeNull();
  expect(verified).not.toHaveBeenCalled();

  await expect(probe()).resolves.toBeNull();
  expect(verified).toHaveBeenCalledExactlyOnceWith(2);
  await loadPlayerBySlug(rc, 'alex-c1', visitor.source, undefined, undefined, verified);
  expect(visitor.store.getSquad).not.toHaveBeenCalled();
  expect(visitor.store.getPlayer).toHaveBeenCalledWith(rc, '11', '1', undefined);
  expect(verified).toHaveBeenCalledTimes(1);
  espnIndexSources.delete(visitor.source);
  await loadPlayerBySlug(rc, 'unknown', visitor.source, undefined, undefined, verified);
  expect(verified).toHaveBeenCalledTimes(1);
});

it('republishes repaired memberships whose oldest roster expires before the aggregate cache entry', async () => {
  const initial = espn(), publisher = espn(), visitor = espn();
  const start = Date.now();
  initial.store.getSquad.mockImplementation(async (_rc, id) => {
    const squad = [athlete(id, 'Old Player ' + id)];
    rosterObservedAt.set(squad, start - 240_000);
    return squad;
  });
  await competitionPlayerIndex(rc, initial.source);
  vi.setSystemTime(start + 61_000);
  publisher.store.getSquad.mockImplementation(async (_rc, id) => [athlete(id, 'New Signing ' + id)]);
  const verified = vi.fn();
  await loadPlayerBySlug(rc, 'scorearc-index-publication-probe', publisher.source, undefined, undefined, verified);
  expect(verified).toHaveBeenCalledExactlyOnceWith(2);
  expect(publisher.store.getSquad).toHaveBeenCalledTimes(2);
  await loadPlayerBySlug(rc, 'new-signing-1', visitor.source);
  expect(visitor.store.getSquad).not.toHaveBeenCalled();
  expect(visitor.store.getPlayer).toHaveBeenCalledWith(rc, '1', '1', undefined);
});

it('bounds a second early expiry to one roster pass and never advertises a memory-only repair', async () => {
  const initial = espn(), repair = espn(), probe = espn();
  const start = Date.now();
  // Two clubs were originally verified four and three minutes before the
  // repaired aggregate, so their true deadlines are one minute apart.
  const rosters = (oldest: number, second: number) => async (_rc: typeof rc, id: string) => {
    const squad = [athlete(id, 'Player ' + id)];
    rosterObservedAt.set(squad, id === '1' ? oldest : second);
    return squad;
  };
  initial.store.getSquad.mockImplementation(rosters(start - 240_000, start - 180_000));
  await competitionPlayerIndex(rc, initial.source);
  vi.setSystemTime(start + 61_000);
  repair.store.getSquad.mockImplementation(rosters(Date.now(), start - 180_000));
  await competitionPlayerIndex(rc, repair.source);
  vi.setSystemTime(start + 121_000);
  const verified = vi.fn();
  await expect(loadPlayerBySlug(rc, 'unknown', probe.source, undefined, undefined, verified)).resolves.toBeNull();
  expect(verified).not.toHaveBeenCalled();
  expect(probe.store.getSquad).toHaveBeenCalledTimes(2);
  expect(dataCache.size).toBe(2);
});

it('reports index cache work and original evidence age with bounded fields and request correlation', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => {});
  const site = espn();
  const start = Date.now();
  try {
    vi.stubEnv('SCOREARC_HTTP_TELEMETRY', '1');
    await withHealthContext({ requestId: 'request-a', operationId: 'operation-b' }, async () => {
      await competitionPlayerIndex(rc, site.source);
      vi.setSystemTime(start + 120_000);
      await competitionPlayerIndex(rc, site.source);
      vi.setSystemTime(start + 301_000);
      site.store.getSquad.mockRejectedValue(new Error('private upstream detail'));
      await expect(loadPlayerBySlug(rc, 'unknown', site.source)).rejects.toThrow();
    });
    const events = log.mock.calls.map(([line]) => JSON.parse(line)).filter(row => row.event === 'scorearc_player_index');
    expect(events.map(({ cache, outcome, ageMs }) => [cache, outcome, ageMs])).toEqual([
      ['blocking', 'complete', 0], ['warm', 'complete', 120_000], ['refreshing', 'complete', 301_000], ['confirmation', 'partial', undefined],
    ]);
    for (const row of events) expect(row).toMatchObject({ service: 'frontend', competition: 'premier-league',
      season: '2026-27', requestId: 'request-a', operationId: 'operation-b', durationMs: expect.any(Number) });
    expect(JSON.stringify(events)).not.toMatch(/upstream detail|unknown|Alex/);
    vi.stubEnv('SCOREARC_HTTP_TELEMETRY', '0');
    vi.stubEnv('SCOREARC_DATA_SOURCE', 'espn');
    log.mockClear();
    await competitionPlayerIndex(rc, site.source);
    expect(log).not.toHaveBeenCalled();
  } finally { log.mockRestore(); vi.unstubAllEnvs(); }
});

it('coalesces a cold fill and lets an optional caller leave without cancelling the profile', async () => {
  const { store, source } = espn();
  let finish!: () => void;
  const hold = new Promise<void>(resolve => { finish = resolve; });
  store.getSquad.mockImplementation(async (_rc, id) => {
    await hold;
    return [athlete(id, 'Player ' + id)];
  });
  const optional = new AbortController();
  const leaving = competitionPlayerIndex(rc, source, optional.signal);
  const profile = competitionPlayerIndex(rc, source);
  await vi.advanceTimersByTimeAsync(0);
  expect(store.getSquad).toHaveBeenCalledTimes(2);
  optional.abort();
  await expect(leaving).rejects.toThrow(/abort/i);
  finish();
  expect((await profile).directory.players).toHaveLength(2);
  expect(dataCache.size).toBe(1);
});

it('never fills from an abandoned caller or turns an empty club into a verified player 404', async () => {
  const { store, source } = espn();
  let finish!: () => void;
  const hold = new Promise<void>(resolve => { finish = resolve; });
  const entrants = Array.from({ length: 8 }, (_, i) => ({ ...clubs[0], id: String(i) }));
  store.getEditionTeams.mockResolvedValue(entrants);
  store.getSquad.mockImplementation(async () => { await hold; return []; });
  const caller = new AbortController();
  const leaving = competitionPlayerIndex(rc, source, caller.signal);
  await vi.advanceTimersByTimeAsync(0);
  caller.abort();
  await expect(leaving).rejects.toThrow(/abort/i);
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(store.getSquad).toHaveBeenCalledTimes(4);
  expect(dataCache.size).toBe(0);
  await expect(loadPlayerBySlug(rc, 'unknown', source)).rejects.toThrow(/roster/);
});

it('forwards the early overview only on ordinary ESPN and unsampled control reads', async () => {
  const baseline = espn(), reader = espn();
  espnIndexSources.delete(reader.source);
  const overview = vi.fn();
  for (const comparePercent of [0, 100]) {
    const selected = createSelectedDataStore({ source: 'compare', comparePercent, espn: baseline.source, reader: () => reader.source });
    await loadPlayerBySlug(rc, 'transfer', selected, undefined, overview);
    const expected = [rc, '12', '1', undefined];
    expect(baseline.store.getPlayer).toHaveBeenLastCalledWith(...(comparePercent === 0 ? [...expected, overview] : expected));
  }
  reader.store.getEditionTeams.mockRejectedValue(new ReaderFailure('unavailable'));
  const fallback = createSelectedDataStore({ source: 'reader', espn: baseline.source, reader: () => reader.source });
  await loadPlayerBySlug(rc, 'transfer', fallback, undefined, overview);
  expect(baseline.store.getPlayer).toHaveBeenLastCalledWith(rc, '12', '1', undefined);
});

it('preserves transfer precedence after standings reorder without re-reading rosters', async () => {
  const { store, source } = espn();
  await competitionPlayerIndex(rc, source);
  store.getEditionTeams.mockResolvedValue([...clubs].reverse());
  await loadPlayerBySlug(rc, 'transfer', source);
  expect(store.getPlayer).toHaveBeenCalledWith(rc, '12', '2', undefined);
  expect(store.getSquad).toHaveBeenCalledTimes(2);
});

it('continues to compare real roster reads on a sample and in the budgeted reader fallback', async () => {
  const baseline = espn(), reader = espn();
  await competitionPlayerIndex(rc, baseline.source);
  baseline.store.getSquad.mockClear();
  const sample = createSelectedDataStore({ source: 'compare', espn: baseline.source, reader: () => reader.source, comparePercent: 100 });
  await competitionPlayerIndex(rc, sample);
  expect(reader.store.getSquad).toHaveBeenCalledTimes(2);
  expect(baseline.store.getSquad).toHaveBeenCalledTimes(2);

  baseline.store.getSquad.mockClear();
  reader.store.getEditionTeams.mockRejectedValue(new ReaderFailure('unavailable'));
  const selected = createSelectedDataStore({ source: 'reader', espn: baseline.source, reader: () => reader.source });
  await competitionPlayerIndex(rc, selected);
  expect(baseline.store.getSquad).toHaveBeenCalledTimes(2);
});

it('reports the failed ESPN control read even when the directory can display other clubs', async () => {
  const store = createDataStore({ cache: new TtlCache(), fetchJson: async () => { throw Error('unexpected'); },
    loadSquad: async (_rc, id) => id === '1' ? [athlete('11', 'Alex')] : [],
  });
  const source = { ...store, getEditionTeams: async () => clubs };
  espnIndexSources.add(source);
  const events = vi.fn();
  const control = createSelectedDataStore({ source: 'compare', espn: source, reader: () => { throw Error('unexpected'); },
    comparePercent: 0, onComparison: events });
  expect((await competitionPlayerIndex(rc, control)).directory.teamsWithRoster).toBe(1);
  expect(events).toHaveBeenCalledWith(expect.objectContaining({ endpoint: 'getSquad', outcome: 'control_error', espnError: 'partial' }));
  expect(dataCache.size).toBe(0);
});

it('joins a cache-initiated refresh even when the local age still looks fresh', async () => {
  const first = espn(), next = espn();
  await competitionPlayerIndex(rc, first.source);
  for (const key of writtenAt.keys()) writtenAt.set(key, Date.now() - 301_000);
  next.store.getSquad.mockResolvedValue([athlete('43', 'Another Signing')]);
  await loadPlayerBySlug(rc, 'another-signing', next.source);
  expect(next.store.getPlayer).toHaveBeenCalledWith(rc, '43', '1', undefined);
  expect(next.store.getSquad).toHaveBeenCalledTimes(2);
});

it('retries only the unavailable club, including across workers, and expires each original verification', async () => {
  const start = Date.parse('2026-11-29T12:00:00Z');
  vi.setSystemTime(start);
  const entrants = Array.from({ length: 20 }, (_, i) => ({ ...clubs[0], id: String(i + 1) }));
  const reads: string[] = [];
  let offline = true;
  let changed = false;
  vi.stubGlobal('fetch', async (input: string) => {
    const id = new URL(input).pathname.split('/').at(-2)!;
    reads.push(id);
    if (id === '20' && offline) return new Response(null, { status: 503 });
    return Response.json({ status: 'success', team: { id }, league: { slug: 'eng.1' }, season: { year: 2026 },
      athletes: [{ id, displayName: changed && id === '1' ? 'New Signing' : 'Player ' + id }],
    });
  });
  async function freshWorker() {
    vi.resetModules();
    const { espnDataStore } = await import('./store');
    const { espnIndexSources } = await import('./playerIndexCache');
    const { competitionPlayerIndex } = await import('./playerIndex');
    const source = { ...espnDataStore, getEditionTeams: async () => entrants };
    espnIndexSources.add(source);
    return () => competitionPlayerIndex(rc, source);
  }
  try {
    let directory = await freshWorker();
    expect((await directory()).directory.teamsWithRoster).toBe(19);
    expect(reads.splice(0)).toHaveLength(20);
    vi.setSystemTime(start + 1_000);
    expect((await directory()).directory.teamsWithRoster).toBe(19);
    expect(reads.splice(0)).toEqual(['20']);
    directory = await freshWorker();
    expect((await directory()).directory.teamsWithRoster).toBe(19);
    expect(reads.splice(0)).toEqual(['20']);
    vi.setSystemTime(start + 240_000);
    offline = false;
    expect((await directory()).directory.teamsWithRoster).toBe(20);
    expect(reads.splice(0)).toEqual(['20']);
    vi.setSystemTime(start + 301_000);
    changed = true;
    // The aggregate was stored only a minute ago; its first 19 clubs are older.
    expect((await directory()).bySlug.get('new-signing')?.providerId).toBe('1');
    expect(reads.splice(0).sort()).toEqual(entrants.slice(0, 19).map(team => team.id).sort());
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps a verified 2002 player available during an unrelated outage and retries uncertain misses', async () => {
  const edition = resolveSeason('world-cup', '2002')!;
  const { store, source } = espn();
  const outage = Object.assign(new Error('provider unavailable'), { status: 503 });
  store.getSquad.mockImplementation(async (_rc, id) => {
    if (id === '1') throw outage;
    return [athlete('19278', 'Davor Vugrinec')];
  });
  store.getPlayer.mockResolvedValue({ id: '19278', team: clubs[1] } as PlayerProfile);
  await expect(loadPlayerBySlug(edition, 'davor-vugrinec', source)).resolves.toMatchObject({ id: '19278', team: clubs[1] });
  await expect(loadPlayerBySlug(edition, 'unknown', source)).rejects.toBe(outage);
  expect(dataCache.size).toBe(0);
});

// ESPN has 2006 squads for England and 30 other entrants. Its Mexico roster
// is a 404. A valid empty collection is another possible archive response.
it('reuses verified archive coverage after restart and rechecks a missing team the following day', async () => {
  const edition = resolveSeason('world-cup', '2006')!;
  const entrants = ['448', '203', '469'].map(id => ({ ...clubs[0], id }));
  const start = Date.now();
  const reads: string[] = [];
  let recovered = false;
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input);
    expect(url.search).toBe('?season=2006');
    const id = url.pathname.split('/').at(-2)!;
    reads.push(id);
    if (id === '203' && !recovered) return new Response(null, { status: 404 });
    const athletes = id === '448' ? [{ id: '1', displayName: 'David James' }]
      : id === '203' ? [{ id: '2', displayName: 'Recovered Player' }] : [];
    return Response.json({ status: 'success', team: { id }, season: { year: 2006, displayName: '2006 FIFA World Cup' }, athletes });
  });
  async function worker() {
    vi.resetModules();
    const { espnDataStore } = await import('./store');
    const { espnIndexSources } = await import('./playerIndexCache');
    const { loadPlayerBySlug, competitionPlayerIndex } = await import('./playerIndex');
    const source = { ...espnDataStore, getEditionTeams: async () => entrants };
    espnIndexSources.add(source);
    return { directory: () => competitionPlayerIndex(edition, source), miss: () => loadPlayerBySlug(edition, 'ernest-nuamah', source) };
  }
  try {
    let site = await worker();
    expect((await site.directory()).directory).toMatchObject({ totalTeams: 3, teamsWithRoster: 1, players: [{ slug: 'david-james' }] });
    expect(reads.splice(0).sort()).toEqual(['203', '448', '469']);
    await expect(site.miss()).resolves.toBeNull();
    expect(reads).toEqual([]);
    vi.setSystemTime(start + 3_600_000);
    site = await worker();
    await expect(site.miss()).resolves.toBeNull();
    expect(reads).toEqual([]);
    recovered = true;
    vi.setSystemTime(start + 86_400_001);
    await site.miss();
    expect((await site.directory()).bySlug.get('recovered-player')?.providerId).toBe('2');
    expect(reads.sort()).toEqual(['203', '448', '469']);
  } finally {
    vi.unstubAllGlobals();
  }
});
