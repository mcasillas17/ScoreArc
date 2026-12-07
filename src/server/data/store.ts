import { AsyncLocalStorage } from 'node:async_hooks';
import { unstable_cache } from 'next/cache';
import { cachedCurrentPlayer, PLAYER_PROFILE_TTL } from './playerProfileCache';
import { configuredDataStore } from './configuredStore';
import { healthContext, type DependencyFault } from '@/lib/telemetry/http';
import { dependencyFault } from './httpHealth';
import { espnIndexSources, rosterObservedAt, rosterFreshMs } from './playerIndexCache';
import { ReaderFailure } from './readerTransport';
import { providerReference } from './readerIdentity';
import { trackReaderFallback } from '@/lib/telemetry/server';
import type {
  Match,
  BracketRound,
  Shootout,
  MatchSummaryData,
  StatLeader,
  NewsArticle,
  Group,
  Team,
  TeamProfile,
  SquadPlayer,
  PlayerProfile,
  PlayerOverview,
} from './types';
import { canonicalTeamId } from './teamIdentity';
import { compareUpcomingMatches } from './upcomingOrder';
import { supportsResource, resolveSeason, type CompetitionSeason } from './competitions';
import {
  scoreboardUrl,
  standingsUrl,
  summaryUrl,
  statisticsUrl,
  newsUrl,
  teamsUrl,
  teamUrl,
  teamRosterUrl,
  teamScheduleUrl,
  athleteUrl, athleteOverviewUrl, athleteBioUrl,
} from './endpoints';
import { mapScoreboard, scoreboardWinnerFlags, shootoutWinnerId } from './providers/espn-matches';
import { mapTeamProfile, mapTeamRoster, mapScopedTeamSchedule, splitLeagueTeamIds, teamStandingFromTables } from './providers/espn-team';
import { uniqueTeamMatches } from './teamPerformance';
import { profileTotals, websiteCareer } from './playerProfile';
import { loadPlayerGameLog } from './providers/espn-player-log';
import { archiveRosterProfile, mapAthleteProfile, mapScopedAthleteOverview, overviewRosterTeams, mapAthleteBio, completeAthleteBio } from './providers/espn-athlete';
import { configuredPhaseTables } from './leaguesCupTables';
import { computeOverallTable } from './mlsTables';
import { EspnEditionError, missingArchiveRoster, verifyRosterEdition, verifySummaryEdition, verifyStandingsEdition, verifyLeadersEdition, requiresEditionEvidence, providerYear } from './providers/espn-edition';
import { mapNews, mapAttributedNews } from './providers/espn-news';
import { mapStandings, StandingsStatsError } from './providers/espn-standings';
import { isBracketPlaceholder, mapBracket } from './providers/espn-bracket';
import { mapLeaders } from './providers/espn-stats';
import {
  mapSummaryScorers, mapSummaryCards, mapSummaryStats, mapWinProbability, mapSummaryLineups,
  mapSummaryVideos, mapSummaryShootout, mapSummaryShootoutTotals, summaryHeaderFinal, mapSummaryInfo, mapSummaryForm, mapSummaryCommentary, mapSummaryH2H,
} from './providers/espn-summary';
import { mapConcurrent } from './mapConcurrent';
import { TtlCache } from './cache';
import { isSettledBracket, isSettledMatchRange, SETTLED_ORIGIN_TTL_MS } from './settledMatches';
import { matchDerivedMembership, MAX_EDITION_TEAMS, MAX_SQUAD_PLAYERS, withEditionResources } from './editionResources';
import { currentWeekRange, editionBounds, forwardRange, nowWindowRange } from './dateRange';
import { abortable, fetchScoreboardWindow, verifyUndatedScoreboard, boundedFetchJson, type ScoreboardFetchJson } from './scoreboardWindow';

// The store is keyed on a resolved (competition, season) pair. The ESPN league
// slug lives on the competition; per-season fetch details (e.g. the bracket
// date range) live on the season.
export interface DataStore {
  getMatches(rc: CompetitionSeason, range?: string, signal?: AbortSignal): Promise<Match[]>;
  getFixtures(rc: CompetitionSeason, range: string, signal?: AbortSignal): Promise<Match[]>;
  getLiveWindow(rc: CompetitionSeason, signal?: AbortSignal): Promise<Match[]>;
  getUpcoming(rc: CompetitionSeason, limit?: number, signal?: AbortSignal): Promise<Match[]>;
  getEditionTeams(rc: CompetitionSeason): Promise<Team[]>;
  getStandings(rc: CompetitionSeason): Promise<Group[]>;
  getBracket(rc: CompetitionSeason): Promise<BracketRound[]>;
  getMatchSummary(rc: CompetitionSeason, eventId: string, homeId: string, awayId: string, signal?: AbortSignal): Promise<MatchSummaryData>;
  getLeaders(rc: CompetitionSeason): Promise<{ scorers: StatLeader[]; assists: StatLeader[] }>;
  getNews(rc: CompetitionSeason, attributedOnly?: boolean): Promise<NewsArticle[]>;
  getTeam(rc: CompetitionSeason, teamId: string): Promise<TeamProfile | null>;
  getSquad(rc: CompetitionSeason, teamId: string, freshness?: 'refresh'): Promise<SquadPlayer[]>;
  getPlayer(rc: CompetitionSeason, athleteId: string, rosterTeamId?: string, signal?: AbortSignal,
    onOverview?: (overview: PlayerOverview) => void): Promise<PlayerProfile | null>;
}

// How many scorers the Golden Boot table shows.
const TOP_SCORERS_SHOWN = 10;
const EDITION_TEAMS_TTL = 60_000;

