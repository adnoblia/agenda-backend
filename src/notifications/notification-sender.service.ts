import { Inject, Injectable } from '@nestjs/common';
import { DatabaseContext } from '../database/database-context.js';
import { Booking } from '../bookings/booking.entity.js';
import { Customer } from '../customers/customer.entity.js';
import { BookableService } from '../services/bookable-service.entity.js';
import { Resource } from '../resources/resource.entity.js';
import { Tenant } from '../tenants/tenant.entity.js';
import { bookingMessages, formatMoney, whatsappParams, type BookingFacts, type RenderedMessage } from './messages.js';
import { zoneOf } from '../locations/zone.js';
import { buildInvite } from './calendar.js';
import { Mailer } from '@nestjs/mail';
import { WHATSAPP_TEMPLATES } from './notifications.constants.js';
import { TRANSPORTE_WHATSAPP, type TransporteWhatsApp } from './whatsapp-transport.js';
import { normalizarTelefonoWhatsApp } from '../common/validators/phone.js';

interface Loaded {
  facts: BookingFacts;
  email: string | null;
  phone: string | null;
  status: string;
  startsAt: Date;
}

type Attachment = { filename: string; content: string; contentType: string };

interface OutboxContent {
  message: RenderedMessage;
  attachments: Attachment[];
  template: string;
}

/**
 * Sends the customer's messages, by email and by WhatsApp. Every send is recorded
 * under a dedupe key, so a retried job never delivers the same message twice, and
 * a failed one is retried. Each channel has its own key: a retry that finds the
 * email already sent only sends the WhatsApp message.
 */
@Injectable()
export class NotificationSender {
  constructor(
    private readonly db: DatabaseContext,
    private readonly mailer: Mailer,
    @Inject(TRANSPORTE_WHATSAPP) private readonly whatsapp: TransporteWhatsApp,
  ) {}

  /** A message announcing a change in the outbox: confirmation, request, cancellation or reschedule. */
  async sendOutbox(outboxId: string, tenantId: string, finalAttempt: boolean): Promise<void> {
    const row = await this.db.withTenant(tenantId, async (em) => {
      const [found] = (await em.query(
        `SELECT id, type, booking_id, payload, status FROM outbox_messages WHERE id = $1`,
        [outboxId],
      )) as { id: string; type: string; booking_id: string; payload: Record<string, string>; status: string }[];
      return found;
    });
    // The relay enqueues before its transaction commits, so the job can run while the
    // row still reads 'pending'. Anything not yet finished is ours to send; the dedupe
    // keys stop a second delivery if the job runs twice.
    if (!row || (row.status !== 'pending' && row.status !== 'queued')) return;

    try {
      const loaded = await this.load(tenantId, row.booking_id);
      if (!loaded.email && !loaded.phone) {
        await this.setOutbox(tenantId, outboxId, 'skipped', null);
        return;
      }
      const content = outboxContent(row, loaded.facts);

      if (loaded.email) {
        await this.deliver({
          tenantId,
          dedupeKey: `outbox:${outboxId}`,
          channel: 'email',
          kind: row.type,
          bookingId: row.booking_id,
          recipient: loaded.email,
          transmit: async () => {
            const result = await this.mailer.send({
              to: loaded.email!,
              subject: content.message.subject,
              text: content.message.text,
              html: content.message.html,
              attachments: content.attachments,
            });
            return result.providerMessageId ?? result.messageId;
          },
        });
      }

      if (loaded.phone) {
        await this.deliver({
          tenantId,
          dedupeKey: `whatsapp:outbox:${outboxId}`,
          channel: 'whatsapp',
          kind: row.type,
          bookingId: row.booking_id,
          recipient: loaded.phone,
          transmit: () =>
            this.enviarWhatsApp(loaded.phone!, content.template, loaded.facts, content.message.text),
        });
      }
      await this.setOutbox(tenantId, outboxId, 'sent', null);
    } catch (error) {
      if (finalAttempt) await this.setOutbox(tenantId, outboxId, 'failed', (error as Error).message);
      throw error;
    }
  }

