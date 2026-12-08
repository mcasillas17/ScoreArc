'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { COMPETITIONS, listCompetitions, type Competition } from '@/server/data/competitions';
import { teamFollowHref, useTeamFollows } from '@/lib/teamFollows';
import { trackEvent } from '@/lib/telemetry/client';
import { useLocale, useTranslations } from '@/i18n/I18nProvider';
import CompetitionMark from './CompetitionMark';

const OPEN_EVENT = 'scorearc:quick-jump';

const ICON = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

const searchIcon = <svg {...ICON}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>;

/** Fold accents so "america" finds "América" for a reader on a US keyboard. */
function fold(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/**
 * How well a folded haystack answers a query: null when any word of the query
 * is missing, otherwise the number of words that merely appear inside a word
 * instead of starting one — so "liga" puts "Liga MX" before "LaLiga".
 */
function rank(haystack: string, tokens: string[]): number | null {
  let inside = 0;
  for (const token of tokens) {
    if (!haystack.includes(token)) return null;
    if (!` ${haystack}`.includes(` ${token}`)) inside += 1;
  }
  return inside;
}

function ranked<T>(items: readonly T[], haystack: (item: T) => string, tokens: string[]): readonly T[] {
  if (!tokens.length) return items;
  return items
    .flatMap((item) => {
      const score = rank(haystack(item), tokens);
      return score === null ? [] : [{ item, score }];
    })
    // Array.prototype.sort is stable, so equal scores keep the registry order.
    .sort((a, b) => a.score - b.score)
    .map(({ item }) => item);
}

/** Whether the reader is, or is about to be, typing into `node`. */
function isTyping(node: EventTarget | null): boolean {
  if (!(node instanceof HTMLElement)) return false;
  return node.isContentEditable
    || node.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
}

/** Apple OS text fields use Ctrl+K as Emacs delete-to-end-of-line; leave it intact there. */
function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaPlatform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform;
  return /mac|iphone|ipad|ipod/i.test(uaPlatform || navigator.platform || navigator.userAgent || '');
}

type Group = 'competitions' | 'teams' | 'search';

/**
 * A competition's emblem in a roundel ringed with its accent. Deliberately not
 * its logo: a logo is an <img>, and the dialog can open on a cold cache — or
 * list competitions the nav never rendered — so every logo would be a request
 * made just for opening a menu. The emblem is text; it costs nothing.
 */
function emblemMark(competition: Competition) {
  return (
    <span className="qj-roundel" style={{ '--qj-ring': competition.accent.base } as React.CSSProperties}>
      <CompetitionMark emblem={competition.emblem} name="" size={18} />
    </span>
  );
}

interface Result {
  id: string;
  group: Group;
  href: string;
  label: string;
  meta?: string;
  mark?: React.ReactNode;
}

/**
 * The rail's quick-jump control. It only asks the dialog to open, so the
 * dialog itself can live outside the rail: a hover-expanded rail owns pointer
 * and focus state that a modal sitting inside it would keep alive.
 */
export function QuickJumpTrigger() {
  const t = useTranslations();
  return (
    <button
      type="button"
      className="sn-quick"
      aria-label={t('nav.quickJump')}
      title={t('nav.quickJump')}
      aria-haspopup="dialog"
      aria-keyshortcuts="/ Meta+K Control+K"
      onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}
    >
      {searchIcon}
    </button>
  );
}

/**
 * Global quick jump: `/` or ⌘K from anywhere opens a modal search over every
 * competition and the teams the reader follows.
 *
 * Everything it lists is already on the client — the competition registry the
 * nav is built from and the follows kept in localStorage — so opening it, and
 * every keystroke after, makes no request. That rules out logo images (see
 * emblemMark) and route prefetching: results are `prefetch={false}` links,
 * because thirty visible links would otherwise prefetch thirty routes the
 * moment the dialog appeared.
 */
