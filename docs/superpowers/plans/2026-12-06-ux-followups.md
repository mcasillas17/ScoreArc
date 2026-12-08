# ScoreArc UX Follow-Ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the remaining four UX slices identified in ScoreArc's multi-skill platform critique — Home matchday relevance & balance, interactive radial brackets, 1-tap team discovery/follows & honest team-page polish, and bespoke self-hosted typography & copy precision — while preserving ScoreArc's orbital arc identity and strict test/a11y/perf gates.

**Architecture:** Four independent, shippable vertical PR milestones layered cleanly on top of `DESIGN.md` and `origin/main` (`#354` + `#355`). All changes flow through the existing `DataStore` seam, `src/i18n/messages/{en,es}.ts` catalogs, and `src/app/globals.css` tokens, keeping every page bilingual, WCAG 2.0 AA compliant, and free of horizontal overflow across `360px–1440px`.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript (strict), plain CSS (`src/app/globals.css`), Vitest + Testing Library, ESLint, `@google/design.md` CLI (`designmd lint`), `agent-browser` + axe-core.

**Spec:** `PRODUCT.md`, `VISION.md`, and `DESIGN.md` (repo root).

## Global Constraints

- **Never commit or push to `main`**; ship each milestone (or the full stack) on a feature branch off latest `origin/main`.
- **Say "match", never "fixture"** in all user-facing copy, headings, labels, and empty states.
- **Strict EN/ES catalog parity**: every user-facing string in TSX must exist in both `src/i18n/messages/en.ts` and `src/i18n/messages/es.ts` (`src/i18n/uiCopyAudit.test.ts` and `src/i18n/i18n.test.ts` fail on literal copy or missing keys).
- **Competitions config sync**: any edit to `src/server/data/competitions.ts` requires running `npm run export:competitions` and committing the updated `backend/config/competitions.json`.
- **Strict CSP (`next.config.mjs`)**: `font-src 'self' data:` — all fonts must be self-hosted (never Google Fonts CDN links); `html, body` must keep `overflow-x: clip`.
- **Accessibility & typography floor (`DESIGN.md`)**: WCAG AA `>= 4.5:1` text contrast (`>= 3:1` large/UI), `>= 12px` desktop UI legibility floor, `tabular-nums` on all scores/stats, `prefers-reduced-motion: reduce` guard on every animation, and `0` axe-core WCAG 2.0 A/AA violations.
- **Verify responsive edits across low, mid, and high widths** (`360px`, `390px`, `430px`, `560px`, `820px`, `1440px`) and keep `npx tsc --noEmit`, `npm test`, `npm run lint`, `npm run build`, and `designmd lint DESIGN.md` green.

## Review Focus

Five real-world edge cases and failure modes implied by the product that must be pinned by tests inside their owning tasks:

1. **Concluded cup direct browsing**: Marking `leagues-cup/2026` as `concluded: true` must hide it from Home (`ongoingCompetitions()`), while keeping `/en/c/leagues-cup/2026` and `/en/competitions` fully browsable and preserving `currentScopes(listCompetitions())` monitoring (Task 1).
2. **Home card cap with 0, 1, or 2+ live matches**: Balancing the 2-column match grid must show `5` cards (`1` lead + `4` paired) when 1 match leads, `6` cards (`2` live leads + `4` paired) when 2+ matches are live, and still quote the exact rendered card count in the `<h1>` headline (Task 2).
3. **Reduced-motion & live-polling bracket replay**: Clicking `Replay rounds` on a concluded bracket must work for standard motion users, remain disabled/instant when `prefers-reduced-motion: reduce` is active, and never break predict-mode clicks or live 10s polling on active brackets (Task 4 & Task 5).
4. **Team page when ESPN schedule or standing is partial/raw**: `TeamHeader` must still preserve escaped fallback prose when `standing` is `null` (not overwrite unrecognized prose with `competition.name`), and `TeamPerformance` must show `RECENT FORM` when `next` is `null` without hiding recent form chips (Task 7).
5. **Global Quick Jump keyboard conflict**: Pressing `/` while focused inside an `<input>`, `<textarea>`, `<select>`, or `contenteditable` (such as `/teams` search or Liguilla score inputs) must NOT hijack typing and open the quick-jump dialog (Task 8).

---

## File Structure

