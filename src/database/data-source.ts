// Entry point for the TypeORM migration CLI (`npm run migration:*`).
// It runs on compiled output, so the CLI reads dist/, not src/.
//
// It validates only what a migration needs: the database URLs. The rest of the
// application configuration (JWT_SECRET, Redis, mail...) is not required to change
// the schema, so an incomplete .env must not block a migration.
import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import { buildDataSourceOptions } from './database.options.js';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });
const migrationEnv = z.object({
  DATABASE_URL: postgresUrl,
  MIGRATION_DATABASE_URL: postgresUrl.optional(),
  DATABASE_SSL: z.stringbool().default(false),
});

const parsed = migrationEnv.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  throw new Error(`Migrations need a valid database URL: ${problems}`);
}

// Migrations change the schema, so they connect as the owner role. The
// application role has no DDL rights and is subject to row-level security.
export default new DataSource(
  buildDataSourceOptions(
    parsed.data.MIGRATION_DATABASE_URL ?? parsed.data.DATABASE_URL,
    parsed.data.DATABASE_SSL,
  ),
);
