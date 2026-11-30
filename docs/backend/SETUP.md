# ScoreArc Backend — Setup (tools + accounts + cloud provisioning)

Everything needed to go from a fresh macOS machine (e.g. the Mac Mini) to a
working dev + deploy environment for the ScoreArc backend. Copy-paste friendly.

Target OS: **macOS** (Apple Silicon or Intel). If on Linux, swap `brew` for your
package manager; all the CLIs below have Linux builds.

> 📍 This is an **operations/setup** reference. For live deployment status — what
> is running, healthy, or broken right now — see
> [`docs/CURRENT_STATE.md`](../CURRENT_STATE.md), the canonical status ledger.

> ⚠️ **Needs a human (an unattended agent cannot do these):** creating the
> accounts in §0; the browser OAuth logins `gh auth login` / `fly auth login` /
> `vercel login` / `wrangler login` (§1–§2); adding a card to Fly; creating the
> **R2 API token** in the Cloudflare dashboard (§6); and pointing
> `scorearc.futbol` DNS at Cloudflare for the CDN (§6). Do these first (or hand
> back to the human when you reach one); everything else an agent can run.

---

## 0. Accounts you need (free tiers are fine to start)

| Service | Used for | Sign up |
|---|---|---|
| **GitHub** | the monorepo + CI/CD | github.com — you need push access to `mcasillas17/ScoreArc` |
| **Vercel** | hosts the frontend **and** provisions the Neon Postgres | vercel.com (log in with GitHub) |
| **Neon** | the Postgres DB (provisioned *through* Vercel; you may also get a direct Neon login) | neon.tech (usually auto-created via the Vercel integration) |
| **Fly.io** | runs the Go services (ingester + reader) | fly.io — needs a card on file even on the free allowance |
| **Cloudflare** | R2 object storage + CDN for logos | cloudflare.com (free R2 tier: 10 GB storage, zero egress) |

---

## 1. Base tools

### 1.1 Homebrew (if not already installed)
```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

### 1.2 Git + GitHub CLI
```bash
brew install git gh
gh auth login          # authenticate to GitHub (choose HTTPS + your account)
```

### 1.3 Go (the backend language) — **1.26 or newer**
```bash
brew install go
go version             # expect: go version go1.26.x  (must be >= 1.26)
```

### 1.4 Node.js + npm (for the frontend + the config export script) — **22.22.2 or newer**
```bash
brew install node
node --version         # expect v22.22.2 or newer
```
The repo uses `tsx` (via `npx`) for the `export-competitions` script — no global install needed.

> The Node floor is **≥ 22.22.2** (jsdom 30, used by the Vitest suite, requires
> it); CI pins **22.23.2** (`.github/workflows/ci.yml`). Node 20 no longer
> passes the test suite.

### 1.5 PostgreSQL client (`psql`) — to run migrations + inspect the DB
```bash
brew install libpq
brew link --force libpq     # puts psql on PATH
psql --version              # expect psql (PostgreSQL) 16.x or newer (matches Neon)
```

### 1.6 golang-migrate (`migrate`) — applies the SQL migrations
```bash
brew install golang-migrate
migrate -version
```
Required for any database the reader or ingester runs against: both refuse to
start without the `schema_migrations` ledger `migrate` keeps
([schema readiness](RELEASES.md#schema-readiness)). Applying the `.sql` files with
`psql -f` (§5.3) creates no ledger, so it suits only throwaway databases.

### 1.7 sqlc — optional for future generated query layers
```bash
brew install sqlc
sqlc version
```

The implemented reader uses compile-checked Go scan targets and pgx placeholders
directly; it does not currently require generated sqlc output.

### 1.8 Docker — build Go container images + run testcontainers for repo tests
```bash
brew install --cask docker      # Docker Desktop
open -a Docker                  # start it; wait for the whale icon
docker version                  # daemon must be running
```
(Fly can build images remotely, so Docker is optional for *deploy*, but it's
needed for local `docker build` and for the ingester/reader repository tests that
spin up an ephemeral Postgres via testcontainers.)

---

## 2. Host CLIs

### 2.1 Fly.io (`flyctl`) — deploy the Go services
```bash
brew install flyctl
fly auth login          # opens a browser
fly auth whoami
```

### 2.2 Vercel CLI — link the project + provision/read the Neon Postgres
```bash
npm i -g vercel
vercel login
# from the repo root, link to the existing ScoreArc project:
vercel link
```

### 2.3 Cloudflare Wrangler — create/manage the R2 bucket
```bash
npm i -g wrangler
wrangler login          # opens a browser to authorize
wrangler whoami
```

---

## 3. Clone the repo + verify the existing backend builds

```bash
cd ~/build   # or wherever you keep projects
git clone https://github.com/mcasillas17/ScoreArc.git
cd ScoreArc
git checkout main
git pull --ff-only
git checkout -b feat/<your-backend-slice>

# frontend deps (needed for the config export + tsc/tests)
npm install