interface DataDeps {
  now?: () => number;
  /** Evaluation observes the actual sides, including private bulk enrichment. */
  onSummaryRequest?: (eventId: string, homeId: string, awayId: string) => void;
  /** Enabled-mode fallback must not turn a dependency outage into an entity 404. */
  propagateUnavailable?: boolean;
  cacheProfiles?: boolean;
  cacheEditionTeams?: boolean;
  /** Share cross-worker Next Data Cache + SWR on the production ESPN store. */
  cacheSharedData?: boolean;
  loadSquad?: (rc: CompetitionSeason, teamId: string, asOfDate: string | undefined, verifyAfter?: number) => Promise<SquadPlayer[]>;
  fetchJson: ScoreboardFetchJson;
  cache: TtlCache<unknown>;
}

// Re-exported: the scoreboard mapper owns the shootout precedence now.
export { parseShootout } from './providers/espn-matches';

// Fresh empty summary per call — never shared, so enrichment fallbacks can't
// alias each other's arrays.
function emptySummary(): MatchSummaryData {
  return {
    scorers: [], cards: [], stats: null, winProbability: null, lineups: null,
    videos: [], shootoutDetail: null, info: null, form: null, commentary: [], h2h: [],
  };
}

async function fetchSquad(rc: CompetitionSeason, teamId: string, fetchJson: ScoreboardFetchJson, asOfDate: string | undefined, signal?: AbortSignal) {
  const year = rc.season.publication === 'archive' ? providerYear(rc.season) : undefined;
  const raw = await fetchJson(teamRosterUrl(rc.competition.espnSlug, teamId, year), {
    signal: signal ?? AbortSignal.timeout(15_000), maxBytes: 4 * 1024 * 1024,
  });
  const count = verifyRosterEdition(raw, rc, teamId);
  if (count > MAX_SQUAD_PLAYERS) throw new EspnEditionError('partial', 'roster');
  const squad = mapTeamRoster(raw, year !== undefined ? null : asOfDate);
  if (squad.length !== count || squad.some(player => !providerReference(player.id) || !player.name.trim()) ||
      new Set(squad.map(player => player.id)).size !== count) throw new EspnEditionError('partial', 'roster');
  return squad;
}

// The control and sampled stores share their ESPN cache. Keep optional failures
// with the exact cached object, including across stores, until it is evicted.
const partialEspnValues = new WeakMap<object, DependencyFault>();

function cachedEspnValue<T extends object>(cache: TtlCache<unknown>, key: string): T | undefined {
  const value = cache.get(key) as T | undefined;
  const failure = value && partialEspnValues.get(value);
  if (failure) healthContext().onDependencyFailure?.('espn', failure);
  return value;
}

function optionalEspnDependencies(cache: TtlCache<unknown>, key: string) {
  let failure: DependencyFault | undefined;
  return {
    get failure() { return failure; },
    unavailable(error: unknown) {
      failure ??= dependencyFault(error);
      healthContext().onDependencyFailure?.('espn', failure);
      return null;
    },
    cacheValue<T extends object>(value: T, ttlMs: number) {
      if (failure) partialEspnValues.set(value, failure);
      cache.set(key, value, ttlMs);
    },
  };
}

