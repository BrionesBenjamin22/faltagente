import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const semverPattern = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function parseVersion(value) {
  const match = semverPattern.exec(value);
  if (!match) throw new Error(`Invalid release version: ${value}`);
  return match.slice(1).map(Number);
}

export function calculateNextVersion(baseVersion, commits) {
  const [major, minor, patch] = parseVersion(baseVersion);
  if (!commits.length) throw new Error('No commits exist after the latest published release.');

  const breaking = commits.some((message) => /(?:^|\n)BREAKING CHANGE:|^[a-z]+(?:\([^\n)]*\))?!:/m.test(message));
  const feature = commits.some((message) => /^feat(?:\([^\n)]*\))?:/m.test(message));
  if (major === 0 && breaking) return `0.${minor + 1}.0`;
  if (major > 0 && breaking) return `${major + 1}.0.0`;
  if (feature) return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function commitsSince(baseRef, targetRef = 'HEAD', cwd = process.cwd()) {
  if (!/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(baseRef)) {
    throw new Error('The published release must be identified by a SemVer tag.');
  }
  try {
    return execFileSync('git', ['log', '--no-merges', '--format=%B%x00', `${baseRef}..${targetRef}`], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).split('\0').map((message) => message.trim()).filter(Boolean);
  } catch {
    throw new Error('The published release tag or target commit is unavailable locally.');
  }
}

export function calculateVersionFromGit(baseRef, targetRef = 'HEAD', cwd = process.cwd()) {
  return calculateNextVersion(baseRef, commitsSince(baseRef, targetRef, cwd));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , baseRef, targetRef = 'HEAD'] = process.argv;
  if (!baseRef) {
    console.error('Usage: node scripts/release/version.mjs <latest-published-tag> [target-commit]');
    process.exitCode = 2;
  } else {
    try { console.log(calculateVersionFromGit(baseRef, targetRef)); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
