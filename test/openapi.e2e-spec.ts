import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp } from './support/create-app.js';

/**
 * The published contract. Every route must have a summary and a documented
 * success response, and every response that names a shape must point at a schema
 * that exists. A new endpoint without docs fails here, not in front of a client.
 */
describe('OpenAPI document (e2e)', () => {
  let app: NestExpressApplication;
  let doc: {
    paths: Record<string, Record<string, { summary?: string; responses: Record<string, unknown>; operationId?: string }>>;
    components: { schemas: Record<string, unknown> };
  };

  beforeAll(async () => {
    app = await createTestApp();
    const res = await request(app.getHttpServer()).get('/docs-json').expect(200);
    doc = res.body;
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const operations = () =>
    Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.entries(item).map(([method, op]) => ({ path, method, op })),
    );

  it('gives every operation a summary', () => {
    const missing = operations().filter(({ op }) => !op.summary).map(({ method, path }) => `${method} ${path}`);
    expect(missing).toEqual([]);
  });

  it('documents a success response for every operation', () => {
    const missing = operations()
      .filter(({ op }) => !Object.keys(op.responses).some((code) => /^2\d\d$/.test(code)))
      .map(({ method, path }) => `${method} ${path}`);
    expect(missing).toEqual([]);
  });

  it('points every schema reference at a schema that exists', () => {
    const refs = JSON.stringify(doc.paths).match(/#\/components\/schemas\/[A-Za-z]+/g) ?? [];
    const unknown = [...new Set(refs)]
      .map((r) => r.split('/').pop()!)
      .filter((name) => !(name in doc.components.schemas));
    expect(unknown).toEqual([]);
  });

  it('describes the errors a secured route can return', () => {
    const secured = operations().find(({ path, method }) => path === '/api/v1/tenants/{tenantId}/roles' && method === 'get');
    expect(Object.keys(secured!.op.responses)).toEqual(expect.arrayContaining(['200', '401', '403', '429']));
  });

  it('keeps the public booking token header in the contract', () => {
    const confirm = doc.paths['/api/v1/public/{tenantSlug}/bookings/{bookingId}/confirm'] as unknown as {
      post: { parameters: { name: string; in: string }[] };
    };
    expect(confirm.post.parameters.some((p) => p.in === 'header' && p.name.toLowerCase() === 'x-booking-token')).toBe(true);
  });
});
