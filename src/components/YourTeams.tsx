'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from '@/i18n/I18nProvider';
import { teamFollowHref, unfollowTeam, useTeamFollows } from '@/lib/teamFollows';
import { TeamFollowsNotice } from './FollowTeamButton';
import { getCompetition, inView, type View } from '@/server/data/competitions';

export default function YourTeams({ view = 'all' }: { view?: View }) {
  const locale = useLocale();
  const t = useTranslations();
  const { teams: followed, notice } = useTeamFollows();
  // The view changes what is shown, never what is followed: All brings the
  // rest back.
  const teams = followed.filter((team) => {
    const competition = getCompetition(team.competitionId);
    return view === 'all' || (competition && inView(competition, view));
  });
  // Following no one is one quiet line with a direct way into team discovery.
  if (teams.length === 0) {
    return (
      <div className="your-teams your-teams--empty">
        <p>
          {t('follows.empty')}{' '}
          <Link className="your-teams-cta" href={`/${locale}/teams`} prefetch={false}>
            {t('teams.title')} →
          </Link>
        </p>
        <TeamFollowsNotice notice={notice} />
      </div>
    );
  }
  return (
    <section className="your-teams" aria-labelledby="your-teams-title">
      <h2 id="your-teams-title">{t('follows.title')}</h2>
      {(notice === null || notice === 'limit') && <p>{t('follows.local')}</p>}
      <ul className="your-teams-list">
        {teams.map((team) => {
          const sharedName = teams.some(other => other.name === team.name && other.teamId !== team.teamId);
          const competition = sharedName && getCompetition(team.competitionId);
          const label = competition ? `${team.name} · ${competition.shortName}` : team.name;
          return (
            <li className="your-teams-item" key={team.teamId}>
              <Link data-ux-action="followed-team-open" href={teamFollowHref(team, locale)} prefetch={false}>{label}</Link>
              <button
                className="your-teams-remove"
                type="button"
                aria-label={t('follows.removeTeam', label)}
                data-ux-action="team-unfollow" onClick={() => unfollowTeam(team.teamId)}
              >
                <span aria-hidden="true">×</span>
              </button>
            </li>
          );
        })}
      </ul>
      <TeamFollowsNotice notice={notice} />
    </section>
  );
}
