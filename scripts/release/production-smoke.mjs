import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const timeoutMs = 30_000;

function httpsOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Production smoke target must be a complete HTTPS origin.'); }
  if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) {
    throw new Error('Production smoke target must be an HTTPS origin without credentials or path.');
  }
  return url;
}

async function request(base, path, init = {}, requestTimeoutMs = timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
  try { return await fetch(new URL(path, base), { redirect: 'manual', ...init, signal: controller.signal }); }
  catch { throw new Error(`Production smoke request failed for ${path}.`); }
  finally { clearTimeout(timer); }
}

export async function waitForReady({ baseUrl, fetchImpl = request, now = Date.now, sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)) }) {
  const base = httpsOrigin(baseUrl);
  const deadline = now() + 180_000;
  while (now() < deadline) {
    try {
      const response = await fetchImpl(base, '/health', { method: 'GET' }, Math.min(timeoutMs, deadline - now()));
      if (response.status === 200 && now() <= deadline) return;
    } catch { /* A cold start may reject connections until the deadline. */ }
    const remaining = deadline - now();
    if (remaining > 0) await sleep(Math.min(5_000, remaining));
  }
  throw new Error('API did not become available within three minutes.');
}

export async function smokeApi({ baseUrl, frontendOrigin, fetchImpl = request }) {
  const base = httpsOrigin(baseUrl);
  const frontend = httpsOrigin(frontendOrigin);
  const call = (path, init) => fetchImpl(base, path, init);

  const health = await call('/health');
  if (health.status !== 200 || (await health.json()).status !== 'ok') throw new Error('API health check failed.');
  const catalog = await call('/api/v1/sports');
  const catalogBody = catalog.status === 200 ? await catalog.json() : null;
  if (!Array.isArray(catalogBody?.items)) throw new Error('Database-backed catalog check failed.');

  const session = await call('/api/v1/auth/session');
  const sessionBody = session.status === 200 ? await session.json() : null;
  if (sessionBody?.authenticated !== false) throw new Error('Anonymous session check failed.');

  const csrf = await call('/api/v1/auth/csrf');
  const csrfBody = csrf.status === 200 ? await csrf.json() : null;
  if (typeof csrfBody?.csrfToken !== 'string' || !csrfBody.csrfToken) throw new Error('CSRF token issuance check failed.');
  const setCookies = csrf.headers.getSetCookie?.() ?? [];
  if (setCookies.length < 2 || setCookies.some((cookie) => !/;\s*HttpOnly/i.test(cookie) || !/;\s*Secure/i.test(cookie) || !/;\s*SameSite=Lax/i.test(cookie) || !/;\s*Path=\//i.test(cookie))) {
    throw new Error('CSRF cookies are missing required production attributes.');
  }

  const hostileOrigin = await call('/api/v1/auth/refresh', { method: 'POST', headers: { Origin: 'https://invalid.example', 'X-CSRF-Token': csrfBody.csrfToken } });
  if (hostileOrigin.status !== 403) throw new Error('Untrusted Origin was not rejected.');
  const missingCsrf = await call('/api/v1/auth/refresh', { method: 'POST', headers: { Origin: frontend.origin } });
  if (missingCsrf.status !== 403) throw new Error('A mutating request without CSRF was not rejected.');
  return { health: 'ok', catalogItems: catalogBody.items.length, anonymousSession: true, secureCsrfCookies: true, csrfRejected: true, originRejected: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.slice(2).some((arg) => arg !== '--wait-ready') || process.argv.slice(2).length > 1) throw new Error('Invalid production smoke arguments.');
    if (process.argv[2] === '--wait-ready') await waitForReady({ baseUrl: process.env.SMOKE_API_ORIGIN });
    const result = await smokeApi({ baseUrl: process.env.SMOKE_API_ORIGIN, frontendOrigin: process.env.SMOKE_FRONTEND_ORIGIN });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
