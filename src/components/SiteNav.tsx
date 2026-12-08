'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { hasBothCategories, inView, listCompetitions, parseView, resolveSeason, supportsResource, viewQuery } from '@/server/data/competitions';
import type { Competition, CompetitionSeason, EditionResource, View } from '@/server/data/competitions';
import { trackEvent } from '@/lib/telemetry/client';
import { useLocale, useSetLocale, useTranslations } from '@/i18n/I18nProvider';
import type { Locale } from '@/i18n/config';
import { collectionHref } from '@/i18n/pathnames';
import { getTranslator } from '@/i18n/translate';
import CompetitionMark from './CompetitionMark';
import NavDial, { onPointerRelease, type DialItem } from './NavDial';
import QuickJump, { QuickJumpTrigger } from './QuickJump';
import {
  RAIL_REACH_EXPANDED,
  SCROLL_INTENT_PX,
  LEVEL_STEP_DEG,
  SECTION_STEP_DEG,
  WHEEL_REACH,
  fanAngle,
  nextShrunk,
  restingFocus,
  splitAround,
} from './dialModel';

const ICON = {
  width: 17,
  height: 17,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

const homeIcon = <svg {...ICON}><path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z" /></svg>;
const teamsIcon = <svg {...ICON}><circle cx="9" cy="8" r="3" /><path d="M3 20a6 6 0 0 1 12 0" /><circle cx="17" cy="9" r="2.2" /><path d="M15.5 20a5 5 0 0 1 5.5-4.6" /></svg>;
const playersIcon = <svg {...ICON}><circle cx="12" cy="7" r="3.4" /><path d="M5 21a7 7 0 0 1 14 0" /></svg>;
const bracketIcon = <svg {...ICON}><path d="M6 4v4a3 3 0 0 0 3 3h2" /><path d="M6 20v-4a3 3 0 0 1 3-3h2" /><circle cx="18" cy="12" r="2" /><path d="M11 12h5" /><circle cx="5" cy="4" r="1.5" /><circle cx="5" cy="20" r="1.5" /></svg>;
const browseIcon = <svg {...ICON}><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></svg>;
const tableIcon = <svg {...ICON}><line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="14" y2="18" /></svg>;
const matchesIcon = <svg {...ICON}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /><path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" /></svg>;
const competitionsIcon = <svg {...ICON}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="4" r="1.6" fill="currentColor" /><circle cx="19" cy="16" r="1.6" fill="currentColor" /><circle cx="5" cy="16" r="1.6" fill="currentColor" /></svg>;
const newsIcon = <svg {...ICON}><path d="M4 5h16v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" /><path d="M8 8h8M8 12h8M8 16h5" /></svg>;

export interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
  match: (path: string) => boolean;
}

const LOCALE_SEGMENT = /^\/[a-z]{2}(?=\/|$)/;

/**
 * The path with any leading locale segment removed.
 *
 * Locale-prefixed routes (`/es/c/liga-mx/...`) are being introduced by the
 * i18n middleware. Every matcher here used to assume their absence — the
 * competition regex is anchored at `/c/` and the site items compare the whole
 * string — so under a prefix nothing matched: no active item, no accent, no
 * nested sections, and no error to notice it by. This does not implement
 * locale routing; it stops the nav from breaking when routing arrives.
 *
 * Only a bare two-letter segment is stripped, and no real route starts with
 * one: the site's own first segments are `c`, `teams`, `news` and `api`.
 */
export function stripLocale(pathname: string): string {
  const rest = pathname.replace(LOCALE_SEGMENT, '');
  return rest === '' ? '/' : rest;
}

/**
 * The locale segment `stripLocale` would remove, or `''`.
 *
 * Matching was made locale-aware before the hrefs were, so under `/es/teams`
 * the Teams item lit up correctly and then linked to `/teams` — highlighting
 * the page the reader is on while offering to drop them back into English.
 *
 * This preserves a prefix that is *already in the URL*; it never invents one.
 * With no prefix in the path — which is every route on `main` today — every
 * href below is byte-identical to what it was, so this is inert until locale
 * routing exists. Whether prefixed routes exist at all, and how a locale is
 * negotiated, belongs to the i18n branch (`codex/translation-middleware`), not
 * here. If that branch lands cookie-based locales with no path prefix, this
 * stays a permanent no-op; if it lands prefixes, the nav already follows them.
 * Either way `siteNav.test.ts` pins the behaviour, so the seam is visible at
 * merge instead of being discovered in the browser.
 */
