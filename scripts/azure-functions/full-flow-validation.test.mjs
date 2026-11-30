import test from 'node:test';
import assert from 'node:assert/strict';
import { Browser, CookieJar, parseArguments, validateTarget, validateAuthCookies } from './full-flow-validation.mjs';

const subscriptionId = '11111111-1111-1111-1111-111111111111';
const options = { apply: true, url: 'https://falta-gente-val-88b74fe6.azurewebsites.net', 'branch-id': 'br-floral-brook-b6s0r9fg', 'subscription-id': subscriptionId };
const direct = 'postgresql://fake:fake@ep-raspy-dew-b664weuy.c-2.sa-east-1.aws.neon.tech/neondb?sslmode=require';
const values = { DATABASE_URL_UNPOOLED: direct, DATABASE_URL: direct.replace('.c-2.', '-pooler.c-2.') };

test('requires explicit write opt-in and rejects ambiguous arguments', () => {
  assert.throws(() => parseArguments(['--url', options.url]), /--apply/);
  assert.throws(() => parseArguments(['--apply', '--url', options.url, '--url', options.url]), /Duplicate/);
  assert.throws(() => parseArguments(['--apply', '--env-file', '.env.production']), /Use/);
  assert.throws(() => parseArguments(['--apply', '--url', options.url, '--branch-id', options['branch-id']]), /subscription/);
  assert.deepEqual(parseArguments(['--apply', '--url', options.url, '--branch-id', options['branch-id'], '--subscription-id', subscriptionId]), options);
});
test('accepts only exact isolated branch, database endpoint and Azure application', () => {
  assert.equal(validateTarget(options, values).baseUrl, options.url);
  for (const url of ['http://falta-gente-val-88b74fe6.azurewebsites.net', 'https://production.azurewebsites.net',
    'https://falta-gente-val-88b74fe6.azurewebsites.net.attacker.example', options.url + '/api/v1', options.url + '?x=1',
    'https://user:password@falta-gente-val-88b74fe6.azurewebsites.net']) {
    assert.throws(() => validateTarget({ ...options, url }, values));
  }
  assert.throws(() => validateTarget({ ...options, 'branch-id': 'br-production' }, values), /branch/);
  const production = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.replace('ep-raspy-dew-b664weuy', 'ep-production')]));
  assert.throws(() => validateTarget(options, production), /exact verified/);
  assert.throws(() => validateTarget(options, { ...values, DATABASE_URL: direct }), /pooled\/direct/);
  for (const replacement of ['/otherdb?', '/neondb?schema=private&']) {
    const changed = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.replace('/neondb?', replacement)]));
    assert.throws(() => validateTarget(options, changed), /exact verified/);
  }
});
test('cookie jar preserves multiple Set-Cookie fields and clears logout cookies', () => {
  const jar = new CookieJar();
  const headers = new Headers();
  headers.append('set-cookie', '__Host-furvo-access=fake-one; Path=/; Secure; HttpOnly; SameSite=Lax');
  headers.append('set-cookie', '__Host-furvo-refresh=fake-two; Expires=Wed, 09 Jun 2099 10:18:14 GMT; Path=/; Secure; HttpOnly; SameSite=Lax');
  validateAuthCookies(headers);
  jar.accept(headers);
  assert.equal(jar.values.size, 2);
  assert.match(jar.header(), /; /);
  const logout = new Headers({ 'set-cookie': '__Host-furvo-access=; Path=/; Max-Age=0' });
  jar.accept(logout);
  assert.equal(jar.values.has('__Host-furvo-access'), false);
  assert.equal(jar.values.has('__Host-furvo-refresh'), true);
  assert.throws(() => validateAuthCookies(new Headers({ 'set-cookie': '__Host-furvo-access=fake; Domain=example.com' })), /security attributes/);
});
test('HTTP mutations issue CSRF and forward memory-only cookies with exact Origin', async () => {
  const calls = [];
  const transport = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/auth/csrf')) return new Response(JSON.stringify({ csrfToken: 'fake-test-csrf' }), {
      status: 200, headers: { 'set-cookie': '__Host-furvo-csrf=fake-cookie; Secure; HttpOnly; Path=/; SameSite=Lax' },
    });
    return new Response(JSON.stringify({ id: 'fake-test-id' }), { status: 201 });
  };
  const browser = new Browser(options.url, transport);
  await browser.mutate('/api/v1/matches', { totalPlaces: 1 }, 201);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.headers.origin, 'https://falta-gente-web.vercel.app');
  assert.equal(calls[1].init.headers['x-csrf-token'], 'fake-test-csrf');
  assert.equal(calls[1].init.headers.cookie, '__Host-furvo-csrf=fake-cookie');
  assert.equal(calls[1].init.redirect, 'manual');
  await assert.rejects(browser.request('//attacker.example/path'), /relative/);
});
test('transport errors never echo provider payloads or tokens', async () => {
  const browser = new Browser(options.url, async () => { throw new Error('password=fake-sensitive-fixture'); });
  await assert.rejects(browser.request('/health'), error => !error.message.includes('fake-sensitive') && /suppressed/.test(error.message));
});
