import { mapConcurrent, type ConcurrencyPool } from './mapConcurrent';
import { ReaderFailure } from './readerTransport';
import type { Locale } from '@/i18n/config';
import { type Competition, type CompetitionSeason, resolveSeason, supportsResource } from '@/server/data/competitions';
import { dataStore, type DataStore } from '@/server/data/store';
import { isReaderOperationStore, isSelectedDataStore, runDataOperation } from '@/server/data/sourceSelection';
import { competitionLabel, type LiveEntry } from '@/server/data/liveFeed';
import { prioritiseBy } from '@/server/data/matchPriority';
import { chooseWhatsOn, whatsOnHeadline } from '@/lib/digest';

/** How many match cards the digest shows. A digest is a glance; the nav is the
 *  way into a competition's full list. This is also the whole page's match
 *  budget — no match may appear twice on it.
 *
 *  The grid is two columns and a lead card spans both. One lead takes five
 *  cards (1 + 2 pairs); two live leads take six (2 + 2 pairs). Any other count
 *  leaves a lone card in a half-empty row. */
const WHATS_ON_SHOWN_ONE_LEAD = 5;
const WHATS_ON_SHOWN_TWO_LEADS = 6;
/** The switcher shows the top five for whichever competition is selected. */
const SCORERS_PER_BOARD = 5;

/** One match, once. Two competitions can carry the same provider event id (a
 *  club plays in a league and a cup), and the same match rendered twice is the
 *  defect this page was redesigned to remove.
 *
 *  This runs BEFORE the entries are bucketed, not after. Deduping the pool
 *  afterwards left the heading counting the raw entries: "4 matches live right
 *  now" above three cards. */
function dedupeByMatch(entries: LiveEntry[]): LiveEntry[] {
  const seen = new Set<string>();
  return entries.filter((e) => {
    if (seen.has(e.match.id)) return false;
    seen.add(e.match.id);
    return true;
  });
}

type Coverage = 'complete' | 'partial' | 'unavailable';

function readSection<T, R>(
  source: DataStore, seasons: CompetitionSeason[], limit: number,
  read: (rc: CompetitionSeason) => Promise<T>, present: (rows: T[], coverage: Coverage) => R,
  pool?: ConcurrencyPool,
) {
  const completed = new Map<CompetitionSeason, T>();
  function snapshot() {
    const rows = seasons.filter(rc => completed.has(rc)).map(rc => completed.get(rc)!);
    const coverage = rows.length === seasons.length ? 'complete' : rows.length ? 'partial' : 'unavailable';
    return present(rows, coverage);
  }
  const ready = mapConcurrent(seasons, limit, async rc => {
    try {
      completed.set(rc, await read(rc));
    } catch (error) {
      if (isReaderOperationStore(source) && error instanceof ReaderFailure && error.fallback) throw error;
    }
  }, pool).then(snapshot);
  return { ready, snapshot };
}

export function loadDigestSports(ongoing: Competition[], now: Date, locale: Locale, store = dataStore, pool?: ConcurrencyPool) {
  const seasons = ongoing.map(comp => resolveSeason(comp.id)!);
  function read(source: DataStore) {
    // When sharing a 4-slot pool with news, keep each section capped below 4 so
    // matches, scorers and news all stream concurrently, while letting any
    // remaining section absorb idle slots as soon as faster sections finish.
    const matchLimit = pool ? 3 : 2;
    const boardLimit = pool ? 2 : 1;
    const matches = readSection(source, seasons.filter(rc => supportsResource(rc.season, 'scores')), matchLimit, async rc => {
      const competition = competitionLabel(rc.competition, rc.season.id, rc.season);
      return (await source.getLiveWindow(rc)).map(match => ({ competition, match }));
    }, (rows, coverage) => ({ ...digestMatches(rows.flat(), now, locale), coverage }), pool);
    const boards = readSection(source, seasons.filter(rc => supportsResource(rc.season, 'leaders')), boardLimit, async rc => ({
      competition: competitionLabel(rc.competition, rc.season.id),
      seasonLabel: rc.season.label,
      hasPlayers: supportsResource(rc.season, 'players'),
      leaders: (await source.getLeaders(rc)).scorers.slice(0, SCORERS_PER_BOARD),
    }), (rows, coverage) => ({ rows: rows.filter(row => row.leaders.length > 0), coverage }), pool);
    return { matches, boards };
  }

  if (!isSelectedDataStore(store)) {
    const { matches, boards } = read(store);
    return {
      matches: matches.ready,
      boards: Promise.all([boards.ready, matches.ready.catch(() => undefined)])
        .then(([b, m]) => leadWithActive(b, m?.active ?? [])),
    };
  }
  // Keep only the current attempt's observations. On deadline an unfinished
  // window or leaderboard cannot erase rows already received on that source.
  let current: ReturnType<typeof read> | undefined;
  const attempt = runDataOperation(store, async source => {
    current = read(source);
    return Promise.all([current.matches.ready, current.boards.ready] as const);
  }, undefined, 3); // News streams independently on the fourth wire slot.
  const matches = attempt.then(([matches]) => matches, () => current?.matches.snapshot()
    ?? { ...digestMatches([], now, locale), coverage: 'unavailable' as const });
  const boards = attempt.then(([, boards]) => boards, () => current?.boards.snapshot()
    ?? { rows: [], coverage: 'unavailable' as const });
  return { matches, boards: Promise.all([boards, matches]).then(([b, m]) => leadWithActive(b, m.active)) };
}

