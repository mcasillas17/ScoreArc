// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { COMPETITIONS } from '@/server/data/competitions';
import type { BracketMatch, BracketRound } from '@/server/data/types';
import BracketInteractive, { mergeRounds } from './BracketInteractive';
import { bracketShapeFor } from './bracketShape';
import ChampionCelebration from './ChampionCelebration';
import RadialBracket from './RadialBracket';

vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));

const team = (id: string, name = `Team ${id}`, abbr = id.toUpperCase()) => ({
  id,
  name,
  abbr,
  crestUrl: null,
  placeholder: false,
});

const match = (index: number): BracketMatch => ({
  id: `quarterfinal-${index}`,
  round: 'quarterfinals',
  kickoff: '2026-08-20T00:00:00Z',
  home: team(`h${index}`),
  away: team(`a${index}`),
  homeScore: null,
  awayScore: null,
  state: 'scheduled',
  statusDetail: '',
  statusName: 'STATUS_SCHEDULED',
  minute: null,
  winnerId: null,
  note: null,
});

const rounds: BracketRound[] = [{
  slug: 'quarterfinals',
  matches: Array.from({ length: 4 }, (_, index) => match(index)),
}];

const championTeams = {
  mexico: team('mex', 'México', 'MEX'),
  canada: team('can', 'Canadá', 'CAN'),
  brazil: team('bra', 'Brasil', 'BRA'),
  japan: team('jpn', 'Japón', 'JPN'),
  germany: team('ger', 'Alemania', 'GER'),
  paraguay: team('par', 'Paraguay', 'PAR'),
  netherlands: team('ned', 'Países Bajos', 'NED'),
  morocco: team('mar', 'Marruecos', 'MAR'),
};

const championRounds: BracketRound[] = [{
  slug: 'quarterfinals',
  matches: [
    { ...match(0), home: championTeams.mexico, away: championTeams.canada },
    { ...match(1), home: championTeams.brazil, away: championTeams.japan },
    { ...match(2), home: championTeams.germany, away: championTeams.paraguay },
    { ...match(3), home: championTeams.netherlands, away: championTeams.morocco },
  ],
}];

const leaguesCup = COMPETITIONS['leagues-cup'];
const season = leaguesCup.seasons['2026'];

function bracket(
  predictionEnabled: boolean,
  readOnly: boolean,
  bracketRounds: BracketRound[] = rounds,
) {
  return (
    <I18nProvider locale="es">
      <BracketInteractive
        rounds={bracketRounds}
        apiBase="/api/leagues-cup/2026"
        teamStyle="crest"
        compId="leagues-cup"
        emblem={leaguesCup.emblem}
        championTitleKey={leaguesCup.championTitleKey}
        seasonId="2026"
        compShortName={leaguesCup.shortName}
        seasonLabel={season.label}
        shape={bracketShapeFor(season)}
        predictionEnabled={predictionEnabled}
        readOnly={readOnly}
      />
    </I18nProvider>
  );
}

async function completeChampionPrediction() {
  window.history.replaceState(null, '', '/es/c/leagues-cup/2026');
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const open = vi.spyOn(window, 'open').mockImplementation(() => null);
  render(bracket(true, false, championRounds));

  fireEvent.click(screen.getByRole('tab', { name: 'Arma tu cuadro' }));
  for (const name of ['México', 'Brasil', 'Alemania', 'Países Bajos']) {
    fireEvent.click(screen.getByRole('button', { name }));
  }

  await waitFor(() => expect(screen.getAllByRole('button', { name: 'México' })).toHaveLength(2));
  fireEvent.click(screen.getAllByRole('button', { name: 'México' })[1]);
  fireEvent.click(screen.getAllByRole('button', { name: 'Alemania' })[1]);

  await waitFor(() => expect(screen.getAllByRole('button', { name: 'México' })).toHaveLength(3));
  fireEvent.click(screen.getAllByRole('button', { name: 'México' })[2]);

  return {
    celebration: await screen.findByRole('dialog', { name: 'México — CAMPEONES' }),
    open,
  };
}

