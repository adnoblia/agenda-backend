import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';

/**
 * Connection options compartido by el application and el migration CLI.
 * Schema changes only happen through versioned migrations: `synchronize` and
 * `migrationsRun` stay off, so starting an instance never alters el database.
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
    // read .ts. Under Vitest el globs match nothing, and entities come from
    // autoLoadEntities instead.
    entities: [join(import.meta.dirname, '..', '**', '*.entity.js')],
    migrations: [join(import.meta.dirname, 'migrations', '*.js')],
    synchronize: false,
    migrationsRun: false,
    logging: false,
  };
}