  /** A reminder by email, sent only if the booking still stands at the time it was scheduled for. */
  async sendReminder(data: {
    tenantId: string;
    bookingId: string;
    offsetMinutes: number;
    startsAt: string;
  }): Promise<'sent' | 'skipped'> {
    const loaded = await this.load(data.tenantId, data.bookingId);
    if (!this.stillValid(loaded, data.startsAt) || !loaded.email) return 'skipped';

    const message = bookingMessages.reminder(loaded.facts, data.offsetMinutes / 60);
    await this.deliver({
      tenantId: data.tenantId,
      dedupeKey: `reminder:${data.bookingId}:${data.offsetMinutes}`,
      channel: 'email',
      kind: 'reminder',
      bookingId: data.bookingId,
      recipient: loaded.email,
      transmit: async () => {
        const result = await this.mailer.send({
          to: loaded.email!,
          subject: message.subject,
          text: message.text,
          html: message.html,
          attachments: [],
        });
        return result.providerMessageId ?? result.messageId;
      },
    });
    return 'sent';
  }

  /** The WhatsApp reminder, sent only if the booking still stands at the time it was scheduled for. */
  async sendWhatsAppReminder(data: {
    tenantId: string;
    bookingId: string;
    startsAt: string;
  }): Promise<'sent' | 'skipped'> {
    const loaded = await this.load(data.tenantId, data.bookingId);
    if (!this.stillValid(loaded, data.startsAt) || !loaded.phone) return 'skipped';

    await this.deliver({
      tenantId: data.tenantId,
      dedupeKey: `whatsapp:reminder:${data.bookingId}`,
      channel: 'whatsapp',
      kind: 'reminder',
      bookingId: data.bookingId,
      recipient: loaded.phone,
      transmit: () =>
        this.enviarWhatsApp(
          loaded.phone!,
          WHATSAPP_TEMPLATES.reminder,
          loaded.facts,
          bookingMessages.reminder(loaded.facts, 0).text,
        ),
    });
    return 'sent';
  }

  private stillValid(loaded: Loaded, scheduledStartsAt: string): boolean {
    return (
      (loaded.status === 'confirmed' || loaded.status === 'pending') &&
      loaded.startsAt.getTime() === new Date(scheduledStartsAt).getTime()
    );
  }

  private async enviarWhatsApp(para: string, plantilla: string, hechos: BookingFacts, texto: string): Promise<string> {
    const resultado = await this.whatsapp.enviar({
      para,
      plantilla,
      parametros: whatsappParams(hechos),
      texto,
    });
    return resultado.id;
  }

  /**
   * Claims the message, then transmits it. If it was already sent, another attempt
   * got there first and nothing is sent again.
   */
  private async deliver(p: {
    tenantId: string;
    dedupeKey: string;
    channel: 'email' | 'whatsapp';
    kind: string;
    bookingId: string;
    recipient: string;
    transmit: () => Promise<string | undefined>;
  }): Promise<void> {
    const claimed = await this.db.withTenant(p.tenantId, (em) =>
      em.query(
        `INSERT INTO notifications (id, tenant_id, booking_id, kind, dedupe_key, channel, recipient, status)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, 'sending')
         ON CONFLICT (tenant_id, dedupe_key)
           DO UPDATE SET status = 'sending', attempts = notifications.attempts + 1, last_error = NULL
           WHERE notifications.status <> 'sent'
         RETURNING id`,
        [p.tenantId, p.bookingId, p.kind, p.dedupeKey, p.channel, p.recipient],
      ),
    );
    if (claimed.length === 0) return;

    try {
      const providerId = await p.transmit();
      await this.db.withTenant(p.tenantId, (em) =>
        em.query(
          `UPDATE notifications SET status = 'sent', provider_message_id = $2, sent_at = now()
            WHERE tenant_id = $1 AND dedupe_key = $3`,
          [p.tenantId, providerId ?? null, p.dedupeKey],
        ),
      );
    } catch (error) {
      await this.db.withTenant(p.tenantId, (em) =>
        em.query(
          `UPDATE notifications SET status = 'failed', last_error = $3
            WHERE tenant_id = $1 AND dedupe_key = $2`,
          [p.tenantId, p.dedupeKey, (error as Error).message.slice(0, 500)],
        ),
      );
      throw error;
    }
  }

