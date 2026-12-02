import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

export async function checkMigrationState({ prisma, migrationsDirectory }) {
  const available = new Set((await readdir(migrationsDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name));
  let applied;
  try {
    applied = await prisma.$queryRaw`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`;
  } catch {
    throw new Error('The read-only migration check failed; production remains unchanged.');
  }
  const successful = new Set();
  for (const migration of applied) {
    if (migration.rolled_back_at || !migration.finished_at) {
      throw new Error('The production database has an incomplete or rolled-back migration record.');
    }
    if (!available.has(migration.migration_name)) {
      throw new Error('The database contains a migration absent from this candidate source.');
    }
    successful.add(migration.migration_name);
  }
  const pending = [...available].filter((name) => !successful.has(name)).sort();
  if (pending.length) throw new Error(`Production has pending migrations (${pending.length}); apply them through the approved schema process before deployment.`);
  return { applied: successful.size, pending: 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let client;
  try {
    const databaseUrl = process.env.DATABASE_URL ?? '';
    const expectedEndpointId = process.env.EXPECTED_NEON_ENDPOINT_ID ?? '';
    const expectedDatabaseName = process.env.EXPECTED_NEON_DATABASE ?? '';
    let database;
    try { database = new URL(databaseUrl); } catch { throw new Error('The dedicated read-only migration credential is unavailable or malformed.'); }
    if (!['postgresql:', 'postgres:'].includes(database.protocol) ||
        !new RegExp(`^${expectedEndpointId}-pooler\\.[a-z0-9.-]+\\.neon\\.tech$`, 'i').test(database.hostname) ||
        decodeURIComponent(database.pathname.slice(1)) !== expectedDatabaseName ||
        !/(?:^|&)sslmode=(?:require|verify-full)(?:&|$)/.test(database.search.slice(1))) {
      throw new Error('The migration credential does not point to the configured pooled Neon endpoint and database.');
    }
    const apiRequire = createRequire(resolve('apps/api/package.json'));
    const { PrismaClient } = await import(pathToFileURL(apiRequire.resolve('@prisma/client')).href);
    client = new PrismaClient();
    const result = await checkMigrationState({ prisma: client, migrationsDirectory: resolve(process.env.MIGRATIONS_DIRECTORY ?? 'apps/api/prisma/migrations') });
    console.log(`Migration preflight passed: ${result.applied} migrations applied, none pending.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await client?.$disconnect();
  }
}
