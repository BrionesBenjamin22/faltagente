import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function verifyVercelDeployment(deployment, { commit, projectId, expectedUrl }) {
  const deployedCommit = deployment?.gitSource?.sha ?? deployment?.meta?.githubCommitSha;
  if (!commit || deployedCommit !== commit) throw new Error('Staged Vercel deployment commit provenance is missing or mismatched.');
  if (deployment.readyState !== 'READY' || deployment.target !== 'production') {
    throw new Error('Staged Vercel deployment is not READY for production.');
  }
  if (!projectId || deployment.project?.id !== projectId) throw new Error('Staged deployment belongs to another Vercel project.');
  const id = deployment.id ?? deployment.uid;
  const rawUrl = deployment.url ?? deployment.hostname;
  const url = typeof rawUrl === 'string' && rawUrl.startsWith('https://') ? rawUrl : `https://${rawUrl ?? ''}`;
  const alternateUrl = deployment.url && deployment.hostname
    ? (deployment.hostname.startsWith('https://') ? deployment.hostname : `https://${deployment.hostname}`)
    : null;
  const normalizedExpectedUrl = typeof expectedUrl === 'string' && expectedUrl.startsWith('https://') ? expectedUrl : `https://${expectedUrl ?? ''}`;
  if (typeof id !== 'string' || !id || !/^https:\/\/[a-z0-9.-]+\.vercel\.app$/i.test(url) || url !== normalizedExpectedUrl || (alternateUrl && alternateUrl !== url)) {
    throw new Error('Staged Vercel deployment identity or URL is invalid.');
  }
  return { id, url };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const deployment = JSON.parse(await readFile(process.argv[2], 'utf8'));
    const result = verifyVercelDeployment(deployment, { commit: process.env.CANDIDATE, projectId: process.env.VERCEL_PROJECT_ID, expectedUrl: process.argv[3] });
    process.stdout.write(`id=${result.id}\nurl=https://${result.url.replace(/^https:\/\//, '')}\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
