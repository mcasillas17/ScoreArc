// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@/i18n/I18nProvider';
import { followTeam } from '@/lib/teamFollows';
import { track } from '@vercel/analytics';
import QuickJump from './QuickJump';
import SiteNav from './SiteNav';

const nav = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/en',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: nav.push }),
}));
vi.mock('@vercel/analytics', () => ({ track: vi.fn() }));
// Observe Next's prefetch prop; a real Link would prefetch each visible route.
vi.mock('next/link', () => ({ default: ({ prefetch, children, ...props }: React.ComponentProps<'a'> & { prefetch?: boolean }) =>
  <a {...props} data-prefetch={String(prefetch)}>{children}</a> }));

const america = { teamId: 'mex-america', competitionId: 'liga-mx', name: 'América' };

function renderQuickJump(locale: 'en' | 'es' = 'en', extra?: React.ReactNode) {
  return render(
    <I18nProvider locale={locale}>
      <button type="button">Elsewhere</button>
      <input aria-label="Elsewhere input" />
      <textarea aria-label="Elsewhere notes" />
      <div contentEditable suppressContentEditableWarning aria-label="Elsewhere editor"><span>draft</span></div>
      {extra}
      <QuickJump />
    </I18nProvider>,
  );
}

const press = (key: string, init: KeyboardEventInit = {}, target: Element = document.body) =>
  fireEvent.keyDown(target, { key, ...init });
const optionNames = () => screen.queryAllByRole('option').map((option) => option.querySelector('.qj-label')?.textContent ?? '');

