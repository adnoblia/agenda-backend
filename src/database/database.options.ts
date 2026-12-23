import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';

/**
 * Opciones de conexión compartidas por la aplicación y la CLI de migraciones.
 * El esquema solo cambia mediante migraciones versionadas: `synchronize` y
 * `migrationsRun` quedan apagados, así iniciar una instancia nunca altera la base de datos.
 */
export function buildDataSourceOptions(
  databaseUrl: string,
  ssl: boolean,
): DataSourceOptions {
  return {
    type: 'postgres',
    url: databaseUrl,
    ssl,
    // Solo archivos compilados: TypeORM los carga con el cargador de Node, que no puede
    // leer .ts. Con Vitest los patrones no coinciden con nada, y las entidades vienen de
    // autoLoadEntities.
    entities: [join(import.meta.dirname, '..', '**', '*.entity.js')],
    migrations: [join(import.meta.dirname, 'migrations', '*.js')],
    synchronize: false,
    migrationsRun: false,
    logging: false,
  };
}
