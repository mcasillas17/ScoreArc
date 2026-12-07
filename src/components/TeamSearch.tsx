'use client';

import { trackEvent } from '@/lib/telemetry/client';

import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from '@/i18n/I18nProvider';
import { replacePathLocale } from '@/i18n/pathnames';
import type { IndexedTeam } from '@/server/data/teamIndex';
import { useTeamFollows } from '@/lib/teamFollows';
import TeamBadge from './TeamBadge';
import CompetitionMark from './CompetitionMark';
import { FollowTeamToggle, TeamFollowsNotice } from './FollowTeamButton';
import ViewLinks, { type SearchParams } from './ViewLinks';
import type { TeamStyle, View } from '@/server/data/competitions';

/**
 * Fold accents so "america" finds "América".
 *
 * Half this site's clubs are Spanish-named and a reader typing on a US
 * keyboard will not produce the accent. Matching without this makes the search
 * look broken for exactly the audience it is for.
 */
function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** The slice of a competition's config the chips and group headings need. */
export interface DirectoryCompetition {
  id: string;
  name: string;
  shortName: string;
  emblem: string;
  logo?: string;
  logoInvert?: boolean;
  teamStyle: TeamStyle;
  accent: string;
}

export default function TeamSearch({
  teams,
  competitions,
  view = 'all',
  params = {},
}: {
  teams: IndexedTeam[];
  competitions: DirectoryCompetition[];
  view?: View;
  params?: SearchParams;
}) {
  const locale = useLocale();
  const t = useTranslations();
  const initialQuery = (Array.isArray(params.q) ? params.q[0] : params.q) ?? '';
  const [query, setQuery] = useState(initialQuery);
  const [compId, setCompId] = useState<string | null>(null);
  // Hover/focus preview of a roundel's name: undefined is no preview, null is
  // the "all competitions" roundel.
  const [previewId, setPreviewId] = useState<string | null | undefined>(undefined);
  const { teams: follows, notice } = useTeamFollows();
  const followedIds = useMemo(() => new Set(follows.map((entry) => entry.teamId)), [follows]);

  useEffect(() => {
    // Back can restore a cached page whose server props predate the last keystroke.
    const restore = () => setQuery(new URLSearchParams(window.location.search).get('q') ?? '');
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [initialQuery]);

  function updateQuery(value: string) {
    if (!query.trim() && value.trim()) trackEvent('Feature used', { action: 'team-search' });
    setQuery(value);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('q', value);
    else url.searchParams.delete('q');
    window.history.replaceState(null, '', url);
  }

  const folded = useMemo(
    () => teams.map((team) => ({ team, haystack: `${fold(team.name)} ${fold(team.abbr)}` })),
    [teams],
  );

  // Alphabetical already (allTeams sorts); a search puts names that start with
  // the query first, so typing "atl" reaches Atlas before Atlético de San Luis.
  const results = useMemo(() => {
    const needle = fold(query);
    if (!needle) return teams;
    return folded
      .filter((entry) => entry.haystack.includes(needle))
      .sort((a, b) => {
        const aStarts = fold(a.team.name).startsWith(needle) ? 0 : 1;
        const bStarts = fold(b.team.name).startsWith(needle) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.team.name.localeCompare(b.team.name);
      })
      .map((entry) => entry.team);
  }, [teams, folded, query]);

  // Names two different teams share — América and América. Those cards say
  // which competition they belong to, so a screen reader hears two links
  // rather than the same one twice.
  const shared = useMemo(() => {
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const team of teams) (seen.has(team.name) ? twice : seen).add(team.name);
    return twice;
  }, [teams]);

  // One group per competition; a club in several appears under each.
  const groups = useMemo(
    () =>
      competitions
        .filter((c) => !compId || c.id === compId)
        .map((c) => ({
          competition: c,
          tiles: results.flatMap((team) => {
            const membership = team.memberships.find((m) => m.competitionId === c.id);
            return membership ? [{ team, pathname: membership.pathname }] : [];
          }),
        }))
        .filter((g) => g.tiles.length > 0),
    [competitions, compId, results],
  );

  const selected = competitions.find((c) => c.id === compId) ?? null;
  if (compId !== null && !selected) setCompId(null);
  const previewed = previewId === undefined ? selected : (competitions.find((c) => c.id === previewId) ?? null);
  const shown = new Set(groups.flatMap((g) => g.tiles.map((tile) => tile.team.id))).size;
  const total = compId
    ? teams.filter((tm) => tm.memberships.some((m) => m.competitionId === compId)).length
    : teams.length;
  const letters = new Set<string>();

  function preview(id: string | null) {
    return {
      onMouseEnter: () => setPreviewId(id),
      onMouseLeave: () => setPreviewId(undefined),
      onFocus: () => setPreviewId(id),
      onBlur: () => setPreviewId(undefined),
    };
  }

  return (
    <div className="ts">
      <ViewLinks locale={locale} path="/teams" view={view} params={{ ...params, q: query || undefined }} />
      {/* The same roundels as the nav dial, on an arc: the selected one is
          ringed in its competition's colour and named in the hollow below,
          where hovering or focusing any roundel previews its name. */}
      <div className="ts-arc" style={{ '--n': competitions.length + 1 } as CSSProperties}>
        <svg className="ts-arc-rim" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0,100 Q50,-100 100,100" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="ts-arc-row" role="group" aria-label={t('teams.filterLabel')}>
          <button
            type="button"
            data-ux-action="team-filter" className="ts-roundel"
            style={{ '--i': 0 } as CSSProperties}
            aria-pressed={compId === null}
            aria-label={t('teams.everyCompetition')}
            {...preview(null)}
            onClick={() => {
              setCompId(null);
              setPreviewId(undefined);
            }}
          >
            <span className="ts-roundel-all">{t('teams.allFilter')}</span>
          </button>
          {competitions.map((c, i) => (
            <button
              key={c.id}
              type="button"
              data-ux-action="team-filter" className="ts-roundel"
              style={{ '--i': i + 1, '--chip-accent': c.accent } as CSSProperties}
              aria-pressed={compId === c.id}
              aria-label={c.name}
              {...preview(c.id)}
              onClick={(event) => {
                setCompId(compId === c.id ? null : c.id);
                setPreviewId(undefined);
                // On a phone the row scrolls; keep the pick in view.
                event.currentTarget.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'smooth' });
              }}
            >
              <CompetitionMark logo={c.logo} logoInvert={c.logoInvert} emblem={c.emblem} name="" size={22} />
            </button>
          ))}
        </div>
        <p className="ts-arc-name" style={previewed ? ({ '--chip-accent': previewed.accent } as CSSProperties) : undefined}>
          {previewed ? previewed.name : t('teams.everyCompetition')}
        </p>
      </div>

      <label className="ts-field">
        <span className="sr-only">
          {t('teams.search')}
        </span>
        <span className="ts-search-wrap">
          <svg className="ts-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            type="search"
            className="ts-input"
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
            autoComplete="off"
            placeholder={t('teams.search')}
            aria-describedby="ts-count"
          />
          {query && (
            <button
              type="button"
              className="ts-clear"
              aria-label={t('common.close')}
              onClick={() => updateQuery('')}
            >
              ×
            </button>
          )}
        </span>
      </label>

      <p className="ts-count" id="ts-count" aria-live="polite">
        {shown === total ? t('teams.count', total) : t('teams.filteredCount', shown, total)}
      </p>
      <TeamFollowsNotice notice={notice} />

      {groups.length === 0 ? (
        <p className="ts-empty">
          {t('teams.noSearchResult')}
        </p>
      ) : (
        groups.map(({ competition: c, tiles }) => (
          <section key={c.id} className="ts-group">
            {!compId && (
              <h2 className="ts-group-title">
                <CompetitionMark logo={c.logo} logoInvert={c.logoInvert} emblem={c.emblem} name="" size={18} />
                {c.name}
              </h2>
            )}
            <ul className="tsp-grid ts-grid">
              {tiles.map(({ team, pathname }) => {
                const initial = fold(team.name).charAt(0).toUpperCase();
                const letter = initial && !letters.has(initial) ? initial : undefined;
                letters.add(initial);
                const label = shared.has(team.name) ? `${team.name}, ${c.name}` : team.name;
                return (
                  <li key={team.id} className="ts-result">
                    <Link
                      id={letter && `ts-${letter}`}
                      data-team-letter={letter}
                      href={replacePathLocale(pathname, locale)}
                      prefetch={false}
                      className="tsp-card"
                      aria-label={label}
                    >
                      <TeamBadge team={team} size={34} style={c.teamStyle} />
                      <span className="tsp-card-name">{team.name}</span>
                    </Link>
                    <FollowTeamToggle
                      className="ts-follow-compact"
                      team={{ teamId: team.id, name: team.name, competitionId: c.id }}
                      label={label}
                      following={followedIds.has(team.id)}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
