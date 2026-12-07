'use client';

import { useState, useEffect, useRef, type ReactNode } from 'react';
import type { Group, StatLeader } from '@/server/data/types';
import type { QualificationLabelKey, Zone } from '@/server/data/competitions';
import GroupTable from './GroupTable';
import LeadersBlock from './LeadersBlock';
import ThirdPlaceTable from './ThirdPlaceTable';
import LeagueLadder from './LeagueLadder';
import LeagueZoneTable from './LeagueZoneTable';
import { trackFeedFailure, trackFeedRecovery } from '@/lib/telemetry/client';
import { useTranslations } from '@/i18n/I18nProvider';
import { translatedGroupName } from './translatedGroupName';
import { StandingsFormContext } from './FormBadges';
import { useStandingsForm } from './useStandingsForm';
import { useMatchDetails } from './useMatchDetails';
import MatchDetailPopup from './MatchDetailPopup';
import { toMatchDetailInput } from './upcomingWindow';
import { pollWhileVisible } from '@/lib/pollWhileVisible';

interface Props {
  live?: boolean;
  hasLeaders?: boolean;
  hasScores?: boolean;
  initialGroups: Group[];
  initialScorers: StatLeader[];
  initialAssists: StatLeader[];
  apiBase: string;
  /**
   * Competition-scoped prefix for team pages
   * (`/c/liga-mx/2026-apertura/team`). Optional: without it every crest
   * renders exactly as before, unlinked.
   */
  teamBase?: string;
  playerBase?: string;
  /** The competition's Players page; the leaders block links to it. */
  playersHref?: string;
  teamStyle?: 'flag' | 'crest';
  // Group-stage tournaments race for best third place; leagues don't.
  showThirdPlace?: boolean;
  // League qualification cut (e.g. Liga MX top 8 → Liguilla). When set, the
  // standings render as the split dial+tier ladder instead of a plain table.
  qualification?: { cut: number; labelKey: QualificationLabelKey };
  // Multi-outcome table (European leagues: UCL / UEL / UECL / relegation).
  // Takes precedence over `qualification`, which models a single cut.
  zones?: Zone[];
  // Season length in rounds — threaded through to `LeagueZoneTable` /
  // `ZoneRing` (via `toBands`) so a `champion`-kind zone only renders once
  // the title is mathematically clinched. Applies uniformly to every group
  // rendered here, including MLS's merged overall table, since only zones of
  // kind `champion` ever consult it.
  rounds?: number;
  /**
   * A round-robin league with no knockout stage anywhere in the edition: its
   * form can never include a match decided after extra time, so the season
   * scope note leaves that clause out.
   */
  leagueOnly?: boolean;
}

const REFRESH_MS = 30_000;

