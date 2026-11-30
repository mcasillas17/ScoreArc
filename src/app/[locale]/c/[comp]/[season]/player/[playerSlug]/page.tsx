import { cache, Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { isLocale } from '@/i18n/config';
import { getTranslator } from '@/i18n/translate';
import { ogUrl, shareMetadata } from '@/lib/ogUrl';
import { resolveResource } from '@/server/data/editionResources';
import { supportsResource } from '@/server/data/competitions';
import { loadPlayerBySlug } from '@/server/data/playerIndex';
import type { PlayerOverview, PlayerProfile } from '@/server/data/types';
import PlayerHeader from '@/components/PlayerHeader';
import PlayerGameLog from '@/components/PlayerGameLog';
import TeamBadge from '@/components/TeamBadge';
import SiteFooter from '@/components/SiteFooter';
import { teamHref } from '@/components/teamHref';

export const dynamic = 'force-dynamic';

type PlayerParams = { locale: string; comp: string; season: string; playerSlug: string };

interface Params {
  params: PlayerParams | Promise<PlayerParams>;
}

/**
 * The URL carries our slug (docs/backend/PLAYER_IDENTITY.md), never the
 * provider's athlete number. A slug the index does not know is a 404 without
 * an upstream athlete request.
 */
const loadPlayer = cache((comp: string, season: string, slug: string) => {
  const rc = resolveResource(comp, season, 'players');
  if (!rc) return null;
  const overview = Promise.withResolvers<PlayerOverview>();
  const full = loadPlayerBySlug(rc, slug, undefined, undefined, overview.resolve);
  const first = Promise.race([
    full.then(player => ({ player, history: player })),
    overview.promise.then(player => ({ player, history: null })),
  ]);
  return { rc, full, first };
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const resolvedParams = await params;
  if (!isLocale(resolvedParams.locale)) notFound();
  const locale = resolvedParams.locale;
  const t = getTranslator(locale, resolvedParams.comp);
  const load = loadPlayer(resolvedParams.comp, resolvedParams.season, resolvedParams.playerSlug);
  if (!load) return { title: t('player.metaFallbackTitle') };
  const { rc } = load;
  const first = await load.first.catch(() => null);
  if (!first?.player) return { title: t('player.metaFallbackTitle') };
  const { player } = first;
  const edition = `${rc.competition.shortName} ${rc.season.label}`;
  const pathname = `/c/${rc.competition.id}/${rc.season.id}/player/${resolvedParams.playerSlug}`;
  const title = t('player.metaTitle', player.name, edition);
  const description = t('player.metaDescription', player.name, edition);
  const og = ogUrl({
    subject: player.name,
    // The club crest, not the headshot: headshot coverage is ~7%, and a card
    // that usually renders a blank slot reads broken.
    crest: player.team?.crestUrl,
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

export default async function PlayerPage({ params, searchParams }: Params & {
  searchParams?: Promise<{ history?: string | string[] }>;
}) {
  const resolvedParams = await params;
  if (!isLocale(resolvedParams.locale)) notFound();
  const locale = resolvedParams.locale;
  const t = getTranslator(locale, resolvedParams.comp);
  const load = loadPlayer(resolvedParams.comp, resolvedParams.season, resolvedParams.playerSlug);
  if (!load) notFound();
  const { rc } = load;
  const { player, history } = await load.first;
  if (!player) notFound();
  // React reveals a streamed boundary with an inline script. The noscript
  // link requests a single, complete HTML render.
  const details = history ?? ((await searchParams)?.history === '1' ? await load.full : null);

  const teamBase = supportsResource(rc.season, 'teams') ? `/${locale}/c/${rc.competition.id}/${rc.season.id}/team` : undefined;
  const playerBase = `/${locale}/c/${rc.competition.id}/${rc.season.id}/player`;
  const apiBase = `/api/${rc.competition.id}/${rc.season.id}`;
  const clubHref = player.team ? teamHref(teamBase, player.team) : undefined;

  return (
    <main className="main pl">
      {/* A player page reached from a leaderboard has no sidebar context to
          return to; the club is this page's natural "up". */}
      {player.team && clubHref && (
        <p className="tsp-back">
          <Link href={clubHref} prefetch={false}>{t('player.backToTeam', player.team.name)}</Link>
        </p>
      )}

      <PlayerHeader player={player} teamBase={teamBase} teamStyle={rc.competition.teamStyle} t={t} />

      {details ? renderHistory(details) : (
        <Suspense fallback={<div className="pl-section">
          <p className="pl-none" role="status">{t('common.loading')}</p>
          <noscript><a href="?history=1#player-history">{t('player.lastMatches')} · {t('player.career')}</a></noscript>
        </div>}>
          {load.full.then(profile => profile && renderHistory(profile))}
        </Suspense>
      )}

      <SiteFooter />
    </main>
  );

  function renderHistory(player: PlayerProfile) {
    return <>
      <section className="pl-section" id="player-history">
        {/* Our label, not the provider's: "Last 5 Matches" arrives in
            English regardless of locale. The count is the real row count. */}
        <h2 className="section-label">
          {player.gameLog.length > 0
            ? t('player.lastNMatches', player.gameLog.length)
            : t('player.lastMatches')}
        </h2>
        <PlayerGameLog
          rows={player.gameLog}
          playerTeam={player.team}
          apiBase={apiBase}
          teamBase={teamBase}
          playerBase={playerBase}
          teamStyle={rc.competition.teamStyle}
          requireResultEvidence={Boolean(player.readerResources)}
        />
        {/* The ceiling, stated: five matches must not read as a season. */}
        {player.gameLog.length > 0 && <p className="pl-ceiling">{t('player.gameLogCeiling')}</p>}
      </section>

      {player.career.length > 0 && (
        <section className="pl-section">
          <h2 className="section-label">{t('player.career')}</h2>
          <ul className="pl-career">
            {player.career.map((stint) => (
              <li key={`${stint.teamId ?? stint.teamName}:${stint.seasons}`} className="pl-stint">
                {(stint.teamId !== null || stint.crestUrl) && <TeamBadge
                  team={{ id: stint.teamId ?? stint.teamName, name: stint.teamName, abbr: stint.teamName, crestUrl: stint.crestUrl }}
                  size={18}
                  style="crest"
                />}
                <span className="pl-stint-club">{stint.teamName}</span>
                <span className="pl-stint-years">{stint.seasons}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>;
  }
}
