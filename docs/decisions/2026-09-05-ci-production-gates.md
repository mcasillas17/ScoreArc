# Decision: exact-commit production delivery

- **Date:** 2026-09-05
- **Scope:** T21.1 source-code releases to Fly reader/ingester and Vercel frontend
- **Activation status:** [CURRENT_STATE §10](../CURRENT_STATE.md#10-t211-delivery-controls)

## Required gate

Every supported production release must follow successful full CI on the exact
main commit being deployed. A green PR, another commit's green run, a skipped
job, a path skip, a missing credential, or an operator's retry is not evidence
that code passed the gate.

Main requires PR-based integration, strict `test` checks from GitHub Actions,
admin enforcement and no force pushes/deletion. The approval-count policy is
separate: the initial setting requires a PR but not another person's approval.
Preserve any stronger policy subsequently adopted.

## Mechanism

Use `needs: test` in one workflow rather than a privileged `workflow_run`
handoff. Ordinary matrix jobs in `ci.yml` bind each `production-<service>`
environment directly and check out the immutable tested commit. The release validates
repository, event, branch, run, attempt, SHA and actual successful `test` job.
Each target has main-only environment credentials and a non-cancelling queue.

**2026-09-11 correction:** measured direct jobs received the existing tokens
while the matrix-to-reusable path did not, for all three services. This is a
workflow-context access difference, not proof of a GitHub platform cause or bad
credentials. Replace the reusable release with ordinary jobs; keep secrets in
their existing service environments and all eligibility conditions unchanged.
The non-deploying preflight mirrors this topology. It proves presence only, not
provider permission. Evidence and safe activation sequencing are in the runbook.

Deploy only the immutable tested SHA, and only while it is still main when
publication starts. A newer main commit does not change an in-flight checkout.
Out-of-order old jobs skip; cumulative path filtering starts at the last actual
successful deployment, not the preceding push. Unknown provider-side effects
block further releases until reconciled; known-inert aborts do not.

Vercel's Git production deployment and live automatic domain assignment stay
disabled. CI stages without domains, revalidates and promotes, then verifies
the deployment and canonical production alias. Native Vercel checks alone were
not selected because they permit force promotion and do not supply the shared
service ordering/ledger contract.

**2026-09-13 promotion correction:** keep the supplied project-scoped token and
the ordinary-job topology. Replace CLI promotion, whose scope-resolution path
can request a user resource, with the supported project-specific promotion API.
Resolve and validate the exact staged deployment first, send once, poll the
asynchronous result within a deadline, and confirm the immutable deployment on
the canonical domain. A queued request or uncertain timeout cannot advance the
ledger. This changes the mechanism, not the exact-main-CI invariant or production
authorization boundary.

**2026-12-07 CI minute-reduction amendment:** consolidate `frontend`, `backend`,
and the gate into the single required `test` job, pre-filter the `production`
matrix fail-open from `test` outputs so unchanged services do not spin up no-op
runners, and allow `push` to `main` to reuse a same-repository merged PR's recent
green `test` run only when `HEAD^{tree}` matches the PR head commit's tree SHA
bit-for-bit, `HEAD^1` matches `pr.base.sha` with `behind_by == 0`, no
control-plane file (`ci.yml`, `scripts/ci-plan.mjs`, `scripts/production-*`)
changed, and the PR job's steps explicitly prove `success` for every affected or
deploying service. `workflow_dispatch` always runs full CI fresh, and every
launched `production` job retains its exact locked `prepare` → `begin` →
`precheck` → publish → `finish` boundary unchanged.

## Supported operations and trust boundary

Manual delivery dispatches full CI on main. Rollback is a revert PR followed by
new main CI, not an old SHA/image/promotion override. Never grant owner/admin
credentials to the workflow. Provider account owners can change settings or
deploy outside the system; access control and token governance remain an owner
responsibility, not a protection this repository can enforce against its owner.

Migrations/schema readiness (T21.2), data-provider changes, and ingestion fixes
are outside this decision. Do not roll back schema underneath a dependent binary.
See the [architecture](../backend/ARCHITECTURE.md#11-production-delivery) and
[operator runbook](../backend/RELEASES.md) for the implementation and recovery path.
