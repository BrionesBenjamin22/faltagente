import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { verifyCiArtifact } from '../release/verify-ci-artifact.mjs';
import { checkMigrationState } from '../release/check-migrations.mjs';
import { smokeApi } from '../release/production-smoke.mjs';
import { validateProductionPolicy } from '../release/production-policy.mjs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { copyFileSync, existsSync } from 'node:fs';
import { publishRelease } from '../release/publish-release.mjs';
import { assertSameOriginApiRequests } from '../release/browser-smoke-contract.mjs';

test('artifact provenance matches the commit, CI run, and ZIP digest', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'falta-gente-release-artifact-'));
  try {
    const archive = Buffer.from('offline package fixture');
    const packagePath = join(dir, 'azure-functions.zip');
    const manifestPath = join(dir, 'manifest.json');
    writeFileSync(packagePath, archive);
    writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, commit: 'a'.repeat(40), ciRunId: '42', ciRunAttempt: '2', package: { file: 'azure-functions.zip', sha256: createHash('sha256').update(archive).digest('hex') } }));
    assert.deepEqual(await verifyCiArtifact({ packagePath, manifestPath, expectedCommit: 'a'.repeat(40), expectedRunId: '42' }), {
      commit: 'a'.repeat(40), ciRunId: '42', ciRunAttempt: '2', sha256: createHash('sha256').update(archive).digest('hex'),
    });
    await assert.rejects(verifyCiArtifact({ packagePath, manifestPath, expectedCommit: 'b'.repeat(40), expectedRunId: '42' }), /provenance/);
    writeFileSync(packagePath, 'modified');
    await assert.rejects(verifyCiArtifact({ packagePath, manifestPath, expectedCommit: 'a'.repeat(40), expectedRunId: '42' }), /digest/);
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

test('production environment policy accepts GitHub API branch_policies response and rejects PR or broad access', () => {
  const env = { deployment_branch_policy: { custom_branch_policies: true } };
  assert.equal(validateProductionPolicy(env, { branch_policies: [{ name: 'main' }] }), true);
  assert.equal(validateProductionPolicy(env, [{ name: 'main' }]), true);
  assert.throws(() => validateProductionPolicy(env, { branch_policies: [{ name: 'main' }, { name: 'release/*' }] }), /only the main branch/);
  assert.throws(() => validateProductionPolicy(env, { branch_policies: [{ name: 'pull_request' }] }), /only the main branch/);
  assert.throws(() => validateProductionPolicy({ deployment_branch_policy: null }, { branch_policies: [{ name: 'main' }] }), /restrict deployments/);
});

test('browser smoke requires frontend same-origin API proxy and rejects direct cross-origin browser calls', () => {
  assert.doesNotThrow(() => assertSameOriginApiRequests(['https://app.example.test'], 'https://app.example.test'));
  assert.throws(() => assertSameOriginApiRequests([], 'https://app.example.test'), /same-origin/);
  assert.throws(() => assertSameOriginApiRequests(['https://api.example.test'], 'https://app.example.test'), /same-origin/);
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
    assert.throws(() => publishRelease(input), /simulated GitHub API outage/);
    assert.equal(state.release, null, 'API create failure must leave no falsely published release');
    assert.deepEqual(publishRelease(input), { tag: 'v1.2.3', commit: 'a'.repeat(40), published: true });
    assert.equal(state.release.draft, false);
    assert.deepEqual(publishRelease(input), { tag: 'v1.2.3', commit: 'a'.repeat(40), published: true });
    assert.equal(state.commands.filter((args) => args[0] === 'release' && args[1] === 'create').length, 2);
    assert.equal(existsSync(assetPaths[0]), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
