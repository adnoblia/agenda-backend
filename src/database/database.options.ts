import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';

/**
 * Connection options shared by the application and the migration CLI.
 * Schema changes only happen through versioned migrations: `synchronize` and
 * `migrationsRun` stay off, so starting an instance never alters the database.
 */
export function buildDataSourceOptions(
  databaseUrl: string,
  ssl: boolean,
): DataSourceOptions {
  return {
    type: 'postgres',
    url: databaseUrl,
    ssl,
    // Compiled files only: TypeORM loads these with Node's loader, which cannot
    // read .ts. Under Vitest the globs match nothing, and entities come from
    // autoLoadEntities instead.
    entities: [join(import.meta.dirname, '..', '**', '*.entity.js')],
    migrations: [join(import.meta.dirname, 'migrations', '*.js')],
    synchronize: false,
    migrationsRun: false,
    logging: false,
  };
}
