import { describe, it, expect } from 'vitest';
import {
  accentStyle,
  activeCompetition,
  bottomBarItems,
  competitionHref,
  competitionSections,
  localePrefix,
  pathSection,
  siteItems,
  stripLocale,
  withLocale,
} from './SiteNav';
import { listCompetitions, resolveSeason } from '@/server/data/competitions';

/**
 * Every nav item that lights up for a path, labelled.
 *
 * The nav renders site items and, under the open competition only, that
 * competition's sections. "Exactly one active item" is a property of the two
 * lists together, so the test has to combine them the way the component does.
 */
function activeItems(pathname: string): string[] {
  const hits = siteItems('en').filter((i) => i.match(pathname)).map((i) => `site:${i.label}`);
  const rc = activeCompetition(pathname);
  if (rc) {
    for (const s of competitionSections(rc, 'en')) {
      if (s.match(pathname)) hits.push(`${rc.competition.id}:${s.label}`);
    }
  }
  return hits;
}

describe('stripLocale', () => {
  // Locale-prefixed routes are arriving with the i18n middleware. Nothing here
  // implements them; these matchers only have to stop assuming their absence.
  it('shows only admitted sections in a scores-only edition', () => {
    const rc = resolveSeason('world-cup')!;
    const scope = { ...rc, season: { ...rc.season, resources: ['scores' as const] } };
    expect(competitionSections(scope, 'en').map(s => s.href)).toEqual(['/c/world-cup/2026/matches']);
  });

  it('removes a leading two-letter locale segment', () => {
    expect(stripLocale('/es/c/liga-mx/2026-apertura/standings')).toBe('/c/liga-mx/2026-apertura/standings');
    expect(stripLocale('/es/teams')).toBe('/teams');
  });

  it('turns a bare locale into the root', () => {
    expect(stripLocale('/es')).toBe('/');
    expect(stripLocale('/en/')).toBe('/');
  });

  it('leaves an unprefixed path alone', () => {
    expect(stripLocale('/')).toBe('/');
    expect(stripLocale('/teams')).toBe('/teams');
    expect(stripLocale('/c/liga-mx')).toBe('/c/liga-mx');
  });

  // No real first segment is two letters -- the site's are c, teams, news, api
  // -- but a longer one must survive intact rather than losing its first two
  // characters.
  it('does not eat a longer first segment', () => {
    expect(stripLocale('/news')).toBe('/news');
    expect(stripLocale('/teams/anything')).toBe('/teams/anything');
  });
});

describe('activeCompetition', () => {
  it('finds the competition a workspace path is inside', () => {
    expect(activeCompetition('/c/liga-mx/2026-apertura/standings')?.competition.id).toBe('liga-mx');
  });

  it('falls back to the current season when the path names none', () => {
    const rc = activeCompetition('/c/liga-mx');
    expect(rc?.season.id).toBe(resolveSeason('liga-mx')!.season.id);
  });

  // The nav is global, so it renders on routes that have no competition at all.
  it('is undefined off the workspace routes', () => {
    expect(activeCompetition('/')).toBeUndefined();
    expect(activeCompetition('/teams')).toBeUndefined();
    expect(activeCompetition('/news')).toBeUndefined();
  });

  it('is undefined for a competition that does not exist', () => {
    expect(activeCompetition('/c/not-a-competition/2026')).toBeUndefined();
  });

  it('still resolves under a locale prefix', () => {
    const rc = activeCompetition('/es/c/world-cup/2018/standings');
    expect(rc?.competition.id).toBe('world-cup');
    expect(rc?.season.id).toBe('2018');
  });
});

