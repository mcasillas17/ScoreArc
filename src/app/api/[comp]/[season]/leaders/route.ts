import { seasonRoute } from '@/app/api/errorResponse';
import { loadLeadersWithSlugs } from '@/server/data/playerIndex';
import { dataStore } from '@/server/data/store';

export const dynamic = 'force-dynamic';

export const GET = seasonRoute('leaders', 'leaders', (rc, signal) => loadLeadersWithSlugs(rc, dataStore, signal));
