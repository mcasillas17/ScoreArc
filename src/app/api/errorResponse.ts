import { markApiError, observeApiRoute } from '@/lib/telemetry/inbound';
import type { CompetitionSeason, EditionResource } from '@/server/data/competitions';
import { resolveResource } from '@/server/data/editionResources';
import { trackAPIRequestFailure } from '@/lib/telemetry/server';

export type ApiErrorCode = 'INVALID_REQUEST' | 'NOT_FOUND' | 'UPSTREAM_UNAVAILABLE';
export type CacheTier = 'now' | 'live' | 'standard' | 'settled';

export function apiCacheControl(rc: CompetitionSeason, tier: CacheTier): string {
  // The rolling scoreboard can already be ten seconds old in the store.
  if (tier === 'now') return 'public, max-age=0, s-maxage=5, must-revalidate';
  if (rc.season.publication === 'archive') {
    return 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400';
  }
  if (tier === 'settled') return 'public, max-age=60, s-maxage=3600, must-revalidate';
  if (tier === 'live') {
    return 'public, max-age=0, s-maxage=10, stale-while-revalidate=30';
  }
  return 'public, max-age=0, s-maxage=60, stale-while-revalidate=300';
}

export function apiError(code: ApiErrorCode, status: number): Response {
  return markApiError(Response.json({ error: { code } }, { status, headers: { 'Cache-Control': 'no-store' } }), code);
}

/**
 * GET handler for a route that is nothing but "resolve the season, load one
 * thing, return it": 404 for an unknown season, 502 plus telemetry when the
 * load throws.
 */
export function seasonRoute<T>(
  endpoint: Parameters<typeof trackAPIRequestFailure>[0],
  resource: EditionResource | EditionResource[],
  load: (rc: CompetitionSeason, signal: AbortSignal) => Promise<T>,
  tier: CacheTier | ((rc: CompetitionSeason, value: T) => CacheTier) = 'standard',
) {
  return observeApiRoute(endpoint, async (req: Request, { params }: { params: Promise<{ comp: string; season: string }> }) => {
    const { comp, season } = await params;
    const rc = resolveResource(comp, season, ...(Array.isArray(resource) ? resource : [resource]));
    if (!rc) {
      return apiError('NOT_FOUND', 404);
    }
    try {
      const value = await load(rc, req.signal);
      const policy = typeof tier === 'function' ? tier(rc, value) : tier;
      return Response.json(value, { headers: { 'Cache-Control': apiCacheControl(rc, policy) } });
    } catch (error) {
      // A reader leaving mid-read is not an upstream failure.
      if (!req.signal.aborted || error !== req.signal.reason) await trackAPIRequestFailure(endpoint, 502, comp, season);
      return apiError('UPSTREAM_UNAVAILABLE', 502);
    }
  });
}