export default function StandingsLive({ live = true, hasLeaders = true, hasScores = true, initialGroups, initialScorers, initialAssists, apiBase, teamBase, playerBase, playersHref, teamStyle = 'flag', showThirdPlace = true, qualification, zones, rounds, leagueOnly = false }: Props) {
  const t = useTranslations();
  const [groups, setGroups] = useState<Group[]>(initialGroups);
  const [scorers, setScorers] = useState<StatLeader[]>(initialScorers);
  const [assists, setAssists] = useState<StatLeader[]>(initialAssists);
  const standingsForm = useStandingsForm(apiBase, initialGroups, hasScores);
  const formTick = standingsForm.tick;
  const details = useMatchDetails(apiBase, 'standings-form');
  // Monitor the two boards independently so existing feed health series and
  // last-good rows survive a missing board in an otherwise valid response.
  const feedFailures = useRef({ standings: false, 'top-scorers': false, 'top-assists': false });

  useEffect(() => {
    if (!live) return;
    let mounted = true;

    async function read(path: string, signal: AbortSignal): Promise<{ body?: unknown; status?: number }> {
      try {
        const response = await fetch(`${apiBase}/${path}`, { cache: 'no-store', signal });
        if (!response.ok) return { status: response.status };
        return { body: await response.json() };
      } catch {
        return {};
      }
    }

    function receivedRows<T>(feed: keyof typeof feedFailures.current, rows: unknown, status?: number): rows is T[] {
      const ok = Array.isArray(rows);
      if (ok && feedFailures.current[feed]) trackFeedRecovery(feed);
      if (!ok && !feedFailures.current[feed]) trackFeedFailure(feed, status);
      feedFailures.current[feed] = !ok;
      return ok;
    }

    async function refreshStandings(signal: AbortSignal) {
      const { body, status } = await read('standings', signal);
      if (!mounted) return;
      const rows = receivedRows<Group>('standings', body, status) ? body : undefined;
      // A temporarily empty table keeps the last good standings on screen.
      if (rows?.length) setGroups(rows);
      formTick(rows);
    }

    async function refreshLeaders(signal: AbortSignal) {
      const { body, status } = await read('leaders', signal);
      if (!mounted) return;
      const boards = body as { scorers?: unknown; assists?: unknown } | null | undefined;
      if (receivedRows<StatLeader>('top-scorers', boards?.scorers, status)) setScorers(boards.scorers);
      if (receivedRows<StatLeader>('top-assists', boards?.assists, status)) setAssists(boards.assists);
    }

    async function poll(signal: AbortSignal) {
      await Promise.all([refreshStandings(signal), hasLeaders && refreshLeaders(signal)]);
    }
    const stop = pollWhileVisible(poll, REFRESH_MS);
    return () => {
      mounted = false;
      stop();
    };
  }, [apiBase, live, hasLeaders, formTick]);

  // No scorers is a real state for competitions the provider gives no
  // statistics for — the block renders nothing rather than an empty table.
  const leadersBlock = (
    <LeadersBlock scorers={scorers} assists={assists} teamStyle={teamStyle} teamBase={teamBase} playerBase={playerBase} playersHref={playersHref} />
  );

  const { form, status: formStatus } = standingsForm;
  // Notices describe form this page could show: stale and catching-up need badges,
  // and nothing is missing before kick-off or on an edition with no form.
  const formShown = Boolean(form?.scope && Object.keys(form.teams).length > 0);
  const tablePlayed = groups.some((group) => group.standings.some((row) => row.played > 0));
  const formNotice = !hasScores || !tablePlayed || form?.scope === null ? null
    : formStatus === 'stale' && formShown ? 'standings.formStale' as const
    : formStatus === 'stale' || formStatus === 'unavailable' ? 'standings.formUnavailable' as const
    : formStatus === 'updating' && formShown ? 'standings.formUpdating' as const
    : null;
  // One caption: the live status (if any) followed by the standing scope note.
  const scopeNote = form?.scope && formShown
    ? t(form.scope === 'season' && leagueOnly ? 'standings.formScope.league' : `standings.formScope.${form.scope}`)
    : null;
  const formCaption = [formNotice ? t(formNotice) : null, scopeNote].filter(Boolean).join(' ');
  const formNotes = formCaption ? (
    <p className="sf-note" role={formNotice ? 'status' : undefined}>{formCaption}</p>
  ) : null;
  const standingsBlock = (
    <div className="std-block">
      {zones && zones.length > 0 && !showThirdPlace ? (
        groups.map((group) => (
          <div key={group.id} className="std-ladder" data-group={group.id}>
            {groups.length > 1 ? <h2 className="std-ladder-title">{translatedGroupName(group, t)}</h2> : null}
            {/* A table may carry its own zones. Almost none do — one league, one
                set of outcomes — but MLS's Supporters' Shield table is ranked
                across both conferences, so the conference playoff cut means
                nothing in it. */}
            <LeagueZoneTable standings={group.standings} zones={group.zones ?? zones} teamStyle={teamStyle} teamBase={teamBase} rounds={rounds} />
          </div>
        ))
      ) : qualification && !showThirdPlace ? (
        // One ladder per table. A league has exactly one; a cross-league cup
        // has two parallel tables racing for the same knockout, and rendering
        // only the first would silently drop half the competition.
        groups.map((group) => (
          <div key={group.id} className="std-ladder" data-group={group.id}>
            {groups.length > 1 ? <h2 className="std-ladder-title">{translatedGroupName(group, t)}</h2> : null}
            <LeagueLadder
              standings={group.standings}
              qualification={qualification}
              teamStyle={teamStyle}
              teamBase={teamBase}
            />
          </div>
        ))
      ) : groups.length > 0 ? (
        <div className="groups-grid">
          {groups.map((group) => (
            <GroupTable key={group.id} group={group} teamStyle={teamStyle} teamBase={teamBase} thirdPlaceRace={showThirdPlace} />
          ))}
        </div>
      ) : (
        <div className="empty-section">
          <p className="empty-text">{t('standings.groupsUnavailable')}</p>
        </div>
      )}
    </div>
  );

  const formPopup = details.detail && (
    <MatchDetailPopup match={toMatchDetailInput(details.detail)} summary={details.summary} loading={details.loadingDetail}
      onClose={details.closeDetails} teamStyle={teamStyle} teamBase={teamBase} playerBase={playerBase} />
  );
  const withForm = (content: ReactNode) => (
    <StandingsFormContext.Provider value={form ? { form, onOpen: (match) => void details.openDetails(match) } : null}>
      {content}
      {formPopup}
    </StandingsFormContext.Provider>
  );

  // Group tables lead (a World Cup's best-third race follows them); leaders
  // close the page as one compact block.
  return withForm(
    <>
      {formNotes}
      {standingsBlock}
      {showThirdPlace ? (
        <div className="std-block">
          <h2 className="std-block-title">{t('standings.bestThirdPlaced')}</h2>
          {groups.length > 0 ? (
            <ThirdPlaceTable groups={groups} teamStyle={teamStyle} teamBase={teamBase} />
          ) : (
            <p className="empty-text">{t('standings.groupsUnavailable')}</p>
          )}
        </div>
      ) : null}
      {leadersBlock}
    </>
  );
}