| Milestone | Files Modified / Created | Responsibility |
|---|---|---|
| **A — Home Matchday** | `src/server/data/competitions.ts`, `backend/config/competitions.json`, `src/server/data/competitions.test.ts` | Retire concluded `leagues-cup/2026` from Home digest while keeping edition browsable |
| **A — Home Matchday** | `src/server/data/homeDigest.ts`, `src/app/[locale]/page.tsx`, `src/app/[locale]/page.test.tsx`, `src/components/DigestScorers.tsx`, `src/app/globals.css`, `src/i18n/messages/{en,es}.ts` | Zero-orphan Home match grid (`5` vs `6`), `"More matches"` overflow cue, active-first scorer ordering, top-4 labeled pill switcher + `"More"` toggle, `/players` link |
| **B — Radial Bracket** | `src/components/RadialBracket.tsx`, `src/components/BracketInteractive.tsx`, `src/components/BracketI18n.test.tsx`, `src/app/globals.css`, `src/i18n/messages/{en,es}.ts` | Instant resolved state on concluded brackets, `Replay rounds`/`Skip` control, interactive outer team roundels (hover/focus label + journey highlight + match open), radial round labels (`R32`–`F`), micro-hint |
| **C — Teams & Quick Jump** | `src/components/TeamSearch.tsx`, `src/components/TeamSearch.test.tsx`, `src/components/TeamPerformance.tsx`, `src/components/TeamPerformance.test.tsx`, `src/components/TeamHeader.tsx`, `src/components/TeamNewsI18n.test.tsx`, `src/app/[locale]/c/[comp]/[season]/team/[teamId]/page.tsx`, `src/components/QuickJump.tsx` *(new)*, `src/components/QuickJump.test.tsx` *(new)*, `src/components/SiteNav.tsx`, `src/app/globals.css`, `src/i18n/messages/{en,es}.ts` | Always-available Follow toggles on `/teams`, truthful team headings & formatted W/D/L record, clean league display name, inline Retry on partial schedule notices, `/` & `⌘K` Quick Jump dialog |
| **D — Typography & Copy** | `src/app/fonts/instrument-sans-*.woff2` *(new)*, `src/app/globals.css`, `DESIGN.md`, `src/components/UpcomingBanner.tsx`, `src/components/StandingsLive.tsx`, `src/app/[locale]/c/[comp]/[season]/standings/page.test.tsx`, `src/i18n/messages/{en,es}.ts` | Self-hosted **Instrument Sans** (`latin` + `latin-ext`) replacing `GeistVF.woff`, honest `"This Week"` banner heading when live/finished matches exist, accurate league form footnote copy |

---

## Milestone A: Home Matchday Relevance & Balance

### Task 1: Retire Concluded `leagues-cup/2026` from Home & Order Scorer Boards by Active Priority

**Files:**
- Modify: `src/server/data/competitions.ts:276-285`
- Regenerate: `backend/config/competitions.json` (via `npm run export:competitions`)
- Modify: `src/server/data/homeDigest.ts:50-75`
- Test: `src/server/data/competitions.test.ts:13-22`
- Test: `src/app/[locale]/page.test.tsx`

**Interfaces:**
- Consumes: `ongoingCompetitions()` from `src/server/data/competitions.ts`, `digestMatches()` from `src/server/data/homeDigest.ts`
- Produces: `leagues-cup` season `'2026'` carries `concluded: true`; `loadDigestSports()` orders scorer boards so competitions appearing in the current matchday `matches` pool lead ahead of quieter competitions.

- [ ] **Step 1: Write failing tests for concluded `leagues-cup/2026` and active-first scorer board ordering**

