import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DatabaseContext } from '../src/database/database-context.js';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';
import { addStaff, type Business } from './support/fixtures.js';

describe('Business lifecycle: suspension and logical deletion (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  /** A business with a slug, its owner and seeded roles. */
  async function setUp(owner: Session) {
    const suffix = uniqueSuffix();
    const slug = `life-${suffix}`;
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(owner))
      .send({ name: `Vida ${suffix}`, slug, timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const tenantId: string = created.body.id;
    const roles = await api().get(`/api/v1/tenants/${tenantId}/roles`).set(bearer(owner)).expect(200);
    const roleId = (name: string) => roles.body.find((r: { name: string }) => r.name === name).id as string;
    const members = await api().get(`/api/v1/tenants/${tenantId}/staff`).set(bearer(owner)).expect(200);
    const business: Business = { tenantId, ownerMembershipId: members.body[0].id, roleId };
    return { business, slug, tenantId };
  }

  /** A public availability request. Its error says whether the business exists to the public. */
  const publicPage = (slug: string) =>
    api().get(`/api/v1/public/${slug}/availability`).query({
      serviceId: '00000000-0000-4000-8000-000000000000',
      from: '2027-01-04',
      to: '2027-01-04',
    });

  it('suspends a business: its staff and its public pages stop, and the owner can reactivate it', async () => {
    const owner = await signUp(app, 'susp-owner');
    const s = await setUp(owner);

    await api()
      .post(`/api/v1/tenants/${s.tenantId}/suspend`)
      .set(bearer(owner))
      .send({ reason: 'Vacaciones de la empresa' })
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('suspended'));

    await api().get(`/api/v1/tenants/${s.tenantId}/roles`).set(bearer(owner)).expect(403);
    const page = await publicPage(s.slug).expect(404);
    expect(page.body.message).toBe('Business not found');

    await api()
      .post(`/api/v1/tenants/${s.tenantId}/reactivate`)
      .set(bearer(owner))
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('active'));
    await api().get(`/api/v1/tenants/${s.tenantId}/roles`).set(bearer(owner)).expect(200);
  });

  it('lets an administrator suspend, and refuses a professional', async () => {
    const owner = await signUp(app, 'admin-owner');
    const s = await setUp(owner);
    const pro = await signUp(app, 'admin-pro');
    await addStaff(app, owner, s.business, pro, 'Profesional');
    const admin = await signUp(app, 'admin-admin');
    await addStaff(app, owner, s.business, admin, 'Admin');

    await api().post(`/api/v1/tenants/${s.tenantId}/suspend`).set(bearer(pro)).send({}).expect(403);
    await api().post(`/api/v1/tenants/${s.tenantId}/suspend`).set(bearer(admin)).send({}).expect(200);
    await api().post(`/api/v1/tenants/${s.tenantId}/reactivate`).set(bearer(admin)).expect(200);
  });

  it('refuses a state change that does not apply', async () => {
    const owner = await signUp(app, 'state-owner');
    const s = await setUp(owner);

    await api()
      .post(`/api/v1/tenants/${s.tenantId}/reactivate`)
      .set(bearer(owner))
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('INVALID_TENANT_STATE'));
  });

  it('deletes a business only when its URL is typed exactly, and keeps its data', async () => {
    const owner = await signUp(app, 'del-owner');
    const s = await setUp(owner);

    await api()
      .post(`/api/v1/tenants/${s.tenantId}/delete`)
      .set(bearer(owner))
      .send({ confirmSlug: 'otra-url' })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('SLUG_CONFIRMATION_MISMATCH'));

    await api()
      .post(`/api/v1/tenants/${s.tenantId}/delete`)
      .set(bearer(owner))
      .send({ confirmSlug: s.slug })
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('deleted'));

    // Nothing answers for it any more, not even to reactivate it.
    await api().get(`/api/v1/tenants/${s.tenantId}/roles`).set(bearer(owner)).expect(403);
    await api().post(`/api/v1/tenants/${s.tenantId}/reactivate`).set(bearer(owner)).expect(403);
    await publicPage(s.slug).expect(404);

    // The rows are still there: roles, the owner's membership, and the audit trail.
    const db = app.get(DatabaseContext);
    const roles = await db.withTenant(s.tenantId, (em) =>
      em.query(`SELECT count(*)::int AS n FROM roles WHERE tenant_id = $1`, [s.tenantId]),
    );
    expect(roles[0].n).toBe(4);
    const row = await db.global((em) =>
      em.query(`SELECT status, deleted_at FROM tenants WHERE id = $1`, [s.tenantId]),
    );
    expect(row[0].status).toBe('deleted');
    expect(row[0].deleted_at).not.toBeNull();
    const trail = await db.withTenant(s.tenantId, (em) =>
      em.query(`SELECT diff FROM audit_log WHERE entity = 'tenant' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [
        s.tenantId,
      ]),
    );
    expect(trail[0].diff.status).toEqual({ from: 'active', to: 'deleted' });
  });

  it('keeps a deleted business\'s URL reserved, so nobody can take it over', async () => {
    const owner = await signUp(app, 'reserved-owner');
    const s = await setUp(owner);
    await api()
      .post(`/api/v1/tenants/${s.tenantId}/delete`)
      .set(bearer(owner))
      .send({ confirmSlug: s.slug })
      .expect(200);

    const other = await signUp(app, 'reserved-other');
    await api()
      .post('/api/v1/tenants')
      .set(bearer(other))
      .send({ name: 'Imitación', slug: s.slug, timezone: 'UTC' })
      .expect(409)
      .expect((res) => expect(res.body.errorCode).toBe('SLUG_TAKEN'));
  });

  it('shows a deleted membership as deleted in the owner\'s list, so the app can hide it', async () => {
    const owner = await signUp(app, 'list-owner');
    const s = await setUp(owner);
    await api()
      .post(`/api/v1/tenants/${s.tenantId}/delete`)
      .set(bearer(owner))
      .send({ confirmSlug: s.slug })
      .expect(200);

    const me = await api().get('/api/v1/me').set(bearer(owner)).expect(200);
    const entry = me.body.memberships.find((m: { tenantId: string }) => m.tenantId === s.tenantId);
    expect(entry.tenantStatus).toBe('deleted');
  });
});
