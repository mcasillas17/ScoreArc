import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { load } from 'js-yaml';
import {
  BACKEND_VERIFIED_STEPS,
  FRONTEND_VERIFIED_STEPS,
  MAX_PR_VERIFY_AGE_MS,
  affectsBackendTest,
  affectsFrontendTest,
  findVerifiedPullRequestVerification,
  isControlPlanePath,
  planCI,
  resolveBackendFrontendInputs,
  selectProductionServices,
  stepsSucceeded,
} from './ci-plan.mjs';

const mainSha = 'a'.repeat(40);
const parentSha = 'b'.repeat(40);
const prHeadSha = 'c'.repeat(40);
const treeSha = 'd'.repeat(40);
const otherTreeSha = 'e'.repeat(40);
const actionsCreator = { id: 41898282, login: 'github-actions[bot]', type: 'Bot' };

const baseMainEnv = {
  GITHUB_REPOSITORY: 'mcasillas17/ScoreArc',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'push',
  GITHUB_SHA: mainSha,
  RELEASE_SELECTION: 'changed',
};

function makeSuccessSteps(names: string[]) {
  return names.map(name => ({ name, conclusion: 'success' }));
}

function makeLedgerApi({
  currentMain = mainSha,
  bases = { reader: parentSha, ingester: parentSha, frontend: parentSha } as Record<string, string | null | Error>,
  statusByService = {} as Record<string, string>,
  pulls = [] as unknown[],
  prTree = treeSha,
  compare = { status: 'ahead', behind_by: 0 },
  runs = [] as unknown[],
  jobs = [] as unknown[],
} = {}) {
  return vi.fn(async (path: string) => {
    if (path === 'git/ref/heads/main') {
      return { object: { sha: currentMain } };
    }
    const deployMatch = path.match(/^deployments\?environment=production-(reader|ingester|frontend)&task=scorearc-release&per_page=1$/);
    if (deployMatch) {
      const service = deployMatch[1];
      const base = bases[service];
      if (base instanceof Error) throw base;
      if (base === null) return [];
      return [{
        id: service === 'reader' ? 1 : service === 'ingester' ? 2 : 3,
        sha: base,
        task: 'scorearc-release',
        environment: `production-${service}`,
        payload: { version: 1, service },
        performed_via_github_app: { id: 15368 },
        creator: actionsCreator,
      }];
    }
    const statusMatch = path.match(/^deployments\/([123])\/statuses\?per_page=1$/);
    if (statusMatch) {
      const service = statusMatch[1] === '1' ? 'reader' : statusMatch[1] === '2' ? 'ingester' : 'frontend';
      const state = statusByService[service] ?? 'success';
      return [{ state, creator: actionsCreator }];
    }
    if (path.startsWith(`commits/${mainSha}/pulls`)) return pulls;
    if (path === `git/commits/${prHeadSha}`) return { tree: { sha: prTree } };
    if (path === `compare/${parentSha}...${prHeadSha}`) return compare;
    if (path.startsWith(`actions/workflows/ci.yml/runs?head_sha=${prHeadSha}`)) return { workflow_runs: runs };
    if (path.startsWith('actions/runs/99/attempts/1/jobs')) return { jobs };
    throw new Error(`Unexpected API path: ${path}`);
  });
}

function makePr(overrides: Record<string, unknown> = {}) {
  return {
    number: 357,
    merged_at: '2026-12-07T06:40:32Z',
    merge_commit_sha: mainSha,
    base: { ref: 'main', sha: parentSha, repo: { full_name: 'mcasillas17/ScoreArc' } },
    head: { sha: prHeadSha, repo: { full_name: 'mcasillas17/ScoreArc' } },
    ...overrides,
  };
}

function makePrRun(overrides: Record<string, unknown> = {}) {
  return {
    id: 99,
    run_attempt: 1,
    event: 'pull_request',
    path: '.github/workflows/ci.yml',
    head_sha: prHeadSha,
    repository: { full_name: 'mcasillas17/ScoreArc' },
    head_repository: { full_name: 'mcasillas17/ScoreArc' },
    status: 'completed',
    conclusion: 'success',
    updated_at: '2026-12-07T06:39:00Z',
    ...overrides,
  };
}