/** The scorer card opens on its first board, so the competitions with a match
 *  in the digest's pool lead it. Quiet competitions follow in registry order —
 *  the sort is stable and they share a rank. The order is only known once the
 *  matches have settled, so the scorers settle after them rather than racing. */
function leadWithActive<R extends { competition: { id: string } }, B extends { rows: R[] }>(boards: B, active: string[]): B {
  const rank = new Map(active.map((id, i) => [id, i]));
  const rankOf = (row: R) => rank.get(row.competition.id) ?? active.length;
  return { ...boards, rows: [...boards.rows].sort((a, b) => rankOf(a) - rankOf(b)) };
}

/** Where "+N more matches" leads. One competition's overflow opens that
 *  competition's match list; overflow spanning several would hide all but one
 *  of them behind a single competition's list, so it opens the competitions
 *  index instead (the page adds the locale and the active category filter). */
export const OVERFLOW_ACROSS_COMPETITIONS_HREF = '/competitions';

function overflowHref(overflow: LiveEntry[], locale: Locale): string | null {
  const first = overflow[0]?.competition;
  if (!first) return null;
  if (overflow.some((e) => e.competition.id !== first.id)) return OVERFLOW_ACROSS_COMPETITIONS_HREF;
  return `/${locale}/c/${first.id}/${first.seasonId}/matches`;
}

function digestMatches(rows: LiveEntry[], now: Date, locale: Locale) {
  const entries = dedupeByMatch(rows);
  const buckets = prioritiseBy(entries, (e) => e.match, now);
  // A duration, not a wall clock: the difference between two instants means
  // the same thing to every reader, so unlike "Thursday 8pm" it is safe to
  // format on a server running UTC. `upcoming` is sorted by kickoff, so its
  // head is the nearest across every competition, not whichever feed answered
  // first.
  const msUntilKickoff = (e: LiveEntry) => new Date(e.match.kickoff).getTime() - now.getTime();
  const msToNext = buckets.upcoming.length > 0 ? msUntilKickoff(buckets.upcoming[0]) : null;
  const { mode, pool } = chooseWhatsOn(buckets, msUntilKickoff);
  // Mirrors DigestMatches' isLead: a second card leads only beside a live first.
  const twoLeads = pool.length >= 2 && pool[0].match.state === 'live' && pool[1].match.state === 'live';
  const shown = pool.slice(0, twoLeads ? WHATS_ON_SHOWN_TWO_LEADS : WHATS_ON_SHOWN_ONE_LEAD);
  // The count the heading quotes is the number of cards below it.
  const headline = whatsOnHeadline(mode, shown.length, msToNext, locale);
  // `shown` is the head of `pool`, so the competitions on the cards come first.
  const active = [...new Set(pool.map((e) => e.competition.id))];
  const overflow = pool.slice(shown.length);
  const overflowCount = overflow.length;
  const moreHref = overflowHref(overflow, locale);

  return { headline, shown, active, overflowCount, moreHref };
}
