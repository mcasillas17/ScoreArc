import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { changedPaths, deployedBase, deploymentRequest, flyMachineList, githubClient, ingesterVerification, paginate, validateVercel, confirmVercelPublication, promoteVercelPublication, verifyIngesterMachines, warmPlayerIndexes, warmPublishedPlayerIndexes } from './production-release.mjs';
import { previewBuildRequired } from './production-preview.mjs';

const sha = 'a'.repeat(40);
const actionsCreator = { id: 41898282, login: 'github-actions[bot]', type: 'Bot' };
const release = {
  id: 10, sha, task: 'scorearc-release', environment: 'production-reader',
  payload: { version: 1, service: 'reader' }, performed_via_github_app: { id: 15368 },
  creator: actionsCreator,
};

describe('actual deployment ledger', () => {
  it('uses only the newest managed actual success, not an environment job success', async () => {
    const api = vi.fn(async (path: string) => path.includes('/statuses')
      ? [{ state: 'success', creator: actionsCreator }] : [release]);
    expect(await deployedBase(api, 'reader')).toBe(sha);
    expect(api.mock.calls[0][0]).toContain('task=scorearc-release');
    expect(api.mock.calls[0][0]).toContain('environment=production-reader');
  });
  it.each(['failure', 'pending', 'in_progress', 'error'])('blocks after %s (remote effects may still be running)', async state => {
    const api = vi.fn(async (path: string) => path.includes('/statuses') ? [{ state }] : [release]);
    await expect(deployedBase(api, 'reader')).rejects.toThrow('reconcile');
  });
  it('permits recovery only after explicit operator acknowledgement, still requiring full CI', async () => {
    const api = vi.fn(async (path: string) => path.includes('/statuses') ? [{ state: 'inactive' }] : [release]);
    expect(await deployedBase(api, 'reader')).toBeNull();
  });
  it('bounds ledger reads and does not require a nonexistent legacy test commit status', async () => {
    const api = vi.fn(async (path: string) => path.includes('/statuses') ? [{ state: 'success', creator: actionsCreator }] : [release]);
    await deployedBase(api, 'reader');
    expect(api.mock.calls[0][0]).toContain('per_page=1');
    expect(deploymentRequest('reader', sha, 42, 1)).toMatchObject({
      ref: sha, auto_merge: false, required_contexts: [],
      payload: { runId: 42, runAttempt: 1 },
    });
  });
  it('bootstraps only when the ledger is genuinely empty', async () => {
    expect(await deployedBase(vi.fn(async () => []), 'reader')).toBeNull();
    await expect(deployedBase(vi.fn(async () => { throw new Error('HTTP 403'); }), 'reader')).rejects.toThrow('403');
  });
  it('rejects malformed ledger identities and statuses', async () => {
    await expect(deployedBase(vi.fn(async () => [{ ...release, performed_via_github_app: null, creator: null }]), 'reader')).rejects.toThrow();
    const api = vi.fn(async (path: string) => path.includes('/statuses') ? {} : [release]);
    await expect(deployedBase(api, 'reader')).rejects.toThrow();
  });
  it('paginates rather than silently dropping releases/jobs beyond the first page', async () => {
    const firstPage = Array.from({ length: 100 }, (_, id) => ({ id }));
    const api = vi.fn(async (path: string) => ({ jobs: path.endsWith('page=1') ? firstPage : [{ id: 100 }] }));
    expect(await paginate(api, 'actions/runs/42/attempts/1/jobs', 'jobs')).toHaveLength(101);
  });
  it('never turns an API failure into an empty release history', async () => {
    const api = githubClient('test-token', vi.fn(async () => new Response('{}', { status: 403 })));
    await expect(api('deployments')).rejects.toThrow('HTTP 403');
    expect(() => githubClient('')).toThrow('GH_TOKEN');
  });
  it.each([null, undefined])('recognizes real Actions deployment records with %s optional app metadata', async app => {
    const api = vi.fn(async (path: string) => path.includes('/statuses')
      ? [{ state: 'success', creator: actionsCreator }]
      : [{ ...release, performed_via_github_app: app }]);
    await expect(deployedBase(api, 'reader')).resolves.toBe(sha);
    expect(api).toHaveBeenCalledTimes(2);
  });
  it.each([
    null, { ...actionsCreator, id: 1 }, { ...actionsCreator, login: 'other-bot' },
    { ...actionsCreator, type: 'User' },
  ])('rejects a non-Actions ledger creator even if the app ID is supplied: %j', async creator => {
    const api = vi.fn(async (path: string) => path.includes('/statuses')
      ? [{ state: 'success', creator: actionsCreator }] : [{ ...release, creator }]);
    await expect(deployedBase(api, 'reader')).rejects.toThrow('Unrecognized');
    expect(api).toHaveBeenCalledTimes(1);
  });
  it('rejects conflicting app identity rather than ignoring it', async () => {
    const api = vi.fn(async () => [{ ...release, performed_via_github_app: { id: 1 } }]);
    await expect(deployedBase(api, 'reader')).rejects.toThrow('Unrecognized');
  });
  it('never accepts a manually authored success as provider publication proof', async () => {
    const api = vi.fn(async (path: string) => path.includes('/statuses')
      ? [{ state: 'success', creator: { id: 1, login: 'operator', type: 'User' } }] : [release]);
    await expect(deployedBase(api, 'reader')).rejects.toThrow('Unrecognized');
  });
  it('retains unresolved and operator-inactive semantics for real Actions records', async () => {
    for (const state of ['failure', 'pending', 'in_progress', 'error']) {
      const api = vi.fn(async (path: string) => path.includes('/statuses') ? [{ state, creator: actionsCreator }]
        : [{ ...release, performed_via_github_app: null }]);
      await expect(deployedBase(api, 'reader')).rejects.toThrow('unresolved');
    }
    const api = vi.fn(async (path: string) => path.includes('/statuses')
      ? [{ state: 'inactive', creator: { id: 1, login: 'operator', type: 'User' } }]
      : [{ ...release, performed_via_github_app: null }]);
    await expect(deployedBase(api, 'reader')).resolves.toBeNull();
  });
});

