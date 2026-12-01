import { supportsResource, type CompetitionSeason } from './competitions';
import type { BracketRound, Match } from './types';

export const SETTLED_ORIGIN_TTL_MS = 5 * 60_000;
const CORRECTION_WINDOW_MS = 2 * 86_400_000;

export function isSettledMatchRange(
  range: string, matches: Pick<Match, 'state' | 'homeScore' | 'awayScore'>[], now: number,
): boolean {
  // Allow two full UTC days after the last date for provider corrections.
  const cutoff = new Date(now - CORRECTION_WINDOW_MS).toISOString().slice(0, 10).replaceAll('-', '');
  return range.slice(9) < cutoff && matches.length > 0 &&
    matches.every(m => m.state === 'finished' && m.homeScore !== null && m.awayScore !== null);
}

export function isSettledBracket(rc: CompetitionSeason, rounds: BracketRound[], now: number): boolean {
  const season = rc.season;
  if (!(season.concluded || season.publication === 'archive') || !season.bracketDatesRange) return false;
  // Projected brackets can return partial rounds when the optional standings read fails.
  if (season.playoffFormat && supportsResource(season, 'standings')) return false;
  return rounds.some(r => r.slug === 'final' && r.matches.some(m => m.winnerId !== null)) &&
    isSettledMatchRange(season.bracketDatesRange, rounds.flatMap(r => r.matches), now);
}
