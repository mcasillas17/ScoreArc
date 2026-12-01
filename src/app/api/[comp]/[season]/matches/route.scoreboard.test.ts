import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDataStore, dataStore } from '@/server/data/store';
import { TtlCache } from '@/server/data/cache';
import { resolveSeason } from '@/server/data/competitions';
import sb from '@/server/data/__fixtures__/espn-scoreboard.json';
import { trackAPIRequestFailure } from '@/lib/telemetry/server';
import { GET } from './route';

vi.mock('@/lib/telemetry/server', () => ({ trackAPIRequestFailure: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
const params = Promise.resolve({ comp: 'world-cup', season: '2026' });
const request = (range: string) => new Request(`http://localhost/api/world-cup/2026/matches?range=${range}`);

function realStore(failJune = false) {
  const fetchJson = vi.fn(async (url: string) => {
    const month = new URL(url).searchParams.get('dates');
    if (!/^\d{6}$/.test(month ?? '')) throw new Error('Failed to get events endpoint.');
    if (failJune && month === '202606') throw new Error('sensitive provider failure');
    return { ...sb, events: month === '202606' ? sb.events : [] };
  });
  const store = createDataStore({ fetchJson, cache: new TtlCache() });
  vi.spyOn(dataStore, 'getFixtures').mockImplementation(store.getFixtures);
  return fetchJson;
}

describe('matches route with real scoreboard retrieval', () => {
  it('serves the initial Now read from one scoreboard and refreshes the score within its cache budget', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-29T17:01Z'));
    const games = structuredClone(sb);
    const game = games.events[0];
    game.status.type = { ...game.status.type, state: 'in', completed: false, name: 'STATUS_IN_PROGRESS' };
    const home = game.competitions[0].competitors.find(team => team.homeAway === 'home')!;
    home.score = '1';
    const fetchJson = vi.fn(async (url: string) =>
      new URL(url).searchParams.get('dates') === '202606' ? games : { ...games, events: [] });
    const store = createDataStore({ fetchJson, cache: new TtlCache() });
    vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(store.getLiveWindow);
    const initial = await store.getLiveWindow(resolveSeason('world-cup', '2026')!);
    const reads = fetchJson.mock.calls.length;
    const first = await GET(request('now'), { params });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual(initial);
    expect(fetchJson).toHaveBeenCalledTimes(reads);
    expect(first.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=5, must-revalidate');
    home.score = '2';
    await vi.advanceTimersByTimeAsync(10_001);
    const updated = await GET(request('now'), { params });
    expect((await updated.json())[0]).toMatchObject({ id: game.id, state: 'live', homeScore: 2 });
    expect(fetchJson).toHaveBeenCalledTimes(reads * 2);
    await vi.advanceTimersByTimeAsync(10_001);
    fetchJson.mockRejectedValueOnce(new Error('upstream down'));
    const failed = await GET(request('now'), { params });
    expect(failed.status).toBe(502);
    expect(failed.headers.get('cache-control')).toBe('no-store');
    expect((await GET(request('now'), { params })).status).toBe(200);
  });

  it('moves the Now window across UTC midnight and leaves the calendar selection fixed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T23:59:59Z'));
    const store = createDataStore({ cache: new TtlCache(), fetchJson: async url =>
      new URL(url).searchParams.get('dates') === '202606' ? sb : { ...sb, events: [] } });
    vi.spyOn(dataStore, 'getLiveWindow').mockImplementation(store.getLiveWindow);
    vi.spyOn(dataStore, 'getFixtures').mockImplementation(store.getFixtures);
    const ids = async (range: string) => (await (await GET(request(range), { params })).json()).map((m: { id: string }) => m.id);
    expect(await ids('now')).toEqual(['760487', '760489']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await ids('now')).toEqual(['760487', '760489', '760488']);
    expect(await ids('20260601-20260629')).toEqual(['760487', '760489']);
  });

  it('returns exact UTC rows and a genuine empty window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-30T12:00:00Z'));
    const fetchJson = realStore();
    const response = await GET(request('20260629-20260629'), { params });
    expect(response.status).toBe(200);
    expect((await response.json()).map((m: { id: string }) => m.id)).toEqual(['760487', '760489']);
    expect(response.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=10, stale-while-revalidate=30');
    const empty = await GET(request('20260620-20260620'), { params });
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual([]);
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  it('caches a settled successful calendar range after two complete correction days', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-02T00:00:00Z'));
    const provider = realStore();
    const response = () => GET(request('20260629-20260629'), { params });
    expect((await response()).headers.get('cache-control')).toBe('public, max-age=60, s-maxage=3600, must-revalidate');
    const count = provider.mock.calls.length;
    await vi.advanceTimersByTimeAsync(121_000);
    expect((await (await response()).json()).map((m: { id: string }) => m.id)).toEqual(['760487', '760489']);
    expect(provider).toHaveBeenCalledTimes(count);
    await vi.advanceTimersByTimeAsync(180_000);
    expect((await response()).status).toBe(200);
    expect(provider).toHaveBeenCalledTimes(2 * count);
  });

  it('reports a failed partition as sanitized 502 and retries the complete window on a later request', async () => {
    const fetchJson = realStore(true);
    for (let i = 0; i < 2; i++) {
      const response = await GET(request('20260601-20260630'), { params });
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
    }
    expect(fetchJson).toHaveBeenCalledTimes(4);
    expect(trackAPIRequestFailure).toHaveBeenCalledWith('matches', 502, 'world-cup', '2026');
  });

  it('passes caller cancellation through before any provider request', async () => {
    const fetchJson = realStore(); const controller = new AbortController(); controller.abort();
    const req = new Request(request('20260629-20260629'), { signal: controller.signal });
    expect((await GET(req, { params })).status).toBe(502);
    expect(fetchJson).not.toHaveBeenCalled();
    expect(trackAPIRequestFailure).not.toHaveBeenCalled();
  });
});