describe('immutable git range', () => {
  let directory: string | undefined;
  afterEach(() => {
    vi.unstubAllEnvs();
    if (directory) rmSync(directory, { recursive: true, force: true });
  });
  it('covers multi-commit pushes, deletions and both sides of a rename', () => {
    directory = mkdtempSync(join(tmpdir(), 'scorearc-release-test-'));
    vi.stubEnv('GIT_DIR', join(directory, '.git'));
    vi.stubEnv('GIT_WORK_TREE', directory);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
    git('init', '--quiet');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'Release test');
    mkdirSync(join(directory, 'backend/reader'), { recursive: true });
    writeFileSync(join(directory, 'backend/reader/old.go'), 'before');
    git('add', '.'); git('commit', '--quiet', '-m', 'base');
    const base = git('rev-parse', 'HEAD');
    mkdirSync(join(directory, 'backend/ingester'), { recursive: true });
    renameSync(join(directory, 'backend/reader/old.go'), join(directory, 'backend/ingester/new.go'));
    git('add', '.'); git('commit', '--quiet', '-m', 'service change');
    writeFileSync(join(directory, 'README.md'), 'docs-only tip');
    git('add', '.'); git('commit', '--quiet', '-m', 'docs');
    const tip = git('rev-parse', 'HEAD');
    expect(changedPaths(base, tip).sort()).toEqual(['README.md', 'backend/ingester/new.go', 'backend/reader/old.go']);
    expect(() => changedPaths(tip, base)).toThrow();
    expect(() => changedPaths('main', tip)).toThrow();
  });
});

