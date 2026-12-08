---
version: alpha
name: ScoreArc
description: Pitch-night dark sports interface built around orbital bracket and qualification-dial geometry.
---

# Design System: ScoreArc

## Overview

ScoreArc is a live, bilingual (English and Spanish) multi-competition fútbol platform built for fans in the US and Mexico checking scores, standings, knockout brackets, and upcoming matches — most often in a 5-second glance on a phone, and in full spatial detail on desktop.

The reference object is a **floodlit stadium clock and astronomical orbital chart at night**: deep pitch-tinted dark obsidian surfaces recede completely so bare team crests, national-colour trajectories, a central glowing trophy, and curved qualification arcs carry the entire story. Floating chrome (sticky competition tabs, mobile bottom arch, rotary navigation wheel, and match detail overlays) uses quiet, smoked **Atmospheric Glass** translucency (`backdrop-filter: blur`) to float above scrolling data without heavy drop-shadow boxes.

## Colors

```yaml
colors:
  primary: "#22c55e"
  on-primary: "#07140c"
  primary-bright: "#4ade80"
  primary-deep: "#0f7a43"
  secondary: "#e8b84b"
  on-secondary: "#1a1408"
  secondary-bright: "#f0c873"
  background: "#0a0d0c"
  on-background: "#f7f9f8"
  surface: "#121614"
  on-surface: "#f7f9f8"
  surface-elevated: "#181d1b"
  surface-high: "#202724"
  on-surface-variant: "#9ca8a2"
  outline: "#252e2b"
  outline-variant: "#1b221f"
  win: "#2bb89a"
  loss: "#f58484"
  draw: "#8c9691"
  live: "#ff5c5c"
  info: "#4f8cff"
  europa: "#ff9f45"
```

ScoreArc uses a disciplined dark pitch-green neutral foundation paired with strict semantic color ownership:

- **Pitch Obsidian (`{colors.background}`)** is the primary canvas — a near-black carrying a faint trace of the brand mark's green so the site feels continuous rather than sterile charcoal.
- **Pitch Surface (`{colors.surface}`)** and **Elevated Card (`{colors.surface-elevated}`)** step luminance cleanly without heavy box borders. **Border (`{colors.outline}`)** and **Hairline (`{colors.outline-variant}`)** separate rows and cards silently.
- **ScoreArc Emerald (`{colors.primary}` / `{colors.primary-bright}`)** is the brand accent off a competition (home matchday, directories, global actions). Never use it for match results; results use **Win Teal (`{colors.win}`)** so brand chrome and match form never compete.
- **Championship Gold (`{colors.secondary}` / `{colors.secondary-bright}`)** is reserved exclusively for **the prize**: qualification cuts (Liguilla top 8, playoffs), the central trophy halo, and crowned champions. Never decorate generic navigation or goal counts with gold.
- **Per-Competition Accents** override `--accent` / `--accent-bright` on `.app-shell` inside any competition workspace. Text rendered in an accent color MUST use `--accent-bright` (meeting WCAG AA 4.5:1 against `{colors.background}` and `{colors.surface}`); team-specific club accents on team headers must pass a true WCAG 2.1 contrast ratio gate (`>= 4.5:1`) before overriding the competition accent.
- **Text Hierarchy**: **Chalk White (`{colors.on-surface}`)** carries headlines, team names, scores, and active states (~19:1 contrast). **Slate Sage (`{colors.on-surface-variant}`)** carries timestamps, standings metadata, placeholders, and non-qualifying rows (~7.2:1 on canvas, ~6.1:1 on cards — never reduce muted text with sub-1 `opacity` drops).
- **Functional Match & Zone States**: **Live Pulse (`{colors.live}`)** marks matches in play; **Win Teal (`{colors.win}`)**, **Draw Ash (`{colors.draw}`)**, and **Loss Coral (`{colors.loss}`)** encode W/D/L form with WCAG AA legibility even over subtle row tints; **UCL Cobalt (`{colors.info}`)** and **UEL Amber (`{colors.europa}`)** anchor continental qualification arcs.

## Typography

