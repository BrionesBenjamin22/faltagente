import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { loadFile, validateConnections } from '../neon/run.mjs';
import { assertValidationRuntime } from './validation-target.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const endpoint = 'ep-raspy-dew-b664weuy.c-2.sa-east-1.aws.neon.tech';
const branchId = 'br-floral-brook-b6s0r9fg';
const origin = 'https://falta-gente-web.vercel.app';
function check(condition, message) { if (!condition) throw new Error(message); }

export function parseArguments(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--apply' && !options.apply) options.apply = true;
    else if (['--url', '--branch-id', '--subscription-id'].includes(args[i]) && args[i + 1] && !args[i + 1].startsWith('--')) {
      const key = args[i].slice(2);
      check(!options[key], 'Duplicate validation argument.');
      options[key] = args[++i];
    } else throw new Error('Use --apply --url <isolated-Azure-origin> --branch-id <verified-branch> --subscription-id <Azure-subscription-UUID>.');
  }
  check(options.apply, 'Isolated fixture writes require --apply.');
  check(typeof options['subscription-id'] === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(options['subscription-id']),
    'An explicit Azure subscription UUID is required.');
  return options;
}

export function validateTarget(options, values) {
  check(options['branch-id'] === branchId, 'Only the verified azure-validation branch is supported.');
  let url;
  try { url = new URL(options.url); } catch { throw new Error('An explicit isolated Azure HTTPS origin is required.'); }
  check(url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.search && !url.hash && url.pathname === '/'
    && /^falta-gente-val-88b74fe6(?:-[a-z0-9-]+)?(?:\.brazilsouth-\d+)?\.azurewebsites\.net$/.test(url.hostname),
  'Only the approved validation Function App HTTPS origin is supported.');
  const connections = validateConnections(values);
  check(new URL(connections.direct).hostname === endpoint
    && new URL(connections.pooled).hostname === endpoint.replace('.', '-pooler.')
    && new URL(connections.direct).pathname === '/neondb'
    && (new URL(connections.direct).searchParams.get('schema') || 'public') === 'public',
  'Both database URLs must use the exact verified isolated Neon endpoint.');
  return { baseUrl: url.origin, connections };
}

export class CookieJar {
  values = new Map();
  accept(headers) {
    for (const line of headers.getSetCookie()) {
      const first = line.split(';', 1)[0];
      const split = first.indexOf('=');
      check(split > 0, 'Malformed response cookie.');
      const name = first.slice(0, split), value = first.slice(split + 1);
      if (!value || /;\s*max-age=0(?:;|$)/i.test(line)) this.values.delete(name);
      else this.values.set(name, value);
    }
  }
  header() { return [...this.values].map(([name, value]) => `${name}=${value}`).join('; '); }
}

export function validateAuthCookies(headers) {
  const lines = headers.getSetCookie();
  for (const name of ['__Host-furvo-access', '__Host-furvo-refresh']) {
    const line = lines.find(value => value.startsWith(name + '='));
    check(line && /;\s*secure(?:;|$)/i.test(line) && /;\s*httponly(?:;|$)/i.test(line)
      && /;\s*path=\/(?:;|$)/i.test(line) && /;\s*samesite=lax(?:;|$)/i.test(line)
      && !/;\s*domain=/i.test(line), 'Authentication cookies must preserve the production security attributes.');
  }
}

export class Browser {
  jar = new CookieJar();
  constructor(baseUrl, transport = fetch) { this.baseUrl = baseUrl; this.transport = transport; }
  async request(path, { method = 'GET', body, csrf, expected, requestOrigin = origin } = {}) {
    check(path.startsWith('/') && !path.startsWith('//'), 'Only relative API paths are supported.');
    const headers = { origin: requestOrigin, cookie: this.jar.header() };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (csrf) headers['x-csrf-token'] = csrf;
    let response;
    try {
      response = await this.transport(this.baseUrl + path, { method, headers,
        body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(90_000) });
    } catch { throw new Error('Remote API transport failed; diagnostics suppressed.'); }
    this.jar.accept(response.headers);
    let data;
    try { data = response.status === 204 ? null : await response.json(); }
    catch { throw new Error('Remote API returned a non-JSON response.'); }
    if (expected !== undefined) check([expected].flat().includes(response.status), `Unexpected HTTP status for ${method} ${path}: ${response.status}.`);
    return { status: response.status, data, headers: response.headers };
  }
  async mutate(path, body, expected = 200) {
    const issued = await this.request('/api/v1/auth/csrf', { expected: 200 });
    check(typeof issued.data.csrfToken === 'string', 'CSRF issuance failed.');
    return this.request(path, { method: 'POST', body, csrf: issued.data.csrfToken, expected });
  }
}

