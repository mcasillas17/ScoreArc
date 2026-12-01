import { AsyncLocalStorage } from 'node:async_hooks';
import { unstable_cache } from 'next/cache';
import { correlationFields, healthMetadata, httpHealthEnabled } from '@/lib/telemetry/http';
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
type IndexCacheRead = 'warm' | 'blocking' | 'refreshing' | 'repair' | 'direct' | 'confirmation';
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
  const started = httpHealthEnabled() ? performance.now() : undefined;
  let cache: IndexCacheRead = 'warm';
  function observe(path: IndexCacheRead, outcome: 'complete' | 'partial' | 'cancelled' | 'error', verifiedAt?: number, since = started) {
    if (since === undefined) return;
    const age = verifiedAt === undefined ? undefined : Date.now() - verifiedAt;
    console.info(JSON.stringify({ event: 'scorearc_player_index', service: 'frontend', ...healthMetadata(), ...correlationFields(),
      competition: rc.competition.id, season: rc.season.id, cache: path, outcome, ageMs: age !== undefined && age >= 0 ? age : undefined,
      durationMs: Math.round(performance.now() - since) }));
  }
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
    if (cache === 'warm') cache = 'blocking';
    // A caller served a stale hit leaves the Next background refresh running.
    refreshed = await load(true);
    if (refreshed.errors.length) throw new Error('Incomplete edition rosters');
    return refreshed.snapshot;
  };
  // Next keys on callback.toString(). A bound function has the same native
  // representation in independently minified API and page bundles.
  const keys = ['espn-edition-player-identities-v2', key];
  const wait = <T>(value: Promise<T>) => signal ? abortable(value, signal) : value;
  const read = (parts: string[]) => wait(unstable_cache(refresh.bind(null), parts, { revalidate: rosterFreshMs(rc) / 1000 })());
  const expired = (data: Snapshot) => Date.now() - data.verifiedAt > rosterFreshMs(rc) || Date.now() < data.verifiedAt;
  let published = true;
  let snapshot: Snapshot;
  try {
    snapshot = await read(keys);
    // Next ages the entry from its write. A repaired club can expire sooner.
    // A single repair slot shares that replacement across workers.
    if (!refreshRead && expired(snapshot)) {
      signal?.throwIfAborted();
      cache = 'repair';
      snapshot = await read([...keys, 'repair']);
      if (!refreshRead && expired(snapshot)) {
        // Both slots still hold older evidence. Verify the request directly
        // but only advertise a publication when Next actually ran its writer.
        cache = 'direct';
        refreshed = await wait(load(false));
        snapshot = refreshed.snapshot;
        published = false;
      }
    }
    signal?.throwIfAborted();
    served = true;
  } catch (error) {
    if (signal?.aborted || !refreshed?.errors.length) {
      observe(cache, signal?.aborted ? 'cancelled' : 'error');
      signal?.throwIfAborted();
      throw error;
    }
    snapshot = refreshed.snapshot;
  }
  // Standings can reorder existing entrants. Preserve the caller's ordering
  // for a transferred athlete appearing on two rosters.
  const ordered = (data: Snapshot) => teams.map(team => data.squads[team.id]);
  const confirm = async () => {
    // Join the refresh Next started for this stale entry, even if its provider
    // reads finished before the slug lookup. Other misses share the edition key.
    const since = started === undefined ? undefined : performance.now();
    try {
      signal?.throwIfAborted();
      const latest = await wait(load(false));
      observe('confirmation', latest.errors.length ? 'partial' : 'complete',
        latest.errors.length < teams.length ? latest.snapshot.verifiedAt : undefined, since);
      return { squads: ordered(latest.snapshot), errors: latest.errors };
    } catch (error) {
      observe('confirmation', signal?.aborted ? 'cancelled' : 'error', undefined, since);
      throw error;
    }
  };
  const refreshing = !!refreshRead && snapshot !== refreshed?.snapshot;
  const errors = snapshot === refreshed?.snapshot ? refreshed.errors : [];
  observe(refreshing ? 'refreshing' : cache, errors.length ? 'partial' : 'complete', errors.length < teams.length ? snapshot.verifiedAt : undefined);
  return {
    squads: ordered(snapshot), errors, published,
    confirm: refreshing ? confirm : undefined,
  };
}
