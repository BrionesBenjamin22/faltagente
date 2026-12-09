import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { verifyCiArtifact } from '../release/verify-ci-artifact.mjs';
import { checkMigrationState } from '../release/check-migrations.mjs';
import { smokeApi, waitForReady } from '../release/production-smoke.mjs';
import { validateCiRun, validateProductionPolicy } from '../release/production-policy.mjs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { copyFileSync, existsSync } from 'node:fs';
import { publishRelease } from '../release/publish-release.mjs';
import { assertSameOriginApiRequests } from '../release/browser-smoke-contract.mjs';
import { classifyProductionFailure } from '../release/production-recovery.mjs';
import { verifyVercelDeployment } from '../release/verify-vercel-deployment.mjs';
import { verifyNeonTarget } from '../release/verify-neon-target.mjs';

test('artifact provenance matches the commit, CI run, and ZIP digest', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'falta-gente-release-artifact-'));
  try {
    const archive = Buffer.from('offline package fixture');
    const packagePath = join(dir, 'azure-functions.zip');
    const manifestPath = join(dir, 'manifest.json');
    writeFileSync(packagePath, archive);
    writeFileSync(`${packagePath}.sha256`, `${createHash('sha256').update(archive).digest('hex')}  azure-functions.zip\n`);
    writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, commit: 'a'.repeat(40), ciRunId: '42', ciRunAttempt: '2', package: { file: 'azure-functions.zip', sha256: createHash('sha256').update(archive).digest('hex') } }));
    assert.deepEqual(await verifyCiArtifact({ packagePath, manifestPath, expectedCommit: 'a'.repeat(40), expectedRunId: '42' }), {
      commit: 'a'.repeat(40), ciRunId: '42', ciRunAttempt: '2', sha256: createHash('sha256').update(archive).digest('hex'),
    });
    await assert.rejects(verifyCiArtifact({ packagePath, manifestPath, expectedCommit: 'b'.repeat(40), expectedRunId: '42' }), /provenance/);
    writeFileSync(packagePath, 'modified');
    await assert.rejects(verifyCiArtifact({ packagePath, manifestPath, expectedCommit: 'a'.repeat(40), expectedRunId: '42' }), /digest/);
    writeFileSync(packagePath, archive);
    writeFileSync(`${packagePath}.sha256`, `${'0'.repeat(64)}  azure-functions.zip\n`);
    await assert.rejects(verifyCiArtifact({ packagePath, manifestPath, expectedCommit: 'a'.repeat(40), expectedRunId: '42' }), /checksum sidecar/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('migration preflight accepts a fully applied schema and blocks pending or failed records', async () => {
  const migrationsDirectory = mkdtempSync(join(tmpdir(), 'falta-gente-migrations-'));
  try {
    const names = ['001_initial', '002_change'];
    for (const name of names) await import('node:fs/promises').then(({ mkdir }) => mkdir(join(migrationsDirectory, name)));
    const prisma = { $queryRaw: async () => names.map((migration_name) => ({ migration_name, finished_at: new Date(), rolled_back_at: null })) };
    assert.deepEqual(await checkMigrationState({ prisma, migrationsDirectory }), { applied: 2, pending: 0 });
    await assert.rejects(checkMigrationState({ prisma: { $queryRaw: async () => [names[0]].map((migration_name) => ({ migration_name, finished_at: new Date(), rolled_back_at: null })) }, migrationsDirectory }), /pending migrations/);
    await assert.rejects(checkMigrationState({ prisma: { $queryRaw: async () => [{ migration_name: names[0], finished_at: null, rolled_back_at: null }] }, migrationsDirectory }), /incomplete/);
    await assert.rejects(checkMigrationState({ prisma: { $queryRaw: async () => { throw new Error('secret diagnostic'); } }, migrationsDirectory }), /read-only migration check failed/);
  } finally { rmSync(migrationsDirectory, { recursive: true, force: true }); }
});

test('production smoke checks only read paths and rejects unsafe origins and missing guards', async () => {
  const calls = [];
  const response = (status, body, cookies = []) => ({ status, json: async () => body, headers: { getSetCookie: () => cookies } });
  const cookies = ['fg-browser=nonce; Path=/; HttpOnly; Secure; SameSite=Lax', 'fg-csrf=token; Path=/; HttpOnly; Secure; SameSite=Lax'];
  const fetchImpl = async (_base, path, init) => {
    calls.push({ path, method: init?.method ?? 'GET' });
    if (path === '/health') return response(200, { status: 'ok' });
    if (path === '/api/v1/sports') return response(200, { items: [{ id: 'sport' }] });
    if (path === '/api/v1/auth/session') return response(200, { authenticated: false });
    if (path === '/api/v1/auth/csrf') return response(200, { csrfToken: 'opaque' }, cookies);
    return response(403, { code: 'FORBIDDEN' });
  };
  const result = await smokeApi({ baseUrl: 'https://api.example.test', frontendOrigin: 'https://app.example.test', fetchImpl });
  assert.equal(result.health, 'ok');
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'GET', 'GET', 'GET', 'POST', 'POST']);
  assert.ok(calls.every(({ path }) => !/register|login|match|reservation/.test(path)));
  await assert.rejects(smokeApi({ baseUrl: 'http://api.example.test', frontendOrigin: 'https://app.example.test', fetchImpl }), /HTTPS origin/);
  await assert.rejects(smokeApi({ baseUrl: 'https://api.example.test', frontendOrigin: 'https://app.example.test/path', fetchImpl }), /HTTPS origin/);
});

