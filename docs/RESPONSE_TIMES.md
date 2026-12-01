# Where ScoreArc readers wait

**Production baseline, November 22–28, 2026 UTC.** Player profiles accounted for 2,023 of the 2,446 recorded page views. Their p75 first byte took 2.57 s and their first content took 4.24 s across 147 observations each. The 8.60 s p75 largest paint comes from only three observations. Six interaction samples across the site are too few to establish platform-wide responsiveness.

During a separate hour the frontend made 1,944 observed ESPN roster requests. Of those, 111 timed out, six returned 404, and 1,827 succeeded. Successful requests alone had a 3.14 s p95. Across outcomes the p95 was 19.43 s. An edition-wide roster lookup sits on the critical path for a cold player slug. These separate measurements identify an expensive dependency. Attributing a particular visitor’s delay to a particular request would require correlated evidence.

The [November 29 player-profile follow-up](#player-profile-follow-up-november-29) traces an individual production request and compares it with the revised cache behavior.

## Browser experience

Production Speed Insights, milliseconds except unitless CLS. Each cell gives the aggregate p75 **(number of observations of that metric)**. Device and route tables group the same events. A dash means no reported observations. Other registered routes have no field measurements in the window. Page views, timings and custom events have different collection conditions.

| Route | TTFB | FCP | LCP | INP | CLS |
| --- | --- | --- | --- | --- | --- |
| `locale` | 627 (9) | 486 (8) | 1,782 (7) | 56 (1) | 0.062 (5) |
| `edition` | 1,202 (5) | 1,316 (4) | 1,316 (4) | 64 (4) | 0.018 (7) |
| `edition/matches` | 1,837 (12) | 2,452 (8) | 2,000 (4) | — | 0.101 (4) |
| `edition/player/[playerSlug]` | 2,569 (147) | 4,236 (147) | 8,604 (3) | — | 0.01 (2) |
| `edition/standings` | 1,997 (1) | 2,240 (1) | — | — | — |
| `edition/team/[teamId]` | 2,064 (4) | 2,172 (4) | 2,188 (2) | 88 (1) | 0.116 (2) |
| `locale/teams` | 1,487 (1) | 1,692 (1) | — | — | — |

| Device type | TTFB | FCP | LCP | INP | CLS |
| --- | --- | --- | --- | --- | --- |
| desktop | 2,493 (170) | 4,164 (165) | 5,376 (13) | 64 (4) | 0.101 (13) |
| mobile | 1,202 (9) | 1,316 (8) | 1,556 (7) | 104 (2) | 0.168 (7) |

Google’s good p75 thresholds are LCP ≤2,500 ms, INP ≤200 ms and CLS ≤0.1. Desktop LCP exceeded 4 s with 13 samples. Mobile LCP was within the good range with seven. The larger FCP and TTFB samples give stronger evidence for prioritizing player profiles. [Web Vitals definitions and thresholds](https://web.dev/articles/vitals)

A clean desktop Chrome profile, unthrottled CPU/network, one production reload with browser HTTP cache bypassed per page, produced the following results. CDN and origin caches could be warm.

| Page | TTFB | LCP | Render delay after first byte | CLS |
| --- | ---: | ---: | ---: | ---: |
| English home | 225 ms | 1,017 ms | 793 ms | 0.07 |
| Erling Haaland, Premier League | 181 ms | 272 ms | 92 ms | <0.01 |

Chrome estimated 3 MB of potentially avoidable image bytes on that home load, with 0 ms modeled LCP savings from image delivery. Thirty loaded ESPN originals in the affected small-image slots totaled 2,168,925 bytes. Fetching the same 30 paths at the proposed CDN widths returned images totaling 221,453 bytes (89.8% fewer). This is a matched byte comparison. The trace also showed Cloudflare’s injected Insights script blocked by the site CSP. Vercel supplied the field data above. Large video stills from other hosts retain their original URLs.

## Vercel pages and Next APIs

Seven-day production function summaries across status codes, including automated traffic. Invocation counts come from Vercel Functions and page views from Web Analytics. Function TTFB starts at the origin. The browser also incurs connection, edge, download and render time. All times in ms. “edition” stands for the localized competition/season path. “API edition” stands for its /api equivalent.

| Route | Invocations | Page views | First byte p50 | First byte p95 | Duration p50 | Duration p95 |
| --- | --- | --- | --- | --- | --- | --- |
| `edition/player/[playerSlug]` | 48,180 | 2,023 | 283 | 1,168 | 285 | 1,220 |
| `edition` | 25,578 | 19 | 19 | 40 | 9 | 34 |
| `locale` | 9,002 | 11 | 19 | 58 | 8 | 93 |
| `locale/teams` | 7,724 | 1 | 18 | 56 | 8 | 48 |
| `locale/news` | 7,647 | 1 | 18 | 50 | 8 | 43 |
| `edition/team/[teamId]` | 7,546 | 324 | 30 | 94 | 175 | 1,095 |
| `edition/matches` | 5,738 | 38 | 20 | 148 | 9 | 140 |
| `edition/standings` | 5,403 | 27 | 19 | 460 | 9 | 561 |
| `edition/players` | 5,264 | 2 | 19 | 267 | 9 | 444 |
| `edition/teams` | 5,003 | — | 19 | 52 | 9 | 45 |
| `edition/news` | 2,767 | — | 19 | 69 | 9 | 61 |
| `locale/[...rest]` | 766 | — | 28 | 87 | 18 | 76 |
| `/api/og` | 240 | — | 633 | 3,279 | 632 | 2,875 |
| `API edition/matches` | 154 | — | 22 | 959 | 15 | 773 |
| `API edition/standings/form` | 60 | — | 539 | 1,701 | 548 | 1,450 |
| `locale/competitions` | 32 | — | 46 | 151 | 34 | 141 |
| `API edition/bracket` | 22 | — | 217 | 508 | 208 | 488 |
| `API edition/player/[playerSlug]` | 5 | — | 1,950 | 2,317 | 1,938 | 2,191 |
| `API edition/match/[id]` | 3 | — | 131 | 343 | 235 | 450 |
| `API edition/standings` | 3 | — | 791 | 801 | 613 | 630 |
| `API edition/top-assists` | 3 | — | 943 | 984 | 759 | 939 |
| `API edition/top-scorers` | 3 | — | 947 | 991 | 811 | 830 |
| `API edition/news` | 1 | — | 368 | 368 | 489 | 489 |
| `locale/c/[comp]` | — | — | — | — | — | — |
| `API edition/team/[teamId]` | — | — | — | — | — | — |

The OG social image route had the highest API p95 with a substantial sample (2.88 s, 240 executions). At that revision it checked external assets, fetched a brand image and streamed a PNG. Standings form reached 1.45 s at p95. The player API had five executions, too few for a dependable release target.

## Observed service and dependency timings

Grafana/Loki HTTP measurements from November 28 23:00 through November 29 00:00 UTC. This bounded hour covers reader, ingester and frontend traffic. Counts and percentiles include every recorded outcome. Physical calls exclude cache hits served without I/O. Go reader measurements are inbound handler durations. Frontend-to-reader timings include transport and can represent comparison traffic. Ingestion runs independently of page rendering.

| Service | Direction / peer | Endpoint | Calls | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- |
| frontend | outbound / espn | `athlete` | 197 | 89 | 246 |
| frontend | outbound / espn | `bio` | 197 | 122 | 256 |
| frontend | outbound / espn | `eventlog` | 197 | 32 | 116 |
| frontend | outbound / espn | `news` | 27 | 64 | 144 |
| frontend | outbound / espn | `overview` | 13 | 106 | 186 |
| frontend | outbound / espn | `player-lineup-entry` | 498 | 19 | 55 |
| frontend | outbound / espn | `roster` | 1,944 | 183 | 19,431 |
| frontend | outbound / espn | `schedule-results` | 220 | 84 | 241 |
| frontend | outbound / espn | `schedule-upcoming` | 39 | 99 | 231 |
| frontend | outbound / espn | `scoreboard` | 219 | 58 | 141 |
| frontend | outbound / espn | `standings` | 131 | 74 | 244 |
| frontend | outbound / espn | `statistics` | 44 | 76 | 133 |
| frontend | outbound / espn | `summary` | 597 | 79 | 210 |
| frontend | outbound / espn | `team` | 39 | 106 | 263 |
| frontend | outbound / espn | `teams` | 8 | 72 | 292 |
| frontend | outbound / reader | `/v1/competitions/{comp}/{season}/bracket` | 1 | 22 | 22 |
| frontend | outbound / reader | `/v1/competitions/{comp}/{season}/identities` | 7 | 18 | 23 |
| frontend | outbound / reader | `/v1/competitions/{comp}/{season}/matches` | 2 | 30 | 40 |
| frontend | outbound / reader | `/v1/competitions/{comp}/{season}/players/{playerId}` | 3 | 34 | 38 |
| frontend | outbound / reader | `/v1/competitions/{comp}/{season}/teams` | 4 | 49 | 97 |
| frontend | outbound / reader | `/v1/competitions/{comp}/{season}/teams/{teamId}/squad` | 117 | 31 | 96 |
| ingester | outbound / espn | `bio` | 95 | 55 | 183 |
| ingester | outbound / espn | `odds` | 171 | 4 | 14 |
| ingester | outbound / espn | `officials` | 1 | 8 | 8 |
| ingester | outbound / espn | `plays` | 2 | 8 | 9 |
| ingester | outbound / espn | `roster` | 40 | 110 | 770 |
| ingester | outbound / espn | `scoreboard` | 7,857 | 48 | 184 |
| ingester | outbound / espn | `standings` | 181 | 74 | 372 |
| ingester | outbound / espn | `statistics` | 181 | 76 | 340 |
| ingester | outbound / espn | `summary` | 212 | 44 | 200 |
| reader | inbound / self | `/healthz` | 240 | 3 | 4 |
| reader | inbound / self | `/v1/competitions/{comp}/{season}/bracket` | 1 | 12 | 12 |
| reader | inbound / self | `/v1/competitions/{comp}/{season}/identities` | 9 | 9 | 12 |
| reader | inbound / self | `/v1/competitions/{comp}/{season}/matches` | 182 | 27 | 73 |
| reader | inbound / self | `/v1/competitions/{comp}/{season}/players/{playerId}` | 4 | 30 | 33 |
| reader | inbound / self | `/v1/competitions/{comp}/{season}/teams` | 4 | 12 | 16 |
| reader | inbound / self | `/v1/competitions/{comp}/{season}/teams/{teamId}/squad` | 119 | 20 | 61 |

## Public route spot checks

One sequential compressed GET per entry from the audit workstation on November 29 around 08:28 UTC. Independent connections include DNS, TCP, TLS and the public edge. Redirect responses are measured at the first hop. These are individual observations. PL/season stands for premier-league/2026-27. The knockout bracket uses World Cup 2026.


### Website

| Request | Status | First byte ms | Complete ms | Cloudflare / Vercel cache |
| --- | --- | --- | --- | --- |
| `/en` | 200 | 447 | 1684 | DYNAMIC/MISS |
| `/en/news` | 200 | 486 | 533 | DYNAMIC/MISS |
| `/en/teams` | 200 | 976 | 1118 | DYNAMIC/MISS |
| `/en/competitions` | 200 | 386 | 388 | DYNAMIC/MISS |
| `/en/c/premier-league` | 307 | 263 | 265 | DYNAMIC/MISS |
| `/en/c/PL/season` | 307 | 226 | 236 | DYNAMIC/MISS |
| `/en/c/PL/season/matches` | 200 | 336 | 338 | DYNAMIC/MISS |
| `/en/c/PL/season/matches?view=calendar` | 200 | 323 | 328 | DYNAMIC/MISS |
| `/en/c/PL/season/standings` | 200 | 582 | 598 | DYNAMIC/MISS |
| `/en/c/PL/season/news` | 200 | 211 | 215 | DYNAMIC/MISS |
| `/en/c/PL/season/teams` | 200 | 269 | 270 | DYNAMIC/MISS |
| `/en/c/PL/season/players` | 200 | 262 | 289 | DYNAMIC/MISS |
| `/en/c/PL/season/player/erling-haaland` | 200 | 497 | 500 | DYNAMIC/MISS |
| `/en/c/PL/season/team/eng-manchester-city` | 200 | 242 | 327 | DYNAMIC/MISS |
| `/en/c/world-cup/2026` | 200 | 426 | 450 | DYNAMIC/MISS |

### Next API under /api

| Request | Status | First byte ms | Complete ms | Cloudflare / Vercel cache |
| --- | --- | --- | --- | --- |
| `/PL/season/matches` | 200 | 290 | 291 | DYNAMIC/MISS |
| `/PL/season/matches?detail=summary` | 200 | 413 | 414 | DYNAMIC/MISS |
| `/PL/season/match/401879237` | 200 | 200 | 201 | DYNAMIC/MISS |
| `/PL/season/standings` | 200 | 264 | 265 | DYNAMIC/MISS |
| `/PL/season/standings/form` | 200 | 352 | 354 | DYNAMIC/MISS |
| `/PL/season/news` | 200 | 207 | 207 | DYNAMIC/MISS |
| `/PL/season/top-scorers` | 200 | 105 | 106 | DYNAMIC/HIT |
| `/PL/season/top-assists` | 200 | 203 | 204 | DYNAMIC/MISS |
| `/PL/season/player/erling-haaland` | 200 | 361 | 362 | DYNAMIC/MISS |
| `/world-cup/2026/bracket` | 200 | 247 | 255 | DYNAMIC/MISS |
| `/og (published player card)` | 200 | 3562 | 4062 | DYNAMIC/MISS |
| `/PL/season/team/eng-manchester-city` | 200 | 301 | 304 | DYNAMIC/MISS |

### Go reader

| Request | Status | First byte ms | Complete ms | Cloudflare / Vercel cache |
| --- | --- | --- | --- | --- |
| `/v1/competitions/PL/season/matches` | 200 | 239 | 239 | — |
| `/v1/competitions/PL/season/calendar` | 200 | 217 | 218 | — |
| `/v1/competitions/PL/season/standings` | 200 | 308 | 309 | — |
| `/v1/competitions/PL/season/top-scorers` | 200 | 199 | 200 | — |
| `/v1/competitions/PL/season/leaders` | 200 | 320 | 321 | — |
| `/v1/competitions/PL/season/teams` | 200 | 200 | 200 | — |
| `/v1/competitions/PL/season/teams/eng-manchester-city` | 200 | 338 | 386 | — |
| `/v1/competitions/PL/season/teams/eng-manchester-city/squad` | 200 | 277 | 279 | — |
| `/healthz` | 200 | 234 | 237 | — |
| `/v1/competitions/world-cup/2026/bracket` | 200 | 217 | 220 | — |
| `/v1/competitions/premier-league/news` | 502 | 374 | 374 | — |
| `/v1/matches/01a00e9b-2692-7acd-b476-d7c5ee7ab6af` | 200 | 234 | 235 | — |
| `/v1/matches/01a00e9b-2692-7acd-b476-d7c5ee7ab6af/box-score` | 200 | 213 | 222 | — |
| `/v1/competitions/PL/season/identities?kind=player&from=espn&ids=253989` | 200 | 216 | 217 | — |
| `/v1/competitions/PL/season/players/01a00e9a-5fe4-7b69-aa0d-f737391c2d51` | 200 | 293 | 294 | — |

Two valid calls to the Go reader’s Premier League news endpoint returned 502 in 374 and 229 ms. The website news API returned 200 in 207 ms. The public error identified an upstream failure. Treat this as a reader availability finding. The published OG query contained a signature and is omitted.

## Recorded feature use

| Existing event | Events in baseline |
| --- | --- |
| Competition opened | 11 |
| Section opened | 4 |
| Nav toggled | 2 |
| API request failed | 1 |
| News article opened | 1 |
| standings_leaders_players | 1 |

A missing event can mean an unused feature, an uninstrumented control, or a blocked beacon. After release use foreground timing buckets and outcomes with the action counts.

### Browser telemetry and controls

Both locales mount Vercel Web Analytics and Speed Insights at the root. Pageviews cover home, competition and season landings, directories, team/player profiles, matches, standings, and news. Speed Insights owns navigation, paint, layout shift and interaction-to-next-paint measurements. Its installed Next SDK enables soft-navigation reporting by default. A page's INP can be fast while its match dialog spends seconds loading data. Use the new **Interaction response** event for those foreground requests.

| Feature family | Existing baseline | Added in this branch |
| --- | --- | --- |
| Site nav, sections, competition rail/wheel, digest links | Section opened, Competition opened, Nav toggled and destination pageviews. Existing section labels can be localized. | Wheel opened, dial turned (once per mounted dial), directory letter activated, season link, language button and collection All/Women/Men controls. |
| Team/player directories and profiles | Entity pageviews show which profiles opened. Search and in-place controls were invisible. | Team/player search starts (one per empty-to-nonempty edit sequence), competition filter, player team-group disclosure, squad sorting, game-log disclosure, team-performance comparison. |
| Follows | Follows remain in the browser. There was no measure of button use. | Follow, unfollow (including home remove), open a followed team. Event properties contain only the action label. |
| Home and standings | Digest navigation, standings leader-to-players link, standings/leader/form feed failure and recovery. | Scorer-board selector and goals/assists switches. Opening a form badge is already a match-detail open. |
| Matches | Match details opened / unavailable; matches-now, calendar and upcoming feed failure/recovery. | Now/calendar links, previous/next month, foreground read timing for a navigated month. SSR seed, background refresh and already-loaded restores do not count as timed foreground reads. |
| Match dialog | Opens by surface: bracket, digest, match-calendar, match-wheel, matches-now, player-game-log, standings-form, team-page. Reads occur only on editions with summaries. | Foreground summary timing, summary/stats/lineups tab choice via pointer or arrow keys, commentary disclosure and highlight play request. Native media controls, dismissals and focus trap are outside feature conversion. |
| Tournament bracket | Bracket and open live summary feed failure/recovery, shared detail opens. | Live/predict mode, winning pick, tie scorecard, edited score field when leaving it, share intent, reset, zoom in/out/reset, pinch and pan. No predicted team, score, share code or target URL in properties. |
| News and route fallback | News article opened with surface, news feed failure/recovery and destination pageviews. | Retry button on the route error screen. A successful external article load, completed share on X, and eventual video playback are outside the observed event boundary. |

**Feature used** in Vercel Analytics has a finite action label. Only author-annotated click targets are observed, with additional explicit interaction handlers for keyboard tab selection, search starts, gestures and predictions. Scrolling, pointer samples, passive views, automatic bracket selection and background polls do not generate feature events. Ordinary internal links continue to use destination pageviews. Both browser SDKs remove application query parameters and fragments from the event URL. Web Analytics preserves the five standard UTM campaign fields for acquisition reports.

**Interaction response** records foreground request start to JSON-ready, failure or view cancellation, with action (match-summary/calendar-month), existing surface, outcome (success/error/cancelled) and elapsed bucket (under 250 ms, 250–999 ms, 1–<2.5 s, 2.5–<5 s, 5 s and over). Fetch or body timeout at 30 s produces error; close, navigation or replacement produces cancelled. The first visible popup shell and React's final paint are separate boundaries. Chart counts per outcome and bucket by action/surface; keep cancelled samples visible so abandoning a slow view does not improve the apparent success distribution.

### Browser clocks, repeated reads and severity

| Surface | Timing rule | Evidence and change |
| --- | --- | --- |
| Weekly competition match wheel | 15 s while visible; upcoming fallback uses scheduled limit 12 | Before, hydration immediately repeated the server-rendered read and every weekly refresh requested per-match summaries. The wheel uses time, teams, state and scoreboard fields, and fetches the full summary when opened. The branch removes the duplicate read and switches the weekly endpoint to its scoreboard-only variant. The initial render and later polls use the same scoreboard. A finished match whose only penalty evidence is in the separate summary displays the scoreboard’s final status until opened. |
| Bracket | 10 s when poll-enabled, unfinished and active. Open live summary refreshes every 15 s. | Open summary used an unconditional interval in hidden tabs; it now uses the common visible scheduler, starts after initial detail settles and cancels work on close. |
| Matches Now and current-month calendar | 30 s visible. Historical months never poll. | Navigating a month and loading an open match each has a bounded foreground read; the current month waits for navigation loading to finish before background refresh. |
| Standings and two leaders (when supported) | 30 s visible. Standings form is optional and request-coalesced separately, with 5 min idle, 150 s settle, 60 s first retry and up to 5 min backoff, 30 s timeout. | Existing standings controls and refresh policy remain. A late network response no longer races another interval/visibility read on the same surface. |
| News | 150 s visible | Shares coalescing and cancellation. |
| Every live polling loop above | A visible-tab return requests a refresh; 30 s deadline per background read, abort on cleanup. | In a deterministic test, one blocked callback plus foregrounding and three interval ticks caused **5 reads before, 1 after**. Tests cover recovery after deadline, cleanup and resumption. This is a request-count result, not an observed field percentile. |
| Visual clocks | Bracket simulation 2 s per level, wheel goal flash 1.2 s, wheel row entrance stagger 16 ms capped at 200 ms, and season playhead transition 550 ms. | These are deliberate visual durations; none govern API response. |

Historical data cannot answer how often old visitors abandoned a slow calendar read, which already-open dialog tab they chose, or whether a share intent completed. Compare field cohorts after release, including sample counts and device/route splits. Raw millisecond percentiles cannot be reconstructed from these UX buckets. Native platform or user outcomes (completed share, text of searches, which team a user follows) are deliberately excluded.
## Page response inventory

Both locales use the same route handlers and data policies. All data pages render at request time; the DataStore caches individual feeds. Measurements of a streamed page’s first byte, its visually largest content, and its final byte can differ materially.

| Localized route after the locale prefix | Critical data path and remaining work |
| --- | --- |
| / | Match window workers (2), leaderboard worker (1), and news worker (1) share four slots. HTML streams sections behind Suspense. All eligible competitions must return or fail before the corresponding section resolves. In a selected reader operation, sports sections share the source decision and deadline. |
| /competitions, /c/{comp}, unmatched routes | Local registry/filter/sort, current edition redirect or localized 404. Zero sports upstream reads. Bare league editions also redirect to their eligible landing section before any provider call. |
| /teams | Current edition membership for all eligible competitions, merged by canonical team ID. Four continuously occupied slots replace fixed waves of four, preserving order and error policy. |
| /news | Up to four competition news feeds at a time. Directory groups and sorts after those feeds settle, so the slowest feed still affects first content. Home reserves one slot for news. ESPN news cache TTL is 90 s. |
| /c/{comp}/{season} | Bracket or projected/derived tables and the current edition banner. Previously the banner blocked the bracket, which blocked any derived tables. Now independent reads start together inside the same source attempt. Archive and capability gates suppress unnecessary feeds. |
| …/standings | Table, optional league landing banner and eligible leaders start together. Leaders still wait for identity enrichment where supported. Both landing pages use the 10 s weekly scoreboard cache instead of fetching every match summary merely to draw a row. The forward feed is only requested if the week has no scheduled match. Full details remain available when a row is opened. |
| …/matches | Explicit Calendar loads only the month, avoiding the unused live-window read. A current default visit needs the live window to choose a populated Now view or fall back to Calendar. Archives only load a month. Live Now reads have a 15 s cache TTL. |
| …/news | One news feed, server-rendered initially, then a 150 s refresh for a visible news list. |
| …/teams | One edition membership operation. Selection may require standings or match history depending on edition. |
| …/team/{team} | Profile, schedule and squad. Page and metadata share one request-scoped operation. An empty squad skips the edition-wide player index. When populated, only the team’s player slugs pass to its client table. Existing localized loading UI covers navigation while reads complete. |
| …/players | Entrants and the shared edition identities before rendering the searchable list, with up to four roster reads at once on a cold fill. Unsupported historical directories skip I/O and explain coverage. |
| …/player/{slug} | Request-memoized page/metadata resolve the edition slug, including disambiguation across every entrant, before fetching a profile, game log and career. The roster worker pool removes head-of-line blocking at boundaries of four; source scope, partial-coverage handling and limits stay in place. Slow underlying roster or profile calls can still dominate. |

## Controlled before and after

Five runs of the actual async page entry and renderToStaticMarkup (including its components, locale provider and DataStore orchestration) with the same deterministic I/O delays. Each run asserted that the expected HTML rendered. Measurements exclude HTTP, hydration and CDN. Baseline was c41af61; the modified code ran on the same workstation with the same Node/Vitest installation. Times below are milliseconds; each list is execution order, median in parentheses.

| Page | Setup | Baseline | PR |
| --- | --- | --- | --- |
| Premier League player | 20 entrants, one player each. Squads 0, 4, 8, 12 and 16 take 100 ms, remaining 15 take 10 ms, profile takes 40 ms. Exactly 20 squad reads each run. | 559, 550, 548, 547, 548 (548) | 269, 266, 266, 266, 266 (266) |
| Premier League standings | Weekly scoreboard, standings and leaders each take 80 ms. Empty rows avoid optional enrichment. | 245, 243, 244, 244, 245 (244) | 85, 83, 83, 83, 83 (83) |
| Liga MX bracket | Weekly scoreboard and bracket each take 80 ms. | 164, 164, 163, 163, 163 (163) | 84, 82, 82, 82, 83 (82) |
| Premier League explicit Calendar | Live window and monthly scoreboard each take 80 ms when requested. | 174, 163, 162, 162, 163 (163) | 105, 82, 82, 82, 82 (82) |

The input delays isolate redundant work and scheduling. The 266 ms player render measures resolving a public slug through all 20 simulated team rosters and rendering the profile HTML. Production outcomes require a post-release field window with traffic and sample counts. Useful regressions to detect are extra summary requests per weekly banner, increased concurrent calls beyond four in a roster operation, missing links or a different result when the reader falls back to ESPN.

## Next.js HTTP routes and provider reads

The baseline had 11 GET handlers. The combined leaders endpoint brings the total to 12, all of which go through `observeApiRoute`. The `scorearc_http` inbound event measures GET/automatic HEAD through handler completion for JSON and through final stream read, late failure or cancellation for OG. It records a bounded logical endpoint, method, status, outcome, duration and correlation ID. `SCOREARC_HTTP_TELEMETRY=1` or active comparison telemetry enables these logs. Outbound `scorearc_http` measures ESPN/reader fetch and body processing, including the wire outcome (headers alone do not establish success). SSR can generate outbound events without an inbound API event. The Grafana HTTP-health dashboard groups p95 by service, direction, dependency, method and endpoint across outcomes; filter by success or failure when comparing. Cached responses served at Vercel never invoke the handler. The PR adds a fixed `Server-Timing: app;dur=<ms>` on successful and error responses with either logging configuration, for same-origin browser Resource Timing and curl. It measures origin response-ready time. A CDN hit can replay the original timing header. Pair it with the edge cache status and client elapsed time. For OG, the origin timing now includes PNG encoding. Network delivery follows the headers.

| Next path (under /api/COMP/SEASON except OG) | What can block the response on an ESPN cache miss | Mapped in-process TTL |
| --- | --- | --- |
| matches | Calendar or current-week scoreboard reads, requested period split into provider months. detail=summary adds one summary per retained match with at most four in flight. state=scheduled reads the 28-day forward window without summaries. Home/Now has a separate seven-days-back/14-days-forward window. | Plain current week 10s (all callers, implicit or explicit range), other explicit plain windows 120s, home/Now 15s, enriched 10s, forward 60s. |
| match/ID | One summary plus optional whole-edition player slug resolution when a scorer/lineup entry has an athlete ID. ESPN link enrichment has an 800ms budget. Opening a popup is distinct from enriching all matches in a list. | Summary 12s; roster below. |
| standings | Provider table or configured derived tables; competition-specific edition validation. | 60s. |
| standings/form | Table then enough consecutive scoreboard windows for each team's last five; later-phase leagues may need the whole season. Simultaneous reads for an edition share a result. | Shared in-flight request with 25s deadline, underlying tables/windows retain their TTLs. |
| bracket | Monthly scoreboard range or current scoreboard then optional standings for playoff projection. | 8s while live or projected, 5 minutes for verified settled brackets. |
| leaders, top-scorers, top-assists | The standings poll reads both boards and joins their player IDs once through leaders. The individual endpoints remain available. | Statistics and edition membership 60s. Mapped squad 300s in process plus the Next persistent cache revalidating at 300s. |
| team/ID | Checked edition membership where required, then profile, roster, completed and upcoming schedules in parallel; potentially a verified standings read. | Team 120s when cacheable; squad/membership as above. |
| player/SLUG | Edition membership and the shared slug index, then the profile. A completely cold edition index still reads every entrant’s roster. Current profiles have a shared 4s enrichment budget, including membership/identity/bio up to 2s each, overview up to 1.5s and game log up to 3s. Archived profiles use verified edition rosters. | Current player 120s, mapped squad 300s. |
| news | One competition-specific attributed/general feed. | 90s. |
| /api/og | The renderer reads the selected remote image with a bounded GET (1.5s per asset), embeds the local brand, and finishes PNG encoding. A preferred flag can fall back to a crest. | Complete cards use a 5-minute browser cache and 24-hour Vercel CDN cache with seven days of stale revalidation. Degraded cards and errors use no-store. |

Next JSON responses use CDN max-age/stale-while-revalidate of 10s/30s for live routes (matches, summary, bracket) and 60s/300s for standard routes. Archived editions use 1h/24h and errors use no-store. These are cache policies, not latency measurements. The in-process LRU has 500 entries. Scoreboard reads have a shared 15s clock across sequential months, a 4MiB per-response/16MiB aggregate cap, and enriched scoreboard+summary reads share a 15s clock. The PR extends a 15s dependency clock to previously unbounded default ESPN reads, including body consumption; shorter explicit budgets stay in effect. Selected reader mode allows a 5s first attempt within a 25s whole-operation budget shared with ESPN fallback (4 wire slots, 128 requests, 4MiB per response/32MiB overall). Compare mode also emits logical operation total duration, paired ESPN/reader durations, failures and decisions. Regular Vercel Analytics API failure events are deduplicated per endpoint/status/edition/minute and are unsuitable as a request count.

The PR removes waiting for the slowest of four before admitting more directory/summary work. It preserves the four-call cap, input order, failure handling and source isolation. In a controlled eight-team test with 100ms responses for teams 1 and 8 and 1ms for the other six, the previous implementation starts four rosters by 4ms; the revised implementation starts all eight by then (peak concurrency four). The old critical path is 200ms and the revised one is 102ms on that schedule. When no athlete is identified the match/leaderboard no longer fetches membership or rosters, while preserving null links. After the popup’s optional 800ms link window closes it stops scheduling remaining squads. Simultaneous same-instance requests for the same edition/team/UTC roster-date share a cold persistent-loader promise. Rejection evicts it immediately; caller cancellation leaves other waiters’ reads intact. Isolated reader/fallback requests keep their own budget. A cold 20-team directory still potentially needs 20 squads: scheduling and deduplication do not remove provider tail latency.

## Go reader and ingestion

The reader serves /healthz plus 14 public /v1 handler templates. The edition routes cover matches, identities, calendar, standings, bracket, top-scorers, leaders, teams, team, squad and player. Other routes cover competition news, match summary and box score. Request middleware covers normal, denied, unmatched and cancelled requests and logs elapsed milliseconds, bytes and status. The ordinary access log skips successful health probes; the HTTP-health log records route-template timings and outcomes for the Grafana endpoint p95 panel. Read-only PostgreSQL work, queue wait and serialization all contribute to the reader duration. There is no per-query or separate connection-pool wait timer in these HTTP events. Reader v1 request contexts have a 10s deadline; the admission queue waits up to 500ms, then responds 503 with Retry-After 1. The HTTP server uses 5s header read, 10s read, 30s write and 60s idle limits. Reader cache-control varies by endpoint: matches/calendar/bracket 10s live or 60s otherwise, team 120s, squad 300s, summary/box score 30s, table/leaders/membership/player/news 60s. Full-season privileged match responses, identities, errors and certain partial profile responses have no-store policies.

The ingester measures cycle duration and sleep time; 20s live vs 5min slow polling is a freshness cadence. Fast/slow cycles have 18s/4m30s deadlines. ESPN client defaults to up to three attempts, 15s per HTTP call and 250ms initial exponential backoff; a scoreboard window has a 45s budget. HTTP-health outbound events record each external attempt including dependency, status, outcome, duration and known bytes. These clocks describe future reader freshness and dependency health; the ESPN-default website does not wait for a Go ingestion cycle on a live user request.

Sources within the repo: src/lib/telemetry/{inbound,http,server}.ts, src/app/api/errorResponse.ts, src/server/data/{store,cache,scoreboardWindow,standingsForm,playerIndex,sourceSelection,readerTransport,readerComparison}.ts, backend/reader/{server,main,observability,handlers}.go, backend/ingester/{main,schedule}.go, backend/shared/{httphealth,espn,source}/, infra/grafana/dashboards/scorearc-http-health.json.

## Repeating the measurements

Use Vercel CLI with read access to the ScoreArc project. The examples reproduce the baseline window. Use a fresh, equal-length production window after release, ideally filtered by deployment when old and new revisions overlap. Read the aggregate `summary` in the JSON. Computing the median of daily percentiles gives a different statistic.

```sh
window=(--project score-arc --environment production --since 2026-11-22T00:00:00Z --until 2026-11-29T00:00:00Z --granularity 1d --limit 100 --json)
vercel metrics vercel.speed_insights.fcp_ms --aggregation p75 --group-by route "${window[@]}"
vercel metrics vercel.speed_insights.fcp_ms --aggregation count --group-by route "${window[@]}"
vercel metrics vercel.function_invocation.function_duration_ms --aggregation p95 --group-by route "${window[@]}"
vercel metrics vercel.function_invocation.count --aggregation count --group-by route "${window[@]}"
vercel metrics vercel.analytics.event.count --aggregation count --group-by eventName "${window[@]}"
```

Repeat the first pair for ttfb_ms, lcp_ms, inp_ms and cls. Group by deviceType for the device split. Use Web Analytics custom event properties to group Interaction response by action, surface, outcome and elapsed. Compare successful, failed and cancelled reads with their counts. Speed Insights records supported navigations and paints. The foreground timers end at body parsing or failure, before React paints the final result. [Vercel metrics CLI](https://vercel.com/docs/cli/metrics)

For the physical service inventory, use the following instant LogQL queries with the evaluation time set to 2026-11-29 00:00 UTC. Replace 0.95 with 0.50 for the median. Use the same interval and filters when comparing. The HTTP-health dashboard has the corresponding time series. [ScoreArc HTTP health](https://grafana.scorearc.futbol/d/scorearc-http-health)

```logql
sum by (service, direction, dependency, endpoint) (count_over_time({job="scorearc", event="scorearc_http"} | json direction, dependency, endpoint | __error__="" [1h]))
quantile_over_time(0.95, {job="scorearc", event="scorearc_http"} | json direction, dependency, endpoint, durationMs | unwrap durationMs | __error__="" [1h]) by (service, direction, dependency, endpoint)
```

To check user-facing API delivery, curl a normal published URL and record status, cache status, Server-Timing, first byte and full body together. Use a published signed share URL for OG. Confirm the response is a complete PNG. To compare image bytes, take loaded .dg-crest, .cm-mark, .dg-nwimg, .mw-crest and .mc-crest sources on the same home snapshot, deduplicate and compare successful CDN responses at the same supported paths.

## What to check after release

1. Start with player FCP and browser TTFB, then player/team origin p95, roster call volume and timeouts. Compare like devices, editions, cache states and traffic volumes. The new worker scheduling preserves a full-edition roster lookup for identity collisions, so one very slow roster can still dominate.
2. Compare match-summary and calendar-month success, error and cancellation counts by elapsed bucket. Review slow or abandoned reads alongside the matching origin and provider durations. The previous release has no foreground completion series for this comparison.
3. Review standings-form and share-card p95 separately. Subject cards now skip the unrelated competition-logo probe, and competition cards skip crest probes they cannot display. Rendering and streaming still contribute to OG time.
4. Recheck the reader news upstream failure before routing additional traffic there. The existing reader logs identify the endpoint. A database/query-level breakdown would require additional tracing if the reader itself becomes a bottleneck.

Post-release p75/p95 and new feature usage require new traffic on a released revision. The controlled comparisons above quantify effects observed before merge.

## Player-profile follow-up, November 29

At 09:19 UTC, three requests to the production Premier League player page on revision `9848291` returned HTTP 200. From the same workstation, Erling Haaland took 1,211 ms to first byte, Phil Foden took 879 ms, and an immediate repeat of Haaland took 323 ms. All three were Vercel edge misses. These are individual navigations. The seven-day field percentiles above describe the earlier population.

For the first Haaland request, Vercel logged one 637 ms ESPN control operation. **414 ms elapsed before profile enrichment started.** Verifying edition membership required a standings request, then all 20 club rosters to disambiguate the public player slug. Individual roster requests took 27–155 ms and ran up to four at a time. The remaining 223 ms included identity, bio, season event log, completed club schedule and five match summaries. That accounts for all 30 physical upstream calls. The repeated Haaland request ran the same 20 logical squad lookups but made zero physical calls and its data operation finished in 3 ms.

The built website and JSON API also generated different persistent keys for the same team roster. Next incorporates the cache callback’s source text into its key, and the two bundles minified that function differently. An API request populated the data cache, then an HTML request on another worker fetched all 20 rosters again. The revised keys explicitly identify the cache format and edition. A complete, compact edition identity snapshot covers every participating club. Individual team entries retain the fields required to verify membership and player totals. The directory, leaderboards, summary links, page and JSON API can reuse that evidence on ordinary ESPN traffic.

With one club returning 503 in a 20-club replay, the initial lookup made 20 roster calls. Both the immediate retry and the retry after restarting the worker called only the unavailable club. When it recovered, one successful roster call completed the index. After all clubs expired, each refreshed once. At revision `06f83e2`, incomplete archives still relied on individual team caches. The archive measurements below cover the subsequent fix. Known slugs can use the previous complete index during a background refresh. If a slug is absent from that index, its request joins the edition refresh before deciding whether to return a profile, a 404 for a verified absence, or an upstream error for incomplete coverage. Sampled reader comparisons and budgeted fallbacks retain their own data-source paths.

The duplicate-call audit also found two independently polled leaderboard endpoints resolving the same statistics and player identities. On a visible standings page with both boards, each 30-second refresh now sends one standings request and one combined leaders request. The table updates as soon as its response arrives. Chromium confirmed both 200 responses and both populated boards. The 15-second match banner and optional standings-form request have separate inputs and schedules. Existing individual scorers and assists endpoints still serve their original JSON shapes.

### Matched player replay

Two local production builds ran the same successful ESPN inputs for Haaland and Foden, including their five most recent match rows. Each provider response had a fixed 60 ms delay. Each of three runs began with an empty Next Data Cache, requested Haaland twice and then Foden, restarted the Node server while retaining that cache, requested Foden’s API again, and finally requested Haaland’s HTML. The table reports median elapsed time for the complete HTTP response and physical upstream calls per request. The JSON responses for both players were byte-identical on the two revisions.

| Surface and cache state | Baseline | Revised | ESPN calls before → after |
| --- | ---: | ---: | ---: |
| Haaland API, empty edition and player caches | 671 ms | 683 ms | 30 → 30 |
| Haaland API, warm repeat in the same worker | 4 ms | 6 ms | 0 → 0 |
| Foden API, first visit to a teammate in that worker | 131 ms | 71 ms | 4 → 3 |
| Foden API, previously visited player after a worker restart | 349 ms | 135 ms | 10 → 1 |
| Haaland HTML, previously visited through the API | 663 ms | 126 ms | 30 → 1 |

In a separate browser check, each run warmed only Haaland’s API, restarted the server and navigated to his English profile in a fresh 390 × 844 Chromium window. Median first byte fell from 715 ms to 141 ms and median first contentful paint fell from 784 ms to 188 ms across three runs on each build. The page rendered his name and five match rows each time. These browser results describe an API-warmed edition on a new worker. A completely new edition still needs all 20 rosters to verify player identities. A player never visited on either worker still needs personal enrichment. Testing that case on a fresh worker with only Haaland previously visited took 10 upstream calls for Foden on both builds. A separate replay changed the provider roster after expiring the edition snapshot. The first lookup of the new slug returned 200 and a verified missing slug returned 404.

For current profiles with verified team membership, successful and complete enrichment can be shared across workers for up to 120 seconds. Age rolls over at midnight UTC. Two empty workers can still start the same fill before either publishes a result. The remaining request in the one-call cases verifies edition membership from standings. For a new profile, identity, bio and event-index reads can now start while membership is being checked. In an isolated test with an 80 ms upstream delay and cold membership, median enrichment took 330 ms compared with 494 ms previously. Two simultaneous same-profile loads issued eight JSON reads and one roster read in total, down from 16 JSON reads and one roster read. A teammate can reuse a finished club schedule for up to 60 seconds. A new played event missing from that schedule triggers a refresh.

To recheck the worker boundary with live inputs, build an isolated checkout and run it with `SCOREARC_DATA_SOURCE=espn SCOREARC_HTTP_TELEMETRY=1 npm start`. Request `/api/premier-league/2026-27/player/erling-haaland`, restart the process with the same build and Data Cache, then open `/en/c/premier-league/2026-27/player/erling-haaland` within 120 seconds. Count outbound `scorearc_http` events by endpoint during each request. On production, group comparison read and wire events by operation ID inside each invocation. Compare the next released revision’s player FCP and TTFB with sample counts and matching device cohorts.

### Archived World Cup profiles after PR #334

Production on November 29, 2026, 1–9 p.m. Pacific, revision `06f83e2`, recorded 46 player-page HTTP 500s across 27 distinct URLs. There were 34 failures for 1998, four for 2002 and eight for 2006. The 1998 code classified verified, empty squads as incomplete and retried during error rendering. Each of five sampled error pages issued 64 successful but empty roster reads. For 2002 and 2006, missing season-qualified team rosters prevented the lookup from returning a normal missing-profile response.

The route's p75 first contentful paint (FCP) was 4,444 ms across ten desktop Chrome visits. Only two visited URLs returned a profile. Three matched 404s and five matched 500s. The 4,444 ms observation was David Beckham's 2006 profile. The browser received its first byte at 3,609 ms and painted 835 ms later. The matching function ran for 1,027 ms. Its ESPN read took 1,006 ms and requested standings and 32 rosters. The 31 successful rosters comprised 5.6 MB of upstream data. Mexico returned 404. The slowest paint was an error page for Luis Romo in 1998 at 8,848 ms, including 7,405 ms before first byte.

Each visited path had one FCP and one browser TTFB in the same minute and country and one GET in the corresponding five-minute window. Origin and browser events share no session key. The measurements cannot assign the remaining browser time to a network hop, script or asset. In a separate production Chromium trace, Beckham's name was present in the initial HTML and was the largest painted element.

Two local production builds replayed identical recorded ESPN responses with 60 ms delay per call. Each of three runs began with an empty edition cache. We then restarted the server and advanced the application clock by ten minutes to exercise the previous five-minute roster expiry. A fresh desktop Chromium context loaded Beckham with speculative route requests blocked to isolate his page. Values are medians.

| Request and cache state | Before | With the fix | ESPN requests before → after |
| --- | ---: | ---: | ---: |
| Beckham, empty cache, HTML first byte | 781 ms | 761 ms | 33 → 33 |
| Beckham, ten-minute-old cache, browser first byte | 711 ms | 160 ms | 33 → 1 |
| Same navigation, first contentful paint | 796 ms | 228 ms | Same requests |
| Luis Romo, 1998, HTML first byte | 624 ms (500) | 15 ms (404) | 65 → 0 |
| Davor Vugrinec, 2002, fresh worker after a prior visit, HTML first byte | 142 ms (200) | 70 ms (200) | 3 → 1 |

The daily ESPN archive index lets repeated visits reuse verified squad identities and known roster gaps across workers. A cold supported edition still needs all 32 rosters. The remaining call on a fresh worker checks edition membership. A separate browser run on the old build also prefetched England's team page from Beckham's profile and triggered team details and two schedule requests. Both links now fetch the team page on selection. These local measurements establish the work removed. A new production sample after release is needed to measure the change in user paint times.

### Current player profiles and first visible content, November 30

**Production after the archive fix.** Vercel Speed Insights recorded 26 desktop player visits in each of two one-hour windows around PR #344. On November 30 UTC, the before window was 06:49–07:49 and the after window was 07:50–08:50. The URLs and users varied. Median first contentful paint (FCP) moved from 1,436 to 1,452 ms, p75 from 1,843 to 1,942 ms and p95 from 3,196 to 2,766 ms. Browser p75 time to first byte moved from 1,132 to 1,066 ms. Neither window supplied mobile or largest-contentful-paint observations. These samples show a faster slow tail but do not establish a general speedup.

Excluding marked synthetic checks, player-page functions returned 14 HTTP 500s in 199 invocations before the release and zero in 243 after. We also revisited all 27 previously failing URLs in production. Each missing page and its API returned 404. The Beckham (2006) and Vugrinec (2002) pages and APIs all returned 200 with the expected player and national team.

One Ochoa visit took 2,766 ms to first paint, including 2,235 ms before the browser received a byte. Its matching ESPN control operation took 559 ms. A cold 2026 World Cup slug lookup checks 48 squads to handle name collisions. Enrichment also checks the player's own roster. The old page held back an already verified name, team and season totals until the match log and career finished. The revised page can send that header earlier. A second change lets a fresh worker reuse the verified entrants until their original 60-second expiry.

**Matched local benchmark.** Two production builds used identical ESPN responses with 60 ms per physical upstream call. The baseline was `176dc27`. Each cell is the median of three independent runs. Chrome used a fresh 390 × 844 context. It measured both first paint and the player name's render time. They matched on these pages. Remote images and speculative requests were excluded from both builds. Empty caches started a new server. A warm repeat reused the same server. Expiry restarted the server after aging both persistent timestamps and the cache by six minutes. The fresh-worker case restarted after an API visit with the cache still valid.

| Player and cache state | Name painted before → after | HTML first byte before → after | API first byte before → after | Physical ESPN calls before → after |
| --- | ---: | ---: | ---: | ---: |
| Ochoa, empty | 1,400 → 1,200 ms | 1,338 → 1,134 ms | 1,313 → 1,389 ms | 59 → 59 |
| Ochoa, warm repeat | 100 → 96 ms | 22 → 21 ms | 9 → 10 ms | 0 → 0 |
| Ochoa, expired | 580 → 288 ms | 496 → 235 ms | 465 → 455 ms | 59 → 59 |
| Ochoa, fresh worker after API visit | 288 → 176 ms | 209 → 108 ms | — | 1 → 0 |
| Haaland, empty | 796 → 692 ms | 721 → 609 ms | 737 → 757 ms | 30 → 30 |
| Haaland, warm repeat | 96 → 68 ms | 18 → 18 ms | 5 → 6 ms | 0 → 0 |
| Haaland, expired | 412 → 288 ms | 353 → 232 ms | 343 → 341 ms | 30 → 30 |
| Haaland, fresh worker after API visit | 328 → 172 ms | 242 → 110 ms | — | 1 → 0 |

The counts include background refreshes. A fresh worker with valid shared data eliminated its remaining standings call. Completely cold editions still needed all 48 World Cup or 20 Premier League squads. Cold API responses took 76 ms and 20 ms longer in these runs. Both builds returned identical complete JSON and rendered the same profile text, including one match and nine career rows for Ochoa and five matches and seven career rows for Haaland. English and Spanish visitors with JavaScript disabled could open complete server-rendered history. The new browser measurements describe the proposed change in a controlled replay. Its production effect requires field measurements after release.

### API and image delivery, November 30

Two local production builds, starting from `663e1e8`, served the same routes to
Chrome with the browser cache disabled. The table gives total encoded image
bytes observed during navigation and the following second. All image requests
on the revised pages returned 200. Measurements use a 390px viewport at 2×
device scale. The standings row is the median of three cold-browser visits.
The other rows each represent one visit.

| Page | Image requests before → after | Image bytes before → after |
| --- | ---: | ---: |
| Premier League standings | 43 → 23 | 1,885,655 → 189,203 |
| Liga MX standings in Spanish | 39 → 21 | 1,761,024 → 155,810 |
| World Cup home | 68 → 68 | 3,318,138 → 545,975 |
| Homepage | 27 → 27 | 662,327 → 192,241 |

On the Premier League standings runs (5 Mbps download, 100 ms latency, 4× CPU
slowdown), median largest contentful paint went from 1,596 to 1,236 ms.
Individual runs ranged from 1,460 to 3,108 ms before and 1,212 to 2,440 ms
after. Other routes used an unthrottled connection. Homepage LCP was slower in
its single run (1,548 to 2,464 ms) despite transferring fewer bytes. These
samples establish the removal of duplicate downloads and image transfer. Use
post-release field measurements to assess how the pages feel to visitors.

**Player profiles after directory publication.** A separate production-mode
replay started one cold process to publish each directory and a second process
to serve a visitor. Its comparison used the same code with an empty directory.
Both replayed the same ESPN responses with 60 ms per physical request. Fresh
390px browser contexts excluded image and prefetch traffic. Each cell is the
median of three independent trials.

| Profile | Time to paint player name, empty → published | Full JSON API response, empty → published | Roster requests on visitor path | All ESPN requests on visitor path |
| --- | ---: | ---: | ---: | ---: |
| Guillermo Ochoa, World Cup 2026 | 1,192 → 240 ms | 1,337 → 409 ms | 48 → 0 | 59 → 10 |
| Erling Haaland, Premier League 2026–27 | 684 → 216 ms | 738 → 291 ms | 20 → 0 | 30 → 9 |

All 24 visitor requests returned 200. The JSON bodies matched their recorded
profiles. Publication pays the roster cost ahead of the visitor. If a release
probe fails or the stored evidence expires, the next lookup can still need
upstream reads. In production, filter the opt-in `scorearc_player_index` log
by competition, season, cache path and outcome. Use its `durationMs` and
`ageMs` alongside correlated outbound `scorearc_http` roster events and browser
paint by revision, excluding `ScoreArcPerfCheck` traffic.

A November 30 production recheck before this change requested all 27 historical
1998, 2002 and 2006 URLs that previously returned 500 and their 27 matching
APIs. All 54 returned an appropriate 404. Beckham (2006) and Vugrinec (2002)
also returned the expected player and team on both the website and API.

At the time of that recheck, the preceding profile change (PR #345) had been
live for about 15 minutes. Across equal 12-minute windows on November 30 UTC,
Speed Insights recorded seven desktop player first paints from 17:20–17:32 and
one from 17:33–17:45. Both medians were 1,441 ms. This sample is too small to
establish a real-user speedup from that release.
