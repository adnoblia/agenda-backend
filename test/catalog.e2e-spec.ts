import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DatabaseContext } from '../src/database/database-context.js';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';
import { addStaff, createBusiness, type Business } from './support/fixtures.js';

describe('Catalogue, working hours and customers (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());
  const base = (b: Business) => `/api/v1/tenants/${b.tenantId}`;

  async function createStaffResource(owner: Session, b: Business, membershipId: string, name: string) {
    const res = await api()
      .post(`${base(b)}/resources`)
      .set(bearer(owner))
      .send({ type: 'staff', name, membershipId })
      .expect(201);
    return res.body.id as string;
  }

  describe('resources and services', () => {
    it('stores and returns the category of a service, and allows none', async () => {
      const owner = await signUp(app, 'svc-cat');
      const b = await createBusiness(app, owner);

      const withCategory = await api()
        .post(`${base(b)}/services`)
        .set(bearer(owner))
        .send({ name: 'Corte', durationMinutes: 30, category: 'Cabello' })
        .expect(201);
      expect(withCategory.body.category).toBe('Cabello');

      const without = await api()
        .post(`${base(b)}/services`)
        .set(bearer(owner))
        .send({ name: 'Consulta', durationMinutes: 30 })
        .expect(201);
      expect(without.body.category).toBeNull();

      const renamed = await api()
        .patch(`${base(b)}/services/${withCategory.body.id}`)
        .set(bearer(owner))
        .send({ category: '  Barba ' })
        .expect(200);
      expect(renamed.body.category).toBe('Barba');

      await api()
        .post(`${base(b)}/services`)
        .set(bearer(owner))
        .send({ name: 'Mal', durationMinutes: 30, category: '   ' })
        .expect(400);
    });

    it('creates a staff resource for a member and a room without a person', async () => {
      const owner = await signUp(app, 'res-owner');
      const b = await createBusiness(app, owner);

      const staff = await api()
        .post(`${base(b)}/resources`)
        .set(bearer(owner))
        .send({ type: 'staff', name: 'Dra. Ana', membershipId: b.ownerMembershipId, color: '#1E88E5' })
        .expect(201);
      expect(staff.body).toMatchObject({ type: 'staff', acceptsBookings: true, active: true });

      const room = await api()
        .post(`${base(b)}/resources`)
        .set(bearer(owner))
        .send({ type: 'room', name: 'Sala 1', acceptsBookings: false })
        .expect(201);
      expect(room.body.acceptsBookings).toBe(false);
    });

    it('requires a membership for a staff resource', async () => {
      const owner = await signUp(app, 'res-noperson');
      const b = await createBusiness(app, owner);
      await api()
        .post(`${base(b)}/resources`)
        .set(bearer(owner))
        .send({ type: 'staff', name: 'Sin persona' })
        .expect(400);
    });

    it('refuses a membership from another business', async () => {
      const ownerA = await signUp(app, 'res-cross-a');
      const ownerB = await signUp(app, 'res-cross-b');
      const a = await createBusiness(app, ownerA);
      const b = await createBusiness(app, ownerB);

      await api()
        .post(`${base(a)}/resources`)
        .set(bearer(ownerA))
        .send({ type: 'staff', name: 'Intruso', membershipId: b.ownerMembershipId })
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('MEMBERSHIP_NOT_FOUND'));
    });

    it('allows one agenda per person', async () => {
      const owner = await signUp(app, 'res-once');
      const b = await createBusiness(app, owner);
      await createStaffResource(owner, b, b.ownerMembershipId, 'Primera');
      await api()
        .post(`${base(b)}/resources`)
        .set(bearer(owner))
        .send({ type: 'staff', name: 'Segunda', membershipId: b.ownerMembershipId })
        .expect(409)
        .expect((res) => expect(res.body.errorCode).toBe('RESOURCE_EXISTS'));
    });

    it('lets the owner turn a resource off for bookings without deleting it', async () => {
      const owner = await signUp(app, 'res-toggle');
      const b = await createBusiness(app, owner);
      const id = await createStaffResource(owner, b, b.ownerMembershipId, 'Toggle');

      const updated = await api()
        .patch(`${base(b)}/resources/${id}`)
        .set(bearer(owner))
        .send({ acceptsBookings: false })
        .expect(200);
      expect(updated.body.acceptsBookings).toBe(false);
    });

    it('creates services and validates duration and currency', async () => {
      const owner = await signUp(app, 'svc');
      const b = await createBusiness(app, owner);

      const service = await api()
        .post(`${base(b)}/services`)
        .set(bearer(owner))
        .send({ name: 'Limpieza', durationMinutes: 45, priceCents: 1500000, bufferAfterMinutes: 10 })
        .expect(201);
      expect(service.body).toMatchObject({
        durationMinutes: 45,
        priceCents: 1500000,
        currency: 'ARS',
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 10,
      });

      await api()
        .post(`${base(b)}/services`)
        .set(bearer(owner))
        .send({ name: 'Malo', durationMinutes: 3 })
        .expect(400);
      await api()
        .post(`${base(b)}/services`)
        .set(bearer(owner))
        .send({ name: 'Precio decimal', durationMinutes: 30, priceCents: 10.5 })
        .expect(400);
    });

    it('links services to a resource, and refuses another business\'s service', async () => {
      const ownerA = await signUp(app, 'link-a');
      const ownerB = await signUp(app, 'link-b');
      const a = await createBusiness(app, ownerA);
      const b = await createBusiness(app, ownerB);
      const resourceId = await createStaffResource(ownerA, a, a.ownerMembershipId, 'Con servicio');

      const own = await api()
        .post(`${base(a)}/services`)
        .set(bearer(ownerA))
        .send({ name: 'Corte', durationMinutes: 30 })
        .expect(201);
      const foreign = await api()
        .post(`${base(b)}/services`)
        .set(bearer(ownerB))
        .send({ name: 'Ajeno', durationMinutes: 30 })
        .expect(201);

      const linked = await api()
        .put(`${base(a)}/resources/${resourceId}/services`)
        .set(bearer(ownerA))
        .send({ services: [{ serviceId: own.body.id, durationOverrideMinutes: 60, priceOverrideCents: 900000 }] })
        .expect(200);
      expect(linked.body.services).toEqual([
        { serviceId: own.body.id, durationOverrideMinutes: 60, priceOverrideCents: 900000 },
      ]);

      await api()
        .put(`${base(a)}/resources/${resourceId}/services`)
        .set(bearer(ownerA))
        .send({ services: [{ serviceId: foreign.body.id }] })
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('SERVICE_NOT_FOUND'));
    });

    it('lets an employee read the catalogue but not change it', async () => {
      const owner = await signUp(app, 'cat-owner');
      const b = await createBusiness(app, owner);
      const pro = await signUp(app, 'cat-pro');
      await addStaff(app, owner, b, pro, 'Empleado');

      await api().get(`${base(b)}/services`).set(bearer(pro)).expect(200);
      await api()
        .post(`${base(b)}/services`)
        .set(bearer(pro))
        .send({ name: 'Intento', durationMinutes: 30 })
        .expect(403);
    });
  });

  describe('working hours', () => {
    it('stores a split day and returns it in order', async () => {
      const owner = await signUp(app, 'wh-split');
      const b = await createBusiness(app, owner);
      const id = await createStaffResource(owner, b, b.ownerMembershipId, 'Split');

      await api()
        .put(`${base(b)}/resources/${id}/working-hours`)
        .set(bearer(owner))
        .send({
          hours: [
            { weekday: 1, start: '15:00', end: '19:00' },
            { weekday: 1, start: '09:00', end: '13:00' },
            { weekday: 2, start: '09:00', end: '17:00' },
          ],
        })
        .expect(200);

      const read = await api().get(`${base(b)}/resources/${id}/working-hours`).set(bearer(owner)).expect(200);
      expect(read.body).toEqual([
        { weekday: 1, start: '09:00', end: '13:00' },
        { weekday: 1, start: '15:00', end: '19:00' },
        { weekday: 2, start: '09:00', end: '17:00' },
      ]);
    });

    it('replaces the whole week on each save', async () => {
      const owner = await signUp(app, 'wh-replace');
      const b = await createBusiness(app, owner);
      const id = await createStaffResource(owner, b, b.ownerMembershipId, 'Replace');

      await api()
        .put(`${base(b)}/resources/${id}/working-hours`)
        .set(bearer(owner))
        .send({ hours: [{ weekday: 3, start: '10:00', end: '12:00' }] })
        .expect(200);
      const cleared = await api()
        .put(`${base(b)}/resources/${id}/working-hours`)
        .set(bearer(owner))
        .send({ hours: [] })
        .expect(200);
      expect(cleared.body).toEqual([]);
    });

    it('refuses overlapping blocks on the same day with 409 HOURS_OVERLAP', async () => {
      const owner = await signUp(app, 'wh-overlap');
      const b = await createBusiness(app, owner);
      const id = await createStaffResource(owner, b, b.ownerMembershipId, 'Overlap');

      await api()
        .put(`${base(b)}/resources/${id}/working-hours`)
        .set(bearer(owner))
        .send({
          hours: [
            { weekday: 5, start: '09:00', end: '13:00' },
            { weekday: 5, start: '12:00', end: '15:00' },
          ],
        })
        .expect(409)
        .expect((res) => expect(res.body.errorCode).toBe('HOURS_OVERLAP'));
    });

    it('rejects a block that ends before it starts', async () => {
      const owner = await signUp(app, 'wh-order');
      const b = await createBusiness(app, owner);
      const id = await createStaffResource(owner, b, b.ownerMembershipId, 'Order');
      await api()
        .put(`${base(b)}/resources/${id}/working-hours`)
        .set(bearer(owner))
        .send({ hours: [{ weekday: 1, start: '13:00', end: '09:00' }] })
        .expect(400);
    });

    it('does not let an employee edit any schedule, not even their own', async () => {
      const owner = await signUp(app, 'own-owner');
      const b = await createBusiness(app, owner);
      const pro = await signUp(app, 'own-pro');
      const proMembership = await addStaff(app, owner, b, pro, 'Empleado');

      const proResource = await createStaffResource(owner, b, proMembership, 'Pro');
      const hours = { hours: [{ weekday: 1, start: '09:00', end: '12:00' }] };

      await api()
        .put(`${base(b)}/resources/${proResource}/working-hours`)
        .set(bearer(pro))
        .send(hours)
        .expect(403);
      await api()
        .put(`${base(b)}/resources/${proResource}/working-hours`)
        .set(bearer(owner))
        .send(hours)
        .expect(200);
    });

    it('does not let an employee book business-wide holidays', async () => {
      const owner = await signUp(app, 'hol-owner');
      const b = await createBusiness(app, owner);
      const pro = await signUp(app, 'hol-pro');
      await addStaff(app, owner, b, pro, 'Empleado');

      const holiday = {
        kind: 'holiday',
        startsAt: '2027-05-25T00:00:00-03:00',
        endsAt: '2027-05-26T00:00:00-03:00',
        reason: 'Revolución de Mayo',
      };
      await api().post(`${base(b)}/schedule-exceptions`).set(bearer(pro)).send(holiday).expect(403);
      await api().post(`${base(b)}/schedule-exceptions`).set(bearer(owner)).send(holiday).expect(201);

      const list = await api()
        .get(`${base(b)}/schedule-exceptions`)
        .set(bearer(owner))
        .expect(200);
      expect(list.body.length).toBe(1);
      expect(list.body[0].resourceId).toBeNull();
    });

    it('shows business-wide exceptions in a resource\'s list', async () => {
      const owner = await signUp(app, 'exc-list');
      const b = await createBusiness(app, owner);
      const id = await createStaffResource(owner, b, b.ownerMembershipId, 'Lista');

      await api()
        .post(`${base(b)}/schedule-exceptions`)
        .set(bearer(owner))
        .send({ kind: 'holiday', startsAt: '2027-07-09T00:00:00-03:00', endsAt: '2027-07-10T00:00:00-03:00' })
        .expect(201);
      await api()
        .post(`${base(b)}/schedule-exceptions`)
        .set(bearer(owner))
        .send({ resourceId: id, kind: 'vacation', startsAt: '2027-08-01T00:00:00-03:00', endsAt: '2027-08-15T00:00:00-03:00' })
        .expect(201);

      const list = await api()
        .get(`${base(b)}/schedule-exceptions?resourceId=${id}`)
        .set(bearer(owner))
        .expect(200);
      expect(list.body.map((e: { kind: string }) => e.kind).sort()).toEqual(['holiday', 'vacation']);
    });

    it('rejects an exception that ends before it starts', async () => {
      const owner = await signUp(app, 'exc-order');
      const b = await createBusiness(app, owner);
      await api()
        .post(`${base(b)}/schedule-exceptions`)
        .set(bearer(owner))
        .send({ kind: 'block', startsAt: '2027-01-02T10:00:00Z', endsAt: '2027-01-02T09:00:00Z' })
        .expect(400);
    });
  });

  describe('customers', () => {
    it('creates customers, finds them by name or email, and rejects duplicate emails', async () => {
      const owner = await signUp(app, 'cust-owner');
      const b = await createBusiness(app, owner);
      const suffix = uniqueSuffix();

      await api()
        .post(`${base(b)}/customers`)
        .set(bearer(owner))
        .send({ name: 'María Pérez', email: `maria-${suffix}@example.test`, phone: '+54 11 5555-0100' })
        .expect(201);
      await api()
        .post(`${base(b)}/customers`)
        .set(bearer(owner))
        .send({ name: 'Otra', email: `MARIA-${suffix}@example.test` })
        .expect(409)
        .expect((res) => expect(res.body.errorCode).toBe('CUSTOMER_EMAIL_TAKEN'));

      const byName = await api()
        .get(`${base(b)}/customers?q=pérez`)
        .set(bearer(owner))
        .expect(200);
      expect(byName.body.length).toBe(1);
      const byEmail = await api()
        .get(`${base(b)}/customers?q=maria-${suffix}`)
        .set(bearer(owner))
        .expect(200);
      expect(byEmail.body.length).toBe(1);
    });

    it('never returns another business\'s customers', async () => {
      const ownerA = await signUp(app, 'cust-a');
      const ownerB = await signUp(app, 'cust-b');
      const a = await createBusiness(app, ownerA);
      const b = await createBusiness(app, ownerB);
      await api()
        .post(`${base(a)}/customers`)
        .set(bearer(ownerA))
        .send({ name: 'Solo de A' })
        .expect(201);

      const seenByB = await api().get(`${base(b)}/customers`).set(bearer(ownerB)).expect(200);
      expect(seenByB.body).toEqual([]);
    });

    it('requires customers.read to list customers', async () => {
      const owner = await signUp(app, 'cust-read-owner');
      const b = await createBusiness(app, owner);
      const pro = await signUp(app, 'cust-read-pro');
      await addStaff(app, owner, b, pro, 'Empleado');

      // Un empleado no tiene customers.read: no ve la lista de clientes...
      await api().get(`${base(b)}/customers`).set(bearer(pro)).expect(403);
      // ...el propietario sí, y quien no es miembro tampoco.
      await api().get(`${base(b)}/customers`).set(bearer(owner)).expect(200);
      const stranger = await signUp(app, 'cust-read-none');
      await api().get(`${base(b)}/customers`).set(bearer(stranger)).expect(403);
    });
  });

  describe('audit trail', () => {
    it('records each configuration change with its author', async () => {
      const owner = await signUp(app, 'audit-owner');
      const b = await createBusiness(app, owner);
      await api()
        .post(`${base(b)}/services`)
        .set(bearer(owner))
        .send({ name: 'Auditada', durationMinutes: 30 })
        .expect(201);

      const db = app.get(DatabaseContext);
      const rows = await db.withTenant(b.tenantId, (em) =>
        em.query(
          `SELECT entity, action, actor_user_id FROM audit_log WHERE entity = 'service' AND tenant_id = $1`,
          [b.tenantId],
        ),
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows[0]).toMatchObject({ entity: 'service', action: 'create' });
    });

    it('cannot be rewritten by the application role', async () => {
      const owner = await signUp(app, 'audit-immut');
      const b = await createBusiness(app, owner);
      const db = app.get(DatabaseContext);

      await expect(
        db.withTenant(b.tenantId, (em) =>
          em.query(`UPDATE audit_log SET action = 'delete' WHERE tenant_id = $1`, [b.tenantId]),
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        db.withTenant(b.tenantId, (em) =>
          em.query(`DELETE FROM audit_log WHERE tenant_id = $1`, [b.tenantId]),
        ),
      ).rejects.toThrow(/permission denied/);
    });
  });
});