function makePrTestJob(steps: { name: string; conclusion: string | null }[], overrides: Record<string, unknown> = {}) {
  return {
    name: 'test',
    run_id: 99,
    run_attempt: 1,
    head_sha: prHeadSha,
    status: 'completed',
    conclusion: 'success',
    steps,
    ...overrides,
  };
}

describe('CI path classification', () => {
  it.each([
    // Docs and non-code files skip both suites
    ['README.md', [false, false]],
    ['DESIGN.md', [false, false]],
    ['docs/backend/RELEASES.md', [false, false]],
    ['backend/reader/README.md', [false, false]],
    ['.github/dependabot.yml', [false, false]],
    ['.github/copilot-instructions.md', [false, false]],
    ['infra/README.md', [false, false]],
    // Pure UI / frontend files run only frontend
    ['src/app/globals.css', [true, false]],
    ['src/components/SiteNav.tsx', [true, false]],
    ['src/i18n/messages/en.ts', [true, false]],
    ['src/i18n/messages/es.ts', [true, false]],
    ['src/lib/ogUrl.ts', [true, false]],
    ['src/lib/telemetry/client.ts', [true, false]],
    ['src/lib/telemetry/client.test.ts', [true, false]],
    ['src/lib/telemetry/inbound.ts', [true, false]],
    ['src/lib/telemetry/server.test.ts', [true, false]],
    ['src/server/data/standingCompetition.ts', [true, false]],
    ['src/server/data/standingCompetition.test.ts', [true, false]],
    ['src/server/data/homeDigest.ts', [true, false]],
    ['src/server/data/store.test.ts', [true, false]],
    ['src/server/data/__fixtures__/fixtures.test.ts', [true, false]],
    ['src/server/data/contracts/reader-contract.test.ts', [true, false]],
    ['public/favicon.ico', [true, false]],
    ['next.config.ts', [true, false]],
    ['eslint.config.mjs', [true, false]],
    ['vercel.json', [true, false]],
    ['scripts/production-policy.mjs', [true, false]],
    ['.github/workflows/match-freshness.yml', [true, false]],
    ['infra/alert-receiver/wrangler.jsonc', [true, false]],
    // Pure Go backend files run only backend
    ['backend/reader/main.go', [false, true]],
    ['backend/ingester/runner.go', [false, true]],
    ['backend/shared/espn/bracket.go', [false, true]],
    ['backend/go.mod', [false, true]],
    ['backend/go.sum', [false, true]],
    ['backend/migrations/0031_next.up.sql', [false, true]],
    ['backend/.dockerignore', [false, true]],
    ['infra/grafana/postgres.sql', [false, true]],
    ['infra/grafana/dashboards/scorearc-espn-data-quality.json', [false, true]],
    // Cross-boundary inputs run both suites
    ['.github/workflows/ci.yml', [true, true]],
    ['scripts/ci-plan.mjs', [true, true]],
    ['backend/config/competitions.json', [true, true]],
    ['backend/config/teams.seed.json', [true, true]],
    ['backend/reader/openapi.yaml', [true, true]],
    ['backend/ingester/fly.toml', [true, true]],
    ['backend/reader/fly.toml', [true, true]],
    ['backend/ingester/Dockerfile', [true, true]],
    ['backend/reader/Dockerfile', [true, true]],
    ['backend/shared/source/testdata/world-cup-2002.json', [true, true]],
    ['src/server/data/archivePlayer.test.ts', [true, true]],
    ['src/server/data/store.ts', [true, true]],
    ['src/server/data/competitions.ts', [true, true]],
    ['src/server/data/teamCrosswalk.json', [true, true]],
    ['src/server/data/__fixtures__/espn-standings.json', [true, true]],
    ['src/server/data/contracts/reader-contract.json', [true, true]],
    ['src/server/data/contracts/team-insights.json', [true, true]],
    ['src/server/data/contracts/derived-standings.json', [true, true]],
    ['src/lib/readerResources.ts', [true, true]],
    ['src/lib/matchFreshness.ts', [true, true]],
    ['src/lib/providerUrls.ts', [true, true]],
    ['src/lib/liguilla.ts', [true, true]],
    ['src/lib/liguillaPredictions.ts', [true, true]],
    ['src/lib/englishStanding.ts', [true, true]],
    ['src/lib/telemetry/http.ts', [true, true]],
    ['src/lib/telemetry/redirects.ts', [true, true]],
    ['src/lib/telemetry/server.ts', [true, true]],
    ['package.json', [true, true]],
    ['package-lock.json', [true, true]],
    ['tsconfig.json', [true, true]],
    ['vitest.config.ts', [true, true]],
    // Unknown top-level files fail closed for frontend
    ['unknown-root-file.txt', [true, false]],
  ])('classifies %s as [frontend, backend] = %j', (path, expected) => {
    expect([affectsFrontendTest(path), affectsBackendTest(path)]).toEqual(expected);
  });

  it('resolves the archivePlayer replay graph completely and covers every Go cross-boundary file reference', () => {
    const resolved = resolveBackendFrontendInputs();
    expect(resolved.complete).toBe(true);
    expect(resolved.paths.has('src/server/data/archivePlayer.test.ts')).toBe(true);
    expect(resolved.paths.has('src/i18n/messages/en.ts')).toBe(false);
    expect(resolved.paths.has('src/server/data/standingCompetition.ts')).toBe(false);

    // Every relative path in backend/**/*.go that escapes backend/ must trigger backend tests.
    const root = resolve('.');
    const goFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.go')) goFiles.push(full);
      }
    };
    walk(join(root, 'backend'));

    const externalRefs: string[] = [];
    for (const file of goFiles) {
      const content = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      for (const match of content.matchAll(/"(\.\.\/(?:\.\.\/)+[^"\s]+)"/g)) {
        const raw = match[1];
        if (raw.includes('secret')) continue;
        const target = relative(root, resolve(dirname(file), raw)).replace(/\\/g, '/');
        if (target.startsWith('..') || target.startsWith('backend/') || target.startsWith('node_modules/')) continue;
        externalRefs.push(target);
        const sample = target.endsWith('/') || !target.includes('.') ? `${target.replace(/\/$/, '')}/sample.json` : target;
        expect(affectsBackendTest(sample), `${relative(root, file)} references ${raw} -> ${sample}`).toBe(true);
      }
    }
    expect(externalRefs.length).toBeGreaterThan(0);
  });

  it('fails closed when the archivePlayer dependency graph cannot be resolved completely', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scorearc-ci-plan-graph-'));
    try {
      // Missing entry file
      const missing = resolveBackendFrontendInputs(dir);
      expect(missing.complete).toBe(false);
      expect(affectsBackendTest('src/server/data/standingCompetition.ts', missing)).toBe(true);
      expect(affectsBackendTest('src/lib/ogUrl.ts', missing)).toBe(true);
      expect(affectsBackendTest('src/i18n/messages/en.ts', missing)).toBe(true);
      expect(affectsBackendTest('src/components/SiteNav.tsx', missing)).toBe(false);

      // Unresolved local import
      mkdirSync(join(dir, 'src/server/data'), { recursive: true });
      writeFileSync(join(dir, 'src/server/data/archivePlayer.test.ts'), "import './doesNotExist';\n");
      const broken = resolveBackendFrontendInputs(dir);
      expect(broken.complete).toBe(false);
      expect(affectsBackendTest('src/server/data/standingCompetition.ts', broken)).toBe(true);

      // Dynamic non-literal import
      writeFileSync(join(dir, 'src/server/data/archivePlayer.test.ts'), 'export const load = (p: string) => import(p);\n');
      const dynamic = resolveBackendFrontendInputs(dir);
      expect(dynamic.complete).toBe(false);
      expect(affectsBackendTest('src/server/data/standingCompetition.ts', dynamic)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('marks workflow and release control files as control-plane paths', () => {
    expect(isControlPlanePath('.github/workflows/ci.yml')).toBe(true);
    expect(isControlPlanePath('scripts/ci-plan.mjs')).toBe(true);
    expect(isControlPlanePath('scripts/production-policy.mjs')).toBe(true);
    expect(isControlPlanePath('scripts/production-release.mjs')).toBe(true);
    expect(isControlPlanePath('src/components/SiteNav.tsx')).toBe(false);
  });
});

describe('production service pre-selection', () => {
  it('selects only services whose cumulative diff changed', async () => {
    const api = makeLedgerApi();
    const diff = vi.fn(() => ['src/components/SiteNav.tsx']);
    const result = await selectProductionServices({ api, env: baseMainEnv, diff });
    expect(result.services).toEqual(['frontend']);
    // Shared baseSha diffs once across all three services.
    expect(diff).toHaveBeenCalledTimes(1);
  });

  it('returns an empty matrix for docs-only main pushes', async () => {
    const api = makeLedgerApi();
    const result = await selectProductionServices({ api, env: baseMainEnv, diff: () => ['README.md', 'docs/CURRENT_STATE.md'] });
    expect(result.services).toEqual([]);
  });

  it('returns an empty matrix when main has already moved ahead', async () => {
    const api = makeLedgerApi({ currentMain: parentSha });
    const result = await selectProductionServices({ api, env: baseMainEnv, diff: () => ['src/app/page.tsx'] });
    expect(result.services).toEqual([]);
    expect(result.reasons.frontend).toBe('stale-main');
  });

  it('fails open into locked production jobs on in_progress, unresolved, bootstrap, inactive, or API errors', async () => {
    const api = makeLedgerApi({
      bases: { reader: parentSha, ingester: null, frontend: new Error('HTTP 502') },
      statusByService: { reader: 'in_progress' },
    });
    const result = await selectProductionServices({ api, env: baseMainEnv, diff: () => ['README.md'] });
    expect(result.services).toEqual(['reader', 'ingester', 'frontend']);
    expect(result.reasons).toEqual({
      reader: 'fallback-ledger-check',
      ingester: 'bootstrap-or-recovery',
      frontend: 'fallback-ledger-check',
    });
  });

  it('fails open for a service with an inactive recovery ledger even on docs-only diff', async () => {
    const api = makeLedgerApi({ statusByService: { reader: 'inactive' } });
    const result = await selectProductionServices({ api, env: baseMainEnv, diff: () => ['README.md'] });
    expect(result.services).toEqual(['reader']);
    expect(result.reasons.reader).toBe('bootstrap-or-recovery');
  });

  it('selects only the manually requested service on workflow_dispatch', async () => {
    const api = makeLedgerApi();
    const env = { ...baseMainEnv, GITHUB_EVENT_NAME: 'workflow_dispatch', RELEASE_SELECTION: 'reader' };
    const result = await selectProductionServices({ api, env, diff: () => [] });
    expect(result.services).toEqual(['reader']);
  });

  it('returns empty for non-main or pull_request contexts without hitting the API', async () => {
    const api = makeLedgerApi();
    const result = await selectProductionServices({
      api,
      env: { ...baseMainEnv, GITHUB_EVENT_NAME: 'pull_request' },
    });
    expect(result.services).toEqual([]);
    expect(api).not.toHaveBeenCalled();
  });
});

describe('verified PR tree reuse on push: main', () => {
  const now = () => Date.parse('2026-12-07T06:41:00Z');
  const revParse = (rev: string) => rev === 'HEAD^1' ? parentSha : treeSha;

  it('reuses a verified exact-tree PR run when all checks and step proofs match', async () => {
    const api = makeLedgerApi({
      pulls: [makePr()],
      runs: [makePrRun()],
      jobs: [makePrTestJob(makeSuccessSteps(FRONTEND_VERIFIED_STEPS))],
    });
    const plan = await planCI({
      api,
      env: baseMainEnv,
      diffHead: () => ['src/components/SiteNav.tsx'],
      diffRange: () => ['src/components/SiteNav.tsx'],
      revParse,
      now,
    });
    expect(plan).toMatchObject({
      runFrontend: false,
      runBackend: false,
      services: ['frontend'],
      reason: 'verified-pr-tree',
      prNumber: 357,
      prRunId: 99,
    });
  });

  it('runs backend when a backend service must deploy (e.g. recovery) even if the PR only verified frontend', async () => {
    const api = makeLedgerApi({
      statusByService: { reader: 'inactive' },
      pulls: [makePr()],
      runs: [makePrRun()],
      jobs: [makePrTestJob(makeSuccessSteps(FRONTEND_VERIFIED_STEPS))],
    });
    const plan = await planCI({
      api,
      env: baseMainEnv,
      diffHead: () => ['src/components/SiteNav.tsx'],
      diffRange: () => ['src/components/SiteNav.tsx'],
      revParse,
      now,
    });
    expect(plan.runFrontend).toBe(false);
    expect(plan.runBackend).toBe(true);
    expect(plan.services).toEqual(['reader', 'frontend']);
    expect(plan.reason).toBe('verified-pr-tree-partial');
  });

  it.each([
    ['fork PR', { pulls: [makePr({ head: { sha: prHeadSha, repo: { full_name: 'attacker/ScoreArc' } } })] }, 'no-merged-pr'],
    ['mismatched base parent', { pulls: [makePr({ base: { ref: 'main', sha: otherTreeSha, repo: { full_name: 'mcasillas17/ScoreArc' } } })] }, 'no-merged-pr'],
    ['tree SHA mismatch', { pulls: [makePr()], prTree: otherTreeSha }, 'tree-mismatch'],
    ['PR behind main', { pulls: [makePr()], compare: { status: 'diverged', behind_by: 1 } }, 'pr-behind-main'],
    ['stale PR run (>24h)', { pulls: [makePr()], runs: [makePrRun({ updated_at: new Date(now() - MAX_PR_VERIFY_AGE_MS - 1000).toISOString() })] }, 'no-recent-green-pr-run'],
    ['non-ci workflow run', { pulls: [makePr()], runs: [makePrRun({ path: '.github/workflows/other.yml' })] }, 'no-recent-green-pr-run'],
    ['failed PR run', { pulls: [makePr()], runs: [makePrRun({ conclusion: 'failure' })] }, 'no-recent-green-pr-run'],
    ['duplicate PR test job', { pulls: [makePr()], runs: [makePrRun()], jobs: [makePrTestJob([]), makePrTestJob([])] }, 'missing-unique-pr-test-job'],
    ['no associated merged PR (direct push)', { pulls: [] }, 'no-merged-pr'],
  ])('fails closed to full CI on %s', async (_label, overrides, expectedSuffix) => {
    const api = makeLedgerApi(overrides);
    const plan = await planCI({
      api,
      env: baseMainEnv,
      diffHead: () => ['src/components/SiteNav.tsx'],
      diffRange: () => ['src/components/SiteNav.tsx'],
      revParse,
      now,
    });
    expect(plan.runFrontend).toBe(true);
    expect(plan.runBackend).toBe(true);
    expect(plan.reason).toBe(`main-full-${expectedSuffix}`);
  });

  it('never reuses PR CI when a control-plane file changed', async () => {
    const api = makeLedgerApi({
      pulls: [makePr()],
      runs: [makePrRun()],
      jobs: [makePrTestJob(makeSuccessSteps([...FRONTEND_VERIFIED_STEPS, ...BACKEND_VERIFIED_STEPS]))],
    });
    const verification = await findVerifiedPullRequestVerification({
      api,
      env: baseMainEnv,
      diffHead: () => ['.github/workflows/ci.yml'],
      revParse,
      now,
    });
    expect(verification.verified).toBe(false);
    expect(verification.reason).toBe('control-plane-changed');
  });

  it('always runs full CI on workflow_dispatch', async () => {
    const api = makeLedgerApi();
    const plan = await planCI({
      api,
      env: { ...baseMainEnv, GITHUB_EVENT_NAME: 'workflow_dispatch', RELEASE_SELECTION: 'frontend' },
      diffHead: () => ['README.md'],
      diffRange: () => ['README.md'],
      revParse,
      now,
    });
    expect(plan.runFrontend).toBe(true);
    expect(plan.runBackend).toBe(true);
    expect(plan.services).toEqual(['frontend']);
    expect(plan.reason).toBe('workflow-dispatch');
  });
});

describe('pull_request path filtering', () => {
  const prEnv = { ...baseMainEnv, GITHUB_EVENT_NAME: 'pull_request' };

  it('skips both suites on docs-only PRs', async () => {
    const plan = await planCI({ env: prEnv, diffHead: () => ['README.md', 'docs/CURRENT_STATE.md'] });
    expect(plan).toMatchObject({ runFrontend: false, runBackend: false, services: [], reason: 'pr-docs-or-non-code' });
  });

  it('runs only frontend on UI-only PRs', async () => {
    const plan = await planCI({ env: prEnv, diffHead: () => ['src/app/globals.css', 'src/components/SiteNav.tsx'] });
    expect(plan).toMatchObject({ runFrontend: true, runBackend: false, services: [], reason: 'pr-frontend-only' });
  });

  it('runs only backend on Go-only PRs', async () => {
    const plan = await planCI({ env: prEnv, diffHead: () => ['backend/go.mod', 'backend/go.sum'] });
    expect(plan).toMatchObject({ runFrontend: false, runBackend: true, services: [], reason: 'pr-backend-only' });
  });

  it('fails closed to full CI if PR git diff throws', async () => {
    const plan = await planCI({ env: prEnv, diffHead: () => { throw new Error('shallow'); } });
    expect(plan).toMatchObject({ runFrontend: true, runBackend: true, services: [], reason: 'pr-diff-error' });
  });

  it('writes outputs and summary end-to-end via the CLI against a real git PR merge commit', () => {
    const scriptPath = resolve('scripts/ci-plan.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'scorearc-ci-plan-cli-'));
    try {
      const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=ci@example.invalid', '-c', 'user.name=ci', ...args], { cwd: dir, encoding: 'utf8' });
      git('init', '-q', '-b', 'main');
      writeFileSync(join(dir, 'README.md'), 'init\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'base');
      git('checkout', '-q', '-b', 'pr');
      mkdirSync(join(dir, 'src/components'), { recursive: true });
      writeFileSync(join(dir, 'src/components/Banner.tsx'), 'export const x = 1;\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'ui change');
      git('checkout', '-q', 'main');
      git('merge', '-q', '--no-ff', '-m', 'merge pr', 'pr');

      const outFile = join(dir, 'output.txt');
      const summaryFile = join(dir, 'summary.md');
      const res = spawnSync(process.execPath, [scriptPath, 'plan'], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          NODE_ENV: 'test',
          PATH: process.env.PATH,
          GITHUB_EVENT_NAME: 'pull_request',
          GITHUB_REF: 'refs/pull/42/merge',
          GITHUB_REPOSITORY: 'mcasillas17/ScoreArc',
          GITHUB_OUTPUT: outFile,
          GITHUB_STEP_SUMMARY: summaryFile,
        },
      });
      expect(res.status).toBe(0);
      const out = readFileSync(outFile, 'utf8');
      expect(out).toContain('run_frontend=true\n');
      expect(out).toContain('run_backend=false\n');
      expect(out).toContain('services=[]\n');
      expect(out).toContain('reason=pr-frontend-only\n');
      expect(readFileSync(summaryFile, 'utf8')).toContain('pr-frontend-only');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('workflow and Dependabot configuration contracts', () => {
  it('keeps every verified step name in ci.yml synchronized with scripts/ci-plan.mjs', () => {
    const workflow = load(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
      jobs: { test: { steps: { name?: string }[] } };
    };
    const stepNames = workflow.jobs.test.steps.map(step => step.name).filter((name): name is string => Boolean(name));
    for (const required of [...FRONTEND_VERIFIED_STEPS, ...BACKEND_VERIFIED_STEPS]) {
      expect(stepNames.filter(name => name === required)).toHaveLength(1);
    }
    expect(stepsSucceeded(makeSuccessSteps(FRONTEND_VERIFIED_STEPS), FRONTEND_VERIFIED_STEPS)).toBe(true);
    expect(stepsSucceeded([...makeSuccessSteps(FRONTEND_VERIFIED_STEPS), { name: 'Test frontend', conclusion: 'success' }], FRONTEND_VERIFIED_STEPS)).toBe(false);
  });

  it('caches ESLint content hashes and reuses a pinned postgres:16-alpine image across migrations and Go tests', () => {
    const raw = readFileSync('.github/workflows/ci.yml', 'utf8');
    const workflow = load(raw) as {
      jobs: {
        test: {
          steps: { name?: string; uses?: string; if?: string; env?: Record<string, string>; with?: Record<string, string>; run?: string }[];
        };
      };
    };
    const steps = workflow.jobs.test.steps;

    const eslintCache = steps.find(step => step.uses?.startsWith('actions/cache@') && step.with?.path === '.eslintcache');
    expect(eslintCache).toBeDefined();
    expect(eslintCache?.if).toBe("steps.plan.outputs.run_frontend == 'true'");
    expect(eslintCache?.with?.key).toContain("hashFiles('eslint.config.mjs', 'package-lock.json')");
    const lintStep = steps.find(step => step.name === 'Lint frontend');
    expect(lintStep?.run).toContain('npm run lint -- --cache --cache-strategy content');

    const startPg = steps.find(step => step.name === 'Start Postgres for migration checks');
    expect(startPg?.env?.POSTGRES_IMAGE).toMatch(/^postgres:16-alpine@sha256:[a-f0-9]{64}$/);
    expect(startPg?.run).toContain('docker tag');
    expect(startPg?.run).toContain('postgres:16-alpine');
    expect(startPg?.run).toContain('--tmpfs /var/lib/postgresql/data:rw');
    expect(startPg?.run).toContain('fsync=off');

    // Run migration apply + rollback and stop the migration container before Go tests
    // so rollback failures fail fast and Postgres does not sit idle during go test.
    const indexOf = (name: string) => steps.findIndex(step => step.name === name);
    expect(indexOf('Start Postgres for migration checks')).toBeLessThan(indexOf('Apply database migrations'));
    expect(indexOf('Apply database migrations')).toBeLessThan(indexOf('Verify database migration rollback'));
    expect(indexOf('Verify database migration rollback')).toBeLessThan(indexOf('Stop migration Postgres'));
    expect(indexOf('Stop migration Postgres')).toBeLessThan(indexOf('Test Go backend'));
  });

  it('groups Dependabot updates monthly with a 7-day cooldown across all 5 ecosystems', () => {
    const config = load(readFileSync('.github/dependabot.yml', 'utf8')) as {
      version: number;
      updates: {
        'package-ecosystem': string;
        directory: string;
        schedule: { interval: string };
        cooldown?: { 'default-days': number };
        'open-pull-requests-limit'?: number;
        groups?: Record<string, { patterns: string[] }>;
      }[];
    };
    expect(config.version).toBe(2);
    expect(config.updates.map(entry => `${entry['package-ecosystem']}:${entry.directory}`)).toEqual([
      'npm:/',
      'gomod:/backend',
      'docker:/backend/ingester',
      'docker:/backend/reader',
      'github-actions:/',
    ]);
    for (const entry of config.updates) {
      expect(entry.schedule.interval).toBe('monthly');
      expect(entry.cooldown?.['default-days']).toBe(7);
      expect(entry['open-pull-requests-limit']).toBeLessThanOrEqual(2);
      const groupValues = Object.values(entry.groups ?? {});
      expect(groupValues).toHaveLength(1);
      expect(groupValues[0].patterns).toEqual(['*']);
    }
  });
});
