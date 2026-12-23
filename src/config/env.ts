import { existsSync } from 'node:fs';
import { type Env, validateEnv } from './env.schema.js';

// Se carga al importar, antes de que cualquier decorador de módulo o llamada a `forRoot()` lea
// los valores. Módulos como @nestjs/authentication toman sus opciones cuando
// se importan, así que el entorno debe estar completo antes de eso.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

export const env: Env = validateEnv(process.env);
