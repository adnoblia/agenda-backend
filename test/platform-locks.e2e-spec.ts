import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DatabaseContext } from '../src/database/database-context.js';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';

describe('Bloqueos de plataforma: usuario y sede (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());
  const db = () => app.get(DatabaseContext);

  async function disableUser(email: string) {
    await db().global((em) => em.query(`UPDATE users SET disabled_at = now() WHERE email = $1`, [email]));
  }

  async function suspendLocation(tenantId: string, locationId: string) {
    await db().withTenant(tenantId, (em) =>
      em.query(`UPDATE locations SET suspended_at = now() WHERE id = $1 AND tenant_id = $2`, [locationId, tenantId]),
    );
  }

  /** Negocio con dos sedes, un servicio y una agenda en Madrid los lunes de 09:00 a 10:00. */
  async function setUp(owner: Session) {
    const suffix = uniqueSuffix();
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(owner))
      .send({ name: `Bloqueos ${suffix}`, slug: `bloqueos-${suffix}`, timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const tenantId: string = created.body.id;
    await api().patch(`/api/v1/tenants/${tenantId}/settings`).set(bearer(owner)).send({ maxAdvanceDays: 365 }).expect(200);
    const madrid = await api()
      .post(`/api/v1/tenants/${tenantId}/locations`)
      .set(bearer(owner))
      .send({ name: 'Madrid centro', timezone: 'Europe/Madrid' })
      .expect(201);
    const service = await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send({ name: 'Consulta', durationMinutes: 30 })
      .expect(201);
    const agenda = await api()
      .post(`/api/v1/tenants/${tenantId}/resources`)
      .set(bearer(owner))
      .send({ type: 'room', name: 'Sala Madrid', locationId: madrid.body.id })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${agenda.body.id}/working-hours`)
      .set(bearer(owner))
      .send({ hours: [{ weekday: 1, start: '09:00', end: '10:00' }] })
      .expect(200);
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${agenda.body.id}/services`)
      .set(bearer(owner))
      .send({ services: [{ serviceId: service.body.id }] })
      .expect(200);
    return {
      tenantId,
      slug: created.body.slug as string,
      madridId: madrid.body.id as string,
      serviceId: service.body.id as string,
      resourceId: agenda.body.id as string,
    };
  }

  it('a disabled user cannot sign in, and the session they already had stops working', async () => {
    const person = await signUp(app, 'lock-user');
    await api().get('/api/v1/me').set(bearer(person)).expect(200);

    await disableUser(person.user.email);

    await api()
      .post('/api/v1/auth/sign-in')
      .send({ email: person.user.email, password: 'correct horse battery' })
      .expect(403)
      .expect((res) => expect(res.body.errorCode).toBe('ACCOUNT_DISABLED'));
    await api().get('/api/v1/me').set(bearer(person)).expect(401);
  });

  it('a suspended location takes its employees out of service until it is reactivated', async () => {
    const owner = await signUp(app, 'lock-loc-owner');
    const s = await setUp(owner);
    const roles = await api().get(`/api/v1/tenants/${s.tenantId}/roles`).set(bearer(owner)).expect(200);
    const empleado = roles.body.find((r: { name: string }) => r.name === 'Empleado').id as string;
    const person = await signUp(app, 'lock-loc-person');
    const invited = await api()
      .post(`/api/v1/tenants/${s.tenantId}/staff`)
      .set(bearer(owner))
      .send({ email: person.user.email, roleId: empleado, locationId: s.madridId })
      .expect(201);
    await api().post(`/api/v1/me/memberships/${invited.body.id}/accept`).set(bearer(person)).expect(200);
    const agenda = `/api/v1/tenants/${s.tenantId}/bookings`;
    const window = { from: '2027-01-04T00:00:00-03:00', to: '2027-01-05T00:00:00-03:00' };
    await api().get(agenda).query(window).set(bearer(person)).expect(200);

    await suspendLocation(s.tenantId, s.madridId);

    await api().get(agenda).query(window).set(bearer(person)).expect(403);
    await api().get(agenda).query(window).set(bearer(owner)).expect(200);
  });

  it('a suspended location leaves the public site: its list, its availability and its bookings', async () => {
    const owner = await signUp(app, 'lock-public-owner');
    const s = await setUp(owner);
    const query = { serviceId: s.serviceId, from: '2027-01-04', to: '2027-01-04' };

    const before = await api().get(`/api/v1/public/${s.slug}/locations`).expect(200);
    expect(before.body.map((l: { id: string }) => l.id)).toContain(s.madridId);
    const open = await api().get(`/api/v1/public/${s.slug}/availability`).query(query).expect(200);
    expect(open.body.slots.length).toBeGreaterThan(0);

    await suspendLocation(s.tenantId, s.madridId);

    const after = await api().get(`/api/v1/public/${s.slug}/locations`).expect(200);
    expect(after.body.map((l: { id: string }) => l.id)).not.toContain(s.madridId);
    const closed = await api().get(`/api/v1/public/${s.slug}/availability`).query(query).expect(200);
    expect(closed.body.slots).toEqual([]);
    const catalog = await api().get(`/api/v1/public/${s.slug}/catalog`).expect(200);
    expect(catalog.body.resources).toEqual([]);

    await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({
        serviceId: s.serviceId,
        resourceId: s.resourceId,
        startsAt: '2027-01-04T09:00:00-03:00',
        customer: { name: 'Clienta', phone: '+5491155550100' },
      })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('RESOURCE_UNAVAILABLE'));
  });
});
