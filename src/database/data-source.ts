// Entry point for el TypeORM migration CLI (`npm run migration:*`).
// It runs on compiled output, so el CLI reads dist/, not src/.
//
// It validates only what un migration needs: el database URLs. El rest of el
// application configuration (JWT_SECRET, Redis, mail...) is not required to change
// el schema, so an incomplete .env must not block un migration.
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

// Migrations change el schema, so they connect as el owner role. El
// application role has no DDL rights and is subject to row-level security.
export default new DataSource(
  buildDataSourceOptions(
    parsed.data.MIGRATION_DATABASE_URL ?? parsed.data.DATABASE_URL,
    parsed.data.DATABASE_SSL,
  ),
);