describe('competitionSections', () => {
  // A league's base URL redirects to /standings, so a root item would be a
  // second link to the page below it — unless the season is a projection
  // (Liga MX 2026-apertura), which gives that root real content of its own.
  it('gives a projected league a Liguilla root item', () => {
    const rc = resolveSeason('liga-mx')!;
    expect(competitionSections(rc, 'en').map((s) => s.label)).toEqual([
      'Liguilla', 'Standings', 'Matches', 'Teams', 'Players', 'News',
    ]);
  });

  // The rule the projection is an exception to: a plain league's base URL
  // redirects to /standings, so a root item would be a second link to the
  // page below it.
  it('still gives a league with no projection no root item', () => {
    const rc = resolveSeason('premier-league')!;
    expect(competitionSections(rc, 'en').map((s) => s.label)).toEqual([
      'Standings', 'Matches', 'Teams', 'Players', 'News',
    ]);
  });

  // A cross-league cup's root shows its phase tables until the draw completes
  // and the bracket after, so "Bracket" is wrong for most of the competition.
  it('calls a phased cup\'s root Knockout', () => {
    const rc = resolveSeason('leagues-cup')!;
    expect(competitionSections(rc, 'en')[0].label).toBe('Knockout');
  });

  it('calls a straight knockout root Bracket', () => {
    const rc = resolveSeason('world-cup')!;
    expect(competitionSections(rc, 'en')[0].label).toBe('Bracket');
  });

  it('translates every label', () => {
    const rc = resolveSeason('world-cup')!;
    const en = competitionSections(rc, 'en').map((s) => s.label);
    const es = competitionSections(rc, 'es').map((s) => s.label);
    expect(es).toHaveLength(en.length);
    expect(es.every((label, i) => label !== en[i])).toBe(true);
  });

  it('points every section at a real route under the season', () => {
    const rc = resolveSeason('world-cup')!;
    const base = `/c/${rc.competition.id}/${rc.season.id}`;
    for (const s of competitionSections(rc, 'en')) expect(s.href.startsWith(base)).toBe(true);
  });

  it('keeps the season you are on rather than the current one', () => {
    const rc = activeCompetition('/c/world-cup/2018/standings')!;
    for (const s of competitionSections(rc, 'en')) {
      expect(s.href.startsWith('/c/world-cup/2018')).toBe(true);
    }
  });
});

describe('one active item, and only one', () => {
  it.each(listCompetitions().map((c) => c.id))('holds for every section of %s', (id) => {
    const rc = resolveSeason(id)!;
    for (const section of competitionSections(rc, 'en')) {
      expect(activeItems(section.href)).toEqual([`${id}:${section.label}`]);
    }
  });

  it.each(['/', '/teams', '/news'])('holds for the site route %s', (path) => {
    expect(activeItems(path)).toHaveLength(1);
  });

  it.each(['/es', '/es/teams', '/es/news', '/es/c/liga-mx/2026-apertura/matches'])(
    'holds under the locale prefix %s',
    (path) => {
      expect(activeItems(path)).toHaveLength(1);
    },
  );

  it('lights the site items in the right order', () => {
    expect(activeItems('/')).toEqual(['site:Home']);
    expect(activeItems('/teams')).toEqual(['site:Teams']);
    expect(activeItems('/news')).toEqual(['site:News']);
    expect(activeItems('/es/teams')).toEqual(['site:Teams']);
  });

  // A real route: a team detail page is reached from a competition's Teams
  // list, but its path is /team/{id} (singular). Matching only the plural left
  // the reader on a live page with nothing at all lit up in the nav.
  it('lights Teams on a team detail page', () => {
    expect(activeItems('/c/liga-mx/2026-apertura/team/mex-america')).toEqual(['liga-mx:Teams']);
    expect(activeItems('/es/c/liga-mx/2026-apertura/team/mex-america')).toEqual(['liga-mx:Teams']);
  });

  // The site-level Teams item is a different page from a competition's Teams
  // section, and both must not light at once.
  it('does not light the site Teams item inside a competition', () => {
    expect(activeItems('/c/liga-mx/2026-apertura/teams')).toEqual(['liga-mx:Teams']);
    expect(activeItems('/c/liga-mx/2026-apertura/news')).toEqual(['liga-mx:News']);
  });
});

describe('sections nest under the open competition only', () => {
  it('resolves exactly one competition for a workspace path', () => {
    const open = listCompetitions().filter(
      (c) => activeCompetition('/c/mls/2026/standings')?.competition.id === c.id,
    );
    expect(open.map((c) => c.id)).toEqual(['mls']);
  });

  it('nests nothing off the workspace routes', () => {
    for (const path of ['/', '/teams', '/news', '/es']) {
      expect(activeCompetition(path)).toBeUndefined();
    }
  });
});

