import { existsSync } from 'node:fs';
import { type Env, validateEnv } from './env.schema.js';

// Loaded at import time, before any module decorator or `forRoot()` call reads
// the values. Modules such as @nestjs/authentication take their options when
// they are imported, so the environment must be complete before that.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

export const env: Env = validateEnv(process.env);
