import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertSha, planRelease, repository, services } from './production-policy.mjs';
import { changedPaths, deployedBase, githubClient, paginate } from './production-release.mjs';

export const MAX_PR_VERIFY_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export const FRONTEND_VERIFIED_STEPS = [
  'Verify generated competition registry',
  'Verify generated team crosswalk',
  'Test frontend',
  'Typecheck frontend',
  'Lint frontend',
  'Build frontend',
];

export const BACKEND_VERIFIED_STEPS = [
  'Apply database migrations',
  'Test Go backend',
  'Vet Go backend',
  'Verify database migration rollback',
];

const FRONTEND_BACKEND_INPUTS = new Set([
  'backend/reader/openapi.yaml',
  'backend/ingester/fly.toml',
  'backend/reader/fly.toml',
  'backend/ingester/Dockerfile',
  'backend/reader/Dockerfile',
  'backend/shared/source/testdata/world-cup-2002.json',
]);

const BACKEND_ROOT_INPUTS = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
]);

const ARCHIVE_REPLAY_ENTRY = 'src/server/data/archivePlayer.test.ts';
const LOCAL_EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '.json'];

/**
 * Strips JS/TS comments while preserving quoted string literals so URLs like
 * `https://...` inside strings are untouched.
 * @param {string} source
 */
function stripJsComments(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "'" || ch === '"' || ch === '`') {
      out += ch;
      i++;
      while (i < source.length) {
        const cur = source[i];
        out += cur;
        i++;
        if (cur === '\\' && i < source.length) {
          out += source[i];
          i++;
          continue;
        }
        if (cur === ch) break;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** @param {string} rootDir @param {string} fromFile @param {string} specifier */
function resolveLocalSpecifier(rootDir, fromFile, specifier) {
  let base;
  if (specifier.startsWith('@/')) {
    base = join(rootDir, 'src', specifier.slice(2));
  } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    base = resolve(dirname(join(rootDir, fromFile)), specifier);
  } else {
    return { local: false, resolved: null };
  }
  const candidates = [
    ...LOCAL_EXTENSIONS.map(ext => `${base}${ext}`),
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
    join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      const rel = relative(rootDir, candidate).replace(/\\/g, '/');
      if (!rel.startsWith('..')) return { local: true, resolved: rel };
    }
  }
  return { local: true, resolved: null };
}

