import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function gh(args, { allowFailure = false } = {}) {
  try { return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch (error) {
    if (allowFailure) return null;
    throw new Error('GitHub release operation failed; no published artifact was replaced.');
  }
}

function sha256(path) { return createHash('sha256').update(readFileSync(path)).digest('hex'); }

function verifyPackageChecksum(assetPaths) {
  const packagePath = assetPaths.find((path) => basename(path) === 'azure-functions.zip');
  const checksumPath = assetPaths.find((path) => basename(path) === 'azure-functions.zip.sha256');
  const digest = sha256(packagePath);
  const checksum = readFileSync(checksumPath, 'utf8').trimEnd();
  if (checksum !== `${digest}  azure-functions.zip`) {
    throw new Error('The API package checksum sidecar does not match the package bytes.');
  }
}

function resolveTag(tag, commit, repository, runGh) {
  const ref = runGh(['api', `repos/${repository}/git/ref/tags/${tag}`, '--jq', '.object.sha'], { allowFailure: true });
  if (ref) {
    const type = runGh(['api', `repos/${repository}/git/ref/tags/${tag}`, '--jq', '.object.type']);
    const target = type === 'tag' ? runGh(['api', `repos/${repository}/git/tags/${ref}`, '--jq', '.object.sha']) : ref;
    if (target !== commit) throw new Error('Existing release tag points to a different commit; the tag was left untouched.');
    return;
  }
  const tagObject = runGh(['api', '-X', 'POST', `repos/${repository}/git/tags`, '-f', `tag=${tag}`, '-f', `message=Falta Gente ${tag}`, '-f', `object=${commit}`, '-f', 'type=commit', '--jq', '.sha']);
  runGh(['api', '-X', 'POST', `repos/${repository}/git/refs`, '-f', `ref=refs/tags/${tag}`, '-f', `sha=${tagObject}`]);
}

function verifyAssets(tag, repository, assetPaths, runGh) {
  const release = runGh(['release', 'view', tag, '--repo', repository, '--json', 'isDraft,assets,url'], { allowFailure: true });
  if (!release) return { exists: false, isDraft: false };
  const data = JSON.parse(release);
  const known = new Set((data.assets ?? []).map((asset) => asset.name));
  const missing = assetPaths.filter((path) => !known.has(basename(path)));
  if (known.size) {
    const folder = mkdtempSync(join(tmpdir(), 'falta-gente-release-assets-'));
    try {
      for (const path of assetPaths.filter((asset) => known.has(basename(asset)))) {
        runGh(['release', 'download', tag, '--repo', repository, '--pattern', basename(path), '--dir', folder]);
        if (sha256(path) !== sha256(join(folder, basename(path)))) {
          throw new Error(`Existing release asset ${basename(path)} differs; published content was not replaced.`);
        }
      }
    } finally { rmSync(folder, { recursive: true, force: true }); }
  }
  return { exists: true, isDraft: data.isDraft, missing };
}

export function publishRelease({ tag, commit, repository, assetPaths, notesPath, runGh = gh }) {
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag) || !/^[0-9a-f]{40}$/.test(commit) || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error('Release tag, commit, or repository is invalid.');
  }
  if (assetPaths.length !== 3 || assetPaths.some((path) => !['azure-functions.zip', 'azure-functions.zip.sha256', 'release-manifest.json'].includes(basename(path)))) {
    throw new Error('Release must include the API ZIP, its checksum, and deployment manifest.');
  }
  for (const path of assetPaths) readFileSync(path);
  verifyPackageChecksum(assetPaths);
  resolveTag(tag, commit, repository, runGh);
  const state = verifyAssets(tag, repository, assetPaths, runGh);
  if (!state.exists) {
    runGh(['release', 'create', tag, ...assetPaths, '--repo', repository, '--draft', '--verify-tag', '--title', `Falta Gente ${tag}`, '--notes-file', notesPath]);
  } else if (state.isDraft && state.missing.length) {
    for (const path of state.missing) runGh(['release', 'upload', tag, path, '--repo', repository]);
  } else if (!state.isDraft && state.missing.length) {
    throw new Error('Published release is missing required artifacts; immutable release was left unchanged.');
  }
  const after = runGh(['release', 'view', tag, '--repo', repository, '--json', 'isDraft,assets']);
  const released = JSON.parse(after);
  if (released.assets.length < assetPaths.length) throw new Error('Release draft is incomplete; it was not published.');
  if (released.isDraft) runGh(['release', 'edit', tag, '--repo', repository, '--draft=false', '--latest']);
  return { tag, commit, published: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [tag, commit, repository, notesPath, ...assetPaths] = process.argv.slice(2);
    if (!tag || !commit || !repository || !notesPath || assetPaths.length !== 3) {
      throw new Error('Release tag, commit, repository, notes, and three assets are required.');
    }
    const resolvedAssets = assetPaths.map((path) => resolve(path));
    publishRelease({ tag, commit, repository, notesPath: resolve(notesPath), assetPaths: resolvedAssets });
    console.log(`Release ${tag} is published with immutable assets.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
