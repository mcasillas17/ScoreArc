'use client';

import { supportsResource, type CompetitionSeason } from '@/server/data/competitions';
import type { BannerFeed } from '@/server/data/banner';
import MatchWheel from './MatchWheel';
import { useLocale, useTranslations } from '@/i18n/I18nProvider';

// The fixture band that leads a competition's landing page — the bracket for a
// cup, the standings for a league. Callers decide whether to render it at all
// (see getBannerFeed), because one of them falls back to a different band
// entirely when there are no published fixtures.
export default function UpcomingBanner({ feed, rc }: { feed: BannerFeed; rc: CompetitionSeason }) {
  const locale = useLocale();
  const t = useTranslations();
  // "Upcoming" is only honest while every match this week is still to come; once
  // any has kicked off or finished the band is just the week.
  const weekHeading = feed.matches.some((m) => m.state !== 'scheduled') ? 'upcoming.thisWeekMixed' : 'upcoming.thisWeek';
  return (
    <section id="live">
      <h2 className="section-label">
        {feed.weekOnly ? t(weekHeading) : t('upcoming.nextUp')}
      </h2>
      <MatchWheel
        hasSummary={supportsResource(rc.season, 'summary')}
        teamBase={supportsResource(rc.season, 'teams') ? `/${locale}/c/${rc.competition.id}/${rc.season.id}/team` : undefined}
        playerBase={supportsResource(rc.season, 'players') ? `/${locale}/c/${rc.competition.id}/${rc.season.id}/player` : undefined}
        initialMatches={feed.matches}
        apiBase={`/api/${rc.competition.id}/${rc.season.id}`}
        teamStyle={rc.competition.teamStyle}
        weekOnly={feed.weekOnly}
      />
    </section>
  );
}
