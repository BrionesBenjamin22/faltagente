import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Browser, validateAuthCookies, validateTarget, parseArguments } from './full-flow-validation.mjs';
import { assertValidationRuntime } from './validation-target.mjs';
import { loadFile } from '../neon/run.mjs';

const root = resolve(import.meta.dirname, '../..');
const args = process.argv.slice(2);
const options = parseArguments([...args, '--url', 'https://falta-gente-val-88b74fe6.azurewebsites.net', '--branch-id', 'br-floral-brook-b6s0r9fg']);
const { baseUrl, connections } = validateTarget({ apply: true, url: 'https://falta-gente-val-88b74fe6.azurewebsites.net', 'branch-id': 'br-floral-brook-b6s0r9fg' }, loadFile(resolve(root, '.env.azure-validation.local')));
await assertValidationRuntime(options['subscription-id']);
const requireApi = createRequire(resolve(root, 'apps/api/package.json'));
const { PrismaClient } = requireApi('@prisma/client');
const db = new PrismaClient({ datasources: { db: { url: connections.direct } }, log: [] });
const browser = new Browser(baseUrl);
const key = (await readFile(resolve(root, '.runtime/azure-validation-secrets/brevo-api-key'), 'utf8')).trim();
const password = randomBytes(32).toString('base64url');
const newPassword = randomBytes(32).toString('base64url');
let stage = 'preflight';
function check(condition) { if (!condition) throw new Error('Validation failed'); }
async function mail(kind, email, since) {
  const path = kind === 'VERIFY' ? '/auth/verify-email' : '/auth/reset-password';
  for (let attempt = 0; attempt < 24; attempt++) {
    const listUrl = new URL('https://api.brevo.com/v3/smtp/emails');
    listUrl.searchParams.set('email', email); listUrl.searchParams.set('limit', '50');
    const response = await fetch(listUrl, { headers: { 'api-key': key }, signal: AbortSignal.timeout(15000) });
    check(response.ok);
    const entries = (await response.json()).transactionalEmails ?? [];
    for (const entry of entries.filter(x => x.email?.toLowerCase() === email && Date.parse(x.date) >= since - 5000)) {
      const content = await fetch(`https://api.brevo.com/v3/smtp/emails/${encodeURIComponent(entry.uuid)}`, { headers: { 'api-key': key }, signal: AbortSignal.timeout(15000) });
      if (!content.ok) continue;
      const data = await content.json();
      if (data.email?.toLowerCase() !== email) continue;
      const match = data.body?.match(new RegExp(`https://falta-gente-web\\.vercel\\.app${path}#token=([a-f0-9]{64})`));
      if (match) return { token: match[1], delivered: data.events?.some(event => event.name === 'delivered') ?? false };
    }
    await delay(3000);
  }
  throw new Error('Controlled email content unavailable');
}
try {
  let email = 'faltagenteweb@gmail.com';
  if (await db.user.findUnique({ where: { email }, select: { id: true } })) {
    email = `faltagenteweb+azure${randomBytes(6).toString('hex')}@gmail.com`;
    check(!(await db.user.findUnique({ where: { email }, select: { id: true } })));
  }
  const location = await db.location.findFirst({ where: { active: true, type: { in: ['LOCALIDAD', 'BARRIO', 'ZONA'] } }, select: { id: true } });
  check(location);
  stage = 'registration';
  const registrationTime = Date.now();
  const registered = await browser.mutate('/api/v1/auth/register', { name: 'Azure validation', email, password, primaryLocationId: location.id }, 201);
  validateAuthCookies(registered.headers); check(registered.data.authenticated);
  const userId = registered.data.user.id;
  stage = 'verification email';
  const verification = await mail('VERIFY', email, registrationTime);
  stage = 'email verification';
  await browser.mutate('/api/v1/auth/email/verify', { token: verification.token }, 200);
  check((await db.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } }))?.emailVerifiedAt);
  await browser.mutate('/api/v1/auth/email/verify', { token: verification.token }, 400);
  stage = 'password recovery';
  const resetTime = Date.now();
  await browser.mutate('/api/v1/auth/password/forgot', { email }, 200);
  const reset = await mail('RESET', email, resetTime);
  stage = 'password reset';
  await browser.mutate('/api/v1/auth/password/reset', { token: reset.token, password: newPassword }, 200);
  await browser.mutate('/api/v1/auth/password/reset', { token: reset.token, password: newPassword }, 400);
  const session = await browser.request('/api/v1/auth/session', { expected: 200 });
  check(!session.data.authenticated && !session.data.refreshAvailable);
  await browser.mutate('/api/v1/auth/login', { email, password }, 401);
  const login = await browser.mutate('/api/v1/auth/login', { email, password: newPassword }, 200);
  validateAuthCookies(login.headers); check(login.data.authenticated);
  await browser.mutate('/api/v1/auth/logout', {}, 204);
  console.log(JSON.stringify({ result: 'passed', recipient: email.includes('+') ? 'controlled alias' : 'controlled address', verificationDeliveryObserved: verification.delivered, resetDeliveryObserved: reset.delivered, checks: ['registration', 'verification email content', 'one-use verification', 'password recovery email content', 'one-use reset', 'session revocation', 'old password rejected', 'new password login', 'logout'] }));
} catch { console.error(`Isolated email validation failed during ${stage}; sensitive details suppressed.`); process.exitCode = 1; }
finally { await db.$disconnect().catch(() => {}); }
