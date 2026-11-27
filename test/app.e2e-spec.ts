import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp } from './support/create-app.js';

describe('Operational endpoints and error format (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  it('GET /health answers 200 without touching the database', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('ok'));
  });

  it('GET /ready answers 200 when the database is reachable', () => {
    return request(app.getHttpServer()).get('/ready').expect(200);
  });

  it('answers unknown routes with the API error format', () => {
    return request(app.getHttpServer())
      .get('/api/v1/does-not-exist')
      .expect(404)
      .expect((res) => {
        expect(res.body).toEqual({
          statusCode: 404,
          errorCode: 'NOT_FOUND',
          message: 'Cannot GET /api/v1/does-not-exist',
        });
      });
  });

  it('serves the OpenAPI document', () => {
    return request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)
      .expect((res) => expect(res.body.info.title).toBe('Agenda API'));
  });

  it('does not reflect arbitrary CORS origins', () => {
    return request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'https://evil.example')
      .expect(200)
      .expect((res) =>
        expect(res.headers['access-control-allow-origin']).toBeUndefined(),
      );
  });
});
