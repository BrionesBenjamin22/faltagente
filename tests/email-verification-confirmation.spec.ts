import { mkdir } from 'node:fs/promises';
import { test, expect, type Page, type Request } from '@playwright/test';

const apiPath = '/api/v1';
const token = 'verification-token-for-browser-test';
const sessionPath = `${apiPath}/auth/session`;
const verifyPath = `${apiPath}/auth/email/verify`;

type Session = { authenticated: boolean; user: object | null; refreshAvailable: boolean; accessExpiresAt: string | null };
const anonymous: Session = { authenticated: false, user: null, refreshAvailable: false, accessExpiresAt: null };
const authenticated: Session = {
  authenticated: true,
  user: { id: 'browser-user', name: 'Test User', email: 'test@example.test', emailVerified: true, hasLocalPassword: true, primaryLocation: { id: 'location-id', name: 'Tolosa', type: 'LOCALIDAD' } },
  refreshAvailable: true,
  accessExpiresAt: '2027-01-01T00:00:00.000Z',
};

type ApiOptions = {
  verificationStatus?: number;
  session?: (request: Request, call: number) => Promise<{ status: number; body: unknown }> | { status: number; body: unknown };
};

async function stubApi(page: Page, options: ApiOptions = {}) {
  const sessionCalls: number[] = [];
  const verificationCalls: Array<{ body: unknown; headers: Record<string, string> }> = [];
  const unhandled: string[] = [];
  const routeErrors: string[] = [];
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === sessionPath && request.method() === 'GET') {
      const call = sessionCalls.length + 1;
      sessionCalls.push(call);
      const result = options.session ? await options.session(request, call) : { status: 200, body: anonymous };
      await route.fulfill({ status: result.status, contentType: 'application/json', body: JSON.stringify(result.body) });
      return;
    }
    if (url.pathname === `${apiPath}/auth/csrf` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ csrfToken: 'browser-test-csrf' }) });
      return;
    }
    if (url.pathname === verifyPath && request.method() === 'POST') {
      let body: unknown;
      try { body = request.postDataJSON(); } catch { body = request.postData(); }
      verificationCalls.push({ body, headers: request.headers() });
      if (options.verificationStatus && options.verificationStatus >= 400) {
        await route.fulfill({ status: options.verificationStatus, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_TOKEN', message: 'El enlace expiró.' }) });
      } else await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: 'Email verificado correctamente.' }) });
      return;
    }
    if (url.pathname === `${apiPath}/locations` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) });
      return;
    }
    if (url.pathname === `${apiPath}/sports` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) });
      return;
    }
    if (url.pathname === `${apiPath}/matches` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0, page: 1, pageSize: 9, hasMore: false }) });
      return;
    }
    if (url.pathname === `${apiPath}/notifications/unread-count` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0 }) });
      return;
    }
    unhandled.push(`${request.method()} ${url.pathname}`);
    routeErrors.push(`Unexpected API request intercepted: ${request.method()} ${url.pathname}`);
    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not found' }) });
  });
  return { sessionCalls, verificationCalls, unhandled, routeErrors };
}

function collectBrowserErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(`console.error: ${message.text()}`); });
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  return errors;
}

function expectNoBrowserCodeErrors(errors: string[], expectedFailedResponse?: number) {
  expect(errors.filter(error => error.startsWith('pageerror:'))).toEqual([]);
  const consoleErrors = errors.filter(error => error.startsWith('console.error:'));
  if (expectedFailedResponse === undefined) expect(consoleErrors).toEqual([]);
  else {
    expect(consoleErrors).toHaveLength(1);
    expect(consoleErrors[0]).toContain(`status of ${expectedFailedResponse}`);
  }
}

