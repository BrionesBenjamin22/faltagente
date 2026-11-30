import { chromium } from '@playwright/test';
import { assertSameOriginApiRequests } from './browser-smoke-contract.mjs';

function origin(value, name) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} must be an HTTPS origin.`); }
  if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) throw new Error(`${name} must be an HTTPS origin without a path or credentials.`);
  return url;
}

const frontend = origin(process.env.SMOKE_FRONTEND_ORIGIN ?? '', 'Frontend smoke target');
const api = origin(process.env.SMOKE_API_ORIGIN ?? '', 'API smoke target');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  const apiRequests = [];
  page.on('pageerror', () => errors.push('pageerror'));
  page.on('console', (message) => { if (message.type() === 'error') errors.push('console-error'); });
  page.on('response', (response) => { if (response.status() >= 500) errors.push('http-5xx'); });
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/')) apiRequests.push(new URL(request.url()).origin);
  });
  const response = await page.goto(new URL('/partidos', frontend).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  if (!response || response.status() !== 200) throw new Error('Public frontend route did not return HTTP 200.');
  const body = await page.locator('body').innerText({ timeout: 15_000 });
  if (!body.trim()) throw new Error('Public frontend rendered an empty page.');
  await page.waitForTimeout(2_000);
  assertSameOriginApiRequests(apiRequests, frontend.origin);
  const browserApi = await page.evaluate(async (base) => {
    const [session, sports] = await Promise.all([
      fetch(`${base}/api/v1/auth/session`, { credentials: 'include' }),
      fetch(`${base}/api/v1/sports`, { credentials: 'include' }),
    ]);
    return { session: { status: session.status, body: await session.json() }, sports: { status: sports.status, body: await sports.json() } };
  }, frontend.origin);
  if (browserApi.session.status !== 200 || browserApi.session.body.authenticated !== false || browserApi.sports.status !== 200 || !Array.isArray(browserApi.sports.body.items)) {
    throw new Error('Browser session or catalog smoke failed.');
  }
  if (errors.length) throw new Error('Browser smoke reported a JavaScript error or HTTP 5xx response.');
  console.log('Public browser smoke passed: partidos page, anonymous session, and catalog rendered without JavaScript errors or HTTP 5xx responses.');
} finally {
  await browser.close();
}
