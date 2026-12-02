import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { calculateNextVersion, calculateVersionFromGit, parseVersion } from '../release/version.mjs';
import { groupReleaseNotes } from '../release/release-notes.mjs';

test('bumps minor for feat and patch for fixes and other changes', () => {
  assert.equal(calculateNextVersion('0.1.0', ['feat(matches): add search', 'fix(api): handle error']), '0.2.0');
  assert.equal(calculateNextVersion('0.1.0', ['fix(api): handle error', 'docs: explain setup']), '0.1.1');
});

test('treats breaking changes during 0.x as a minor bump', () => {
  assert.equal(calculateNextVersion('0.4.7', ['feat(api)!: change contract']), '0.5.0');
  assert.equal(calculateNextVersion('0.4.7', ['chore: refactor\n\nBREAKING CHANGE: data format']), '0.5.0');
});

test('treats breaking changes after 1.0 as a major bump', () => {
  assert.equal(calculateNextVersion('1.2.3', ['fix(api)!: remove field']), '2.0.0');
});

test('rejects malformed versions and empty release ranges', () => {
  assert.throws(() => parseVersion('01.2.3'), /Invalid release version/);
  assert.throws(() => calculateNextVersion('0.1.0', []), /No commits/);
});

test('groups release notes by change type without merge commits or author metadata', () => {
  assert.equal(groupReleaseNotes(['feat(matches): publish games', 'fix(api): handle timeout', 'refactor: simplify config']),
    '### Nuevas funcionalidades\n- publish games (matches)\n\n### Correcciones\n- handle timeout (api)\n\n### Otros cambios\n- refactor: simplify config');
});

test('calculates only non-merge commits after the supplied release tag', () => {
  const repo = mkdtempSync(join(tmpdir(), 'falta-gente-semver-'));
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  try {
    git('init', '-q');
    git('config', 'user.name', 'CI test');
    git('config', 'user.email', 'ci@example.invalid');
    git('commit', '--allow-empty', '-m', 'chore: baseline');
    git('tag', 'v0.1.0');
    git('commit', '--allow-empty', '-m', 'feat(web): add page');
    git('commit', '--allow-empty', '-m', 'fix(api): handle null');
    assert.equal(calculateVersionFromGit('v0.1.0', 'HEAD', repo), '0.2.0');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