export function createDataStore(deps: DataDeps): DataStore {
  const now = deps.now ?? Date.now;
  // Cache keys are scoped per competition AND season so editions never collide.
  const key = (rc: CompetitionSeason, k: string) => `${rc.competition.id}:${rc.season.id}:${k}`;
  const slug = (rc: CompetitionSeason) => rc.competition.espnSlug;
  const sharedRead = Boolean(deps.cacheSharedData && !deps.propagateUnavailable);

  /**
   * Coalesce concurrent misses in-process (singleflight) and, on the shared
   * production ESPN store, pair in-memory SWR with Next's cross-worker Data Cache.
   */
  function readCached<T>(
    cacheKey: string,
    tag: string,
    revalidateSec: number,
    fetchFresh: () => Promise<T>,
    policy: (value: T) => { ttlMs: number; staleMs?: number },
    signal?: AbortSignal,
  ): Promise<T> {
    return deps.cache.load<T>(
      cacheKey,
      async () => {
        if (!sharedRead) {
          const value = await fetchFresh();
          return { value, ttlMs: policy(value).ttlMs };
        }
        const load = AsyncLocalStorage.bind(fetchFresh);
        let direct: Promise<T> | undefined;
        const refresh = () => direct ??= load();
        const read = unstable_cache(refresh.bind(null), [tag, cacheKey], { revalidate: revalidateSec });
        const value = await read().catch(refresh);
        const { ttlMs, staleMs } = policy(value);
        return { value, ttlMs, staleMs };
      },
      { allowStale: sharedRead, signal },
    );
  }

  // Both leaderboards arrive in ONE /statistics response. Fetch it once, map
  // both, cache the pair — rendering two tables must not mean two requests for
  // a payload we already hold.
  async function loadLeaders(
    rc: CompetitionSeason,
  ): Promise<{ scorers: StatLeader[]; assists: StatLeader[] }> {
    const k = key(rc, 'leaders');
    return readCached(
      k,
      'espn-leaders-v1',
      300,
      async () => {
        const strict = requiresEditionEvidence(rc);
        const raw = await deps.fetchJson(statisticsUrl(slug(rc), strict ? providerYear(rc.season) : undefined));
        if (strict) verifyLeadersEdition(raw, rc);
        // Ten is the Golden Boot race; twenty is a list nobody scrolls. The mapper
        // keeps its wider default for any caller that wants the tail.
        return {
          scorers: mapLeaders(raw, 'goalsLeaders', TOP_SCORERS_SHOWN),
          assists: mapLeaders(raw, 'assistsLeaders', TOP_SCORERS_SHOWN),
        };
      },
      () => sharedRead ? { ttlMs: 300_000, staleMs: 900_000 } : { ttlMs: 60_000 },
    );
  }

  // All three callers map the window returned by fetchScoreboardWindow, after
  // its competition, season and date checks.
  function scopedScoreboard(rc: CompetitionSeason, raw: unknown): Match[] {
    const scope = { competitionId: rc.competition.id, seasonId: rc.season.id };
    return mapScoreboard(raw, rc.season.playoffFormat).map(match => ({ ...match, scope }));
  }

  // One unenriched scoreboard read. Shared by getFixtures and getLiveWindow,
  // which differ only in cache key and TTL — a calendar month is settled for
  // two minutes, a live scoreline is not.
  async function loadWindow(
    rc: CompetitionSeason,
    range: string,
    kind: 'week' | 'fixtures' | 'live',
    signal?: AbortSignal,
  ): Promise<Match[]> {
    signal?.throwIfAborted();
    const k = key(rc, `${kind}:${range}`);
    const revalidateSec = kind === 'fixtures' ? 120 : 15;
    return readCached(
      k,
      `espn-window-${kind}-v1`,
      revalidateSec,
      async () => {
        const raw = await fetchScoreboardWindow(rc, range, deps.fetchJson, sharedRead ? undefined : signal);
        return scopedScoreboard(rc, raw)
          .sort((a, b) => new Date(a.kickoff).getTime() - new Date(b.kickoff).getTime());
      },
      (matches) => {
        if (kind === 'fixtures') {
          const settled = isSettledMatchRange(range, matches, now());
          const ttlMs = settled ? SETTLED_ORIGIN_TTL_MS : 120_000;
          return sharedRead ? { ttlMs, staleMs: settled ? 1_800_000 : 300_000 } : { ttlMs };
        }
        if (!sharedRead) return { ttlMs: 10_000 };
        const hasLive = matches.some(m => m.state === 'live');
        return hasLive
          ? { ttlMs: 10_000, staleMs: 25_000 }
          : { ttlMs: 30_000, staleMs: 90_000 };
      },
      signal,
    );
  }

  function getFixtures(rc: CompetitionSeason, range: string, signal?: AbortSignal): Promise<Match[]> {
    // The weekly match wheel displays live scores; calendar windows can be held longer.
    const weekly = range === currentWeekRange(new Date(now()));
    return loadWindow(rc, range, weekly ? 'week' : 'fixtures', signal);
  }

  async function computeTables(
    rc: CompetitionSeason,
    config: NonNullable<CompetitionSeason['season']['computedTables']>, signal?: AbortSignal,
  ): Promise<Group[]> {
    const split = resolveSeason(config.membership.split.competitionId, config.membership.split.seasonId);
    if (!split || !supportsResource(split.season, 'teams') || !supportsResource(rc.season, 'scores')) {
      throw new Error('Unavailable edition membership');
    }
    const [rawPhase, rawSplit] = await Promise.all([
      fetchScoreboardWindow(rc, config.datesRange, deps.fetchJson, signal),
      deps.fetchJson(teamsUrl(split.competition.espnSlug), signal ? { signal, maxBytes: 4 * 1024 * 1024 } : undefined),
    ]);
    // The configured display names are carried so the view doesn't hardcode them.
    return configuredPhaseTables(mapScoreboard(rawPhase), config, splitLeagueTeamIds(rawSplit));
  }

  // One summary read, cached with the header's shootout totals. MatchSummaryData
  // has no aggregate (neither does the reader's summary), but getMatches already
  // holds this summary and the header outranks the scoreboard's evidence. The
  // sides are part of the key: the totals, stats, lineups and other per-side
  // fields are mapped for them, and the public match route passes its query's
  // sides through unchecked. `final` records whether the header itself had
  // finished: a summary read mid-shootout must not resolve a finished match.
  type LoadedSummary = { data: MatchSummaryData; shootout: Shootout | null; final: boolean; editionVerified: boolean };
  async function loadSummary(
    rc: CompetitionSeason, eventId: string, homeId: string, awayId: string, signal?: AbortSignal, verifyEdition = requiresEditionEvidence(rc),
  ): Promise<LoadedSummary> {
    const k = key(rc, `summary:${eventId}:${homeId}:${awayId}`);
    const cached = deps.cache.get(k) as LoadedSummary | undefined;
    if (cached && (!verifyEdition || cached.editionVerified)) return cached;
    signal?.throwIfAborted();
    deps.onSummaryRequest?.(eventId, homeId, awayId);
    const raw = await deps.fetchJson(summaryUrl(slug(rc), eventId), signal
      ? { signal, maxBytes: 4 * 1024 * 1024 } : undefined);
    if (verifyEdition) verifySummaryEdition(raw, rc, eventId, homeId, awayId);
    const info = mapSummaryInfo(raw);
    if (info && !supportsResource(rc.season, 'officials')) info.referee = null;
    const summary: MatchSummaryData = {
      scorers: mapSummaryScorers(raw),
      cards: mapSummaryCards(raw),
      stats: mapSummaryStats(raw, homeId, awayId),
      winProbability: supportsResource(rc.season, 'odds') ? mapWinProbability(raw, homeId, awayId) : null,
      lineups: supportsResource(rc.season, 'participation') ? mapSummaryLineups(raw, homeId, awayId) : null,
      videos: mapSummaryVideos(raw),
      shootoutDetail: mapSummaryShootout(raw, homeId, awayId),
      info,
      form: mapSummaryForm(raw, homeId, awayId),
      commentary: mapSummaryCommentary(raw),
      h2h: mapSummaryH2H(raw),
    };
    const loaded = {
      data: summary,
      shootout: mapSummaryShootoutTotals(raw, eventId, homeId, awayId),
      final: summaryHeaderFinal(raw), editionVerified: verifyEdition,
    };
    deps.cache.set(k, loaded, 12_000);
    return loaded;
  }

  async function getMatchSummary(
    rc: CompetitionSeason, eventId: string, homeId: string, awayId: string, signal?: AbortSignal,
  ): Promise<MatchSummaryData> {
    signal?.throwIfAborted();
    const readSignal = signal && AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
    return (await loadSummary(rc, eventId, homeId, awayId, readSignal)).data;
  }

  async function loadStandings(rc: CompetitionSeason, strict = requiresEditionEvidence(rc), signal?: AbortSignal): Promise<Group[]> {
    const k = key(rc, strict ? 'standings:verified' : 'standings');
    const cachedErr = deps.cache.get(k);
    if (cachedErr instanceof Error) throw cachedErr;
    return readCached(
      k,
      'espn-standings-v1',
      120,
      async () => {
        // Some competitions have no published table at all — ESPN's /standings
        // returns `{}` for the Leagues Cup even for finished seasons. Compute it
        // from results instead of returning nothing.
        const computed = rc.season.computedTables;
        if (computed) return computeTables(rc, computed, sharedRead ? undefined : signal);
        const raw = await deps.fetchJson(
          standingsUrl(slug(rc), strict ? providerYear(rc.season) : undefined),
          strict || (!sharedRead && signal)
            ? { signal: (!sharedRead && signal) || AbortSignal.timeout(15_000), maxBytes: 4 * 1024 * 1024 }
            : undefined,
        );
        let groups: Group[];
        try {
          if (strict) verifyStandingsEdition(raw, rc);
          groups = mapStandings(raw, rc.competition.shortName, !!rc.season.playoffFormat);
        } catch (error) {
          // A rejected table is cached like an accepted one: the standings page
          // and the team and player indexes all read it, and a provider that
          // keeps serving it must not cost an upstream fetch per read.
          if (!(error instanceof EspnEditionError)) deps.cache.set(k, error, 60_000);
          throw error;
        }
        // A conference-split league also races for something league-wide that no
        // provider tabulates — MLS's Supporters' Shield. Merge it here so the view
        // receives it as one more table and needs no special case.
        const overall = rc.season.overallTable;
        if (overall) {
          const merged = computeOverallTable(groups, overall);
          if (merged) groups.push(merged);
        }
        return groups;
      },
      () => sharedRead ? { ttlMs: 120_000, staleMs: 600_000 } : { ttlMs: 60_000 },
      signal,
    );
  }

  // Current roster ages roll over together at midnight UTC, including cached pages.
  const rosterDate = (rc: CompetitionSeason) => rc.season.publication === 'archive' ? undefined : new Date(now()).toISOString().slice(0, 10);
  const pendingSquads = new Map<string, Promise<SquadPlayer[]>>();
  async function loadSquad(rc: CompetitionSeason, teamId: string, asOfDate = rosterDate(rc), signal?: AbortSignal, freshness?: 'refresh'): Promise<SquadPlayer[]> {
    const k = key(rc, `squad:${teamId}:${asOfDate ?? 'archive'}`);
    const cached = deps.cache.get(k) as SquadPlayer[] | undefined;
    const verifyAfter = freshness ? now() - rosterFreshMs(rc) : undefined;
    if (cached && (verifyAfter === undefined || (cached.length && (rosterObservedAt.get(cached) ?? -Infinity) >= verifyAfter))) return cached;
    signal?.throwIfAborted();
    const save = (squad: SquadPlayer[]) => {
      deps.cache.set(k, squad, 300_000);
      return squad;
    };
    // Budgeted fallback reads belong to a single caller's signal and wire budget.
    if (!deps.loadSquad) {
      const read = fetchSquad(rc, teamId, deps.fetchJson, asOfDate, signal);
      return save(await (signal ? abortable(read, signal) : read));
    }
    // A complete edition refresh must observe current memberships. Reusing a
    // stale-while-revalidate squad here would grant it another five minutes.
    const pendingKey = freshness ? k + ':refresh' : k;
    let pending = pendingSquads.get(pendingKey);
    if (!pending) {
      const read = deps.loadSquad(rc, teamId, asOfDate, verifyAfter);
      pending = read.then(save).finally(() => pendingSquads.delete(pendingKey));
      pendingSquads.set(pendingKey, pending);
    }
    return signal ? abortable(pending, signal) : pending;
  }

  async function readEditionTeams(rc: CompetitionSeason, signal?: AbortSignal): Promise<Team[]> {
    let teams: Team[];
    const fromMatches = matchDerivedMembership(rc);
    if (fromMatches) {
      if (!supportsResource(rc.season, 'scores')) throw new Error('Unavailable edition membership');
      const { start, end } = editionBounds(rc.season);
      const day = (ms: number) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
      const range = `${day(start)}-${day(end - 1)}`;
      const raw = await fetchScoreboardWindow(rc, range, deps.fetchJson, signal, 'edition');
      teams = mapScoreboard(raw).flatMap(match => [match.home, match.away])
        .filter(team => !isBracketPlaceholder(team.name, team.crestUrl));
      if (raw.events.length && !teams.length) throw new EspnEditionError('scope_unverified', 'entrants');
    } else {
      try {
        teams = (await loadStandings(rc, true, signal)).flatMap(group => group.standings.map(row => row.team));
      } catch (error) {
        if (!(error instanceof StandingsStatsError)) throw error;
        teams = error.teams;
      }
    }
    const distinct = [...new Map(teams.map(team => [team.id, team])).values()];
    if (distinct.length > MAX_EDITION_TEAMS) throw new Error('Edition membership exceeds team limit');
    const members = fromMatches ? distinct.filter(team => canonicalTeamId(team.id)) : distinct;
    if (distinct.length && !members.length) throw new EspnEditionError('scope_unverified', 'entrants');
    return members;
  }

  async function getEditionTeams(rc: CompetitionSeason, signal?: AbortSignal): Promise<Team[]> {
    const shared = Boolean(deps.cacheEditionTeams && !deps.propagateUnavailable);
    const k = key(rc, shared ? 'edition-teams:shared' : 'edition-teams');
    if (!shared) {
      return deps.cache.load<Team[]>(
        k,
        async () => ({ value: await readEditionTeams(rc, signal), ttlMs: EDITION_TEAMS_TTL }),
        { signal },
      );
    }

    return deps.cache.load<Team[]>(
      k,
      async () => {
        const load = AsyncLocalStorage.bind(async () => {
          const teams = await readEditionTeams(rc, signal);
          signal?.throwIfAborted();
          return { teams, observedAt: now() };
        });
        let pending: ReturnType<typeof load> | undefined;
        const refresh = () => pending ??= load();
        const read = unstable_cache(refresh.bind(null), ['espn-edition-teams-v1', k], { revalidate: EDITION_TEAMS_TTL / 1000 });
        const snapshot = await read().catch(refresh);
        // A stale entrant set could give a transferred player the wrong public slug.
        // Join Next's refresh and keep the original deadline on cross-worker hits.
        const age = now() - snapshot.observedAt;
        const current = pending || age < 0 || age >= EDITION_TEAMS_TTL ? await refresh() : snapshot;
        signal?.throwIfAborted();
        return { value: current.teams, ttlMs: EDITION_TEAMS_TTL - (now() - current.observedAt) };
      },
      { signal },
    );
  }

  type PlayerRead = {
    read: Promise<PlayerProfile | null>; optional: ReturnType<typeof optionalEspnDependencies>;
    controller: AbortController; callers: number; overview: Promise<PlayerOverview>;
  };
  const pendingPlayers = new Map<string, PlayerRead>();
  async function waitForPlayer(pending: PlayerRead, signal: AbortSignal | undefined, joined: boolean,
    onOverview?: (overview: PlayerOverview) => void) {
    pending.callers++;
    // An HTML request may join work started by an API call. Either can finish first.
    const read = onOverview ? Promise.race([pending.read, pending.overview.then(overview => {
      if (!signal?.aborted) onOverview(overview);
      return pending.read;
    })]) : pending.read;
    try { return await (signal ? abortable(read, signal) : read); }
    finally {
      if (--pending.callers === 0 && signal?.aborted) pending.controller.abort(signal.reason);
      if (joined && !signal?.aborted && pending.optional.failure) {
        healthContext().onDependencyFailure?.('espn', pending.optional.failure);
      }
    }
  }
  const store: DataStore = {
    getMatchSummary,
    getEditionTeams,

    async getMatches(rc, range?: string, signal?: AbortSignal): Promise<Match[]> {
      signal?.throwIfAborted();
      const window = range ?? currentWeekRange(new Date(now()));
      // The range is part of the identity of this result. Without it in the
      // key, the first window fetched is served for every later one.
      if (!supportsResource(rc.season, 'summary')) {
        return getFixtures(rc, window, signal);
      }
      const k = key(rc, `matches:${window}`);
      const cached = cachedEspnValue<Match[]>(deps.cache, k);
      if (cached) return cached;
      const optional = optionalEspnDependencies(deps.cache, k);
      const deadline = AbortSignal.timeout(15_000);
      const readSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
      const raw = await fetchScoreboardWindow(rc, window, deps.fetchJson, readSignal);
      const matches = scopedScoreboard(rc, raw);
      const shootoutEligible = scoreboardWinnerFlags(raw, rc.season.playoffFormat);
      // Keep four slots available throughout the read, under one deadline.
      const summaries = await mapConcurrent(matches, 4, async m => {
        readSignal.throwIfAborted();
        try {
          return await loadSummary(rc, m.id, m.home.id, m.away.id, readSignal);
        } catch (error) {
          readSignal.throwIfAborted();
          optional.unavailable(error);
          return { data: emptySummary(), shootout: null, final: false, editionVerified: false };
        }
      });
      readSignal.throwIfAborted();
      matches.forEach((m, i) => {
        const { data, shootout, final } = summaries[i];
        m.scorers = data.scorers;
        m.cards = data.cards;
        m.stats = data.stats;
        m.winProbability = data.winProbability;
        m.shootoutDetail = data.shootoutDetail;
        // The header outranks the scoreboard -- for a finished match only once
        // the header is final too (Go's requireFinal). A series shootout
        // settles advancement while leaving the individual leg result intact.
        if (shootout && (m.state !== 'finished' || final)) {
          m.shootout = shootout;
          if (m.state === 'finished' && shootoutEligible.has(m.id)) {
            m.winnerId = shootoutWinnerId(shootout, m.home.id, m.away.id) ?? shootoutEligible.get(m.id) ?? null;
          }
        }
      });
      optional.cacheValue(matches, 10_000);
      return matches;
    },

    // Scoreboard rows only; the popup requests details on demand.
    getFixtures,

    // The window the live band and the "Now" view read. Same unenriched
    // scoreboard as getFixtures, on its own cache key and a far shorter TTL:
    // the band polls every 30s, and serving it a 120s-old entry would render
    // "67'" beside a two-minute-old scoreline.
    async getLiveWindow(rc, signal): Promise<Match[]> {
      const range = nowWindowRange(new Date(now()));
      return loadWindow(rc, range, 'live', signal);
    },

    // The next fixtures, however far out they are.
    //
    // getMatches deliberately looks only at the current Monday→Sunday week and
    // enriches every match with its full summary. That is right for a live
    // matchday and wrong for a fixture banner: a league whose next match falls
    // next week returns nothing, which is why five of nine competitions showed
    // an empty banner while between them holding 132 scheduled fixtures.
    //
    // This fetches a forward window and does NO summary enrichment — a banner
    // needs kickoff, teams and state, and pulling a summary per match would
    // turn one request into thirty.
    async getUpcoming(rc, limit = 12, signal?: AbortSignal): Promise<Match[]> {
      signal?.throwIfAborted();
      const range = forwardRange(new Date(now()));
      const k = key(rc, `upcoming:${range}`);
      const upcoming = await readCached(
        k,
        'espn-upcoming-v1',
        120,
        async () => {
          const raw = await fetchScoreboardWindow(rc, range, deps.fetchJson, sharedRead ? undefined : signal);
          return scopedScoreboard(rc, raw).filter(m => m.state === 'scheduled').sort(compareUpcomingMatches);
        },
        () => sharedRead ? { ttlMs: 120_000, staleMs: 300_000 } : { ttlMs: 60_000 },
        signal,
      );
      return upcoming.slice(0, limit);
    },

    // A club within one competition. Three payloads fetched in parallel and
    // cached as one.
    //
    // The failure modes are deliberately different. Identity is what the page
    // is, so a failed profile fetch is null and the route 404s. The squad and
    // the schedule are blocks on that page, so a failure there degrades to an
    // empty block -- losing the whole page because the fixture list timed out
    // would be a worse answer than showing the club without it.
    async getTeam(rc, teamId: string): Promise<TeamProfile | null> {
      if (matchDerivedMembership(rc) && !(await getEditionTeams(rc)).some(team => team.id === teamId)) return null;
      const asOfDate = rosterDate(rc);
      const k = key(rc, `team:${teamId}:${asOfDate ?? 'archive'}`);
      const cached = cachedEspnValue<TeamProfile>(deps.cache, k);
      if (cached) return cached;
      const optional = optionalEspnDependencies(deps.cache, k);

      try {
        // Four requests, not three: the schedule endpoint returns played OR
        // upcoming matches depending on `fixture=true`, never both, so a
        // matches-and-results block has to ask twice.
        const [rawProfile, squad, rawResults, rawFixtures] = await Promise.all([
          deps.fetchJson(teamUrl(slug(rc), teamId)),
          supportsResource(rc.season, 'squad') ? loadSquad(rc, teamId, asOfDate).catch(optional.unavailable) : [],
          supportsResource(rc.season, 'scores') ? deps.fetchJson(teamScheduleUrl(slug(rc), teamId, false, rc.season)).catch(optional.unavailable) : null,
          supportsResource(rc.season, 'scores') ? deps.fetchJson(teamScheduleUrl(slug(rc), teamId, true, rc.season)).catch(optional.unavailable) : null,
        ]);

        const base = mapTeamProfile(rawProfile);
        if (!base || base.team.id !== teamId) return null;
        const results = mapScopedTeamSchedule(rawResults, rc, teamId);
        const upcoming = mapScopedTeamSchedule(rawFixtures, rc, teamId);
        if (!optional.failure && supportsResource(rc.season, 'scores') && (!results.available || !upcoming.available)) {
          optional.unavailable(new EspnEditionError('partial', 'team schedule'));
        }

        const strict = requiresEditionEvidence(rc);
        // The undated team endpoint can return a different competition's rank
        // (Haiti's Nations League rank on its World Cup page), or a league-wide
        // rank instead of the team's conference. Use the edition's own table.
        const tableSupported = supportsResource(rc.season, 'standings');
        const needsTable = strict || rc.competition.kind === 'national' || rc.season.computedTables || rc.season.overallTable;
        const tables = tableSupported && needsTable ? await loadStandings(rc, true).catch(optional.unavailable) : null;
        const profile: TeamProfile = {
          ...base,
          ...((!tableSupported || needsTable) && teamStandingFromTables(tables ?? [], teamId, rc.competition.name)),
          squad: squad ?? [],
          schedule: uniqueTeamMatches([...results.matches, ...upcoming.matches]).reverse(),
          scheduleAvailability: {
            results: results.available ? 'available' : 'unavailable',
            upcoming: upcoming.available ? 'available' : 'unavailable',
          },
        };
        if (squad !== null && (!strict || !supportsResource(rc.season, 'scores') || (results.available && upcoming.available))) {
          optional.cacheValue(profile, 120_000);
        }
        return profile;
      } catch (error) {
        if (deps.propagateUnavailable && !(error instanceof ReaderFailure && error.status === 404)) throw error;
        return optional.unavailable(error);
      }
    },

    // Roster only -- one request, for callers that need players but not the
    // profile or schedule (the player index reads every club in a
    // competition, so the 4-request getTeam would quadruple its cold cost).
    async getSquad(rc, teamId: string, freshness?: 'refresh'): Promise<SquadPlayer[]> {
      if (matchDerivedMembership(rc) && !(await getEditionTeams(rc)).some(team => team.id === teamId)) return [];
      try {
        const squad = await loadSquad(rc, teamId, rosterDate(rc), undefined, freshness);
        if (freshness && rc.season.publication !== 'archive' && squad.length === 0) throw new EspnEditionError('partial', 'roster');
        return squad;
      } catch (error) {
        if (freshness) {
          healthContext().onDependencyFailure?.('espn', dependencyFault(error));
          throw error;
        }
        if (deps.propagateUnavailable || rc.season.publication === 'archive') throw error;
        healthContext().onDependencyFailure?.('espn', dependencyFault(error));
        return [];
      }
    },

    async getPlayer(rc, athleteId, rosterTeamId, signal, onOverview): Promise<PlayerProfile | null> {
      signal?.throwIfAborted();
      const asOfDate = rosterDate(rc);
      const profileKey = key(rc, `player:${athleteId}:${rosterTeamId ?? ''}`);
      const k = `${profileKey}:${asOfDate ?? 'archive'}`;
      const cached = cachedEspnValue<PlayerProfile>(deps.cache, k);
      if (cached) return cached;
      const pending = pendingPlayers.get(k);
      if (pending && !pending.controller.signal.aborted) return waitForPlayer(pending, signal, true, onOverview);
      const optional = optionalEspnDependencies(deps.cache, k);
      const archive = rc.season.publication === 'archive';
      const rosterSupported = supportsResource(rc.season, 'teams') && supportsResource(rc.season, 'squad');
      const participation = supportsResource(rc.season, 'participation');
      const career = supportsResource(rc.season, 'career');
      const controller = new AbortController();
      const budgets = [AbortSignal.timeout(4_000), controller.signal];
      if (signal && deps.propagateUnavailable) budgets.push(signal);
      const deadline = AbortSignal.any(budgets);
      const bounded = (ms: number) => AbortSignal.any([deadline, AbortSignal.timeout(ms)]);
      let overview: Promise<unknown> | undefined;
      const loadOverview = () => overview ??= deps.fetchJson(athleteOverviewUrl(slug(rc), athleteId), {
        signal: bounded(1_500), maxBytes: 1024 * 1024,
      }).catch(optional.unavailable);
      let profileRequest: Promise<unknown> | undefined;
      const loadIdentity = () => profileRequest ??= deps.fetchJson(athleteUrl(slug(rc), athleteId), {
        signal: bounded(2_000), maxBytes: 1024 * 1024,
      });
      async function findMembership() {
        if (!rosterSupported) return null;
        // Slug requests already know the team. Direct current-profile reads
        // narrow the lookup to the overview’s league-qualified team candidates.
        let candidates = rosterTeamId ? [rosterTeamId] : undefined;
        if (!candidates && !archive) {
          const [raw, overview] = await Promise.all([loadIdentity().catch(optional.unavailable), loadOverview()]);
          const identity = mapAthleteProfile(raw);
          candidates = overviewRosterTeams(overview, rc);
          if (identity?.id === athleteId && identity.team?.id && !candidates.includes(identity.team.id)) candidates.push(identity.team.id);
        }
        if (candidates && (candidates.length === 0 || candidates.length > 4)) return null;
        const signal = archive ? undefined : bounded(2_000);
        const teams = await getEditionTeams(rc, signal);
        for (const team of teams) {
          if (candidates && !candidates.includes(team.id)) continue;
          signal?.throwIfAborted();
          const squad = await loadSquad(rc, team.id, asOfDate, signal).catch(error => {
            if (!missingArchiveRoster(rc, error)) throw error;
            healthContext().onDependencyFailure?.('espn', dependencyFault(error));
            return [];
          });
          const player = squad.find(row => row.id === athleteId);
          if (player) return { team, player };
        }
        return null;
      }
      // The profile's team, shirt and totals must belong to this edition.
      // Even current national-team URLs return the athlete's domestic club.
      if (archive) {
        const membership = await findMembership();
        if (!membership) return null;
        if (participation || career) healthContext().onDependencyFailure?.('espn', { code: 'partial' });
        return archiveRosterProfile(rc, membership.team, membership.player);
      }
      const ready = Promise.withResolvers<PlayerOverview>();
      async function readCurrentProfile() {
        deadline.throwIfAborted();
        const roster = findMembership().catch(optional.unavailable);
        // Start optional reads alongside identity. They never decide whether a
        // player with verified identity and tournament membership exists.
        let header: PlayerOverview | undefined;
        try {
          const bio = career ? deps.fetchJson(athleteBioUrl(slug(rc), athleteId), {
            signal: bounded(2_000), maxBytes: 1024 * 1024,
          }).catch(optional.unavailable) : null;
          const logRead = participation ? loadPlayerGameLog(rc, athleteId, deps.fetchJson, roster.then(member => member && {
            teamId: member.team.id, appearances: member.player.stats?.appearances ?? null }), async (scope, event, home, away, signal) =>
            (await loadSummary(scope, event, home, away, signal, true)).data, bounded(3_000), deps.cache).catch(optional.unavailable) : [];
          const [membership, rawProfile] = await Promise.all([roster, loadIdentity().catch(async error => {
            if (!await roster) throw error;
            return optional.unavailable(error);
          })]);
          const identity = mapAthleteProfile(rawProfile);
          if (identity && identity.id !== athleteId) throw new EspnEditionError('scope_mismatch', 'athlete');
          if (!identity) {
            optional.unavailable(new EspnEditionError('partial', 'athlete'));
            if (!membership) {
              await Promise.all([bio, logRead]);
              return null;
            }
          }
          const player = membership?.player;
          if (rosterSupported && !membership) optional.unavailable(new EspnEditionError('partial', 'player membership'));
          header = {
            id: athleteId, name: player?.name ?? identity!.name,
            age: player?.age ?? identity?.age ?? null, nationality: player?.nationality ?? identity?.nationality ?? null,
            flagUrl: identity?.flagUrl ?? null, headshotUrl: player?.headshotUrl ?? identity?.headshotUrl ?? null,
            team: membership?.team ?? null, jersey: player?.jersey?.toString() ?? null, position: player?.position ?? identity?.position ?? '',
            seasonLabel: `${rc.season.label} ${rc.competition.shortName} Stats`,
            totals: profileTotals(player?.stats ?? null, player?.position ?? ''),
          };
          if (membership && !deps.propagateUnavailable) ready.resolve(header);
          const [rawBio, log] = await Promise.all([bio, logRead]);
          // Keep verified recent appearances if the full edition index is unavailable.
          const gameLog = log ?? mapScopedAthleteOverview(await loadOverview(), rc);
          if (participation && log && player?.stats?.appearances != null && gameLog.length < Math.min(5, player.stats.appearances)) {
            optional.unavailable(new EspnEditionError('partial', 'player log'));
          }
          if (career && !completeAthleteBio(rawBio)) optional.unavailable(new EspnEditionError('partial', 'career'));
          const profile: PlayerProfile = {
            ...header, gameLogLabel: gameLog.length ? 'Last 5 Matches' : '', gameLog,
            career: rawBio ? mapAthleteBio(rawBio).map(websiteCareer) : [],
          };
          if (!controller.signal.aborted) optional.cacheValue(profile, PLAYER_PROFILE_TTL);
          return profile;
        } catch (error) {
          controller.abort();
          if (deps.propagateUnavailable && !(error instanceof ReaderFailure && error.status === 404)) throw error;
          optional.unavailable(error);
          return header?.team && !deps.propagateUnavailable ? { ...header, gameLogLabel: '', gameLog: [], career: [] } : null;
        }
      }
      // A sampled or fallback attempt owns its wire budget and cancellation.
      if (deps.propagateUnavailable) return readCurrentProfile();
      const shared = deps.cacheProfiles && rosterSupported && asOfDate && rosterTeamId &&
        rc.season.id === rc.competition.currentSeasonId && providerReference(athleteId) && providerReference(rosterTeamId);
      const profile = shared ? cachedCurrentPlayer(`${profileKey}:${career}:${participation}`, asOfDate, rosterTeamId, now,
        readCurrentProfile, () => !deadline.aborted && !optional.failure) : readCurrentProfile();
      const read = profile.finally(() => {
        if (pendingPlayers.get(k)?.controller === controller) pendingPlayers.delete(k);
      });
      const active = { read, optional, controller, callers: 0, overview: ready.promise };
      pendingPlayers.set(k, active);
      return waitForPlayer(active, signal, false, onOverview);
    },

    getStandings: (rc) => loadStandings(rc),

    async getBracket(rc): Promise<BracketRound[]> {
      const k = key(rc, 'bracket');
      return readCached(
        k,
        'espn-bracket-v1',
        rc.season.concluded || rc.season.publication === 'archive' ? 3600 : 15,
        async () => {
          const raw = rc.season.bracketDatesRange
            ? await fetchScoreboardWindow(rc, rc.season.bracketDatesRange, deps.fetchJson, undefined, 184)
            : await deps.fetchJson(scoreboardUrl(slug(rc)), {
              signal: AbortSignal.timeout(15_000), maxBytes: 4 * 1024 * 1024,
            });
          if (!rc.season.bracketDatesRange && requiresEditionEvidence(rc)) verifyUndatedScoreboard(raw, rc);
          let groups: Group[] = [];
          if (rc.season.playoffFormat && supportsResource(rc.season, 'standings')) {
            try {
              groups = rc.season.playoffFormat === 'liga-mx-apertura' ? await loadStandings(rc, true) : await store.getStandings(rc);
            } catch (error) {
              // Published matches stand on their own. A projection requires the table.
              const published = mapBracket(raw, rc.season.playoffFormat);
              if (published.length) {
                healthContext().onDependencyFailure?.('espn', dependencyFault(error));
                return published;
              }
              throw error;
            }
          }
          return mapBracket(raw, rc.season.playoffFormat, groups);
        },
        (rounds) => {
          const settled = isSettledBracket(rc, rounds, now());
          if (!sharedRead) return { ttlMs: settled ? SETTLED_ORIGIN_TTL_MS : 8_000 };
          return settled
            ? { ttlMs: 3_600_000, staleMs: 3_600_000 }
            : { ttlMs: 15_000, staleMs: 45_000 };
        },
      );
    },

    getLeaders: loadLeaders,

    async getNews(rc, attributedOnly = false): Promise<NewsArticle[]> {
      const k = key(rc, attributedOnly ? 'news:attributed' : 'news');
      return readCached(
        k,
        'espn-news-v1',
        180,
        async () => {
          const raw = await deps.fetchJson(newsUrl(slug(rc)));
          return requiresEditionEvidence(rc) || attributedOnly
            ? mapAttributedNews(raw, rc.competition.espnLeagueId, rc.competition.espnSlug) : mapNews(raw);
        },
        () => sharedRead ? { ttlMs: 180_000, staleMs: 600_000 } : { ttlMs: 90_000 },
      );
    },
  };
  return withEditionResources(store);
}

