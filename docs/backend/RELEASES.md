# Production release runbook

Production reached clean schema 31 on the evening of November 24, 2026 Pacific.
The ingester and reader releases for `6ca0fe0` finished at 8:42 and 8:43 p.m.
Pacific respectively (November 25 UTC). The 2002 roster
import uses the existing schema. [Production release run](https://github.com/mcasillas17/ScoreArc/actions/runs/45532578056)

**Earlier migrations.** Migration `0030_player_profile_media` followed clean version
29 and added nullable player media and biography retry-scheduling columns.
Flags populate on accepted roster refreshes and career crests on regular bio
refreshes. Migration `0029_match_poll_evidence` followed the owner-confirmed
0028 and introduced independent full-season and rolling poll evidence.
For rollback, preserve the applied migrations, evidence columns, and checkpoint-v3
reader while serving binaries depend on them. See [rollback compatibility](#rollback-compatibility).

Scope: T21.1 delivery of source code to Fly reader/ingester and Vercel frontend.
The [decision](../decisions/2026-09-05-ci-production-gates.md) owns the invariant;
[CURRENT_STATE §10](../CURRENT_STATE.md#10-t211-delivery-controls) records what
is actually enabled. [Architecture §11](ARCHITECTURE.md#11-production-delivery)
shows the dependency graph. This runbook does not authorize a production change.

**September 21, 2026 status context:** #163's promotion repair and #172's Fly
shutdown/singleton verification repair are merged. Earlier September 13 failure
and ledger observations below are historical, not instructions to repeat those
repairs. Main CI succeeded September 15; a separate dependency-only ingester
publication at `2e79750` succeeded September 19. Current ingestion/reachability
is not established by either result. See
[CURRENT_STATE](../CURRENT_STATE.md) and the
[match freshness runbook](MATCH_FRESHNESS.md): the owner reports migration 0023
and reader/ingester recovery releases completed September 20, with both original
incidents finalized. Do not reapply that migration. The new monthly scoreboard
repair needed no schema change and subsequently merged/released as #183 on
September 26. Shared source changes still select both Fly services after an
authorized merge/full CI gate. Sustained complete-poll and transient-failure
acceptance remains open; the freshness watchdog's status is in its
[activation record](MATCH_FRESHNESS.md#activation-record-november-7-2026).

**October 2 update:** later actual-success records exist for both Fly services
at `9a65d8c` and the frontend at `4b50299`. Main `529460b` run `36976840786`
passed `test` and the frontend job but failed both Fly eligibility steps
(`failed checks: runStatus`) before publication, without new deployment records.
This is a distinct unresolved observation, not an all-green main run or a
reason to repeat old recovery. See
[CURRENT_STATE's dated reconciliation](../CURRENT_STATE.md#october-2-reconciliation)
for timestamps, bounded live evidence and the still-open governance/acceptance.

## Release contract

`CI` runs on pull requests, pushes to `main` and manual dispatches. Pushing
another commit to an open PR cancels its older CI run. For a branch without
an open PR, use a manual dispatch to run the suite on demand. The stable
`test` job is the single required check and runs all affected validation in one
runner (frontend registry exports, Vitest, typecheck, ESLint, Next.js build;
backend Postgres migration apply/rollback, Go race tests and vet), with no
job-level `if:` or `needs:` so it can never be skipped.

To avoid redundant CI minutes without weakening release verification,
`scripts/ci-plan.mjs` plans each run fail-closed:

- **Pull requests** diff `HEAD^1..HEAD` against the audited cross-boundary
  dependency map so docs-only PRs skip both suites, UI-only PRs (including
  frontend-only `src/server/data/**` helpers not imported by the Go archive
  replay) skip Go+Postgres, and Go-only PRs skip Next.js. Cross-boundary files
  (Go-read fixtures/contracts/crosswalk under `src/server/data/`, the transitive
  import graph of `src/server/data/archivePlayer.test.ts` resolved fail-closed,
  `backend/config/**`, `backend/reader/openapi.yaml`, Dockerfiles, `fly.toml`,
  `package*.json`, and `ci.yml`) run both suites.
- **Pushes to `main`** reuse a same-repository merged PR's recent (`<=24h`)
  green `test` run only when the cryptographic Git tree SHA matches
  `HEAD^{tree}`, `HEAD^1` matches `pr.base.sha` with `behind_by == 0`, no
  control-plane file (`ci.yml`, `scripts/ci-plan.mjs`, `scripts/production-*`)
  changed, and the PR run's `test` job proves `success` for every required step
  of every affected or deploying target. Any mismatch, fork PR, recovery catch-up
  for an unverified half, or API error falls back to running the required suite
  fresh on `main`.
- **Manual `workflow_dispatch`** always runs full `frontend` and `backend`
  validation fresh. A feature-branch dispatch can run tests, but cannot release
  or access production environments.

Production requires `needs: test` and actual success in the **same main run**.
`test` pre-selects only the services that need deployment (strictly fail-open:
any service whose ledger is not a verified `success` ancestor with unchanged
paths — including bootstrap, `inactive`, `in_progress`, unresolved, or API
errors — is included so the locked `production` job runs its authoritative
`prepare` check). When no service needs deployment, `production` skips without
spinning up runners. Each launched `production` matrix job is an ordinary job
directly bound to `production-${{ matrix.service }}` (no reusable release
workflow). Every job checks out `github.sha`, not latest main, and resolves
only its selected service's credential. Secrets stay in their existing protected
environments. Scripts additionally verify repository, event (`push` or
`workflow_dispatch`), branch, workflow path, run ID, attempt, SHA, and the
successful completed `test` job. Failed, skipped, neutral, cancelled, timed-out,
missing and wrong-attempt test results never qualify. No PR artifacts or caches
are promoted.

GitHub's deployment API `required_contexts` field is deliberately empty because
it checks legacy commit statuses, not the Actions job. This is not an optional
test gate: `needs: test` and the run/job API validation are mandatory.

### Paths and ordering

Each target has its own `deploy-<service>` concurrency group:
`cancel-in-progress: false`, `queue: max` (up to 100 pending jobs).
An old completion cannot evict the newest pending job. Overflow/cancelled jobs
are not releases; dispatch CI on current main if a pending job was lost.

After taking the lock, compare the last actual successful service release's SHA
with this tested SHA using full Git history, with renames represented as deletion
and addition. Never diff `HEAD^` or check out the new tip in place of the tested
SHA. A failed/stale/skipped intermediate main run cannot hide changed paths.

| Changed paths | Automatic release targets |
|---|---|
| `backend/reader/**` | reader |
| `backend/ingester/**` | ingester |
| `backend/shared/**`, `backend/config/**`, `backend/migrations/**`, `backend/go.mod`, `backend/go.sum`, `backend/.dockerignore` | both Fly services |
| `ci.yml`, `scripts/production-*`, historical removal of `deploy-production.yml` | all three |
| Frontend/root build inputs, such as `src/**`, `public/**`, package files, `vercel.json` | frontend |
| Markdown, `docs/**`, `infra/**` | none |

Markdown exclusions also apply within service directories. `backend/cmd/**` is
not imported by either deployed binary. Unrelated `.github/**` changes do not
redeploy the frontend. The executable policy is `scripts/production-policy.mjs`.

With **no managed ledger baseline**, bootstrap the selected service rather than
guessing what was deployed. The September 13 read found successful reader and
ingester entries at `0f75102`, and a then-unresolved frontend entry `6404319208`.
That entry was acknowledged inactive September 13 at 07:06 UTC; later frontend
`6432468280` records successful publication September 14 at 07:32 UTC. Preserve
that history, but do not treat the old failure as an outstanding release hold.
Recheck current records before a new release.
Changing `ci.yml` or `scripts/production-*` selects all three
against an older baseline. Subsequent docs-only changes skip
when the service tree is unchanged from its last actual release. A path skip
creates no successful deployment record. An explicitly requested redeploy
ignores path filtering only after the same full CI gate.

If main advances before publication, skip the old candidate without changing its
SHA. If it advances during an inert Vercel staged build, do not promote that
build. If publication already started, finish that tested SHA under the service
lock; only then may a newer same-service job start. Reader and ingester retain
the `backend` build context and context-relative Dockerfile/config paths, and
each Fly deploy runs the [release-time schema gate](#release-time-schema-gate)
before any service machine changes.
The singleton ingester retains `--ha=false` and its non-cancelling queue. Its
publishing step then runs the read-only
[machine-contract check](#post-deployment-ingester-verification); the reader
and frontend steps are unchanged.

## Activation order

1. Inspect live GitHub branch protection, all effective rules, environments and
   permissions. Preserve stronger controls; do not overwrite them with a weaker
   template. The existing required check is `test`, from GitHub Actions app
   `15368`, so no new unmerged check name is needed to bootstrap protection.
2. Require PR integration into main, strict/up-to-date `test`, enforcement for
   administrators, no bypass allowances, no force pushes and no deletion. The
   initial zero-approval count supports the solo owner while still requiring a
   PR; it is not permission for direct pushes.
3. Inspect the three main-only environments and scoped credentials in
   [SETUP §7.6](SETUP.md#76-cicd-and-permissions); preserve existing protections.
   Secret names are not proof that nonempty values reach a job. Use the
   [non-deploying preflight](#non-deploying-credential-preflight) to diagnose
   access before replacing tokens. Credential creation/replacement and removal
   of repository/organization-wide copies require explicit owner authorization.
   Audit/revoke retired provider tokens separately. Do not cancel a live
   deployment to do this.
4. On the existing Vercel project, turn **Auto-assign Custom Production Domains
   OFF** under its production environment settings. Verify
   `autoAssignCustomDomains=false` through the project API. Keep Git fork
   protection enabled and remove/audit deploy hooks (the release guard requires
   none). Confirm no pre-existing deployment/promotion is pending. This holds
   future automatic publication; it is not a rollback or a redeploy.
5. `VERCEL_TOKEN` **was supplied on 2026-09-11** to `production-frontend` for
   team Spider (`elopenmike`), project `score-arc`. Do not provision it again
   merely because the old reusable path could not see it. Verify the supplied
   identity is **non-owner, non-administrator**, scoped to the intended team,
   with an expiry/rotation owner. Use the lowest deployment-capable role available on the team's plan;
   verify permission to read project/deployment/alias metadata, stage and promote.
   This is a **project-scoped token**: keep that scope. Promotion uses the
   project-specific API, not the CLI's account-level user lookup.
   Pro has a Developer role, but that alone does not establish permission for
   production CLI staging or promotion. Verify a supported non-admin grant for
   those operations on the actual plan; see [SETUP](SETUP.md#vercel-deployment-identity).
   Do not assume Enterprise project-level role controls exist on Pro.
   If permissions or identity cannot be confirmed, stop activation and record
   the blocker; changes need separate approval. Never copy a local Owner token
   into Actions as a workaround. The existing project's `VERCEL_ORG_ID` and
   `VERCEL_PROJECT_ID` were also present in the ordinary-job report.
6. Audit all people, integrations and tokens capable of production deployments.
   No supported manual path is local `fly deploy`, a raw image rollback,
   `vercel --prod`, dashboard Redeploy/Force Promote/Instant Rollback or an
   external deploy hook. Use CI dispatch or a revert PR. Owners can change
   these controls; the repository cannot protect itself against an account
   owner deliberately bypassing them. Restrict and audit such privileges.
7. Review the PR and require all applicable checks. Before merge, explain and
   obtain authorization for any releases its main CI may select, including a
   possible ingester restart. A diagnostic-only change can still select all
   targets (`scripts/production-*`, or no managed baseline). Missing credentials
   are a failure, not an approval mechanism; a blocked frontend does not hold
   the Fly jobs. Leave the PR unmerged without this authorization. Unresolved
   credential/provider operations and a continued release freeze must be
   explicitly accepted by the owner, never mistaken for completed activation.
   Do not enable auto-merge or deploy merely to test setup.
8. After human merge, observe the **actual merged SHA's** CI and provider
   outcomes below. The merged `vercel.json` disables Git-triggered main
   deployments while keeping Git previews. Leave automatic domain assignment
   OFF permanently; only the tested CI promotion publishes production.

**Publication requires authorization or a hold arranged BEFORE merge.** Merging
this correction starts full main CI and can automatically publish all three
services; the separate diagnostic does not pause those jobs. If presence
acceptance must happen first, the owner must confirm a protected-environment
approval hold for **all three release jobs**, approve only the diagnostic jobs,
and leave publication awaiting separate authorization. Do not weaken protections,
disable required CI, rely on absent credentials, or assume a frontend failure
holds Fly. If a suitable hold is not already available, leave the PR unmerged
until the owner authorizes an activation plan and any necessary protection
configuration. Do not recommend merge before this decision. A queued release
is not permission for an ingester machine operation (start, standby change or
destruction).

**September 13 activation baseline:** the three environments had main-only
branch policies but **no required-reviewer approval holds**. PR #161 already
proved credential delivery in the ordinary production jobs. At that readback,
the then-proposed workflow/release-script correction selected all services and
frontend preparation was blocked by `6404319208`. That incident was subsequently
acknowledged inactive and the repairs merged; it is not a pending repair today.
For any new PR, recheck current holds and selected services. A frontend failure
does not hold Fly, and owner authorization or verified holds must precede
publication. Do not change credentials or protections implicitly while merging.

Read-only configuration evidence:

```bash
gh api repos/mcasillas17/ScoreArc/branches/main/protection
gh api repos/mcasillas17/ScoreArc/rules/branches/main
gh api repos/mcasillas17/ScoreArc/environments
gh api repos/mcasillas17/ScoreArc/environments/production-reader/deployment-branch-policies
gh secret list --repo mcasillas17/ScoreArc --env production-reader
vercel api /v9/projects/score-arc --scope elopenmike --raw |
  jq '{id,name,autoAssignCustomDomains,link:{productionBranch:.link.productionBranch,deployHooks:.link.deployHooks}}'
```

Repeat environment-policy/secret-name checks for ingester/frontend. Never dump
authentication files, token values or Vercel environment-variable values.

## Eligibility rejection diagnostics

The first `assertReleaseContext` guard retains all fourteen requirements and
reports only the **names** of checks that failed, for example:

```text
Release requires this repository's active main CI run and exact tested SHA; failed checks: runStatus
```

These are constant labels, not raw process context, API response values or
credentials. All checks must pass; naming a failure does not make it retryable
or optional.

| Failed check names | Required condition |
|---|---|
| `contextRepository`, `contextRef`, `contextEvent`, `workflowRef` | This repository's main `CI` push/dispatch context and caller workflow. |
| `runRepository`, `headRepository`, `runId`, `runAttempt`, `runEvent`, `runBranch`, `runSha`, `runWorkflow` | API run identity matches that context, including the exact main SHA and current attempt. |
| `runStatus`, `runConclusion` | The API run is `in_progress` with a null conclusion. Queued, waiting, pending, completed or cancelled candidates are not accepted. |

Malformed SHA syntax still fails its earlier validation. The separate
`Required test job is not successful in this attempt` error checks the unique,
completed successful `test` job's run, attempt and SHA; do not conflate it with
the first guard.

For a rejection, preserve the failed labels with the run ID, attempt, selected
service, step and timestamp already shown by Actions. Correlate that evidence
without dumping tokens or complete contexts. A terminal API read after the job
ends cannot reconstruct what the earlier request returned. In particular,
`runStatus` alone does not prove a transient scheduling/cache race. No refetch,
automatic retry or eligibility relaxation is implemented here; cancelled,
wrong-SHA and wrong-attempt runs continue to fail closed.

Run `34077227730` predates these labels: both Fly jobs failed this first guard,
while frontend passed it later and then failed credentials. Its historical
rejecting predicate remains unknown. The new diagnostics repair that ambiguity,
not the production failure itself. See
[CURRENT_STATE §10](../CURRENT_STATE.md#10-t211-delivery-controls) for evidence
and the separately authorized main-runtime confirmation still required.

## Non-deploying credential preflight

`production-credentials.yml` is a separate, manually dispatched workflow. Its
single ordinary `probe` matrix job binds the selected `production-<service>`
environment with `deployment: false`, matching production's job type, matrix,
environment binding and service-specific credential selection. It uses pinned
actions, read-only permissions and the exact dispatched SHA, with no secret
inheritance, provider commands or managed deployment records.
`production-credential-probe.yml` and `deploy-production.yml` are removed;
`ci.yml` is the only production mechanism. This diagnostic does **not** run,
replace or authorize the full release CI gate. It intentionally omits release
permissions, the service publication queue and provider steps: none is needed
to measure environment-secret presence.

### Why the topology changed

The old comparison ran both ordinary and matrix-to-reusable jobs against
`5a31554402c2f406e3c7d6b6e77d0e7dc9eb14cd` with the same saved credentials:

| Service / report | Ordinary job | Reusable job |
|---|---|---|
| Reader [34100370795](https://github.com/mcasillas17/ScoreArc/actions/runs/34100370795) | `token_present=true` | `token_present=false` |
| Ingester [34100370559](https://github.com/mcasillas17/ScoreArc/actions/runs/34100370559) | `token_present=true` | `token_present=false` |
| Frontend [34576989906](https://github.com/mcasillas17/ScoreArc/actions/runs/34576989906) | token, org ID and project ID all present | token absent; both IDs present |

The reusable failures emitted valid boolean JSON; they did not fail before
measurement. The frontend comparison followed the user's September 11 token
provisioning. This establishes a **workflow-context access difference**, not an
empty saved token, a provider authorization failure, or the underlying GitHub
platform cause. GitHub documents environment secrets on both ordinary and
reusable environment-bound jobs, including `deployment: false`; missing
`secrets: inherit` is not evidence of the cause. The correction uses the measured
working ordinary-job structure, without moving, replacing or broadly inheriting
credentials. **PR #161's run `34663184517` subsequently accepted credential
delivery in all three ordinary production jobs.** Frontend promotion and
ingester machine recovery have since completed
([CURRENT_STATE §10, §2](../CURRENT_STATE.md#10-t211-delivery-controls)).
Ingester fresh-data acceptance ([SETUP §7.5](SETUP.md#75-verify)) remains outstanding.

### Conditional access diagnostics on main

Only this repository's `workflow_dispatch` on branch `main` is allowed.
Feature branches, tags, PRs, forks and other callers are rejected before the
protected job runs. Do not weaken environment rules to try an unmerged probe.
Local tests cover the script and wiring, not GitHub's live secret injection.
The diagnostic is already merged. Use these retained non-deploying commands
only when access is in doubt and dispatch is explicitly authorized; they are
not another mandatory acceptance step for PR #161. Any future diagnostic change
still requires the [pre-merge activation decision](#activation-order) before
merging, because release selection is independent:

```bash
gh workflow run production-credentials.yml --repo mcasillas17/ScoreArc \
  --ref main -f service=reader
gh workflow run production-credentials.yml --repo mcasillas17/ScoreArc \
  --ref main -f service=ingester
gh workflow run production-credentials.yml --repo mcasillas17/ScoreArc \
  --ref main -f service=frontend
gh run list --repo mcasillas17/ScoreArc --workflow production-credentials.yml \
  --branch main --event workflow_dispatch --limit 3
gh run view RUN_ID --repo mcasillas17/ScoreArc --log
```

Record each actual run ID, attempt, service and `headSha`; verify that it contains
this correction (dispatch pins main when the run is created). Inspect the
`probe (reader)`, `probe (ingester)` or `probe (frontend)` job's actual JSON, not
just its conclusion. Do not edit secrets during acceptance. Each prints only booleans:
`token_present`, `control_present`, `org_id_present`, `project_id_present`.
Step expressions pass the Node probe only presence booleans for these fields,
not raw credential or identifier values. This is a probe-process/logging
boundary, **not a secret-free runner**: the environment-bound Actions runner
evaluates the expressions with its secrets context, and the referenced actions
remain trusted with secret material. Keep the main-only guards and pinned actions.
For Fly, only the selected app token is required; frontend requires its token
and both identifiers. These booleans prove neither token validity/expiry nor
provider authorization.

A red job **with JSON plus `Required credentials absent; no deployment attempted`**
is an expected measured absence/inaccessibility, not a successful release or a
path skip. A guard/tool failure without JSON is not a measurement. A green job
means required values were present; it still did not publish anything.

If the job reports an absent token, an owner may separately authorize an
optional, known-nonempty **non-sensitive** `CREDENTIAL_PREFLIGHT_CONTROL` value
in that exact production environment. Choose a distinctive, whitespace-free
marker: `scorearc-preflight-` followed by a newly generated UUID. Never use
`true`, `false`, a report field name or a short/common word: Actions masks secret
values in logs, which can obscure the booleans or keys being measured. If a
report contains masked `***` tokens, it is unusable evidence, not an absent
credential; investigate setup with the owner rather than disabling masking or
printing secret values.

Use the environment's Secrets UI, not repository/organization storage, and
verify no same-named broader-scope secret can contaminate the control. Never use
a real credential as the control. No control is provisioned by this workflow.
Without verified control setup, `control_present=false` is inconclusive.

| New-topology observation | Interpretation and next action |
|---|---|
| Required values present | New ordinary matrix job received them. This is not proof of validity, expiry, provider permissions, successful release, or ingester recovery. |
| Token absent, verified environment control present | General environment-secret access works; investigate the selected secret's name, scope and value delivery. Do not replace credentials speculatively. |
| Token and control absent | Inconclusive without verified control setup; inspect protections, scope and context. Do not label the stored token empty. |
| Frontend token present, either identifier absent | Restore the exact existing project's environment variables after authorization; do not create a new project. |

Keep activation blocked if required values are absent; escalate with run IDs and
boolean reports only. Do not move tokens to repository/organization scope or
inherit all secrets. Any replacement needs separate consent. A successful
presence check still leaves provider permission acceptance and any ingester
recovery for separately authorized operations. Record results in
[CURRENT_STATE §10](../CURRENT_STATE.md#10-t211-delivery-controls).

## Manual delivery and rollback

Use **Actions → CI → Run workflow**, branch `main`, and choose `changed`
(default), `reader`, `ingester`, `frontend`, or `all`. Equivalent:

```bash
gh workflow run ci.yml --repo mcasillas17/ScoreArc --ref main -f release=reader
```

Dispatch pins main at workflow creation and runs the complete suite. It does not
accept an arbitrary SHA, image, old CI run or old successful PR. If main advances
while waiting, that candidate skips safely; dispatch again on the new main.
Use **Re-run all jobs**, not **Re-run failed jobs**: the release gate requires
`test` in the current attempt. A partial rerun without that test fails closed.

Rollback means a new feature-branch **revert PR**, PR validation, human merge,
then full CI on the new main SHA. Preserve delivery-control files when reverting
product code. Do not revert this gate to recover an application regression.
Migrations stay manual (no auto-migrate). Both Fly services refuse to deploy
(at the [release-time gate](#release-time-schema-gate)) and to start unless the
ledger matches the head they embed, so a revert must keep every
applied migration file and must not drop a schema dependency under a serving
binary; see [rollback compatibility](#rollback-compatibility). Missing Vercel
credentials block frontend rollback too:
restore the deployment identity, not a raw dashboard bypass.

## 2002 World Cup rosters

The manual `archive-rosters` command imports the men's 2002 World Cup into the
existing standings, identity, squad, statistics, and resource-observation tables.
The normal release deploys the reader and team seed. Applying archive data is a
separate operator action. The command has no experiment settings.

1. From the release checkout, run the provider preview. It has no database
   dependency. Check the JSON counts and the named HTTP 404 responses.

   ```sh
   cd backend
   go run ./cmd/archive-rosters
   ```

   On November 24 the preview validated 32 entrants and 688 players on 30
   rosters. China's and Senegal's season-specific endpoints returned 404.
   A valid response on a later run can fill either gap. An unexpected error
   on a previously covered team fails the import.

2. For an authorized apply, use the clean schema required by the release and
   the least-privilege ingester login in `POOLED_DSN`. First verify that the
   upgraded ingester has applied the curated team seed, including Cameroon,
   China, Nigeria and Russia. Then run `go run ./cmd/archive-rosters --apply`
   from `backend`. Fetching and validation finish before the database
   transaction begins. After a failure, correct the reported problem and rerun
   the same command. An unavailable roster keeps its previous accepted facts,
   if any.

3. Verify the 32 entrants at `/v1/competitions/world-cup/2002/teams`.
   Croatia's `/teams/nat-cro/squad` under that prefix includes ESPN athlete
   `19278`. In the `X-ScoreArc-Resources` header, its squad has
   `derivation=edition-roster` and `availability=complete`. A never-observed
   roster has `availability=unavailable` and a null observation time.
   Check `/en/c/world-cup/2002/player/davor-vugrinec` for Croatia, shirt 7,
   one start and one substitute appearance. The edition's `/players` page
   reports the number of teams with roster coverage and searches those players.

4. In Grafana’s [Reader comparisons](https://grafana.scorearc.futbol/d/scorearc-reader-comparisons) dashboard, watch
   reader attempts and resource evidence for `getEditionTeams`, `getSquad`
   and `getPlayer`. Use the sampled frontend event's competition and season
   to isolate `world-cup/2002`. A known player can resolve from an accepted
   squad while a missing team still makes the comparison inconclusive.

The recorded replay runs with `npm ci` installed at repository root and
`go test -race ./reader -run TestWorldCup2002ArchiveReader -count=1` from
`backend` with Docker available. It exercises the source, Postgres, the Go HTTP
handlers, and the website lookup.

## Migration 0031 (ESPN feed changes)

1. Confirm the production ledger contains exactly one clean row at 30. Apply
   `0031_espn_feed_change` through the owner-authorized migration process.
   The new table starts empty. Observations begin with the next roster or
   biography responses fetched by the upgraded ingester.
2. Confirm a clean ledger at 31. Verify that both candidate binaries pass
   `-check-schema` with their application logins and coordinate the merge and
   release in the same window. A restart of an older binary will refuse the
   newer ledger. See [schema readiness](#schema-readiness).
3. The migration grants the existing `scorearc_grafana_read` role access to
   the feed-change columns. For a fresh Grafana installation, apply the
   [role bootstrap](../../infra/grafana/postgres.sql) after migrating.
   Confirm that the dedicated Grafana login can run the query below before
   provisioning the updated dashboard in the existing Access-protected stack.
   An empty result means no retained finding yet. Confirm recent successful
   ingester activity separately. At clean schema 31 the ingester can start
   and write accepted football data if diagnostics permissions are unavailable.
   A `write_failure` warning during observation is a reason to check the
   ingester's column grants on `espn_feed_change`.

   ```sql
   SELECT endpoint, kind, path, detail, first_competition, example::text,
          first_seen_at, last_seen_at, observed_hours
   FROM public.espn_feed_change
   ORDER BY last_seen_at DESC
   LIMIT 10;
   ```

The table keeps the first competition and a JSON example of up to 1 KiB for
each distinct endpoint, kind, path and detail. `last_seen_at` records the
first observation in the most recent observed UTC hour. `observed_hours`
counts hours with a sighting across all competitions. Replayed polls within
one hour preserve that count.

The writer admits up to 1,024 distinct signatures per endpoint and kind.
At capacity it renews known signatures, saves any new signatures that fit,
and reports a diagnostics failure for the overflow. Other endpoint and kind
quotas remain available. For a capacity incident, inspect the most frequent
paths and details, review the detector baseline, then have the database owner
archive the reviewed rows privately before removing them to release capacity.
There is no automatic expiry. A removed signature can be recorded again with
a new first example if it still recurs.

For an application rollback, retain migration 0031 and its evidence in the
revert build so both services still pass the ledger check. Its down migration
drops the operator corpus. Archive it first if a separately authorized
coordinated downgrade requires that migration.

## Schema readiness

Both Fly services run one shared startup gate, `migrations.CheckReady`
([readiness.go](../../backend/migrations/readiness.go)), before normal work: the
reader before it opens its listener, the ingester before it takes the singleton
lease, seeds or polls. It passes only when the golang-migrate ledger
(`schema_migrations`) holds **one clean row at exactly the highest migration the
binary embeds** (`migrations.Latest()`, derived from the embedded filenames — no
constant to keep in step), and each service's zero-row probe of the objects it
needs succeeds **as its own least-privilege role**. The gate only reads; there
is no auto-migrate, ledger write or bypass flag.

**Startup enforcement alone is not deployment safety.** A refused start does not
stop Fly replacing a working machine with a refusing one. On October 13, merging
#213 (migration 0025) released both services through main CI while production
was at 24: Fly replaced the machines, the reader timed out and the ingester
stopped for 13 days, and the failed release records then blocked later releases
until an operator reconciled them. #226 (0026) nearly repeated it. The
[release-time schema gate](#release-time-schema-gate) now runs this same check
from the new image before any service machine changes. Once a release passes it, the
ingester (`strategy = "immediate"`, restart `always`) still has no overlap —
the deliberate trade: no writes against a schema the binary was not built for,
over degraded writes.

### Release-time schema gate

Both `fly.toml` files set `[deploy] release_command = "-check-schema"`. Fly runs
it once per deploy in a temporary machine from the **new** image, with the app's
environment and secrets, before it creates, updates or destroys any of the app's
machines; a non-zero exit stops the deploy
([Fly reference](https://fly.io/docs/reference/configuration/#run-one-off-commands-before-releasing-a-deployment)).
That temporary machine is the only one created and is destroyed after the
command; below, a **service machine** is one of the app's own deployed machines.
`-check-schema` is the service's startup gate and nothing else — same login,
probe and deadline — and needs only the DSN it reads the ledger over:

- **Reader:** `DATABASE_URL`; never opens the listener, so `PORT` is not read.
- **Ingester:** `POOLED_DSN`; needs no lease DSN and never takes the advisory
  lease, seeds or polls, so it cannot contend with the live worker. The old
  worker is stopped only after the gate passes.

It prints one line — `database schema ready: expected=N applied=N dirty=false`,
the [failure matrix](#failure-matrix) line, or `database schema not checked:
<VAR> is required` for a missing DSN — and exits 0 only when ready. Fly
replaces only the image's `CMD`; the `ENTRYPOINT` (`/reader`, `/ingester`) still
runs, so the value is the flag alone: `"/reader -check-schema"` would run
`/reader /reader -check-schema`, which starts the real service. Never deploy with
`--skip-release-command`. An operator's `flyctl deploy` with these configs runs
the gate too.

**Recording the outcome.** The CI publishing step tees flyctl's output. When
flyctl exits non-zero, `production-release.mjs record-fly-failure` looks for
flyctl's own `Error: release command failed - aborting deployment.` at the start
of a line. In the pinned flyctl `0.4.83`, `deployMachinesApp` returns that error
from the release-command step before it removes, creates or updates any app machine,
and the release machine's streamed log lines are timestamp-prefixed, so they
cannot begin a line with it. Only then does the step output
`aborted_before_machines=true` and the ledger record **`inactive`**, never
success. The job summary carries the verdict line when the release machine's
log streamed; with none, read the release_command output in the job log, or
`fly logs --app scorearc-<service>` if the deploy token could not stream it.
`inactive` leaves no diff baseline, so the
next eligible main release — a later push, or a `changed` dispatch — deploys that
service in full; until the schema is ready it is refused again, changing
nothing. `flyAbortVerifiedVersion` in `production-policy.mjs` pins the verified
flyctl, and a test fails if CI's pin moves: re-verify the source before
upgrading.

Anything else stays **unresolved** and blocks that service: a failure without
that line, a cancelled or timed-out step (flyctl may have been killed after
machines started changing), or a failed ingester machine check. Reconcile under
[interrupted-release recovery](#interrupted-release-recovery).

### Failure matrix

Each refusal logs `reader stopped` / `ingester stopped` with
`category=… expected=… applied=… dirty=… [sqlstate=…] [error_type=…]
runbook=docs/backend/RELEASES.md#schema-readiness` — never a DSN or PostgreSQL
message/detail.

| Category | Meaning | Remedy (operator; separately authorized for production) |
|---|---|---|
| `behind` | ledger below the embedded head | apply the reviewed migrations for this release, then verify |
| `ahead` | ledger above the embedded head (older binary over newer schema) | release the binary that matches; never migrate down under a serving binary |
| `dirty` | a migration failed part-way, including golang-migrate's own `(-1, dirty)` row after version 1's down fails | inspect the failed migration and the schema; reconcile, then `force` only with explicit authorization |
| `ledger_absent` | no `schema_migrations` (e.g. a psql-only bootstrap) | bring the database under golang-migrate ([SETUP §5](SETUP.md#5-run-the-migrations)); do not create a ledger just to make startup pass |
| `ledger_empty` | the ledger has no row (never migrated, or fully down) | apply migrations through the head |
| `ledger_malformed` | more than one row, a clean negative version, or NULL/wrongly typed/missing columns | reconcile the ledger by hand against the actual schema |
| `permission_denied` (42501) | the service role cannot read the ledger or a required object | restore the reviewed grants; never give a service an owner login |
| `objects_missing` (42P01/42703) | a required table/column is absent although the ledger says head | reconcile schema against ledger; the ledger is wrong |
| `timeout` / `canceled` | the startup deadline or shutdown interrupted the check | find the lock or latency (e.g. a migration holding the ledger) and retry |
| `query_failed` | anything else; `sqlstate`/`error_type` say what | diagnose the connection or database |
| `embedded_migrations_invalid` | the binary carries no readable migrations | build defect: fix the image, not the database |

### Version policy and its cost

The version must match **exactly**; `ahead` is refused like `behind`. A binary
cannot know whether a migration it does not carry is additive, and "any newer
version is safe" fails the first time a migration contracts a column. The gate
therefore fixes the order: **apply migration N, merge, then the normal release.**

1. The backend CI job warns on a PR that adds migration N. Its job summary names
   the new schema head and asks for the production migration before merge.
   Review it as usual; do not merge yet.
2. Read-only verify the target (database, schema, a single clean ledger row at
   the currently released head, role grants). A different, missing, dirty or
   multi-row ledger requires reconciliation, never a forced version.
3. With explicit authorization, apply exactly the reviewed migrations from the
   PR's reviewed commit over the direct owner connection:
   `migrate -path backend/migrations -database "$DIRECT_DSN" goto <head>`.
4. Read back `migrate … version` → `<head>`, not dirty. Then, as **each service
   login** over its pooled DSN (never the owner),
   `SELECT version, dirty FROM schema_migrations;` → exactly one row, `<head>`,
   `false`.
5. Merge immediately. The normal release follows; each service's gate passes and
   Fly replaces its machines.

A PR merged before step 3 is refused at the gate with nothing replaced and the
ledger `inactive`; do steps 2–4, then dispatch CI on main with `changed`.

**The remaining window.** The gate covers deploys, not restarts. Between step 3
and the release landing, any old-binary machine that (re)starts refuses `ahead`.
For the reader that is its autostopped spare (`auto_stop_machines = "stop"`,
`min_machines_running = 1`), which Fly autostarts under load; the warm machine
keeps serving unless it restarts too. For the ingester it is any crash restart.
Keep the window to minutes by merging right after step 4; if the release is
blocked, finish it rather than migrate down.

If that window ever bites, the upgrade path is a compatibility floor recorded in
the database by migrations and read by older binaries. It is not built and not
needed while releases follow migrations promptly.

### Rollback compatibility

Roll back code with a revert PR that **keeps every applied migration file**:
removing one lowers the embedded head, so the gate refuses the rolled-back
binary `ahead` and nothing is replaced. Schema rollback (`migrate down`) happens only after the binaries that
need the higher version are gone, and then needs a released binary whose head
matches the lowered ledger. Reverting the T21.2 gate itself restores the old
warn-only behaviour and needs no schema change.

### Migration 0024 (standing table membership)

T16.2's `0024_standing_table_membership` adds `table_key` to the `standing`
key and the `standing_snapshot` day key
([decision](READER_CONTRACT.md#owner-decision-standings-dedup)). It raises the
head to 24, so both services require it. It has not been applied to production.
Applying it needs separate approval, and then follows the window steps above.

- **Order:** apply 0024, then release both services at once.
- **While the old binaries still serve:**
  - The old reader keeps working.
  - The old ingester still writes `standing`, with an empty key.
  - The old ingester's snapshot upserts fail, because their conflict target was
    the dropped index. The day stays pending and is written by the new ingester
    the same day, so keep the window short.
- **Rolling back the code is not safe while 0024 is applied.** A revert keeps
  the migration file (above), so the reverted ingester starts at head 24. But
  its snapshot upsert still targets the dropped index, so every daily
  `standing_snapshot` write fails for as long as it runs — and a missed day can
  never be recovered. Prefer a forward fix. A reader-only revert is safe. If the
  ingester must run pre-T16.2 code, record the snapshot gap as an accepted loss.
- **`migrate down` of 0024** refuses while any team has two rows under the old
  key, and its message names the first one. A two-row team comes from one of:
  - real multi-table memberships;
  - on the migration day, a pre-0024 snapshot row beside a keyed one.

  Resolving those rows means deleting stored history. That needs its own
  approval; never do it just to make a rollback pass.

### Activation prerequisites for T21.2

The gate adds **no migration**. The version it expects is the highest
`backend/migrations/NNNN_*.up.sql` **at the exact commit being merged** — `23`
(`0023_match_sync`) when this was written; check it on that SHA with
`ls backend/migrations/*.up.sql | tail -1`, and recheck after any rebase onto a
main that added a migration. Merging selects both Fly services, which then
refuse to start unless production passes, so **before merge** the owner must
read-only confirm, on the production database the services use:

- `SELECT version, dirty FROM schema_migrations;` returns exactly one row: that
  head, `false` (September 20 reported clean 23; recheck).
- Both service roles can read it:
  `SELECT has_table_privilege('scorearc_reader','schema_migrations','SELECT'),
  has_table_privilege('scorearc_ingester','schema_migrations','SELECT');` → both
  `true`, and the same `SELECT version, dirty …` succeeds over the reader and
  ingester pooled DSNs. golang-migrate creates the ledger before 0001, whose
  `GRANT … ON ALL TABLES` then covers it (pinned by
  `TestApplicationRolesCanReadTheLedgerWithoutExtraGrants`). A ledger created
  any other way may differ, so check rather than assume. If either is `false`,
  `GRANT SELECT ON schema_migrations TO scorearc_reader, scorearc_ingester` is a
  production change needing separate authorization; do not merge until it is
  done and verified.
- The usual release authorization or approval holds for both Fly jobs
  ([activation order](#activation-order)).

Passing tests do not activate this protection. It is active only once a release
containing it runs against a verified database.

### Activating the release-time gate

The gate adds no migration and no grant: it reads exactly what startup reads.
Its merge changes `ci.yml`, `scripts/production-*` and both services, so it
selects all three targets. Against a production schema at the merged head, both
Fly releases pass the gate and proceed as before. Against an older schema —
CURRENT_STATE last records an owner report of 24 while main embeds 26 — both are
refused at the gate: nothing is replaced, the ledgers record `inactive`, and the
running binaries keep serving. That is the gate working; follow the
[safe sequence](#version-policy-and-its-cost) rather than forcing anything. An
older unresolved ledger record still stops `prepare` before any gate runs:
reconcile it under [interrupted-release recovery](#interrupted-release-recovery)
first. Like the startup gate, it is active only once a release containing it runs.

### Known follow-ups (not fixed by T21.2)

- The same `GRANT … ON ALL TABLES` gives `scorearc_ingester` INSERT/UPDATE on
  `schema_migrations`. The ingester never writes it; revoking needs a reviewed
  migration.
- A full golang-migrate `down` to zero fails at 0001's `DROP ROLE` because the
  roles still hold privileges on the ledger, and leaves `(-1, dirty)`.
- [MATCH_FRESHNESS.md](MATCH_FRESHNESS.md) still says its 0023 startup check
  "is **not** the full T21.2 head/dirty-ledger gate". That file belongs to the
  match-freshness lane; once both land, its owner should note that the probe
  now runs inside this gate.

## Failure diagnosis and intentional skips

| Outcome | Meaning and response |
|---|---|
| `Release requires ...; failed checks: ...` | Run/context eligibility failed before credential validation or publication. Follow the [named-check diagnosis](#eligibility-rejection-diagnostics); do not weaken guards or treat this as a missing-token failure. |
| `test` failure/skipped/missing | No release is eligible. Fix the cause through a PR or rerun full CI; do not weaken the required check. |
| `stale-main` / `current=false` | Newer main superseded this run; nothing new was published by the skipped operation. The newer run uses cumulative paths. |
| `unchanged-paths` / `not-selected` | Intentional no-op, reported in the job summary. No actual-success ledger created. |
| Fly token absent at the release step | Explicit failure before the ledger. Use the [ordinary-job preflight](#non-deploying-credential-preflight) and inspect selected service/environment; neither name metadata nor a negative output proves empty storage. Do not replace the token speculatively. |
| Vercel token or IDs absent | Explicit failure before the ledger. A known-missing identity/token follows [SETUP](SETUP.md#vercel-deployment-identity) after owner consent; verify identifiers against the existing project. A name that exists but delivers no value requires preflight diagnosis. Neither outcome is a success or path skip. |
| Vercel automatic domain assignment ON, unexpected repo link/hooks | Fail closed before publication. Restore the audited settings, then rerun CI. |
| Inert staged build fails or publishing steps both skipped | Ledger `inactive`; no publishing command started. The next eligible attempt does a full service deployment. |
| Job summary "release_command stopped the deploy" | The [schema gate](#release-time-schema-gate) refused, and flyctl's own abort line proves no service machine changed. Ledger `inactive`; the running release keeps serving. Act on the verdict's category ([failure matrix](#failure-matrix)) — for `behind`, follow the [safe sequence](#version-policy-and-its-cost) — then dispatch CI on main. `not checked: <VAR> is required` means a missing secret; with no verdict line, read the release_command output in the job log (a crash or missing secret stops before the ledger). Never `--skip-release-command`. |
| Fly deploy / Vercel promotion fails, times out, or is cancelled | May have continuing provider-side effects. Ledger remains unresolved and blocks all later releases for that target until reconciled. This includes a Fly failure whose summary says "no machine changed" is not proven. |
| `Ingester machine contract not met ...` | The deploy ran, but the [machine check](#post-deployment-ingester-verification) failed. The ledger is `failure` (unresolved), never success. Read the named conditions and machine IDs. Reconcile the machine ([SETUP §7.4](SETUP.md#74-first-deploy) for standby/singleton problems), then acknowledge the ledger under [Interrupted-release recovery](#interrupted-release-recovery). Nothing was repaired automatically. |
| Ledger/confirmation API failure | Inspect the record and actual provider state; never manufacture a success. A missing outcome remains unresolved. |
| `Unrecognized production ledger entry` | Provenance/schema did not match. Do not erase records or mark them inactive to bypass validation. Older code incorrectly required optional app metadata; see the Actions-creator contract below and main run `34741032755`. |

### Project-scoped Vercel promotion

Staging still uses pinned CLI `59.11.7` with `--prod --skip-domain`. After
the exact-SHA revalidation step, `production-release.mjs promote-vercel`:

1. Reads the configured project and resolves the staged hostname through the
   fixed `https://api.vercel.com` origin. Requires the expected project/team,
   automatic domain assignment OFF, a validated deployment ID, production
   target, `READY`, and matching SHA/run ID/attempt metadata.
2. Sends **one** `POST /v10/projects/{projectId}/promote/{deploymentId}` with
   `{}`. The documented responses are `201` and `202`, with no required JSON
   body. `202` means accepted/queued, not deployed.
3. Reads the project with `rollbackInfo=true` both before POST and while polling
   `lastAliasRequest`, requiring a new `promote` record for
   that immutable deployment. `pending`/`in-progress` wait; `failed`, `skipped`
   and unknown matching-job states fail. An older/different job never proves
   success. The overall deadline is ten minutes, with at most 120 polls,
   five-second waits and individual requests bounded to 30 seconds.
4. After `succeeded`, checks the same immutable deployment's readiness and
   tested metadata, successful alias assignment, and the exact
   `www.scorearc.futbol` project/deployment mapping. Propagation confirmation
   gets three attempts with five-second waits, still under the overall deadline.

The frontend release also warms the current World Cup and Premier League player
directories. Before the promotion gate, the runner validates the staged deployment's
identity, then sends one ordinary player API GET per edition to its immutable host.
The probe requests a missing player. A 404 with `no-store` and a verified roster
count of 48 or 20 respectively confirms coverage. Requests run in series with a
45-second deadline each. The site receives no deployment credentials. After step
4, the runner retries only unverified editions on the confirmed production domain.
Incomplete provider data or deployment protection produces a warning. Normal
player lookups can populate the same cache. Update the expected entrant count
when the competition format changes.

The project endpoint returns `lastAliasRequest: null` without
`rollbackInfo=true`, even after a successful promotion. Always retain this
query parameter alongside `teamId`; a null value from the default project read
does not establish that no promotion is pending. This is also the parameter
used by CLI 59.11.7's promotion-status lookup.

Tokens remain in environment variables and authorization headers, never command
arguments. No `/v2/user`, team-resource lookup, response-provided callback URL,
redirect, or broader credential fallback is used. Project tokens support their
own project's reads/writes; a real `401`/`403` still blocks publication.

The earlier CLI `User not found. (404)` is consistent with its account-level
`getScope`/`getUser` path being incompatible with project tokens. Source/mock
evidence establishes that path, **not a historical HTTP trace of the failed
provider request**. Adding `--scope` is not the correction.

**A timeout does not cancel remote promotion.** There is no automatic POST retry.
Any uncertain API/confirmation outcome leaves the release unresolved for operator
reconciliation; neither `201`/`202` nor job success alone advances the ledger.

Preview builds are separate from production eligibility. The ignored build step
uses Vercel's immutable last-success SHA and candidate SHA. Proven docs/backend-
only ranges skip; first previews or missing/divergent/shallow history build
conservatively, with a diagnostic. There is no unsafe `HEAD^` fallback. A skipped
Vercel preview is not evidence of a production deployment.

## Post-deployment ingester verification

This verifies the machine contract, not ongoing source observations. For the
independent data-freshness check and exact post-deployment acceptance, see
[MATCH_FRESHNESS.md](MATCH_FRESHNESS.md#post-deployment-acceptance). Its watchdog's
schedule and delivery status are in the
[activation record](MATCH_FRESHNESS.md#activation-record-november-7-2026).

The ingester case of **Publish tested Fly commit** runs
`node scripts/production-release.mjs verify-ingester` right after
`flyctl deploy ... --ha=false`, in the same step. The check is read-only. It
uses the pinned flyctl and the step's `FLY_API_TOKEN`, never a command-line
token. Each observation is one `flyctl machines list --app scorearc-ingester
--json`. The contract, from `assessIngesterMachines` in
`scripts/production-policy.mjs`:

| Condition label | Requirement |
|---|---|
| `exactlyOneMachine` | Exactly one machine whose state is not `destroyed`/`destroying` |
| `started` | That machine's state is `started` |
| `noStandbys` | `config.standbys` is omitted or `[]` |
| `restartAlways` | `config.restart.policy` is `always` |
| `malformedInventory` | Output is not JSON, not a list, or has an unexpected ID, state, config, standby or restart shape. It is rejected, never treated as healthy. |
| `machineList (...)` | The inventory read itself failed, timed out, or exceeded its output limit. The text in brackets is a fixed message plus an exit code, never provider output. |
| `stableObservations (N of 3)` | The last observation was healthy, but the deadline arrived before three in a row. |

Bounds: each CLI call is killed after 30 seconds, and no call starts unless it
can finish before the 120-second deadline. Success needs **three consecutive
healthy observations** of the same machine, five seconds apart, so one lucky
sample is not enough. During the startup grace, only a machine that is not yet
`started` or a failed or timed-out inventory read is retried. The other
conditions do not fix themselves after a deploy, so they fail at once.

Output contains only machine IDs, states and the condition labels above, never
configuration, environment values, provider output or tokens. On failure the
step exits non-zero and nothing is repaired, started, recreated, scaled or
redeployed. `steps.fly.outcome` becomes `failure`, so **finish** records the
unresolved `failure` status. A failed verification can never leave a successful
ingester ledger entry. As after a failed deploy, later ingester releases stay
blocked until an operator reconciles the machine and then acknowledges the
ledger as `inactive` under
[Interrupted-release recovery](#interrupted-release-recovery). Use
[SETUP §7.4](SETUP.md#74-first-deploy) for a standby or singleton problem.
For `started` or `machineList`, read the machine state and logs first.

The check proves the machine contract only. It does **not** prove data
freshness, zero-failure cycles or complete ingestion. Those remain
[SETUP §7.5](SETUP.md#75-verify) and the acceptance steps below.

## Interrupted-release recovery

The managed ledger is GitHub deployment task `scorearc-release`, in
`production-<service>`. Environment-only jobs do not create automatic deployment
objects. Only the provider's actual success advances a diff baseline.

Validate server-owned deployment creator `github-actions[bot]`, numeric ID
`41898282`, type `Bot`, as well as task/environment/payload version/service and
full SHA. Real Actions-created records can have null or absent
`performed_via_github_app`; if supplied, its ID must still be `15368`.
A `success` status must also be authored by that Actions bot. These are identity
checks, not a fallback to trusting a payload's claimed author.
Unknown authors/schema or conflicting app metadata remain blocked.
Operator-authored `inactive` retains the explicit reconciliation path below;
it is never a successful publication.

Main run `34741032755` (`4b972c2`, the dependency-only PR #153) exposed the old
optional-app-field assumption and stopped all three jobs before publication.
The corrected reader recognizes the existing Fly successes without modifying
them, while the frontend failure remains unresolved. Do not use this historical
bug as a release hold: once the correction merges, normal target selection
applies and the owner must have approved activation or arranged real holds.

```bash
gh api 'repos/mcasillas17/ScoreArc/deployments?task=scorearc-release&environment=production-frontend&per_page=1'
gh api repos/mcasillas17/ScoreArc/deployments/DEPLOYMENT_ID/statuses
gh run view RUN_ID --repo mcasillas17/ScoreArc
fly releases --app scorearc-reader
fly status --app scorearc-reader
```

Use the applicable provider only; substitute the actual IDs/service. A stopped
GitHub job is **not** proof that provider operations stopped. Wait for/cancel the
provider operation through an authorized operator and confirm its terminal
state, actual serving deployment, and absence of pending operations. If this
cannot be established, keep the ledger blocked and escalate to the provider.

For Vercel, use an authenticated dashboard read or project-specific API reads
with the existing token available securely in the environment. Do **not** use
`vercel promote status`, which can take the same incompatible user-lookup path.
Inspect the configured project's `lastAliasRequest`, any active rolling release
and queued promotion, deployment metadata for the failed run, and both domain
assignments/redirects. Relevant fixed-origin GETs are
`/v9/projects/{projectId}?rollbackInfo=true`, `/v1/projects/{projectId}/rolling-release`,
`/v7/deployments?projectId={projectId}`, `/v13/deployments/{deploymentId}`,
and `/v4/aliases/www.scorearc.futbol`; scope them to the configured team.
For the first URL, append `&teamId=...`, not a second `?`. Requesting promotion
metadata is mandatory before interpreting `lastAliasRequest`.
Never follow a response-provided URL with credentials or print complete responses
that may contain environment values.

The retained `confirm-vercel` command is **read-only incident verification**:
it reads `$RUNNER_TEMP/production-url.txt`, validates `GITHUB_SHA`,
`GITHUB_RUN_ID`, `GITHUB_RUN_ATTEMPT` and the three `VERCEL_*` environment
values, and checks the canonical alias for that exact deployment. Set
`RELEASE_SERVICE=frontend`. It neither promotes nor writes the ledger. Its
success does **not** prove absence of pending promotions/rolling releases;
that separate provider-state inspection is still required. Prefer owner
sign-in for readback over exposing or replacing the stored Actions token.

**September 13 recovery:** the owner authorized website recovery and latest-main
publication. Incident `6404319208` was acknowledged `inactive`, then frontend-only
run [34744420797](https://github.com/mcasillas17/ScoreArc/actions/runs/34744420797)
published `c8faba2` to both production domains. The promotion succeeded, but CI
timed out because its project reads omitted `rollbackInfo=true`. Authenticated
readback with the parameter proved the exact promotion `succeeded`, no rolling
release, and the canonical domain on `dpl_GkNQFyCMMYpVRPZi6nvpVtfCPbzg`.
The repository's read-only verifier and English/Spanish browser checks also
passed. After the run was terminal, record `6418795270` was acknowledged
`inactive` at 07:25:52 UTC with the actual publication and confirmation defect
in its description. No successful Actions status was manufactured.

Land the metadata-query correction before another release; do not repeat the
promotion POST merely because this run is red. The website is already live.
The next eligible release still needs full current-main CI and an
Actions-authored actual-success ledger. Historical evidence does not authorize
reconciling a different future incident without fresh provider checks.

Only after the GitHub run is terminal **and** the provider state is reconciled,
record an explicit acknowledgement with the incident/evidence reference:

```bash
gh api --method POST repos/mcasillas17/ScoreArc/deployments/DEPLOYMENT_ID/statuses \
  -f state=inactive \
  -f description='Operator confirmed no pending provider operation; incident REFERENCE' \
  -F auto_inactive=false
```

Do not mark an uncertain release `success`, delete its record, or acknowledge an
active run. `inactive` never authorizes old code: it forces a full deployment on
the next **current-main, fully tested** attempt. Known-inert workflow aborts —
a superseded candidate, a failed inert Vercel build, and a
[release-command abort](#release-time-schema-gate) proven by flyctl's own line —
record inactive automatically. A Fly failure without that proof (the step was
cancelled or timed out during `release_command`, or the line is missing) stays
unresolved. After the run is terminal, establish from provider state that no
service machine changed: `fly releases --app scorearc-<service> --image` shows the
newest release `failed` or `interrupted`, not `running`, and
`fly machines list --app scorearc-<service> --json` shows every machine still
on the image of the last `complete` release. Only then acknowledge `inactive`
as above, citing that evidence. Newest-first ledger reads are bounded to the
latest record/status; unknown ledger identity/schema fails loudly.

## Post-merge production acceptance

PR #161's run already demonstrated ordinary-job credential presence. Re-run the
non-deploying diagnostic only if access is in doubt, with authorization; do not
ask for another token as a routine step. Separately authorize the selected
releases. Inspect current provider state and resolve any suspended
ingester/invalid standby or unresolved release operation through its own
authorized recovery procedure. A credential change is not authorization to
restart the ingester. Do not run a raw deploy to test credentials.

1. Record the actual main merge SHA and its completed `test` job. A green PR
   tests a different integration point and is insufficient.
2. Confirm the release jobs check out that exact SHA and report the expected
   per-target base/reason. Verify no direct Vercel Git main publication occurred.
3. For each selected target, inspect the provider log and successful managed
   ledger with that SHA. Vercel must confirm its deployed metadata and canonical
   domain. Fly logs must show deployment from the same checkout/config.
4. Check reader `/healthz` and América's team profile. The September 13
   standby cleanup is complete and is not a prerequisite. Still, read the machine
   state fresh before accepting a release, and use the
   [same-machine procedure](SETUP.md#74-first-deploy) only if a standby returns.
   The release step's [machine check](#post-deployment-ingester-verification)
   covers the machine contract only.
   Require exactly one ordinary started worker, an app that is not suspended,
   successful cycles with `failures: 0`, no duplicate/lost-lease errors, and
   advancing match data including Greece. A green Fly command/ledger is not
   ingestion acceptance. No schema-readiness claim follows from this gate.
   Observe a later docs-only skip and deterministic stale/failure test
   evidence; never introduce deliberately bad production code for testing.
5. Update CURRENT_STATE with these observations and any remaining owner action.
   Until all targets are accepted, T21.1 is implemented but not closed.

Primary references: [GitHub reusable workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows),
[environment secrets without deployments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments#using-environments-without-deployments),
[runner step-environment evaluation](https://github.com/actions/runner/blob/main/src/Runner.Worker/StepsRunner.cs),
[concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency),
[deployment environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments),
[Vercel Git configuration](https://vercel.com/docs/project-configuration/git-configuration),
[Vercel promote](https://vercel.com/docs/cli/promote),
[project promotion API](https://vercel.com/docs/rest-api/projects/point-production-traffic-to-a-given-deployment),
[project-scoped tokens](https://vercel.com/docs/accounts/access-tokens),
[machine-readable API contract](https://openapi.vercel.sh/),
[Vercel CLI environment-token authentication](https://vercel.com/docs/cli/global-options#token),
[Vercel roles](https://vercel.com/docs/rbac/access-roles),
[Fly app-scoped tokens](https://fly.io/docs/launch/continuous-deployment-with-github-actions/).

## Migration 0025: participation recovery

Production 0024/schema 24 is already applied/released per the owner's October 6
report. Do not repeat it. The T7.21 binaries embed head 25 and require a separately
authorized apply of 0025 before startup, coordinated with both services: old 24
binaries reject 25 as ahead, new 25 binaries reject 24 as behind. No mixed-head
restart compatibility is promised. The enrollment trigger covers finalizations
by an already-running old writer during the controlled transition.

The [participation runbook](PARTICIPATION_RECOVERY.md#schema-rollout-and-rollback)
defines prerequisites, preserved facts, legacy limits and rollback risks. Down
restores old seals but drops pending recovery evidence; preserve that ledger and
resolve outstanding work before any separately authorized rollback. This code
change authorizes no production SQL, merge or deployment.

## Migrations 0026 and 0027: reader contracts and team squad contract

T10.2 adds `0026_reader_contracts` and T10.3 adds `0027_team_squad_contract`;
both are additive. The T10.3 binaries embed head 27. **0027 must be applied to
production before the merge that ships it**, in order after 0025 and 0026 and
never by `goto 27` across 0025's recovery window. The version window above
applies, and each step needs separate authorization. Steps, preconditions per
ledger version and rollback:
[T10.2 rollout](READER_CONTRACT.md#cost-and-rollout) and
[0027 rollout](READER_CONTRACT.md#rollout-migration-0027).
