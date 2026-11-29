import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.module.js';
import type { ThrottlerStorage } from '@nestjs/throttler';

type ThrottleResult = {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
};

export class PostgresThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly db: PrismaService) {}
  private operations = 0;

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottleResult> {
    const [result] = await this.db.$queryRaw<ThrottleResult[]>`
      SELECT * FROM falta_gente_increment_throttle(
        ${key}::text, ${throttlerName}::text, ${ttl}::integer,
        ${limit}::integer, ${blockDuration}::integer
      )
    `;
    await this.cleanupExpired();
    return result;
  }

  private async cleanupExpired() {
    if (++this.operations % 128 !== 0) return;
    await this.db.$executeRaw`
      WITH expired AS (
        SELECT "id" FROM "ThrottleHit" WHERE "expiresAt" <= clock_timestamp()
        ORDER BY "expiresAt" LIMIT 500 FOR UPDATE SKIP LOCKED
      )
      DELETE FROM "ThrottleHit" AS hit USING expired WHERE hit."id" = expired."id"
    `;
    await this.db.$transaction(
      async (tx) => {
        const staleBuckets = await tx.$queryRaw<
          { key: string; throttlerName: string }[]
        >`
        SELECT bucket."key", bucket."throttlerName"
        FROM "ThrottleBucket" AS bucket
        WHERE (bucket."blockedUntil" IS NULL OR bucket."blockedUntil" <= clock_timestamp())
          AND NOT EXISTS (SELECT 1 FROM "ThrottleHit" AS hit
            WHERE hit."key" = bucket."key" AND hit."throttlerName" = bucket."throttlerName")
        ORDER BY bucket."key", bucket."throttlerName"
        LIMIT 500 FOR UPDATE SKIP LOCKED
      `;
        if (staleBuckets.length === 0) return;
        // Recheck with a fresh statement snapshot while holding candidate row locks.
        const keys = Prisma.join(
          staleBuckets.map(
            (bucket) => Prisma.sql`(${bucket.key}, ${bucket.throttlerName})`,
          ),
        );
        await tx.$executeRaw`
        DELETE FROM "ThrottleBucket"
        WHERE ("key", "throttlerName") IN (${keys})
          AND ("blockedUntil" IS NULL OR "blockedUntil" <= clock_timestamp())
          AND NOT EXISTS (SELECT 1 FROM "ThrottleHit" AS hit
            WHERE hit."key" = "ThrottleBucket"."key" AND hit."throttlerName" = "ThrottleBucket"."throttlerName")
      `;
      },
      { maxWait: 10_000, timeout: 10_000 },
    );
  }
}
