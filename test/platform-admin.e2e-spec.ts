import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp, bearer, platformAdmin, signUp, uniqueSuffix, type Session } from './support/create-app.js';

describe('Administración de la plataforma (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());
  const PASSWORD = 'correct horse battery';

  /** Un negocio con dos sedes creado por su propietario. */
  async function setUp(owner: Session) {
    const suffix = uniqueSuffix();
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(owner))
      .send({ name: `Admin ${suffix}`, slug: `admin-${suffix}`, timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const tenantId: string = created.body.id;
    await api()
      .post(`/api/v1/tenants/${tenantId}/locations`)
      .set(bearer(owner))
      .send({ name: 'Madrid centro', timezone: 'Europe/Madrid' })
      .expect(201);
    const madrid = await api()
      .post(`/api/v1/tenants/${tenantId}/locations`)
      .set(bearer(owner))
      .send({ name: 'Buenos Aires', timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    return { tenantId, slug: created.body.slug as string, locationId: madrid.body.id as string };
  }

  it('keeps the platform area to the platform admin only', async () => {
    const owner = await signUp(app, 'adm-nonadmin');
    await api()
      .get('/api/v1/admin/tenants')
      .set(bearer(owner))
      .expect(403)
      .expect((res) => expect(res.body.errorCode).toBe('NOT_PLATFORM_ADMIN'));
    await api().get('/api/v1/admin/users').set(bearer(owner)).expect(403);
  });

  it('tells the app whether the person is the platform admin', async () => {
    const admin = await platformAdmin(app);
    const owner = await signUp(app, 'adm-me');
    expect((await api().get('/api/v1/me').set(bearer(admin)).expect(200)).body.isPlatformAdmin).toBe(true);
    expect((await api().get('/api/v1/me').set(bearer(owner)).expect(200)).body.isPlatformAdmin).toBe(false);
  });

  it('lists every business, and shows one with its sedes and its people', async () => {
    const admin = await platformAdmin(app);
    const owner = await signUp(app, 'adm-list-owner');
    const s = await setUp(owner);

    const list = await api().get('/api/v1/admin/tenants').set(bearer(admin)).expect(200);
    expect(list.body.find((t: { id: string }) => t.id === s.tenantId)).toMatchObject({
      slug: s.slug,
      status: 'active',
      locations: 2,
    });

    const detail = await api().get(`/api/v1/admin/tenants/${s.tenantId}`).set(bearer(admin)).expect(200);
    expect(detail.body.sedes.map((l: { name: string }) => l.name).sort()).toEqual(['Buenos Aires', 'Madrid centro']);
    expect(detail.body.personas.map((p: { email: string }) => p.email)).toEqual([owner.user.email]);
  });

  it('suspends a business: its public page closes, and its owner cannot change that', async () => {
    const admin = await platformAdmin(app);
    const owner = await signUp(app, 'adm-susp-owner');
    const s = await setUp(owner);

    await api()
      .post(`/api/v1/admin/tenants/${s.tenantId}/suspend`)
      .set(bearer(admin))
      .send({ reason: 'Falta de pago' })
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('suspended'));
    await api().get(`/api/v1/public/${s.slug}/locations`).expect(404);
    await api().post(`/api/v1/tenants/${s.tenantId}/suspend`).set(bearer(owner)).send({}).expect(404);

    await api()
      .post(`/api/v1/admin/tenants/${s.tenantId}/reactivate`)
      .set(bearer(admin))
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('active'));
    await api().get(`/api/v1/public/${s.slug}/locations`).expect(200);
  });

  it('suspends one sede and reactivates it; the public site follows', async () => {
    const admin = await platformAdmin(app);
    const owner = await signUp(app, 'adm-loc-owner');
    const s = await setUp(owner);
    const publicIds = async () =>
      (await api().get(`/api/v1/public/${s.slug}/locations`).expect(200)).body.map((l: { id: string }) => l.id);

    expect(await publicIds()).toContain(s.locationId);
    await api()
      .post(`/api/v1/admin/tenants/${s.tenantId}/locations/${s.locationId}/suspend`)
      .set(bearer(admin))
      .expect(200);
    expect(await publicIds()).not.toContain(s.locationId);

    await api()
      .post(`/api/v1/admin/tenants/${s.tenantId}/locations/${s.locationId}/reactivate`)
      .set(bearer(admin))
      .expect(200);
    expect(await publicIds()).toContain(s.locationId);
  });

  it('disables a user: they cannot sign in again; the admin cannot disable their own account', async () => {
    const admin = await platformAdmin(app);
    const person = await signUp(app, 'adm-disable');
    const signIn = () => api().post('/api/v1/auth/sign-in').send({ email: person.user.email, password: PASSWORD });

    await api().post(`/api/v1/admin/users/${person.user.id}/disable`).set(bearer(admin)).expect(200);
    await signIn()
      .expect(403)
      .expect((res) => expect(res.body.errorCode).toBe('ACCOUNT_DISABLED'));
    const users = await api().get('/api/v1/admin/users').set(bearer(admin)).expect(200);
    expect(users.body.find((u: { id: string }) => u.id === person.user.id)).toMatchObject({ disabled: true });

    await api().post(`/api/v1/admin/users/${person.user.id}/enable`).set(bearer(admin)).expect(200);
    await signIn().expect(200);

    await api()
      .post(`/api/v1/admin/users/${admin.user.id}/disable`)
      .set(bearer(admin))
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('CANNOT_DISABLE_SELF'));
  });

  it('deletes a business only when its URL is typed exactly', async () => {
    const admin = await platformAdmin(app);
    const owner = await signUp(app, 'adm-del-owner');
    const s = await setUp(owner);

    await api()
      .post(`/api/v1/admin/tenants/${s.tenantId}/delete`)
      .set(bearer(admin))
      .send({ confirmSlug: 'otra-url' })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('SLUG_CONFIRMATION_MISMATCH'));
    await api()
      .post(`/api/v1/admin/tenants/${s.tenantId}/delete`)
      .set(bearer(admin))
      .send({ confirmSlug: s.slug })
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('deleted'));
  });
});
