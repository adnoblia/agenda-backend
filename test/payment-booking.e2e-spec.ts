import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DatabaseContext } from '../src/database/database-context.js';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';

describe('Reservas con pago por transferencia y teléfono (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  const payment = {
    paymentHolder: 'Ana Pérez',
    paymentAccount: '0000003100012345678901',
    paymentAlias: 'ana.peluqueria',
    whatsappPhone: '+5491155550100',
  };

  /** Un negocio con un servicio sin pago y una agenda los lunes de 09:00 a 18:00. */
  async function setUp(owner: Session) {
    const suffix = uniqueSuffix();
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(owner))
      .send({ name: `Pago ${suffix}`, slug: `pago-${suffix}`, timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const tenantId: string = created.body.id;
    const slug: string = created.body.slug;
    await api().patch(`/api/v1/tenants/${tenantId}/settings`).set(bearer(owner)).send({ maxAdvanceDays: 365 }).expect(200);
    const corte = await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send({ name: 'Corte', durationMinutes: 45 })
      .expect(201);
    const agenda = await api()
      .post(`/api/v1/tenants/${tenantId}/resources`)
      .set(bearer(owner))
      .send({ type: 'room', name: 'Mesa 1' })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${agenda.body.id}/working-hours`)
      .set(bearer(owner))
      .send({ hours: [{ weekday: 1, start: '09:00', end: '18:00' }] })
      .expect(200);
    await offer(owner, tenantId, agenda.body.id, [corte.body.id]);
    return { tenantId, slug, resourceId: agenda.body.id as string, corteId: corte.body.id as string };
  }

  async function offer(owner: Session, tenantId: string, resourceId: string, serviceIds: string[]) {
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${resourceId}/services`)
      .set(bearer(owner))
      .send({ services: serviceIds.map((serviceId) => ({ serviceId })) })
      .expect(200);
  }

  /** Un servicio que pide pago previo. Requiere los datos de cobro ya cargados. */
  async function payingService(owner: Session, tenantId: string, name = 'Manicura') {
    const res = await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send({ name, durationMinutes: 45, priceCents: 1500000, requiresPayment: true })
      .expect(201);
    return res.body.id as string;
  }

  const outbox = (tenantId: string, bookingId: string) =>
    app.get(DatabaseContext).withTenant(tenantId, (em) =>
      em.query(`SELECT type FROM outbox_messages WHERE booking_id = $1 ORDER BY type`, [bookingId]),
    );

  it('takes a booking without a phone when the business does not require one', async () => {
    const owner = await signUp(app, 'pay-nophone-owner');
    const s = await setUp(owner);
    await api()
      .patch(`/api/v1/tenants/${s.tenantId}/settings`)
      .set(bearer(owner))
      .send({ requireCustomerPhone: false })
      .expect(200);

    await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({
        serviceId: s.corteId,
        resourceId: s.resourceId,
        startsAt: '2027-01-04T10:00:00-03:00',
        customer: { name: 'Sin teléfono', email: `nophone-${uniqueSuffix()}@example.test` },
      })
      .expect(201);
  });

  it('asks for the phone by default', async () => {
    const owner = await signUp(app, 'pay-phone-default-owner');
    const s = await setUp(owner);
    await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({
        serviceId: s.corteId,
        resourceId: s.resourceId,
        startsAt: '2027-01-04T10:00:00-03:00',
        customer: { name: 'Sin teléfono', email: `default-${uniqueSuffix()}@example.test` },
      })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('PHONE_REQUIRED'));
  });

  it('a paid service waits for the transfer even when bookings are auto-confirmed', async () => {
    const owner = await signUp(app, 'pay-flow-owner');
    const s = await setUp(owner);
    await api()
      .patch(`/api/v1/tenants/${s.tenantId}/settings`)
      .set(bearer(owner))
      .send({ ...payment, autoConfirm: true })
      .expect(200);
    const paid = await payingService(owner, s.tenantId);
    await offer(owner, s.tenantId, s.resourceId, [s.corteId, paid]);

    const hold = await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({
        serviceId: paid,
        resourceId: s.resourceId,
        startsAt: '2027-01-04T10:00:00-03:00',
        customer: { name: 'Clienta', phone: '+5491155550100' },
      })
      .expect(201);
    const confirmed = await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);

    expect(confirmed.body.status).toBe('pending');
    const rows = await outbox(s.tenantId, hold.body.booking.id);
    expect(rows.map((r: { type: string }) => r.type)).toEqual(['booking.payment_requested']);
  });

  it('refuses a paid booking without a phone, even when the business does not require one', async () => {
    const owner = await signUp(app, 'pay-nophone-paid-owner');
    const s = await setUp(owner);
    await api()
      .patch(`/api/v1/tenants/${s.tenantId}/settings`)
      .set(bearer(owner))
      .send({ ...payment, requireCustomerPhone: false })
      .expect(200);
    const paid = await payingService(owner, s.tenantId);
    await offer(owner, s.tenantId, s.resourceId, [paid]);

    await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({
        serviceId: paid,
        resourceId: s.resourceId,
        startsAt: '2027-01-04T10:00:00-03:00',
        customer: { name: 'Sin teléfono', email: `paid-${uniqueSuffix()}@example.test` },
      })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('PHONE_REQUIRED'));
  });

  it('the owner confirms the paid booking after reviewing the receipt, and the customer is told', async () => {
    const owner = await signUp(app, 'pay-owner-confirm-owner');
    const s = await setUp(owner);
    await api().patch(`/api/v1/tenants/${s.tenantId}/settings`).set(bearer(owner)).send(payment).expect(200);
    const paid = await payingService(owner, s.tenantId);
    await offer(owner, s.tenantId, s.resourceId, [paid]);

    const hold = await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({
        serviceId: paid,
        resourceId: s.resourceId,
        startsAt: '2027-01-04T11:00:00-03:00',
        customer: { name: 'Clienta', phone: '+5491155550100' },
      })
      .expect(201);
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);

    const done = await api()
      .post(`/api/v1/tenants/${s.tenantId}/bookings/${hold.body.booking.id}/confirm`)
      .set(bearer(owner))
      .expect(200);
    expect(done.body.status).toBe('confirmed');
    const rows = await outbox(s.tenantId, hold.body.booking.id);
    expect(rows.map((r: { type: string }) => r.type)).toEqual(['booking.confirmed', 'booking.payment_requested']);
  });
});
