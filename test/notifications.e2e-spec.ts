import type { NestExpressApplication } from '@nestjs/platform-express';
import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import request from 'supertest';
import { DatabaseContext } from '../src/database/database-context.js';
import { HoldSweeper } from '../src/notifications/hold-sweeper.service.js';
import { OutboxRelay } from '../src/notifications/outbox-relay.service.js';
import { NotificationSender } from '../src/notifications/notification-sender.service.js';
import {
  reminderJobId,
  REMINDER_OFFSETS_MINUTES,
  NOTIFICATIONS_QUEUE,
  SEND_WHATSAPP_REMINDER_JOB,
  whatsappReminderJobId,
} from '../src/notifications/notifications.constants.js';
import { memoryMailbox } from '../src/notifications/mail-transport.js';
import { memoriaWhatsApp } from '../src/notifications/whatsapp-transport.js';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';

const START = '2027-01-04T09:00:00-03:00';

/** Consulta repetidamente hasta que `check` devuelva un valor o se acabe el tiempo. El correo lo entregan los workers, no en línea. */
async function eventually<T>(check: () => T | undefined | null | false | Promise<T | undefined | null | false>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value as T;
    if (Date.now() > deadline) throw new Error('Timed out waiting for the background job');
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

describe('Notifications (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  async function setUp(owner: Session, autoConfirm = true) {
    const suffix = uniqueSuffix();
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(owner))
      .send({ name: `Clínica ${suffix}`, slug: `notify-${suffix}`, timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const tenantId: string = created.body.id;
    const members = await api().get(`/api/v1/tenants/${tenantId}/staff`).set(bearer(owner)).expect(200);
    await api()
      .patch(`/api/v1/tenants/${tenantId}/settings`)
      .set(bearer(owner))
      .send({ maxAdvanceDays: 365, autoConfirm })
      .expect(200);
    const resource = await api()
      .post(`/api/v1/tenants/${tenantId}/resources`)
      .set(bearer(owner))
      .send({ type: 'staff', name: 'Dra. Ana', membershipId: members.body[0].id })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${resource.body.id}/working-hours`)
      .set(bearer(owner))
      .send({ hours: [{ weekday: 1, start: '09:00', end: '18:00' }] })
      .expect(200);
    const service = await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send({ name: 'Consulta', durationMinutes: 30, priceCents: 1250000, bufferAfterMinutes: 10 })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${tenantId}/resources/${resource.body.id}/services`)
      .set(bearer(owner))
      .send({ services: [{ serviceId: service.body.id }] })
      .expect(200);
    return {
      tenantId,
      slug: created.body.slug as string,
      resourceId: resource.body.id as string,
      serviceId: service.body.id as string,
      name: created.body.name as string,
    };
  }

  const book = async (
    s: { slug: string; serviceId: string; resourceId: string },
    email: string,
    startsAt = START,
  ) =>
    api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({ serviceId: s.serviceId, resourceId: s.resourceId, startsAt, customer: { phone: '+5491155550100', name: 'María Pérez', email } })
      .expect(201);

  const mailsTo = (email: string) => memoryMailbox.mails.filter((m) => m.to.some((a) => a.address === email));

  it('sends a confirmation with a calendar invite when a booking is confirmed', async () => {
    const owner = await signUp(app, 'mail-owner');
    const s = await setUp(owner);
    const email = `mail-${uniqueSuffix()}@example.test`;
    const hold = await book(s, email);
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);

    const mail = await eventually(() => mailsTo(email).find((m) => m.subject.includes('confirmado')));
    expect(mail.subject).toBe(`Tu turno en ${s.name} está confirmado`);
    expect(mail.text).toContain('Cuándo:');
    expect(mail.text).toContain('09:00');

    const ics = mail.attachment('cita.ics');
    const content = ics.content.toString('utf8');
    expect(content).toContain('METHOD:REQUEST');
    expect(content).toContain(`UID:${hold.body.booking.id}@agenda`);
    // Las 09:00 en Buenos Aires son las 12:00 UTC.
    expect(content).toContain('DTSTART:20270104T120000Z');
  });

  it('asks the customer to wait when the business confirms by hand', async () => {
    const owner = await signUp(app, 'pending-owner');
    const s = await setUp(owner, false);
    const email = `pending-${uniqueSuffix()}@example.test`;
    const hold = await book(s, email, '2027-01-04T10:00:00-03:00');
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);

    const mail = await eventually(() => mailsTo(email).find((m) => m.subject.includes('solicitud')));
    expect(mail.attachments.length).toBe(0);
  });

  it('sends a cancellation that removes the appointment from the calendar', async () => {
    const owner = await signUp(app, 'cancel-mail-owner');
    const s = await setUp(owner);
    const email = `cancel-${uniqueSuffix()}@example.test`;
    const hold = await book(s, email, '2027-01-04T11:00:00-03:00');
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/cancel`)
      .set('X-Booking-Token', hold.body.manageToken)
      .send({})
      .expect(200);

    const mail = await eventually(() => mailsTo(email).find((m) => m.subject.includes('Cancelaste')));
    expect(mail.attachment('cita-cancelada.ics').content.toString('utf8')).toContain('METHOD:CANCEL');
  });

  it('on a move, removes the old appointment and adds the new one', async () => {
    const owner = await signUp(app, 'move-mail-owner');
    const s = await setUp(owner);
    const email = `move-${uniqueSuffix()}@example.test`;
    const hold = await book(s, email, '2027-01-04T14:00:00-03:00');
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);
    const moved = await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/reschedule`)
      .set('X-Booking-Token', hold.body.manageToken)
      .send({ startsAt: '2027-01-04T16:00:00-03:00' })
      .expect(200);

    const mail = await eventually(() => mailsTo(email).find((m) => m.subject.includes('Cambiamos')));
    expect(mail.attachment('cita-anterior.ics').content.toString('utf8')).toContain(
      `UID:${hold.body.booking.id}@agenda`,
    );
    expect(mail.attachment('cita.ics').content.toString('utf8')).toContain(`UID:${moved.body.booking.id}@agenda`);
  });

  it('schedules reminders for a confirmed booking and removes them when it is cancelled', async () => {
    const owner = await signUp(app, 'remind-owner');
    const s = await setUp(owner);
    const email = `remind-${uniqueSuffix()}@example.test`;
    const hold = await book(s, email, '2027-01-04T15:00:00-03:00');
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);

    const queue = app.get<Queue>(getQueueToken(NOTIFICATIONS_QUEUE));
    const ids = REMINDER_OFFSETS_MINUTES.map((o) => reminderJobId(hold.body.booking.id, o));
    const scheduled = await eventually(async () => {
      const jobs = await Promise.all(ids.map((id) => queue.getJob(id)));
      return jobs.every(Boolean) ? jobs : undefined;
    });
    expect(scheduled.map((j) => j!.delay > 0)).toEqual([true, true]);

    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/cancel`)
      .set('X-Booking-Token', hold.body.manageToken)
      .send({})
      .expect(200);
    await eventually(async () => {
      const left = await Promise.all(ids.map((id) => queue.getJob(id)));
      return left.every((j) => !j);
    });
  });

  /** Un número de WhatsApp que ninguna otra prueba usa, para encontrar sus mensajes en el transporte en memoria compartido. */
  const freshPhone = () => `+5411${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

  it('refuses a booking without a WhatsApp number', async () => {
    const owner = await signUp(app, 'nophone-owner');
    const s = await setUp(owner);
    await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({
        serviceId: s.serviceId,
        resourceId: s.resourceId,
        startsAt: START,
        customer: { name: 'Sin teléfono', email: `nophone-${uniqueSuffix()}@example.test` },
      })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('PHONE_REQUIRED'));
  });

  it('sends the booking details on WhatsApp when it is confirmed', async () => {
    const owner = await signUp(app, 'wa-owner');
    const s = await setUp(owner);
    const phone = freshPhone();
    const hold = await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({ serviceId: s.serviceId, resourceId: s.resourceId, startsAt: START, customer: { name: 'Lucía', phone } })
      .expect(201);
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);

    const mensaje = await eventually(() => memoriaWhatsApp.enviados.find((m: any) => m.para === phone));
    expect(mensaje.plantilla).toBe('booking_confirmed');
    expect(mensaje.parametros).toEqual([
      'Lucía',
      s.name,
      'Consulta',
      'Dra. Ana',
      expect.stringContaining('09:00'),
    ]);
  });

  it('schedules the WhatsApp reminder one hour before the cancellation window closes', async () => {
    const owner = await signUp(app, 'wa-remind-owner');
    const s = await setUp(owner);
    await api()
      .patch(`/api/v1/tenants/${s.tenantId}/settings`)
      .set(bearer(owner))
      .send({ cancelFreeUntilHours: 48 })
      .expect(200);
    const hold = await book(s, `wa-${uniqueSuffix()}@example.test`, '2027-01-04T15:00:00-03:00');
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);

    const queue = app.get<Queue>(getQueueToken(NOTIFICATIONS_QUEUE));
    const job = await eventually(() => queue.getJob(whatsappReminderJobId(hold.body.booking.id)));
    expect(job.name).toBe(SEND_WHATSAPP_REMINDER_JOB);
    // 48 horas de cancelación más una: el recordatorio vence 49 horas antes de las 15:00 en Buenos Aires (18:00 UTC).
    // La marca de tiempo de la tarea se fija al encolarla, unos milisegundos después de calcular el retraso.
    const dueAt = Date.parse('2027-01-04T18:00:00Z') - 49 * 60 * 60_000;
    expect(Math.abs(job.timestamp + job.delay - dueAt)).toBeLessThan(1_000);

    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/cancel`)
      .set('X-Booking-Token', hold.body.manageToken)
      .send({})
      .expect(200);
    await eventually(async () => !(await queue.getJob(whatsappReminderJobId(hold.body.booking.id))));
  });

  it('reaches a customer without an email address on WhatsApp only', async () => {
    const owner = await signUp(app, 'noemail-owner');
    const s = await setUp(owner);
    const phone = freshPhone();
    const hold = await api()
      .post(`/api/v1/public/${s.slug}/bookings`)
      .send({ serviceId: s.serviceId, resourceId: s.resourceId, startsAt: '2027-01-04T15:30:00-03:00', customer: { phone, name: 'Sin correo' } })
      .expect(201);
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);

    await eventually(() => memoriaWhatsApp.enviados.find((m: any) => m.para === phone));
    const row = await eventually(async () => {
      const rows = await app.get(DatabaseContext).withTenant(s.tenantId, (em) =>
        em.query(`SELECT status FROM outbox_messages WHERE booking_id = $1`, [hold.body.booking.id]),
      );
      return rows.find((r: { status: string }) => r.status === 'sent');
    });
    expect(row).toBeDefined();
  });

  it('sends each message once, however many times its job runs', async () => {
    const owner = await signUp(app, 'dedupe-owner');
    const s = await setUp(owner);
    const email = `dedupe-${uniqueSuffix()}@example.test`;
    const hold = await book(s, email, '2027-01-04T12:00:00-03:00');
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);
    await eventually(() => mailsTo(email).find((m) => m.subject.includes('confirmado')));

    const outbox = await app.get(DatabaseContext).withTenant(s.tenantId, (em) =>
      em.query(`SELECT id FROM outbox_messages WHERE booking_id = $1 AND type = 'booking.confirmed'`, [
        hold.body.booking.id,
      ]),
    );
    // Se ejecuta el envío dos veces para el mismo mensaje, como lo haría un reintento.
    const sender = app.get(NotificationSender);
    await sender.sendOutbox(outbox[0].id, s.tenantId, false);
    await sender.sendOutbox(outbox[0].id, s.tenantId, false);

    expect(mailsTo(email).filter((m) => m.subject.includes('confirmado')).length).toBe(1);
  });

  it('rolls the outbox message back together with a refused change', async () => {
    const owner = await signUp(app, 'rollback-owner');
    const s = await setUp(owner);
    const email = `rollback-${uniqueSuffix()}@example.test`;
    const hold = await book(s, email, '2027-01-04T13:00:00-03:00');

    // Confirmar y luego cancelar está bien; cancelar una reserva cancelada se rechaza.
    await api()
      .post(`/api/v1/public/${s.slug}/bookings/${hold.body.booking.id}/cancel`)
      .set('X-Booking-Token', hold.body.manageToken)
      .send({})
      .expect(200);
    await api()
      .post(`/api/v1/tenants/${s.tenantId}/bookings/${hold.body.booking.id}/confirm`)
      .set(bearer(owner))
      .expect(422);

    const rows = await app.get(DatabaseContext).withTenant(s.tenantId, (em) =>
      em.query(`SELECT type FROM outbox_messages WHERE booking_id = $1 ORDER BY created_at`, [hold.body.booking.id]),
    );
    // Solo se anunció la cancelación; la confirmación rechazada no dejó nada.
    expect(rows.map((r: { type: string }) => r.type)).toEqual(['booking.cancelled']);
  });

  it('expires a hold whose timer has run out, in the background', async () => {
    const owner = await signUp(app, 'sweep-owner');
    const s = await setUp(owner);
    const hold = await book(s, `sweep-${uniqueSuffix()}@example.test`, '2027-01-04T16:00:00-03:00');
    await app.get(DatabaseContext).withTenant(s.tenantId, (em) =>
      em.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [hold.body.booking.id]),
    );

    await app.get(HoldSweeper).expireHolds();
    const status = await app.get(DatabaseContext).withTenant(s.tenantId, (em) =>
      em.query(`SELECT status FROM bookings WHERE id = $1`, [hold.body.booking.id]),
    );
    expect(status[0].status).toBe('expired');
  });

  it('keeps one business\'s outbox and notifications invisible to another', async () => {
    const ownerA = await signUp(app, 'outbox-iso-a');
    const ownerB = await signUp(app, 'outbox-iso-b');
    const a = await setUp(ownerA);
    const b = await setUp(ownerB);
    const hold = await book(a, `iso-${uniqueSuffix()}@example.test`, '2027-01-04T16:30:00-03:00');
    await api()
      .post(`/api/v1/public/${a.slug}/bookings/${hold.body.booking.id}/confirm`)
      .set('X-Booking-Token', hold.body.manageToken)
      .expect(200);
    await app.get(OutboxRelay).relay();

    const seenByB = await app.get(DatabaseContext).withTenant(b.tenantId, (em) =>
      em.query(`SELECT id FROM outbox_messages WHERE booking_id = $1`, [hold.body.booking.id]),
    );
    expect(seenByB).toEqual([]);
  });
});