export async function main(args = process.argv.slice(2)) {
  const options = parseArguments(args);
  const { baseUrl, connections } = validateTarget(options, loadFile(resolve(root, '.env.azure-validation.local')));
  await assertValidationRuntime(options['subscription-id']);
  delete process.env.DEBUG;
  delete process.env.PRISMA_LOG_LEVEL;
  const requireApi = createRequire(resolve(root, 'apps/api/package.json'));
  const { PrismaClient } = requireApi('@prisma/client');
  const argon2 = requireApi('argon2');
  const db = new PrismaClient({ datasources: { db: { url: connections.direct } }, log: [] });
  const runId = randomUUID();
  const password = randomBytes(32).toString('base64url');
  const browsers = [new Browser(baseUrl), new Browser(baseUrl), new Browser(baseUrl)];
  let stage = 'target readiness';
  try {
    const health = await browsers[0].request('/health', { expected: 200 });
    check(health.data.status === 'ok', 'Azure health did not pass.');
    check(health.headers.get('access-control-allow-origin') === origin, 'Allowed frontend CORS origin was not preserved.');
    const [location, sport] = await Promise.all([
      db.location.findFirst({ where: { active: true, type: { in: ['LOCALIDAD', 'BARRIO', 'ZONA'] } }, select: { id: true } }),
      db.sport.findFirst({ where: { active: true }, select: { id: true } }),
    ]);
    check(location && sport, 'Isolated catalog data is required before validation.');
    stage = 'isolated user fixtures';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const users = await db.$transaction([0, 1, 2].map(index => db.user.create({ data: {
      name: `Azure validation ${runId.slice(0, 8)} ${index}`,
      email: `azure-validation-${runId}-${index}@example.invalid`, passwordHash,
      emailVerifiedAt: new Date(), primaryLocationId: location.id,
    }, select: { id: true, email: true } })));
    stage = 'CSRF and login';
    await browsers[0].request('/api/v1/auth/login', { method: 'POST', body: { email: users[0].email, password }, expected: 403 });
    for (const [index, browser] of browsers.entries()) {
      const login = await browser.mutate('/api/v1/auth/login', { email: users[index].email, password }, 200);
      validateAuthCookies(login.headers);
      check(login.data.authenticated === true && login.data.user.id === users[index].id, 'Azure login did not bind to the isolated fixture user.');
    }
    stage = 'refresh and Origin';
    const oldRefresh = browsers[0].jar.values.get('__Host-furvo-refresh');
    const refreshed = await browsers[0].mutate('/api/v1/auth/refresh', {}, 200);
    validateAuthCookies(refreshed.headers);
    check(browsers[0].jar.values.get('__Host-furvo-refresh') !== oldRefresh, 'Refresh token was not rotated.');
    const csrf = await browsers[0].request('/api/v1/auth/csrf', { expected: 200 });
    await browsers[0].request('/api/v1/auth/refresh', { method: 'POST', body: {}, csrf: csrf.data.csrfToken, requestOrigin: 'https://invalid.example', expected: 403 });
    stage = 'match publication';
    const startsAt = new Date(Date.now() + 14 * 86_400_000); startsAt.setUTCHours(21, 0, 0, 0);
    const created = await browsers[0].mutate('/api/v1/matches', {
      locationId: location.id, sportId: sport.id, startsAt: startsAt.toISOString(),
      placeName: `Azure validation ${runId.slice(0, 8)}`, address: 'Isolated validation fixture',
      pricePerPerson: '0', totalPlaces: 1, description: `Isolated Azure validation fixture ${runId}`,
    }, 201);
    const matchId = created.data.id;
    check(typeof matchId === 'string', 'Match publication did not return an ID.');
    const ownedMatch = await db.match.findUnique({ where: { id: matchId }, select: { organizerId: true, description: true } });
    check(ownedMatch?.organizerId === users[0].id && ownedMatch.description === `Isolated Azure validation fixture ${runId}`,
      'API match is not owned by the current isolated fixture run.');
    await browsers[0].mutate(`/api/v1/matches/${matchId}/reservations`, { places: 1 }, 409);
    stage = 'concurrent reservation';
    // Prepare CSRF before the race so only the reservation requests race.
    const tokens = await Promise.all(browsers.slice(1).map(browser => browser.request('/api/v1/auth/csrf', { expected: 200 })));
    const race = await Promise.all(browsers.slice(1).map((browser, i) => browser.request(`/api/v1/matches/${matchId}/reservations`,
      { method: 'POST', body: { places: 1 }, csrf: tokens[i].data.csrfToken, expected: [201, 409] })));
    check(race.filter(item => item.status === 201).length === 1 && race.filter(item => item.status === 409).length === 1, 'Concurrent reservation must have exactly one winner.');
    const winnerIndex = race.findIndex(item => item.status === 201) + 1;
    const loserIndex = winnerIndex === 1 ? 2 : 1;
    const winner = browsers[winnerIndex], loser = browsers[loserIndex];
    const snapshot = await db.match.findUnique({ where: { id: matchId }, select: { availablePlaces: true, reservations: { where: { status: 'CONFIRMED' }, select: { places: true } } } });
    check(snapshot.availablePlaces === 0 && snapshot.reservations.reduce((n, r) => n + r.places, 0) === 1, 'Database capacity invariant failed.');
    stage = 'waitlist offer and acceptance';
    const entry = await loser.mutate(`/api/v1/matches/${matchId}/waitlist`, { places: 1 }, 201);
    check(entry.data.status === 'WAITING', 'Full match did not create a waiting entry.');
    await winner.mutate(`/api/v1/matches/${matchId}/reservations/${race[winnerIndex - 1].data.id}/cancel`, {}, 200);
    const offer = await db.waitlistOffer.findUnique({ where: { entryId: entry.data.id } });
    check(offer?.status === 'PENDING', 'Cancellation did not allocate the waiting offer.');
    const accepted = await loser.mutate(`/api/v1/waitlist/offers/${offer.id}/accept`, {}, 200);
    check(accepted.data.matchId === matchId && accepted.data.places === 1, 'Offer acceptance did not create the expected reservation.');
    const timerEntry = await winner.mutate(`/api/v1/matches/${matchId}/waitlist`, { places: 1 }, 201);
    await loser.mutate(`/api/v1/matches/${matchId}/reservations/${accepted.data.id}/cancel`, {}, 200);
    const timerOffer = await db.waitlistOffer.findUnique({ where: { entryId: timerEntry.data.id } });
    check(timerOffer?.status === 'PENDING', 'Timer fixture did not receive an offer.');
    stage = 'timer expiration';
    // Shorten only this run's own fixture offer. No HTTP calls during polling:
    // lazy settlement cannot falsely satisfy the scheduled timer test.
    await db.waitlistOffer.update({ where: { id: timerOffer.id, entryId: timerEntry.data.id }, data: { expiresAt: new Date(Date.now() + 3000) } });
    const deadline = Date.now() + 95_000;
    let expired = false;
    while (Date.now() < deadline) {
      await delay(3000);
      const current = await db.waitlistOffer.findUnique({ where: { id: timerOffer.id }, select: { status: true } });
      if (current?.status === 'EXPIRED') { expired = true; break; }
    }
    check(expired, 'Scheduled Azure timer did not persist fixture offer expiration within 95 seconds.');
    stage = 'logout';
    for (const browser of browsers) {
      await browser.mutate('/api/v1/auth/logout', {}, 204);
      const session = await browser.request('/api/v1/auth/session', { expected: 200 });
      check(session.data.authenticated === false && session.data.refreshAvailable === false, 'Logout did not revoke the session.');
    }
    process.stdout.write(JSON.stringify({ runId, result: 'passed', fixturesPreserved: true,
      checks: ['CORS', 'CSRF', 'Origin', 'secure cookies', 'login', 'refresh', 'concurrent reservations', 'cancellation', 'waitlist acceptance', 'scheduled expiration', 'logout'] }) + '\n');
  } catch (error) {
    const status = /^Unexpected HTTP status for (?:GET|POST) \/[^ :]*: (\d{3})\.$/.exec(error?.message ?? '')?.[1];
    throw new Error(`Isolated Azure validation failed during ${stage}${status ? ` (HTTP ${status})` : ''}; sensitive diagnostics suppressed. Fixture run: ${runId}.`);
  }
  finally { await db.$disconnect().catch(() => {}); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { await main(); }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
