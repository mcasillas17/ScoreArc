import { AsyncLocalStorage } from 'node:async_hooks';
import { unstable_cache } from 'next/cache';
import type { CompetitionSeason } from './competitions';
import { mapConcurrent } from './mapConcurrent';
import { EspnEditionError } from './providers/espn-edition';
import { abortable } from './scoreboardWindow';
import type { DataStore } from './store';
import type { SquadPlayer, Team } from './types';

// Only the production ESPN store and its unsampled control views share identities.
// Reader, fallback and injected stores keep their own budgets and error semantics.
export const espnIndexSources = new WeakSet<DataStore>();
// Archived squads no longer track transfers; recheck daily for provider backfills.
export const rosterFreshMs = (rc: CompetitionSeason) => rc.season.publication === 'archive' ? 86_400_000 : 300_000;
export const rosterObservedAt = new WeakMap<SquadPlayer[], number>();
export type RosterIdentity = Pick<SquadPlayer, 'id' | 'name' | 'jersey'>;
type Snapshot = { squads: Record<string, RosterIdentity[]>; verifiedAt: number };
type Active = () => boolean;
const pending = new Map<string, { callers: Set<Active>; read: Promise<{ snapshot: Snapshot; errors: unknown[] }> }>();

function refreshRosters(key: string, teamIds: string[], archive: boolean, getSquad: (id: string) => Promise<SquadPlayer[]>, active: Active) {
  const existing = pending.get(key);
  if (existing) {
    existing.callers.add(active);
    return existing.read;
  }
  const callers = new Set([active]);
  const checkCallers = () => {
    for (const caller of callers) if (caller()) return;
    throw new DOMException('Player index lookup aborted', 'AbortError');
  };
  const errors: unknown[] = [];
  let verifiedAt = Date.now();
  const read = mapConcurrent(teamIds, 4, async id => {
    checkCallers();
    try {
      const squad = await getSquad(id);
      if (!archive && !squad.length) throw new EspnEditionError('partial', 'roster');
      verifiedAt = Math.min(verifiedAt, rosterObservedAt.get(squad) ?? Date.now());
      return [id, squad.map(({ id, name, jersey }) => ({ id, name, jersey }))] as const;
    } catch (error) {
      errors.push(error);
      return [id, []] as const;
    }
  }).then(rows => {
    checkCallers();
    return { snapshot: { squads: Object.fromEntries(rows), verifiedAt }, errors };
  }).finally(() => pending.delete(key));
  pending.set(key, { callers, read });
  return read;
}

/** Publish one serializable identity projection per verified entrant set. */
export async function espnIndexRosters(rc: CompetitionSeason, teams: Team[], readSquad: (teamId: string, freshness: 'refresh') => Promise<SquadPlayer[]>, signal?: AbortSignal) {
  const teamIds = teams.map(team => team.id).sort();
  const key = JSON.stringify([rc.competition.id, rc.season.id, teamIds]);
  let served = false;
  let refreshRead: ReturnType<typeof refreshRosters> | undefined;
  let refreshed: Awaited<ReturnType<typeof refreshRosters>> | undefined;
  // Nested unstable_cache reads bypass the Data Cache. Read individual clubs
  // in the request scope so a failed edition fill can reuse verified siblings.
  const getSquad = AsyncLocalStorage.bind((id: string) => readSquad(id, 'refresh'));
  const load = (background: boolean) => refreshRead ??= refreshRosters(key, teamIds, rc.season.publication === 'archive', getSquad,
    () => (background && served) || !signal?.aborted);
  const refresh = async () => {
    // A caller served a stale hit leaves the Next background refresh running.
    refreshed = await load(true);
    if (refreshed.errors.length) throw new Error('Incomplete edition rosters');
    return refreshed.snapshot;
  };
  // Next keys on callback.toString(). A bound function has the same native
  // representation in independently minified API and page bundles.
  const read = unstable_cache(refresh.bind(null), ['espn-edition-player-identities-v2', key], { revalidate: rosterFreshMs(rc) / 1000 });
  let snapshot: Snapshot;
  try {
    snapshot = await (signal ? abortable(read(), signal) : read());
    served = true;
  } catch (error) {
    signal?.throwIfAborted();
    if (!refreshed?.errors.length) throw error;
    snapshot = refreshed.snapshot;
  }
  signal?.throwIfAborted();
  // Standings can reorder existing entrants. Preserve the caller's ordering
  // for a transferred athlete appearing on two rosters.
  const ordered = (data: Snapshot) => teams.map(team => data.squads[team.id]);
  const confirm = async () => {
    signal?.throwIfAborted();
    // Join the refresh Next started for this stale entry, even if its provider
    // reads finished before the slug lookup. Other misses share the edition key.
    const latest = await (signal ? abortable(load(false), signal) : load(false));
    return { squads: ordered(latest.snapshot), errors: latest.errors };
  };
  // A repaired edition may contain older clubs. Next ages the whole entry
  // from its write, so verify the expired clubs at their own original deadline.
  if (!refreshRead && Date.now() - snapshot.verifiedAt > rosterFreshMs(rc)) {
    refreshed = await (signal ? abortable(load(false), signal) : load(false));
    snapshot = refreshed.snapshot;
  }
  const refreshing = !!refreshRead && snapshot !== refreshed?.snapshot;
  return {
    squads: ordered(snapshot), errors: snapshot === refreshed?.snapshot ? refreshed.errors : [],
    confirm: refreshing ? confirm : undefined,
  };
}
