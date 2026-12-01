import { observeApiRoute } from '@/lib/telemetry/inbound';
import { dataStore } from '@/server/data/store';
import { currentWeekRange } from '@/server/data/dateRange';
import { resolveResource } from '@/server/data/editionResources';
import { isSettledMatchRange } from '@/server/data/settledMatches';
import { parseMatchQuery } from '@/server/data/matchQuery';
import type { Match } from '@/server/data/types';
import { trackAPIRequestFailure } from '@/lib/telemetry/server';
import { apiCacheControl, apiError, type CacheTier } from '@/app/api/errorResponse';

export const dynamic = 'force-dynamic';

type RouteParams = Promise<{ comp: string; season: string }>;

/**
 * Every match list, behind one endpoint.
 *
 * This replaced three routes that differed only by hidden defaults: `/matches`
 * (the current week, enriched), `/fixtures` (any range, not enriched) and
 * `/upcoming` (the forward feed). The narrowest window had the broadest name,
 * which is the sort of thing that reads as a bug in the data for a day.
 *
 *   ?range=now                 the same rolling scoreboard as the Now page
 *   ?range=YYYYMMDD-YYYYMMDD   an explicit window; default is the current week
 *   ?state=scheduled           the forward feed, or a filter within a range
 *   ?detail=summary            add each match's scorers and cards
 *   ?limit=N                   cap the number of rows
 *
 * The three windows keep their own store methods and their own cache TTLs —
 * live scores go stale in seconds, a calendar month does not.
 */
export const GET = observeApiRoute('matches', async (req: Request, { params }: { params: RouteParams }) => {
  const { comp, season } = await params;
  const rc = resolveResource(comp, season, 'scores');
  if (!rc) {
    return apiError('NOT_FOUND', 404);
  }

  const parsed = parseMatchQuery(new URL(req.url).searchParams);
  if ('error' in parsed) {
    return apiError('INVALID_REQUEST', 400);
  }
  const { range, state, summary, limit } = parsed.query;

  try {
    let matches: Match[];
    let tier: CacheTier = range === 'now' ? 'now' : 'live';
    if (state === 'scheduled' && range === null) {
      // "What's next", however far out it is — deliberately not the current
      // week, which is empty on most days of most seasons.
      matches = await dataStore.getUpcoming(rc, limit ?? undefined, req.signal);
    } else {
      const window = range ?? currentWeekRange(new Date());
      if (window === 'now') matches = await dataStore.getLiveWindow(rc, req.signal);
      else if (summary) matches = await dataStore.getMatches(rc, window, req.signal);
      else {
        matches = await dataStore.getFixtures(rc, window, req.signal);
        if (range && isSettledMatchRange(range, matches, Date.now())) tier = 'settled';
      }
      if (state === 'scheduled') matches = matches.filter((m) => m.state === 'scheduled');
      if (limit !== null) matches = matches.slice(0, limit);
    }
    return Response.json(matches, { headers: { 'Cache-Control': apiCacheControl(rc, tier) } });
  } catch (error) {
    if (!req.signal.aborted || error !== req.signal.reason) await trackAPIRequestFailure('matches', 502, comp, season);
    return apiError('UPSTREAM_UNAVAILABLE', 502);
  }
});
