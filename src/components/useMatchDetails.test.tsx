// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useMatchDetails } from './useMatchDetails';
import { mapTeamSchedule } from '@/server/data/providers/espn-team';
import raw from '@/server/data/__fixtures__/espn-team-schedule.json';
import { track as trackEvent } from '@vercel/analytics';
import * as registry from '@/server/data/competitions';

vi.mock('@vercel/analytics', () => ({ track: vi.fn() }));
const match = mapTeamSchedule(raw)[0];
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('opens known match facts without requesting an unsupported summary', async () => {
  const scope = registry.resolveSeason('liga-mx', '2026-apertura')!;
  vi.spyOn(registry, 'resolveSeason').mockReturnValue({ ...scope, season: { ...scope.season, resources: ['scores', 'teams'] } });
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const { result } = renderHook(() => useMatchDetails('/api/liga-mx/2026-apertura', 'team-page'));
  await act(async () => { await result.current.openDetails(match); });
  expect(result.current.detail).toBe(match);
  expect(result.current.summary).toBeNull();
  expect(result.current.loadingDetail).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});

it('opens the existing summary API only on demand and records existing telemetry', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ scorers: [] }) });
  vi.stubGlobal('fetch', fetcher);
  const { result } = renderHook(() => useMatchDetails('/api/liga-mx/2026-apertura', 'team-page'));
  expect(fetcher).not.toHaveBeenCalled();
  await act(async () => { await result.current.openDetails(match); });
  expect(fetcher.mock.calls[0][0]).toBe(`/api/liga-mx/2026-apertura/match/${match.id}?home=${match.home.id}&away=${match.away.id}`);
  expect(result.current.detail?.id).toBe(match.id);
  expect(result.current.loadingDetail).toBe(false);
  expect(trackEvent).toHaveBeenCalledWith('Match details opened', { surface: 'team-page' });
});

it('shows unavailable on failure and ignores a late response after close', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 502 }));
  const { result } = renderHook(() => useMatchDetails('/api/liga-mx/2026-apertura', 'team-page'));
  await act(async () => { await result.current.openDetails(match); });
  expect(result.current.summary).toBeNull();
  expect(result.current.loadingDetail).toBe(false);
  expect(trackEvent).toHaveBeenCalledWith('Match details unavailable', { surface: 'team-page', status: 502 });
  let resolve!: (value: unknown) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise((r) => { resolve = r; })));
  act(() => { void result.current.openDetails(match); });
  act(() => result.current.closeDetails());
  await act(async () => { resolve({ ok: true, json: async () => ({ scorers: [] }) }); });
  await waitFor(() => expect(result.current.detail).toBeNull());
  expect(result.current.summary).toBeNull();
});

it('records one fetch-to-data outcome per requested summary, including abandonment', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ scorers: [] }) })
    .mockResolvedValueOnce({ ok: false, status: 502 }));
  const { result } = renderHook(() => useMatchDetails('/api/liga-mx/2026-apertura', 'team-page'));
  act(() => { void result.current.openDetails(match); });
  act(() => result.current.closeDetails());
  await act(async () => { await result.current.openDetails(match); });
  await act(async () => { await result.current.openDetails(match); });
  act(() => result.current.closeDetails());
  const timings = vi.mocked(trackEvent).mock.calls.filter(([name]) => name === 'Interaction response');
  expect(timings.map(([, data]) => data)).toEqual(['cancelled', 'success', 'error'].map(outcome => ({
    action: 'match-summary', surface: 'team-page', outcome, elapsed: expect.any(String),
  })));
});

it('clears the loading state and reports a failed read when the foreground deadline expires', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))));
  const { result } = renderHook(() => useMatchDetails('/api/liga-mx/2026-apertura', 'team-page'));
  act(() => { void result.current.openDetails(match); });
  expect(result.current.loadingDetail).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(result.current.loadingDetail).toBe(false);
  expect(trackEvent).toHaveBeenCalledWith('Interaction response', expect.objectContaining({ outcome: 'error' }));
});