describe('QuickJump', () => {
  beforeEach(() => {
    const dom = (globalThis as unknown as { jsdom: { window: Window } }).jsdom;
    vi.stubGlobal('localStorage', dom.window.localStorage);
    window.localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('stays out of the accessibility tree until it is opened', () => {
    renderQuickJump();
    expect(screen.queryByRole('dialog')).toBeNull();
    press('/');
    expect(screen.getByRole('dialog', { name: 'Quick jump' })).toBeTruthy();
    expect(track).toHaveBeenCalledWith('Feature used', { action: 'quick-jump-open' });
  });

  it('opens on / from the page, focuses the search field and filters competitions without regard to accents', () => {
    renderQuickJump();
    press('/');
    const dialog = screen.getByRole('dialog', { name: 'Quick jump' });
    const input = within(dialog).getByRole('combobox', { name: 'Quick jump' });
    expect(within(dialog).getByRole('listbox', { name: 'Quick jump results' })).toBeTruthy();
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: 'liga' } });
    const names = optionNames();
    expect(names).toContain('Liga MX');
    expect(names).toContain('Liga MX Femenil');
    expect(names.some((name) => name.includes('Premier League'))).toBe(false);

    fireEvent.change(input, { target: { value: 'LÍGA mx' } });
    expect(optionNames().slice(0, 2)).toEqual(['Liga MX', 'Liga MX Femenil']);

    const ligaMx = within(dialog).getByRole('option', { name: 'Liga MX' });
    expect(ligaMx.getAttribute('href')).toBe('/en/c/liga-mx/2026-apertura');
  });

  it('leaves / alone while the reader is typing in a field, and with a modifier held', () => {
    renderQuickJump('en', <select aria-label="Elsewhere select"><option>A</option></select>);
    const input = screen.getByLabelText('Elsewhere input');
    input.focus();
    press('/', {}, input);
    expect(screen.queryByRole('dialog')).toBeNull();

    const notes = screen.getByLabelText('Elsewhere notes');
    notes.focus();
    press('/', {}, notes);
    expect(screen.queryByRole('dialog')).toBeNull();

    const select = screen.getByLabelText('Elsewhere select');
    select.focus();
    press('/', {}, select);
    expect(screen.queryByRole('dialog')).toBeNull();

    const editor = screen.getByLabelText('Elsewhere editor');
    press('/', {}, editor.firstElementChild!);
    expect(screen.queryByRole('dialog')).toBeNull();

    for (const modifier of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      press('/', modifier);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
  });

  it('opens on Cmd+K or Ctrl+K from anywhere, toggles it closed and ignores other chords', () => {
    renderQuickJump();
    const input = screen.getByLabelText('Elsewhere input');
    input.focus();
    press('k', { ctrlKey: true, shiftKey: true }, input);
    press('k', { metaKey: true, altKey: true }, input);
    expect(screen.queryByRole('dialog')).toBeNull();

    const open = new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true });
    act(() => { input.dispatchEvent(open); });
    expect(open.defaultPrevented).toBe(true);
    expect(screen.getByRole('dialog')).toBeTruthy();

    press('k', { ctrlKey: true }, screen.getByRole('combobox'));
    expect(screen.queryByRole('dialog')).toBeNull();
    press('k', { ctrlKey: true });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('leaves Ctrl+K alone inside text fields on Apple platforms while keeping Cmd+K', () => {
    const platform = vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      renderQuickJump();
      const input = screen.getByLabelText('Elsewhere input');
      input.focus();

      const ctrlKInField = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
      act(() => { input.dispatchEvent(ctrlKInField); });
      expect(ctrlKInField.defaultPrevented).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();

      // Cmd+K still opens Quick Jump from inside the field on macOS.
      const cmdK = new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true });
      act(() => { input.dispatchEvent(cmdK); });
      expect(cmdK.defaultPrevented).toBe(true);
      expect(screen.getByRole('dialog')).toBeTruthy();

      // Inside Quick Jump's own input on macOS, Ctrl+K stays free for text editing while Cmd+K toggles closed.
      const combobox = screen.getByRole('combobox');
      const ctrlKInQuickJump = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
      act(() => { combobox.dispatchEvent(ctrlKInQuickJump); });
      expect(ctrlKInQuickJump.defaultPrevented).toBe(false);
      expect(screen.getByRole('dialog')).toBeTruthy();

      press('k', { metaKey: true }, combobox);
      expect(screen.queryByRole('dialog')).toBeNull();
      // Closing returned focus to the input, so move focus onto a non-text control.
      screen.getByRole('button', { name: 'Elsewhere' }).focus();
      press('k', { ctrlKey: true });
      expect(screen.getByRole('dialog')).toBeTruthy();
    } finally {
      platform.mockRestore();
    }
  });

  it('moves through results with the arrow keys and navigates on Enter', () => {
    renderQuickJump();
    press('/');
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'liga mx' } });

    const options = screen.getAllByRole('option');
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0].id);
    press('ArrowDown', {}, input);
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1].id);
    expect(options[1].getAttribute('aria-selected')).toBe('true');
    press('ArrowUp', {}, input);
    press('ArrowUp', {}, input);
    expect(input.getAttribute('aria-activedescendant')).toBe(options.at(-1)!.id);

    press('ArrowDown', {}, input);
    press('ArrowDown', {}, input);
    press('Enter', {}, input);
    expect(nav.push).toHaveBeenCalledWith('/en/c/liga-mx-femenil/2026-apertura');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes when a result is clicked', () => {
    renderQuickJump();
    press('/');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'liga mx' } });
    const result = screen.getByRole('option', { name: 'Liga MX Femenil' });
    expect(result.getAttribute('href')).toBe('/en/c/liga-mx-femenil/2026-apertura');
    // jsdom cannot navigate; the real Link hands the click to the app router.
    document.addEventListener('click', (e) => e.preventDefault(), { once: true });
    fireEvent.click(result);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers followed teams, matched without accents, alongside competitions', () => {
    followTeam(america);
    renderQuickJump('es');
    press('/');
    const dialog = screen.getByRole('dialog', { name: 'Acceso rápido' });
    expect(within(dialog).getByRole('listbox', { name: 'Resultados de acceso rápido' })).toBeTruthy();
    expect(within(dialog).getByRole('option', { name: /América/ }).getAttribute('href'))
      .toBe('/es/c/liga-mx/2026-apertura/team/mex-america#performance');

    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'america' } });
    const team = within(dialog).getByRole('option', { name: /América/ });
    expect(team.getAttribute('href')).toBe('/es/c/liga-mx/2026-apertura/team/mex-america#performance');
    expect(optionNames().filter((name) => name.includes('América'))).toHaveLength(1);
  });

  it('renders no images and prefetches no routes, so opening it on a cold cache requests nothing', () => {
    followTeam(america);
    renderQuickJump();
    press('/');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('option').length).toBeGreaterThan(1);
    expect(within(dialog).getByRole('option', { name: /América/ })).toBeTruthy();
    expect(dialog.querySelectorAll('img')).toHaveLength(0);

    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'liga' } });
    expect(dialog.querySelectorAll('img')).toHaveLength(0);
    // A link that prefetches its route on appearing is a request too.
    for (const row of within(dialog).getAllByRole('option')) expect(row.getAttribute('data-prefetch')).toBe('false');
  });

  it('links a team query straight to the teams directory without fetching anything', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    renderQuickJump();
    press('/');
    const input = screen.getByRole('combobox');
    expect(screen.queryByRole('option', { name: /Search teams/ })).toBeNull();

    fireEvent.change(input, { target: { value: 'Club América' } });
    const search = screen.getByRole('option', { name: /Search teams for "Club América"/ });
    expect(search.getAttribute('href')).toBe('/en/teams?q=Club%20Am%C3%A9rica');

    fireEvent.change(input, { target: { value: 'zzzz' } });
    expect(optionNames()).toHaveLength(1);
    press('Enter', {}, input);
    expect(nav.push).toHaveBeenCalledWith('/en/teams?q=zzzz');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('closes on Escape, the close button and the backdrop, and hands focus back', () => {
    renderQuickJump();
    const trigger = screen.getByRole('button', { name: 'Elsewhere' });
    trigger.focus();
    press('/', {}, trigger);
    const dialog = screen.getByRole('dialog');
    press('Escape', {}, screen.getByRole('combobox'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    press('/', {}, trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    press('/', {}, trigger);
    // A click on ::backdrop is reported on the dialog element itself.
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).toBeNull();

    press('/', {}, trigger);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(dialog.isConnected).toBe(true);
  });

  it('starts every visit with an empty search', () => {
    renderQuickJump();
    press('/');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'liga' } });
    press('Escape', {}, screen.getByRole('combobox'));
    press('/');
    expect((screen.getByRole('combobox') as HTMLInputElement).value).toBe('');
  });

  it('is opened from the desktop rail trigger in the main navigation', () => {
    render(<I18nProvider locale="en"><SiteNav /></I18nProvider>);
    const rail = screen.getByRole('navigation', { name: 'Main' });
    const trigger = within(rail).getByRole('button', { name: 'Quick jump' });
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => { trigger.click(); });
    expect(screen.getByRole('dialog', { name: 'Quick jump' })).toBeTruthy();
    expect(rail.contains(screen.getByRole('dialog'))).toBe(false);
  });
});
