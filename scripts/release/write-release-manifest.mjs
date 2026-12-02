import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

function required(name, pattern) {
  const value = process.env[name] ?? '';
  if (!pattern.test(value)) throw new Error(`Release manifest input ${name} is missing or invalid.`);
  return value;
}

const origin = (name) => {
  const value = required(name, /^https:\/\//);
  const url = new URL(value);
  if (url.origin !== value || url.username || url.password) throw new Error(`Release manifest input ${name} must be an HTTPS origin.`);
  return value;
};

const rawVersion = required('RELEASE_VERSION', /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const version = rawVersion.startsWith('v') ? rawVersion : `v${rawVersion}`;
const commit = required('RELEASE_COMMIT', /^[0-9a-f]{40}$/);
const ciRunId = required('RELEASE_CI_RUN_ID', /^\d+$/);
const azureDeploymentId = required('RELEASE_AZURE_DEPLOYMENT_ID', /^\S{1,1024}$/);
const vercelDeploymentId = required('RELEASE_VERCEL_DEPLOYMENT_ID', /^\S{1,300}$/);
const vercelDeploymentUrl = origin('RELEASE_VERCEL_DEPLOYMENT_URL');
const azureApiOrigin = origin('RELEASE_AZURE_API_ORIGIN');
const packagePath = process.env.RELEASE_PACKAGE_PATH ?? 'artifacts/functions/azure-functions.zip';
const outputPath = process.env.RELEASE_MANIFEST_PATH ?? 'release-manifest.json';
const packageSha256 = createHash('sha256').update(await readFile(packagePath)).digest('hex');
const manifest = {
  schemaVersion: 1,
  version,
  commit,
  ciRunId,
  azureDeploymentId,
  azureApiOrigin,
  vercelDeploymentId,
  vercelDeploymentUrl,
  apiPackage: { file: 'azure-functions.zip', sha256: packageSha256 },
};
await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
console.log(`Release manifest written for ${version} (${commit.slice(0, 7)}).`);
