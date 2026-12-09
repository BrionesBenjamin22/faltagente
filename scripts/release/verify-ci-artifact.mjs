import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function verifyCiArtifact({ packagePath, manifestPath, expectedCommit, expectedRunId }) {
  if (!/^[0-9a-f]{40}$/.test(expectedCommit ?? '') || !/^\d+$/.test(expectedRunId ?? '')) {
    throw new Error('A full commit SHA and CI run ID are required.');
  }
  const [manifestText, packageBytes, checksumText] = await Promise.all([
    readFile(manifestPath, 'utf8'),
    readFile(packagePath),
    readFile(`${packagePath}.sha256`, 'utf8'),
  ]);
  let manifest;
  try { manifest = JSON.parse(manifestText); }
  catch { throw new Error('The CI artifact manifest is invalid JSON.'); }
  const digest = createHash('sha256').update(packageBytes).digest('hex');
  if (checksumText.trimEnd() !== `${digest}  azure-functions.zip`) {
    throw new Error('The artifact checksum sidecar does not match the package digest.');
  }
  if (manifest.schemaVersion !== 1 || manifest.commit !== expectedCommit ||
      manifest.ciRunId !== expectedRunId || !/^\d+$/.test(manifest.ciRunAttempt ?? '') ||
      manifest.package?.file !== 'azure-functions.zip' || manifest.package?.sha256 !== digest) {
    throw new Error('The artifact provenance or package digest does not match the triggering CI run.');
  }
  return { commit: manifest.commit, ciRunId: manifest.ciRunId, ciRunAttempt: manifest.ciRunAttempt, sha256: digest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [, , packagePath, manifestPath] = process.argv;
    const result = await verifyCiArtifact({ packagePath, manifestPath, expectedCommit: process.env.EXPECTED_COMMIT, expectedRunId: process.env.EXPECTED_RUN_ID });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