test('initial readiness retries only health GET within three minutes', async () => {
  let clock = 0;
  const calls = [];
  const sleep = async (ms) => { clock += ms; };
  await waitForReady({ baseUrl: 'https://api.example.test', now: () => clock, sleep, fetchImpl: async (_base, path, init, timeout) => {
    calls.push({ path, method: init.method, timeout });
    if (calls.length === 1) throw new Error('offline');
    return { status: calls.length === 2 ? 503 : 200 };
  } });
  assert.equal(clock, 10_000);
  assert.ok(calls.every((call) => call.path === '/health' && call.method === 'GET' && call.timeout <= 30_000));
  clock = 0;
  await assert.rejects(waitForReady({ baseUrl: 'https://api.example.test', now: () => clock, sleep, fetchImpl: async () => ({ status: 503 }) }), /three minutes/);
  assert.equal(clock, 180_000);
});

test('production environment policy accepts GitHub API branch_policies response and rejects PR or broad access', () => {
  const env = { deployment_branch_policy: { custom_branch_policies: true } };
  assert.equal(validateProductionPolicy(env, { branch_policies: [{ name: 'main' }] }), true);
  assert.equal(validateProductionPolicy(env, [{ name: 'main' }]), true);
  assert.throws(() => validateProductionPolicy(env, { branch_policies: [{ name: 'main' }, { name: 'release/*' }] }), /only the main branch/);
  assert.throws(() => validateProductionPolicy(env, { branch_policies: [{ name: 'pull_request' }] }), /only the main branch/);
  assert.throws(() => validateProductionPolicy({ deployment_branch_policy: null }, { branch_policies: [{ name: 'main' }] }), /restrict deployments/);
});

test('production candidate selection accepts only exact successful main CI push or dispatch runs', () => {
  const base = { conclusion: 'success', headSha: 'a'.repeat(40), headBranch: 'main', workflowName: 'CI', event: 'push' };
  assert.equal(validateCiRun(base, base.headSha), true);
  assert.equal(validateCiRun({ ...base, event: 'workflow_dispatch' }, base.headSha), true);
  for (const event of ['pull_request', 'pull_request_target', 'schedule', 'workflow_run']) {
    assert.throws(() => validateCiRun({ ...base, event }, base.headSha), /non-PR run/);
  }
  assert.throws(() => validateCiRun({ ...base, headSha: 'b'.repeat(40) }, base.headSha), /exact main commit/);
});

test('browser smoke requires frontend same-origin API proxy and rejects direct cross-origin browser calls', () => {
  assert.doesNotThrow(() => assertSameOriginApiRequests(['https://app.example.test'], 'https://app.example.test'));
  assert.throws(() => assertSameOriginApiRequests([], 'https://app.example.test'), /same-origin/);
  assert.throws(() => assertSameOriginApiRequests(['https://api.example.test'], 'https://app.example.test'), /same-origin/);
});