describe('credential and Vercel boundaries', () => {
  const env = {
    VERCEL_TOKEN: 'test', VERCEL_PROJECT_ID: 'prj_test', VERCEL_ORG_ID: 'team_test',
    GITHUB_SHA: sha, GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1',
  };
  it('fails before network access if deployment credentials are missing', async () => {
    const fetcher = vi.fn();
    await expect(validateVercel({}, fetcher)).rejects.toThrow('no deployment occurred');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('fails closed on inaccessible Vercel settings', async () => {
    await expect(validateVercel({
      VERCEL_TOKEN: 'test', VERCEL_PROJECT_ID: 'prj_test', VERCEL_ORG_ID: 'team_test',
    }, vi.fn(async () => new Response('{}', { status: 403 })))).rejects.toThrow('HTTP 403');
  });
  it('confirms exact staged deployment and actual production domain after promotion', async () => {
    const deployment = {
      id: 'dpl_test', projectId: 'prj_test', readyState: 'READY', target: 'production',
      aliasAssigned: true, aliasError: null, meta: { scorearcCommitSha: sha, scorearcRunId: '42', scorearcRunAttempt: '1' },
    };
    const fetcher = vi.fn(async (url: string | URL | Request) => new Response(JSON.stringify(
      String(url).includes('/aliases/')
        ? { deploymentId: 'dpl_test', projectId: 'prj_test' } : deployment,
    )));
    await expect(confirmVercelPublication(env, 'https://test.vercel.app', fetcher)).resolves.toBeUndefined();
    for (const change of [{ aliasAssigned: false }, { readyState: 'QUEUED' }, { meta: { scorearcCommitSha: 'b'.repeat(40) } }]) {
      await expect(confirmVercelPublication(env, 'https://test.vercel.app',
        vi.fn(async () => new Response(JSON.stringify({ ...deployment, ...change }))), async () => {})).rejects.toThrow();
    }
  });
  it('does not label another deployment on the production domain a success', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => new Response(JSON.stringify(
      String(url).includes('/aliases/') ? { deploymentId: 'dpl_other', projectId: 'prj_test' } : {
        id: 'dpl_test', projectId: 'prj_test', readyState: 'READY', target: 'production',
        aliasAssigned: true, aliasError: null, meta: { scorearcCommitSha: sha, scorearcRunId: '42', scorearcRunAttempt: '1' },
      },
    )));
    await expect(confirmVercelPublication(env, 'https://test.vercel.app', fetcher, async () => {})).rejects.toThrow();
  });
  it('allows bounded alias propagation without releasing the service lock', async () => {
    let attempts = 0;
    const pause = vi.fn(async () => {});
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('/aliases/')) return new Response(JSON.stringify({ deploymentId: 'dpl_test', projectId: 'prj_test' }));
      attempts++;
      return new Response(JSON.stringify({
        id: 'dpl_test', projectId: 'prj_test', readyState: 'READY', target: 'production',
        aliasAssigned: attempts === 3, aliasError: null, meta: { scorearcCommitSha: sha, scorearcRunId: '42', scorearcRunAttempt: '1' },
      }));
    });
    await expect(confirmVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).resolves.toBeUndefined();
    expect(pause).toHaveBeenCalledTimes(2);
  });
});

