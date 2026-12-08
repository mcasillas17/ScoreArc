import type { Translator } from '@/i18n/translate';
import type { Competition } from './competitions';

/**
 * The league labels ESPN prints in a team's "1st in <label>" sentence where the
 * site names the competition differently, by competition id.
 *
 * This is an allow-list on purpose. A standing's `competition` is only
 * sometimes a league name: for national teams, computed tables and
 * overall-table seasons it is the group or conference ("Group A", "Eastern
 * Conference"), and printing the competition's name there states a rank the
 * team does not hold ("1st in Men's World Cup"). Only a label listed here for
 * the page's own competition is a league name; anything else is a table name
 * and is left exactly as the provider or reader gave it.
 */
const PROVIDER_LEAGUE_LABELS: Readonly<Record<string, readonly string[]>> = {
  'premier-league': ['English Premier League'],
  laliga: ['Spanish LALIGA'],
  'serie-a': ['Italian Serie A'],
  bundesliga: ['German Bundesliga'],
  'ligue-1': ['French Ligue 1'],
  'super-league-greece': ['Greek Super League'],
  'liga-mx': ['Mexican Liga BBVA MX', 'Liga BBVA MX'],
  'liga-mx-femenil': ['Mexican Liga BBVA MX Femenil', 'Mexican Liga BBVA Femenil'],
  wsl: ["English Women's Super League"],
};

const key = (label: string) => label.trim().toLowerCase();

const GROUP_LABEL = /^group\s+(.+)$/i;
const LEAGUE_GROUP_LABEL = /^league\s+([a-z0-9]+),\s*group\s+(.+)$/i;

/** The competition's own display name for a raw provider league label, else the label unchanged. */
export function standingCompetitionLabel(
  label: string,
  competition: Pick<Competition, 'id' | 'name'>,
): string {
  const aliases = PROVIDER_LEAGUE_LABELS[competition.id];
  return aliases?.some((alias) => key(alias) === key(label)) ? competition.name : label;
}

/** Localizes known English group and conference table names from ESPN/reader into the active locale. */
export function localizeStandingTable(label: string, t: Translator): string {
  const trimmed = label.trim();
  const normalized = trimmed.toLowerCase();
  if (normalized === 'eastern conference') return t('standing.easternConference');
  if (normalized === 'western conference') return t('standing.westernConference');
  const leagueGroup = LEAGUE_GROUP_LABEL.exec(trimmed);
  if (leagueGroup) return t('standing.leagueGroup', leagueGroup[1], leagueGroup[2].trim());
  const group = GROUP_LABEL.exec(trimmed);
  if (group) return t('group.name', group[1].trim());
  return label;
}