export function localePrefix(pathname: string): string {
  return LOCALE_SEGMENT.exec(pathname)?.[0] ?? '';
}

/** An app-absolute href, moved under the prefix the reader is already on. */
export function withLocale(prefix: string, href: string): string {
  if (!prefix) return href;
  // `/` is the one href that must not gain a trailing slash: `/es/` and `/es`
  // are the same page but not the same string, and `usePathname` returns the
  // second, so the Home item would stop matching its own link.
  return href === '/' ? prefix : `${prefix}${href}`;
}

/** The competition whose workspace this path is inside, if any. */
export function activeCompetition(pathname: string): CompetitionSeason | undefined {
  const m = /^\/c\/([^/]+)(?:\/([^/]+))?/.exec(stripLocale(pathname));
  if (!m) return undefined;
  return resolveSeason(m[1], m[2]);
}

/**
 * The per-competition accent for a path, as inline custom properties.
 *
 * Derived from the path rather than passed down: the nav is mounted once at
 * the root and the competition layout is mounted below it, so the two would
 * otherwise disagree about which competition is open on the very route that
 * has one.
 */
export function accentStyle(pathname: string): React.CSSProperties | undefined {
  const accent = activeCompetition(pathname)?.competition.accent;
  if (!accent) return undefined;
  return {
    ['--accent' as string]: accent.base,
    ['--accent-bright' as string]: accent.bright,
    ['--accent-soft' as string]: accent.soft,
  } as React.CSSProperties;
}

/**
 * The site-wide sections, in nav order.
 *
 * Exported so the matchers are testable: inline in the component they could
 * only be exercised by rendering the whole nav, which is why the strict
 * equality below went unnoticed as a locale-prefix hazard.
 */
export function siteItems(locale: Locale, prefix = '', view: View = 'all', params = new URLSearchParams()): NavItem[] {
  const t = getTranslator(locale);
  const href = (path: string) => collectionHref(withLocale(prefix, path), params, view);
  // Exactly this page, or something below it. `startsWith('/news')` would also
  // light News on a hypothetical `/newsletter`.
  const at = (route: string) => (p: string) => {
    const path = stripLocale(p);
    return path === route || path.startsWith(`${route}/`);
  };
  return [
    { href: href('/'), label: t('nav.home'), icon: homeIcon, match: (p) => stripLocale(p) === '/' },
    { href: href('/teams'), label: t('teams.title'), icon: teamsIcon, match: at('/teams') },
    { href: href('/news'), label: t('news.title'), icon: newsIcon, match: at('/news') },
  ];
}

/**
 * The sections a competition publishes, in nav order.
 *
 * A cross-league cup's root shows its phase tables until the draw is complete
 * and the bracket after, so "Bracket" is wrong for most of the competition —
 * "Knockout" is true in both states. A league has no root item at all: its
 * base URL redirects to /standings — unless the season declares a projected
 * Liguilla, which gives the root real content and a "Liguilla" item.
 */
export function competitionSections(rc: CompetitionSeason, locale: Locale, prefix = ''): NavItem[] {
  const t = getTranslator(locale, rc.competition.id);
  // Two bases: the one the matchers compare against, which is always
  // locale-free because `stripLocale` runs first, and the one the hrefs are
  // built from, which keeps whatever prefix the reader arrived under.
  const base = `/c/${rc.competition.id}/${rc.season.id}`;
  const link = (suffix = '') => withLocale(prefix, `${base}${suffix}`);
  const hasBracket = rc.season.format.hasBracket;
  const phasedCup = !!rc.season.computedTables;
  const under = (suffix: string) => (p: string) => stripLocale(p).startsWith(`${base}${suffix}`);
  const standings: NavItem = {
    href: link('/standings'),
    label: t('sidebar.standings'),
    icon: tableIcon,
    match: under('/standings'),
  };
  const sections: [EditionResource, NavItem][] = [
    ['standings', standings],
    ['scores', { href: link('/matches'), label: t('sidebar.matches'), icon: matchesIcon, match: under('/matches') }],
    ['teams', {
      href: link('/teams'),
      label: t('sidebar.teams'),
      icon: teamsIcon,
      // Both spellings. A team detail page lives at /team/{id} (singular) and
      // is reached from /teams, so matching only the plural left the reader on
      // a real route with nothing in the nav lit up at all.
      match: (p) => under('/teams')(p) || under('/team/')(p),
    }],
    ['players', { href: link('/players'), label: t('nav.players'), icon: playersIcon,
      match: (p) => under('/players')(p) || under('/player/')(p) }],
    ['news', { href: link('/news'), label: t('sidebar.news'), icon: newsIcon, match: under('/news') }],
  ];
  const rest = sections.filter(([resource]) => supportsResource(rc.season, resource)).map(([, item]) => item);
  // A projected Liguilla gives a league's root real content of its own, so
  // it earns the root nav item leagues otherwise lack. The label stays
  // "Liguilla" after the real draw lands — truer than "Bracket" either way.
  const projection = rc.season.projection === 'liguilla';
  if (!(hasBracket && supportsResource(rc.season, 'bracket')) && !(projection && supportsResource(rc.season, 'standings'))) return rest;
  return [
    {
      href: link(),
      label: projection
        ? t('sidebar.liguilla')
        : phasedCup
          ? t('sidebar.knockout')
          : t('sidebar.bracket'),
      icon: bracketIcon,
      match: (p) => stripLocale(p) === base,
    },
    ...rest,
  ];
}

