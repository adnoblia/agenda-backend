import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { Env } from '../../src/config/env.schema.js';
import request from 'supertest';

/** The application exactly as `main.ts` builds it, bound to the test database. */
export async function createTestApp(): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
  await app.init();
  return app;
}

/** A short random suffix so repeated runs never collide on unique values. */
export function uniqueSuffix(): string {
  return randomBytes(5).toString('hex');
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string };
}

/** Signs up a fresh account through the real endpoint. */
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
