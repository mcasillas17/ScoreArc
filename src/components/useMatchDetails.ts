'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Match, MatchSummaryData } from '@/server/data/types';
import { foregroundRead } from '@/lib/foregroundRead';
import { trackEvent, timeInteraction, type MatchDetailSurface } from '@/lib/telemetry/client';
import { resolveSeason, supportsResource } from '@/server/data/competitions';

type DetailTarget = Pick<Match, 'id'> & { home: { id: string }; away: { id: string } };

/** Shared on-demand detail lifecycle for every surface that opens the match
 *  popup. Generic over the row shape: the bracket and the player log open
 *  their own match types, not a scoreboard `Match`. */
export function useMatchDetails<T extends DetailTarget = Match>(apiBase: string, surface: MatchDetailSurface) {
  const [, , competitionId, seasonId] = apiBase.split('/');
  const scope = resolveSeason(competitionId, seasonId);
  const hasSummary = !!scope && supportsResource(scope.season, 'summary');
  const [detail, setDetail] = useState<T | null>(null);
  const [summary, setSummary] = useState<MatchSummaryData | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const closeDetails = useCallback(() => {
    request.current?.abort();
    setDetail(null); setSummary(null); setLoadingDetail(false);
  }, []);

  const openDetails = useCallback(async (match: T) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setDetail(match); setSummary(null); setLoadingDetail(hasSummary);
    trackEvent('Match details opened', { surface });
    if (!hasSummary) return;
    const finish = timeInteraction('match-summary', surface, controller.signal);
    try {
      const query = new URLSearchParams({ home: match.home.id, away: match.away.id });
      await foregroundRead(controller.signal, async signal => {
        const response = await fetch(`${apiBase}/match/${encodeURIComponent(match.id)}?${query}`, { cache: 'no-store', signal });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          finish('error');
          trackEvent('Match details unavailable', { surface, status: response.status });
          return;
        }
        const value = await response.json() as MatchSummaryData;
        if (!controller.signal.aborted) {
          setSummary(value);
          finish('success');
        }
      });
    } catch {
      finish('error');
      if (!controller.signal.aborted) trackEvent('Match details unavailable', { surface });
    } finally {
      if (!controller.signal.aborted) setLoadingDetail(false);
    }
  }, [apiBase, surface, hasSummary]);

  return { detail, summary, setSummary, loadingDetail, openDetails, closeDetails, hasSummary };
}