  private async setOutbox(tenantId: string, outboxId: string, status: string, error: string | null): Promise<void> {
    await this.db.withTenant(tenantId, (em) =>
      em.query(
        `UPDATE outbox_messages
            SET status = $2, last_error = $3, processed_at = now(), attempts = attempts + 1
          WHERE id = $1`,
        [outboxId, status, error],
      ),
    );
  }

  private async load(tenantId: string, bookingId: string): Promise<Loaded> {
    return this.db.withTenant(tenantId, async (em) => {
      const booking = await em.findOneOrFail(Booking, { where: { id: bookingId, tenantId } });
      const [customer, service, resource, tenant] = await Promise.all([
        em.findOneByOrFail(Customer, { id: booking.customerId, tenantId }),
        em.findOneByOrFail(BookableService, { id: booking.serviceId, tenantId }),
        em.findOneByOrFail(Resource, { id: booking.resourceId, tenantId }),
        em.findOneByOrFail(Tenant, { id: tenantId }),
      ]);
      return {
        status: booking.status,
        startsAt: booking.startsAt,
        email: customer.email,
        // Los números guardados antes de la validación pueden tener espacios; solo se envía un número E.164 válido.
        phone: customer.phone ? normalizarTelefonoWhatsApp(customer.phone) : null,
        facts: {
          businessName: tenant.name,
          customerName: customer.name,
          serviceName: service.name,
          resourceName: resource.name,
          startsAt: booking.startsAt,
          endsAt: booking.endsAt,
          timezone: await zoneOf(em, resource, tenant.timezone),
          priceCents: booking.priceCents,
          currency: booking.currency,
        },
      };
    });
  }
}

/** What an outbox message says, by email and on WhatsApp. */
function outboxContent(
  row: { id: string; type: string; booking_id: string; payload: Record<string, string> },
  facts: BookingFacts,
): OutboxContent {
  switch (row.type) {
    case 'booking.confirmed':
      return {
        message: bookingMessages.confirmed(facts),
        attachments: [invite(row.booking_id, 'REQUEST', facts, 'cita.ics')],
        template: WHATSAPP_TEMPLATES.confirmed,
      };
    case 'booking.requested':
      return {
        message: bookingMessages.requested(facts),
        attachments: [],
        template: WHATSAPP_TEMPLATES.requested,
      };
    case 'booking.cancelled':
      return {
        message: bookingMessages.cancelled(facts),
        attachments: [invite(row.booking_id, 'CANCEL', facts, 'cita-cancelada.ics')],
        template: WHATSAPP_TEMPLATES.cancelled,
      };
    case 'booking.rescheduled': {
      // The old appointment is removed from the calendar, the new one added.
      const previous = row.payload.previousBookingId!;
      return {
        message: bookingMessages.rescheduled(facts),
        attachments: [
          invite(
            previous,
            'CANCEL',
            { ...facts, startsAt: new Date(row.payload.previousStartsAt!), endsAt: new Date(row.payload.previousEndsAt!) },
            'cita-anterior.ics',
          ),
          invite(row.booking_id, 'REQUEST', facts, 'cita.ics'),
        ],
        template: WHATSAPP_TEMPLATES.rescheduled,
      };
    }
    default:
      throw new Error(`Unknown outbox type ${row.type}`);
  }
}

function invite(bookingId: string, method: 'REQUEST' | 'CANCEL', facts: BookingFacts, filename: string): Attachment {
  const content = buildInvite({
    uid: bookingId,
    method,
    startsAt: facts.startsAt,
    endsAt: facts.endsAt,
    summary: `${facts.serviceName} en ${facts.businessName}`,
    description: `Con ${facts.resourceName}. Precio: ${formatMoney(facts.priceCents, facts.currency)}.`,
  });
  // The method lives inside the file (METHOD:REQUEST / CANCEL); MIME parameters are not allowed here.
  return { filename, content, contentType: 'text/calendar' };
}