/**
 * Where a competition's nav entry points.
 *
 * The competition you are already inside keeps the season you are on — clicking
 * "World Cup" from `/c/world-cup/2018/standings` must not bounce you to 2026.
 * Every other competition opens at its current season, because there is no
 * season in the path to preserve.
 */
export function competitionSeasonId(c: Competition, active: CompetitionSeason | undefined): string {
  return active?.competition.id === c.id ? active.season.id : c.currentSeasonId;
}

export function competitionHref(
  c: Competition,
  active: CompetitionSeason | undefined,
  prefix = '',
): string {
  return withLocale(prefix, `/c/${c.id}/${competitionSeasonId(c, active)}`);
}

/** One slot in the phone's bottom bar. */
export interface BottomBarItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  href: string;
  active: boolean;
}

/** Maximum tabs flanking the centre orb in the phone's bottom bar (2 left + 2 right). */
const MAX_MOBILE_BAR_TABS = 4;

/**
 * What the phone's bottom bar shows on a given path.
 *
 * Keeps a predictable 4-slot layout (2 left, centre orb, 2 right) on every
 * route so thumb targets stay >=73px wide and never teleport between pages:
 * - Off a competition: always Home, Teams, News, and Leagues (/competitions)
 *   in fixed slots, lighting whichever page is active in place.
 * - Inside a competition: up to 4 primary sections (keeping the root bracket/
 *   Liguilla, Standings, Matches, and Teams/News). If the reader is on an
 *   overflow section (e.g. Players or News on a 6-section tournament), slot 4
 *   surfaces that active section while the open wheel lists every section.
 *
 * Pure and path-derived so slot selection is testable without rendering.
 */
export function bottomBarItems(pathname: string, locale: Locale, view: View = 'all', params = new URLSearchParams()): BottomBarItem[] {
  const prefix = localePrefix(pathname);
  const entry = (i: NavItem): BottomBarItem => ({
    key: i.href,
    label: i.label,
    icon: i.icon,
    href: i.href,
    active: i.match(pathname),
  });
  const rc = activeCompetition(pathname);
  if (rc) {
    const all = competitionSections(rc, locale, prefix).map(entry);
    if (all.length <= MAX_MOBILE_BAR_TABS) return all;
    const base = `/c/${rc.competition.id}/${rc.season.id}`;
    const hasRoot = stripLocale(all[0].href) === base;
    // Leagues without a bracket root prioritize Standings, Matches, Teams, News
    // (leaving Players in the wheel); cups with a bracket prioritize Bracket,
    // Standings, Matches, Teams (leaving Players & News in the wheel).
    const primary = hasRoot
      ? all.slice(0, MAX_MOBILE_BAR_TABS)
      : [...all.filter((s) => !stripLocale(s.href).endsWith('/players')).slice(0, MAX_MOBILE_BAR_TABS)];
    const activeTab = all.find((s) => s.active);
    if (activeTab && !primary.some((s) => s.key === activeTab.key)) {
      return [...primary.slice(0, MAX_MOBILE_BAR_TABS - 1), activeTab];
    }
    return primary;
  }
  const t = getTranslator(locale);
  const site = siteItems(locale, prefix, view, params);
  const directoryHref = collectionHref(withLocale(prefix, '/competitions'), params, view);
  const directory: NavItem = {
    href: directoryHref,
    label: t('nav.leagues'),
    icon: browseIcon,
    match: (p) => {
      const path = stripLocale(p);
      return path === '/competitions' || path.startsWith('/competitions/');
    },
  };
  return [...site, directory].map(entry);
}