const espnCache = new TtlCache<unknown>();
// Keep the selected player's full mapped roster available to a fresh worker
// after another worker built the edition's compact identity projection.
async function readEspnSquad(competitionId: string, seasonId: string, teamId: string, asOfDate: string | undefined) {
  const rc = resolveSeason(competitionId, seasonId);
  if (!rc) throw new Error('Unknown roster edition');
  const squad = await fetchSquad(rc, teamId, boundedFetchJson, asOfDate);
  return { squad, observedAt: Date.now() };
}
// Next includes callback.toString() in its cache key. A bound function has a
// stable native representation in independently minified page and API bundles.
async function loadEspnSquad(rc: CompetitionSeason, teamId: string, asOfDate: string | undefined, verifyAfter?: number) {
  const args = [rc.competition.id, rc.season.id, teamId, asOfDate] as const;
  const archive = rc.season.publication === 'archive';
  const requirePlayers = verifyAfter !== undefined && !archive;
  let updating: ReturnType<typeof readEspnSquad> | undefined;
  const refresh = (...params: typeof args) => updating ??= readEspnSquad(...params).then(result => {
    if (requirePlayers && !result.squad.length) throw new EspnEditionError('partial', 'roster');
    return result;
  });
  const read = unstable_cache(refresh.bind(null), [archive ? 'espn-archive-squad-v1' : 'espn-squad-v6'], { revalidate: rosterFreshMs(rc) / 1000 });
  let result = await read(...args);
  if (verifyAfter !== undefined && (result.observedAt < verifyAfter || (requirePlayers && !result.squad.length))) {
    result = await refresh(...args);
  }
  rosterObservedAt.set(result.squad, result.observedAt);
  return result.squad;
}
export const espnDataStore = createDataStore({ fetchJson: boundedFetchJson, cache: espnCache, loadSquad: loadEspnSquad, cacheProfiles: true, cacheEditionTeams: true, cacheSharedData: true });
espnIndexSources.add(espnDataStore);
export const dataStore: DataStore = configuredDataStore({
  espn: espnDataStore,
  env: process.env,
  onFallback: reason => trackReaderFallback(reason),
  fallback: ({ signal, budget }) => createDataStore({
    propagateUnavailable: true,
    cache: espnCache,
    fetchJson: async (url, options) => (await budget.json(url, options
      ? AbortSignal.any([signal, options.signal]) : signal, 'espn', options?.maxBytes)).body,
  }),
});