test('production recovery classifies API, promotion, smoke, record, release and no-change failures', () => {
  const baseline = { begin: 'success', previousVersion: 'v0.1.0' };
  assert.deepEqual(classifyProductionFailure({ ...baseline, api: 'failure', promotion: 'skipped', release: 'skipped' }), { rollback: true, abort: false });
  assert.deepEqual(classifyProductionFailure({ ...baseline, api: 'success', promotion: 'failure', release: 'skipped' }), { rollback: true, abort: false });
  assert.deepEqual(classifyProductionFailure({ ...baseline, api: 'success', promotion: 'success', pending: 'failure', release: 'skipped' }), { rollback: true, abort: false }); // public smoke / pending-state CAS failure
  assert.deepEqual(classifyProductionFailure({ ...baseline, api: 'success', promotion: 'success', pending: 'success', release: 'skipped' }), { rollback: false, abort: false }); // healthy rollout keeps release-pending for manifest/release retry
  assert.deepEqual(classifyProductionFailure({ ...baseline, api: 'success', promotion: 'success', release: 'failure' }), { rollback: false, abort: false }); // healthy deployment; retry release only
  assert.deepEqual(classifyProductionFailure({ ...baseline, api: 'skipped', promotion: 'skipped', release: 'skipped' }), { rollback: false, abort: true });
  assert.deepEqual(classifyProductionFailure({ ...baseline, begin: 'failure', api: 'skipped', promotion: 'skipped', release: 'skipped' }), { rollback: false, abort: false });
  assert.deepEqual(classifyProductionFailure({ ...baseline, api: 'failure', promotion: 'skipped', release: 'skipped', previousVersion: '' }), { rollback: false, abort: false });
});

test('release helper CLIs execute on Windows paths and fail closed on invalid invocations', () => {
  const cases = [
    ['scripts/release/production-smoke.mjs', 'complete HTTPS origin'],
    ['scripts/release/verify-ci-artifact.mjs', 'full commit SHA and CI run ID'],
    ['scripts/release/version.mjs', 'Usage: node scripts/release/version.mjs'],
    ['scripts/release/release-notes.mjs', 'could not be generated'],
    ['scripts/release/publish-release.mjs', 'Release tag, commit, repository, notes, and three assets are required'],
  ];
  for (const [script, expectedError] of cases) {
    const result = spawnSync(process.execPath, [resolve(script)], {
      cwd: resolve('.'), encoding: 'utf8', env: { ...process.env, SMOKE_API_ORIGIN: '', SMOKE_FRONTEND_ORIGIN: '', EXPECTED_COMMIT: '', EXPECTED_RUN_ID: '' },
    });
    assert.notEqual(result.status, 0, `${script} must reject invalid input`);
    assert.match(result.stderr, new RegExp(expectedError.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), script);
  }
});

test('Vercel staging requires exact commit, project, production target, and READY state', () => {
  const deployment = { id: 'dpl_test', url: 'falta-gente.vercel.app', readyState: 'READY', target: 'production', project: { id: 'prj_test' }, meta: { githubCommitSha: 'a'.repeat(40) } };
  assert.deepEqual(verifyVercelDeployment(deployment, { commit: 'a'.repeat(40), projectId: 'prj_test', expectedUrl: 'https://falta-gente.vercel.app' }), { id: 'dpl_test', url: 'https://falta-gente.vercel.app' });
  const inspectHostname = { id: 'dpl_test', hostname: 'falta-gente.vercel.app', readyState: 'READY', target: 'production', project: { id: 'prj_test' }, gitSource: { sha: 'a'.repeat(40) } };
  assert.deepEqual(verifyVercelDeployment(inspectHostname, { commit: 'a'.repeat(40), projectId: 'prj_test', expectedUrl: 'https://falta-gente.vercel.app' }), { id: 'dpl_test', url: 'https://falta-gente.vercel.app' });
  assert.throws(() => verifyVercelDeployment({ ...inspectHostname, url: 'other.vercel.app' }, { commit: 'a'.repeat(40), projectId: 'prj_test', expectedUrl: 'https://falta-gente.vercel.app' }), /identity or URL/);
  assert.throws(() => verifyVercelDeployment({ ...deployment, meta: {} }, { commit: 'a'.repeat(40), projectId: 'prj_test', expectedUrl: deployment.url }), /provenance/);
  assert.throws(() => verifyVercelDeployment({ ...deployment, project: { id: 'other' } }, { commit: 'a'.repeat(40), projectId: 'prj_test', expectedUrl: deployment.url }), /another Vercel project/);
  assert.throws(() => verifyVercelDeployment({ ...deployment, target: 'preview' }, { commit: 'a'.repeat(40), projectId: 'prj_test', expectedUrl: deployment.url }), /READY for production/);
  assert.throws(() => verifyVercelDeployment({ ...deployment, readyState: 'BUILDING' }, { commit: 'a'.repeat(40), projectId: 'prj_test', expectedUrl: deployment.url }), /READY for production/);
  assert.throws(() => verifyVercelDeployment(deployment, { commit: 'a'.repeat(40), projectId: 'prj_test', expectedUrl: 'https://other.vercel.app' }), /identity or URL/);
});

