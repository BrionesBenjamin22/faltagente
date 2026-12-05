import { randomUUID } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect, api, prismaFixture, hashFixturePassword } from './support/harness';

const password = 'Reservation places test 123!';
async function login(page: Page, email: string) {
  await page.goto('/auth/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/');
}
async function mutation(context: BrowserContext, path: string, data = {}, method = 'POST') {
  const csrf = await (await context.request.get(`${api}/auth/csrf`)).json();
  return context.request.fetch(`${api}${path}`, {
    method, headers: { Origin: new URL(process.env.E2E_WEB_URL ?? 'http://localhost:3000').origin, 'X-CSRF-Token': csrf.csrfToken }, data,
  });
}
async function fixture(places = 3) {
  const db = prismaFixture();
  const suffix = randomUUID();
  const location = await db.location.findUniqueOrThrow({ where: { seedKey: 'la-plata-tolosa' } });
  const sport = await db.sport.findUniqueOrThrow({ where: { slug: 'futbol' } });
  const passwordHash = await hashFixturePassword(password);
  const users: { id: string; email: string; name: string }[] = [];
  async function user(name: string) {
    const row = await db.user.create({ data: { name, email: `places-${users.length}-${suffix}@example.test`, passwordHash, primaryLocationId: location.id } });
    users.push(row); return row;
  }
  const organizer = await user('Organizador de reservas');
  const holder = await user('Titular de reserva');
  const waiter = await user('Jugador en espera');
  const day = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);
  const match = await db.match.create({ data: {
    organizerId: organizer.id, locationId: location.id, sportId: sport.id,
    startsAt: new Date(`${day}T19:00:00-03:00`), venueName: `Lugares ${suffix.slice(0, 8)}`,
    address: 'Calle 1 y 60', pricePerPerson: 4000, totalPlaces: places, availablePlaces: places,
    participations: { create: { userId: organizer.id, role: 'ORGANIZER', localDate: new Date(`${day}T00:00:00Z`) } },
  } });
  return { db, organizer, holder, waiter, match, users, localDate: new Date(`${day}T00:00:00Z`), cleanup: async () => {
    await db.waitlistEvent.deleteMany({ where: { matchId: match.id } });
    await db.waitlistOffer.deleteMany({ where: { entry: { matchId: match.id } } });
    await db.waitlistEntry.deleteMany({ where: { matchId: match.id } });
    await db.reservation.deleteMany({ where: { matchId: match.id } });
    await db.participation.deleteMany({ where: { matchId: match.id } });
    await db.match.delete({ where: { id: match.id } });
    await db.user.deleteMany({ where: { id: { in: users.map(row => row.id) } } });
    await db.$disconnect();
  } };
}

async function seedConfirmedReservation(data: Awaited<ReturnType<typeof fixture>>, holder: { id: string; name: string }, places = 1) {
  await data.db.participation.create({ data: { userId: holder.id, matchId: data.match.id, role: 'PLAYER', localDate: data.localDate } });
  const reservation = await data.db.reservation.create({ data: { userId: holder.id, matchId: data.match.id, places, originalPlaces: places } });
  await data.db.match.update({ where: { id: data.match.id }, data: { availablePlaces: { decrement: places } } });
  const match = await data.db.match.findUniqueOrThrow({ where: { id: data.match.id }, select: { availablePlaces: true } });
  await data.db.match.update({ where: { id: data.match.id }, data: { status: match.availablePlaces === 0 ? 'CLOSED' : 'OPEN' } });
  return reservation;
}

async function seedConfirmedReservations(data: Awaited<ReturnType<typeof fixture>>, count: number) {
  for (let index = 0; index < count; index++) {
    const holder = await data.db.user.create({ data: { name: `Titular ${index + 1}`, email: `confirmed-${index}-${randomUUID()}@example.test` } });
    data.users.push(holder);
    await seedConfirmedReservation(data, holder);
  }
}

