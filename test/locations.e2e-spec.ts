import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DatabaseContext } from '../src/database/database-context.js';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';

describe('Locations (sedes) and their time zones (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  /** Un negocio en Buenos Aires, con un servicio y dos sedes: Madrid y Buenos Aires. */
  async function setUp(owner: Session) {
    const suffix = uniqueSuffix();
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(owner))
      .send({ name: `Sedes ${suffix}`, slug: `sedes-${suffix}`, timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const tenantId: string = created.body.id;
    await api().patch(`/api/v1/tenants/${tenantId}/settings`).set(bearer(owner)).send({ maxAdvanceDays: 365 }).expect(200);
    const members = await api().get(`/api/v1/tenants/${tenantId}/staff`).set(bearer(owner)).expect(200);
    const madrid = await api()
      .post(`/api/v1/tenants/${tenantId}/locations`)
      .set(bearer(owner))
      .send({ name: 'Madrid centro', timezone: 'Europe/Madrid' })
      .expect(201);
    const baires = await api()
      .post(`/api/v1/tenants/${tenantId}/locations`)
      .set(bearer(owner))
      .send({ name: 'Buenos Aires', timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const service = await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send({ name: 'Consulta', durationMinutes: 30 })
      .expect(201);
    return {
      tenantId,
      slug: created.body.slug as string,
      ownerMembershipId: members.body[0].id as string,
      madridId: madrid.body.id as string,
      bairesId: baires.body.id as string,
      serviceId: service.body.id as string,
    };
  }

  /** Un recurso que trabaja de 09:00 a 10:00 los lunes, en la sede dada, y ofrece el servicio. */
  async function resourceIn(
    owner: Session,
    s: { tenantId: string; ownerMembershipId: string; serviceId: string },
    body: Record<string, unknown>,
  ) {
    const res = await api()
      .post(`/api/v1/tenants/${s.tenantId}/resources`)
      .set(bearer(owner))
      .send({ type: 'room', name: `Sala ${uniqueSuffix()}`, ...body })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${s.tenantId}/resources/${res.body.id}/working-hours`)
      .set(bearer(owner))
      .send({ hours: [{ weekday: 1, start: '09:00', end: '10:00' }] })
      .expect(200);
    await api()
      .put(`/api/v1/tenants/${s.tenantId}/resources/${res.body.id}/services`)
      .set(bearer(owner))
      .send({ services: [{ serviceId: s.serviceId }] })
      .expect(200);
    return res.body.id as string;
  }

  it('reads hours in the zone of the location the resource works in', async () => {
    const owner = await signUp(app, 'loc-zone-owner');
    const s = await setUp(owner);
    await resourceIn(owner, s, { locationId: s.madridId });

    const res = await api()
      .get(`/api/v1/public/${s.slug}/availability`)
      .query({ serviceId: s.serviceId, from: '2027-01-04', to: '2027-01-04' })
      .expect(200);
    expect(res.body.slots[0]).toMatchObject({
      timezone: 'Europe/Madrid',
      localTime: '09:00',
      // Las 09:00 en Madrid (UTC+1 en enero) son las 08:00 UTC.
      startsAt: '2027-01-04T08:00:00.000Z',
    });
  });

  it('lets a resource keep its own zone over its location\'s', async () => {
    const owner = await signUp(app, 'loc-override-owner');
    const s = await setUp(owner);
    await resourceIn(owner, s, { locationId: s.madridId, timezone: 'America/Argentina/Buenos_Aires' });

    const res = await api()
      .get(`/api/v1/public/${s.slug}/availability`)
      .query({ serviceId: s.serviceId, from: '2027-01-04', to: '2027-01-04' })
      .expect(200);
    expect(res.body.slots[0]).toMatchObject({ timezone: 'America/Argentina/Buenos_Aires', startsAt: '2027-01-04T12:00:00.000Z' });
  });

  it('books in the location\'s zone: 09:00 Madrid is accepted, 09:00 Buenos Aires is outside its hours', async () => {
    const owner = await signUp(app, 'loc-book-owner');
    const s = await setUp(owner);
    await resourceIn(owner, s, { locationId: s.madridId });
    const body = (startsAt: string) => ({
      serviceId: s.serviceId,
      resourceId: undefined as unknown as string,
      startsAt,
      customer: { phone: '+5491155550100', name: 'Cliente', email: `loc-${uniqueSuffix()}@example.test` },
    });
    const resources = await api().get(`/api/v1/tenants/${s.tenantId}/resources`).set(bearer(owner)).expect(200);
    const resourceId = resources.body[0].id as string;

    await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({ ...body('2027-01-04T09:00:00+01:00'), resourceId })
      .expect(201);
    await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({ ...body('2027-01-04T09:00:00-03:00'), resourceId })
      .expect(409);
  });

  it('filters availability to one location', async () => {
    const owner = await signUp(app, 'loc-filter-owner');
    const s = await setUp(owner);
    await resourceIn(owner, s, { locationId: s.madridId });

    const other = await api()
      .get(`/api/v1/public/${s.slug}/availability`)
      .query({ serviceId: s.serviceId, from: '2027-01-04', to: '2027-01-04', locationId: s.bairesId })
      .expect(200);
    expect(other.body.slots).toEqual([]);
  });

  it('lists only active locations to the public, and stops taking resources into a deactivated one', async () => {
    const owner = await signUp(app, 'loc-active-owner');
    const s = await setUp(owner);

    await api()
      .patch(`/api/v1/tenants/${s.tenantId}/locations/${s.bairesId}`)
      .set(bearer(owner))
      .send({ active: false })
      .expect(200);

    const list = await api().get(`/api/v1/public/${s.slug}/locations`).expect(200);
    expect(list.body.map((l: { id: string }) => l.id)).toEqual([s.madridId]);

    await api()
      .post(`/api/v1/tenants/${s.tenantId}/resources`)
      .set(bearer(owner))
      .send({ type: 'room', name: 'Inactiva', locationId: s.bairesId })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('LOCATION_NOT_FOUND'));
  });

  it('refuses a location that belongs to another business', async () => {
    const ownerA = await signUp(app, 'loc-cross-a');
    const ownerB = await signUp(app, 'loc-cross-b');
    const a = await setUp(ownerA);
    const b = await setUp(ownerB);

    await api()
      .post(`/api/v1/tenants/${a.tenantId}/resources`)
      .set(bearer(ownerA))
      .send({ type: 'room', name: 'Ajena', locationId: b.madridId })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('LOCATION_NOT_FOUND'));
  });

  it('keeps each location\'s zone separate in the database', async () => {
    const owner = await signUp(app, 'loc-rls-owner');
    const s = await setUp(owner);
    const rows = await app.get(DatabaseContext).withTenant(s.tenantId, (em) =>
      em.query(`SELECT count(*)::int AS n FROM locations WHERE tenant_id = $1`, [s.tenantId]),
    );
    expect(rows[0].n).toBe(2);
  });

  describe('empleados por sede', () => {
    async function roleIdNamed(owner: Session, tenantId: string, name: string): Promise<string> {
      const roles = await api().get(`/api/v1/tenants/${tenantId}/roles`).set(bearer(owner)).expect(200);
      return roles.body.find((r: { name: string }) => r.name === name).id as string;
    }

    it('places an employee in a location when inviting, and lists it with the services of the role', async () => {
      const owner = await signUp(app, 'loc-staff-owner');
      const s = await setUp(owner);
      const empleado = await roleIdNamed(owner, s.tenantId, 'Empleado');
      const person = await signUp(app, 'loc-staff-person');

      const invited = await api()
        .post(`/api/v1/tenants/${s.tenantId}/staff`)
        .set(bearer(owner))
        .send({ email: person.user.email, roleId: empleado, locationId: s.madridId })
        .expect(201);
      expect(invited.body).toMatchObject({ locationId: s.madridId, serviceIds: [] });

      const agendas = await api().get(`/api/v1/tenants/${s.tenantId}/resources`).set(bearer(owner)).expect(200);
      expect(agendas.body.find((r: { membershipId: string }) => r.membershipId === invited.body.id)).toMatchObject({
        type: 'staff',
        locationId: s.madridId,
      });
    });

    it('moves an employee to another location, and refuses a location that does not exist', async () => {
      const owner = await signUp(app, 'loc-move-owner');
      const s = await setUp(owner);
      const empleado = await roleIdNamed(owner, s.tenantId, 'Empleado');
      const person = await signUp(app, 'loc-move-person');
      const invited = await api()
        .post(`/api/v1/tenants/${s.tenantId}/staff`)
        .set(bearer(owner))
        .send({ email: person.user.email, roleId: empleado, locationId: s.madridId })
        .expect(201);

      const moved = await api()
        .patch(`/api/v1/tenants/${s.tenantId}/staff/${invited.body.id}`)
        .set(bearer(owner))
        .send({ locationId: s.bairesId })
        .expect(200);
      expect(moved.body.locationId).toBe(s.bairesId);

      await api()
        .patch(`/api/v1/tenants/${s.tenantId}/staff/${invited.body.id}`)
        .set(bearer(owner))
        .send({ locationId: '00000000-0000-4000-8000-000000000000' })
        .expect(422);

      const removed = await api()
        .patch(`/api/v1/tenants/${s.tenantId}/staff/${invited.body.id}`)
        .set(bearer(owner))
        .send({ locationId: null })
        .expect(200);
      expect(removed.body.locationId).toBeNull();
    });

    it('lists the services of an employee\'s position', async () => {
      const owner = await signUp(app, 'loc-services-owner');
      const s = await setUp(owner);
      const role = await api()
        .post(`/api/v1/tenants/${s.tenantId}/roles`)
        .set(bearer(owner))
        .send({ name: 'Consultor', permissions: [], serviceIds: [s.serviceId] })
        .expect(201);
      const person = await signUp(app, 'loc-services-person');
      const invited = await api()
        .post(`/api/v1/tenants/${s.tenantId}/staff`)
        .set(bearer(owner))
        .send({ email: person.user.email, roleId: role.body.id })
        .expect(201);
      expect(invited.body.serviceIds).toEqual([s.serviceId]);
      expect(invited.body.locationId).toBeNull();
    });
  });
});
