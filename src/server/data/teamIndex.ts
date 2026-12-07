import { AsyncLocalStorage } from 'node:async_hooks';
import { unstable_cache } from 'next/cache';
import { inView, supportsResource, listCompetitions, type View, type CompetitionSeason } from './competitions';
import { dataStore, type DataStore } from './store';
import { TtlCache } from './cache';
import { mapConcurrent } from './mapConcurrent';
import { canonicalTeamId } from './teamIdentity';
import { isSelectedDataStore, runDataOperation } from './sourceSelection';
import { espnIndexSources } from './playerIndexCache';

const TEAM_DIRECTORY_TTL = 300_000;
const TEAM_DIRECTORY_STALE = 1_500_000;
const directoryCache = new TtlCache<IndexedTeam[]>();

/** One competition a club appears in, and the page that describes it there. */
interface TeamMembership {
  competitionId: string;
  competitionName: string;
  seasonId: string;
  seasonLabel: string;
  /** Locale-neutral public pathname. Rendering adds the validated locale. */
  pathname: string;
}

export interface IndexedTeam {
  /** Our canonical id — the club's identity across competitions. */
  id: string;
  name: string;
  abbr: string;
  crestUrl: string | null;
  /**
   * Every competition this club plays in, each with its own page.
   *
   * A club has one identity and several pages, because a team page is
   * competition-scoped: América's record in Liga MX is not their record in the
   * Leagues Cup. Search results therefore list the club once per competition
   * rather than guessing which one the reader meant.
   */
  memberships: TeamMembership[];
}

/**
 * The clubs in one competition, alphabetically.
 *
 * Uncurated teams have no public team URL.
 */
export async function competitionTeams(rc: CompetitionSeason, store: DataStore = dataStore): Promise<IndexedTeam[]> {
  const teams = await store.getEditionTeams(rc);
  const byId = new Map<string, IndexedTeam>();
  for (const team of teams) {
    const canonical = canonicalTeamId(team.id);
    if (!canonical || byId.has(canonical)) continue;
    byId.set(canonical, {
      id: canonical,
      name: team.name,
      abbr: team.abbr,
      crestUrl: team.crestUrl,
      memberships: [{
        competitionId: rc.competition.id,
        competitionName: rc.competition.shortName,
        seasonId: rc.season.id,
        seasonLabel: rc.season.label,
        pathname: `/c/${rc.competition.id}/${rc.season.id}/team/${canonical}`,
      }],
    });
  }
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Every club we know, across every competition's current season.
 *
 * Built by merging the per-competition lists, so a club in two competitions is
 * one entry with two memberships rather than two entries with the same name.
 * Competitions are fetched in parallel. In reader mode the whole membership
 * collection falls back together; ESPN-only mode keeps its best-effort index.
 */
export async function allTeams(view: View = 'all'): Promise<IndexedTeam[]> {
  const build = async (): Promise<IndexedTeam[]> => {
    const seasons = listCompetitions()
      .filter(competition => inView(competition, view))
      .map(competition => ({ competition, season: competition.seasons[competition.currentSeasonId] }))
      .filter(rc => supportsResource(rc.season, 'teams'));

    const lists = await runDataOperation(dataStore, async source => {
      const read = (rc: CompetitionSeason) => competitionTeams(rc, source).catch(error => {
        if (isSelectedDataStore(source)) throw error;
        return [];
      });
      return mapConcurrent(seasons, 4, read);
    });

    const merged = new Map<string, IndexedTeam>();
    for (const list of lists) {
      for (const team of list) {
        const existing = merged.get(team.id);
        if (existing) existing.memberships.push(...team.memberships);
        else merged.set(team.id, { ...team, memberships: [...team.memberships] });
      }
    }

    // Array.from rather than iterating the Map directly: this repo targets a TS
    // lib without downlevelIteration, as matchDays.ts already notes.
    const teams = Array.from(merged.values());
    for (const team of teams) {
      team.memberships.sort((a, b) => a.competitionName.localeCompare(b.competitionName));
    }
    return teams.sort((a, b) => a.name.localeCompare(b.name));
  };

  // Only the production ESPN store shares the merged team directory across
  // requests/workers; test mocks and reader/fallback stores run directly.
  if (!espnIndexSources.has(dataStore)) return build();

  return directoryCache.load(
    `teams-dir:${view}`,
    async () => {
      const load = AsyncLocalStorage.bind(build);
      let direct: Promise<IndexedTeam[]> | undefined;
      const refresh = () => direct ??= load();
      const read = unstable_cache(refresh.bind(null), ['espn-team-directory-v1', view], {
        revalidate: TEAM_DIRECTORY_TTL / 1000,
      });
      const value = await read().catch(refresh);
      return { value, ttlMs: TEAM_DIRECTORY_TTL, staleMs: TEAM_DIRECTORY_STALE };
    },
    { allowStale: true },
  );
}