async function assertQuantityStepperLayout(page: import('@playwright/test').Page, label: string, increaseLabel: string, decreaseLabel: string, container: string, screenshot?: string) {
  const value = page.getByRole('spinbutton', { name: label, exact: true });
  const increase = page.getByRole('button', { name: increaseLabel, exact: true });
  const decrease = page.getByRole('button', { name: decreaseLabel, exact: true });
  await expect(value).toBeVisible();
  await expect(increase).toBeVisible();
  await expect(decrease).toBeVisible();

  const valueBox = await value.boundingBox();
  const increaseBox = await increase.boundingBox();
  const decreaseBox = await decrease.boundingBox();
  const containerBox = await page.locator(container).boundingBox();
  expect(valueBox).not.toBeNull();
  expect(increaseBox).not.toBeNull();
  expect(decreaseBox).not.toBeNull();
  expect(containerBox).not.toBeNull();
  expect(valueBox).toMatchObject({ width: 70, height: 40 });
  expect(increaseBox).toMatchObject({ width: 44, height: 28 });
  expect(decreaseBox).toMatchObject({ width: 44, height: 28 });
  expect(increaseBox!.x).toBeGreaterThanOrEqual(valueBox!.x + valueBox!.width);
  expect(decreaseBox!.x).toBeGreaterThanOrEqual(valueBox!.x + valueBox!.width);
  expect(increaseBox!.x - valueBox!.x - valueBox!.width).toBeCloseTo(6, 0);
  expect(decreaseBox!.y).toBeCloseTo(increaseBox!.y + increaseBox!.height, 0);
  expect((increaseBox!.y + decreaseBox!.y + decreaseBox!.height) / 2).toBeCloseTo(valueBox!.y + valueBox!.height / 2, 0);
  await expect(increase.locator('svg')).toHaveCSS('width', '18px');
  await expect(increase).toHaveCSS('border-radius', '6px');
  for (const box of [valueBox!, increaseBox!, decreaseBox!]) {
    expect(box.x).toBeGreaterThanOrEqual(containerBox!.x);
    expect(box.y).toBeGreaterThanOrEqual(containerBox!.y);
    expect(box.x + box.width).toBeLessThanOrEqual(containerBox!.x + containerBox!.width);
    expect(box.y + box.height).toBeLessThanOrEqual(containerBox!.y + containerBox!.height);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (screenshot) await page.screenshot({ path: screenshot, fullPage: true });
}

test('holder edits confirmed reservation quantity with a provisional stepper and explicit confirmation', async ({ page, context }) => {
  test.setTimeout(120_000);
  const data = await fixture(6);
  const browserErrors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') browserErrors.push(message.text()); });
  page.on('pageerror', error => browserErrors.push(error.message));
  try {
    await login(page, data.holder.email);
    await page.goto(`/partidos/${data.match.id}`);
    await page.reload();
    expect((await (await context.request.get(`${api}/auth/session`)).json()).authenticated).toBe(true);
    const quantity = page.getByRole('spinbutton', { name: 'Cantidad de lugares', exact: true });
    const increasePlaces = page.getByRole('button', { name: 'Aumentar cantidad de lugares', exact: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('html').evaluate(element => { element.dataset.theme = 'light'; });
    await assertQuantityStepperLayout(page, 'Cantidad de lugares', 'Aumentar cantidad de lugares', 'Reducir cantidad de lugares', '[class*="reservationQuantity"]', 'test-results/reservation-stepper-initial-desktop-light.png');
    for (const width of [1440, 375]) {
      for (const theme of ['light', 'dark']) {
        await page.setViewportSize({ width, height: 812 });
        await page.locator('html').evaluate((element, nextTheme) => { element.dataset.theme = nextTheme; }, theme);
        const screenshot = width === 375 && theme === 'dark' ? 'test-results/reservation-stepper-initial-mobile-dark.png' : undefined;
        await assertQuantityStepperLayout(page, 'Cantidad de lugares', 'Aumentar cantidad de lugares', 'Reducir cantidad de lugares', '[class*="reservationQuantity"]', screenshot);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('html').evaluate(element => { element.dataset.theme = 'light'; });
    let bookingRequests = 0;
    page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith(`/matches/${data.match.id}/reservations`)) bookingRequests++; });
    for (let count = 1; count < 6; count++) await increasePlaces.click();
    await expect(quantity).toHaveAttribute('aria-valuenow', '6');
    expect(bookingRequests).toBe(0);
    await expect(page.getByLabel(/Acompa.ante/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Inscribirme', exact: true }).click();
    await expect(page.getByText(/Inscripci.n confirmada/, { exact: true })).toBeVisible();
    expect(bookingRequests).toBe(1);
    await assertQuantityStepperLayout(page, 'Lugares reservados', 'Aumentar lugares reservados', 'Reducir lugares reservados', '[class*="ownReservation"]', 'test-results/reservation-stepper-confirmed-desktop-light.png');
    for (const width of [1440, 375]) {
      for (const theme of ['light', 'dark']) {
        await page.setViewportSize({ width, height: 812 });
        await page.locator('html').evaluate((element, nextTheme) => { element.dataset.theme = nextTheme; }, theme);
        await assertQuantityStepperLayout(page, 'Lugares reservados', 'Aumentar lugares reservados', 'Reducir lugares reservados', '[class*="ownReservation"]');
      }
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await page.locator('html').evaluate(element => { element.dataset.theme = 'dark'; });
    await assertQuantityStepperLayout(page, 'Lugares reservados', 'Aumentar lugares reservados', 'Reducir lugares reservados', '[class*="ownReservation"]', 'test-results/reservation-stepper-confirmed-mobile-dark.png');
    const own = await (await context.request.get(`${api}/matches/${data.match.id}/reservations/me`)).json();
    expect(own).toMatchObject({ places: 6, originalPlaces: 6 });
    expect(own).not.toHaveProperty('companions');
    let updates = 0;
    page.on('request', req => { if (req.method() === 'PATCH' && req.url().endsWith(`/reservations/${own.id}/places`)) updates++; });
    const stepDown = page.getByRole('button', { name: 'Reducir lugares reservados', exact: true });
    const stepUp = page.getByRole('button', { name: 'Aumentar lugares reservados', exact: true });
    await stepDown.click();
    await expect(page.getByRole('button', { name: 'Modificar reserva', exact: true })).toBeVisible();
    const modifyBox = await page.getByRole('button', { name: 'Modificar reserva', exact: true }).boundingBox();
    const detailsBox = await page.locator('[class*="confirmedDetails"]').boundingBox();
    expect(modifyBox!.width).toBeCloseTo(detailsBox!.width, 0);
    expect(modifyBox!.y - detailsBox!.y - detailsBox!.height).toBeCloseTo(12, 0);
    await page.screenshot({ path: 'test-results/reservation-stepper-pending-mobile-dark.png', fullPage: true });
    await expect(page.getByText(/Cambio pendiente/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Descartar', exact: true })).toHaveCount(0);
    expect(updates).toBe(0);
    expect(await (await context.request.get(`${api}/matches/${data.match.id}/reservations/me`)).json()).toMatchObject({ places: 6 });
    await stepUp.click();
    await expect(page.getByRole('spinbutton', { name: 'Lugares reservados' })).toHaveAttribute('aria-valuenow', '6');
    await stepDown.click();
    await stepUp.click();
    await expect(page.getByRole('button', { name: 'Modificar reserva', exact: true })).toHaveCount(0);
    await stepDown.click();
    await page.getByRole('button', { name: 'Modificar reserva', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Confirmá la modificación', exact: true })).toBeFocused();
    const review = page.getByRole('region', { name: 'Confirmá la modificación', exact: true });
    await expect(page.getByRole('spinbutton', { name: 'Lugares reservados' })).toHaveCount(0);
    await expect(stepDown).toHaveCount(0);
    await expect(stepUp).toHaveCount(0);
    await expect(review.getByText('Reserva actual').locator('..')).toContainText('6');
    await expect(review.getByText('Nueva reserva').locator('..')).toContainText('5');
    for (const width of [375, 1440]) {
      for (const theme of ['light', 'dark']) {
        await page.setViewportSize({ width, height: 1000 });
        await page.locator('html').evaluate((element, value) => { element.dataset.theme = value; }, theme);
        expect(await review.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
        const primary = await review.getByRole('button', { name: 'Confirmar modificación' }).boundingBox();
        const secondary = await review.getByRole('button', { name: 'Cancelar' }).boundingBox();
        expect(primary!.width).toBeCloseTo(secondary!.width, 0);
        expect(secondary!.y - primary!.y - primary!.height).toBeGreaterThanOrEqual(10);
        await page.locator('[class*="ownReservation"]').first().screenshot({ path: `test-results/reservation-review-${theme}-${width}.png` });
      }
    }
    await expect(page.getByText(/Se liberar.n 1 lugar/)).toBeVisible();
    expect(updates).toBe(0);
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(page.getByRole('spinbutton', { name: 'Lugares reservados' })).toHaveAttribute('aria-valuenow', '6');
    expect(updates).toBe(0);
    expect(await (await context.request.get(`${api}/matches/${data.match.id}/reservations/me`)).json()).toMatchObject({ places: 6 });
    await stepDown.click();
    await page.getByRole('button', { name: 'Modificar reserva', exact: true }).click();
    await page.getByRole('button', { name: /Confirmar modificaci.n/ }).click();
    await expect(page.getByText('Lugares reducidos correctamente.')).toBeVisible();
    expect(updates).toBe(1);
    expect(await (await context.request.get(`${api}/matches/${data.match.id}/reservations/me`)).json()).toMatchObject({ places: 5 });
    for (const remaining of [4, 3, 2, 1]) {
      await page.getByRole('button', { name: 'Reducir lugares reservados', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Modificar reserva', exact: true })).toBeVisible();
      await expect(page.getByText(/Cambio pendiente/)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Descartar', exact: true })).toHaveCount(0);
      await expect(page.getByRole('spinbutton', { name: 'Lugares reservados' })).toHaveAttribute('aria-valuenow', String(remaining));
      const modify = page.getByRole('button', { name: 'Modificar reserva', exact: true });
      await expect(modify).toBeEnabled();
      await modify.click();
      await expect(page.getByRole('heading', { name: 'Confirmá la modificación', exact: true })).toBeVisible();
      await expect(review.getByText('Nueva reserva').locator('..')).toContainText(`${remaining}${remaining === 1 ? 'lugar' : 'lugares'}`);
      await page.getByRole('button', { name: /Confirmar modificaci.n/ }).click();
      await expect(page.getByRole('spinbutton', { name: 'Lugares reservados' })).toHaveAttribute('aria-valuenow', String(remaining));
      await expect(page.getByText(/Cambio pendiente/)).toHaveCount(0);
    }
    expect(await data.db.participation.findUniqueOrThrow({ where: { userId_matchId: { userId: data.holder.id, matchId: data.match.id } } })).toMatchObject({ active: true });
    await expect(page.getByRole('button', { name: 'Reducir lugares reservados', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Aumentar lugares reservados', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Ver bajas', exact: true }).click();
    const movements = page.getByRole('region', { name: 'Bajas de la reserva', exact: true });
    await expect(movements.getByText(/Reducci.n de lugares/, { exact: true })).toHaveCount(3);
    await movements.getByRole('button', { name: 'Página siguiente', exact: true }).click();
    await expect(movements.getByText(/Reducci.n de lugares/, { exact: true })).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('html').evaluate(element => { element.dataset.theme = 'dark'; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('html').evaluate(element => { element.dataset.theme = 'light'; });
    await page.getByRole('button', { name: 'Cancelar toda la reserva', exact: true }).click();
    await page.getByRole('button', { name: 'Confirmar cancelación', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Inscribirme', exact: true })).toBeVisible();
    expect(await (await context.request.get(`${api}/matches/${data.match.id}/reservations/me`)).json()).toBeNull();
    await page.reload();
    expect((await (await context.request.get(`${api}/auth/session`)).json()).authenticated).toBe(true);
    await page.getByRole('button', { name: 'Inscribirme', exact: true }).click();
    await expect(page.getByText('Inscripción confirmada', { exact: true })).toBeVisible();
    expect(await (await context.request.get(`${api}/matches/${data.match.id}/reservations/me`)).json()).toMatchObject({ places: 1 });
    expect(browserErrors).toEqual([]);
  } finally { await data.cleanup(); }
});

test('partial release reassigns a compatible waitlist offer atomically', async ({ page, browser, context }) => {
  test.setTimeout(120_000);
  const data = await fixture();
  const waiterContext = await browser.newContext();
  try {
    await login(page, data.holder.email);
    expect((await mutation(context, `/matches/${data.match.id}/reservations`, { places: 3 })).status()).toBe(201);
    const waiterPage = await waiterContext.newPage();
    await login(waiterPage, data.waiter.email);
    await waiterPage.goto(`/partidos/${data.match.id}`);
    await waiterPage.getByLabel('Cantidad de lugares en espera', { exact: true }).fill('2');
    await waiterPage.getByRole('button', { name: 'Entrar en lista de espera', exact: true }).click();
    await expect(waiterPage.getByRole('button', { name: 'Salir de la lista', exact: true })).toBeVisible();
    await page.goto(`/partidos/${data.match.id}`);
    await page.getByRole('button', { name: 'Reducir lugares reservados', exact: true }).click();
    await page.getByRole('button', { name: 'Reducir lugares reservados', exact: true }).click();
    await page.getByRole('button', { name: 'Modificar reserva', exact: true }).click();
    await page.getByRole('button', { name: /Confirmar modificaci.n/ }).click();
    await expect(page.getByRole('spinbutton', { name: 'Lugares reservados' })).toHaveAttribute('aria-valuenow', '1');
    await waiterPage.reload();
    await expect(waiterPage.getByRole('heading', { name: 'Tenés una oferta', exact: true })).toBeVisible();
    expect((await data.db.match.findUniqueOrThrow({ where: { id: data.match.id } })).availablePlaces).toBe(0);
    await waiterPage.getByRole('button', { name: 'Aceptar oferta', exact: true }).click();
    await expect(waiterPage.getByText('Inscripción confirmada', { exact: true })).toBeVisible();
    const own = await (await waiterContext.request.get(`${api}/matches/${data.match.id}/reservations/me`)).json();
    expect(own).toMatchObject({ places: 2, originalPlaces: 2, version: 1 });
    expect(own).not.toHaveProperty('companions');
  } finally { await waiterContext.close(); await data.cleanup(); }
});

for (const reason of [undefined, 'Cambio de organización']) {
  test(`organizer reduces and cancels a reservation ${reason ? 'with an optional reason' : 'without a reason'}`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const data = await fixture();
    const organizerContext = await browser.newContext();
    const browserErrors: string[] = [];
    try {
      const own = await seedConfirmedReservation(data, data.holder, 3);
      await login(page, data.holder.email);
      expect((await mutation(page.context(), `/matches/${data.match.id}/reservations/${own.id}/cancel-by-organizer`, { expectedVersion: own.version })).status()).toBe(404);
      const organizerPage = await organizerContext.newPage();
      organizerPage.on('console', message => { if (message.type() === 'error') browserErrors.push(message.text()); });
      organizerPage.on('pageerror', error => browserErrors.push(error.message));
      await login(organizerPage, data.organizer.email);
      await organizerPage.setViewportSize({ width: 1440, height: 900 });
      await organizerPage.goto(`/partidos/${data.match.id}`);
      const list = organizerPage.getByRole('region', { name: 'Reservas confirmadas', exact: true });
      await expect(list.getByText('Página 1 de 1', { exact: true })).toBeVisible();
      await expect(list.getByRole('button', { name: 'Página anterior', exact: true })).toBeDisabled();
      await expect(list.getByRole('button', { name: 'Página siguiente', exact: true })).toBeDisabled();
      const previousBox = await list.getByRole('button', { name: 'Página anterior', exact: true }).boundingBox();
      const nextBox = await list.getByRole('button', { name: 'Página siguiente', exact: true }).boundingBox();
      expect(previousBox).toMatchObject({ width: 44, height: 44 });
      expect(nextBox).toMatchObject({ width: 44, height: 44 });
      expect(await organizerPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await organizerPage.setViewportSize({ width: 375, height: 812 });
      expect(await organizerPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await organizerPage.locator('html').evaluate(element => { element.dataset.theme = 'dark'; });
      expect(await organizerPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await organizerPage.locator('html').evaluate(element => { element.dataset.theme = 'light'; });
      await organizerPage.setViewportSize({ width: 1440, height: 900 });
      await list.getByRole('button', { name: `Reducir lugares de ${data.holder.name}`, exact: true }).click();
      await organizerPage.getByLabel('Lugares a conservar', { exact: true }).fill('2');
      if (reason) await organizerPage.getByLabel('Motivo de la reducción (opcional)', { exact: true }).fill(reason);
      await organizerPage.getByRole('button', { name: 'Revisar reducción', exact: true }).click();
      await organizerPage.getByRole('button', { name: 'Confirmar reducción', exact: true }).click();
      await expect(list).toContainText('2 lugares reservados');
      await expect(list.getByRole('status')).toContainText('Lugares reducidos correctamente.');
      await list.getByRole('button', { name: `Cancelar reserva de ${data.holder.name}`, exact: true }).click();
      const confirmation = organizerPage.getByRole('region', { name: `Cancelar reserva de ${data.holder.name}`, exact: true });
      await expect(confirmation).toContainText('2 lugares');
      if (reason) await confirmation.getByLabel('Motivo de cancelación (opcional)', { exact: true }).fill(reason);
      await confirmation.getByRole('button', { name: 'Confirmar cancelación de reserva', exact: true }).click();
      await expect(list.getByRole('status')).toContainText('Reserva cancelada correctamente.');
      await expect(list.getByRole('status').locator('svg')).toBeVisible();
      await expect(organizerPage.getByText('3 lugares disponibles', { exact: true })).toBeVisible();
      expect(browserErrors).toEqual([]);
      expect(await data.db.reservation.findUniqueOrThrow({ where: { id: own.id } })).toMatchObject({ status: 'CANCELLED', cancellationSource: 'ORGANIZER', cancellationReason: reason ?? null, places: 2 });
      await page.goto(`/partidos/${data.match.id}`);
      const history = page.getByRole('region', { name: 'Historial de reservas', exact: true });
      await expect(history).toContainText('Cancelada por el organizador');
      await history.getByRole('button', { name: 'Ver bajas', exact: true }).click();
      const movements = page.getByRole('region', { name: 'Bajas de la reserva', exact: true });
      await expect(movements).toContainText('Reducción de lugares');
      if (reason) await expect(movements).toContainText(reason);
      expect((await organizerContext.request.get(`${api}/matches/${data.match.id}/reservations/${own.id}/cancellations`)).status()).toBe(404);
    } finally { await organizerContext.close(); await data.cleanup(); }
  });
}

test('confirmed reservation pagination stays usable across pages, viewport sizes and themes', async ({ page }) => {
  test.setTimeout(120_000);
  const data = await fixture(12);
  const browserErrors: string[] = [];
  try {
    await seedConfirmedReservations(data, 10);
    await login(page, data.organizer.email);
    page.on('console', message => { if (message.type() === 'error') browserErrors.push(message.text()); });
    page.on('pageerror', error => browserErrors.push(error.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/partidos/${data.match.id}`);
    const list = page.getByRole('region', { name: 'Reservas confirmadas', exact: true });
    await expect(list.locator('ul > li')).toHaveCount(9);
    await expect(list.getByText('Página 1 de 2', { exact: true })).toBeVisible();
    await expect(list.getByRole('button', { name: 'Página anterior', exact: true })).toBeDisabled();
    await expect(list.getByRole('button', { name: 'Página siguiente', exact: true })).toBeEnabled();
    await page.screenshot({ path: 'test-results/confirmed-reservations-desktop.png', fullPage: true });
    await list.getByRole('button', { name: 'Página siguiente', exact: true }).click();
    await expect(list.locator('ul > li')).toHaveCount(1);
    await expect(list.getByText('Página 2 de 2', { exact: true })).toBeVisible();
    await expect(list.getByRole('button', { name: 'Página siguiente', exact: true })).toBeDisabled();
    await expect(list.getByRole('button', { name: 'Página anterior', exact: true })).toBeEnabled();
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('html').evaluate(element => { element.dataset.theme = 'dark'; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: 'test-results/confirmed-reservations-mobile-dark.png', fullPage: true });
    await page.locator('html').evaluate(element => { element.dataset.theme = 'light'; });
    await list.getByRole('button', { name: 'Página anterior', exact: true }).click();
    await expect(list.locator('ul > li')).toHaveCount(9);
    expect(browserErrors).toEqual([]);
  } finally { await data.cleanup(); }
});
