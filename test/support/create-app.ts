import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { Env } from '../../src/config/env.schema.js';
import request from 'supertest';

/** La aplicación exactamente como la construye `main.ts`, conectada a la base de datos de pruebas. */
export async function createTestApp(): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
  await app.init();
  return app;
}

/** Un sufijo aleatorio corto para que las ejecuciones repetidas nunca choquen en valores únicos. */
export function uniqueSuffix(): string {
  return randomBytes(5).toString('hex');
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string };
}

/** Registra una cuenta nueva a través del endpoint real. */
export async function signUp(
  app: NestExpressApplication,
  label: string,
): Promise<Session> {
  const suffix = uniqueSuffix();
  const response = await request(app.getHttpServer())
    .post('/api/v1/auth/sign-up')
    .send({
      email: `${label}-${suffix}@example.test`,
      password: 'correct horse battery',
      name: `${label} ${suffix}`,
    })
    .expect(201);
  return response.body as Session;
}

export function bearer(session: Session): { Authorization: string } {
  return { Authorization: `Bearer ${session.accessToken}` };
}

/**
 * Sesión del administrador de la plataforma: el correo está en PLATFORM_ADMIN_EMAILS de la
 * ejecución. Se registra la primera vez y después se inicia sesión.
 */
export async function platformAdmin(app: NestExpressApplication): Promise<Session> {
  const email = process.env.PLATFORM_ADMIN_EMAILS!;
  const password = 'correct horse battery';
  const signIn = await request(app.getHttpServer()).post('/api/v1/auth/sign-in').send({ email, password });
  if (signIn.status === 200) return signIn.body as Session;
  const signUpRes = await request(app.getHttpServer())
    .post('/api/v1/auth/sign-up')
    .send({ email, password, name: 'Plataforma' })
    .expect(201);
  return signUpRes.body as Session;
}