describe('project-scoped Vercel promotion', () => {
  const env = {
    VERCEL_TOKEN: 'synthetic-project-token', VERCEL_PROJECT_ID: 'prj_test', VERCEL_ORG_ID: 'team_test',
    GITHUB_SHA: sha, GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1',
  };
  const project = { id: 'prj_test', accountId: 'team_test', autoAssignCustomDomains: false };
  const deployment = {
    id: 'dpl_test', projectId: 'prj_test', readyState: 'READY', target: 'production',
    aliasAssigned: true, aliasError: null,
    meta: { scorearcCommitSha: sha, scorearcRunId: '42', scorearcRunAttempt: '1' },
  };
  const job = { type: 'promote', toDeploymentId: 'dpl_test', requestedAt: 100, jobStatus: 'succeeded' };
  const pause = async () => {};
  function provider({
    status = 201, candidate = deployment, settings = project, jobs = [job],
    alias = { projectId: 'prj_test', deploymentId: 'dpl_test' },
  }: {
    status?: number; candidate?: Record<string, unknown>; settings?: typeof project;
    jobs?: typeof job[]; alias?: { projectId: string; deploymentId: string };
  } = {}) {
    let posted = false;
    let polls = 0;
    return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin !== 'https://api.vercel.com' || /\/(user|teams)(\/|$)/.test(url.pathname)) {
        return new Response('{}', { status: 403 });
      }
      if (init?.method === 'POST') {
        posted = true;
        return new Response(null, { status, headers: { Location: 'https://untrusted.invalid/do-not-follow' } });
      }
      if (url.pathname === '/v9/projects/prj_test') return Response.json({
        ...settings,
        lastAliasRequest: posted && url.searchParams.get('rollbackInfo') === 'true'
          ? jobs[Math.min(polls++, jobs.length - 1)] : null,
      });
      if (url.pathname === '/v13/deployments/test.vercel.app' || url.pathname === '/v13/deployments/dpl_test') {
        return Response.json(candidate);
      }
      if (url.pathname === '/v4/aliases/www.scorearc.futbol') return Response.json(alias);
      throw new Error(`Unexpected request: ${url.pathname}`);
    });
  }
  it('warms only the two current player indexes on the exact staged host, with one bounded GET per edition', async () => {
    const api = provider({ candidate: { ...deployment, url: 'test.vercel.app' } });
    const visits: string[] = [];
    const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.vercel.com') return api(input, init);
      expect(['test.vercel.app', 'www.scorearc.futbol']).toContain(url.hostname);
      expect(init?.redirect).toBe('error');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBeNull();
      expect(headers.get('x-vercel-protection-bypass')).toBeNull();
      expect(headers.get('user-agent')).toContain('ScoreArcPerfCheck');
      visits.push(url.hostname + url.pathname);
      const wc = url.pathname.includes('world-cup');
      return new Response(null, { status: wc || url.hostname === 'www.scorearc.futbol' ? 404 : 401,
        headers: { 'x-scorearc-player-index-teams': wc ? '48' : '20', 'cache-control': 'no-store' } });
    };
    expect(await warmPlayerIndexes(env, 'https://test.vercel.app', fetcher)).toEqual([
      { edition: 'world-cup/2026', teams: 48 }, { edition: 'premier-league/2026-27', teams: null },
    ]);
    await expect(warmPublishedPlayerIndexes('world-cup', fetcher)).resolves.toEqual([{ edition: 'premier-league/2026-27', teams: 20 }]);
    expect(visits).toEqual(['test.vercel.app/api/world-cup/2026/player/scorearc-index-publication-probe',
      'test.vercel.app/api/premier-league/2026-27/player/scorearc-index-publication-probe',
      'www.scorearc.futbol/api/premier-league/2026-27/player/scorearc-index-publication-probe']);
    expect(api.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
    const wrong = provider({ candidate: { ...deployment, url: 'another.vercel.app' } });
    await expect(warmPlayerIndexes(env, 'https://test.vercel.app', wrong)).rejects.toThrow();
  });
  it.each([201, 202])('confirms exact production publication after bodyless HTTP %s without account lookups', async status => {
    const fetcher = provider({ status, jobs: [
      { ...job, toDeploymentId: 'dpl_previous' },
      { ...job, jobStatus: 'pending' }, { ...job, jobStatus: 'in-progress' }, job,
    ] });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app\n', fetcher, pause)).resolves.toBeUndefined();
    const posts = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(String(posts[0][0])).toBe('https://api.vercel.com/v10/projects/prj_test/promote/dpl_test?teamId=team_test');
    expect(posts[0][1]?.body).toBe('{}');
    for (const [input, init] of fetcher.mock.calls) {
      expect(new URL(String(input)).origin).toBe('https://api.vercel.com');
      expect(String(input)).not.toMatch(/\/user|\/teams|synthetic-project-token/);
      expect(init?.redirect).toBe('error');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer synthetic-project-token' });
    }
    expect(fetcher.mock.calls.some(([input]) => String(input).includes('/v4/aliases/www.scorearc.futbol'))).toBe(true);
  });
  it('requests promotion metadata on preflight and every poll while retaining team scope', async () => {
    const fetcher = provider({ jobs: [{ ...job, jobStatus: 'in-progress' }, job] });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).resolves.toBeUndefined();
    const projectReads = fetcher.mock.calls.map(([input]) => new URL(String(input)))
      .filter(url => url.pathname === '/v9/projects/prj_test');
    expect(projectReads).toHaveLength(3);
    for (const url of projectReads) {
      expect(url.searchParams.getAll('rollbackInfo')).toEqual(['true']);
      expect(url.searchParams.getAll('teamId')).toEqual(['team_test']);
    }
  });
  it.each([
    { projectId: 'prj_other' }, { id: '../../user' }, { id: 'https://untrusted.invalid/' },
    { readyState: 'BUILDING' }, { readyState: 'ERROR' }, { target: 'preview' },
    { aliasError: { message: 'synthetic-project-token' } },
    { meta: { ...deployment.meta, scorearcCommitSha: 'b'.repeat(40) } },
    { meta: { ...deployment.meta, scorearcRunId: '43' } },
    { meta: { ...deployment.meta, scorearcRunAttempt: '2' } },
  ])('rejects mismatched/unready staged deployment before mutation: %j', async change => {
    const fetcher = provider({ candidate: { ...deployment, ...change } });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow();
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
  it.each(['http://test.vercel.app', 'https://test.vercel.app.attacker.invalid', 'https://user@test.vercel.app',
    'https://test.vercel.app/path', 'https://test.vercel.app?x=1', 'https://test.vercel.app/#x',
    'https://test.vercel.app:443', 'https://test.vercel.app\\@attacker.invalid', 'https://test.vercel.app\nhttps://other.vercel.app',
  ])('rejects invalid staged URL without network access: %s', async url => {
    const fetcher = provider();
    await expect(promoteVercelPublication(env, url, fetcher, pause)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { VERCEL_TOKEN: '' }, { VERCEL_PROJECT_ID: '../user' }, { VERCEL_ORG_ID: 'team_test?redirect=evil' },
    { VERCEL_TOKEN: 'synthetic\nproject-token' }, { VERCEL_TOKEN: 'synthetic\u0100project-token' },
    { GITHUB_SHA: 'main' }, { GITHUB_RUN_ID: '' }, { GITHUB_RUN_ATTEMPT: '0' },
  ])('rejects malformed environment identifiers before requests: %j', async change => {
    const fetcher = provider();
    await expect(promoteVercelPublication({ ...env, ...change }, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rechecks matching project ownership and disabled automatic assignment before promotion', async () => {
    const fetcher = provider({ settings: { ...project, autoAssignCustomDomains: true } });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow();
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
  it.each(['failed', 'skipped', 'unexpected'])('fails explicitly for %s promotion jobs', async jobStatus => {
    const fetcher = provider({ jobs: [{ ...job, jobStatus }] });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow(/promotion/i);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });
  it.each([200, 204, 301, 400, 401, 403, 404, 409, 410, 422, 429, 500])('does not retry or accept promotion HTTP %s', async status => {
    const fetcher = provider({ status });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow(`HTTP ${status}`);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });
  it('does not retry a POST whose response timed out after possible acceptance', async () => {
    const base = provider();
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') throw new DOMException('Request timed out', 'TimeoutError');
      return base(input, init);
    });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });
  it.each([
    { ...job, jobStatus: 'pending' }, { ...job, jobStatus: 'in-progress' },
    { ...job, toDeploymentId: 'dpl_other' }, { ...job, type: 'rollback' },
  ])('bounds polling without resubmitting a queued/unrelated promotion: %j', async pending => {
    const fetcher = provider({ status: 202, jobs: [pending] });
    const wait = vi.fn(pause);
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, wait)).rejects.toThrow(/timed out|deadline/i);
    expect(wait.mock.calls.length).toBeLessThanOrEqual(120);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });
  it('requires a new promotion record, not a previous successful job for the same deployment', async () => {
    const base = provider();
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (new URL(String(input)).pathname === '/v9/projects/prj_test') return Response.json({ ...project, lastAliasRequest: job });
      return base(input, init);
    });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow(/timed out|deadline/i);
  });
  it('does not overwrite an already pending project publication', async () => {
    const fetcher = vi.fn(async () => Response.json({ ...project, lastAliasRequest: { ...job, jobStatus: 'pending' } }));
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow(/pending|unresolved/i);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('does not confuse successful job completion with the production domain moving', async () => {
    const fetcher = provider({ alias: { projectId: 'prj_test', deploymentId: 'dpl_other' } });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow(/domain/i);
  });
  it('pins confirmation to the resolved immutable deployment ID', async () => {
    const base = provider();
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (new URL(String(input)).pathname === '/v13/deployments/dpl_test') return Response.json({ ...deployment, id: 'dpl_other' });
      return base(input, init);
    });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow();
  });
  it('surfaces polling API errors without echoing provider error bodies', async () => {
    const base = provider();
    let projectReads = 0;
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (new URL(String(input)).pathname === '/v9/projects/prj_test' && ++projectReads > 1) {
        return new Response('synthetic-project-token', { status: 403 });
      }
      return base(input, init);
    });
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause)).rejects.toThrow('HTTP 403');
  });
  it('applies the ten-minute deadline to requests as well as polling waits', async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms =>
      ms === 600_000 ? deadline.signal : new AbortController().signal);
    const fetcher = provider({ jobs: [{ ...job, jobStatus: 'pending' }] });
    try {
      await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, async () => {
        deadline.abort(new DOMException('Promotion deadline exceeded', 'TimeoutError'));
      })).rejects.toThrow('deadline');
      expect(timeout).toHaveBeenCalledWith(600_000);
      expect(timeout).toHaveBeenCalledWith(30_000);
      expect(fetcher.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
      expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    } finally {
      timeout.mockRestore();
    }
  });
  it('rejects malformed metadata without logging the response body', async () => {
    const fetcher = vi.fn(async () => new Response('synthetic-project-token'));
    await expect(promoteVercelPublication(env, 'https://test.vercel.app', fetcher, pause))
      .rejects.toThrowError(new Error('Vercel metadata is not valid JSON; release remains unresolved'));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('preview-only ignored build', () => {
  it('uses immutable last-success and candidate SHAs', () => {
    const diff = vi.fn(() => ['README.md', 'backend/reader/main.go']);
    expect(previewBuildRequired({
      VERCEL_GIT_PREVIOUS_SHA: 'b'.repeat(40), VERCEL_GIT_COMMIT_SHA: sha,
    }, diff)).toBe(false);
    expect(diff).toHaveBeenCalledWith('b'.repeat(40), sha);
  });
  it('builds changed frontend and the bootstrap preview rather than claiming a skip', () => {
    expect(previewBuildRequired({}, vi.fn())).toBe(true);
    expect(previewBuildRequired({
      VERCEL_GIT_PREVIOUS_SHA: 'b'.repeat(40), VERCEL_GIT_COMMIT_SHA: sha,
    }, () => ['src/app/page.tsx'])).toBe(true);
  });
  it('never skips the staged production upload', () => {
    expect(previewBuildRequired({
      VERCEL_ENV: 'production', VERCEL_GIT_PREVIOUS_SHA: sha, VERCEL_GIT_COMMIT_SHA: sha,
    }, () => [])).toBe(true);
  });
  it('builds conservatively with a clear diagnostic when the preview clone lacks its base', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(previewBuildRequired({
        VERCEL_GIT_PREVIOUS_SHA: 'b'.repeat(40), VERCEL_GIT_COMMIT_SHA: sha,
      }, () => { throw Object.assign(new Error('git missing base'), { status: 128 }); })).toBe(true);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('cannot prove unchanged'));
    } finally {
      warning.mockRestore();
    }
  });
});