test('Neon target evidence is fetched fresh from the live read-only API and mismatches fail closed', async () => {
  const calls = [];
  const fixtures = {
    '/projects/proj': { project: { id: 'proj' } },
    '/projects/proj/branches/br-prod': { branch: { id: 'br-prod', project_id: 'proj' } },
    '/projects/proj/branches/br-prod/endpoints': { endpoints: [{ id: 'ep-prod', branch_id: 'br-prod', host: 'ep-prod.c-2.sa-east-1.aws.neon.tech' }] },
    '/projects/proj/branches/br-prod/databases': { databases: [{ name: 'neondb', branch_id: 'br-prod' }] },
  };
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname.replace('/api/v2', '');
    calls.push({ path, method: init.method, auth: init.headers.authorization });
    return { ok: Boolean(fixtures[path]), json: async () => fixtures[path] };
  };
  const evidence = await verifyNeonTarget({ apiKey: 'offline-test-key', projectId: 'proj', branchId: 'br-prod', endpointId: 'ep-prod', databaseName: 'neondb', fetchImpl, now: new Date('2026-12-01T12:00:00Z') });
  assert.equal(evidence.hostname, 'ep-prod-pooler.c-2.sa-east-1.aws.neon.tech');
  assert.equal(evidence.checkedAt, '2026-12-01T12:00:00.000Z');
  assert.equal(calls.length, 4);
  assert.ok(calls.every((call) => call.method === 'GET' && call.auth === 'Bearer offline-test-key'));
  assert.ok(calls.every((call) => !/secret|password|connection_uri/.test(call.path)));
  const mismatchedProjectFetch = async (url, init) => {
    const path = new URL(url).pathname.replace('/api/v2', '').replace('/projects/wrong', '/projects/proj');
    const fixture = fixtures[path];
    return { ok: Boolean(fixture), json: async () => path === '/projects/proj' ? { project: { id: 'another-project' } } : fixture };
  };
  await assert.rejects(verifyNeonTarget({ apiKey: 'offline-test-key', projectId: 'wrong', branchId: 'br-prod', endpointId: 'ep-prod', databaseName: 'neondb', fetchImpl: mismatchedProjectFetch }), /does not match configured production/);
  await assert.rejects(verifyNeonTarget({ apiKey: 'offline-test-key', projectId: 'proj', branchId: 'br-prod', endpointId: 'ep-wrong', databaseName: 'neondb', fetchImpl }), /does not match configured production/);
  const verifyWithFetch = (fetch) => verifyNeonTarget({ apiKey: 'offline-test-key', projectId: 'proj', branchId: 'br-prod', endpointId: 'ep-prod', databaseName: 'neondb', fetchImpl: fetch });
  for (const [resourcePath, resourceName] of [
    ['/projects/proj', 'project'],
    ['/projects/proj/branches/br-prod', 'branch'],
    ['/projects/proj/branches/br-prod/endpoints', 'branch endpoints'],
    ['/projects/proj/branches/br-prod/databases', 'branch databases'],
  ]) {
    for (const status of [401, 403, 404]) {
      const errorFetch = async (url) => {
        const path = new URL(url).pathname.replace('/api/v2', '');
        return path === resourcePath
          ? { ok: false, status, json: async () => ({ message: 'sensitive response body' }) }
          : { ok: true, status: 200, json: async () => fixtures[path] };
      };
      await assert.rejects(verifyWithFetch(errorFetch), (error) => {
        assert.match(error.message, new RegExp(`GET ${resourceName} failed \\(HTTP ${status}\\)`));
        assert.doesNotMatch(error.message, /\bproj\b|br-prod|ep-prod|offline-test-key|sensitive response|https?:/);
        return true;
      });
    }
  }
  for (const status of [429, 500, 503]) {
    let attempts = 0;
    const transientFetch = async (url) => {
      const path = new URL(url).pathname.replace('/api/v2', '');
      if (path === '/projects/proj') {
        attempts += 1;
        if (attempts < 2 || status === 503) return { ok: false, status, json: async () => ({ message: 'sensitive response body' }) };
      }
      return { ok: true, status: 200, json: async () => fixtures[path] };
    };
    if (status === 429 || status === 500) {
      await assert.doesNotReject(verifyWithFetch(transientFetch));
      assert.equal(attempts, 2, `HTTP ${status} should be retried exactly once`);
    } else {
      await assert.rejects(verifyWithFetch(transientFetch), /GET project failed \(HTTP 503\)/);
      assert.equal(attempts, 2, 'HTTP 503 should be retried exactly once');
    }
  }
  for (const [name, expected] of [['TimeoutError', /project timed out/], ['TypeError', /project failed due to a network error/]]) {
    const networkFetch = async () => { throw Object.assign(new Error('https://private.example/path?token=secret'), { name }); };
    await assert.rejects(verifyWithFetch(networkFetch), (error) => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /private\.example|token=secret/);
      return true;
    });
  }
  const invalidJsonFetch = async () => ({ ok: true, status: 200, json: async () => { throw new Error('sensitive parser detail'); } });
  await assert.rejects(verifyWithFetch(invalidJsonFetch), (error) => {
    assert.match(error.message, /GET project returned invalid JSON \(HTTP 200\)/);
    assert.doesNotMatch(error.message, /sensitive parser detail/);
    return true;
  });
});