```yaml
typography:
  display-page:
    fontFamily: Schibsted Grotesk
    fontSize: 32px
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: -0.03em
  headline-section:
    fontFamily: Schibsted Grotesk
    fontSize: 22px
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: -0.02em
  score-lead:
    fontFamily: Schibsted Grotesk
    fontSize: 28px
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: -0.02em
  body-md:
    fontFamily: Schibsted Grotesk
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: Schibsted Grotesk
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.45
  label-ui:
    fontFamily: Schibsted Grotesk
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: 0.02em
  label-micro:
    fontFamily: Schibsted Grotesk
    fontSize: 12px
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: 0.08em
```

ScoreArc sets the entire interface in self-hosted **Schibsted Grotesk** (variable WOFF2 `latin` + `latin-ext` subsets in `src/app/fonts/`, declared with `@font-face` in `src/app/globals.css` and served from `'self'` under the strict `font-src 'self' data:` CSP, with a system sans fallback). Schibsted Grotesk spans weights `400–900`, so the `800` display and score tokens render at true weight. No third monospace font is needed for scores or tables:

- **Tabular Numerals Everywhere**: Every score, live clock, rank, goal difference, points column, year timeline node, and box-score stat uses `font-variant-numeric: tabular-nums` so numbers align vertically and never jitter during live polling. The bundled `latin` font file limits its `tnum` feature to digits `0–9` (upstream also widens `. , : ; % #`), so `9:00 a.m.` and `55%` keep natural punctuation spacing.
- **Legibility Floor**: No functional UI label, table header, link, timestamp, or badge drops below `12px` (`0.75rem`) on desktop (`11px` absolute minimum only inside the dense 5-tab mobile bottom bar).
- **Tight Display, Calm Sentence Case**: Primary page titles (`{typography.display-page}`) use tight `-0.03em` tracking and `text-wrap: balance`. Navigation tabs, match cards, and column labels favor clean sentence case or restrained `0.06em–0.1em` tracking rather than shouting `9.5px` all-caps micro-labels.

## Layout

```yaml
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 36px
  rail-collapsed: 96px
  rail-expanded: 312px
  content-max: 1280px
  digest-max: 1180px
```

- **Desktop Shell (`min-width: 761px`)**: A fixed `{spacing.rail-collapsed}` left orbital rail anchors global navigation and expands as an overlay (`{spacing.rail-expanded}`) on pointer hover, keyboard focus, or pin without shifting page tables sideways. Competition pages add a single sticky `64px` top section-tab bar aligned to the `{spacing.content-max}` column.
- **Mobile Shell (`max-width: 760px`)**: A `56px` sticky frosted masthead holds the ScoreArc lockup and quick `EN / ES` language switch; a fixed arched bottom bar sits inside thumb reach and opens the rotary navigation wheel. `html, body` MUST use `overflow-x: clip` (never `hidden`) so every sticky masthead, tab bar, and radial dial sticks reliably.
- **One Hero Per Surface**: On bracket pages, the radial bracket fits cleanly within desktop viewport height (`max-width: min(820px, calc(100dvh - 210px))`). On standings pages, the radial dial + tiered ladder leads immediately; secondary methodology captions sit beneath the card.
- **Responsive Verification**: Every responsive adjustment is verified across low (`360px` / `390px`), mid (`430px` / `560px` / `820px`), and desktop (`1280px` / `1440px`) viewports.

## Elevation & Depth

Depth is expressed through **tonal stepping on content planes** and **smoked Atmospheric Glass on floating overlays**:

- **Level 0 — Canvas (`{colors.background}`)**: Flat pitch obsidian with an ultra-subtle `5%` radial ambient wash at the top edge tinted by the active competition's `--accent` (never heavy neon glow).
- **Level 1 — Content Containers (`{colors.surface}`, `{colors.surface-elevated}`)**: Separated by `1px solid {colors.outline-variant}` hairlines with no heavy drop shadows. Hovering interactive cards lifts border contrast toward `{colors.outline}` or `color-mix(in srgb, var(--accent) 45%, var(--border))`.
- **Level 2 — Floating Chrome (Frosted Pitch Glass)**: Sticky headers (`.sn-sections`, mobile `.sn`), expanded desktop nav rail, mobile arched bottom bar, and `.md-card` match popups use translucent dark pitch fill (`rgba(16, 20, 18, 0.86)`) with `backdrop-filter: blur(18px)`, a crisp `1px` hairline edge, and a delicate top specular edge (`inset 0 1px 0 rgba(255, 255, 255, 0.06)`).
- **Level 3 — Radial Focus Glow**: Reserved solely for the bracket trophy halo, crowned champion ring, qualification arc underlay, and the subtle curved horizon accent crowning the Home lead match card.

