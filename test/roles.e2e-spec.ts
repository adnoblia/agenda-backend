import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DatabaseContext } from '../src/database/database-context.js';
import { createTestApp, bearer, signUp, type Session } from './support/create-app.js';
import { createBusiness, type Business } from './support/fixtures.js';

const MONDAY = '2027-01-04';

describe('Roles as positions: services follow the role (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());
  const base = (b: Business) => `/api/v1/tenants/${b.tenantId}`;

  async function slugOf(b: Business): Promise<string> {
    const tenant = await api().get(base(b)).set(bearer(await ownerOf(b))).expect(200);
    return tenant.body.slug as string;
  }
  const owners = new Map<string, Session>();
  async function ownerOf(b: Business): Promise<Session> {
    return owners.get(b.tenantId)!;
  }

  async function setUp(owner: Session) {
    const b = await createBusiness(app, owner);
    owners.set(b.tenantId, owner);
    await api().patch(`${base(b)}/settings`).set(bearer(owner)).send({ maxAdvanceDays: 365 }).expect(200);
    const corte = await api()
      .post(`${base(b)}/services`)
      .set(bearer(owner))
      .send({ name: 'Corte', durationMinutes: 30 })
      .expect(201);
    const tinte = await api()
      .post(`${base(b)}/services`)
      .set(bearer(owner))
      .send({ name: 'Tinte', durationMinutes: 90 })
      .expect(201);
    return { b, slug: await slugOf(b), corteId: corte.body.id as string, tinteId: tinte.body.id as string };
  }

  async function createPosition(
    owner: Session,
    b: Business,
    name: string,
    serviceIds: string[],
    permissions: string[] = ['bookings.read.own'],
  ) {
    const created = await api()
      .post(`${base(b)}/roles`)
      .set(bearer(owner))
      .send({ name, permissions, serviceIds })
      .expect(201);
    return created.body.id as string;
  }

  /** Invita a una persona con un puesto y la hace aceptar. Devuelve la membresía. */
  async function hire(owner: Session, b: Business, roleId: string, label: string) {
    const person = await signUp(app, label);
    const invited = await api()
      .post(`${base(b)}/staff`)
      .set(bearer(owner))
      .send({ email: person.user.email, roleId })
      .expect(201);
    await api().post(`/api/v1/me/memberships/${invited.body.id}/accept`).set(bearer(person)).expect(200);
    return { person, membershipId: invited.body.id as string };
  }

  /** Una agenda que no es de un puesto (la del propietario) necesita sus servicios a mano. */
  async function linkService(owner: Session, b: Business, resourceId: string, serviceId: string) {
    await api()
      .put(`${base(b)}/resources/${resourceId}/services`)
      .set(bearer(owner))
      .send({ services: [{ serviceId }] })
      .expect(200);
  }

  async function hireWith(owner: Session, b: Business, roleId: string, label: string) {
    return hire(owner, b, roleId, label);
  }

  async function addAgenda(owner: Session, b: Business, membershipId: string) {
    const agenda = await api()
      .post(`${base(b)}/resources`)
      .set(bearer(owner))
      .send({ type: 'staff', name: 'Agenda', membershipId })
      .expect(201);
    await api()
      .put(`${base(b)}/resources/${agenda.body.id}/working-hours`)
      .set(bearer(owner))
      .send({ hours: [{ weekday: 1, start: '09:00', end: '12:00' }] })
      .expect(200);
    return agenda.body.id as string;
  }

  async function resourcesOffering(slug: string, serviceId: string): Promise<string[]> {
    const res = await api()
      .get(`/api/v1/public/${slug}/availability`)
      .query({ serviceId, from: MONDAY, to: MONDAY })
      .expect(200);
    return [...new Set(res.body.slots.map((s: { resourceId: string }) => s.resourceId))] as string[];
  }

  it('gives a position its services: people with it can take them, and lose them when removed', async () => {
    const owner = await signUp(app, 'pos-owner');
    const { b, slug, corteId, tinteId } = await setUp(owner);
    const peluquero = await createPosition(owner, b, 'Peluquero', [corteId]);
    const { membershipId } = await hire(owner, b, peluquero, 'pos-emp');
    const agenda = await addAgenda(owner, b, membershipId);

    expect(await resourcesOffering(slug, corteId)).toEqual([agenda]);
    expect(await resourcesOffering(slug, tinteId)).toEqual([]);

    // Se agrega el tinte al puesto: la agenda de la persona lo recibe sin tocarla a mano.
    await api()
      .patch(`${base(b)}/roles/${peluquero}`)
      .set(bearer(owner))
      .send({ serviceIds: [corteId, tinteId] })
      .expect(200);
    expect(await resourcesOffering(slug, tinteId)).toEqual([agenda]);

    // Se quita el corte: la agenda deja de ofrecerlo.
    await api()
      .patch(`${base(b)}/roles/${peluquero}`)
      .set(bearer(owner))
      .send({ serviceIds: [tinteId] })
      .expect(200);
    expect(await resourcesOffering(slug, corteId)).toEqual([]);
  });

  it('gives a person the services of their position when they change position', async () => {
    const owner = await signUp(app, 'change-owner');
    const { b, slug, corteId, tinteId } = await setUp(owner);
    const peluquero = await createPosition(owner, b, 'Peluquero', [corteId]);
    const manicura = await createPosition(owner, b, 'Manicurista', [tinteId]);
    const { membershipId } = await hire(owner, b, peluquero, 'change-emp');
    const agenda = await addAgenda(owner, b, membershipId);
    expect(await resourcesOffering(slug, corteId)).toEqual([agenda]);

    await api()
      .patch(`${base(b)}/staff/${membershipId}`)
      .set(bearer(owner))
      .send({ roleId: manicura })
      .expect(200);

    expect(await resourcesOffering(slug, corteId)).toEqual([]);
    expect(await resourcesOffering(slug, tinteId)).toEqual([agenda]);
  });

  it('keeps a person\'s own duration for a service that stays on their position', async () => {
    const owner = await signUp(app, 'override-owner');
    const { b, corteId, tinteId } = await setUp(owner);
    const peluquero = await createPosition(owner, b, 'Peluquero', [corteId]);
    const { membershipId } = await hire(owner, b, peluquero, 'override-emp');
    const agenda = await addAgenda(owner, b, membershipId);

    await api()
      .put(`${base(b)}/resources/${agenda}/services`)
      .set(bearer(owner))
      .send({ services: [{ serviceId: corteId, durationOverrideMinutes: 45 }] })
      .expect(200);

    await api()
      .patch(`${base(b)}/roles/${peluquero}`)
      .set(bearer(owner))
      .send({ serviceIds: [corteId, tinteId] })
      .expect(200);

    const db = app.get(DatabaseContext);
    const links = await db.withTenant(b.tenantId, (em) =>
      em.query(
        `SELECT service_id, duration_override_minutes FROM resource_services WHERE resource_id = $1 ORDER BY service_id`,
        [agenda],
      ),
    );
    const corte = links.find((l: { service_id: string }) => l.service_id === corteId);
    expect(corte.duration_override_minutes).toBe(45);
    expect(links.map((l: { service_id: string }) => l.service_id).sort()).toEqual([corteId, tinteId].sort());
  });

  describe('confirming bookings', () => {
    const PHONE = '+5491155550100';

    const uniqueName = () => Math.random().toString(36).slice(2, 8);

    /** Un negocio con su corte y la URL pública; los puestos se crean en cada prueba. */
    async function withBusiness(owner: Session) {
      const { b, slug, corteId } = await setUp(owner);
      return { b, slug, corteId };
    }

    async function pendingOn(owner: Session, b: Business, resourceId: string, serviceId: string, startsAt: string) {
      const created = await api()
        .post(`${base(b)}/bookings`)
        .set(bearer(owner))
        .send({
          serviceId,
          resourceId,
          startsAt,
          status: 'pending',
          customer: { name: 'Cliente', phone: PHONE },
        });
      if (created.status !== 201) throw new Error(`${created.status} ${JSON.stringify(created.body)}`);
      return created.body.id as string;
    }

    it('lets an employee with bookings.confirm.own confirm their own bookings, and nothing else', async () => {
      const owner = await signUp(app, 'conf-owner');
      const { b, corteId } = await withBusiness(owner);
      const emp = await createPosition(owner, b, `Peluquero ${uniqueName()}`, [corteId], [
        'bookings.read.own',
        'bookings.confirm.own',
      ]);
      const { membershipId, person } = await hireWith(owner, b, emp, 'conf-emp');
      const own = await addAgenda(owner, b, membershipId);
      const ownerAgenda = await addAgenda(owner, b, b.ownerMembershipId);
      await linkService(owner, b, ownerAgenda, corteId);

      const mine = await pendingOn(owner, b, own, corteId, '2027-01-04T09:00:00-03:00');
      const theirs = await pendingOn(owner, b, ownerAgenda, corteId, '2027-01-04T10:00:00-03:00');

      // Ve solo su agenda, con el teléfono del cliente, porque puede confirmar.
      const list = await api()
        .get(`${base(b)}/bookings?from=2027-01-04T00:00:00-03:00&to=2027-01-05T00:00:00-03:00`)
        .set(bearer(person))
        .expect(200);
      expect(list.body.map((x: { id: string }) => x.id)).toEqual([mine]);
      expect(list.body[0].customerPhone).toBe(PHONE);

      await api().post(`${base(b)}/bookings/${theirs}/confirm`).set(bearer(person)).expect(403);
      await api().post(`${base(b)}/bookings/${mine}/cancel`).set(bearer(person)).send({}).expect(403);

      const confirmed = await api().post(`${base(b)}/bookings/${mine}/confirm`).set(bearer(person)).expect(200);
      expect(confirmed.body.status).toBe('confirmed');
    });

    it('does not let an employee without bookings.confirm.own confirm, nor see the phone', async () => {
      const owner = await signUp(app, 'noconf-owner');
      const { b, corteId } = await withBusiness(owner);
      const readOnly = await createPosition(owner, b, `Solo ver ${uniqueName()}`, [corteId]);
      const { membershipId, person } = await hireWith(owner, b, readOnly, 'noconf-emp');
      const own = await addAgenda(owner, b, membershipId);
      const pending = await pendingOn(owner, b, own, corteId, '2027-01-04T09:00:00-03:00');

      await api().post(`${base(b)}/bookings/${pending}/confirm`).set(bearer(person)).expect(403);

      const list = await api()
        .get(`${base(b)}/bookings?from=2027-01-04T00:00:00-03:00&to=2027-01-05T00:00:00-03:00`)
        .set(bearer(person))
        .expect(200);
      expect(list.body.map((x: { id: string }) => x.id)).toEqual([pending]);
      expect(list.body[0]).not.toHaveProperty('customerPhone');
    });

    it('never shows the customer phone on the public page', async () => {
      const owner = await signUp(app, 'pub-owner');
      const { b, slug, corteId } = await withBusiness(owner);
      const agenda = await addAgenda(owner, b, b.ownerMembershipId);
      await linkService(owner, b, agenda, corteId);
      await pendingOn(owner, b, agenda, corteId, '2027-01-04T09:00:00-03:00');
      const res = await api()
        .get(`/api/v1/public/${slug}/availability`)
        .query({ serviceId: corteId, from: MONDAY, to: MONDAY })
        .expect(200);
      expect(JSON.stringify(res.body)).not.toContain(PHONE);
    });
  });

  it('refuses a position that lists a service from another business', async () => {
    const ownerA = await signUp(app, 'cross-a');
    const ownerB = await signUp(app, 'cross-b');
    const a = await setUp(ownerA);
    const b = await setUp(ownerB);

    await api()
      .post(`${base(a.b)}/roles`)
      .set(bearer(ownerA))
      .send({ name: 'Intruso', permissions: [], serviceIds: [b.corteId] })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('SERVICE_NOT_FOUND'));
  });

  it('tells each person the permissions of their membership in /me, so the app can show only their menu', async () => {
    const owner = await signUp(app, 'me-perms-owner');
    const b = await createBusiness(app, owner);
    owners.set(b.tenantId, owner);
    const corte = await api().post(`${base(b)}/services`).set(bearer(owner)).send({ name: 'Corte', durationMinutes: 30 }).expect(201);
    const peluquero = await createPosition(owner, b, 'Peluquero', [corte.body.id], ['bookings.read.own', 'bookings.confirm.own']);
    const { person } = await hire(owner, b, peluquero, 'me-perms-emp');

    const mine = await api().get('/api/v1/me').set(bearer(person)).expect(200);
    const entry = mine.body.memberships.find((m: { tenantId: string }) => m.tenantId === b.tenantId);
    expect([...entry.permissions].sort()).toEqual(['bookings.confirm.own', 'bookings.read.own']);

    const ownerView = await api().get('/api/v1/me').set(bearer(owner)).expect(200);
    const ownerEntry = ownerView.body.memberships.find((m: { tenantId: string }) => m.tenantId === b.tenantId);
    expect(ownerEntry.permissions).toContain('staff.manage');
    expect(ownerEntry.permissions).toContain('tenant.settings.manage');
  });
});