describe('post-deployment ingester machine verification', () => {
  const { pollMs, stableObservations, deadlineMs, callTimeoutMs } = ingesterVerification;
  const sentinel = 'UNTRUSTED_VALUE_DO_NOT_LOG';
  const machine = (state = 'started', config: Record<string, unknown> = {}, id = 'd896262f9016e8') => ({
    id, state, config: { restart: { policy: 'always' }, env: { POOLED_DSN: sentinel }, ...config },
  });
  const inventory = (...machines: unknown[]) => JSON.stringify(machines);
  const observations = (...texts: string[]) => {
    let call = 0;
    return vi.fn(async (_timeout: number) => texts[Math.min(call++, texts.length - 1)]);
  };
  const clock = () => {
    let now = 0;
    return { now: () => now, advance: (ms: number) => { now += ms; }, pause: vi.fn(async (ms: number) => { now += ms; }) };
  };

  it('passes only after consecutive healthy observations of the one machine', async () => {
    const time = clock();
    const list = observations(inventory(machine()));
    await expect(verifyIngesterMachines(list, time.pause, time.now)).resolves.toEqual({ id: 'd896262f9016e8', state: 'started' });
    expect(list).toHaveBeenCalledTimes(stableObservations);
    expect(time.pause).toHaveBeenCalledTimes(stableObservations - 1);
    expect(time.pause).toHaveBeenCalledWith(pollMs);
  });
  it('allows a bounded startup transition before the stable window', async () => {
    const time = clock();
    const list = observations(inventory(machine('created')), inventory(machine('starting')), inventory(machine()));
    await expect(verifyIngesterMachines(list, time.pause, time.now)).resolves.toMatchObject({ state: 'started' });
    expect(list).toHaveBeenCalledTimes(2 + stableObservations);
  });
  it('does not accept a single lucky sample from a machine that keeps stopping', async () => {
    const time = clock();
    let call = 0;
    const list = vi.fn(async () => inventory(machine(call++ % 2 ? 'stopped' : 'started')));
    await expect(verifyIngesterMachines(list, time.pause, time.now)).rejects.toThrow(
      /within 120s; failed conditions: (started|stableObservations \(1 of 3\)); observed machines: d896262f9016e8=(started|stopped)\. No repair/,
    );
    expect(time.now()).toBeLessThanOrEqual(deadlineMs);
    expect(list.mock.calls.length).toBeLessThanOrEqual(deadlineMs / pollMs + 1);
  });
  it('restarts the stable window when a different machine is observed', async () => {
    const time = clock();
    const list = observations(inventory(machine()), inventory(machine('started', {}, '80d219b6421d78')));
    await expect(verifyIngesterMachines(list, time.pause, time.now)).resolves.toEqual({ id: '80d219b6421d78', state: 'started' });
    expect(list).toHaveBeenCalledTimes(1 + stableObservations);
  });
  it.each([
    ['an obsolete standby', inventory(machine('started', { standbys: ['80d219b6421d78'] })), 'noStandbys'],
    ['a wrong restart policy', inventory(machine('started', { restart: { policy: 'on-failure' } })), 'restartAlways'],
    ['zero machines', inventory(), 'exactlyOneMachine'],
    ['multiple machines', inventory(machine(), machine('started', {}, '80d219b6421d78')), 'exactlyOneMachine'],
    ['malformed inventory', '{"machines": []}', 'malformedInventory'],
    ['non-JSON output', `Error: ${sentinel}`, 'malformedInventory'],
  ])('fails immediately, without waiting or repairing, on %s', async (_name, text, condition) => {
    const time = clock();
    const list = observations(text);
    const error = await verifyIngesterMachines(list, time.pause, time.now).catch((caught: Error) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(`failed conditions: ${condition}`);
    expect((error as Error).message).toContain('No repair, start, scale or redeploy was attempted');
    expect((error as Error).message).not.toContain(sentinel);
    expect(list).toHaveBeenCalledTimes(1);
    expect(time.pause).not.toHaveBeenCalled();
  });
  it('retries a failed inventory command within the deadline, then fails explicitly', async () => {
    const time = clock();
    const list = vi.fn(async () => { throw new Error('flyctl machine list failed (exit 1)'); });
    await expect(verifyIngesterMachines(list, time.pause, time.now)).rejects.toThrow(
      'failed conditions: machineList (flyctl machine list failed (exit 1)); observed machines: none. No repair',
    );
    expect(time.now()).toBeLessThanOrEqual(deadlineMs);
  });
  it('recovers from a transient inventory command failure', async () => {
    const time = clock();
    let call = 0;
    const list = vi.fn(async () => {
      if (call++ === 0) throw new Error('flyctl machine list failed (exit 1)');
      return inventory(machine());
    });
    await expect(verifyIngesterMachines(list, time.pause, time.now)).resolves.toMatchObject({ state: 'started' });
    expect(list).toHaveBeenCalledTimes(1 + stableObservations);
  });
  it('never starts a call that could outlast the deadline, so timeouts cannot extend the total', async () => {
    const time = clock();
    const list = vi.fn(async (timeout: number) => {
      time.advance(timeout);
      throw new Error(`flyctl machine list timed out after ${timeout} ms`);
    });
    await expect(verifyIngesterMachines(list, time.pause, time.now)).rejects.toThrow('machineList (flyctl machine list timed out');
    for (const [timeout] of list.mock.calls) expect(timeout).toBe(callTimeoutMs);
    expect(time.now()).toBeLessThanOrEqual(deadlineMs);
  });
  it('reports the machine state it saw when real calls take time near the deadline', async () => {
    const time = clock();
    const list = vi.fn(async (timeout: number) => {
      const duration = 2_000;
      time.advance(Math.min(duration, timeout));
      if (timeout < duration) throw new Error(`flyctl machine list timed out after ${timeout} ms`);
      return inventory(machine('stopped'));
    });
    await expect(verifyIngesterMachines(list, time.pause, time.now)).rejects.toThrow(
      'failed conditions: started; observed machines: d896262f9016e8=stopped. No repair',
    );
    expect(time.now()).toBeLessThanOrEqual(deadlineMs);
  });
});

describe('flyctl machine inventory read', () => {
  const standIn = (body: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'scorearc-flyctl-'));
    const command = join(dir, 'flyctl');
    writeFileSync(command, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return { dir, command };
  };
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  it('runs only the fixed read-only list command, with the token left in the environment', async () => {
    const fake = standIn('echo "$*" > "$(dirname "$0")/args"; printf "[]"');
    dirs.push(fake.dir);
    await expect(flyMachineList(5_000, fake.command)).resolves.toBe('[]');
    expect(readFileSync(join(fake.dir, 'args'), 'utf8').trim()).toBe('machines list --app scorearc-ingester --json');
  });
  it('reports a failed command with a constant message, not provider output', async () => {
    const fake = standIn('echo "UNTRUSTED_VALUE_DO_NOT_LOG" >&2; printf "{\\"env\\": 1}"; exit 3');
    dirs.push(fake.dir);
    const error = await flyMachineList(5_000, fake.command).catch((caught: Error) => caught);
    expect((error as Error).message).toBe('flyctl machine list failed (exit 3)');
  });
  it('kills a hung command at its timeout', async () => {
    const fake = standIn('exec sleep 30');
    dirs.push(fake.dir);
    const started = Date.now();
    await expect(flyMachineList(200, fake.command)).rejects.toThrow('flyctl machine list timed out after 200 ms');
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
