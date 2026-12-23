// Punto de entrada de la CLI de migraciones de TypeORM (`npm run migration:*`).
// Se ejecuta sobre el código compilado, así que la CLI lee dist/, no src/.
//
// Solo valida lo que necesita una migración: las URL de la base de datos. El resto de la
// configuración de la aplicación (JWT_SECRET, Redis, correo...) no hace falta para cambiar
// el esquema, así que un .env incompleto no debe bloquear una migración.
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

// Las migraciones cambian el esquema, así que se conectan con el rol propietario. El
// rol de la aplicación no tiene permisos DDL y está sujeto a la seguridad a nivel de fila.
export default new DataSource(
  buildDataSourceOptions(
    parsed.data.MIGRATION_DATABASE_URL ?? parsed.data.DATABASE_URL,
    parsed.data.DATABASE_SSL,
  ),
);