## Shapes

```yaml
rounded:
  sm: 6px
  md: 10px
  lg: 14px
  xl: 18px
  full: 9999px
```

- **Geometry Follows the Arc**: Team crests, competition switchers, player portraits, dial hubs, and bracket nodes are true circles (`{rounded.full}`) — roundels floating cleanly on orbits rather than boxed square tiles.
- **Cards & Controls**: Match cards use `{rounded.md}`–`{rounded.lg}` (`10px–14px`); primary dial/ladder containers and modals use `{rounded.lg}`–`{rounded.xl}` (`14px–18px`); segmented switches, follow buttons, and active pills use `{rounded.full}`.
- **Dark-Crest Contrast Discs**: Dark competition logos rendered on dark cards or roundels sit on a subtle luminous surface tint (`rgba(255, 255, 255, 0.06)` with a crisp `1px` border) so dark crests (Premier League, CONCACAF, Leagues Cup, WSL) read cleanly at a glance.

## Motion & Micro-interaction

ScoreArc's motion follows **decisive exponential deceleration** (`cubic-bezier(0.22, 1, 0.36, 1)`) so interactive feedback lands immediately and orbital reveals settle cleanly with zero bounce:

- **Interactive Feedback (`160ms`)**: Hover states, focus transitions, tab switches, and button presses animate only explicit properties (`transform`, `opacity`, `border-color`, `background-color`, `color`) — never `transition: all`.
- **Surface Choreography (`240ms`)**: Expanded desktop nav rail, mobile wheel rise, and modal entrances enter smoothly with exponential ease-out (`cubic-bezier(0.22, 1, 0.36, 1)`) and zero overshoot (no `1.56` bounce curves).
- **Orbital Arc Reveals (`750ms`)**: Qualification arcs (`LeagueDial`, `ZoneRing`) and bracket winner paths draw cleanly along their geometry on first render.
- **Honest Reduced Motion**: Every animation — including `.live-dot`, `.lb-ping`, radial bracket transitions, dial nudges, and wheel rises — has an explicit `@media (prefers-reduced-motion: reduce)` rule that preserves clear static state without motion.

## Voice & Content Strategy

- **Always "match", never "fixture"** across English headings, empty states, metadata, and tooltips (US/Mexico fútbol idiom; Spanish uses *"partido"*).
- **Every user-facing string exists in both English and Spanish**, with instant access to the language switcher on both mobile masthead and footer.
- **Honest, non-editorial voice**: Headlines state what is live or next in plain language. Missing or partial provider data is stated calmly and plainly; external ESPN news stories carry a subtle `↗` indicator so leaving ScoreArc is never a surprise.

## Components

```yaml
components:
  match-card:
    backgroundColor: "{colors.surface-elevated}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: 14px 16px
  lead-match-card:
    backgroundColor: "{colors.surface-elevated}"
    textColor: "{colors.on-surface}"
    typography: "{typography.score-lead}"
    rounded: "{rounded.xl}"
    padding: 20px 24px
  segmented-control:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-ui}"
    rounded: "{rounded.full}"
    padding: 3px
  modal-surface:
    backgroundColor: "{colors.surface-high}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.xl}"
    padding: 20px
  standings-container:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.xl}"
    padding: 16px
  button-brand:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-ui}"
    rounded: "{rounded.full}"
    height: 44px
    padding: 0 18px
  button-brand-deep:
    backgroundColor: "{colors.primary-deep}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-ui}"
    rounded: "{rounded.full}"
    height: 44px
    padding: 0 18px
  badge-prize:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.on-secondary}"
    typography: "{typography.label-micro}"
    rounded: "{rounded.full}"
    padding: 4px 10px
  form-chip-win:
    backgroundColor: "{colors.surface-elevated}"
    textColor: "{colors.win}"
    typography: "{typography.label-ui}"
    rounded: "{rounded.sm}"
    size: 26px
  form-chip-loss:
    backgroundColor: "{colors.surface-elevated}"
    textColor: "{colors.loss}"
    typography: "{typography.label-ui}"
    rounded: "{rounded.sm}"
    size: 26px
  form-chip-draw:
    backgroundColor: "{colors.surface-elevated}"
    textColor: "{colors.draw}"
    typography: "{typography.label-ui}"
    rounded: "{rounded.sm}"
    size: 26px
  live-status-text:
    backgroundColor: "{colors.surface-elevated}"
    textColor: "{colors.live}"
    typography: "{typography.label-ui}"
    rounded: "{rounded.full}"
    padding: 2px 8px
  zone-ucl-label:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.info}"
    typography: "{typography.label-micro}"
    rounded: "{rounded.sm}"
    padding: 2px 6px
  zone-uel-label:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.europa}"
    typography: "{typography.label-micro}"
    rounded: "{rounded.sm}"
    padding: 2px 6px
  brand-link-bright:
    backgroundColor: "{colors.background}"
    textColor: "{colors.primary-bright}"
    typography: "{typography.label-ui}"
    rounded: "{rounded.sm}"
    padding: 4px 6px
  prize-label-bright:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.secondary-bright}"
    typography: "{typography.label-micro}"
    rounded: "{rounded.sm}"
    padding: 2px 6px
```

