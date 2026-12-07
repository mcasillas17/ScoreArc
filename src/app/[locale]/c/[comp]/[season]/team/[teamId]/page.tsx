import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isLocale } from '@/i18n/config';
import { getTranslator } from '@/i18n/translate';
import { ogUrl, shareMetadata } from '@/lib/ogUrl';
import { resolveResource } from '@/server/data/editionResources';
import { supportsResource } from '@/server/data/competitions';
import { dataStore } from '@/server/data/store';
import { isReaderOperationStore, runDataOperation } from '@/server/data/sourceSelection';
import { providerTeamId } from '@/server/data/teamIdentity';
import { competitionPlayerIndex } from '@/server/data/playerIndex';
import TeamPerformance from '@/components/TeamPerformance';
import TeamSchedule from '@/components/TeamSchedule';
import TeamHeader from '@/components/TeamHeader';
import ScheduleUnavailableNotice from '@/components/ScheduleUnavailableNotice';
import SquadTable from '@/components/SquadTable';
import Link from 'next/link';
import SiteFooter from '@/components/SiteFooter';

export const dynamic = 'force-dynamic';

interface Params {
  params:
    | { locale: string; comp: string; season: string; teamId: string }
    | Promise<{ locale: string; comp: string; season: string; teamId: string }>;
}

// Metadata and the page share one edition-scoped source decision per render.
const loadTeam = cache(async (comp: string, season: string, teamId: string) => {
  const rc = resolveResource(comp, season, 'teams');
  const upstreamId = providerTeamId(teamId);
  if (!rc || !upstreamId) return null;
  return runDataOperation(dataStore, async (source) => {
    const profile = await source.getTeam(rc, upstreamId);
    const playerSlugs: Record<string, string> = {};
    if (!profile) return null;
    if (profile.squad.length && supportsResource(rc.season, 'players') && supportsResource(rc.season, 'squad')) {
      try {
        const index = await competitionPlayerIndex(rc, source);
        for (const player of profile.squad) {
          const slug = index.byProvider.get(player.id);
          if (slug) playerSlugs[player.id] = slug;
        }
      } catch (error) {
        if (isReaderOperationStore(source)) throw error;
      }
    }
    return { rc, profile, playerSlugs };
  });
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const resolvedParams = await params;
  if (!isLocale(resolvedParams.locale)) notFound();
  const locale = resolvedParams.locale;
  const t = getTranslator(locale, resolvedParams.comp);
  const team = await loadTeam(resolvedParams.comp, resolvedParams.season, resolvedParams.teamId);
  if (!team) return { title: t('team.metaFallbackTitle') };
  const { rc, profile } = team;
  const edition = `${rc.competition.shortName} ${rc.season.label}`;
  const pathname = `/c/${rc.competition.id}/${rc.season.id}/team/${resolvedParams.teamId}`;
  const title = t('team.metaTitle', profile.team.name, edition);
  const description = t('team.metaDescription', profile.team.name, edition);
  const og = ogUrl({
    subject: profile.team.name,
    crest: profile.team.crestUrl,
    compId: rc.competition.id,
    comp: edition,
    locale,
  });
  return {
    title,
    description,
    alternates: {
      canonical: `/${locale}${pathname}`,
      languages: { en: `/en${pathname}`, es: `/es${pathname}` },
    },
    ...shareMetadata(title, description, og),
  };
}

export default async function TeamPage({ params }: Params) {
  const resolvedParams = await params;
  if (!isLocale(resolvedParams.locale)) notFound();
  const locale = resolvedParams.locale;
  const t = getTranslator(locale, resolvedParams.comp);
  const team = await loadTeam(resolvedParams.comp, resolvedParams.season, resolvedParams.teamId);
  if (!team) notFound();
  const { rc, profile, playerSlugs } = team;
  const playerBase = `/${locale}/c/${rc.competition.id}/${rc.season.id}/player`;

  // The next match comes from the schedule, never from the profile's
  // nextEvent: that array is empty on this provider while the schedule carries
  // the club's matches, so reading it would report nothing upcoming for a club
  // that has several.
  const next = profile.schedule.find((m) => m.state === 'scheduled' && m.statusName === 'STATUS_SCHEDULED') ?? null;

  return (
    <main className="main tm">
      {/* A team page reached from search has no sidebar context to go back to,
          and browser-back is not navigation. */}
      <p className="tsp-back">
        <Link href={`/${locale}/c/${rc.competition.id}/${rc.season.id}/teams`}>
          {t('team.backToTeams', rc.competition.shortName)}
        </Link>
      </p>
      <TeamHeader
        profile={{
          team: profile.team,
          location: profile.location,
          color: profile.color,
          altColor: profile.altColor,
          record: profile.record,
          standing: profile.standing,
          standingSummary: profile.standingSummary,
        }}
        teamStyle={rc.competition.teamStyle}
        follow={{ teamId: resolvedParams.teamId, competitionId: rc.competition.id, name: profile.team.name }}
        competitionName={rc.competition.name}
        locale={locale}
      />

      <TeamPerformance matches={profile.schedule} teamId={profile.team.id}
        scope={{ competitionId: rc.competition.id, seasonId: rc.season.id }}
        next={next}
        teamStyle={rc.competition.teamStyle} availability={profile.scheduleAvailability} />

      <section className="tm-section">
        <h2 className="section-label">
          {t('team.matchesAndResults')}
        </h2>
        {(profile.scheduleAvailability?.results === 'unavailable' || profile.scheduleAvailability?.upcoming === 'unavailable') &&
          <ScheduleUnavailableNotice />}
        {profile.schedule.length === 0 ? (
          <p className="tm-none">
            {t('team.noMatchesListed')}
          </p>
        ) : (
          <TeamSchedule matches={profile.schedule} competitionId={rc.competition.id}
            seasonId={rc.season.id} teamStyle={rc.competition.teamStyle} nextId={next?.id} />
        )}
      </section>

      {supportsResource(rc.season, 'squad') && <section className="tm-section">
        <h2 className="section-label">
          {t('team.squad')}
        </h2>
        <SquadTable squad={profile.squad} playerBase={playerBase} playerSlugs={playerSlugs} />
      </section>}

      <SiteFooter />
    </main>
  );
}