/** A section of the site that has a dial of its own. */
export type DialSection = 'leagues' | 'teams' | 'players' | 'news';

/**
 * The section whose dial a path opens on.
 *
 * Teams and News have pages, and their dials belong to them. Everything else
 * — Home, Competitions, and every page of a competition — opens on the leagues.
 * Players has no page of its own: its dial is only ever picked.
 */
export function pathSection(pathname: string): DialSection {
  if (activeCompetition(pathname)) return 'leagues';
  const path = stripLocale(pathname);
  if (path === '/teams' || path.startsWith('/teams/')) return 'teams';
  if (path === '/news' || path.startsWith('/news/')) return 'news';
  return 'leagues';
}

/** The id the team list gives the first team under an initial. */
export function teamLetterId(letter: string): string {
  return `ts-${letter}`;
}

/** The arc that marks the active section: under a desktop tab, over a phone one. */
export function ArcMark() {
  return (
    <svg className="sn-arc" width="44" height="10" viewBox="0 0 44 10" fill="none" aria-hidden>
      <path d="M3 3Q22 11 41 3" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}


const MARK_SRC = '/brand/scorearc-mark-dark.svg';

/**
 * Which category the nav is showing. A collection page says so in its URL; a
 * competition, team or player page keeps a category-free URL, so there the
 * open competition's own category decides. With one category in the registry
 * there is nothing to narrow and no query to carry.
 */
export function navView(active: CompetitionSeason | undefined, viewParams: string[]): View {
  if (!hasBothCategories()) return 'all';
  if (active) return active.competition.category;
  return parseView(viewParams.length === 1 ? viewParams[0] : undefined);
}

export default function SiteNav() {
  const pathname = usePathname() ?? '/';
  const locale = useLocale();
  const setLocale = useSetLocale();
  const t = useTranslations();

  const active = activeCompetition(pathname);
  const search = useSearchParams();
  const view = navView(active, search.getAll('view'));
  const route = pathname + viewQuery(view);
  const prefix = localePrefix(pathname);
  // A competition's own filters belong to that detail page.
  const params = active ? new URLSearchParams() : search;
  const items = siteItems(locale, prefix, view, params);
  const directoryHref = collectionHref(withLocale(prefix, '/competitions'), params, view);

  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false);
  const [shrunk, setShrunk] = useState(false);
  const [position, setPosition] = useState<number | null>(null);
  // The initials the team list on this page carries, read from it when the
  // wheel opens, and the wheel's own position among them.
  const [letters, setLetters] = useState<string[]>([]);
  const [letterFocus, setLetterFocus] = useState(0);
  // The section the reader picked from the inner level, until they navigate.
  // Null is the section the page itself opens on.
  const [picked, setPicked] = useState<DialSection | null>(null);
  // The dial returns to rest, and the wheel closes, on every navigation.
  const [lastRoute, setLastRoute] = useState(route);
  if (lastRoute !== route) {
    setLastRoute(route);
    setPosition(null);
    setOpen(false);
    setPicked(null);
  }

  const section = picked ?? pathSection(pathname);
  const resource = section === 'news' || section === 'players' ? section : null;
  const competitions = listCompetitions().filter(c => inView(c, view) &&
    (!resource || supportsResource(c.seasons[competitionSeasonId(c, active)], resource)));
  const competitionAt = active ? competitions.findIndex(c => c.id === active.competition.id) : -1;
  const resting = restingFocus(competitionAt, competitions.length);
  const focus = position ?? resting;

  const centreRef = useRef<HTMLButtonElement>(null);
  const wheelRef = useRef<HTMLDivElement>(null);
  const letterTarget = useRef<HTMLElement | null>(null);
  const swallowClick = useRef(false);

  const barItems = bottomBarItems(pathname, locale, view, params);
  const [barLeft, barRight] = splitAround(barItems);
  const allCompetitionTabs = active ? competitionSections(active, locale, prefix) : [];

  const onTeams = stripLocale(pathname) === '/teams';

  // The directory can stream in or change with a local team search.
  const readLetters = useCallback(() => {
    const marks = onTeams ? Array.from(document.querySelectorAll<HTMLElement>('[data-team-letter]')) : [];
    const initials = marks.map(el => el.dataset.teamLetter!);
    const visible = [...initials].sort((a, b) => a.localeCompare(b, locale));
    setLetters(visible);
    const last = marks.findLast(el => el.getBoundingClientRect().top < 120);
    setLetterFocus(Math.max(0, visible.indexOf(last?.dataset.teamLetter ?? '')));
  }, [locale, onTeams]);
  useEffect(() => {
    readLetters();
    const content = document.getElementById('app-content');
    if (!onTeams || !content) return;
    const observer = new MutationObserver(readLetters);
    observer.observe(content, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-team-letter'] });
    return () => observer.disconnect();
  }, [onTeams, readLetters, view]);

  const openWheel = () => {
    setPosition(null);
    readLetters();
    setPicked(null);
    setOpen(true);
    trackEvent('Feature used', { action: 'nav-wheel-open' });
  };
  // Focus goes back to the centre button in the effect below, which hears
  // every way the wheel closes.
  const closeWheel = () => setOpen(false);
  /** After a destination is chosen. A no-op on desktop, where nothing is open. */
  const close = () => {
    if (open) closeWheel();
  };

  // Open, the wheel is a modal: focus moves into it, Escape leaves it, and Tab
  // stays inside it.
  useEffect(() => {
    if (!open) return;
    const root = wheelRef.current;
    const centre = centreRef.current;
    if (!root) return;
    // The crest at the top of the wheel: the open competition, or off one the
    // middle of the list. Not simply the first link — focusing a crest turns
    // the dial to it, and the wheel would open already turned to one end.
    (root.querySelector<HTMLElement>('.sn-dial [data-centre] a') ?? root.querySelector<HTMLElement>('a'))?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const stops = root.querySelectorAll<HTMLElement>('a, button');
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = document.activeElement;
      // From an end, round to the other. From outside the wheel altogether --
      // focus falls to <body> after a tap on an empty part of the disc -- back
      // in, rather than on to the page behind.
      if (e.shiftKey && (at === first || !root.contains(at))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !root.contains(at))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      // Every close path ends here: Escape, the backdrop, a chosen
      // destination, and a path that changed underneath (browser back).
      const target = letterTarget.current;
      letterTarget.current = null;
      if (target?.isConnected) target.focus({ preventScroll: true });
      else centre?.focus();
    };
  }, [open]);

  // Turning the letter dial scrolls the team list to that initial.
  const lettersOn = section === 'teams';
  const turnLetters = (next: number) => {
    const at = (f: number) => Math.round(f) % letters.length;
    if (letters.length && at(next) !== at(letterFocus)) document.getElementById(teamLetterId(letters[at(next)]))?.scrollIntoView();
    setLetterFocus(next);
  };

  // Left alone, the letter dial follows the page: it rests on the initial the
  // reader has scrolled to. Not while they are on the dial, which is then what
  // is moving the page.
  useEffect(() => {
    if (!lettersOn || hovered || open) return;
    const onScroll = () => {
      const marks = Array.from(document.querySelectorAll<HTMLElement>('[data-team-letter]'));
      const last = marks.findLast(el => el.getBoundingClientRect().top < 120);
      setLetterFocus(Math.max(0, letters.indexOf(last?.dataset.teamLetter ?? '')));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [lettersOn, hovered, open, letters]);

  // The phone bar shrinks while the reader scrolls down and returns when they
  // scroll up. `lastY` only moves on a deliberate scroll, so a slow one adds up
  // to a change of state instead of being forgotten a few pixels at a time.
  useEffect(() => {
    if (open) return;
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      // Captured per event: the updater below runs later, after `lastY` has
      // moved, and would otherwise always see a scroll of zero.
      const from = lastY;
      if (Math.abs(y - from) > SCROLL_INTENT_PX) lastY = y;
      setShrunk((prev) => nextShrunk(prev, from, y));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [open]);

  // The fan in the wheel shows the bar's items, but it stands where the old
  // drawer stood, and the drawer reported `sitenav`. `bottom-bar` stays the
  // resting bar alone, so neither dashboard series changes meaning.
  const tabLink = (tab: BottomBarItem, surface: 'bottom-bar' | 'sitenav') => (
    <Link
      key={tab.key}
      href={tab.href}
      className={`sn-tab${tab.active ? ' sn-tab--active' : ''}`}
      aria-current={tab.active ? 'page' : undefined}
      onClick={() => {
        trackEvent('Section opened', { section: tab.label, surface });
        close();
      }}
    >
      {tab.active && <ArcMark />}
      <span className="sn-tab-icon">{tab.icon}</span>
      <span className="sn-tab-label">{tab.label}</span>
    </Link>
  );

  // A dial of competitions. `into` is where its crests lead when that is not
  // the competition itself; the badge and the full name then say so, because a
  // league's crest looks the same wherever it leads.
  const competitionItems = (
    into?: { resource: 'players' | 'news'; badge: React.ReactNode; full: (name: string) => string },
  ): DialItem[] =>
    competitions.map((c) => {
      const isActive = active?.competition.id === c.id;
      const seasonId = competitionSeasonId(c, active);
      return {
        key: c.id,
        href: competitionHref(c, active, prefix) + (into ? '/' + into.resource : ''),
        label: c.shortName,
        full: into?.full(c.shortName),
        badge: into?.badge,
        current: isActive,
        mark: (
          <CompetitionMark
            logo={c.logo}
            logoInvert={c.logoInvert}
            emblem={c.emblem}
            name={c.name}
            size={isActive ? 30 : 22}
          />
        ),
        onOpen: () => trackEvent('Competition opened', { competition: c.id, season: seasonId, source: 'sitenav' }),
      };
    });
  const letterItems: DialItem[] = letters.map((letter) => ({
    key: letter,
    href: `#${teamLetterId(letter)}`,
    onOpen: () => {
      trackEvent('Feature used', { action: 'directory-letter' });
      const target = document.getElementById(teamLetterId(letter));
      if (open) letterTarget.current = target;
      else target?.focus({ preventScroll: true });
    },
    // The initial is the crest itself; a name under it would say it twice.
    label: '',
    current: false,
    mark: <span className="sn-crest-letter">{letter}</span>,
  }));
  // The outer level: what the picked section's dial holds. Never a whole list
  // of teams or players — an index of at most a couple of dozen, and the page
  // it leads to holds the rest.
  const dialItems: DialItem[] =
    section === 'teams' ? letterItems
    : section === 'news' ? competitionItems({ resource: 'news', badge: newsIcon, full: (n) => t('nav.newsOf', n) })
    : section === 'players' ? competitionItems({ resource: 'players', badge: playersIcon, full: (n) => t('nav.playersOf', n) })
    : competitionItems();
  const dial = (variant: 'rail' | 'wheel') => (
    <NavDial
      // Keyed: the collections differ in length and position.
      key={section}
      items={dialItems}
      focus={lettersOn ? letterFocus : focus}
      onFocusChange={lettersOn ? turnLetters : setPosition}
      variant={variant}
      reach={variant === 'rail' ? RAIL_REACH_EXPANDED : WHEEL_REACH}
      onNavigate={close}
      hint={variant === 'rail' ? t('nav.dialHint') : undefined}
    />
  );

  // The inner level: the site's sections. One with a page is a link to it, and
  // its dial comes with the page. Leagues and Players switch the rim in place.
  const levels: { key: string; label: string; icon: React.ReactNode; href?: string; section?: DialSection }[] = [
    { key: 'home', label: items[0].label, icon: items[0].icon, href: items[0].href },
    { key: 'teams', label: items[1].label, icon: items[1].icon, href: items[1].href, section: 'teams' },
    { key: 'leagues', label: t('nav.leagues'), icon: competitionsIcon, section: 'leagues' },
    { key: 'players', label: t('nav.players'), icon: playersIcon, section: 'players' },
    { key: 'news', label: items[2].label, icon: items[2].icon, href: items[2].href, section: 'news' },
  ];
  const levelSlots = (stepDeg: number) =>
    levels.map((lv, i) => {
      const selected = lv.section === section;
      const body = (
        <>
          <span className="sn-sec-label">{lv.label}</span>
          <span className="sn-sec-icon">{lv.icon}</span>
        </>
      );
      const pick = (next: DialSection | null) => {
        trackEvent('Section opened', { section: lv.label, surface: 'sitenav' });
        setPicked(next);
        setPosition(null);
      };
      return (
        <div key={lv.key} className="sn-level-slot" style={{ ['--a' as string]: `${fanAngle(i, levels.length, stepDeg)}deg` }}>
          {lv.href ? (
            <Link
              href={lv.href}
              className="sn-sec"
              data-selected={selected ? '' : undefined}
              aria-label={lv.label}
              aria-current={lv.href.split('?')[0] === pathname ? 'page' : undefined}
              // Its dial is the page's own, so the pick is dropped: on the
              // page already, that turns the dial back to it.
              onClick={() => { pick(null); close(); }}
            >
              {body}
            </Link>
          ) : (
            <button type="button" className="sn-sec" aria-label={lv.label} data-selected={selected ? '' : undefined} aria-pressed={selected} onClick={() => pick(lv.section ?? null)}>
              {body}
            </button>
          )}
        </div>
      );
    });

  const browse = (wheel: boolean) => (
    <Link href={directoryHref} prefetch={false} className={wheel ? 'sn-wheel-browse' : 'sn-item'}
      aria-label={t('home.digest.browse')} aria-current={stripLocale(pathname) === '/competitions' ? 'page' : undefined}
      onClick={() => {
        trackEvent('Section opened', { section: t('nav.competitions'), surface: 'sitenav' });
        close();
      }}>
      {!wheel && <span className="sn-icon">{browseIcon}</span>}
      <span className={wheel ? undefined : 'sn-label'}>{t('home.digest.browse')}</span>
    </Link>
  );

  const centreMark = active ? (
    <CompetitionMark
      logo={active.competition.logo}
      logoInvert={active.competition.logoInvert}
      emblem={active.competition.emblem}
      name={active.competition.name}
      size={30}
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={MARK_SRC} alt="" width={36} height={36} />
  );
  const expanded = hovered || pinned;
  const hasOffArcRailItems = dialItems.length > RAIL_REACH_EXPANDED * 2 + 1;

  return (
    <>
    <div
      className="sn-scrim"
      data-visible={expanded || undefined}
      aria-hidden="true"
      onClick={() => {
        setPinned(false);
        setHovered(false);
      }}
    />
    <nav
      className="sn"
      data-pinned={pinned || undefined}
      data-hover={hovered || undefined}
      aria-label={t('nav.main')}
      // Hover expands the rail, but only for a pointer that can hover: a touch
      // also "enters", and expanding under a tap would eat it. Touch readers
      // have the pin.
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') setHovered(true);
        readLetters();
      }}
      // Left alone, a dial turned away from the open competition would leave
      // the collapsed rail showing some other crest in the middle. Not for
      // touch, where lifting the finger is also a leave and would undo the
      // drag that just turned the dial.
      onPointerLeave={(e) => {
        if (e.pointerType === 'touch') return;
        setHovered(false);
        if (!pinned) {
          setPosition(null);
          setPicked(null);
        }
      }}
      // The same for the keyboard: focusing a crest turns the dial to it, and
      // tabbing on into the page would leave it there.
      onBlur={(e) => {
        if (!pinned && !e.currentTarget.contains(e.relatedTarget)) {
          setPosition(null);
          setPicked(null);
        }
      }}
    >
      <Link href={items[0].href} className="sn-brand" aria-label={t('common.scoreArcHome')}>
        {/* The delivered artwork, used as images: the lockup's kerning and its
            underline arc are the designer's. The wordmark cannot survive a
            96px rail, so CSS shows the mark alone there and the lockup when
            the rail is expanded or is the phone masthead. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="sn-mark" src={MARK_SRC} alt="" width={34} height={34} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="sn-lockup" src="/brand/scorearc-lockup-3a-dark.svg" alt="" width={300} height={104} />
      </Link>

      <button
        type="button"
        className="sn-lang"
        data-ux-action={locale === 'en' ? 'locale-es' : 'locale-en'}
        aria-label={t('nav.switchLanguage')}
        onClick={() => setLocale(locale === 'en' ? 'es' : 'en')}
      >
        {t('nav.switchLanguageCode')}
      </button>

      <div className="sn-site">
        {browse(false)}
        <QuickJumpTrigger />
      </div>

      {/* Two levels: the sections inside, the picked section's dial outside. */}
      <div className="sn-levels">{levelSlots(LEVEL_STEP_DEG)}</div>
      {dial('rail')}
      {hasOffArcRailItems && <p className="sn-dial-hint" aria-hidden="true">{t('nav.dialHint')}</p>}

      <button
        type="button"
        className="sn-pin"
        aria-pressed={pinned}
        aria-label={pinned ? t('nav.unpin') : t('nav.pin')}
        onClick={() => {
          const next = !pinned;
          trackEvent('Nav toggled', { collapsed: !next });
          setPinned(next);
        }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <polyline points="9 6 15 12 9 18" />
        </svg>
      </button>

      <a className="sn-credit" href="https://github.com/mcasillas17" target="_blank" rel="noreferrer">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 2C6.48 2 2 6.58 2 12.25c0 4.53 2.87 8.37 6.84 9.73.5.1.68-.22.68-.49 0-.24-.01-.88-.01-1.73-2.78.62-3.37-1.22-3.37-1.22-.46-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.62.07-.62 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05a9.36 9.36 0 0 1 5 0c1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.6.69.49A10.26 10.26 0 0 0 22 12.25C22 6.58 17.52 2 12 2z" /></svg>
        <span className="sn-credit-text">{t('sidebar.credit')} <strong>elOpenMike</strong></span>
      </a>
    </nav>

    {/* The phone's one control: fixed to the bottom, inside thumb reach. At
        rest it carries up to four sections either side of a centre button;
        scrolling down shrinks it to the button alone; the button, or a swipe
        up, raises the wheel. Hidden on desktop (CSS). */}
    <nav
      className="sn-tabs"
      data-shrunk={shrunk || undefined}
      data-site={active ? undefined : ''}
      aria-label={t('nav.sections')}
      // A swipe up opens the wheel. The release is heard on the window, so one
      // that ends above the bar still counts and a press is never left stale.
      onPointerDown={(e) => {
        const start = e.clientY;
        onPointerRelease(e.pointerId, (up) => {
          if (up.type !== 'pointerup' || start - up.clientY <= 24) return;
          // A swipe that ends on a tab must not also follow it.
          swallowClick.current = true;
          setTimeout(() => {
            swallowClick.current = false;
          }, 0);
          openWheel();
        });
      }}
      onClickCapture={(e) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
      // With a mouse, a swipe that starts on a tab would otherwise become the
      // browser's own link drag, which cancels the pointer.
      onDragStart={(e) => e.preventDefault()}
    >
      <svg className="sn-tabs-arch" viewBox="0 0 390 84" preserveAspectRatio="none" fill="none" aria-hidden>
        <path className="sn-tabs-arch-fill" d="M0 26Q195 2 390 26V84H0Z" />
        <path className="sn-tabs-arch-edge" d="M0 26Q195 2 390 26" />
      </svg>
      <div className="sn-tabs-group">{barLeft.map((tab) => tabLink(tab, 'bottom-bar'))}</div>
      <button
        ref={centreRef}
        type="button"
        className="sn-centre"
        aria-expanded={open}
        aria-controls="sn-wheel"
        aria-label={t('nav.openWheel')}
        onClick={openWheel}
      >
        <span className="sn-centre-mark">{centreMark}</span>
      </button>
      <div className="sn-tabs-group">{barRight.map((tab) => tabLink(tab, 'bottom-bar'))}</div>
    </nav>

    {open && (
      <div
        id="sn-wheel"
        ref={wheelRef}
        className="sn-wheel"
        role="dialog"
        aria-modal="true"
        aria-label={levels.find((lv) => lv.section === section)?.label}
      >
        <div className="sn-wheel-backdrop" aria-hidden="true" onClick={closeWheel} />
        <div className="sn-wheel-disc" aria-hidden />
        <div className="sn-wheel-top">
          {allCompetitionTabs.length > MAX_MOBILE_BAR_TABS && (
            <nav className="sn-wheel-comp-sections" aria-label={t('nav.sections')}>
              {allCompetitionTabs.map((s) => {
                const on = s.match(pathname);
                return (
                  <Link
                    key={s.href}
                    href={s.href}
                    className={`sn-wheel-pill${on ? ' sn-wheel-pill--active' : ''}`}
                    aria-current={on ? 'page' : undefined}
                    onClick={() => {
                      trackEvent('Section opened', { section: s.label, surface: 'sitenav' });
                      close();
                    }}
                  >
                    {s.label}
                  </Link>
                );
              })}
            </nav>
          )}
          {browse(true)}
        </div>
        {dial('wheel')}
        {/* The same two levels as the rail: the sections fan inside the rim. */}
        <div className="sn-wheel-sections">{levelSlots(SECTION_STEP_DEG)}</div>
        <button
          type="button"
          className="sn-wheel-hub"
          aria-label={t('nav.closeWheel')}
          onClick={closeWheel}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <line x1="6" y1="6" x2="18" y2="18" />
            <line x1="18" y1="6" x2="6" y2="18" />
          </svg>
        </button>
      </div>
    )}

    <QuickJump />
    </>
  );
}
