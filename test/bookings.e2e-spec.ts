import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DatabaseContext } from '../src/database/database-context.js';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';
import { addStaff, type Business } from './support/fixtures.js';

const START = '2027-01-04T09:00:00-03:00'; // Lunes, Buenos Aires

describe('Bookings (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  /** Un negocio con un recurso de personal (lunes de 09:00 a 18:00) que ofrece un servicio de 30 minutos. */
  async function setUp(owner: Session, settings: Record<string, number | boolean> = {}) {
    const suffix = uniqueSuffix();
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(owner))
      .send({ name: `Negocio ${suffix}`, slug: `book-${suffix}`, timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const tenantId: string = created.body.id;
    const members = await api().get(`/api/v1/tenants/${tenantId}/staff`).set(bearer(owner)).expect(200);
    const ownerMembershipId: string = members.body[0].id;
    const roles = await api().get(`/api/v1/tenants/${tenantId}/roles`).set(bearer(owner)).expect(200);
    const roleId = (name: string) => roles.body.find((r: { name: string }) => r.name === name).id as string;

    await api()
      .patch(`/api/v1/tenants/${tenantId}/settings`)
      .set(bearer(owner))
      .send({ maxAdvanceDays: 365, ...settings })
      .expect(200);

    const resource = await api()
      .post(`/api/v1/tenants/${tenantId}/resources`)
      .set(bearer(owner))
      .send({ type: 'staff', name: 'Dra. Ana', membershipId: ownerMembershipId })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${resource.body.id}/working-hours`)
      .set(bearer(owner))
      .send({ hours: [{ weekday: 1, start: '09:00', end: '18:00' }] })
      .expect(200);

    const service = await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send({ name: 'Consulta', durationMinutes: 30, priceCents: 1250000 })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${resource.body.id}/services`)
      .set(bearer(owner))
      .send({ services: [{ serviceId: service.body.id }] })
      .expect(200);

    const business = { tenantId, ownerMembershipId, roleId } as Business;
    return {
      business,
      slug: created.body.slug as string,
      resourceId: resource.body.id as string,
      serviceId: service.body.id as string,
      owner,
    };
  }

  const holdBody = (serviceId: string, resourceId: string, startsAt = START, email?: string) => ({
    serviceId,
    resourceId,
    startsAt,
    customer: { phone: '+5491155550100', name: 'Cliente', email: email ?? `c-${uniqueSuffix()}@example.test` },
  });

  const publicPath = (slug: string) => `/api/v1/public/${slug}/bookings`;

  describe('holds and confirmation', () => {
    it('holds a slot, then confirms it with the manage token', async () => {
      const owner = await signUp(app, 'hold-owner');
      const s = await setUp(owner);

      const hold = await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)).expect(201);
      expect(hold.body.booking.status).toBe('hold');
      expect(hold.body.manageToken).toEqual(expect.any(String));
      expect(hold.body.booking.priceCents).toBe(1250000);

      const confirmed = await api()
        .post(`${publicPath(s.slug)}/${hold.body.booking.id}/confirm`)
        .set('X-Booking-Token', hold.body.manageToken)
        .expect(200);
      expect(confirmed.body.status).toBe('confirmed');
    });

    it('hides a booking from anyone without its manage token', async () => {
      const owner = await signUp(app, 'hide-owner');
      const s = await setUp(owner);
      const hold = await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)).expect(201);
      const path = `${publicPath(s.slug)}/${hold.body.booking.id}`;

      await api().get(path).expect(404);
      await api().get(path).set('X-Booking-Token', 'guessed-token').expect(404);
      await api().get(path).set('X-Booking-Token', hold.body.manageToken).expect(200);
    });

    it('refuses to confirm a hold whose timer has run out, and frees the slot', async () => {
      const owner = await signUp(app, 'expire-owner');
      const s = await setUp(owner);
      const hold = await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)).expect(201);

      // Se envejece la retención más allá de su temporizador, como si el cliente hubiera esperado demasiado.
      await app.get(DatabaseContext).withTenant(s.business.tenantId, (em) =>
        em.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [
          hold.body.booking.id,
        ]),
      );

      await api()
        .post(`${publicPath(s.slug)}/${hold.body.booking.id}/confirm`)
        .set('X-Booking-Token', hold.body.manageToken)
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('HOLD_EXPIRED'));

      // El mismo horario se puede volver a retener ahora.
      await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)).expect(201);
    });

    it('answers a retry with the same Idempotency-Key with the same booking, without a new token', async () => {
      const owner = await signUp(app, 'idem-owner');
      const s = await setUp(owner);
      const body = holdBody(s.serviceId, s.resourceId);

      const first = await api().post(publicPath(s.slug)).set('Idempotency-Key', 'retry-1').send(body).expect(201);
      const retry = await api().post(publicPath(s.slug)).set('Idempotency-Key', 'retry-1').send(body).expect(201);

      expect(retry.body.booking.id).toBe(first.body.booking.id);
      expect(retry.body.manageToken).toBeNull();
    });
  });

  describe('no double bookings', () => {
    it('lets exactly one of two simultaneous requests take the same slot', async () => {
      const owner = await signUp(app, 'race-owner');
      const s = await setUp(owner);

      const results = await Promise.all([
        api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)),
        api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)),
      ]);
      const statuses = results.map((r) => r.status).sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expect(['SLOT_TAKEN', 'SLOT_UNAVAILABLE']).toContain(loser.body.errorCode);
    });

    it('rejects an overlap even when the application check is bypassed (database constraint)', async () => {
      const owner = await signUp(app, 'constraint-owner');
      const s = await setUp(owner);
      const hold = await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)).expect(201);
      const db = app.get(DatabaseContext);

      // Se inserta directamente una fila en conflicto, saltándose todas las reglas del servicio.
      await expect(
        db.withTenant(s.business.tenantId, (em) =>
          em.query(
            `INSERT INTO bookings (id, tenant_id, resource_id, service_id, customer_id, status, starts_at, ends_at,
                                   blocked_period, duration_minutes, price_cents, currency, source)
             SELECT gen_random_uuid(), tenant_id, resource_id, service_id, customer_id, 'confirmed', starts_at, ends_at,
                    blocked_period, duration_minutes, price_cents, currency, 'staff'
               FROM bookings WHERE id = $1`,
            [hold.body.booking.id],
          ),
        ),
      ).rejects.toThrow(/bookings_no_overlap/);
    });

    it('does not count a cancelled booking against the slot', async () => {
      const owner = await signUp(app, 'cancel-free-owner');
      const s = await setUp(owner);
      const hold = await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)).expect(201);
      await api()
        .post(`${publicPath(s.slug)}/${hold.body.booking.id}/cancel`)
        .set('X-Booking-Token', hold.body.manageToken)
        .send({})
        .expect(200);

      await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)).expect(201);
    });
  });

  describe('client changes', () => {
    it('cancels free of charge while the window is open, and refuses once it closes', async () => {
      const owner = await signUp(app, 'cancel-owner');
      const open = await setUp(owner);
      const hold = await api().post(publicPath(open.slug)).send(holdBody(open.serviceId, open.resourceId)).expect(201);
      await api()
        .post(`${publicPath(open.slug)}/${hold.body.booking.id}/cancel`)
        .set('X-Booking-Token', hold.body.manageToken)
        .send({ reason: 'no puedo ir' })
        .expect(200);

      // Un negocio que cierra las cancelaciones con un año de anticipación: la misma reserva ya es tardía.
      const closed = await setUp(owner, { cancelFreeUntilHours: 8760 });
      const late = await api().post(publicPath(closed.slug)).send(holdBody(closed.serviceId, closed.resourceId)).expect(201);
      await api()
        .post(`${publicPath(closed.slug)}/${late.body.booking.id}/cancel`)
        .set('X-Booking-Token', late.body.manageToken)
        .send({})
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('CANCELLATION_WINDOW_CLOSED'));
    });

    it('moves a booking: the old slot frees, the new one is taken, and the link is kept', async () => {
      const owner = await signUp(app, 'move-owner');
      const s = await setUp(owner);
      const hold = await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId)).expect(201);
      await api()
        .post(`${publicPath(s.slug)}/${hold.body.booking.id}/confirm`)
        .set('X-Booking-Token', hold.body.manageToken)
        .expect(200);

      const moved = await api()
        .post(`${publicPath(s.slug)}/${hold.body.booking.id}/reschedule`)
        .set('X-Booking-Token', hold.body.manageToken)
        .send({ startsAt: '2027-01-04T11:00:00-03:00' })
        .expect(200);
      expect(moved.body.booking.status).toBe('confirmed');
      expect(moved.body.booking.rescheduledFromId).toBe(hold.body.booking.id);
      expect(moved.body.manageToken).toEqual(expect.any(String));

      // El horario anterior de las 09:00 vuelve a estar libre.
      await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId, START)).expect(201);
      // El nuevo horario de las 11:00 está ocupado.
      await api()
        .post(publicPath(s.slug))
        .send(holdBody(s.serviceId, s.resourceId, '2027-01-04T11:00:00-03:00'))
        .expect(409);
    });

    it('enforces the active-bookings limit per customer', async () => {
      const owner = await signUp(app, 'limit-owner');
      const s = await setUp(owner, { maxActiveBookingsPerCustomer: 1 });
      const email = `limit-${uniqueSuffix()}@example.test`;

      await api().post(publicPath(s.slug)).send(holdBody(s.serviceId, s.resourceId, START, email)).expect(201);
      await api()
        .post(publicPath(s.slug))
        .send(holdBody(s.serviceId, s.resourceId, '2027-01-04T10:00:00-03:00', email))
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('CUSTOMER_LIMIT_REACHED'));
    });

    it('refuses a service the resource does not offer', async () => {
      const owner = await signUp(app, 'nooffer-owner');
      const s = await setUp(owner);
      const other = await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/services`)
        .set(bearer(owner))
        .send({ name: 'Otro', durationMinutes: 30 })
        .expect(201);

      await api()
        .post(publicPath(s.slug))
        .send(holdBody(other.body.id, s.resourceId))
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('SERVICE_NOT_OFFERED'));
    });

    it('refuses a resource that does not accept bookings', async () => {
      const owner = await signUp(app, 'closed-owner');
      const s = await setUp(owner);
      await api()
        .patch(`/api/v1/tenants/${s.business.tenantId}/resources/${s.resourceId}`)
        .set(bearer(owner))
        .send({ acceptsBookings: false })
        .expect(200);

      await api()
        .post(publicPath(s.slug))
        .send(holdBody(s.serviceId, s.resourceId))
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('RESOURCE_UNAVAILABLE'));
    });
  });

  describe('staff actions', () => {
    it('books a walk-in, completes it only after it starts, and records the event trail', async () => {
      const owner = await signUp(app, 'staff-owner');
      const s = await setUp(owner);

      const created = await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/bookings`)
        .set(bearer(owner))
        .send({
          serviceId: s.serviceId,
          resourceId: s.resourceId,
          startsAt: START,
          customer: { phone: '+5491155550100', name: 'Walk-in' },
        })
        .expect(201);
      expect(created.body.status).toBe('confirmed');
      expect(created.body.source).toBe('staff');

      await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/bookings/${created.body.id}/complete`)
        .set(bearer(owner))
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('TOO_EARLY'));

      const events = await app.get(DatabaseContext).withTenant(s.business.tenantId, (em) =>
        em.query(`SELECT to_status FROM booking_events WHERE booking_id = $1 ORDER BY id`, [created.body.id]),
      );
      expect(events.map((e: { to_status: string }) => e.to_status)).toEqual(['confirmed']);
    });

    it('refuses an invalid transition with 422 INVALID_TRANSITION', async () => {
      const owner = await signUp(app, 'transition-owner');
      const s = await setUp(owner);
      const created = await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/bookings`)
        .set(bearer(owner))
        .send({ serviceId: s.serviceId, resourceId: s.resourceId, startsAt: START, customer: { phone: '+5491155550100', name: 'X' } })
        .expect(201);
      await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/bookings/${created.body.id}/cancel`)
        .set(bearer(owner))
        .send({ reason: 'error' })
        .expect(200);

      await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/bookings/${created.body.id}/confirm`)
        .set(bearer(owner))
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('INVALID_TRANSITION'));
    });

    it('lets an employee see only their own agenda, and never book or change it', async () => {
      const owner = await signUp(app, 'scope-owner');
      const s = await setUp(owner);
      const pro = await signUp(app, 'scope-pro');
      const proMembership = await addStaff(app, owner, s.business, pro, 'Empleado');

      // Se le da al profesional su propia agenda, con horario los lunes.
      const proResource = await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/resources`)
        .set(bearer(owner))
        .send({ type: 'staff', name: 'Pro', membershipId: proMembership })
        .expect(201);
      await api()
        .put(`/api/v1/tenants/${s.business.tenantId}/resources/${proResource.body.id}/working-hours`)
        .set(bearer(owner))
        .send({ hours: [{ weekday: 1, start: '09:00', end: '18:00' }] })
        .expect(200);
      await api()
        .put(`/api/v1/tenants/${s.business.tenantId}/resources/${proResource.body.id}/services`)
        .set(bearer(owner))
        .send({ services: [{ serviceId: s.serviceId }] })
        .expect(200);

      // El propietario carga una cita en la agenda del empleado y otra en la de un tercero.
      const ownBooking = await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/bookings`)
        .set(bearer(owner))
        .send({ serviceId: s.serviceId, resourceId: proResource.body.id, startsAt: START, customer: { phone: '+5491155550100', name: 'Mía' } })
        .expect(201);
      await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/bookings`)
        .set(bearer(owner))
        .send({ serviceId: s.serviceId, resourceId: s.resourceId, startsAt: '2027-01-04T15:00:00-03:00', customer: { phone: '+5491155550100', name: 'Ajena' } })
        .expect(201);

      // El empleado no puede reservar, ni en su agenda ni en la de otro.
      await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/bookings`)
        .set(bearer(pro))
        .send({ serviceId: s.serviceId, resourceId: proResource.body.id, startsAt: '2027-01-04T11:00:00-03:00', customer: { phone: '+5491155550100', name: 'Nueva' } })
        .expect(403);

      // Lecturas: solo aparece la propia agenda, y no puede cancelar lo que ve.
      const list = await api()
        .get(`/api/v1/tenants/${s.business.tenantId}/bookings?from=2027-01-04T00:00:00-03:00&to=2027-01-05T00:00:00-03:00`)
        .set(bearer(pro))
        .expect(200);
      expect(list.body.map((b: { id: string }) => b.id)).toEqual([ownBooking.body.id]);

      await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/bookings/${ownBooking.body.id}/cancel`)
        .set(bearer(pro))
        .send({})
        .expect(403);
    });

    it('answers 403 to a member whose role grants no booking permission', async () => {
      const owner = await signUp(app, 'read-owner');
      const s = await setUp(owner);
      const member = await signUp(app, 'read-none');
      const membership = await addStaff(app, owner, s.business, member, 'Empleado');

      const custom = await api()
        .post(`/api/v1/tenants/${s.business.tenantId}/roles`)
        .set(bearer(owner))
        .send({ name: 'Sin permisos', permissions: [] })
        .expect(201);
      await api()
        .patch(`/api/v1/tenants/${s.business.tenantId}/staff/${membership}`)
        .set(bearer(owner))
        .send({ roleId: custom.body.id })
        .expect(200);

      await api()
        .get(`/api/v1/tenants/${s.business.tenantId}/bookings?from=2027-01-04T00:00:00-03:00&to=2027-01-05T00:00:00-03:00`)
        .set(bearer(member))
        .expect(403);
    });

    it('does not let a business see another business\'s bookings', async () => {
      const ownerA = await signUp(app, 'iso-a');
      const ownerB = await signUp(app, 'iso-b');
      const a = await setUp(ownerA);
      const b = await setUp(ownerB);
      const hold = await api().post(publicPath(a.slug)).send(holdBody(a.serviceId, a.resourceId)).expect(201);

      await api()
        .get(`/api/v1/tenants/${b.business.tenantId}/bookings/${hold.body.booking.id}`)
        .set(bearer(ownerB))
        .expect(404);
    });
  });
});
