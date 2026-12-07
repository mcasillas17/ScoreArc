// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { Locale } from '@/i18n/config';
import type { StatLeader } from '@/server/data/types';
import DigestScorers, { type ScorerBoard } from './DigestScorers';

vi.mock('next/navigation', () => ({ usePathname: () => '/en', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('@/lib/telemetry/client', () => ({ trackEvent: vi.fn() }));
afterEach(cleanup);

const leader = (player: string): StatLeader => ({
  rank: 1, player, athleteId: null, teamId: 't', teamAbbr: 'AAA', teamName: 'A', teamCrestUrl: null, value: 9, matches: 5,
});

function board(n: number, hasPlayers = true): ScorerBoard {
  return {
    competition: { id: `comp-${n}`, seasonId: `s${n}`, name: `Competition ${n}`, shortName: `Short ${n}`, emblem: '⚽' },
    seasonLabel: `2026 #${n}`,
    leaders: [leader(`Scorer ${n}`)],
    hasPlayers,
  };
}

const boards = (n: number, hasPlayers = true) => Array.from({ length: n }, (_, i) => board(i + 1, hasPlayers));

function renderBoards(list: ScorerBoard[], locale: Locale = 'en') {
  return render(<I18nProvider locale={locale}><DigestScorers boards={list} /></I18nProvider>);
}

const pills = () => screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'));
const labels = () => pills().map((p) => p.querySelector('.dg-pick-label')?.textContent);

describe('DigestScorers switcher', () => {
  it('shows four labelled pills and a "+N more" toggle when there are more than four boards', () => {
    renderBoards(boards(6));
    expect(labels()).toEqual(['Short 1', 'Short 2', 'Short 3', 'Short 4']);
    const toggle = screen.getByRole('button', { name: '+2 more' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('reveals the remaining pills when expanded and switches the board on selection', () => {
    renderBoards(boards(6));
    fireEvent.click(screen.getByRole('button', { name: '+2 more' }));
    expect(pills()).toHaveLength(6);
    expect(screen.getByRole('button', { name: 'Less' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /Short 6/ }));
    expect(screen.getByText('Scorer 6')).toBeTruthy();
    expect(screen.queryByText('Scorer 1')).toBeNull();
  });

  it('keeps a selected overflow board visible after the list is collapsed', () => {
    renderBoards(boards(6));
    fireEvent.click(screen.getByRole('button', { name: '+2 more' }));
    fireEvent.click(screen.getByRole('button', { name: /Short 6/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Less' }));
    expect(labels()).toEqual(['Short 1', 'Short 2', 'Short 3', 'Short 4', 'Short 6']);
    expect(screen.getByRole('button', { name: /Short 6/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '+1 more' })).toBeTruthy();
  });

  it('has no toggle when every board fits in the first four', () => {
    renderBoards(boards(4));
    expect(pills()).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /more|Less/ })).toBeNull();
  });

  it('localizes the toggle', () => {
    renderBoards(boards(6), 'es');
    expect(screen.getByRole('button', { name: '+2 más' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '+2 más' }));
    expect(screen.getByRole('button', { name: 'Menos' })).toBeTruthy();
  });
});

describe('DigestScorers header link', () => {
  it('links to the competition players page when players are supported', () => {
    renderBoards(boards(2, true));
    const header = screen.getByText('Short 1', { selector: '.dg-bname' }).parentElement!;
    expect(within(header).getByRole('link', { name: 'All leaders →' }).getAttribute('href')).toBe('/en/c/comp-1/s1/players');
  });

  it('falls back to the standings table when players are not supported', () => {
    renderBoards(boards(2, false));
    const header = screen.getByText('Short 1', { selector: '.dg-bname' }).parentElement!;
    expect(within(header).getByRole('link', { name: 'Table →' }).getAttribute('href')).toBe('/en/c/comp-1/s1/standings');
  });
});
