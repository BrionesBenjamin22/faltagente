import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

async function stubApi(page: Page, status = 200) {
  const mutations: string[] = [];
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/password/reset')) {
      mutations.push(path);
      await route.fulfill({ status, json: status === 200 ? { message: 'OK' } : { code: 'TOKEN_INVALID', message: 'Este enlace expiró.' } });
    } else if (path.endsWith('/auth/csrf')) await route.fulfill({ json: { csrfToken: 'browser-test-csrf' } });
    else if (path.endsWith('/auth/session')) await route.fulfill({ json: { authenticated: false, user: null, refreshAvailable: false, accessExpiresAt: null } });
    else if (path.endsWith('/locations')) await route.fulfill({ json: { items: [] } });
    else throw new Error(`Unexpected request: ${path}`);
  });
  return mutations;
}

async function startReset(page: Page) {
  await page.goto('/auth/reset-password#token=browser-test-reset-token');
  await expect(page).toHaveURL(/\/auth\/reset-password$/);
  await page.getByLabel('Nueva contraseña', { exact: true }).fill('Browser test password 123!');
  await page.getByRole('button', { name: 'Guardar contraseña', exact: true }).click();
}

for (const mobile of [false, true]) {
  test(`password confirmation ${mobile ? 'mobile dark reduced motion with manual continuation' : 'desktop light with automatic continuation'}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await page.emulateMedia({ colorScheme: mobile ? 'dark' : 'light', reducedMotion: mobile ? 'reduce' : 'no-preference' });
    const mutations = await stubApi(page);
    await page.goto('/auth/forgot-password');
    await startReset(page);
    const heading = page.getByRole('heading', { name: '¡Contraseña actualizada!', exact: true });
    await expect(heading).toBeFocused();
    await expect(page.locator('form')).toHaveCount(0);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(page.getByText('Entre 8 y 128 caracteres.', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Te estamos redirigiendo al inicio de sesión', { exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', mobile ? 'dark' : 'light');
    const bar = page.getByRole('progressbar', { name: 'Tiempo hasta continuar' });
    await expect(bar).toBeVisible();
    const confirmedAt = Date.now();
    await mkdir('.runtime', { recursive: true });
    await page.screenshot({ path: `.runtime/password-reset-confirmed-${mobile ? 'mobile' : 'desktop'}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (mobile) {
      await page.getByRole('button', { name: 'Ir a iniciar sesión', exact: true }).evaluate(button => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    } else {
      await page.waitForTimeout(1_300);
      const progress = Number(await bar.getAttribute('aria-valuenow'));
      expect(progress).toBeGreaterThan(20);
      expect(progress).toBeLessThan(90);
      await expect(page).toHaveURL(/\/auth\/reset-password$/);
    }
    await expect(page).toHaveURL(/\/auth\/login$/);
    if (!mobile) expect(Date.now() - confirmedAt).toBeGreaterThanOrEqual(2_800);
    await page.waitForTimeout(3_100);
    await expect(page).toHaveURL(/\/auth\/login$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/auth\/forgot-password$/);
    expect(mutations).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

test('expired reset token keeps the editable form without success or redirection', async ({ page }) => {
  const mutations = await stubApi(page, 400);
  await startReset(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Este enlace expiró.' })).toBeVisible();
  await expect(page.getByLabel('Nueva contraseña', { exact: true })).toHaveValue('Browser test password 123!');
  await expect(page.getByRole('button', { name: 'Guardar contraseña', exact: true })).toBeEnabled();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await page.waitForTimeout(3_100);
  await expect(page).toHaveURL(/\/auth\/reset-password$/);
  expect(mutations).toHaveLength(1);
});