### Navigation Chrome (`SiteNav` & `SectionTabs`)

- Desktop collapsed rail clearly highlights the active route (`aria-current="page"`) rather than highlighting the dial category behind it; expanding overlays a translucent page scrim (`sn-scrim`) and surfaces orbital stepper buttons + drag hint whenever competitions sit off-arc.
- Sticky top section tabs (`.sn-sections`) use frosted pitch glass and the signature curved `ArcMark` underline under the active tab.
- Mobile bottom bar keeps a balanced 4-tab + center-orb geometry (`Home, Teams` | `Orb` | `News, Leagues` off a competition; up to 4 primary tabs inside a competition) so thumb positions stay stable and generously sized. Opening the rotary wheel surfaces all competition sections above the arc, frames the centered competition label clear of orbital lines, and provides a dedicated `48×48px` bottom-center `×` close hub.

### Match Cards (`DigestMatches` & `MatchRow`)

- The Home lead match card wears a delicate top radial arc horizon and clusters `Home [Crest]  Score/Time  [Crest] Away` toward the center so desktop eyes scan in one glance instead of sweeping 1,000px across empty card space.
- Full club names render whenever space allows, falling back cleanly to 3-letter codes only on narrow tracks.

### Standings Dial & Ladder (`LeagueDial`, `ZoneRing`, `LeagueLadder`, `LeagueZoneTable`)

- A two-column split (`48%` sticky radial dial + `1fr` tiered ladder) displays explicit localized column headers (`MP`, `GD`, `Pts`) and keeps non-qualifying rows above 6:1 WCAG AA contrast without `opacity: 0.5` dimming.
- Form methodology captions sit cleanly below the standings container so the radial dial leads above the fold.

### Match Detail Modal (`MatchDetailPopup`)

- Floats over a blurred backdrop (`backdrop-filter: blur(8px)`) with `overscroll-behavior: contain`, a `40×40px` (`44×44px` on touch) close button, full team names beneath crests, non-breaking kickoff formatting, and a subtle shimmer skeleton while match details load.

## Do's and Don'ts

- **Do** keep all color tokens centralized in `src/app/globals.css` `:root` and reserve `--gold` strictly for prizes, trophies, and qualification arcs.
- **Do** set every numeric score, rank, clock, and table column in `tabular-nums` Schibsted Grotesk at `>= 12px` readable contrast (`>= 4.5:1`).
- **Do** use `overflow-x: clip` (never `overflow-x: hidden`) on `html, body` and card containers holding sticky dials.
- **Do** gate custom club accent colors on true WCAG 2.1 contrast (`>= 4.5:1`) before applying them to text.
- **Don't** dim functional text or table rows with `opacity: 0.5` — use `{colors.on-surface-variant}` so every row stays WCAG AA compliant.
- **Don't** use `transition: all`, bouncy overshoot curves, or unguarded looping animations without `prefers-reduced-motion: reduce`.
- **Don't** repeat generic rounded card cages inside cards or add `9.5px` all-caps micro-labels above headings.
- **Don't** use the word "fixture" in user-facing copy — always say "match".
