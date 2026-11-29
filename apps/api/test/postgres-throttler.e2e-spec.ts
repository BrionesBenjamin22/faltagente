import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { PostgresThrottlerStorage } from '../src/common/http/postgres-throttler.storage.js';
import { isolatedDatabaseUrl } from './isolated-database.js';

describe('shared PostgreSQL throttling', { timeout: 30_000 }, () => {
  let db: PrismaService;

  beforeAll(async () => {
    isolatedDatabaseUrl(process.env.DATABASE_URL);
    db = new PrismaService();
    await db.$connect();
  }, 30_000);
  afterAll(async () => db?.$disconnect(), 30_000);

  it('serializes concurrent hits across storage instances and preserves the rolling TTL', async () => {
    const key = `throttle-test:${randomUUID()}`;
    const instances = [new PostgresThrottlerStorage(db), new PostgresThrottlerStorage(db)];
    const hits = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      instances[i % 2].increment(key, 60000, 10, 60000, 'default'),
    ));
    expect(hits.filter((hit) => !hit.isBlocked)).toHaveLength(10);
    expect(hits.filter((hit) => hit.isBlocked)).toHaveLength(10);
    expect(hits.filter((hit) => hit.isBlocked).every((hit) => hit.timeToBlockExpire > 0)).toBe(true);

    const rollingKey = `throttle-test:${randomUUID()}`;
    const rolling = new PostgresThrottlerStorage(db);
    expect((await rolling.increment(rollingKey, 60_000, 2, 0, 'default')).totalHits).toBe(1);
    expect((await rolling.increment(rollingKey, 60_000, 2, 0, 'default')).totalHits).toBe(2);
    expect((await rolling.increment(rollingKey, 60_000, 2, 0, 'default')).isBlocked).toBe(true);
    await db.$executeRaw`
      UPDATE "ThrottleHit" SET "expiresAt" = clock_timestamp() - interval '1 second'
      WHERE "key" = ${rollingKey} AND "throttlerName" = 'default'
        AND "id" = (SELECT MIN("id") FROM "ThrottleHit"
          WHERE "key" = ${rollingKey} AND "throttlerName" = 'default')
    `;
    const afterFirstExpiry = await rolling.increment(rollingKey, 60_000, 2, 0, 'default');
    expect(afterFirstExpiry).toMatchObject({ totalHits: 2, isBlocked: false });
  });

  it('cleans expired hits without deleting a bucket concurrently made active', async () => {
    const staleKey = `throttle-cleanup:${randomUUID()}`;
    const raceKey = `throttle-cleanup:${randomUUID()}`;
    const cleaner = new PostgresThrottlerStorage(db);
    await cleaner.increment(staleKey, 60000, 100, 60000, 'default');
    await cleaner.increment(raceKey, 60000, 100, 60000, 'default');
    await db.$executeRaw`
      UPDATE "ThrottleHit" SET "expiresAt" = clock_timestamp() - interval '1 second'
      WHERE "key" IN (${staleKey}, ${raceKey}) AND "throttlerName" = 'default'
    `;
    (cleaner as unknown as { operations: number }).operations = 127;

    const hits = await Promise.all([
      cleaner.increment(raceKey, 60000, 100, 60000, 'default'),
      cleaner.increment(raceKey, 60000, 100, 60000, 'default'),
    ]);
    expect(hits.map((hit) => hit.totalHits).sort()).toEqual([1, 2]);
    const activeRows = await db.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM "ThrottleHit"
      WHERE "key" = ${raceKey} AND "throttlerName" = 'default'
    `;
    const staleRows = await db.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM "ThrottleBucket"
      WHERE "key" = ${staleKey} AND "throttlerName" = 'default'
    `;
    expect(activeRows[0].count).toBe(2);
    expect(staleRows[0].count).toBe(0);
  });
});