# backend builds + tests
cd backend && go build ./... && go test ./... && go vet ./... && cd ..
# expect: config/shared/reader tests PASS, no build or vet errors
```

---

## 4. Provision the database (Neon, via Vercel)

The frontend does **not** connect to Postgres directly — only the Go services do.
Provisioning through Vercel is for the single dashboard + billing; you then copy
the connection strings to Fly.

1. In the **Vercel dashboard** → your ScoreArc project → **Storage** → **Create
   Database** → **Postgres (Neon)**. Pick a **region close to where you'll run
   Fly** (§7) — Neon uses AWS-style regions, Fly uses 3-letter codes, so match
   them: `us-east-1 ↔ iad`, `us-east-2 ↔ ord`, `us-west-2 ↔ sea`,
   `eu-central-1 ↔ fra`, `eu-west-2 ↔ lhr`, `ap-southeast-1 ↔ sin`. (Decide the
   region once here and reuse it for the Fly apps in §7.) Name it e.g. `scorearc-db`.
2. Vercel creates a Neon database and shows connection strings. You need **two**:
   - **Pooled** (has `-pooler` in the host, or a "pooled connection" tab) — for
     the long-running Go services (avoids exhausting connections).
   - **Direct / unpooled** — for running **migrations** (pooled/transaction-mode
     PgBouncer can't run some session-level DDL).
   Copy both. (You can also open the DB in the **Neon console** for role/branch
   management — it's a real Neon project.)
3. Keep these safe; they go into Fly secrets (§7) and are used for migrations (§5).

> Naming note: the migrations create DB **roles** `scorearc_reader` (SELECT-only)
> and `scorearc_ingester` (write). You'll also create **login users** mapped to
> those roles, each with its own connection string, so the reader physically
> cannot write. See §5.4.

---

## 5. Run the migrations

Migrations live in `backend/migrations/`. Use the **direct/unpooled** connection
string from §4.

### 5.1 Export the direct connection string
```bash
export DIRECT_DSN='postgres://<user>:<pass>@<direct-host>/<db>?sslmode=require'
```

### 5.2 (Option A) with golang-migrate
```bash
cd backend
migrate -path migrations -database "$DIRECT_DSN" up
# expect: the full ordered chain applies, 0001_init through the latest migration
```

Apply the **full ordered migration chain** — every file in `backend/migrations/`,
in sequence, from `0001_init` through the latest committed migration (currently
`0024_standing_table_membership`; for an existing database see
[RELEASES](RELEASES.md#migration-0024-standing-table-membership)) — before
deploying the reader or ingester from this release.
The reader and ingester select columns and rely on constraints added across that
chain, so deploy binaries only against a database migrated through the current
head, and never roll a migration back while a binary that depends on it is
serving traffic. (Migration numbering has gaps — some pre-launch migrations were
folded into `0001` before deployment — so trust the files on disk, not a
contiguous count.)

This is enforced at startup: both services refuse to run unless the ledger holds
one clean row at exactly the head they embed, readable by their own role
([schema readiness](RELEASES.md#schema-readiness), including the pre-release
verify/apply/verify order). Every Fly deploy runs the same check first, as
`release_command` from the new image, and stops before replacing any service machine
when it fails ([release-time gate](RELEASES.md#release-time-schema-gate)).

For an existing version-22 database, the separately approved 0023 apply/release
sequence and narrow startup prerequisite checks are in
[MATCH_FRESHNESS.md](MATCH_FRESHNESS.md#schema-and-separately-approved-release-order).
Do not merge dependent binaries into an automatically releasing main branch
before schema readiness and release authorization are arranged. No code path
auto-migrates production.

For a team-profile `500` with a healthy `/healthz`, follow the reader's
[team schema verification and repair procedure](../../backend/reader/README.md#operator-verification-and-repair)
before running migrations against an existing deployment. It separates read-only
schema/ledger diagnosis from an explicitly authorized operator repair.

### 5.3 (Option B) with psql directly — throwaway databases only

This path has no migration ledger and the SQL files are intentionally versioned,
not re-runnable. The reader and ingester refuse to start against such a database
(`ledger_absent`), so use it only for a throwaway database that never runs the
services. Use `golang-migrate` for every environment that does.

```bash
cd backend
for migration in migrations/*.up.sql; do
  psql "$DIRECT_DSN" -v ON_ERROR_STOP=1 -f "$migration"
done
```

### 5.4 Create the least-privilege login users and grant them their roles
The migrations create the **group roles**; create **login users** for each
service and grant membership (run once, as the DB owner):
```bash
psql "$DIRECT_DSN" <<'SQL'
CREATE USER scorearc_reader_user   WITH PASSWORD '<pick-a-strong-password>';
CREATE USER scorearc_ingester_user WITH PASSWORD '<pick-a-strong-password>';
GRANT scorearc_reader   TO scorearc_reader_user;
GRANT scorearc_ingester TO scorearc_ingester_user;
SQL
```
Build the two service connection strings using the **pooled** host:
```
READER_DSN   = postgres://scorearc_reader_user:<pass>@<pooled-host>/<db>?sslmode=require
INGESTER_DSN = postgres://scorearc_ingester_user:<pass>@<pooled-host>/<db>?sslmode=require
INGESTER_LEASE_DSN = postgres://scorearc_ingester_user:<pass>@<direct-host>/<db>?sslmode=require
```

The singleton lease is session-scoped and therefore **must not** use Neon's
transaction-pooled endpoint. Both ingester DSNs use the least-privilege login,
never the owner/admin account.

### 5.5 Verify the schema + the read-only guarantee
```bash
psql "$DIRECT_DSN" -c '\dt'
# expect tables: team, match, match_detail, standing, top_scorer,
#                standing_snapshot, win_prob_snapshot, odds_snapshot, ingest_run

# the reader MUST be read-only — this should ERROR with "permission denied":
psql "$READER_DSN" -c "INSERT INTO team(id,name,abbr) VALUES('x','x','x');"
```

> **Apply-time note carried over from review:** the migrations' `ALTER DEFAULT
> PRIVILEGES` statements have no `FOR ROLE`, so they apply to objects created by
> the *same role that ran the migration*. Run all migrations as the same
> owner/admin role, and future tables inherit the reader/ingester grants.

---

## 6. Object storage + CDN (Cloudflare R2)

We use **two R2 buckets with deliberately different access postures.** They share
one account, one API token and one S3 endpoint — only the bucket name differs.

| Bucket | Env var | Access | Holds |
|---|---|---|---|
| `scorearc-assets` | `R2_BUCKET` | **public**, via `cdn.scorearc.futbol` | mirrored club and national-team crests |
| `scorearc-espn-historic` | `R2_RAW_BUCKET` | **private** — no public access, no custom domain | raw ESPN JSON payloads (play streams) archived for reprocessing |

Env var names describe the **role**; the values name the **resource**. Never
hardcode a bucket name in Go — a rename must be a secret change, not a code change.

### 6.1 Create the buckets

```bash
wrangler login --use-keyring    # keychain, not a plaintext token file
wrangler r2 bucket create scorearc-assets
wrangler r2 bucket create scorearc-espn-historic
```

### 6.2 Create the API token (dashboard only)

There is no `wrangler` subcommand for this — `wrangler r2 bucket` covers buckets,
domains, lifecycle, CORS and locks, but not credentials.

Cloudflare dashboard → **R2** → **Manage R2 API Tokens** → **Create**:
- Permission **Object Read & Write** — *not* Admin. Least privilege applies here
  exactly as it does to the Postgres roles.
- Scope it to **both** buckets.

Save `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. **The secret is
shown once and cannot be retrieved again.** Put it in a password manager, then set
it with `fly secrets` (§7). Never in a file, never in the repo.

### 6.3 Public access — the assets bucket ONLY

```bash
wrangler r2 bucket domain add scorearc-assets \
  --domain cdn.scorearc.futbol --zone-id <zone-id>
```

`scorearc.futbol` is already on Cloudflare nameservers, so this is additive and
does not touch the apex record serving the live site from Vercel.

Prefer the custom domain over the `r2.dev` URL. Per Cloudflare's docs, `r2.dev` is
"rate-limited and should only be used for development purposes" and is "intended
for non-production traffic".

The ingester writes extensionless objects at `teams/{id}` and returns URLs such as
`https://cdn.scorearc.futbol/teams/{id}`. The validated upstream content type
remains object metadata; callers must not infer format from a suffix.

#### Cache the public team artwork at the edge

The public objects carry a one-year immutable browser policy. Cloudflare can still report `DYNAMIC` on the extensionless URLs. The website also serves small copies through its own image optimizer. For clients of the Go API, the [public team crest Cache Rule](../../infra/cdn/team-crests-cache-rule.json) makes ordinary public crest requests eligible at the Cloudflare edge, honors origin freshness and excludes HTTP errors from storage.

The rule belongs in the zone’s existing `http_request_cache_settings` entry point. Inspect the existing rule order, then add this one rule using the dashboard or the Rulesets API with zone Cache Rules edit access. If a rule with the supplied ref already exists, update that rule by ID. Preserve other rules and verify the final effective policy with Cloudflare Trace. This step is independent of Vercel deployment. [Cloudflare rule update API](https://developers.cloudflare.com/ruleset-engine/rulesets-api/update-rule/) · [Cache settings](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/)

After applying, request a published crest twice with ordinary GETs at one point of presence and check `CF-Cache-Status`, `Age`, content type and ETag. Repeat from another region. A browser may reuse the file without contacting the edge. A replacement artwork needs a new URL to invalidate immutable browser copies.

### 6.4 The historic bucket stays private

**Never** enable public access, an `r2.dev` URL or a custom domain on
`scorearc-espn-historic`.

It is an internal reprocessing asset, not a served resource — the public reader API
serves normalized rows from Postgres, never objects from this bucket. It exists
because ESPN **prunes the touch-level play tier from older matches** (a match from
the previous season returns only key events — no Pass, Tackle, Take On or
Interception), so raw payloads we do not archive on ingest are unrecoverable. It is
the one asset money cannot buy back, which is also why it is not on the internet.

Note that `newR2Config()` in `backend/shared/assets/r2.go` currently *requires*
`R2_PUBLIC_BASE_URL`. A private-bucket client must not inherit that requirement —
do not satisfy the validator with a dummy URL.

The Go ingester talks to R2 with the **AWS S3 SDK** pointed at the R2 endpoint
`https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com` (R2 is S3-compatible).

---

## 7. Deploy the Go services to Fly

Each Go service is its own Fly app. The deploy assets are **hand-authored and
committed** (infra as reviewable code), so **never let `fly launch` generate or
overwrite them** — use `fly launch` only to create the app *record*, then deploy
the committed config:

- Reader: `backend/reader/Dockerfile` + `backend/reader/fly.toml`
  (public HTTP, one warm machine, autostopped spare, `/healthz` check).
- Ingester: `backend/ingester/Dockerfile` + `backend/ingester/fly.toml`
  (always-on singleton, no public HTTP).

Complete the database migration in §5 before either deploy. During a rollback,
replace the reader (or ingester) with a binary that predates any migration you
revert, before reverting it — never leave a running binary pointed at a database
missing a migration it depends on.

### 7.1 Build context (read this first)

Both services live in one Go module (`backend/`) and import sibling packages
(`config/`, `shared/`), so the **Docker build context must be `backend/`** — not
the service directory. Every deploy uses:

```bash
flyctl deploy backend \
  --config <svc>/fly.toml \
  --dockerfile <svc>/Dockerfile \
  --remote-only
```

This is the invocation contract used by gated CI, **not a supported direct
production command**. `backend` (positional) is the build context;
`--config`/`--dockerfile` are relative to that context. `--remote-only` builds on Fly's builders, so no local Docker
is needed to deploy. Both `fly.toml` files run `-check-schema` as
`release_command` before any service machine changes; never add `--skip-release-command`.
`competitions.json` is `//go:embed`-ed, so the runtime
images carry only the binary (~20 MB each).

### 7.2 Create the app records (once)

Pick the **same region as Neon** (§4) — it must match `primary_region` in both
`fly.toml`s (committed as `iad`; edit both files if Neon is elsewhere).

```bash
fly apps create scorearc-reader
fly apps create scorearc-ingester
```

### 7.3 Set secrets (never commit these)

```bash
# reader — the pooled, SELECT-only reader DSN
fly secrets set --app scorearc-reader DATABASE_URL="$READER_DSN"

# ingester — pooled writer DSN + UNPOOLED lease DSN + R2
fly secrets set --app scorearc-ingester \
  POOLED_DSN="$INGESTER_DSN" \
  INGESTER_LEASE_DSN="$INGESTER_LEASE_DSN" \
  R2_ACCOUNT_ID="..." \
  R2_ACCESS_KEY_ID="..." \
  R2_SECRET_ACCESS_KEY="..." \
  R2_BUCKET="scorearc-assets" \
  R2_PUBLIC_BASE_URL="https://cdn.scorearc.futbol" \
  R2_RAW_BUCKET="scorearc-espn-historic"
```

⚠️ `INGESTER_LEASE_DSN` **must be the unpooled (direct) Neon host.** The process
rejects any host containing `-pooler` at startup, because the singleton lease is
a session-scoped advisory lock that a pooled connection cannot hold reliably.

⚠️ The five `R2_*` values are all-or-nothing: if any one is empty the ingester
logs `R2 mirror disabled; incomplete R2 configuration` and runs **without** logo
mirroring rather than failing. Check that log line after the first deploy.

### 7.4 First deploy

After the [activation checklist](RELEASES.md#activation-order) is complete and
the gated workflow has merged, dispatch full CI on `main`:

```bash
gh workflow run ci.yml --repo mcasillas17/ScoreArc --ref main -f release=all
```

This also selects the frontend. For one service, use `release=reader` or
`release=ingester`. Every selection runs the entire test suite first; no
untested local tree or arbitrary old SHA is accepted.

- **Reader**: public HTTP on 8080, keeps one machine running in `iad`
  (`min_machines_running = 1`), and wakes the autostopped spare when traffic
  requires it; Fly runs the `/healthz` check.
- **Ingester**: always-on worker with no public port. Its `restart = "always"`
  policy restarts the process after any exit, and `--ha=false` prevents Fly's
  default no-service deployment from creating a stopped standby machine.

#### Ingester configuration layers

Three different things decide what the ingester machine looks like. Check the
right one before concluding a setting is live:

| Layer | Where it lives | When it changes production | What confirms it |
|---|---|---|---|
| Committed app configuration | `backend/ingester/fly.toml`: top-level `kill_signal`/`kill_timeout`, `[deploy] strategy`, `[[restart]]`, `[[vm]]` | Only on the next gated CI ingester release, which rewrites the machine from it | `scripts/production-policy.test.ts` (keys are top level, not nested); `flyctl config show --local -c backend/ingester/fly.toml` |
| One-time machine configuration | State on the machine itself that `fly.toml` does not express: the `standbys` relationship, and anything set by `fly machine update` or `fly scale` | Only by an explicitly approved operator command | Read-only machine readback |
| Post-deployment readiness | The release step's [machine-contract check](RELEASES.md#post-deployment-ingester-verification) | Never: it only reads | Its log line and the ledger outcome; it does **not** prove data freshness |

The layers interact. flyctl v0.4.83 (`internal/appconfig/machines.go`)
rebuilds the machine config on deploy by cloning the existing one. `[[vm]]`
overrides the guest size, and top-level kill settings set `stop_config`. A
`standbys` list survives, because deploy clears it only for groups with services
(`internal/command/deploy/machines_launchinput.go`). This worker has no
services. That is why `--ha=false` never removed the old standby target: that
flag only stops deploy creating **new** standbys.

**Live drift to decide before the next ingester release.** Read-only readback at
2026-09-14 05:38 UTC found machine `d896262f9016e8` at shared **2 vCPU /
4096 MB**. The committed `[[vm]]` is `shared-cpu-1x` / `512mb`. The next
ingester release applies the committed size, shrinking the machine to 1 vCPU /
512 MB. The first release to set top-level kill settings also adds the 15-second
`SIGTERM` stop configuration, which the machine does not have yet. Resizing is
a separate owner decision. Either accept the committed size, or change `[[vm]]`
in its own reviewed PR before an ingester release. Do not reconcile it with
`fly scale`.

If `fly status --app scorearc-ingester` ever shows a stopped `app†` standby as
the **only** machine, do not delete it as the first recovery step, and do not
expect a deploy to clear it (see above). The supported narrow repair is an
in-place config update that keeps the same tested image, followed by a
separately approved start. This is operational recovery, not an alternate
source-code release path. The release step's machine check fails on any standby
target, so a recurrence shows up as a red ingester release.

#### Same-machine standby recovery (completed 2026-09-13)

**Status:** the owner reports removing the obsolete standby relationship from
`d896262f9016e8` after the September 13 website recovery. The same machine
was returned to running. Read-only readback at 2026-09-14 05:38 UTC found one
started machine, no standby targets, restart `always` and no `stop_config`. Its
last update was 2026-09-13 08:17 UTC. This recovery is **not outstanding**; do
not repeat it. Its guest size (shared 2 vCPU / 4096 MB) differs from the
baseline below (1 vCPU / 512 MiB). This readback does not show when or why it
changed; see the drift note above. The record below keeps the procedure in case
the problem returns. Its pinned values are the **pre-recovery** baseline. The
image has also changed since (PR #162's release), so re-read every value before
reusing any command.

Read-only baseline, **2026-09-13 05:16–05:21 UTC**:

| Item | Observed value |
|---|---|
| App / state | `scorearc-ingester`, `suspended` |
| Sole machine / state | `d896262f9016e8`, `stopped`, region `iad`, host `ok` |
| Instance ID | `01M29J9QPBM5RQ8956H6WP40CX` |
| Obsolete standby target | `80d219b6421d78`, absent from machine inventory |
| Image release / tested SHA | v21 / `0f751029f3dd6965c8b607814d97c3b9c29f131c`, main CI `34663184517`, attempt 1 |
| Immutable image digest | `sha256:2d4cb05c3a155ac5a021e3c8c9dc6cf42fc62fd73969906760ef51e239931cfe` |
| Existing config | Shared CPU, 1 vCPU, 512 MiB, restart `always`, init `{}`; no services or mounts |
| Secrets / volumes | Eight expected secret names `Deployed` (values not inspected); no app volumes |

The complete config fingerprint was
`6137bee38cd32cd1608cc116716b62e7a4b1ab00f1a72ddf36afc42de6dad6de`:
SHA-256 of the full returned `config` serialized with Python
`json.dumps(config, sort_keys=True, separators=(',', ':'), ensure_ascii=True)`.
Hash in memory; do not print env values. Separately managed app secrets are
not part of this config hash.

1. Establish an exclusive operator window: no running/queued ingester release,
   other machine update, or secret operation. Re-read machine inventory, instance
   ID, complete config/hash, immutable image, secret-name/digest metadata and
   volumes. Any drift invalidates this pinned plan: re-diagnose instead of
   overwriting a newer deployment with the digest below. Follow the
   [release activation decision](RELEASES.md#activation-order); no merge or CI
   dispatch is implicit authorization.
2. **Ask for explicit approval immediately before the UPDATE.** Even invoking
   update to see its interactive diff acquires a provider management lease;
   it is not a read-only dry run. After approval, use installed Fly **v0.4.83**:

   ```bash
   fly machine update d896262f9016e8 \
     --app scorearc-ingester \
     --machine-config '{"standbys":[],"image":"registry.fly.io/scorearc-ingester@sha256:2d4cb05c3a155ac5a021e3c8c9dc6cf42fc62fd73969906760ef51e239931cfe"}' \
     --skip-start
   ```

   Do not add `--yes`. Confirm only the intended diff: remove the standby
   relationship and replace the tag representation with the **same** image
   digest. Preserve every other config field, metadata, env value, restart
   policy, CPU/RAM and mounts, plus the separately managed app secrets.
   `--skip-start` is essential: clearing standbys without it can start ingestion
   during the update. Do not add `--image`, `--dockerfile`, deploy or destroy.
3. Read back the machine and app: the **same sole machine must still be
   stopped**, with no standby targets, identical image digest and no unintended
   config/secret/volume changes. The app may remain suspended until start.
   If the update response times out, inspect its actual result before any retry.
4. **Ask for separate explicit approval immediately before START**:

   ```bash
   fly machine start d896262f9016e8 --app scorearc-ingester
   ```

   Starting resumes ordinary upstream polling and database writes, including
   registry seeding and the already-existing current-season reconciliation
   scheduler on its initial slow tick. It does **not** authorize a new historical
   backfill, `-once` process, date-range expansion, provider, schema change, or
   migration 0022 replay.
5. Complete [§7.5](#75-verify), not just the Fly command. On failure, keep recovery
   incomplete, preserve read-only evidence and request approval for the specific
   next action. Stop/restart/update/rollback/destruction and secret changes are
   not automatic recovery steps. An emergency stop can be separately preauthorized
   with the owner before starting.

The v0.4.83 source at commit `29e9b03d8c3a16318a3ff02d0b1911f268e9cb01`
confirms that partial `--machine-config` merges into a deep clone of the existing
config. Explicit `--standby-for=''` also clears standbys, but additionally writes
an empty `FLY_STANDBY_FOR` env variable; the partial-config command avoids that
extra change. Empty standbys may be omitted in returned JSON. Supplying the
verified digest through config avoids `--image` resolution/build bookkeeping.
The management lease refreshes changed instance data but is **not** an
expected-config-hash guard; reject drift in the interactive diff.
Sources: [update](https://github.com/superfly/flyctl/blob/29e9b03d8c3a16318a3ff02d0b1911f268e9cb01/internal/command/machine/update.go),
[configuration assembly](https://github.com/superfly/flyctl/blob/29e9b03d8c3a16318a3ff02d0b1911f268e9cb01/internal/command/machine/run.go),
[partial config merge](https://github.com/superfly/flyctl/blob/29e9b03d8c3a16318a3ff02d0b1911f268e9cb01/internal/config/machine.go).

⚠️ **The ingester is a singleton — never run two machines.** It holds a Postgres
advisory lock via `pg_try_advisory_lock`, which is non-blocking: a second
instance does not queue, it logs `another ingester instance holds the database
lease` and exits 1. Its `fly.toml` therefore pins `strategy = "immediate"` so
the old machine stops before the new one starts. The Go shutdown path gives lease
release five seconds. The committed `fly.toml` now declares `kill_signal =
"SIGTERM"` and `kill_timeout = "15s"` at top level, where Fly reads them. Before
this fix they sat under `[[restart]]`, and Fly silently dropped them.
**Do not assume the live machine has the 15-second allowance yet:** at the
2026-09-14 readback it still had no `stop_config`. The allowance takes effect only
when the next gated ingester release rewrites the machine from the committed
file. Never apply it with a machine update.
Every ingester deploy must pass
`--ha=false`; the committed workflow does so. If a deploy ever leaves the lock
stranded, verify which process holds it and wait for the connection to drop;
do not launch another worker or redeploy without authorization.

### 7.5 Verify

**Match freshness, September 19 update:** the shutdown/singleton deployment
repair in #172 and promotion repair in #163 are merged. Their historical failure
records are not pending implementations. A successful deployment or `/healthz`
still does not establish current match ingestion. Use the
[match recovery acceptance procedure](MATCH_FRESHNESS.md#post-deployment-acceptance)
and [reader freshness contract](../../backend/reader/README.md#match-freshness-additive-no-body-changes);
the new schema, release and watchdog activation remain separately approved.


```bash
curl -s -o /dev/null -w '%{http_code}\n' https://scorearc-reader.fly.dev/healthz
# expect: 200

fly apps list | grep scorearc-ingester
# expect: STATUS "deployed" — "suspended" means nothing is running

fly status --app scorearc-ingester
# expect: 1 machine in "started" state (the always-on worker)
# a lone stopped "app†" standby is the orphan-standby failure in 7.4

fly logs --app scorearc-ingester --no-tail
# expect: successful "cycle complete" with failures: 0, no duplicate/lost lease
```

Confirm more than one successful cycle and no restart loop. `cycle complete`
also appears when `failures` is nonzero, so the message alone is insufficient.
If bounded log reads time out, logs are unavailable, not clean.

Every gated ingester release now runs the machine part of this check itself
(one started machine, no standby targets, restart `always`). See
[RELEASES](RELEASES.md#post-deployment-ingester-verification). A passing check,
like a green deploy, does not replace the log and freshness checks here.

For the September 13 recovery baseline, Greece
`super-league-greece/2026-27` matches, standings and top-scorers were all empty;
Premier League had 6 finished matches, last finished kickoff August 22.
After start, repeat the public-reader reads beyond its 60-second non-live cache
window and across successful cycles. Require advancing match data, including
new Greece matches; examine standings/scorers separately. No progress, a still
suspended app, or stale rows means recovery remains incomplete.

⚠️ **A `Deployed` secret set, a green deploy run and a `200` reader `/healthz`
do not prove ingestion is running** (T17.2,
[CURRENT_STATE §3](../CURRENT_STATE.md#3-verification-evidence-this-pass-2026-09-01)).
Confirm the pipeline is actually *writing* by comparing a live competition
against ESPN, which needs no credentials:

```bash
set -o pipefail
comp=premier-league; season=2026-27; slug=eng.1
curl --fail --silent --show-error --max-time 15 \
  "https://scorearc-reader.fly.dev/v1/competitions/$comp/$season/matches?scope=season" |
  python3 -c 'import json,sys; m=json.load(sys.stdin); f=sorted(x["kickoff"] for x in m if x["state"]=="finished"); print("reader finished:",len(f),"last:",f[-1] if f else "-"); print("stuck live:",sum(1 for x in m if x["state"]=="live"))'
# Diagnostic sample only, NOT complete-season coverage. Hyphenated ranges
# returned 400 on September 21; compact months are the measured working shape.
month=202609
curl --fail --silent --show-error --max-time 15 --max-filesize 16777216 \
  "https://site.api.espn.com/apis/site/v2/sports/soccer/$slug/scoreboard?dates=$month&limit=1000" |
  python3 -c 'import json,sys; d=json.load(sys.stdin); e=d["events"]; assert isinstance(e,list) and len(e)<1000; print("sample leagues:",[x["slug"] for x in d["leagues"]]); print("sample events:",len(e)); print([(x["id"],x["date"],x["season"]["year"],x["status"]["type"]) for x in e])'
```

`scope=season` is the reader's complete monitoring read (T10.1): without it,
`/matches` serves only the current UTC week and these counts would describe
that week. Compare the sampled event identities/dates/statuses, **not** the
single-month count against the reader's whole-season count. Provider calendar dates can spill
into the next UTC month. The adapter covers adjacent calendar edges, validates
every month, filters exact UTC/season bounds, and keeps postponed/suspended
matches mutable. A 400, cap-sized response or missing month is not an empty
window. A persistent gap can be a discovery or validation failure even with a
running worker. Read the additive freshness/poll headers and follow
[MATCH_FRESHNESS](MATCH_FRESHNESS.md#post-deployment-acceptance) for complete
acceptance; health 200 alone is insufficient.

Read the newest configured competition first when triaging: a competition
added *after* a stall shows up as an **empty** collection rather than a stale
one, which reads like a per-competition bug and is not.

Every reader response carries an `X-Request-Id`, and each request is logged as
one structured JSON line on stdout (`fly logs --app scorearc-reader`).
The default access log omits successful Fly health probes and records failed probes.
When `SCOREARC_HTTP_TELEMETRY=1`, the [HTTP health stream](READER_DATASTORE.md#health-telemetry-and-dashboard-data) includes every reader route and health probe.

### 7.6 CI/CD and permissions

`.github/workflows/ci.yml` runs full validation on PRs, pushes (including `main`)
and manual dispatch. Its unchanged `test` check is required by main protection.
Only a successful main `test` job can enable its ordinary production matrix jobs.
Each job binds its matching `production-<service>` environment directly and
checks out `github.sha`. The obsolete reusable `deploy-production.yml` and
comparative `production-credential-probe.yml` are removed. The former independent Fly push/
dispatch workflows are removed; running CI alongside a deploy is not the gate.

Create **three GitHub environments**, each restricted to branch `main` only
(custom branch policy, no tags): `production-reader`, `production-ingester`,
`production-frontend`. Store credentials in these environments, **never as
repository or organization-wide secrets available to feature-branch workflows**.
Preserve stronger existing protections. The release jobs opt out of implicit
deployment objects; the actual-success ledger is created separately. Do not add
a custom deployment-protection-rule app without revisiting `deployment: false`.

| Environment | Secret | Variables |
|---|---|---|
| `production-reader` | `FLY_API_TOKEN_READER`, scoped to `scorearc-reader` | none |
| `production-ingester` | `FLY_API_TOKEN_INGESTER`, scoped to `scorearc-ingester` | none |
| `production-frontend` | `VERCEL_TOKEN`, dedicated non-owner deployment identity | `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` |

For existing secrets, first follow the
[protected credential preflight](RELEASES.md#non-deploying-credential-preflight).
Names in `gh secret list` do not prove nonempty injection or provider permission.
The September 2026 comparison measured token presence in ordinary jobs and
absence in reusable jobs for all three services. The new preflight mirrors
production's ordinary matrix jobs; it no longer repeats the obsolete topology.
Do not add `secrets: inherit` or replace Fly tokens merely because a release
received an empty value. The optional diagnostic control belongs only in the
selected environment and requires separate owner authorization.

After explicit creation/replacement authorization, an operator can provision
Fly tokens without printing their values:

```bash
set -o pipefail
fly tokens create deploy --app scorearc-reader --expiry 8760h |
  gh secret set FLY_API_TOKEN_READER --repo mcasillas17/ScoreArc --env production-reader
fly tokens create deploy --app scorearc-ingester --expiry 8760h |
  gh secret set FLY_API_TOKEN_INGESTER --repo mcasillas17/ScoreArc --env production-ingester
```

Verify the environment secret names exist before removing repository-scoped
copies. Rotate before expiry; revoke retired tokens at Fly after identification.
Never use `fly auth token`, a DB owner credential, or a Vercel Owner/Admin
credential as an application workflow secret.

For Vercel, keep **Auto-assign Custom Production Domains OFF**, no deploy hooks,
and `git.deploymentEnabled.main=false` in `vercel.json`. Production goes through
staging (`--prod --skip-domain`), exact-SHA revalidation and project-specific
API promotion/confirmation in CI;
Git previews still work. A missing credential is an error, never a successful
deployment or an optional protection.

See [RELEASES.md](RELEASES.md) for the exact activation order, current role/plan
requirements, manual dispatch, rollback, failed-release diagnosis and acceptance.
See [CURRENT_STATE §10](../CURRENT_STATE.md#10-t211-delivery-controls) for what is
actually enabled versus still awaiting owner action.

#### Vercel deployment identity

**Current provisioning:** the user supplied `VERCEL_TOKEN` to
`production-frontend` on 2026-09-11, selecting team **Spider** (CLI slug
`elopenmike`) and existing project `score-arc`. The ordinary-job report confirmed
token and both IDs present. Do not create or replace the token again merely
because the old reusable path reported absence. PR #161's main run
`34663184517` passed the actual presence check and staged production successfully,
but CLI promotion failed with `User not found. (404)` before confirmation.
The token is **project-scoped**; the repair uses the supported project promotion
API and does not broaden scope. Role/expiry governance and actual API promotion
acceptance remain separate. The steps below are the governance/provisioning contract, not a claim
that the supplied token is missing or that its role has already been verified.

Use the existing `elopenmike` team and `score-arc` project, not the local Owner's
credential or a newly created project. Handle each owner approval separately:

1. In team **Settings → Members**, identify an existing dedicated non-owner,
   non-administrator identity or approve an invitation. Confirm the current
   plan and any seat cost **before** inviting or changing roles. Account
   sign-in, invitation acceptance and MFA must be completed by the identity's
   human custodian, never by sharing a password or token in chat.
2. Verify the least-privilege role/permission combination for the actual plan.
   Vercel documents a Developer role on Pro, but its default production path
   is Git integration, which this project intentionally does not use for main
   publication. The documented **Full Production Deployment** permission
   covers CLI production deployment and promotion. Confirm that a supported
   non-admin grant is available to this team and scoped as narrowly as its
   plan permits; do not assume Enterprise project-level controls are available.
   If the UI/API or provider cannot confirm that grant, leave activation
   blocked. Do not silently upgrade a plan or substitute Owner/Project Admin
   credentials or a broader role to make the workflow pass.
3. After separate token-creation approval, the dedicated identity's custodian
   creates a **project-scoped** access token for `score-arc` with a recorded expiration and rotation
   owner. Store it directly in GitHub **Settings → Environments →
   production-frontend → Environment secrets → VERCEL_TOKEN**. Alternatively,
   use the secure interactive prompt below; never put the token in command
   arguments, chat, source, screenshots or logs:

   ```bash
   gh secret set VERCEL_TOKEN --repo mcasillas17/ScoreArc --env production-frontend
   ```

4. Verify `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` against the existing project's
   metadata. Run the authorized main-only presence preflight. Through the
   dedicated identity (not an Owner readback), verify read access to project,
   deployment and alias metadata and inspect the granted production permission.
   A nonempty token or successful metadata GET does not prove staging/promoting
   permission; actual stage/promotion acceptance waits for a separately
   authorized, fully CI-gated release of an eligible merged revision. Do not
   invoke a write endpoint as a permission test.

Keep automatic domain assignment OFF and deploy hooks empty. Account-level
production permissions can enable paths outside CI; audit the identity's use,
protect its credential and retain the supported release/rollback rules. Token
creation, storage, permission changes and production acceptance are separate
approvals, not consequences of a successful local test.
The pinned staging CLI and project-specific promotion helper read `VERCEL_TOKEN`
from the step environment; release commands do not put it in `--token` arguments.
Do not use account/user endpoints or the incompatible CLI promote/status path
to test this project's token. Before merge, coordinate the
[activation hold and acceptance order](RELEASES.md#activation-order): main CI
may immediately select all services, and any ingester machine operation is separately authorized.

Primary references: [team roles](https://vercel.com/docs/rbac/access-roles),
[Pro Developer role](https://vercel.com/changelog/developer-role-now-available-for-pro-teams),
[extended permissions](https://vercel.com/docs/rbac/access-roles/extended-permissions),
[member management](https://vercel.com/docs/rbac/managing-team-members).
[Project-token scope](https://vercel.com/docs/accounts/access-tokens) and the
[promotion API](https://vercel.com/docs/rest-api/projects/point-production-traffic-to-a-given-deployment)
define the corrected authentication path.

---

## 8. Local development loop

```bash
# regenerate the shared config after editing competitions.ts:
npm run export:competitions        # writes backend/config/competitions.json

# backend build + test:
cd backend && go build ./... && go test ./...

# run a Go service locally against Neon (uses the pooled DSN):
cd backend/reader && DATABASE_URL="$READER_DSN" PORT=8080 go run .

# run one complete ingester reconciliation:
cd backend
POOLED_DSN="$INGESTER_DSN" INGESTER_LEASE_DSN="$INGESTER_LEASE_DSN" \
  go run ./ingester -once

# frontend (unchanged):
npm run dev            # http://localhost:3000 (or the port it prints)
npx tsc --noEmit && npm test
```

Repository/integration tests for the ingester/reader use **testcontainers** to
spin up a throwaway Postgres in Docker — so make sure Docker Desktop is running
before `go test ./...` in those packages.

If Docker is provided by Colima, Testcontainers needs both the host-side socket
and the in-VM socket used by its resource reaper:

```bash
export DOCKER_HOST="unix://${HOME}/.colima/default/docker.sock"
export TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock
cd backend && go test ./...
```

The reader is implemented. Its exact routes and runtime behavior are documented
in `backend/reader/README.md`; its contract is `backend/reader/openapi.yaml`.

---

## 9. Quick tool checklist

Run this to confirm everything's installed:
```bash
for t in git gh go node npm psql migrate sqlc docker fly vercel wrangler; do
  command -v "$t" >/dev/null 2>&1 && echo "OK   $t" || echo "MISSING $t"
done
```
Everything should say `OK`. `go` must be **>= 1.26**; `psql` **16.x or newer**.
(The four `*login`/OAuth tools also need a human to authenticate once — see the
"Needs a human" callout at the top.)

---

## 10. Environment variables reference

| Var | Where | Value |
|---|---|---|
| `DATABASE_URL` (reader app) | local env / Fly secret on the reader | `READER_DSN` (pooled, SELECT-only user) |
| `PORT` | reader environment | optional listen port, default `8080` |
| `POOLED_DSN` | Fly secret on the ingester | `INGESTER_DSN` (pooled, write user) |
| `INGESTER_LEASE_DSN` | Fly secret on the ingester | direct/unpooled DSN using the same write user |
| `DIRECT_DSN` | local/CI tests and migrations | owner direct DSN for migration/role integration checks |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | Fly secret on the ingester | from the Cloudflare R2 token (§6.2), scoped to both buckets |
| `R2_BUCKET` | Fly secret on the ingester | **public** logo/CDN bucket, `scorearc-assets` |
| `R2_PUBLIC_BASE_URL` | Fly secret on the ingester | custom-domain base for `R2_BUCKET`, e.g. `https://cdn.scorearc.futbol` |
| `R2_RAW_BUCKET` | Fly secret on the ingester | **private** raw-payload archive, `scorearc-espn-historic`. Has no public base URL by design |
| `DATA_SOURCE` | Vercel env (frontend) | `espn` until parity, then `api` (slice 1d) |
| `SCOREARC_API_BASE` | Vercel env (frontend) | the reader's public URL, e.g. `https://scorearc-reader.fly.dev` (slice 1d) |
| `FLY_API_TOKEN_READER` | GitHub `production-reader` environment secret | app-scoped reader deploy token |
| `FLY_API_TOKEN_INGESTER` | GitHub `production-ingester` environment secret | app-scoped ingester deploy token |
| `VERCEL_TOKEN` | GitHub `production-frontend` environment secret | scoped non-owner deployment identity; never the local owner token |
| `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` | GitHub `production-frontend` environment variables | exact Vercel team and existing project IDs |

Migrations use the **direct** DSN interactively (not stored as a service secret).
