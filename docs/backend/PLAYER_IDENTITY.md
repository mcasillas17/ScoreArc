# Player identity — the slug contract

**Status:** Frontend slug algorithm implemented; persisted backend slug proposal remains open. T16.3 addressing update: 2026-11-01.
**Applies to:** frontend player pages (E5) and the backend data model / API.
**Owners:** both sides. The frontend derives these slugs from provider data
today; under this proposal the backend will mint the same slugs as public
player ids. It does not yet: it keys players by canonical UUIDv7 through
`player_external_ref` and serves no player slug. T10.4 adds a canonical UUID profile route with
`playerSlug: null`; the proposed slug URL below is not an implemented reader
address. T16.3 keeps frontend slug generation unchanged, resolves the resulting
provider athlete reference through the reader's persisted `/identities`
crosswalk, then calls the UUID profile route. See [the player read
contract](READER_CONTRACT.md#t104-player-contract) and [adapter
identity policy](READER_DATASTORE.md#identity-and-source-operations).

## The rule

A player's public identifier is a **name slug**, scoped to a competition
season. Provider ids (ESPN athlete numbers) never appear as public navigation
identifiers or links — same rule the team
pages already follow (`mex-america`, never `227`). Some response fields carry
them as provider-scoped values, by design, and lineup jersey URLs still embed
them as an open gap: see the exceptions below.

```
/c/liga-mx/2026-apertura/player/ali-avila
GET /v1/competitions/liga-mx/2026-apertura/players/ali-avila
```

## Slug algorithm

From the player's full display name, in order:

1. Unicode-normalize to NFD and strip combining marks (`é` → `e`, `ñ` → `n`).
   Same folding `TeamSearch.tsx` already uses.
2. Lowercase.
3. Fold the letters NFD cannot reach (they carry no combining mark, so step 1
   would *delete* them rather than fold them): `ø`→`o`, `đ`→`d`, `ð`→`d`,
   `ł`→`l`, `ß`→`ss`, `æ`→`ae`, `œ`→`oe`, `þ`→`th`.
4. Replace every run of characters outside `[a-z0-9]` with a single `-`.
5. Trim leading/trailing `-`.

`"Alí Ávila"` → `ali-avila` · `"N'Golo Kanté"` → `n-golo-kante` ·
`"Martin Ødegaard"` → `martin-odegaard` (not `martin-degaard`)

## Collisions

Two players in the **same competition season** producing the same slug: both
get the team abbreviation appended, folded by the same algorithm
(`rodrigo-lopez-qro`, `rodrigo-lopez-atl`). Deterministic — applied to both
sides of the collision, never just the newcomer. Same name **and** same team:
append shirt number after the abbr. Collisions across different competitions
are not collisions; the slug is season-scoped.

## Frontend lookup cache

Ordinary ESPN reads share the identity rows for a verified set of edition entrants. The slug algorithm still runs with the caller’s team ordering and abbreviations, so the directory and profile resolve collisions consistently. Current profiles with complete enrichment have a separate 120-second cache. Sampled reader comparisons, selected-reader fallbacks and explicitly partial archive rosters retain their own lookup paths.

Ordinary ESPN reads can also reuse the ordered edition entrant list across workers until its original 60-second deadline. The page can send the verified player header and season totals while the same read finishes match and career history. Archive pages and source-selection attempts that can switch providers wait for the completed profile.

The edition entrants, identity projection, full team rosters and current profiles use explicit versioned Next Data Cache keys across HTML and API builds. Bump the corresponding key version when changing a persisted shape, its validation or the meaning of its fields. The [response-time inventory](../RESPONSE_TIMES.md#player-profile-follow-up-november-29) contains the restart and stale-index checks.

## Stability

- A published slug never changes. A player rename (marriage, transliteration
  fix) mints a new slug and the old one **redirects**; it is never reused for
  a different player.
- A transfer does not change the slug — it contains no team component unless
  collision-forced, and a collision-forced suffix is frozen at mint time.
- Proposed: the backend will store the slug as the player's public id
  alongside its internal UUIDv7. Implemented today: the UUIDv7 alone, which
  provider player ids map to only through `player_external_ref`, per the
  canonical-identity design. A scorer's `athleteId` is stored outside it as
  a provider-scoped value, never resolved there
  ([READER_CONTRACT, T16.2](READER_CONTRACT.md#t162-identity-and-dto-contract)).

## Website directory freshness

The ESPN website store caches the collision-safe player directory by competition,
season and sorted entrant IDs. For the current World Cup and Premier League,
frontend releases populate this cache through the ordinary player lookup. A
complete roster set can then serve a new worker. The oldest club observation
sets the five-minute current-season freshness deadline. Expired evidence still
needs verification for a missing slug, including transfers. Archive directories
retain their daily verification window. Release warmup runs once per deployment.
The next ordinary lookup handles later refreshes. See [frontend promotion](RELEASES.md#project-scoped-vercel-promotion).

## Enforcement

The frontend test suite asserts no rendered `href` matches
`/(player|team)/[0-9]+` — a bare provider number in a public link fails CI.
The backend API contract tests should assert the same about the public ids and
links in response bodies; the provider-scoped fields listed below are the
documented exceptions.

## The deliberate exception

Internal match-detail fetches (`/api/.../match/{eventId}`) use provider event
ids. T16.3 deliberately preserves this client plumbing: reader lists and player
game logs are normalized through persisted crosswalks before reaching the
frontend, and each popup resolves its provider reference back to a reader UUID.
Previously returned references work after a cold start or rollback to ESPN.
Public player/team links still use their slug contracts.

Some responses carry the provider athlete id as a provider-scoped value, never
a public player link: `Scorer.athleteId`, `LineupPlayer.athleteId`
and `StatLeader.athleteId`, which the route layer resolves to the player's slug
for links, and, on the frontend API, `SquadPlayer.id` and `PlayerProfile.id`.
The reader serves source-qualified nullable `Scorer.athleteId`,
`LineupPlayer.athleteId` and `StatLeader.athleteId`; its T10.4 profile `id` is
a canonical UUID. See [the T16.2 contract](READER_CONTRACT.md#t162-identity-and-dto-contract).
Its `SquadPlayer.id` is the provider athlete id (T10.3,
[READER_CONTRACT](READER_CONTRACT.md#t103-team-and-squad-contract)).
The server-only T16.3 crosswalk request addresses provider references through
`/identities?kind=player&from=espn&ids=…`; it does not expose a numeric player
navigation route.

Existing lineup `jersey` image URLs can embed provider event and athlete ids;
T10.2 preserves those stored asset URLs. They are not public player route
identifiers. Neither T10.3 nor T10.4 synthesizes headshot or flag URLs from provider ids.