export default function QuickJump() {
  const locale = useLocale();
  const t = useTranslations();
  const router = useRouter();
  const { teams: follows } = useTeamFollows();
  const listId = useId();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const pressedBackdrop = useRef(true);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const openDialog = useCallback(() => {
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery('');
    setActive(0);
    setOpen(true);
    trackEvent('Feature used', { action: 'quick-jump-open' });
  }, []);
  const closeDialog = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const typing = isTyping(e.target) || isTyping(document.activeElement);
      const isCtrlOnly = e.ctrlKey && !e.metaKey;
      const chord = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k'
        && !(isCtrlOnly && typing && isApplePlatform());
      const slash = e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing;
      if (!chord && !slash) return;
      if (open) {
        if (chord) {
          e.preventDefault();
          closeDialog();
        }
        return;
      }
      // Another modal (the phone's wheel, a match popup) owns Tab and focus.
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      openDialog();
    };
    const onRequest = () => {
      if (!open && !document.querySelector('[aria-modal="true"]')) openDialog();
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_EVENT, onRequest);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_EVENT, onRequest);
    };
  }, [open, openDialog, closeDialog]);

  // The element's own `open` state follows ours. A browser that has the
  // modal API gets the top layer, inert page and focus trap; one without it
  // still shows the dialog.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      }
      inputRef.current?.focus();
      return;
    }
    if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    const back = returnTo.current;
    returnTo.current = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }, [open]);

  const trimmed = query.trim();
  const results = useMemo<Result[]>(() => {
    if (!open) return [];
    const tokens = fold(query).split(/\s+/).filter(Boolean);
    const competitions = ranked(listCompetitions(), (c) => fold(`${c.name} ${c.shortName}`), tokens).map((c): Result => ({
      id: `c-${c.id}`,
      group: 'competitions',
      href: `/${locale}/c/${c.id}/${c.currentSeasonId}`,
      label: c.shortName,
      mark: emblemMark(c),
    }));
    const teams = ranked(follows, (team) => fold(team.name), tokens).map((team): Result => {
      const competition = COMPETITIONS[team.competitionId];
      return {
        id: `t-${team.teamId}`,
        group: 'teams',
        href: teamFollowHref(team, locale),
        label: team.name,
        meta: competition.shortName,
        mark: emblemMark(competition),
      };
    });
    const search: Result[] = trimmed
      ? [{
        id: 'search-teams',
        group: 'search',
        href: `/${locale}/teams?q=${encodeURIComponent(trimmed)}`,
        label: t('nav.quickJumpSearchTeams', trimmed),
      }]
      : [];
    return [...competitions, ...teams, ...search];
  }, [open, query, trimmed, follows, locale, t]);

  const current = results.length ? Math.min(active, results.length - 1) : -1;
  const optionId = (index: number) => `${listId}-${index}`;

  useEffect(() => {
    if (open && current >= 0) document.getElementById(`${listId}-${current}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, current, listId]);

  const go = (href: string) => {
    closeDialog();
    router.push(href);
  };

  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!results.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + results.length) % results.length);
    } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && current >= 0) {
      e.preventDefault();
      go(results[current].href);
    }
  };

  const groups: { group: Group; label?: string }[] = [
    { group: 'competitions', label: t('nav.competitions') },
    { group: 'teams', label: t('follows.title') },
    { group: 'search' },
  ];

  return (
    <dialog
      ref={dialogRef}
      className="qj-dialog"
      aria-label={t('nav.quickJump')}
      onClose={closeDialog}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        closeDialog();
      }}
      // A press that starts inside the panel and ends on the backdrop (a drag
      // selecting text) is reported on the dialog too, and must not dismiss it.
      onPointerDown={(e) => { pressedBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        const dismiss = e.target === e.currentTarget && pressedBackdrop.current;
        pressedBackdrop.current = true;
        if (dismiss) closeDialog();
      }}
    >
      {open && (
        <div className="qj-panel">
          <div className="qj-head">
            <span className="qj-head-icon">{searchIcon}</span>
            <input
              ref={inputRef}
              className="qj-input"
              type="text"
              role="combobox"
              aria-label={t('nav.quickJump')}
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={current >= 0 ? optionId(current) : undefined}
              placeholder={t('nav.quickJumpPlaceholder')}
              value={query}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="go"
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onInputKey}
            />
            <button type="button" className="qj-close" aria-label={t('common.close')} onClick={closeDialog}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="18" y1="6" x2="6" y2="18" />
              </svg>
            </button>
          </div>
          <div id={listId} className="qj-list" role="listbox" aria-label={t('nav.quickJumpResults')}>
            {groups.map(({ group, label }) => {
              const rows = results.map((result, index) => ({ result, index })).filter(({ result }) => result.group === group);
              if (!rows.length) return null;
              const headingId = `${listId}-${group}`;
              return (
                <div key={group} role="group" aria-labelledby={label ? headingId : undefined} className="qj-group">
                  {label && <div id={headingId} className="qj-group-label" role="presentation">{label}</div>}
                  {rows.map(({ result, index }) => (
                    <Link
                      key={result.id}
                      id={optionId(index)}
                      href={result.href}
                      prefetch={false}
                      role="option"
                      aria-selected={index === current}
                      tabIndex={-1}
                      className="qj-row"
                      data-group={result.group}
                      onMouseMove={() => setActive(index)}
                      onClick={closeDialog}
                    >
                      {result.mark && <span className="qj-mark">{result.mark}</span>}
                      <span className="qj-label">{result.label}</span>
                      {result.meta && <span className="qj-meta">{result.meta}</span>}
                      {result.group === 'search' && <span className="qj-arrow" aria-hidden="true">→</span>}
                    </Link>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </dialog>
  );
}
