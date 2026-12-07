import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateBaselineEvidence } from '../release/baseline.mjs';

const packageBytes = Buffer.from('original production package fixture');
const digest = createHash('sha256').update(packageBytes).digest('hex');
const baseline = {
  version: 'v0.1.0',
  commit: '8d54c77452b840e9fc20e733bc75c4f1bd79d211',
  packageSha256: digest,
  vercelDeploymentId: 'vercel-production-1',
  vercelProjectId: 'project-production-1',
  vercelDeploymentUrl: 'https://baseline-project.vercel.app',
  azureAppName: 'falta-gente-val-88b74fe6',
  azureSubscriptionId: 'b138db92-852c-441e-b490-7166d40a191a',
};

function evidence() {
  return {
    version: baseline.version,
    commit: baseline.commit,
    ci: { runId: '123456', commit: baseline.commit, branch: 'main', conclusion: 'success', event: 'push', workflowName: 'CI' },
    azure: {
      appName: baseline.azureAppName,
      subscriptionId: baseline.azureSubscriptionId,
      activeDeploymentId: 'azure-deployment-1',
      deployment: { id: 'azure-deployment-1', status: 4, complete: true, sourcePackageUri: 'https://storage.example/packages/release-abc123.zip' },
      packageSha256: digest,
      apiOrigin: 'https://falta-gente-val-88b74fe6.azurewebsites.net',
    },
    vercel: {
      id: baseline.vercelDeploymentId,
      projectId: baseline.vercelProjectId,
      readyState: 'READY',
      target: 'production',
      meta: { githubCommitSha: baseline.commit },
      url: baseline.vercelDeploymentUrl,
    },
    privateState: {},
  };
}

const validate = (input = evidence(), bytes = packageBytes) => validateBaselineEvidence(input, bytes, baseline);

test('accepts verified baseline evidence when the private registry is empty', () => {
  assert.deepEqual(validate(), { mode: 'initialize', digest });
});

test('accepts canonical Vercel URL without optional hostname metadata and rejects conflicting metadata', () => {
  const withoutMetadata = evidence();
  assert.equal(Object.hasOwn(withoutMetadata.vercel.meta, 'urlHostname'), false);
  assert.deepEqual(validate(withoutMetadata), { mode: 'initialize', digest });
  const matchingMetadata = evidence();
  matchingMetadata.vercel.meta.urlHostname = new URL(baseline.vercelDeploymentUrl).hostname;
  assert.deepEqual(validate(matchingMetadata), { mode: 'initialize', digest });
  const conflictingMetadata = evidence();
  conflictingMetadata.vercel.meta.urlHostname = 'another-project.vercel.app';
  assert.throws(() => validate(conflictingMetadata), /hostname metadata/);
});

test('rejects a different deployment or canonical URL even when hostname metadata is absent', () => {
  const differentDeployment = evidence();
  differentDeployment.vercel.id = 'another-deployment';
  assert.throws(() => validate(differentDeployment), /Vercel deployment/);
  const differentUrl = evidence();
  differentUrl.vercel.url = 'https://another-project.vercel.app';
  assert.throws(() => validate(differentUrl), /Vercel deployment URL/);
  const unsafeUrl = evidence();
  unsafeUrl.vercel.url = `${baseline.vercelDeploymentUrl}?token=fixture`;
  assert.throws(() => validate(unsafeUrl), /production URL is invalid/);
});

test('rejects a candidate or CI run for another commit', () => {
  const input = evidence();
  input.commit = 'a'.repeat(40);
  assert.throws(() => validate(input), /Candidate commit/);
  const wrongCi = evidence();
  wrongCi.ci.commit = 'b'.repeat(40);
  assert.throws(() => validate(wrongCi), /CI commit/);
});

test('rejects failed, non-main, or pull request CI evidence', () => {
  for (const [key, value] of [['conclusion', 'failure'], ['branch', 'feature/test'], ['event', 'pull_request']]) {
    const input = evidence();
    input.ci[key] = value;
    assert.throws(() => validate(input), /CI/);
  }
  const noRun = evidence();
  noRun.ci.runId = '';
  assert.throws(() => validate(noRun), /run ID/);
});

test('rejects the wrong active Azure deployment and incomplete deployment state', () => {
  const wrongId = evidence();
  wrongId.azure.deployment.id = 'different-deployment';
  assert.throws(() => validate(wrongId), /Active Azure deployment/);
  const incomplete = evidence();
  incomplete.azure.deployment.complete = false;
  assert.throws(() => validate(incomplete), /completion/);
});

test('rejects a package whose bytes do not match the deployment digest', () => {
  assert.throws(() => validate(evidence(), Buffer.from('different package')), /Original API package digest/);
  const falseRecordedDigest = evidence();
  falseRecordedDigest.azure.packageSha256 = '0'.repeat(64);
  assert.throws(() => validate(falseRecordedDigest), /Azure package digest/);
});

test('rejects a Vercel deployment from another project or commit', () => {
  const wrongProject = evidence();
  wrongProject.vercel.projectId = 'other-project';
  assert.throws(() => validate(wrongProject), /Vercel project/);
  const wrongCommit = evidence();
  wrongCommit.vercel.meta.githubCommitSha = 'f'.repeat(40);
  assert.throws(() => validate(wrongCommit), /Vercel source commit/);
});

test('rejects already published and unrelated non-empty production state', () => {
  const published = evidence();
  published.privateState = { current: { version: baseline.version, commit: baseline.commit, releaseStatus: 'published' } };
  assert.throws(() => validate(published), /already published/);
  const unrelated = evidence();
  unrelated.privateState = { current: { version: 'v0.2.0' }, operation: null };
  assert.throws(() => validate(unrelated), /not empty/);
});

test('allows reinitialization after abort leaves only an empty registry envelope', () => {
  const aborted = evidence();
  aborted.privateState = { schemaVersion: 1, previous: null, current: null, operation: null };
  assert.deepEqual(validate(aborted), { mode: 'initialize', digest });
});

test('allows retry only for matching release-pending baseline evidence', () => {
  const retry = evidence();
  retry.privateState = {
    current: {
      version: baseline.version,
      commit: baseline.commit,
      apiPackageSha256: digest,
      apiPackageBlob: retry.azure.packageBlobName,
      azureDeploymentId: retry.azure.activeDeploymentId,
      vercelDeploymentId: baseline.vercelDeploymentId,
      vercelDeploymentUrl: retry.vercel.url,
      ciRunId: retry.ci.runId,
    },
    operation: { id: 'baseline-op-123', status: 'release-pending', releaseTag: baseline.version },
  };
  assert.deepEqual(validate(retry), { mode: 'retry', digest, operationId: 'baseline-op-123' });
  retry.privateState.current.azureDeploymentId = 'another-deployment';
  assert.throws(() => validate(retry), /different operation/);
});