describe('competitionHref', () => {
  it('preserves the season you are on for the competition you are in', () => {
    const active = activeCompetition('/c/world-cup/2018/standings');
    const wc = listCompetitions().find((c) => c.id === 'world-cup')!;
    expect(competitionHref(wc, active)).toBe('/c/world-cup/2018');
  });

  it('sends every other competition to its current season', () => {
    const active = activeCompetition('/c/world-cup/2018/standings');
    for (const c of listCompetitions()) {
      if (c.id === 'world-cup') continue;
      expect(competitionHref(c, active)).toBe(`/c/${c.id}/${c.currentSeasonId}`);
    }
  });

  it('uses the current season with no competition open', () => {
    for (const c of listCompetitions()) {
      expect(competitionHref(c, undefined)).toBe(`/c/${c.id}/${c.currentSeasonId}`);
    }
  });
});

/**
 * Where the nav points under a locale prefix.
 *
 * This branch does not implement locale routing — `codex/translation-middleware`
 * does. What it must not do is highlight the page you are on and then link you
 * out of your own language, which is what a locale-aware matcher paired with a
 * locale-blind href does. These pin both halves: unprefixed paths produce
 * byte-identical hrefs to before (so the change is inert on `main` today), and
 * a prefix already in the URL is carried, never invented.
 */
describe('locale-preserving hrefs', () => {
  it('reports no prefix on every unprefixed route', () => {
    for (const p of ['/', '/teams', '/news', '/c/liga-mx/2026-apertura/standings']) {
      expect(localePrefix(p)).toBe('');
    }
  });

  it('reports the prefix a prefixed route carries', () => {
    expect(localePrefix('/es')).toBe('/es');
    expect(localePrefix('/es/teams')).toBe('/es');
    expect(localePrefix('/en/c/world-cup/2026')).toBe('/en');
  });

  it('is the exact inverse of stripLocale', () => {
    for (const p of ['/', '/teams', '/es', '/es/teams', '/es/c/mls/2026/matches']) {
      expect(withLocale(localePrefix(p), stripLocale(p))).toBe(p);
    }
  });

  // `/es/` and `/es` are the same page but not the same string, and usePathname
  // returns the second -- so a trailing slash here would stop Home matching its
  // own link.
  it('does not give the root href a trailing slash', () => {
    expect(withLocale('/es', '/')).toBe('/es');
  });

  it('leaves every href alone with no prefix', () => {
    expect(siteItems('en').map((i) => i.href)).toEqual(['/', '/teams', '/news']);
    const rc = resolveSeason('world-cup')!;
    expect(competitionSections(rc, 'en').map((s) => s.href)).toEqual([
      '/c/world-cup/2026',
      '/c/world-cup/2026/standings',
      '/c/world-cup/2026/matches',
      '/c/world-cup/2026/teams',
      '/c/world-cup/2026/players',
      '/c/world-cup/2026/news',
    ]);
    expect(competitionHref(rc.competition, undefined)).toBe('/c/world-cup/2026');
  });

  it('keeps the reader in their language on every site item', () => {
    expect(siteItems('es', localePrefix('/es/teams')).map((i) => i.href)).toEqual([
      '/es', '/es/teams', '/es/news',
    ]);
  });

  it('keeps the reader in their language on every competition item', () => {
    const prefix = localePrefix('/es/c/world-cup/2026/standings');
    const rc = resolveSeason('world-cup')!;
    for (const s of competitionSections(rc, 'es', prefix)) {
      expect(s.href.startsWith('/es/c/world-cup/2026')).toBe(true);
    }
    expect(competitionHref(rc.competition, rc, prefix)).toBe('/es/c/world-cup/2026');
  });

  // The href moves under the prefix; the matcher still compares the stripped
  // path. An item that links to a page it would not highlight is the defect
  // this pair exists to prevent, so assert them against each other.
  it('still highlights the item it links to', () => {
    const prefix = '/es';
    for (const item of siteItems('en', prefix)) expect(item.match(item.href)).toBe(true);
    for (const c of listCompetitions()) {
      const rc = resolveSeason(c.id)!;
      for (const s of competitionSections(rc, 'en', prefix)) expect(s.match(s.href)).toBe(true);
    }
  });
});

