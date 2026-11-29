import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isLocale } from '@/i18n/config';
import { supportsResource } from '@/server/data/competitions';
import { resolveResource } from '@/server/data/editionResources';
import { dataStore } from '@/server/data/store';
import {
  monthRange,
  nowWindowRange,
  seasonInitialMonth,
  seasonMonthBounds,
} from '@/server/data/dateRange';
import { matchPriority } from '@/server/data/matchPriority';
import type { Match } from '@/server/data/types';
import { trackAPIRequestFailure } from '@/lib/telemetry/server';
import { firstSearchParam } from '@/lib/searchParams';
import MatchCalendar from '@/components/MatchCalendar';
import MatchesNow from '@/components/MatchesNow';
import SiteFooter from '@/components/SiteFooter';
import { getTranslator } from '@/i18n/translate';

export const dynamic = 'force-dynamic';

type SeasonParams =
  | { locale: string; comp: string; season: string }
  | Promise<{ locale: string; comp: string; season: string }>;
type MatchSearchParams = { view?: string | string[] } | Promise<{ view?: string | string[] }>;

export async function generateMetadata({
  params,
}: {
  params: SeasonParams;
}): Promise<Metadata> {
  const { locale, comp, season } = await params;
  if (!isLocale(locale)) notFound();
  const t = getTranslator(locale, comp);
  const rc = resolveResource(comp, season, 'scores');
  if (!rc) return { title: t('matches.title') };
  const editionName = `${rc.competition.shortName} ${rc.season.label}`;
  return {
    title: t('matches.metaTitle', editionName),
    description: t('matches.metaDescription', editionName),
    alternates: {
      canonical: `/${locale}/c/${rc.competition.id}/${rc.season.id}/matches`,
      languages: {
        en: `/en/c/${rc.competition.id}/${rc.season.id}/matches`,
        es: `/es/c/${rc.competition.id}/${rc.season.id}/matches`,
      },
    },
  };
}

export default async function MatchesPage({
  params,
  searchParams,
}: {
  params: SeasonParams;
  searchParams?: MatchSearchParams;
}) {
  const { locale, comp, season } = await params;
  const query = searchParams ? await searchParams : undefined;
  if (!isLocale(locale)) notFound();
  const t = getTranslator(locale, comp);
  const rc = resolveResource(comp, season, 'scores');
  if (!rc) notFound();

  const apiBase = `/api/${rc.competition.id}/${rc.season.id}`;
  // Crests in the match views link to the club's page.
  const teamBase = supportsResource(rc.season, 'teams') ? `/${locale}/c/${rc.competition.id}/${rc.season.id}/team` : undefined;
  const playerBase = supportsResource(rc.season, 'players') ? `/${locale}/c/${rc.competition.id}/${rc.season.id}/player` : undefined;
  const hasSummary = supportsResource(rc.season, 'summary');
  const editionName = `${rc.competition.shortName} ${rc.season.label}`;
  const basePath = `/${locale}/c/${rc.competition.id}/${rc.season.id}/matches`;

  // "Now" is a live view, so it only makes sense for the season being played.
  // A past edition has nothing live, upcoming or recent by definition.
  const isCurrentEdition = rc.season.publication !== 'archive' && rc.season.id === rc.competition.currentSeasonId;
  const requestedView = firstSearchParam(query?.view);
  const nowRange = nowWindowRange(new Date());
  let nowMatches: Match[] = [];
  let nowError: string | null = null;
  if (isCurrentEdition && requestedView !== 'calendar') {
    try {
      nowMatches = await dataStore.getLiveWindow(rc);
    } catch {
      trackAPIRequestFailure('matches', 502, rc.competition.id, rc.season.id);
      nowError = t('matches.unavailableNow');
    }
  }

  // The mode is decided here, not in the component: a competition whose "Now"
  // would be empty must not open on an empty tab. One rule, no per-competition
  // special cases — a finished edition falls to the calendar, a pre-season
  // league opens on Now because "first match is Friday" is exactly what a
  // visitor wants.
  const buckets = matchPriority(nowMatches, new Date());
  const nowHasContent = buckets.live.length + buckets.upcoming.length + buckets.recent.length > 0;
  const requested = requestedView === 'calendar' ? 'calendar' : requestedView === 'now' ? 'now' : null;
  // A past edition has no Now to show and no tabs to escape through, so an
  // explicit ?view=now there would strand the reader on a single sentence
  // while polling a window that cannot contain any of its matches.
  const view: 'now' | 'calendar' = !isCurrentEdition
    ? 'calendar'
    : (requested ?? (nowHasContent ? 'now' : 'calendar'));

  const initialDate = seasonInitialMonth(new Date(), rc.season, rc.season.bracketDatesRange);
  const range = monthRange(initialDate);
  const initialMonth = `${range.slice(0, 4)}-${range.slice(4, 6)}-01`;
  let initialMatches: Match[] = [];
  let initialError: string | null = null;
  if (view === 'calendar') {
    try {
      initialMatches = await dataStore.getFixtures(rc, range);
    } catch {
      trackAPIRequestFailure('matches', 502, rc.competition.id, rc.season.id);
      initialError = t('matches.unavailableCalendar');
    }
  }
  const { minMonth, maxMonth } = seasonMonthBounds(rc.season);

  // The mode lives in the URL so a link to either is shareable and the back
  // button behaves. Rendered only for the current edition, where both modes
  // have something to show. Handed to the views, which put it on the same row
  // as their own controls.
  const controls = isCurrentEdition ? (
    <nav className="mn-tabs" aria-label={t('matches.views')}>
      <Link
        // Explicit, not the bare path: when Now is empty the bare path
        // resolves to the calendar, so a bare-path tab would be a link
        // that does nothing for exactly the states it exists to reach.
        data-ux-action="match-view-now"
        href={`${basePath}?view=now`}
        className={`mn-tab${view === 'now' ? ' mn-tab--on' : ''}`}
        aria-current={view === 'now' ? 'page' : undefined}
      >
        {t('matches.now')}
      </Link>
      <Link
        data-ux-action="match-view-calendar"
        href={`${basePath}?view=calendar`}
        className={`mn-tab${view === 'calendar' ? ' mn-tab--on' : ''}`}
        aria-current={view === 'calendar' ? 'page' : undefined}
      >
        {t('matches.fullCalendar')}
      </Link>
    </nav>
  ) : null;

  return (
    <main className="main">
      <section id="matches">
        <header className="page-head">
          <p className="bracket-eyebrow">{editionName}</p>
          <h1 className="bracket-title">{t('matches.title')}</h1>
        </header>

        {view === 'now' ? (
          <MatchesNow
            hasSummary={hasSummary}
            teamBase={teamBase}
            playerBase={playerBase}
            initialMatches={nowMatches}
            initialError={nowError}
            apiBase={apiBase}
            range={nowRange}
            teamStyle={rc.competition.teamStyle}
            calendarHref={`${basePath}?view=calendar`}
            controls={controls}
          />
        ) : (
          <MatchCalendar
            hasSummary={hasSummary}
            teamBase={teamBase}
            playerBase={playerBase}
            initialMatches={initialMatches}
            initialError={initialError}
            live={isCurrentEdition}
            initialMonth={initialMonth}
            minMonth={minMonth}
            maxMonth={maxMonth}
            apiBase={apiBase}
            teamStyle={rc.competition.teamStyle}
            controls={controls}
          />
        )}
      </section>

      <SiteFooter />
    </main>
  );
}