describe('bracket localization', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ['en', 'WORLD CHAMPIONS', 'Your predicted winner'],
    ['es', 'CAMPEONAS DEL MUNDO', 'Tus ganadoras previstas'],
  ] as const)('uses the women’s champion terms in %s', (locale, title, subtitle) => {
    window.history.replaceState(null, '', `/${locale}/c/liga-mx-femenil/2026-apertura`);
    render(<I18nProvider locale={locale}><ChampionCelebration
      team={team('mex-w-america', 'América', 'AME')} emblem="🏆" championTitleKey="champion.world" onClose={() => {}}
    /></I18nProvider>);
    expect(screen.getByRole('dialog', { name: `América — ${title}` })).toBeTruthy();
    expect(screen.getByText(subtitle)).toBeTruthy();
  });

  it('labels the Femenil projection and explains two legs in Spanish', () => {
    const competition = COMPETITIONS['liga-mx-femenil'];
    const edition = competition.seasons['2026-apertura'];
    const projected = [{ ...rounds[0], matches: rounds[0].matches.map(m => ({ ...m, id: 'proj-' + m.id })) }];
    render(<I18nProvider locale="es"><BracketInteractive rounds={projected} apiBase="/api/x/y" compId="liga-mx-femenil"
      seasonId={edition.id} compShortName={competition.shortName} seasonLabel={edition.label} emblem={competition.emblem} logo={competition.logo}
      shape={bracketShapeFor(edition)} predictionEnabled /></I18nProvider>);
    expect(screen.getByRole('tab', { name: 'Proyección' })).toBeDefined();
    expect(screen.getByText(/ida y vuelta/)).toBeDefined();
  });

  it('accepts newly available seeds after a poll while preserving the decided match', () => {
    const decided = { ...match(0), state: 'finished' as const, homeScore: 2, awayScore: 1, winnerId: 'h0' };
    const polled = { ...match(0), home: { ...decided.home, overallSeed: 2 }, away: { ...decided.away, overallSeed: 4 } };
    const round = (m: BracketMatch): BracketRound[] => [{ slug: 'quarterfinals', matches: [m] }];
    expect(mergeRounds(round(decided), round(polled))[0].matches[0]).toMatchObject({
      winnerId: 'h0', homeScore: 2, state: 'finished', home: { overallSeed: 2 }, away: { overallSeed: 4 },
    });
  });

  it('shares two-leg scorelines and restores the edition pick independently of live results', async () => {
    const edition = COMPETITIONS['liga-mx'].seasons['2026-apertura'];
    const uri = '/en/c/liga-mx/2026-apertura';
    window.history.replaceState(null, '', uri);
    window.localStorage.clear();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const seeded = { ...match(0), home: { ...team('ame', 'América'), overallSeed: 3 }, away: { ...team('mty', 'Monterrey'), overallSeed: 6 } };
    const renderEdition = () => render(<I18nProvider locale="en"><BracketInteractive
      rounds={[{ slug: 'quarterfinals', matches: [seeded] }]} apiBase="/api/liga-mx/2026-apertura"
      compId="liga-mx" seasonId={edition.id} compShortName="Liga MX" seasonLabel={edition.label}
      shape={bracketShapeFor(edition)} emblem="🏆" predictionEnabled poll={false} /></I18nProvider>);
    const first = renderEdition();
    fireEvent.click(screen.getByRole('tab', { name: 'Build your bracket' }));
    for (const [name, value] of [['América', '1'], ['Monterrey', '0']]) {
      for (const leg of ['Ida', 'Vuelta']) {
        fireEvent.change(screen.getByRole('textbox', { name: new RegExp(name + '.*' + leg, 'i') }), { target: { value } });
      }
    }
    expect(screen.getByText('América advances')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Share your bracket on X' }));
    const sharedText = new URL(String(open.mock.calls[0][0])).searchParams.get('text')!;
    const shared = new URL(sharedText.slice(sharedText.indexOf('http')));
    first.unmount();
    const restored = renderEdition();
    expect(screen.queryByText('América advances')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Build your bracket' }));
    expect(screen.getByText('América advances')).toBeDefined();
    restored.unmount();
    window.localStorage.clear();
    window.history.replaceState(null, '', uri + shared.search);
    renderEdition();
    expect(await screen.findByText('América advances')).toBeDefined();
    expect(screen.getByRole('tab', { name: 'Build your bracket' }).getAttribute('aria-selected')).toBe('true');
    window.history.replaceState(null, '', '/');
  });

  it('renders read-only bracket and accessibility text from the Spanish catalog', () => {
    const { container } = render(bracket(false, true));
    const html = container.innerHTML;

    expect(html).toContain('Cuadro de eliminatorias');
    expect(html).toContain('Cuartos de final');
    expect(html).toContain('aria-label="Zoom del cuadro"');
    expect(html).toContain('aria-label="Emblema de la competición"');
    expect(html).not.toContain('Knockout bracket');
    expect(html).not.toContain('Quarterfinals');
    expect(html).not.toContain('Competition emblem');
  });

  it('localizes prediction controls and shares a locale-preserving complete message', () => {
    window.history.replaceState(null, '', '/es/c/leagues-cup/2026');
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(bracket(true, false));

    expect(screen.getByRole('tablist', { name: 'Modo del cuadro' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Arma tu cuadro' }));
    fireEvent.click(screen.getByRole('button', { name: 'Compartir tu cuadro en X' }));

    expect(screen.getByText('Compartir')).toBeTruthy();
    expect(screen.getByText('Restablecer')).toBeTruthy();
    expect(screen.queryByText('Share')).toBeNull();

    const intent = new URL(String(open.mock.calls[0][0]));
    expect(intent.searchParams.get('text')).toBe(
      'Estoy armando mi cuadro de Leagues Cup 2026 en ScoreArc ⚽ — arma el tuyo: ' +
      'http://localhost:3000/es/c/leagues-cup/2026?b=e30',
    );
  });

  it.each([
    ["Men's World Cup", '2026', 'MensWorldCup2026'],
    ['Liga MX Femenil', 'Apertura 2026', 'LigaMXFemenilApertura2026'],
  ])('shares one valid hashtag for %s %s', (compShortName, seasonLabel, hashtag) => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<I18nProvider locale="es"><BracketInteractive
      rounds={rounds} apiBase="/api/leagues-cup/2026" compId="leagues-cup" seasonId="2026"
      compShortName={compShortName} seasonLabel={seasonLabel} emblem="🏆" shape={bracketShapeFor(season)} predictionEnabled
    /></I18nProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Arma tu cuadro' }));
    fireEvent.click(screen.getByRole('button', { name: 'Compartir tu cuadro en X' }));
    const intent = new URL(String(open.mock.calls[0][0]));
    expect(intent.searchParams.get('hashtags')).toBe(hashtag);
    expect(intent.searchParams.get('text')).toContain(`${compShortName} ${seasonLabel}`);
  });

  it('localizes champion celebration and canvas accessibility text', async () => {
    const { celebration } = await completeChampionPrediction();
    expect(celebration.textContent).toContain('Tu ganador previsto');
    expect(screen.getByRole('img', { name: 'Bandera del campeón' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cerrar celebración' })).toBeTruthy();
    expect(celebration.textContent).not.toContain('Your predicted winner');
    expect(document.body.innerHTML).not.toContain('Champion flag');
  });

  it('shares a complete localized champion-bearing message', async () => {
    const { open } = await completeChampionPrediction();
    fireEvent.click(screen.getByRole('button', { name: 'Compartir en X' }));
    const intent = new URL(String(open.mock.calls.at(-1)?.[0]));
    const text = intent.searchParams.get('text') ?? '';
    const messagePrefix =
      'Mi elección para ganar Leagues Cup 2026: México 🏆⚽ — arma tu cuadro en ScoreArc: ';
    expect(text.startsWith(messagePrefix)).toBe(true);
    expect(text).not.toContain('My pick to win');

    const sharedUrl = new URL(text.slice(messagePrefix.length));
    expect(sharedUrl.pathname).toBe('/es/c/leagues-cup/2026');
    expect(sharedUrl.searchParams.get('c')).toBe('MEX');
    expect(sharedUrl.searchParams.get('name')).toBe('México');
  });
});

describe('bracket resolved on load', () => {
  const decided = (
    id: string, round: BracketMatch['round'], home: ReturnType<typeof team>, away: ReturnType<typeof team>,
  ): BracketMatch => ({
    ...match(0), id, round, home, away, homeScore: 2, awayScore: 1, state: 'finished', winnerId: home.id,
  });
  const [mex, can, bra, jpn, ger, par, ned, mar] = Object.values(championTeams);
  const concluded: BracketRound[] = [
    { slug: 'quarterfinals', matches: [decided('q0', 'quarterfinals', mex, can), decided('q1', 'quarterfinals', bra, jpn), decided('q2', 'quarterfinals', ger, par), decided('q3', 'quarterfinals', ned, mar)] },
    { slug: 'semifinals', matches: [decided('s0', 'semifinals', mex, bra), decided('s1', 'semifinals', ger, ned)] },
    { slug: 'final', matches: [decided('f0', 'final', mex, ger)] },
  ];
  const motion = (reduce: boolean) => vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: reduce, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  const radial = (props: { rounds?: BracketRound[]; mode?: 'live' | 'predict' } = {}) => (
    <I18nProvider locale="en">
      <RadialBracket
        rounds={props.rounds ?? concluded} mode={props.mode} apiBase="/api/leagues-cup/2026" teamStyle="crest"
        emblem={leaguesCup.emblem} shape={bracketShapeFor(season)}
      />
    </I18nProvider>
  );

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('crowns a concluded bracket on first paint and replays it on request', () => {
    motion(false);
    vi.useFakeTimers();
    const { container } = render(radial());
    expect(container.querySelector('.champ-crown')).not.toBeNull();
    expect(container.querySelectorAll('.bracket-hop').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.bracket-hop:not(.bracket-hop--still)')).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Replay rounds' }));
    expect(container.querySelector('.champ-crown')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Replay rounds' })).toBeNull();

    act(() => { vi.advanceTimersByTime(549); });
    expect(container.querySelector('.champ-crown')).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(container.querySelectorAll('.bracket-hop:not(.bracket-hop--still)').length).toBeGreaterThan(0);
    act(() => { vi.advanceTimersByTime(550 * 3); });
    expect(container.querySelector('.champ-crown')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Replay rounds' })).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('skips a replay straight to the resolved bracket and stops its timer', () => {
    motion(false);
    vi.useFakeTimers();
    const { container, unmount } = render(radial());
    fireEvent.click(screen.getByRole('button', { name: 'Replay rounds' }));
    expect(vi.getTimerCount()).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(container.querySelector('.champ-crown')).not.toBeNull();
    expect(container.querySelectorAll('.bracket-hop:not(.bracket-hop--still)')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Replay rounds' })).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Replay rounds' }));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves out the replay control under reduced motion but still shows the crown', () => {
    motion(true);
    const { container } = render(radial());
    expect(container.querySelector('.champ-crown')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Replay rounds' })).toBeNull();
  });

  it('offers no replay in predict mode or before any round is decided', () => {
    motion(false);
    render(radial({ mode: 'predict' }));
    expect(screen.queryByRole('button', { name: 'Replay rounds' })).toBeNull();
    cleanup();
    render(radial({ rounds }));
    expect(screen.queryByRole('button', { name: 'Replay rounds' })).toBeNull();
  });

  it('stops a running replay when switched to predict mode or when reduced motion turns on', () => {
    const listeners: Array<() => void> = [];
    const mq = {
      matches: false,
      addEventListener: (_: string, fn: () => void) => { listeners.push(fn); },
      removeEventListener: (_: string, fn: () => void) => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      },
    };
    vi.stubGlobal('matchMedia', vi.fn(() => mq));
    vi.useFakeTimers();

    const { container, rerender } = render(radial());
    fireEvent.click(screen.getByRole('button', { name: 'Replay rounds' }));
    expect(vi.getTimerCount()).toBe(1);
    expect(container.querySelector('.champ-crown')).toBeNull();

    rerender(radial({ mode: 'predict' }));
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();

    rerender(radial({ mode: 'live' }));
    fireEvent.click(screen.getByRole('button', { name: 'Replay rounds' }));
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      mq.matches = true;
      for (const fn of [...listeners]) fn();
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(container.querySelector('.champ-crown')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Replay rounds' })).toBeNull();
  });

  it('localizes the replay control', () => {
    motion(false);
    render(<I18nProvider locale="es"><RadialBracket
      rounds={concluded} apiBase="/api/leagues-cup/2026" teamStyle="crest" emblem={leaguesCup.emblem}
      shape={bracketShapeFor(season)}
    /></I18nProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Repetir rondas' }));
    expect(screen.getByRole('button', { name: 'Saltar' })).toBeTruthy();
  });

  describe('outer team roundels', () => {
    const pill = (container: HTMLElement) => container.querySelector('.bracket-team-pill');
    const placeholder = { id: 'tbd', name: 'TBD', abbr: 'TBD', crestUrl: null, placeholder: true };

    it('previews a live team on hover and focus and opens its match on click or Enter', () => {
      motion(false);
      vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
      const { container } = render(radial({ rounds }));
      const disc = screen.getByRole('button', { name: 'Team h0 · Quarterfinals — Open match details' });
      expect(disc.getAttribute('tabindex')).toBe('0');
      expect(pill(container)).toBeNull();

      fireEvent.mouseEnter(disc);
      expect(pill(container)?.textContent).toBe('Team h0 · Quarterfinals');
      fireEvent.mouseLeave(disc);
      expect(pill(container)).toBeNull();
      fireEvent.focus(disc);
      expect(pill(container)?.textContent).toContain('Team h0');
      fireEvent.blur(disc);
      expect(pill(container)).toBeNull();

      fireEvent.click(disc);
      expect(screen.getByRole('dialog', { name: 'Match details' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Close match details' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.keyDown(disc, { key: 'Enter' });
      expect(screen.getByRole('dialog', { name: 'Match details' })).toBeTruthy();
    });

    it('groups the bracket SVG instead of flattening focusable roundels into an image', () => {
      motion(false);
      const { container, unmount } = render(radial({ rounds }));
      const svg = container.querySelector('svg[aria-label]');
      expect(svg?.querySelectorAll('[role="button"][tabindex="0"]').length).toBeGreaterThan(0);
      expect(svg?.getAttribute('role')).toBe('group');
      unmount();

      const predict = render(radial({ rounds, mode: 'predict' }));
      expect(predict.container.querySelector('svg[aria-label]')?.getAttribute('role')).toBe('group');
      predict.unmount();

      const staticBracket = render(radial({ rounds: [] }));
      const staticSvg = staticBracket.container.querySelector('svg[aria-label]');
      expect(staticSvg?.querySelector('[role="button"]')).toBeNull();
      expect(staticSvg?.getAttribute('role')).not.toBe('img');
    });

    it('leaves a team with no match to open as a non-interactive image', () => {
      motion(false);
      const withPlaceholder: BracketRound[] = [{
        slug: 'quarterfinals',
        matches: [{ ...match(0), away: placeholder }, match(1), match(2), match(3)],
      }];
      const { container } = render(radial({ rounds: withPlaceholder }));
      const tbd = container.querySelector('.bracket-disc[aria-label="TBD"]');
      expect(tbd?.getAttribute('role')).toBe('img');
      expect(tbd?.hasAttribute('tabindex')).toBe(false);
      fireEvent.mouseEnter(tbd!);
      expect(pill(container)).toBeNull();
    });

    it('keeps predict-mode picks on outer discs without a preview or a match dialog', () => {
      motion(false);
      const onPick = vi.fn();
      const { container } = render(
        <I18nProvider locale="en">
          <RadialBracket
            rounds={rounds} mode="predict" onPick={onPick} apiBase="/api/leagues-cup/2026" teamStyle="crest"
            emblem={leaguesCup.emblem} shape={bracketShapeFor(season)}
          />
        </I18nProvider>,
      );
      const disc = screen.getByRole('button', { name: 'Team h0' });
      fireEvent.mouseEnter(disc);
      expect(pill(container)).toBeNull();
      fireEvent.click(disc);
      expect(onPick).toHaveBeenCalledWith(0, 0, 'h0');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(container.querySelector('.bracket-hint')).toBeNull();
    });

    it("highlights only the hovered team's journey and dims everyone else", () => {
      motion(false);
      const { container } = render(radial());
      const outer = screen.getByRole('button', { name: 'México · Champions — Open match details' });
      expect(container.querySelector('.bracket-journey')).toBeNull();

      fireEvent.mouseEnter(outer);
      expect(pill(container)?.textContent).toBe('México · Champions');
      // Quarterfinal -> semifinal -> final: two elbows, each drawn glow + crisp.
      expect(container.querySelectorAll('.bracket-journey path')).toHaveLength(4);
      expect(container.querySelectorAll('.bracket-disc--focused').length).toBeGreaterThan(0);
      const dimmed = Array.from(container.querySelectorAll('.bracket-disc--dimmed'));
      expect(dimmed.length).toBeGreaterThan(0);
      expect(dimmed.every((el) => !el.getAttribute('aria-label')?.startsWith('México'))).toBe(true);

      fireEvent.mouseLeave(outer);
      expect(container.querySelector('.bracket-journey')).toBeNull();
      expect(container.querySelectorAll('.bracket-disc--dimmed')).toHaveLength(0);
      expect(container.querySelectorAll('.bracket-disc--focused')).toHaveLength(0);
    });

    it('opens the deepest match a team reached when clicking its outer disc', () => {
      motion(false);
      const fetchSpy = vi.fn(() => new Promise(() => {}));
      vi.stubGlobal('fetch', fetchSpy);
      render(radial());

      // México won QF -> SF -> Final, so clicking its outer disc opens the Final (f0).
      fireEvent.click(screen.getByRole('button', { name: 'México · Champions — Open match details' }));
      expect(fetchSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('/api/leagues-cup/2026/match/f0?'),
        expect.anything(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Close match details' }));

      // Brasil was eliminated in the semifinal, so clicking its outer disc opens its SF match (s0).
      fireEvent.click(screen.getByRole('button', { name: 'Brasil · Semifinals — Open match details' }));
      expect(fetchSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('/api/leagues-cup/2026/match/s0?'),
        expect.anything(),
      );
    });

    it('reports a knocked-out team by the last round it reached', () => {
      motion(false);
      const { container } = render(radial());
      fireEvent.mouseEnter(screen.getByRole('button', { name: 'Brasil · Semifinals — Open match details' }));
      expect(pill(container)?.textContent).toBe('Brasil · Semifinals');
    });

    it('draws quiet, localized round markers that assistive tech skips', () => {
      motion(false);
      const { container, unmount } = render(radial());
      const labels = Array.from(container.querySelectorAll('.bracket-round-label'));
      expect(labels.map((el) => el.textContent)).toEqual(['QF', 'SF', 'F']);
      expect(labels.every((el) => el.closest('[aria-hidden="true"]'))).toBe(true);
      unmount();

      const { container: es } = render(<I18nProvider locale="es"><RadialBracket
        rounds={concluded} apiBase="/api/leagues-cup/2026" teamStyle="crest" emblem={leaguesCup.emblem}
        shape={bracketShapeFor(season)}
      /></I18nProvider>);
      expect(Array.from(es.querySelectorAll('.bracket-round-label')).map((el) => el.textContent))
        .toEqual(['4tos', 'Semi', 'Final']);
      expect(within(es).getByRole('button', { name: 'México · Campeones — Ver detalles del partido' })).toBeTruthy();

      cleanup();
      const wcSeason = COMPETITIONS['world-cup'].seasons[COMPETITIONS['world-cup'].currentSeasonId];
      const { container: wcEs } = render(<I18nProvider locale="es"><RadialBracket
        rounds={[]} apiBase="/api/world-cup/2026" teamStyle="flag" emblem={COMPETITIONS['world-cup'].emblem}
        shape={bracketShapeFor(wcSeason)}
      /></I18nProvider>);
      expect(Array.from(wcEs.querySelectorAll('.bracket-round-label')).map((el) => el.textContent))
        .toEqual(['16vos', '8vos', '4tos', 'Semi', 'Final']);
    });

    it('lays the markers over the frame on the vertical axis, outside the SVG', () => {
      motion(false);
      const { container } = render(radial());
      const frame = container.querySelector('.bracket-frame')!;
      const labels = Array.from(frame.querySelectorAll<HTMLElement>('.bracket-round-label'));
      // HTML, not SVG text, so the size is real CSS px rather than viewBox units.
      expect(frame.querySelector('svg .bracket-round-label')).toBeNull();
      expect(labels).toHaveLength(3);
      expect(labels.every((el) => el.style.left === '50%')).toBe(true);
      // Outermost ring first, so each inner ring's marker sits lower in the frame.
      const tops = labels.map((el) => parseFloat(el.style.top));
      expect(tops).toEqual([...tops].sort((a, b) => a - b));
      expect(tops.every((top) => top > 0 && top < 50)).toBe(true);
    });

    it('explains the interaction below the live bracket, in the reader’s language', () => {
      motion(false);
      const { container, unmount } = render(radial());
      const hint = container.querySelector('.bracket-hint');
      expect(hint?.textContent).toBe('Select any team or match dot for scores and details');
      const svg = container.querySelector('svg')!;
      expect(svg.compareDocumentPosition(hint!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(svg.contains(hint)).toBe(false);
      unmount();

      const { container: es } = render(<I18nProvider locale="es"><RadialBracket
        rounds={concluded} apiBase="/api/leagues-cup/2026" teamStyle="crest" emblem={leaguesCup.emblem}
        shape={bracketShapeFor(season)}
      /></I18nProvider>);
      expect(es.querySelector('.bracket-hint')?.textContent)
        .toBe('Selecciona cualquier equipo o punto del cuadro para ver resultados y detalles');
    });
  });
});