describe('site item matching', () => {
  // `startsWith('/news')` also lights News on /newsletter. A sibling route
  // whose name merely starts with a section's is not that section.
  it('does not light a section on a route that merely shares its prefix', () => {
    const news = siteItems('en').find((i) => i.label === 'News')!;
    expect(news.match('/news')).toBe(true);
    expect(news.match('/news/2026-08-21-something')).toBe(true);
    expect(news.match('/newsletter')).toBe(false);
    const teams = siteItems('en').find((i) => i.label === 'Teams')!;
    expect(teams.match('/teams')).toBe(true);
    expect(teams.match('/teams-of-the-year')).toBe(false);
  });
});

describe('accentStyle', () => {
  it('is undefined off the workspace routes', () => {
    expect(accentStyle('/')).toBeUndefined();
    expect(accentStyle('/teams')).toBeUndefined();
    expect(accentStyle('/c/not-a-competition/2026')).toBeUndefined();
  });

  it('sets all three custom properties on a competition route', () => {
    const style = accentStyle('/c/liga-mx/2026-apertura/standings') as Record<string, string>;
    const accent = resolveSeason('liga-mx')!.competition.accent;
    expect(style).toEqual({
      '--accent': accent.base,
      '--accent-bright': accent.bright,
      '--accent-soft': accent.soft,
    });
  });

  it('survives a locale prefix', () => {
    expect(accentStyle('/es/c/liga-mx/2026-apertura/standings')).toEqual(
      accentStyle('/c/liga-mx/2026-apertura/standings'),
    );
  });
});

/**
 * The phone's bottom bar.
 *
 * It is the only navigation standing at rest on a phone, so what it shows for
 * a given path is the whole of that reader's navigation — worth pinning as a
 * pure function rather than discovering in a browser at one width.
 */
