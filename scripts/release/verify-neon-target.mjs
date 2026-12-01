import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const API = 'https://console.neon.tech/api/v2';

async function getJson(path, { apiKey, fetchImpl }) {
  let response;
  try {
    response = await fetchImpl(`${API}${path}`, {
      method: 'GET',
      headers: { accept: 'application/json', authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error('Neon target verification request failed.');
  }
  if (!response.ok) throw new Error('Neon target verification request failed.');
  try { return await response.json(); } catch { throw new Error('Neon target verification response was invalid.'); }
}

export async function verifyNeonTarget({ apiKey, projectId, branchId, endpointId, databaseName, fetchImpl = fetch, now = new Date() }) {
  if (![apiKey, projectId, branchId, endpointId, databaseName].every((value) => typeof value === 'string' && value.trim())) {
    throw new Error('Neon API key and exact production project, branch, endpoint and database are required.');
  }
  const p = encodeURIComponent(projectId);
  const b = encodeURIComponent(branchId);
  const [projectResponse, branchResponse, endpointResponse, databaseResponse] = await Promise.all([
    getJson(`/projects/${p}`, { apiKey, fetchImpl }),
    getJson(`/projects/${p}/branches/${b}`, { apiKey, fetchImpl }),
    getJson(`/projects/${p}/endpoints`, { apiKey, fetchImpl }),
    getJson(`/projects/${p}/branches/${b}/databases`, { apiKey, fetchImpl }),
  ]);
  const project = projectResponse?.project;
  const branch = branchResponse?.branch;
  const endpoints = endpointResponse?.endpoints;
  const databases = databaseResponse?.databases;
  const endpoint = Array.isArray(endpoints) ? endpoints.find((entry) => entry.id === endpointId) : null;
  const database = Array.isArray(databases) ? databases.find((entry) => entry.name === databaseName) : null;
  const rawHost = endpoint?.host;
  let pooledHostname = null;
  if (typeof rawHost === 'string' && rawHost.endsWith('.neon.tech')) {
    if (rawHost.startsWith(`${endpointId}-pooler.`)) pooledHostname = rawHost;
    else if (rawHost.startsWith(`${endpointId}.`)) pooledHostname = `${endpointId}-pooler.${rawHost.slice(endpointId.length + 1)}`;
  }
  if (project?.id !== projectId || branch?.id !== branchId || branch?.project_id !== projectId ||
      !endpoint || endpoint.branch_id !== branchId || !pooledHostname || !database || database.branch_id && database.branch_id !== branchId) {
    throw new Error('Live Neon project, branch, endpoint host or database does not match configured production.');
  }
  const checkedAt = now.toISOString();
  return { source: 'NeonAPI', projectId, branchId, endpointId, databaseName, hostname: pooledHostname, checkedAt };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const evidence = await verifyNeonTarget({
      apiKey: process.env.NEON_API_KEY,
      projectId: process.env.NEON_PROJECT_ID,
      branchId: process.env.NEON_BRANCH_ID,
      endpointId: process.env.NEON_ENDPOINT_ID,
      databaseName: process.env.NEON_DATABASE,
    });
    await writeFile(process.env.NEON_EVIDENCE_FILE || 'neon-evidence.json', `${JSON.stringify(evidence)}\n`, { mode: 0o600 });
    process.stdout.write('Neon production target verified from the live API.\n');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