const IMPORT_SPECIFIER_RE = /(?:(?:import|export)\s+(?:type\s+)?(?:[^'"\n;]*?\s+from\s+)?|\bimport\s*\(\s*|new\s+URL\s*\(\s*)['"]([^'"]+)['"]/g;
const NON_LITERAL_DYNAMIC_IMPORT_RE = /(?<![.\w$])import\s*\(\s*(?!['"])/;

/**
 * Walks the transitive local dependency graph of the website Vitest case invoked
 * by `TestWorldCup2002ArchiveReader/website_slug`. Returns `complete: false` if
 * any file cannot be read, any local specifier fails to resolve, or a non-literal
 * dynamic `import(expr)` appears, allowing callers to fail closed.
 * @param {string} [rootDir]
 * @returns {{ paths: Set<string>, complete: boolean }}
 */
export function resolveBackendFrontendInputs(rootDir = process.cwd()) {
  const root = resolve(rootDir);
  /** @type {Set<string>} */
  const paths = new Set();
  const entryAbs = join(root, ARCHIVE_REPLAY_ENTRY);
  if (!existsSync(entryAbs) || !statSync(entryAbs).isFile()) {
    return { paths, complete: false };
  }

  let complete = true;
  const queue = [ARCHIVE_REPLAY_ENTRY];
  while (queue.length > 0) {
    const rel = queue.shift();
    if (!rel || paths.has(rel)) continue;
    paths.add(rel);
    if (rel.endsWith('.json')) continue;

    let content;
    try {
      content = readFileSync(join(root, rel), 'utf8');
    } catch {
      complete = false;
      continue;
    }

    const stripped = stripJsComments(content);
    if (NON_LITERAL_DYNAMIC_IMPORT_RE.test(stripped)) {
      complete = false;
    }

    for (const match of stripped.matchAll(IMPORT_SPECIFIER_RE)) {
      const specifier = match[1];
      if (!specifier) continue;
      // Ignore `new URL('https://...')` or relative URLs that are not file imports
      // unless paired with `import.meta.url`.
      if (match[0].startsWith('new') && !stripped.slice(match.index, match.index + match[0].length + 40).includes('import.meta.url')) {
        continue;
      }
      const { local, resolved } = resolveLocalSpecifier(root, rel, specifier);
      if (!local) continue;
      if (!resolved) {
        complete = false;
        continue;
      }
      if (!paths.has(resolved)) queue.push(resolved);
    }
  }

  return { paths, complete };
}

/** @type {string | null} */
let cachedInputsRoot = null;
/** @type {{ paths: Set<string>, complete: boolean } | null} */
let cachedBackendFrontendInputs = null;

function defaultBackendFrontendInputs() {
  const cwd = process.cwd();
  if (cachedBackendFrontendInputs === null || cachedInputsRoot !== cwd) {
    cachedInputsRoot = cwd;
    cachedBackendFrontendInputs = resolveBackendFrontendInputs(cwd);
  }
  return cachedBackendFrontendInputs;
}

/** @param {string} path */
export function isDocsOrNonCodePath(path) {
  return /\.md$/i.test(path) ||
    path.startsWith('docs/') ||
    path === '.github/dependabot.yml' ||
    path === '.github/copilot-instructions.md';
}

/** @param {string} path */
export function isControlPlanePath(path) {
  return path === '.github/workflows/ci.yml' ||
    path === 'scripts/ci-plan.mjs' ||
    path.startsWith('scripts/production-');
}

/**
 * Returns true if changing `path` can affect the frontend CI suite (exports,
 * Vitest including scripts/workflow/policy tests, typecheck, ESLint, Next build).
 * Unknown top-level files fail closed (true).
 * @param {string} path
 */
export function affectsFrontendTest(path) {
  if (isDocsOrNonCodePath(path)) return false;
  if (path.startsWith('.github/workflows/') || path.startsWith('scripts/') ||
      path.startsWith('infra/alert-receiver/')) {
    return true;
  }
  if (path.startsWith('backend/config/') || FRONTEND_BACKEND_INPUTS.has(path)) {
    return true;
  }
  if (path.startsWith('backend/') || path.startsWith('infra/') || path.startsWith('.github/')) {
    return false;
  }
  return true;
}

/**
 * Returns true if changing `path` can affect the Go backend CI suite
 * (migrations up/down, `go test -race ./...`, `go vet ./...`, and the Go reader
 * website replay test `TestWorldCup2002ArchiveReader/website_slug`).
 * Fails closed when the archivePlayer replay graph cannot be resolved completely.
 * @param {string} path
 * @param {{ paths: Set<string>, complete: boolean }} [inputs]
 */
export function affectsBackendTest(path, inputs) {
  if (isDocsOrNonCodePath(path)) return false;
  if (path.startsWith('backend/') ||
      path === '.github/workflows/ci.yml' ||
      path === 'scripts/ci-plan.mjs' ||
      path.startsWith('infra/grafana/')) {
    return true;
  }
  if (BACKEND_ROOT_INPUTS.has(path) || /^vitest\.config\./.test(path)) {
    return true;
  }
  // Cross-language fixtures, contracts, and crosswalk directly read by Go tests.
  if (path === 'src/server/data/teamCrosswalk.json') return true;
  if (path.startsWith('src/server/data/__fixtures__/') && !/\.test\.[cm]?[jt]sx?$/.test(path)) {
    return true;
  }
  if (path.startsWith('src/server/data/contracts/') && path.endsWith('.json')) {
    return true;
  }
  const resolved = inputs && typeof inputs === 'object' && 'paths' in inputs
    ? inputs
    : defaultBackendFrontendInputs();
  if (resolved.paths.has(path)) return true;
  if (!resolved.complete && (
      path.startsWith('src/server/data/') ||
      path.startsWith('src/lib/') ||
      path.startsWith('src/i18n/'))) {
    return true;
  }
  return false;
}

/** @returns {string[]} */
export function headChangedPaths() {
  return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD', '--'], {
    encoding: 'utf8',
  }).split('\0').filter(Boolean);
}

/** @param {string} rev */
export function gitRevParse(rev) {
  return execFileSync('git', ['rev-parse', rev], { encoding: 'utf8' }).trim();
}

/**
 * Checks whether every required step name appears exactly once with conclusion
 * `success` in the job's step list.
 * @param {{name?: string, conclusion?: string | null}[] | undefined} steps
 * @param {string[]} required
 */
export function stepsSucceeded(steps, required) {
  if (!Array.isArray(steps)) return false;
  return required.every(name => {
    const matches = steps.filter(step => step?.name === name);
    return matches.length === 1 && matches[0].conclusion === 'success';
  });
}

/**
 * Selects the subset of production services that may need to run in the
 * `production` matrix. Strictly fail-open: any service whose latest deployment
 * ledger entry is not a verified `success` ancestor with zero affected changed
 * paths (including empty/bootstrap, `inactive`, `in_progress`, `failure`,
 * unrecognized ledger, or API/diff error) is INCLUDED so the locked
 * `production` job runs its authoritative `prepare` check under `deploy-<service>`.
 *
 * @param {{
 *   api: ReturnType<typeof githubClient>,
 *   env: Record<string, string | undefined>,
 *   diff?: (base: string, sha: string) => string[],
 * }} options
 */
export async function selectProductionServices({ api, env, diff = changedPaths }) {
  const isMainRelease = env.GITHUB_REPOSITORY === repository &&
    env.GITHUB_REF === 'refs/heads/main' &&
    ['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME ?? '');
  if (!isMainRelease) {
    return { services: [], reasons: {} };
  }

  const sha = env.GITHUB_SHA ?? '';
  assertSha(sha);
  const manual = env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    ? (env.RELEASE_SELECTION || 'changed')
    : 'changed';

  let mainSha;
  try {
    const branch = await api('git/ref/heads/main');
    mainSha = branch?.object?.sha;
    assertSha(mainSha);
  } catch {
    return {
      services: [...services],
      reasons: Object.fromEntries(services.map(service => [service, 'fallback-main-ref-error'])),
    };
  }

  if (sha !== mainSha) {
    return {
      services: [],
      reasons: Object.fromEntries(services.map(service => [service, 'stale-main'])),
    };
  }

  if (manual !== 'changed') {
    if (manual === 'all') {
      return {
        services: [...services],
        reasons: Object.fromEntries(services.map(service => [service, 'manual-redeploy'])),
      };
    }
    if (services.includes(manual)) {
      return {
        services: [manual],
        reasons: Object.fromEntries(services.map(service => [
          service, service === manual ? 'manual-redeploy' : 'not-selected',
        ])),
      };
    }
    return {
      services: [...services],
      reasons: Object.fromEntries(services.map(service => [service, 'fallback-unknown-selection'])),
    };
  }

  /** @type {string[]} */
  const selected = [];
  /** @type {Record<string, string>} */
  const reasons = {};
  /** @type {Map<string, string[]>} */
  const diffCache = new Map();

  for (const service of services) {
    let baseSha;
    try {
      baseSha = await deployedBase(api, service);
    } catch {
      selected.push(service);
      reasons[service] = 'fallback-ledger-check';
      continue;
    }
    if (baseSha === null) {
      selected.push(service);
      reasons[service] = 'bootstrap-or-recovery';
      continue;
    }
    try {
      let paths = diffCache.get(baseSha);
      if (paths === undefined) {
        paths = diff(baseSha, sha);
        diffCache.set(baseSha, paths);
      }
      const plan = planRelease({ service, sha, mainSha, baseSha, paths, manual: 'changed' });
      reasons[service] = plan.reason;
      if (plan.deploy) selected.push(service);
    } catch {
      selected.push(service);
      reasons[service] = 'fallback-diff-error';
    }
  }

  return { services: selected, reasons };
}

/**
 * Verifies whether a `push` to `main` is bit-for-bit tree-identical to a
 * same-repository merged PR whose `CI` `pull_request` run recently succeeded
 * against `HEAD^1`. Strictly fail-closed: any mismatch, fork PR, control-plane
 * edit, stale run, or API error returns `verified: false`.
 *
 * @param {{
 *   api: ReturnType<typeof githubClient>,
 *   env: Record<string, string | undefined>,
 *   diffHead?: () => string[],
 *   revParse?: (rev: string) => string,
 *   now?: () => number,
 * }} options
 */
export async function findVerifiedPullRequestVerification({
  api,
  env,
  diffHead = headChangedPaths,
  revParse = gitRevParse,
  now = Date.now,
}) {
  const unverified = (reason, paths = []) => ({
    verified: false,
    frontendVerified: false,
    backendVerified: false,
    paths,
    reason,
  });

  if (env.GITHUB_EVENT_NAME !== 'push' ||
      env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_REPOSITORY !== repository) {
    return unverified('not-main-push');
  }

  let sha;
  let parentSha;
  let mainTreeSha;
  let paths;
  try {
    sha = env.GITHUB_SHA ?? '';
    assertSha(sha);
    parentSha = revParse('HEAD^1');
    mainTreeSha = revParse('HEAD^{tree}');
    assertSha(parentSha);
    assertSha(mainTreeSha);
    paths = diffHead();
  } catch {
    return unverified('git-metadata-unavailable');
  }

  if (paths.some(isControlPlanePath)) {
    return unverified('control-plane-changed', paths);
  }

  try {
    const pulls = await api(`commits/${sha}/pulls?per_page=10`);
    if (!Array.isArray(pulls)) return unverified('invalid-pulls-response', paths);

    const pr = pulls.find(candidate =>
      candidate?.base?.ref === 'main' &&
      candidate?.base?.sha === parentSha &&
      candidate?.base?.repo?.full_name === repository &&
      candidate?.head?.repo?.full_name === repository &&
      typeof candidate?.merged_at === 'string' && candidate.merged_at.length > 0 &&
      candidate?.merge_commit_sha === sha &&
      /^[0-9a-f]{40}$/.test(candidate?.head?.sha ?? ''),
    );
    if (!pr) return unverified('no-merged-pr', paths);

    const prHeadSha = pr.head.sha;
    const prCommit = await api(`git/commits/${prHeadSha}`);
    if (prCommit?.tree?.sha !== mainTreeSha) {
      return unverified('tree-mismatch', paths);
    }

    const comparison = await api(`compare/${parentSha}...${prHeadSha}`);
    if (comparison?.behind_by !== 0 || !['ahead', 'identical'].includes(comparison?.status)) {
      return unverified('pr-behind-main', paths);
    }

    const runsData = await api(
      `actions/workflows/ci.yml/runs?head_sha=${prHeadSha}&event=pull_request&status=completed&per_page=10`,
    );
    const runs = runsData?.workflow_runs;
    if (!Array.isArray(runs)) return unverified('invalid-runs-response', paths);

    const currentTime = now();
    const run = runs.find(candidate => {
      if (candidate?.event !== 'pull_request' ||
          candidate?.path !== '.github/workflows/ci.yml' ||
          candidate?.head_sha !== prHeadSha ||
          candidate?.repository?.full_name !== repository ||
          candidate?.head_repository?.full_name !== repository ||
          candidate?.status !== 'completed' ||
          candidate?.conclusion !== 'success' ||
          !Number.isSafeInteger(candidate?.id) ||
          !Number.isSafeInteger(candidate?.run_attempt) ||
          candidate.run_attempt < 1) {
        return false;
      }
      const updatedMs = Date.parse(candidate.updated_at ?? '');
      if (!Number.isFinite(updatedMs)) return false;
      const ageMs = currentTime - updatedMs;
      return ageMs <= MAX_PR_VERIFY_AGE_MS && ageMs >= -MAX_CLOCK_SKEW_MS;
    });
    if (!run) return unverified('no-recent-green-pr-run', paths);

    const jobs = await paginate(api, `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, 'jobs');
    const testJobs = jobs.filter(job => job?.name === 'test');
    if (testJobs.length !== 1) return unverified('missing-unique-pr-test-job', paths);

    const testJob = testJobs[0];
    if (testJob.run_id !== run.id ||
        testJob.run_attempt !== run.run_attempt ||
        testJob.head_sha !== prHeadSha ||
        testJob.status !== 'completed' ||
        testJob.conclusion !== 'success') {
      return unverified('pr-test-job-not-verified', paths);
    }

    return {
      verified: true,
      frontendVerified: stepsSucceeded(testJob.steps, FRONTEND_VERIFIED_STEPS),
      backendVerified: stepsSucceeded(testJob.steps, BACKEND_VERIFIED_STEPS),
      paths,
      prNumber: pr.number,
      prRunId: run.id,
      prHeadSha,
      reason: 'verified-pr-tree',
    };
  } catch {
    return unverified('verification-error', paths);
  }
}

/**
 * Computes the complete CI execution plan for `test`: whether frontend checks
 * must run, whether backend checks must run, and which production services
 * should be launched if `test` succeeds on `main`.
 *
 * @param {{
 *   api?: ReturnType<typeof githubClient> | null,
 *   env: Record<string, string | undefined>,
 *   diffHead?: () => string[],
 *   diffRange?: (base: string, sha: string) => string[],
 *   revParse?: (rev: string) => string,
 *   now?: () => number,
 * }} options
 */
export async function planCI({
  api = null,
  env,
  diffHead = headChangedPaths,
  diffRange = changedPaths,
  revParse = gitRevParse,
  now = Date.now,
}) {
  const eventName = env.GITHUB_EVENT_NAME ?? '';

  if (eventName === 'workflow_dispatch') {
    const selection = api
      ? await selectProductionServices({ api, env, diff: diffRange })
      : { services: [], reasons: {} };
    return {
      runFrontend: true,
      runBackend: true,
      services: selection.services,
      serviceReasons: selection.reasons,
      reason: 'workflow-dispatch',
    };
  }

  if (eventName === 'pull_request') {
    let paths;
    try {
      paths = diffHead();
    } catch {
      return {
        runFrontend: true,
        runBackend: true,
        services: [],
        serviceReasons: {},
        reason: 'pr-diff-error',
      };
    }
    const runFrontend = paths.some(affectsFrontendTest);
    const runBackend = paths.some(affectsBackendTest);
    const reason = runFrontend && runBackend ? 'pr-both'
      : runFrontend ? 'pr-frontend-only'
        : runBackend ? 'pr-backend-only'
          : 'pr-docs-or-non-code';
    return {
      runFrontend,
      runBackend,
      services: [],
      serviceReasons: {},
      reason,
    };
  }

  if (eventName === 'push' && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REPOSITORY === repository) {
    const selection = api
      ? await selectProductionServices({ api, env, diff: diffRange })
      : { services: [...services], reasons: Object.fromEntries(services.map(s => [s, 'fallback-no-api'])) };

    const prVerification = api
      ? await findVerifiedPullRequestVerification({ api, env, diffHead, revParse, now })
      : { verified: false, frontendVerified: false, backendVerified: false, paths: [], reason: 'no-api' };

    if (prVerification.verified) {
      const needsFrontend = prVerification.paths.some(affectsFrontendTest) ||
        selection.services.includes('frontend');
      const needsBackend = prVerification.paths.some(affectsBackendTest) ||
        selection.services.includes('reader') ||
        selection.services.includes('ingester');
      const runFrontend = needsFrontend && !prVerification.frontendVerified;
      const runBackend = needsBackend && !prVerification.backendVerified;
      return {
        runFrontend,
        runBackend,
        services: selection.services,
        serviceReasons: selection.reasons,
        reason: !runFrontend && !runBackend ? 'verified-pr-tree' : 'verified-pr-tree-partial',
        prNumber: prVerification.prNumber,
        prRunId: prVerification.prRunId,
      };
    }

    return {
      runFrontend: true,
      runBackend: true,
      services: selection.services,
      serviceReasons: selection.reasons,
      reason: `main-full-${prVerification.reason}`,
    };
  }

  return {
    runFrontend: true,
    runBackend: true,
    services: [],
    serviceReasons: {},
    reason: 'default-full',
  };
}

/** @param {Record<string, string | number | boolean>} values */
function writeOutputs(values) {
  if (!process.env.GITHUB_OUTPUT) return;
  for (const [key, value] of Object.entries(values)) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
  }
}

/** @param {string} markdown */
function writeSummary(markdown) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
}

async function main() {
  const env = process.env;
  const command = process.argv[2];
  const api = env.GH_TOKEN ? githubClient(env.GH_TOKEN) : null;

  if (command === 'select-services') {
    const isMainRelease = env.GITHUB_REPOSITORY === repository &&
      env.GITHUB_REF === 'refs/heads/main' &&
      ['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME ?? '');
    const selection = !isMainRelease
      ? { services: [], reasons: {} }
      : api
        ? await selectProductionServices({ api, env })
        : { services: [...services], reasons: {} };
    writeOutputs({ services: JSON.stringify(selection.services) });
    return;
  }

  if (command !== 'plan') {
    throw new Error('Expected plan or select-services');
  }

  const plan = await planCI({ api, env });
  writeOutputs({
    run_frontend: plan.runFrontend,
    run_backend: plan.runBackend,
    services: JSON.stringify(plan.services),
    reason: plan.reason,
  });

  const targetSummary = plan.services.length > 0 ? plan.services.join(', ') : 'none';
  const prNote = plan.prNumber ? ` (reused PR #${plan.prNumber} run ${plan.prRunId})` : '';
  writeSummary(
    `### CI plan\n\n` +
    `- Decision: \`${plan.reason}\`${prNote}\n` +
    `- Frontend checks: \`${plan.runFrontend}\`\n` +
    `- Backend checks: \`${plan.runBackend}\`\n` +
    `- Production targets: \`${targetSummary}\`\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
