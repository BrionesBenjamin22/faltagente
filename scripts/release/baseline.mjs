import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const BASELINE = Object.freeze({
  version: 'v0.1.0',
  commit: '8d54c77452b840e9fc20e733bc75c4f1bd79d211',
  packageSha256: '147d9c5676e8f3431574b691047d65388d8902c40fb6551f8b2723e2ea38fb7e',
  vercelDeploymentId: 'dpl_DCRNss5TUNpdoSF8u4Lihwef3qZ8',
  vercelProjectId: 'prj_AS6Ymmdk5qPyIzcTAOlQyVNklv4g',
  vercelDeploymentUrl: 'https://falta-gente-4fxl3bfy4-benjabriones004-4187s-projects.vercel.app',
});

const fail = (message) => { throw new Error(message); };
const exact = (actual, expected, label) => {
  if (actual !== expected) fail(`${label} does not match the approved production baseline.`);
};

export function validateBaselineEvidence(evidence, packageBytes, baseline = BASELINE) {
  if (!evidence || !packageBytes) fail('Baseline evidence and the original API package are required.');
  const digest = createHash('sha256').update(packageBytes).digest('hex');
  exact(evidence.commit, baseline.commit, 'Candidate commit');
  exact(evidence.version, baseline.version, 'Release version');
  exact(evidence.ci?.commit, baseline.commit, 'CI commit');
  exact(evidence.ci?.branch, 'main', 'CI branch');
  exact(evidence.ci?.conclusion, 'success', 'CI conclusion');
  if (!['push', 'workflow_dispatch'].includes(evidence.ci?.event)) fail('CI must be a successful main run outside pull requests.');
  exact(evidence.ci?.workflowName, 'CI', 'CI workflow');
  if (!/^\d+$/.test(evidence.ci?.runId ?? '')) fail('A real successful CI run ID is required.');
  exact(evidence.azure?.activeDeploymentId, evidence.azure?.deployment?.id, 'Active Azure deployment');
  exact(evidence.azure?.deployment?.status, 4, 'Azure deployment status');
  exact(evidence.azure?.deployment?.complete, true, 'Azure deployment completion');
  if (typeof evidence.azure?.deployment?.sourcePackageUri !== 'string' ||
      !/^https:\/\/[^/?#]+\/packages\/release-[A-Za-z0-9-]+\.zip(?:\?|$)/.test(evidence.azure.deployment.sourcePackageUri)) {
    fail('The active Azure deployment does not identify its original release package.');
  }
  exact(evidence.azure?.appName, baseline.azureAppName ?? 'falta-gente-val-88b74fe6', 'Azure Function App');
  exact(evidence.azure?.subscriptionId, baseline.azureSubscriptionId ?? 'b138db92-852c-441e-b490-7166d40a191a', 'Azure subscription');
  exact(digest, baseline.packageSha256, 'Original API package digest');
  exact(evidence.azure?.packageSha256, digest, 'Azure package digest');
  exact(evidence.vercel?.id, baseline.vercelDeploymentId, 'Vercel deployment');
  exact(evidence.vercel?.projectId, baseline.vercelProjectId, 'Vercel project');
  exact(evidence.vercel?.readyState, 'READY', 'Vercel deployment status');
  exact(evidence.vercel?.target, 'production', 'Vercel deployment target');
  exact(evidence.vercel?.meta?.githubCommitSha, baseline.commit, 'Vercel source commit');
  if (!/^https:\/\/[a-z0-9.-]+\.vercel\.app$/.test(evidence.vercel?.url ?? '')) fail('Vercel production URL is invalid.');
  // url is the provider's canonical deployment address; custom meta fields may be absent.
  if (evidence.vercel?.meta?.urlHostname !== undefined) {
    exact(evidence.vercel.meta.urlHostname, new URL(baseline.vercelDeploymentUrl).hostname, 'Vercel deployment hostname metadata');
  }
  exact(evidence.vercel?.url, baseline.vercelDeploymentUrl, 'Vercel deployment URL');

  const state = evidence.privateState;
  if (!state || Object.keys(state).length === 0 ||
      (!state.current && !state.previous && !state.operation)) return { mode: 'initialize', digest };
  if (state.operation?.status === 'release-pending') {
    const current = state.current;
    if (current?.version !== baseline.version || current?.commit !== baseline.commit ||
        current?.apiPackageSha256 !== digest || current?.azureDeploymentId !== evidence.azure.activeDeploymentId ||
        current?.apiPackageBlob !== evidence.azure.packageBlobName ||
        current?.vercelDeploymentId !== baseline.vercelDeploymentId || current?.vercelDeploymentUrl !== evidence.vercel.url ||
        current?.ciRunId !== evidence.ci.runId || state.operation?.releaseTag !== baseline.version ||
        !/^[A-Za-z0-9._:-]{1,200}$/.test(state.operation?.id ?? '')) {
      fail('A release-pending state exists for a different operation; no retry was started.');
    }
    return { mode: 'retry', digest, operationId: state.operation.id };
  }
  fail(state.current?.releaseStatus === 'published'
    ? 'The baseline is already published in private production state.'
    : 'Private production state is not empty or a retry of this exact baseline.');
}

export async function writeBaselineManifest({ evidence, packagePath, outputPath, checksumPath }) {
  const bytes = await readFile(packagePath);
  const { digest } = validateBaselineEvidence(evidence, bytes);
  const manifest = {
    schemaVersion: 1,
    version: BASELINE.version,
    commit: BASELINE.commit,
    ciRunId: evidence.ci.runId,
    azureDeploymentId: evidence.azure.activeDeploymentId,
    azureApiOrigin: evidence.azure.apiOrigin,
    vercelDeploymentId: evidence.vercel.id,
    vercelDeploymentUrl: evidence.vercel.url,
    apiPackage: { file: 'azure-functions.zip', sha256: digest },
    provenance: 'Legacy CI had no downloadable package artifact; package was recovered from the active Azure deployment and matched to recorded deployment evidence.',
  };
  await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await writeFile(checksumPath, `${digest}  azure-functions.zip\n`, { encoding: 'utf8', mode: 0o600 });
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [evidencePath, packagePath, outputPath, checksumPath] = process.argv.slice(2);
    if (!evidencePath || !packagePath || !outputPath || !checksumPath) fail('Evidence, package, manifest, and checksum paths are required.');
    const evidence = JSON.parse(await readFile(evidencePath, 'utf8'));
    const manifest = await writeBaselineManifest({ evidence, packagePath, outputPath, checksumPath });
    console.log(`Validated ${manifest.version} baseline evidence and wrote release assets.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