In `src/server/data/competitions.test.ts`:
- Assert `ongoingCompetitions().map(c => c.id)` excludes `'leagues-cup'` while `listCompetitions().map(c => c.id)` still includes `'leagues-cup'` and `resolveSeason('leagues-cup', '2026')` stays defined (Review Focus #1).

In `src/app/[locale]/page.test.tsx`:
- Add test `'orders scorer boards with competitions playing today ahead of idle ones'`: stub `getLiveWindow` to return a live match only for `SECOND` (`ongoing[1]`) and `getLeaders` to return 1 scorer for both `FIRST` and `SECOND`; assert `SECOND`'s short name appears as the active board (`dg-bname`) ahead of `FIRST`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/server/data/competitions.test.ts src/app/[locale]/page.test.tsx`
Expected: FAIL (`leagues-cup` still present in `ongoingCompetitions()`; `FIRST` still leads `dg-bname`).

- [ ] **Step 3: Mark `leagues-cup/2026` concluded, export backend JSON, and sort `boards` by active matchday competitions**

- In `src/server/data/competitions.ts`, add `concluded: true` to `COMPETITIONS['leagues-cup'].seasons['2026']`.
- Run `npm run export:competitions` so `backend/config/competitions.json` stays in exact sync.
- In `src/server/data/homeDigest.ts`, compute `activeCompIds` from `matches` (`shown` first, then remaining live/upcoming pool), and sort `boards.rows` so active-matchday competitions appear first while preserving original registry order as tie-breaker.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/server/data/competitions.test.ts src/app/[locale]/page.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/data/competitions.ts backend/config/competitions.json src/server/data/competitions.test.ts src/server/data/homeDigest.ts src/app/[locale]/page.test.tsx
git commit -m "feat(home): retire concluded Leagues Cup 2026 and prioritize active scorer boards"
```

---

### Task 2: Eliminate Home Orphan Match Grid Slot & Surface `"More matches"` Overflow Link

**Files:**
- Modify: `src/server/data/homeDigest.ts:14-17,85-105`
- Modify: `src/app/[locale]/page.tsx:55-76`
- Modify: `src/i18n/messages/en.ts`, `src/i18n/messages/es.ts`
- Modify: `src/app/globals.css` (`.dg-more-matches`)
- Test: `src/app/[locale]/page.test.tsx`

**Interfaces:**
- Produces: `loadDigestSports().matches` resolves to `{ headline: string; shown: LiveEntry[]; overflowCount: number; moreHref: string | null; coverage: Coverage }`.
- Grid cap rule (Review Focus #2): when `pool` has `>= 2` live matches (so `isLead` renders 2 full-width lead cards), cap at `6` (`2` leads + `4` paired); otherwise (1 full-width lead card), cap at `5` (`1` lead + `4` paired) so the 2-column desktop grid never leaves an orphan half-row.

- [ ] **Step 1: Write failing tests for balanced 5-vs-6 cap and overflow link**

In `src/app/[locale]/page.test.tsx`:
- Add test `'shows 5 cards (1 lead + 4 paired) on scheduled matchdays and links to more matches when pool overflows'`: stub `getLiveWindow` with 7 scheduled matches inside 24h; assert `matchIds(html)` has length `5`, and `html` contains a localized `"More matches"` link pointing to the top competition's `/matches` route (or `/competitions`).
- Confirm existing test `'counts the cap, not the pool, when more are live than fit'` (8 live matches → 6 cards, `"6 matches live right now."`) continues passing unchanged.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run src/app/[locale]/page.test.tsx -t "shows 5 cards"`
Expected: FAIL (currently slices 6 scheduled cards and renders no overflow link).

- [ ] **Step 3: Implement balanced cap in `homeDigest.ts` and render quiet overflow link in `page.tsx`**

- Add catalog keys in `en.ts` / `es.ts`:
  - `'home.digest.moreMatches': (count: number) => \`+\${count} more today\`` / `\`+\${count} más hoy\``
- In `digestMatches()` (`src/server/data/homeDigest.ts`):
  - Compute `twoLeads = pool.length >= 2 && pool[0].match.state === 'live' && pool[1].match.state === 'live'`.
  - `cap = twoLeads ? 6 : 5`; `shown = pool.slice(0, cap)`; `overflowCount = Math.max(0, pool.length - shown.length)`.
  - Compute `moreHref` from the first overflow match's competition `/c/${comp}/${season}/matches` (when present).
- In `src/app/[locale]/page.tsx`: when `overflowCount > 0 && moreHref`, render a clean quiet link directly below `<DigestMatches>` (`className="dg-more dg-more-matches"`).

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run src/app/[locale]/page.test.tsx src/i18n/i18n.test.ts src/i18n/uiCopyAudit.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/server/data/homeDigest.ts src/app/[locale]/page.tsx src/app/[locale]/page.test.tsx src/app/globals.css src/i18n/messages/en.ts src/i18n/messages/es.ts
git commit -m "feat(home): balance matchday grid to avoid orphan slot and surface overflow link"
```

---

### Task 3: Replace 14-Icon Scorer Dump with Labeled Top-4 Pills + Compact `"More"` Switcher & `/players` Link

**Files:**
- Modify: `src/components/DigestScorers.tsx`
- Modify: `src/server/data/liveFeed.ts` (expose `hasPlayers?: boolean` on `LiveEntry['competition']` or pass from `homeDigest.ts`)
- Modify: `src/app/globals.css` (`.dg-switch`, `.dg-pick`, `.dg-pick-label`, `.dg-pick-more`)
- Modify: `src/i18n/messages/en.ts`, `src/i18n/messages/es.ts`
- Test: `src/app/[locale]/page.test.tsx` (update `.dg-pick` expectation for collapsed-by-default `"More"` disclosure) + new `src/components/DigestScorers.test.tsx`

**Interfaces:**
- Consumes: `ScorerBoard[]` (already ordered active-first by Task 1), extended with `playersHref?: string`.
- Produces: Top `4` boards render as labeled pill buttons (`crest + competition.shortName`, `min-height: 40px`); when `boards.length > 4`, a single `More (+N)` toggle button expands/collapses the remaining labeled pills; board header action links to `/${locale}/c/${id}/${seasonId}/players` (`t('home.digest.allLeaders')`) when `players` is supported, falling back to `/standings` (`t('home.digest.table')`).

- [ ] **Step 1: Write failing tests in `src/components/DigestScorers.test.tsx`**

- Renders at most 4 competition pills initially plus a `More (+N)` toggle when `boards.length > 4`, displaying visible `shortName` labels on every pill.
- Clicking `More` reveals all remaining competition pills; selecting one updates the displayed leaderboard.
- Header CTA links to `/players` when `hasPlayers` is true and `/standings` when false.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/components/DigestScorers.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement labeled top-4 pill switcher and `/players` link in `DigestScorers.tsx` + `globals.css` + i18n**

- Add catalog keys in `en.ts` / `es.ts`:
  - `'home.digest.moreBoards': (count: number) => \`+\${count} more\`` / `\`+\${count} más\``
  - `'home.digest.fewerBoards': 'Less'` / `'Menos'`
  - `'home.digest.allLeaders': 'All leaders →'` / `'Ver líderes →'`
- Update `DigestScorers.tsx` to render the first 4 boards (plus the currently selected board if outside the top 4) as labeled pills and disclose the rest behind `<button aria-expanded={expanded}>`.
- Update `src/app/[locale]/page.test.tsx` scorer switcher test to assert top-4 + overflow toggle.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/components/DigestScorers.test.tsx src/app/[locale]/page.test.tsx src/i18n/i18n.test.ts src/i18n/uiCopyAudit.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/DigestScorers.tsx src/components/DigestScorers.test.tsx src/server/data/homeDigest.ts src/server/data/liveFeed.ts src/app/[locale]/page.test.tsx src/app/globals.css src/i18n/messages/en.ts src/i18n/messages/es.ts
git commit -m "feat(home): replace unlabelled scorer icon grid with top-4 labeled pills and players link"
```

---

## Milestone B: Radial Bracket Interactivity

### Task 4: Instant Resolved Bracket on Load + Optional `Replay rounds` / `Skip` Control

**Files:**
- Modify: `src/components/RadialBracket.tsx:195-240`
- Modify: `src/app/globals.css` (`.bracket-replay-bar`, `.bracket-replay-btn`)
- Modify: `src/i18n/messages/en.ts`, `src/i18n/messages/es.ts`
- Test: `src/components/BracketI18n.test.tsx`

**Interfaces:**
- Consumes: `RadialBracket` props (`rounds`, `mode`, `shape`, `championNode`).
- Produces:
  - When a tournament already has a decided `championNode` (e.g., WC 2026 & historical editions) OR `prefers-reduced-motion: reduce` is active, `RadialBracket` initializes `simRound` directly to `simTarget` (final crowned state immediately on frame 1).
  - Provides a compact, accessible `<button>` below the bracket: **`Replay rounds`** when resting at `simTarget` (steps at `550ms`/round from `0` to `simTarget`), switching to **`Skip`** while replaying (snaps immediately to `simTarget`). Hidden in `predict` mode and when `maxDepth === 0` or `prefers-reduced-motion: reduce` (Review Focus #3).

- [ ] **Step 1: Write failing tests in `src/components/BracketI18n.test.tsx`**

- Render a concluded bracket with a decided final winner (standard motion `matchMedia.matches = false`): assert the champion crown (`champ-crown`) is rendered immediately without waiting for timers, and a `Replay rounds` button is present.
- Click `Replay rounds`: assert button changes to `Skip`; click `Skip`: assert `champ-crown` returns immediately.
- With `prefers-reduced-motion: reduce` (`matches: true`), assert `champ-crown` renders immediately and `Replay rounds` is omitted.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run src/components/BracketI18n.test.tsx`
Expected: FAIL (`simRound` currently starts at `0` for 10s with no `Replay rounds`/`Skip` button).

- [ ] **Step 3: Implement instant-resolved initial state and `Replay rounds`/`Skip` control in `RadialBracket.tsx`**

- Add catalog keys in `en.ts` / `es.ts`:
  - `'bracket.replay': 'Replay rounds'` / `'Repetir rondas'`
  - `'bracket.skipReplay': 'Skip'` / `'Saltar'`
- Initialize `simRound` directly to `simTarget` on mount so both concluded tournaments (WC 2026, historical editions) and active knockouts show their current resolved state on frame 1; run the animated `550ms`/step round-by-round playback only when the reader clicks `Replay rounds` (suppressed when `prefers-reduced-motion: reduce` is active).
- Cleanly cancel the replay interval on unmount, `Skip`, or switching to `predict` mode.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run src/components/BracketI18n.test.tsx src/i18n/i18n.test.ts src/i18n/uiCopyAudit.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/RadialBracket.tsx src/components/BracketI18n.test.tsx src/app/globals.css src/i18n/messages/en.ts src/i18n/messages/es.ts
git commit -m "feat(bracket): render resolved brackets immediately with optional replay control"
```

---

### Task 5: Interactive Outer Team Roundels, Team-Journey Highlight & Subtle Radial Round Labels

**Files:**
- Modify: `src/components/RadialBracket.tsx` (`OuterTeam`, hover/focus state `focusedTeamId`, round markers, micro-hint)
- Modify: `src/app/globals.css` (`.bracket-round-label`, `.bracket-team-pill`, `.bracket-hint`, `.bracket-disc--focused`, `.bracket-disc--dimmed`)
- Modify: `src/i18n/messages/en.ts`, `src/i18n/messages/es.ts`
- Test: `src/components/BracketI18n.test.tsx`

**Interfaces:**
- Produces:
  - In `live` mode, hovering or focusing an outer `OuterTeam` roundel highlights that team's journey connectors and displays a crisp floating team label pill (`.bracket-team-pill`) at the top of the bracket frame (`Team Name · Round reached`); clicking an outer roundel opens that team's deepest played/scheduled bracket match via `handleView()`.
  - Predict mode click semantics (`onPick`) and Liguilla `tieControls.open` remain 100% unchanged.
  - Renders quiet radial round abbreviations (`R32`, `R16`, `QF`, `SF`, `F` — localized via `roundLabelKey`) along the vertical top axis of each ring (`aria-hidden="true"`) and a 1-line micro-hint below the bracket (`t('bracket.interactHint')`).

- [ ] **Step 1: Write failing tests in `src/components/BracketI18n.test.tsx`**

- In live mode (`predictionEnabled={false}`), outer team discs carry `role="button"` and `tabIndex={0}` when attached to a real match; focusing/hovering displays the team's name in `.bracket-team-pill`, and clicking opens the match detail dialog.
- In predict mode (`predictionEnabled={true}`), clicking an outer team still invokes predict picks without opening a match detail dialog.
- Micro-hint text renders below the bracket SVG.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run src/components/BracketI18n.test.tsx`
Expected: FAIL (live-mode outer discs are currently non-interactive `role="img"` and no `.bracket-team-pill` or micro-hint exists).

- [ ] **Step 3: Implement live outer-disc interaction, journey highlight, radial round ticks, and micro-hint**

- Add catalog keys in `en.ts` / `es.ts`:
  - `'bracket.interactHint': 'Select any team or match dot for scores and details'` / `'Selecciona cualquier equipo o punto del cuadro para ver resultados y detalles'`
- Keep every non-interactive placeholder `<g>` with `role="img"` so axe-core stays at `0` `aria-prohibited-attr` violations.
- Ensure `.bracket-round-label` meets `>= 4.5:1` contrast (or stays `aria-hidden` quiet guide >= `12px` viewBox equivalent) and respects `prefers-reduced-motion: reduce`.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run src/components/BracketI18n.test.tsx src/components/bracketTrophy.test.tsx src/i18n/i18n.test.ts src/i18n/uiCopyAudit.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/RadialBracket.tsx src/components/BracketI18n.test.tsx src/app/globals.css src/i18n/messages/en.ts src/i18n/messages/es.ts
git commit -m "feat(bracket): make outer team roundels interactive with journey highlight and round markers"
```

---

## Milestone C: Team Discovery, Follows & Team Page Polish

### Task 6: Enable 1-Tap Follow While Browsing `/teams` & Improve Competition Arc Discoverability

**Files:**
- Modify: `src/components/TeamSearch.tsx:125-225`
- Modify: `src/app/globals.css` (`.ts-result`, `.ts-follow-compact`, `.ts-arc-name`, `.ts-arc-sub`)
- Test: `src/components/TeamSearch.test.tsx`

**Interfaces:**
- Consumes: `FollowTeamToggle`, `TeamFollowsNotice` from `src/components/FollowTeamButton.tsx`.
- Produces:
  - Every team card on `/teams` renders a compact 1-tap `FollowTeamToggle` (`min-height: 44px`, star/bookmark or crisp compact text) during normal browsing as well as search, while keeping each team card link and follow button unambiguously labeled for shared names like `América, Liga MX` vs `América, Liga MX Femenil`.
  - Hovering/focusing any competition roundel on the parabolic `.ts-arc` previews that competition's name live in `.ts-arc-name` (returning to the selected competition name on leave/blur), removing mystery-meat trial-and-error clicks while preserving the signature parabolic arc.

- [ ] **Step 1: Write failing tests in `src/components/TeamSearch.test.tsx`**

- Render `/en/teams` with an empty query (`q=""`): assert follow toggle buttons are rendered for visible teams immediately without typing into the search box, and clicking one persists to `localStorage` (`TEAM_FOLLOWS_KEY`).
- Hovering/focusing a competition roundel previews its name in `.ts-arc-name`, and mouse-leave restores `"All competitions"` (or the active filter name).

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run src/components/TeamSearch.test.tsx`
Expected: FAIL (`FollowTeamToggle` currently gated on `{searching && ...}`).

- [ ] **Step 3: Render always-available follow toggle on `/teams` cards and hover/focus preview on `.ts-arc`**

- Update `TeamSearch.tsx` to render `<li className="ts-result">` + `<FollowTeamToggle>` unconditionally (keeping `TeamFollowsNotice` visible whenever `notice !== null`), and add `previewCompId` state driven by `onMouseEnter`/`onFocus` & `onMouseLeave`/`onBlur` on `.ts-roundel`.
- Style `.ts-result` cleanly in `src/app/globals.css` so card name + compact follow toggle align gracefully at `360px`, `390px`, `760px`, and `1440px` without wrapping or overflow.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run src/components/TeamSearch.test.tsx src/components/TeamNewsI18n.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/TeamSearch.tsx src/components/TeamSearch.test.tsx src/app/globals.css
git commit -m "feat(teams): enable 1-tap follow while browsing and preview competition arc labels"
```

---

### Task 7: Honest Team Page Headings, Normalized Competition Names, Labeled W·D·L Record & Schedule Retry

**Files:**
- Modify: `src/components/TeamHeader.tsx`
- Modify: `src/components/TeamPerformance.tsx`
- Create: `src/components/ScheduleUnavailableNotice.tsx` *(tiny client component with `router.refresh()` Retry button)*
- Modify: `src/app/[locale]/c/[comp]/[season]/team/[teamId]/page.tsx`
- Modify: `src/app/globals.css` (`.tp-notice-bar`, `.tp-retry`, `.tp-form-button--latest`)
- Modify: `src/i18n/messages/en.ts`, `src/i18n/messages/es.ts`
- Test: `src/components/TeamNewsI18n.test.tsx`, `src/components/TeamPerformance.test.tsx`

**Interfaces:**
- `TeamHeader` accepts optional `competitionName?: string` (passed from `TeamPage` as `rc.competition.name`). When `profile.standing` is structured (`{ rank, competition }`), display `competitionName ?? profile.standing.competition` so raw ESPN names (`Mexican Liga BBVA MX`) display as `Liga MX`; when `profile.standing` is `null`, preserve escaped `profile.standingSummary` verbatim (Review Focus #4).
- `TeamHeader` formats `W-D-L` numeric summary (`/^(\d+)-(\d+)-(\d+)$/`) using localized abbreviations (`9W · 6D · 2L` / `9G · 6E · 2P`).
- `TeamPerformance` renders `t('team.recentForm')` when `next === null` and `t('team.formAndNextMatch')` when `next !== null`, and visually marks the newest form chip (`tp-form-button--latest` ring).
- `ScheduleUnavailableNotice` renders an info banner with a `Retry` button (`useRouter().refresh()`).

- [ ] **Step 1: Write failing tests in `TeamNewsI18n.test.tsx` and `TeamPerformance.test.tsx`**

- In `TeamNewsI18n.test.tsx`:
  - Assert passing `competitionName="Liga MX"` renders `'1.º en Liga MX'` instead of `'1.º en Mexican Liga BBVA MX'`, while omitting `competitionName` preserves existing fallback behavior and `standing: null` still renders escaped `standingSummary` verbatim (Review Focus #4).
  - Assert record `'3-1-0'` renders `'3G · 1E · 0P'` in `es` and `'3W · 1D · 0L'` in `en`.
- In `TeamPerformance.test.tsx`:
  - Assert heading reads `'Recent form'` when `next` is `null`, and `'Form and next match'` when `next` is provided.
  - Assert the first (newest) form chip carries `.tp-form-button--latest`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run src/components/TeamNewsI18n.test.tsx src/components/TeamPerformance.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `TeamHeader`, `TeamPerformance`, `ScheduleUnavailableNotice`, and i18n keys**

- Add catalog keys in `en.ts` / `es.ts`:
  - `'team.recentForm': 'Recent form'` / `'Forma reciente'`
  - `'team.recordWdl': (w: string, d: string, l: string) => \`\${w}W · \${d}D · \${l}L\`` / `\`\${w}G · \${d}E · \${l}P\``
  - `'common.retry': 'Retry'` / `'Reintentar'`
- Keep `TeamNewsI18n.test.tsx`'s existing test that omits `competitionName` passing by falling back to `profile.standing.competition`, while `team/[teamId]/page.tsx` passes `competitionName={rc.competition.name}`.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run src/components/TeamNewsI18n.test.tsx src/components/TeamPerformance.test.tsx src/app/[locale]/c/[comp]/[season]/team/[teamId]/page.test.tsx src/i18n/i18n.test.ts src/i18n/uiCopyAudit.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/TeamHeader.tsx src/components/TeamPerformance.tsx src/components/ScheduleUnavailableNotice.tsx src/app/[locale]/c/[comp]/[season]/team/[teamId]/page.tsx src/components/TeamNewsI18n.test.tsx src/components/TeamPerformance.test.tsx src/app/globals.css src/i18n/messages/en.ts src/i18n/messages/es.ts
git commit -m "feat(team): align form heading, normalize league label, format WDL record, and add schedule retry"
```

---

### Task 8: Lightweight Global Quick Jump (`/` or `⌘K`) Across Competitions & Followed Teams

**Files:**
- Create: `src/components/QuickJump.tsx`
- Create: `src/components/QuickJump.test.tsx`
- Modify: `src/components/SiteNav.tsx` (mount `<QuickJump />` and add subtle desktop rail search trigger button)
- Modify: `src/app/globals.css` (`.qj-*` frosted pitch-glass `<dialog>` styles + `overscroll-behavior: contain`)
- Modify: `src/i18n/messages/en.ts`, `src/i18n/messages/es.ts`

**Interfaces:**
- Produces: `QuickJump` client component using a native `<dialog>` (`showModal()` + backdrop light-dismiss + `Escape`) that searches all `listCompetitions()` (accent-folded) plus the user's followed teams (`useTeamFollows()`) and a direct `"Search all teams →"` link to `/${locale}/teams?q=...` — **zero extra network fetches on open**.
- Opens on `Cmd+K` / `Ctrl+K`, or `/` ONLY when `document.activeElement` is NOT an `<input>`, `<textarea>`, `<select>`, or `[contenteditable]` (Review Focus #5).

- [ ] **Step 1: Write failing tests in `src/components/QuickJump.test.tsx`**

- Pressing `/` on `document.body` opens the dialog (`role="dialog"`), filters competitions accent-insensitively (`"liga"` → Liga MX & Liga MX Femenil), and arrow/Enter or clicking a result navigates and closes.
- Pressing `/` while focus is inside an `<input>` does NOT open the dialog (Review Focus #5).
- Typing a team query offers a direct `"Search all teams"` link carrying `?q=<query>` to `/${locale}/teams?q=...`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run src/components/QuickJump.test.tsx`
Expected: FAIL (`QuickJump.tsx` does not exist yet).

- [ ] **Step 3: Implement `QuickJump.tsx`, wire into `SiteNav.tsx`, style in `globals.css`, and add i18n keys**

- Add catalog keys in `en.ts` / `es.ts`:
  - `'nav.quickJump': 'Quick jump'` / `'Acceso rápido'`
  - `'nav.quickJumpPlaceholder': 'Jump to a competition or search teams…'` / `'Ir a una competición o buscar equipos…'`
  - `'nav.quickJumpSearchTeams': (query: string) => \`Search teams for "\${query}"\`` / `\`Buscar equipos para "\${query}"\``
- Use native `<dialog>` with `overscroll-behavior: contain` on both `dialog:modal` and `dialog::backdrop` (Modern Web Guidance), frosted pitch glass (`--glass-surface` + `backdrop-filter: blur(18px)`), and `44px` close/result touch targets.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run src/components/QuickJump.test.tsx src/components/SiteNavInteraction.test.tsx src/i18n/i18n.test.ts src/i18n/uiCopyAudit.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/QuickJump.tsx src/components/QuickJump.test.tsx src/components/SiteNav.tsx src/app/globals.css src/i18n/messages/en.ts src/i18n/messages/es.ts
git commit -m "feat(nav): add global quick-jump dialog with / and Cmd+K shortcuts"
```

---

## Milestone D: Typography Distinction & Copy Polish

### Task 9: Self-Host **Instrument Sans** (`latin` + `latin-ext`) & Update `DESIGN.md`

**Files:**
- Create: `src/app/fonts/instrument-sans-*.woff2` (fetched via `impeccable font-fetch`)
- Remove: unused `src/app/fonts/GeistVF.woff`, `src/app/fonts/GeistMonoVF.woff` (only after verifying zero references anywhere in `src/`)
- Modify: `src/app/globals.css:1-15,115-130` (`@font-face` rules + `body` `font-family`)
- Modify: `DESIGN.md` (update `typography.*.fontFamily` to `Instrument Sans` and prose references)

**Interfaces:**
- Produces: Self-hosted WOFF2 **Instrument Sans** (`400`, `500`, `600`, `700`, `latin` + `latin-ext` for full Spanish diacritics) served strictly from `'self'` under existing `next.config.mjs` CSP (`font-src 'self' data:`), with `font-variant-numeric: tabular-nums` preserved across every score and stat.

- [ ] **Step 1: Fetch self-hosted WOFF2 files with `impeccable font-fetch`**

Run:
```bash
/Users/elopenmike/.agents/skills/impeccable/scripts/impeccable font-fetch "Instrument Sans" --weights 400,500,600,700 --out src/app/fonts
```
Expected: Prints `@font-face` declarations and saves `latin` + `latin-ext` `.woff2` files into `src/app/fonts/`.

- [ ] **Step 2: Wire `@font-face` in `src/app/globals.css`, remove unused Geist WOFFs, and update `DESIGN.md`**

- Replace the single `Geist` `@font-face` block in `src/app/globals.css` with the `Instrument Sans` WOFF2 `@font-face` rules pointing to `./fonts/...` with `font-display: swap;`.
- Update `body` `font-family` to `"Instrument Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;`.
- Update `DESIGN.md` `typography` tokens from `Geist` to `Instrument Sans`.

- [ ] **Step 3: Verify font loads cleanly, `designmd lint` passes, and `impeccable detect` clears `overused-font`**

Run:
```bash
designmd lint DESIGN.md && npx tsc --noEmit && npm run build
```
And verify in browser via `agent-browser`:
- `document.fonts` reports `Instrument Sans:loaded`
- `/Users/elopenmike/.agents/skills/impeccable/scripts/impeccable detect --json http://localhost:3010/en --viewport 1440x900` reports **0** `overused-font` findings
- Check Spanish page `/es` renders `Clasificación`, `Fútbol`, `América`, `Querétaro` crisply with zero fallback glyph jumps.

- [ ] **Step 4: Commit**

```bash
git add src/app/fonts/ src/app/globals.css DESIGN.md
git commit -m "style(typography): self-host Instrument Sans for sharper editorial identity"
```

---

### Task 10: Honest Banner Heading (`This Week`) & Round-Robin League Form Copy Accuracy

**Files:**
- Modify: `src/i18n/messages/en.ts`, `src/i18n/messages/es.ts`
- Modify: `src/components/UpcomingBanner.tsx`
- Modify: `src/components/StandingsLive.tsx`, `src/app/[locale]/c/[comp]/[season]/standings/page.tsx`
- Test: `src/app/[locale]/c/[comp]/[season]/standings/page.test.tsx`, `src/components/StandingsForm.test.tsx`

**Interfaces:**
- `UpcomingBanner`: when `feed.weekOnly` is true AND `feed.matches.some(m => m.state !== 'scheduled')`, render `t('upcoming.thisWeekMixed')` (`"This Week"` / `"Esta semana"`); when all matches in the week are scheduled, keep `t('upcoming.thisWeek')` (`"Upcoming This Week"` / `"Esta semana"`), preserving existing `standings/page.test.tsx` assertions on scheduled fixtures.
- `StandingsLive`: accept optional `leagueOnly?: boolean` (passed by `StandingsPage` as `!rc.season.format.hasBracket && !rc.season.playoffFormat`); when `leagueOnly` and `form.scope === 'season'`, render `'standings.formScope.league'` (omitting the impossible `"extra time"` clause on round-robin leagues).

- [ ] **Step 1: Write failing tests in `standings/page.test.tsx` and `StandingsForm.test.tsx`**

- In `standings/page.test.tsx`: stub `getFixtures` with one finished match and one scheduled match for Premier League; assert rendered HTML says `'This Week'` rather than `'Upcoming This Week'`.
- In `StandingsForm.test.tsx`: assert a round-robin league standings scope note does NOT mention `'extra time'`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run src/app/[locale]/c/[comp]/[season]/standings/page.test.tsx src/components/StandingsForm.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement mixed-week banner heading and round-robin league form scope string**

- Add `'upcoming.thisWeekMixed'` (`'This Week'` / `'Esta semana'`) and `'standings.formScope.league'` in `en.ts` & `es.ts`.
- Update `UpcomingBanner.tsx` and `StandingsLive.tsx` (passing `isLeagueOnly` / checking `form.scope`).

- [ ] **Step 4: Run full verification gate across the entire repo**

Run:
```bash
npx tsc --noEmit && npm test && npm run lint && npm run build && designmd lint DESIGN.md
```
Plus live `agent-browser` check across `360×800`, `390×844`, `430×932`, `560×844`, `820×1024`, and `1440×900` confirming `0` axe-core WCAG A/AA violations and `0px` horizontal overflow.

- [ ] **Step 5: Commit**

```bash
git add src/i18n/messages/en.ts src/i18n/messages/es.ts src/components/UpcomingBanner.tsx src/components/StandingsLive.tsx src/app/[locale]/c/[comp]/[season]/standings/page.test.tsx src/components/StandingsForm.test.tsx
git commit -m "fix(copy): label mixed weekly matches This Week and drop extra-time note on leagues"
```