describe('bottomBarItems', () => {
  // Off a competition, the bar keeps four fixed, predictable slots flanking
  // the ScoreArc orb so tabs never shift positions under a user's thumb.
  it('keeps four fixed site slots in consistent order off a competition', () => {
    expect(bottomBarItems('/', 'en').map((t) => t.label)).toEqual(['Home', 'Teams', 'News', 'Leagues']);
    expect(bottomBarItems('/teams', 'en').map((t) => t.label)).toEqual(['Home', 'Teams', 'News', 'Leagues']);
    expect(bottomBarItems('/es/news', 'es').map((t) => t.href)).toEqual(['/es', '/es/teams', '/es/news', '/es/competitions']);
    expect(bottomBarItems('/competitions', 'en').filter((t) => t.active).map((t) => t.label)).toEqual(['Leagues']);
    expect(bottomBarItems('/nope', 'en').filter((t) => t.active)).toHaveLength(0);
  });

  it('opens each path on the dial of its section', () => {
    expect(pathSection('/')).toBe('leagues');
    expect(pathSection('/es')).toBe('leagues');
    expect(pathSection('/teams')).toBe('teams');
    expect(pathSection('/es/news')).toBe('news');
    // A competition's own Teams and News are that competition's, not the site's.
    expect(pathSection('/c/liga-mx/2026-apertura/teams')).toBe('leagues');
    expect(pathSection('/es/c/liga-mx/2026-apertura/news')).toBe('leagues');
  });

  it('caps competition bottom-bar slots to four primary sections and surfaces an active overflow section', () => {
    const tabs = bottomBarItems('/c/liga-mx/2026-apertura/standings', 'en');
    expect(tabs.map((t) => t.label)).toEqual(['Liguilla', 'Standings', 'Matches', 'Teams']);
    expect(tabs.every((t) => t.href.startsWith('/c/liga-mx/2026-apertura'))).toBe(true);

    // Visiting an overflow section (Players or News) surfaces it in slot 4 so
    // the reader always sees their current route highlighted in the bar.
    expect(bottomBarItems('/c/liga-mx/2026-apertura/players', 'en').map((t) => t.label)).toEqual([
      'Liguilla', 'Standings', 'Matches', 'Players',
    ]);
    expect(bottomBarItems('/c/liga-mx/2026-apertura/news', 'en').map((t) => t.label)).toEqual([
      'Liguilla', 'Standings', 'Matches', 'News',
    ]);
    // A plain league without a bracket keeps Standings, Matches, Teams, News.
    expect(bottomBarItems('/c/premier-league/2026-27/standings', 'en').map((t) => t.label)).toEqual([
      'Standings', 'Matches', 'Teams', 'News',
    ]);
  });

  // A cup keeps its bracket root as slot 1 in the bar.
  it('keeps a cup root in the bar', () => {
    expect(bottomBarItems('/c/world-cup/2026/matches', 'en').map((t) => t.label)).toEqual([
      'Bracket', 'Standings', 'Matches', 'Teams',
    ]);
    expect(bottomBarItems('/c/leagues-cup/2026/matches', 'en')[0].label).toBe('Knockout');
  });

  it('never carries more than four slots on any route', () => {
    const paths = ['/', '/teams', '/news', '/competitions'];
    for (const c of listCompetitions()) {
      const rc = resolveSeason(c.id)!;
      for (const s of competitionSections(rc, 'en')) paths.push(s.href);
    }
    for (const path of paths) {
      const n = bottomBarItems(path, 'en').length;
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(4);
    }
  });

  it('marks exactly one slot active on every known route', () => {
    for (const path of ['/', '/teams', '/news', '/competitions']) {
      expect(bottomBarItems(path, 'en').filter((t) => t.active)).toHaveLength(1);
    }
    const paths: string[] = [];
    for (const c of listCompetitions()) {
      const rc = resolveSeason(c.id)!;
      for (const s of competitionSections(rc, 'en')) paths.push(s.href);
    }
    for (const path of paths) {
      expect(bottomBarItems(path, 'en').filter((t) => t.active)).toHaveLength(1);
    }
  });

  // The bar is the whole nav on a phone: a slot that links somewhere it would
  // not then highlight leaves the reader on a live page with nothing lit.
  it('highlights the slot it links to', () => {
    const tabs = bottomBarItems('/c/mls/2026/matches', 'en');
    expect(tabs.find((t) => t.active)!.href).toBe('/c/mls/2026/matches');
  });

  it('lights Teams on a team detail page', () => {
    const tabs = bottomBarItems('/c/liga-mx/2026-apertura/team/mex-america', 'en');
    expect(tabs.find((t) => t.active)!.label).toBe('Teams');
  });

  it('translates every label', () => {
    expect(bottomBarItems('/es/teams', 'es').map((t) => t.label)).toEqual(['Inicio', 'Equipos', 'Noticias', 'Ligas']);
    expect(bottomBarItems('/c/liga-mx/2026-apertura/standings', 'es').map((t) => t.label)).toEqual([
      'Liguilla', 'Clasificación', 'Partidos', 'Equipos',
    ]);
  });

  // Same seam as the rail: a prefix already in the URL is carried, never
  // invented, so the bar cannot drop a Spanish reader back into English.
  it('carries a locale prefix onto every slot, and only when there is one', () => {
    expect(bottomBarItems('/es/teams', 'es').map((t) => t.href)).toEqual([
      '/es', '/es/teams', '/es/news', '/es/competitions',
    ]);
    expect(bottomBarItems('/teams', 'en').map((t) => t.href)).toEqual([
      '/', '/teams', '/news', '/competitions',
    ]);
    for (const t of bottomBarItems('/es/c/world-cup/2026/standings', 'es')) {
      expect(t.href.startsWith('/es/c/world-cup/2026')).toBe(true);
    }
  });

  it('still marks one slot active under a locale prefix', () => {
    expect(bottomBarItems('/es/c/liga-mx/2026-apertura/matches', 'es').filter((t) => t.active)).toHaveLength(1);
    expect(bottomBarItems('/es/teams', 'es').filter((t) => t.active).map((t) => t.href)).toEqual(['/es/teams']);
  });

  // The competition you are inside keeps the season you are on -- the bar must
  // not bounce a reader browsing 2018 back to 2026.
  it('keeps the season you are on', () => {
    for (const t of bottomBarItems('/c/world-cup/2018/standings', 'en')) {
      expect(t.href.startsWith('/c/world-cup/2018')).toBe(true);
    }
  });

  it('gives every slot a distinct key', () => {
    for (const path of ['/', '/teams', '/c/world-cup/2026/standings']) {
      const keys = bottomBarItems(path, 'en').map((t) => t.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

it.each(['en', 'es'])('highlights Players for directory and singular profile in %s', locale => {
  for (const suffix of ['players', 'player/ali-avila']) {
    const tabs = bottomBarItems(`/${locale}/c/world-cup/2026/${suffix}`, locale as 'en' | 'es');
    expect(tabs.filter(tab => tab.active).map(tab => tab.href)).toEqual([`/${locale}/c/world-cup/2026/players`]);
  }
});
