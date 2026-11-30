import { observeApiRoute } from '@/lib/telemetry/inbound';
import { loadMatchSummaryWithSlugs } from '@/server/data/playerIndex';
import { resolveResource } from '@/server/data/editionResources';
import { trackAPIRequestFailure } from '@/lib/telemetry/server';
import { apiCacheControl, apiError } from '@/app/api/errorResponse';

export const dynamic = 'force-dynamic';

type RouteParams = Promise<{ comp: string; season: string; id: string }>;

const REFERENCE = /^[A-Za-z0-9-]{1,64}$/;
const SIDE = /^[A-Za-z0-9-]{0,64}$/;

export const GET = observeApiRoute('match-summary', async (req: Request, { params }: { params: RouteParams }) => {
  const { comp, season, id } = await params;
  const rc = resolveResource(comp, season, 'summary');
  if (!rc) {
    return apiError('NOT_FOUND', 404);
  }
  try {
    const { searchParams } = new URL(req.url);
    const home = searchParams.get('home') ?? '';
    const away = searchParams.get('away') ?? '';
    // These go into the provider URL and the shared cache key. Every id we
    // issue is letters, digits and hyphens; anything else is not ours.
    if (!REFERENCE.test(id) || !SIDE.test(home) || !SIDE.test(away)) return apiError('INVALID_REQUEST', 400);
    const linked = await loadMatchSummaryWithSlugs(rc, id, home, away, undefined, req.signal);
    return Response.json(linked, { headers: { 'Cache-Control': apiCacheControl(rc, 'live') } });
  } catch (error) {
    if (!req.signal.aborted || error !== req.signal.reason) await trackAPIRequestFailure('match-summary', 502, comp, season);
    return apiError('UPSTREAM_UNAVAILABLE', 502);
  }
});
