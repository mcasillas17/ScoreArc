import { AsyncLocalStorage } from 'node:async_hooks';
import { unstable_cache } from 'next/cache';
import type { PlayerProfile } from './types';

const DAY_MS = 86_400_000;
export const PLAYER_PROFILE_TTL = 120_000;

/** Only the ordinary ESPN store publishes a fully verified current player. */
export async function cachedCurrentPlayer(key: string, rosterDate: string, teamId: string, now: () => number,
  load: () => Promise<PlayerProfile | null>, complete: () => boolean): Promise<PlayerProfile | null> {
  // Register the source read in the original request context. Running it in
  // unstable_cache's callback would bypass the nested full-roster Data Cache.
  const loadInRequest = AsyncLocalStorage.bind(load);
  let source: Promise<PlayerProfile | null> | undefined;
  const read = () => source ??= loadInRequest();
  const day = Math.floor(Date.parse(rosterDate) / DAY_MS);
  const refresh = async () => {
    const profile = await read();
    const observedAt = now();
    if (!profile || profile.team?.id !== teamId || !complete() || Math.floor(observedAt / DAY_MS) !== day) {
      throw new Error('Player profile is unavailable for shared caching');
    }
    return { profile, observedAt };
  };
  // Two day slots keep ages correct across midnight without growing a daily key.
  // bind supplies the same callback identity across independently minified bundles.
  const cached = unstable_cache(refresh.bind(null), ['espn-current-player-v1', key, String(day % 2)], {
    revalidate: PLAYER_PROFILE_TTL / 1000,
  });
  try {
    const snapshot = await cached();
    const age = now() - snapshot.observedAt;
    if (source) return source; // Join the refresh Next already started on a stale hit.
    if (age >= 0 && age < PLAYER_PROFILE_TTL && Math.floor(snapshot.observedAt / DAY_MS) === day) return snapshot.profile;
  } catch {
    // A partial/failure stays local. A cache transport failure still allows the ESPN read.
  }
  return read();
}
