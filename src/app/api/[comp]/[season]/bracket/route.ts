import { dataStore } from '@/server/data/store';
import { isSettledBracket } from '@/server/data/settledMatches';
import { runDataOperation } from '@/server/data/sourceSelection';
import { seasonRoute } from '@/app/api/errorResponse';

export const dynamic = 'force-dynamic';

export const GET = seasonRoute('bracket', 'bracket', (rc, signal) =>
  runDataOperation(dataStore, source => source.getBracket(rc), signal),
(rc, rounds) => isSettledBracket(rc, rounds, Date.now()) ? 'settled' : 'live');
