import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/production-release.yml', import.meta.url), 'utf8');
const prepare = workflow.split('\n  deploy:')[0];
const steps = prepare.split(/^      - /m).slice(1);
const selectionIndex = steps.findIndex(step => step.includes('id: context'));
const checkoutIndexes = steps.flatMap((step, index) => step.includes('uses: actions/checkout@') ? [index] : []);

test('release validation checks out trusted main before importing local policy and then selects the exact candidate', () => {
  assert.ok(selectionIndex >= 0, 'candidate selection must exist');
  const trustedCheckout = checkoutIndexes.find(index => index < selectionIndex);
  assert.notEqual(trustedCheckout, undefined, 'local policy must be available before candidate validation');
  assert.match(steps[trustedCheckout], /ref: main\s/);
  assert.match(steps[trustedCheckout], /persist-credentials: false/);
  const candidateCheckout = checkoutIndexes.find(index => index > selectionIndex);
  assert.notEqual(candidateCheckout, undefined, 'validated candidate must still be checked out');
  assert.match(steps[candidateCheckout], /ref: \$\{\{ steps\.context\.outputs\.commit \}\}/);
  assert.match(steps[candidateCheckout], /persist-credentials: false/);
});

test('candidate selection policy runs from a fresh checkout and still rejects PR runs and mismatched commits', () => {
  const selection = steps[selectionIndex];
  const script = selection.match(/node --input-type=module -e '([^']+)' "\$run_json" "\$commit"/)?.[1];
  assert.ok(script, 'selection must execute the shared CI validation policy');
  const directory = mkdtempSync(join(tmpdir(), 'falta-gente-release-checkout-'));
  try {
    mkdirSync(join(directory, 'scripts', 'release'), { recursive: true });
    copyFileSync(new URL('../release/production-policy.mjs', import.meta.url), join(directory, 'scripts', 'release', 'production-policy.mjs'));
    const commit = 'a'.repeat(40);
    const run = { conclusion: 'success', headSha: commit, headBranch: 'main', workflowName: 'CI', event: 'push' };
    const execute = data => spawnSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(data), commit], {
      cwd: directory,
      encoding: 'utf8',
    });
    const accepted = execute(run);
    assert.equal(accepted.status, 0, accepted.stderr);
    for (const rejected of [
      { ...run, event: 'pull_request' },
      { ...run, headSha: 'b'.repeat(40) },
      { ...run, conclusion: 'failure' },
      { ...run, headBranch: 'dev' },
    ]) {
      const result = execute(rejected);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /successful non-PR run for the exact main commit/);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('production release and rollback generate Prisma Client before importing it for migration preflight', () => {
  for (const path of [
    '../../.github/workflows/deploy-production.yml',
    '../../.github/workflows/production-rollback.yml',
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const generate = source.indexOf('pnpm --filter api db:generate');
    const check = source.indexOf('node scripts/release/check-migrations.mjs');
    assert.notEqual(generate, -1, `${path} must generate Prisma Client`);
    assert.notEqual(check, -1, `${path} must run the migration preflight`);
    assert.ok(generate < check, `${path} must generate Prisma Client before the migration preflight imports it`);
  }
});

test('Vercel production workflows target the configured project without user-scoped link resolution', () => {
  for (const [path, requiredCommands] of [
    ['../../.github/workflows/deploy-production.yml', ['vercel pull --yes --environment=production', 'vercel build --prod', 'vercel deploy --prebuilt --prod', 'vercel inspect']],
    ['../../.github/workflows/production-rollback.yml', ['vercel promote']],
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /VERCEL_ORG_ID:\s*\$\{\{ vars\.VERCEL_ORG_ID \}\}/, `${path} must target the configured team`);
    assert.match(source, /VERCEL_PROJECT_ID:\s*\$\{\{ vars\.VERCEL_PROJECT_ID \}\}/, `${path} must target the configured project`);
    assert.doesNotMatch(source, /vercel link\b|--scope\s+"\$VERCEL_ORG_ID"/, `${path} must not trigger user-level scope resolution`);
    for (const command of requiredCommands) {
      assert.ok(source.includes(command), `${path} must retain ${command}`);
    }
  }
});
