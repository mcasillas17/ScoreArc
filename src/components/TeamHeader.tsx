import type { CSSProperties } from 'react';
import type { TeamProfile } from '@/server/data/types';
import type { Competition, TeamStyle } from '@/server/data/competitions';
import { localizeStandingTable, standingCompetitionLabel } from '@/server/data/standingCompetition';
import type { Locale } from '@/i18n/config';
import { getTranslator, type Translator } from '@/i18n/translate';
import TeamBadge from './TeamBadge';
import FollowTeamButton from './FollowTeamButton';
import type { TeamFollow } from '@/lib/teamFollows';

export type TeamHeaderProfile = Pick<
  TeamProfile,
  | 'team'
  | 'location'
  | 'color'
  | 'altColor'
  | 'record'
  | 'standing'
  | 'standingSummary'
>;

/**
 * Minimum WCAG 2.1 contrast ratio against --bg (#0a0d0c) required for a club's
 * own colour to replace the competition accent on text elements like `.tm-pts`.
 *
 * A simple Rec. 601 luma floor (0.18) previously let saturated reds such as
 * `#ef0107` through at ~4.35:1, failing WCAG AA (4.5:1) on body-sized text.
 */
const MIN_CONTRAST_RATIO = 4.5;
// Relative luminance of --bg (#0a0d0c).
const BG_RELATIVE_LUMINANCE = 0.00334;

function linearChannel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function contrastOnDarkBg(hex: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const int = parseInt(m[1], 16);
  const r = linearChannel((int >> 16) & 255);
  const g = linearChannel((int >> 8) & 255);
  const b = linearChannel(int & 255);
  const relLum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (relLum + 0.05) / (BG_RELATIVE_LUMINANCE + 0.05);
}

/**
 * A club colour usable as an accent, or null to keep the competition's.
 *
 * Returning null rather than a darkened variant is deliberate: a low-contrast
 * header fails accessibility, and silently shifting a club's hue makes the
 * page claim a brand the club does not have.
 */
function usableAccent(color: string | null, altColor: string | null): string | null {
  for (const candidate of [color, altColor]) {
    if (!candidate) continue;
    const ratio = contrastOnDarkBg(candidate);
    if (ratio !== null && ratio >= MIN_CONTRAST_RATIO) return candidate;
  }
  return null;
}

const WDL_RECORD = /^(\d+)-(\d+)-(\d+)$/;

/** ESPN's "9-6-2" is wins-draws-losses but says so nowhere; label it. Any other
 *  provider text passes through untouched. */
function recordText(summary: string, t: Translator): string {
  const match = WDL_RECORD.exec(summary);
  return match ? t('team.recordWdl', match[1], match[2], match[3]) : summary;
}

export default function TeamHeader(
  {
    profile,
    teamStyle,
    locale,
    follow,
    competition,
  }: {
    profile: TeamHeaderProfile;
    teamStyle: TeamStyle;
    locale: Locale;
    follow?: TeamFollow;
    /** Lets ESPN's raw league label ("Mexican Liga BBVA MX") read as the site's name for it. Group
     *  and conference names are never rewritten. */
    competition?: Pick<Competition, 'id' | 'name'>;
  },
) {
  const t = getTranslator(locale);
  const accent = usableAccent(profile.color, profile.altColor);
  // Only override when the club's colour is readable; otherwise inherit the
  // competition accent already injected on the layout.
  const style = accent
    ? ({ ['--accent' as string]: accent, ['--accent-bright' as string]: accent } as CSSProperties)
    : undefined;

  return (
    <header className="tm-head" style={style}>
      <div className="tm-crest">
        <TeamBadge team={profile.team} size={64} style={teamStyle} />
      </div>
      <div className="tm-id">
        <h1 className="tm-name">{profile.team.name}</h1>
        {/* ESPN often sets location to the club name itself ("América"),
            and printing it under the name reads as a rendering bug. */}
        {profile.location && profile.location !== profile.team.name && (
          <p className="tm-loc">{profile.location}</p>
        )}
        <div className="tm-meta">
          {profile.record && (
            <span className="tm-record">
              <span className="tm-record-label">
                {t('team.record')}
              </span>
              <strong>{recordText(profile.record.summary, t)}</strong>
              {profile.record.points !== null && (
                <span className="tm-pts">
                  {profile.record.points}{' '}
                  {t('team.pointsAbbreviation')}
                </span>
              )}
            </span>
          )}
          {profile.standingSummary && (
            <span className="tm-standing">
              {profile.standing
                ? t(
                    'team.standingIn',
                    profile.standing.rank,
                    localizeStandingTable(
                      competition
                        ? standingCompetitionLabel(profile.standing.competition, competition)
                        : profile.standing.competition,
                      t,
                    ),
                  )
                : profile.standingSummary}
            </span>
          )}
        </div>
      </div>
      {follow && <FollowTeamButton {...follow} />}
    </header>
  );
}