async function startVerification(page: Page, tokenValue = token) {
  await page.goto(`/auth/verify-email#token=${encodeURIComponent(tokenValue)}`);
  await expect(page).toHaveURL(/\/auth\/verify-email$/);
  await expect(page.getByRole('heading', { name: 'Verificá tu email', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verificar email', exact: true })).toBeEnabled();
}

async function finishVerification(page: Page) {
  await page.getByRole('button', { name: 'Verificar email', exact: true }).click();
  await expect(page.getByRole('heading', { name: '¡Email verificado!', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verificar email', exact: true })).toHaveCount(0);
  await expect(page.getByRole('progressbar', { name: 'Tiempo hasta continuar' })).toBeVisible();
}

test('verification success waits for authenticated session, shows progress and redirects home after at least three seconds', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors = collectBrowserErrors(page);
  let releaseSession!: () => void;
  const sessionGate = new Promise<void>(resolve => { releaseSession = resolve; });
  const api = await stubApi(page, { session: async (_request, call) => {
    if (call === 1) return { status: 200, body: anonymous };
    await sessionGate;
    return { status: 200, body: authenticated };
  } });
  const clickTime = Date.now();
  await startVerification(page);
  await finishVerification(page);
  await expect.poll(() => api.sessionCalls.length).toBe(2);
  await expect(page.getByText('Estamos comprobando tu sesión…', { exact: true })).toBeVisible();
  expect(await page.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
  releaseSession();
  const sessionResolvedAt = Date.now();
  await expect(page.getByText('Te redirigiremos al inicio en 3 segundos', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ir al inicio', exact: true })).toBeEnabled();
  await expect.poll(async () => Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeGreaterThan(0);
  await page.evaluate(() => {
    const progress = document.querySelector('[role="progressbar"]');
    if (!progress) throw new Error('Confirmation progress bar is missing.');
    const observed = [Number(progress.getAttribute('aria-valuenow'))];
    const observer = new MutationObserver(() => observed.push(Number(progress.getAttribute('aria-valuenow'))));
    observer.observe(progress, { attributes: true, attributeFilter: ['aria-valuenow'] });
    Object.assign(window, { __emailVerificationProgressValues: observed });
  });
  await page.waitForTimeout(1_500);
  const middle = Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'));
  expect(middle).toBeGreaterThanOrEqual(35);
  expect(middle).toBeLessThanOrEqual(65);
  await mkdir('.runtime', { recursive: true });
  await page.screenshot({ path: '.runtime/email-verification-confirmed-desktop.png', fullPage: true, animations: 'disabled' });
  await expect(page).toHaveURL(/\/auth\/verify-email$/);
  await page.waitForTimeout(1_700);
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => (window as Window & { __emailVerificationProgressValues?: number[] }).__emailVerificationProgressValues)).toContain(100);
  expect(Date.now() - sessionResolvedAt).toBeGreaterThanOrEqual(3_000);
  expect(Date.now() - clickTime).toBeGreaterThanOrEqual(3_000);
  expect(api.verificationCalls).toHaveLength(1);
  expect(api.verificationCalls[0].body).toEqual({ token });
  expect(api.verificationCalls[0].headers['x-csrf-token']).toBe('browser-test-csrf');
  expect(api.unhandled).toEqual([]);
  expectNoBrowserCodeErrors(errors);
});

test('anonymous session offers manual login immediately without duplicate verification or navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = collectBrowserErrors(page);
  const api = await stubApi(page);
  await startVerification(page);
  await finishVerification(page);
  await expect(page.getByRole('button', { name: 'Ir a iniciar sesión', exact: true })).toBeEnabled();
  await expect(page.getByText('Te redirigiremos a iniciar sesión en 3 segundos', { exact: true })).toBeVisible();
  expect(api.verificationCalls).toHaveLength(1);
  expect(api.sessionCalls.length).toBeGreaterThanOrEqual(2);
  expect(api.unhandled).toEqual([]);
  expectNoBrowserCodeErrors(errors);
  await mkdir('.runtime', { recursive: true });
  await page.screenshot({ path: '.runtime/email-verification-confirmed-mobile.png', fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Ir a iniciar sesión', exact: true }).evaluate(button => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await expect(page).toHaveURL(/\/auth\/login$/);
  await page.goto('/auth/verify-email#token=another-token');
  await finishVerification(page);
  const continueButton = page.getByRole('button', { name: 'Ir a iniciar sesión', exact: true });
  await continueButton.click();
  await expect(page).toHaveURL(/\/auth\/login$/);
  expect(api.verificationCalls).toHaveLength(2);
  expectNoBrowserCodeErrors(errors);
});

test('verification errors keep the confirmation form and never redirect', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const api = await stubApi(page, { verificationStatus: 400 });
  await startVerification(page);
  await page.getByRole('button', { name: 'Verificar email', exact: true }).click();
  await expect(page.locator('[role="alert"].error')).toContainText('El enlace expiró.');
  await expect(page.getByRole('button', { name: 'Verificar email', exact: true })).toBeEnabled();
  await expect(page).toHaveURL(/\/auth\/verify-email$/);
  await page.waitForTimeout(3_100);
  await expect(page).toHaveURL(/\/auth\/verify-email$/);
  expect(api.verificationCalls).toHaveLength(1);
  expect(api.sessionCalls).toHaveLength(1);
  expect(api.unhandled).toEqual([]);
  expectNoBrowserCodeErrors(errors, 400);
});

test('session lookup failure preserves verification success and retry repeats only session lookup', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const api = await stubApi(page, { session: (_request, call) => call === 1
    ? { status: 200, body: anonymous }
    : call === 2
      ? { status: 503, body: { code: 'UNAVAILABLE', message: 'Servicio temporalmente no disponible.' } }
      : { status: 200, body: anonymous } });
  await startVerification(page);
  await finishVerification(page);
  await expect(page.locator('[role="alert"]').filter({ hasText: 'No pudimos recuperar su información' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '¡Email verificado!', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ir a iniciar sesión', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Reintentar comprobación', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Ir a iniciar sesión', exact: true })).toBeEnabled();
  await expect.poll(() => api.sessionCalls.length).toBe(3);
  expect(api.verificationCalls).toHaveLength(1);
  expect(api.unhandled).toEqual([]);
  expectNoBrowserCodeErrors(errors, 503);
});

test('a newly captured hash cancels an in-flight verification attempt and permits only the new token', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  let releaseVerification!: () => void;
  const verificationGate = new Promise<void>(resolve => { releaseVerification = resolve; });
  const api = await stubApi(page);
  await page.route(`**${verifyPath}`, async route => {
    const request = route.request();
    const body = request.postDataJSON() as { token: string };
    const headers = request.headers();
    if (body.token === 'old-token') await verificationGate;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: 'Email verificado correctamente.' }) });
    verificationObservations.push({ token: body.token, csrf: headers['x-csrf-token'] });
  });
  const verificationObservations: Array<{ token: string; csrf: string | undefined }> = [];
  await startVerification(page, 'old-token');
  const firstRequest = page.waitForRequest(request => request.url().includes(verifyPath));
  await page.getByRole('button', { name: 'Verificar email', exact: true }).click();
  await firstRequest;
  await page.evaluate(value => {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}#token=${value}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }, 'new-token');
  await expect(page.getByRole('button', { name: 'Verificar email', exact: true })).toBeEnabled();
  expect(new URL(page.url()).hash).toBe('');
  releaseVerification();
  await expect(page.getByRole('heading', { name: 'Verificá tu email', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '¡Email verificado!', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Verificar email', exact: true }).click();
  await expect(page.getByRole('heading', { name: '¡Email verificado!', exact: true })).toBeVisible();
  expect(verificationObservations.map(call => call.token)).toEqual(['old-token', 'new-token']);
  expect(verificationObservations.every(call => call.csrf === 'browser-test-csrf')).toBe(true);
  expect(api.unhandled).toEqual([]);
  expectNoBrowserCodeErrors(errors);
});

test('a new hash cancels the previous destination countdown without a stale redirect', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const api = await stubApi(page);
  await startVerification(page, 'countdown-token-a');
  await finishVerification(page);
  await expect(page.getByRole('button', { name: 'Ir a iniciar sesión', exact: true })).toBeEnabled();
  await expect.poll(async () => Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeGreaterThan(0);
  await page.waitForTimeout(1_000);
  await page.evaluate(value => {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}#token=${value}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }, 'countdown-token-b');
  await expect(page.getByRole('heading', { name: 'Verificá tu email', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verificar email', exact: true })).toBeEnabled();
  expect(new URL(page.url()).hash).toBe('');
  await page.waitForTimeout(2_300);
  await expect(page).toHaveURL(/\/auth\/verify-email$/);
  await expect(page.getByRole('button', { name: 'Verificar email', exact: true })).toBeVisible();
  expect(api.verificationCalls).toHaveLength(1);
  expect(api.verificationCalls[0].body).toEqual({ token: 'countdown-token-a' });
  expect(api.unhandled).toEqual([]);
  expectNoBrowserCodeErrors(errors);
});

test('reduced motion keeps a discrete countdown, with confirmation usable in light and dark themes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = collectBrowserErrors(page);
  const api = await stubApi(page);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await startVerification(page);
  await finishVerification(page);
  await expect(page.getByRole('button', { name: 'Ir a iniciar sesión', exact: true })).toBeEnabled();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.waitForTimeout(1_100);
  const reducedMotionProgress = Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'));
  expect(reducedMotionProgress).toBeGreaterThan(0);
  expect(reducedMotionProgress).toBeLessThan(100);
  await mkdir('.runtime', { recursive: true });
  await page.screenshot({ path: '.runtime/email-verification-confirmed-light-reduced-motion.png', fullPage: true, animations: 'disabled' });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: '.runtime/email-verification-confirmed-dark-reduced-motion.png', fullPage: true, animations: 'disabled' });
  expect(api.unhandled).toEqual([]);
  expect(errors).toEqual([]);
});
