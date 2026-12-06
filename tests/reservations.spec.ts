import { randomUUID } from 'node:crypto';
import type { Page, Locator } from '@playwright/test';
import { test, expect, api, prismaFixture, hashFixturePassword } from './support/harness';
import { expectNoAuditSections, trackChangeHistoryRequests } from './support/audit';

const password = 'Reservation browser password 123!';

async function checkHistoryLayout(page: Page, history: Locator, state: string) {
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await history.scrollIntoViewIfNeeded();
      expect(await history.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      const pagination = history.getByRole('navigation', { name: 'Paginación del historial de reservas', exact: true });
      if (await pagination.count()) {
        const parent = await pagination.boundingBox();
        const previous = await pagination.getByRole('button', { name: 'Página anterior' }).boundingBox();
        const next = await pagination.getByRole('button', { name: 'Página siguiente' }).boundingBox();
        expect(parent).not.toBeNull();
        expect(previous?.width).toBe(44);
        expect(next?.height).toBe(44);
        expect(Math.abs((previous!.x + next!.x + next!.width) / 2 - (parent!.x + parent!.width / 2))).toBeLessThan(2);
      }
      await history.screenshot({ path: `test-results/history-${state}-${theme}-${width}.png` });
    }
  }
}

test('reserves, cancels with recovery, reopens places and preserves paginated private history', async ({ page, context }) => {
  test.setTimeout(120_000);
  const historyRequests = trackChangeHistoryRequests(page);
  const db = prismaFixture();
  const suffix = randomUUID();
  const email = `reservation-player-${suffix}@example.test`;
  const userIds: string[] = [];
  let matchId: string | undefined;
  try {
    const location = await db.location.findUniqueOrThrow({ where: { seedKey: 'la-plata-tolosa' } });
    const sport = await db.sport.findUniqueOrThrow({ where: { slug: 'futbol' } });
    const organizer = await db.user.create({ data: { name: 'Browser organizer', email: `reservation-organizer-${suffix}@example.test` } });
    userIds.push(organizer.id);
    const player = await db.user.create({ data: { name: 'Browser player', email, passwordHash: await hashFixturePassword(password), primaryLocationId: location.id } });
    userIds.push(player.id);
    const startsAt = new Date(Date.now() + 7 * 86400000);
    const match = await db.match.create({ data: {
      organizerId: organizer.id, locationId: location.id, sportId: sport.id, startsAt,
      venueName: `Browser reservation ${suffix}`, address: 'Calle de prueba 123', pricePerPerson: 4000, availablePlaces: 3, totalPlaces: 3,
    } });
    matchId = match.id;
    const [{ localDate }] = await db.$queryRaw`SELECT (${startsAt}::timestamptz AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS "localDate"`;
    await db.participation.create({ data: { userId: organizer.id, matchId, localDate, role: 'ORGANIZER' } });
    await page.goto(`/partidos/${matchId}`);
    await expect(page.getByText('3 lugares disponibles', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Inscribirme', exact: true })).toHaveCount(0);
    await expectNoAuditSections(page);
    await page.goto('/auth/login');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Contraseña', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    await page.goto(`/partidos/${matchId}`);
    const activity = page.getByRole('region', { name: 'Tu actividad en este partido', exact: true });
    const history = activity.getByRole('region', { name: 'Historial de reservas', exact: true });
    await expect(activity.locator('details')).not.toHaveAttribute('open', '');
    await activity.locator('summary').click();
    await expect(history.getByText('Todavía no tenés reservas en este partido.')).toBeVisible();
    await checkHistoryLayout(page, history, 'empty');
    await activity.locator('summary').click();
    await expect(history).not.toBeVisible();
    await page.getByRole('button', { name: 'Aumentar cantidad de lugares', exact: true }).click();
    const confirmation = page.waitForResponse(response => response.url() === `${api}/matches/${matchId}/reservations` && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Inscribirme', exact: true }).click();
    expect((await confirmation).status()).toBe(201);
    await expect(page.getByText('Inscripción confirmada', { exact: true })).toBeVisible();
    await expect(history.getByText('Confirmada', { exact: true })).toBeVisible();
    await checkHistoryLayout(page, history, 'confirmed');
    await history.getByRole('button', { name: 'Ver bajas', exact: true }).click();
    await expect(history.getByText('Esta reserva no tiene bajas registradas.')).toBeVisible();
    await history.getByRole('button', { name: 'Cerrar bajas', exact: true }).click();
    await expect(history.getByRole('button', { name: 'Ver bajas', exact: true })).toBeFocused();
    await expectNoAuditSections(page);
    await expect(page.getByText('1 lugar disponible', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Inscripción confirmada', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Inscribirme', exact: true })).toHaveCount(0);
    const own = await context.request.get(`${api}/matches/${matchId}/reservations/me`);
    expect(own.status()).toBe(200);
    expect(await own.json()).toMatchObject({ matchId, places: 2 });
    expect(await db.reservation.count({ where: { userId: player.id, matchId } })).toBe(1);
    expect(await db.participation.findUnique({ where: { userId_matchId: { userId: player.id, matchId } } })).toMatchObject({ role: 'PLAYER', active: true });
    expect(await db.match.findUniqueOrThrow({ where: { id: matchId } })).toMatchObject({ availablePlaces: 1, totalPlaces: 3 });

    const cancelButton = page.getByRole('button', { name: 'Cancelar toda la reserva', exact: true });
    const cancellation = page.getByRole('region', { name: 'Cancelar reserva', exact: true });
    await cancelButton.click();
    await expect(cancellation).toContainText('2 lugares');
    await expect(cancellation.getByRole('textbox')).toHaveCount(0);
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      for (const width of [375, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        expect(await cancellation.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
        const confirm = await cancellation.getByRole('button', { name: 'Confirmar cancelación' }).boundingBox();
        const back = await cancellation.getByRole('button', { name: 'Volver', exact: true }).boundingBox();
        expect(confirm!.width).toBeCloseTo(back!.width, 0);
        expect(back!.y - confirm!.y - confirm!.height).toBeGreaterThanOrEqual(10);
        await cancellation.screenshot({ path: `test-results/reservation-cancel-${theme}-${width}.png` });
      }
    }
    await cancellation.getByRole('button', { name: 'Volver', exact: true }).click();
    await expect(cancellation).toHaveCount(0);
    expect(await db.reservation.count({ where: { userId: player.id, matchId, status: 'CONFIRMED' } })).toBe(1);
    expect((await db.match.findUniqueOrThrow({ where: { id: matchId } })).availablePlaces).toBe(1);

    await cancelButton.click();
    let failCancellation = true;
    await page.route(`${api}/matches/${matchId}/reservations/*/cancel`, async route => {
      if (route.request().method() === 'POST' && failCancellation) {
        failCancellation = false;
        await route.abort('failed');
      } else await route.continue();
    });
    await cancellation.getByRole('button', { name: 'Confirmar cancelación', exact: true }).click();
    await expect(cancellation.getByRole('alert')).toContainText(/intent[áe] nuevamente/i);
    await expect(cancellation.getByRole('textbox')).toHaveCount(0);
    expect((await db.match.findUniqueOrThrow({ where: { id: matchId } })).availablePlaces).toBe(1);
    await cancellation.getByRole('button', { name: 'Confirmar cancelación', exact: true }).click();
    await expect(page.getByText('Reserva cancelada correctamente', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/partidos/${matchId}$`));
    await expect(page.getByText('3 lugares disponibles', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Inscribirme', exact: true })).toBeVisible();
    await expect(history.getByText('Cancelaste tu reserva', { exact: true })).toBeVisible();
    const firstReservation = await db.reservation.findFirstOrThrow({ where: { userId: player.id, matchId } });
    expect(firstReservation).toMatchObject({ status: 'CANCELLED', cancellationReason: null, places: 2 });
    expect(firstReservation.cancelledAt).toBeInstanceOf(Date);
    expect(await db.participation.findUnique({ where: { userId_matchId: { userId: player.id, matchId } } })).toMatchObject({ active: false });
    expect(await (await context.request.get(`${api}/matches/${matchId}/reservations/me`)).json()).toBeNull();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Inscribirme', exact: true })).toBeVisible();
    await expect(history.getByText('Cancelaste tu reserva', { exact: true })).toBeVisible();

    // Three new bookings keep the original cancellation and require a second history page.
    // Filling all places also exercises CLOSED -> OPEN when each reservation is cancelled.
    for (let index = 1; index <= 3; index++) {
      const quantity = page.getByRole('spinbutton', { name: 'Cantidad de lugares', exact: true });
      for (let selected = Number(await quantity.getAttribute('aria-valuenow')); selected < 3; selected++) {
        await page.getByRole('button', { name: 'Aumentar cantidad de lugares', exact: true }).click();
      }
      await expect(quantity).toHaveAttribute('aria-valuenow', '3');
      await page.getByRole('button', { name: 'Inscribirme', exact: true }).click();
      await expect(page.getByText('Inscripción confirmada', { exact: true })).toBeVisible();
      expect(await db.match.findUniqueOrThrow({ where: { id: matchId } })).toMatchObject({ availablePlaces: 0, status: 'CLOSED' });
      await cancelButton.click();
      await cancellation.getByRole('button', { name: 'Confirmar cancelación', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Inscribirme', exact: true })).toBeVisible();
      await expect(history.getByText('Cancelaste tu reserva', { exact: true })).toHaveCount(Math.min(index + 1, 3));
      expect(await db.match.findUniqueOrThrow({ where: { id: matchId } })).toMatchObject({ availablePlaces: 3, status: 'OPEN' });
    }
    expect(await db.reservation.count({ where: { userId: player.id, matchId, status: 'CANCELLED' } })).toBe(4);
    expect(await db.participation.count({ where: { userId: player.id, matchId } })).toBe(1);
    await expect(history.getByText('Cancelaste tu reserva', { exact: true })).toHaveCount(3);
    const pagination = page.getByRole('navigation', { name: 'Paginación del historial de reservas', exact: true });
    await pagination.getByRole('button', { name: 'Página siguiente', exact: true }).click();
    await expect(history.getByText('Cancelaste tu reserva', { exact: true })).toHaveCount(1);
    await expect(pagination.getByRole('button', { name: 'Página siguiente', exact: true })).toBeDisabled();
    await pagination.getByRole('button', { name: 'Página anterior', exact: true }).click();
    await expect(history.getByText('Cancelaste tu reserva', { exact: true })).toHaveCount(3);
    await expectNoAuditSections(page);
    expect(historyRequests).toEqual([]);
    const movementsAction = history.getByRole('button', { name: 'Ver bajas', exact: true }).first();
    await movementsAction.click();
    await expect(movementsAction).toHaveAttribute('aria-expanded', 'true');
    await expect(history.getByText('Cancelación total', { exact: true })).toBeVisible();
    await checkHistoryLayout(page, history, 'multiple-with-cancellations');
    await history.getByRole('button', { name: 'Cerrar bajas', exact: true }).click();
    await expect(movementsAction).toBeFocused();
  } finally {
    if (matchId) {
      await db.reservation.deleteMany({ where: { matchId } });
      await db.participation.deleteMany({ where: { matchId } });
      await db.match.deleteMany({ where: { id: matchId } });
    }
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});
