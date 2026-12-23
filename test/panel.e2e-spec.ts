import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';
import { addStaff, type Business } from './support/fixtures.js';

const RANGE = 'from=2027-01-04T00:00:00-03:00&to=2027-01-05T00:00:00-03:00';

describe('Panel: calendar and metrics (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  /** Un recurso que trabaja los lunes de 09:00 a 13:00 (240 minutos) y un servicio de 30 minutos. */
  async function setUp(owner: Session) {
    const suffix = uniqueSuffix();
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(owner))
      .send({ name: `Panel ${suffix}`, slug: `panel-${suffix}`, timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const tenantId: string = created.body.id;
    await api()
      .patch(`/api/v1/tenants/${tenantId}/settings`)
      .set(bearer(owner))
      .send({ maxAdvanceDays: 365 })
      .expect(200);
    const members = await api().get(`/api/v1/tenants/${tenantId}/staff`).set(bearer(owner)).expect(200);
    const resource = await api()
      .post(`/api/v1/tenants/${tenantId}/resources`)
      .set(bearer(owner))
      .send({ type: 'staff', name: 'Dra. Ana', membershipId: members.body[0].id })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${resource.body.id}/working-hours`)
      .set(bearer(owner))
      .send({ hours: [{ weekday: 1, start: '09:00', end: '13:00' }] })
      .expect(200);
    const service = await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send({ name: 'Consulta', durationMinutes: 30 })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${resource.body.id}/services`)
      .set(bearer(owner))
      .send({ services: [{ serviceId: service.body.id }] })
      .expect(200);
    const roles = await api().get(`/api/v1/tenants/${tenantId}/roles`).set(bearer(owner)).expect(200);
    const roleId = (name: string) => roles.body.find((r: { name: string }) => r.name === name).id as string;
    return {
      tenantId,
      resourceId: resource.body.id as string,
      serviceId: service.body.id as string,
      business: { tenantId, ownerMembershipId: members.body[0].id, roleId } as Business,
    };
  }

  const book = (s: { tenantId: string; serviceId: string; resourceId: string }, owner: Session, startsAt: string) =>
    api()
      .post(`/api/v1/tenants/${s.tenantId}/bookings`)
      .set(bearer(owner))
      .send({ serviceId: s.serviceId, resourceId: s.resourceId, startsAt, customer: { phone: '+5491155550100', name: 'Cliente' } })
      .expect(201);

  it('reports occupancy and cancellations for the window', async () => {
    const owner = await signUp(app, 'metrics-owner');
    const s = await setUp(owner);

    // 30 minutos reservados, y una reserva que se canceló.
    await book(s, owner, '2027-01-04T09:00:00-03:00');
    const cancelled = await book(s, owner, '2027-01-04T10:00:00-03:00');
    await api()
      .post(`/api/v1/tenants/${s.tenantId}/bookings/${cancelled.body.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'error' })
      .expect(200);

    const res = await api().get(`/api/v1/tenants/${s.tenantId}/metrics?${RANGE}`).set(bearer(owner)).expect(200);
    expect(res.body.bookedMinutes).toBe(30);
    expect(res.body.openMinutes).toBe(240);
    expect(res.body.occupancy).toBe(0.125);
    // Una cancelada de dos reservas que se solicitaron o se confirmaron.
    expect(res.body.cancellationRate).toBe(0.5);
    expect(res.body.noShowRate).toBe(0);
    expect(res.body.counts).toMatchObject({ confirmed: 1, cancelled: 1 });
  });

  it('takes vacations out of the open time', async () => {
    const owner = await signUp(app, 'vacation-owner');
    const s = await setUp(owner);
    await api()
      .post(`/api/v1/tenants/${s.tenantId}/schedule-exceptions`)
      .set(bearer(owner))
      .send({
        resourceId: s.resourceId,
        kind: 'vacation',
        startsAt: '2027-01-04T10:00:00-03:00',
        endsAt: '2027-01-04T11:00:00-03:00',
      })
      .expect(201);

    const res = await api().get(`/api/v1/tenants/${s.tenantId}/metrics?${RANGE}`).set(bearer(owner)).expect(200);
    expect(res.body.openMinutes).toBe(180);
  });

  it('needs reports.read: an employee is refused the metrics', async () => {
    const owner = await signUp(app, 'metrics-pro-owner');
    const s = await setUp(owner);
    const pro = await signUp(app, 'metrics-pro');
    await addStaff(app, owner, s.business, pro, 'Empleado');

    await api().get(`/api/v1/tenants/${s.tenantId}/metrics?${RANGE}`).set(bearer(pro)).expect(403);
    await api().get(`/api/v1/tenants/${s.tenantId}/metrics?${RANGE}`).set(bearer(owner)).expect(200);
  });

  it('rejects a window longer than a year', async () => {
    const owner = await signUp(app, 'metrics-range-owner');
    const s = await setUp(owner);
    await api()
      .get(`/api/v1/tenants/${s.tenantId}/metrics?from=2027-01-01T00:00:00Z&to=2029-01-01T00:00:00Z`)
      .set(bearer(owner))
      .expect(400);
  });

  it('shows the agenda grouped by resource, limited to each person\'s own agenda', async () => {
    const owner = await signUp(app, 'calendar-owner');
    const s = await setUp(owner);
    const pro = await signUp(app, 'calendar-pro');
    const proMembership = await addStaff(app, owner, s.business, pro, 'Empleado');

    const proResource = await api()
      .post(`/api/v1/tenants/${s.tenantId}/resources`)
      .set(bearer(owner))
      .send({ type: 'staff', name: 'Pro', membershipId: proMembership })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${s.tenantId}/resources/${proResource.body.id}/working-hours`)
      .set(bearer(owner))
      .send({ hours: [{ weekday: 1, start: '09:00', end: '13:00' }] })
      .expect(200);
    await api()
      .put(`/api/v1/tenants/${s.tenantId}/resources/${proResource.body.id}/services`)
      .set(bearer(owner))
      .send({ services: [{ serviceId: s.serviceId }] })
      .expect(200);

    await book(s, owner, '2027-01-04T09:00:00-03:00');
    await api()
      .post(`/api/v1/tenants/${s.tenantId}/bookings`)
      .set(bearer(owner))
      .send({ serviceId: s.serviceId, resourceId: proResource.body.id, startsAt: '2027-01-04T10:00:00-03:00', customer: { phone: '+5491155550100', name: 'Mía' } })
      .expect(201);

    const all = await api().get(`/api/v1/tenants/${s.tenantId}/calendar?${RANGE}`).set(bearer(owner)).expect(200);
    expect(all.body.resources.length).toBe(2);
    expect(all.body.bookings.length).toBe(2);

    const mine = await api().get(`/api/v1/tenants/${s.tenantId}/calendar?${RANGE}`).set(bearer(pro)).expect(200);
    expect(mine.body.resources.map((r: { id: string }) => r.id)).toEqual([proResource.body.id]);
    expect(mine.body.bookings.map((b: { customerName: string }) => b.customerName)).toEqual(['Mía']);
  });
});