test('migration CLI executes portably on Windows and fails closed when read-only DB config is absent', () => {
  const result = spawnSync(process.execPath, [resolve('scripts/release/check-migrations.mjs')], {
    cwd: resolve('.'), encoding: 'utf8', env: { ...process.env, DATABASE_URL: '', EXPECTED_NEON_ENDPOINT_ID: '', EXPECTED_NEON_DATABASE: '' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /dedicated read-only migration credential/);
});

test('release publication resumes after API failure and stays idempotent on retry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'falta-gente-release-publish-'));
  try {
    const names = ['azure-functions.zip', 'azure-functions.zip.sha256', 'release-manifest.json'];
    const assetPaths = names.map((name) => join(dir, name));
    assetPaths.forEach((path, i) => writeFileSync(path, `asset-${i}`));
    writeFileSync(assetPaths[1], `${createHash('sha256').update('asset-0').digest('hex')}  azure-functions.zip\n`);
    const notesPath = join(dir, 'notes.md'); writeFileSync(notesPath, 'notes');
    const state = { tagCommit: null, release: null, failCreate: true, commands: [] };
    const runGh = (args, options = {}) => {
      state.commands.push(args);
      const [group, action] = args;
      if (group === 'api' && action?.includes('/git/ref/tags/')) {
        if (!state.tagCommit) { if (options.allowFailure) return null; throw Error('missing ref'); }
        return args.includes('.object.type') ? 'tag' : 'tag-object';
      }
      if (group === 'api' && action === '-X' && args.some((v) => v.endsWith('/git/tags'))) { state.tagCommit = args.find((v) => v.startsWith('object='))?.slice(7); return 'tag-object'; }
      if (group === 'api' && action === '-X' && args.some((v) => v.endsWith('/git/refs'))) return '';
      if (group === 'api' && action?.endsWith('/git/tags/tag-object')) return state.tagCommit;
      if (group === 'release' && action === 'view') {
        if (!state.release) { if (options.allowFailure) return null; throw Error('missing release'); }
        return JSON.stringify({ isDraft: state.release.draft, assets: [...state.release.assets].map((name) => ({ name })) });
      }
      if (group === 'release' && action === 'download') {
        const name = args[args.indexOf('--pattern') + 1];
        const target = args[args.indexOf('--dir') + 1];
        copyFileSync(assetPaths[names.indexOf(name)], join(target, name));
        return '';
      }
      if (group === 'release' && action === 'create') {
        if (state.failCreate) { state.failCreate = false; throw Error('simulated GitHub API outage'); }
        state.release = { draft: true, assets: new Set(names) }; return '';
      }
      if (group === 'release' && action === 'edit') { state.release.draft = false; return ''; }
      throw new Error(`Unexpected gh command: ${args.join(' ')}`);
    };
    const input = { tag: 'v1.2.3', commit: 'a'.repeat(40), repository: 'org/repo', assetPaths, notesPath, runGh };
    writeFileSync(assetPaths[1], `${'0'.repeat(64)}  azure-functions.zip\n`);
    assert.throws(() => publishRelease(input), /checksum sidecar/);
    writeFileSync(assetPaths[1], `${createHash('sha256').update('asset-0').digest('hex')}  azure-functions.zip\n`);
    assert.throws(() => publishRelease(input), /simulated GitHub API outage/);
    assert.equal(state.release, null, 'API create failure must leave no falsely published release');
    assert.deepEqual(publishRelease(input), { tag: 'v1.2.3', commit: 'a'.repeat(40), published: true });
    assert.equal(state.release.draft, false);
    assert.deepEqual(publishRelease(input), { tag: 'v1.2.3', commit: 'a'.repeat(40), published: true });
    assert.equal(state.commands.filter((args) => args[0] === 'release' && args[1] === 'create').length, 2);
    assert.equal(existsSync(assetPaths[0]), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
