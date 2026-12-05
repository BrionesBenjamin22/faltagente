import { expect, test } from '@playwright/test';

test('recovers the session in the full page, shows one dismissible notification, and preserves account access', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const observedRequests: string[] = [];
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => { if (request.url().includes('/auth/')) observedRequests.push(`${request.method()} ${new URL(request.url()).pathname}`); });

  let authenticated = false;
  await page.route('**/auth/session', route => route.fulfill({ json: {
    authenticated,
    accessExpiresAt: authenticated ? new Date(Date.now() + 60_000).toISOString() : null,
    refreshAvailable: !authenticated,
    user: authenticated ? { id: 'browser-test-user', name: 'Browser Test', primaryLocation: { id: 'browser-test-location', name: 'La Plata' } } : null,
  } }));
  await page.route('**/auth/csrf', route => route.fulfill({ json: { csrfToken: 'browser-test-csrf' } }));
  await page.route('**/notifications/unread-count', route => route.fulfill({ json: { unreadCount: 0 } }));
  await page.route('**/matches?*', route => route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 9, hasMore: false } }));
  await page.route('**/auth/refresh', async route => {
    authenticated = true;
    await route.fulfill({ json: { message: 'OK' } });
  });

  await page.goto('/');
  const recovery = page.getByRole('region', { name: 'Recuperá tu sesión' });
  await expect(recovery).toBeVisible();
  await recovery.getByRole('button', { name: 'Recuperar sesión' }).click();

  await expect.poll(() => observedRequests.filter(request => request.endsWith('/auth/refresh')).length).toBe(1);
  await expect(page.getByRole('status').filter({ hasText: 'Sesión renovada correctamente.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mi cuenta' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Recuperá tu sesión' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cerrar notificación' })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar notificación' }).click();
  await expect(page.getByText('Sesión renovada correctamente.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mi cuenta' })).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
