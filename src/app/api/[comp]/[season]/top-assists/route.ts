import { dataStore } from '@/server/data/store';
import { withPlayerSlugs } from '@/server/data/playerIndex';
import { runDataOperation } from '@/server/data/sourceSelection';
import { seasonRoute } from '@/app/api/errorResponse';

export const dynamic = 'force-dynamic';

// Keep the assists-only response for existing callers. Standings reads both
// boards through /leaders.
export const GET = seasonRoute('top-assists', 'leaders', async (rc, signal) =>
  runDataOperation(dataStore, async (source) => withPlayerSlugs(rc, (await source.getLeaders(rc)).assists, source), signal),
);
