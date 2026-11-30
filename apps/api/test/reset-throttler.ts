import type { PrismaService } from '../src/prisma/prisma.module.js';
import { isolatedDatabaseUrl } from './isolated-database.js';

export async function resetThrottlerForIntegration(db: PrismaService) {
  isolatedDatabaseUrl(process.env.DATABASE_URL);
  await db.$executeRaw`DELETE FROM "ThrottleBucket"`;
}
