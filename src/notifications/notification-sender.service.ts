import { Injectable } from '@nestjs/common';
import { DatabaseContext } from '../database/database-context.js';
import { Booking } from '../bookings/booking.entity.js';
import { Customer } from '../customers/customer.entity.js';
import { BookableService } from '../services/bookable-service.entity.js';
import { Resource } from '../resources/resource.entity.js';
import { Tenant } from '../tenants/tenant.entity.js';
import { bookingMessages, formatMoney, type BookingFacts } from './messages.js';
import { zoneOf } from '../locations/zone.js';
import { buildInvite } from './calendar.js';
import { Mailer } from '@nestjs/mail';

interface Loaded {
  facts: BookingFacts;
  email: string | null;
  status: string;
  startsAt: Date;
}

/**
 * Sends the customer's messages. Every send is recorded under a dedupe key, so a
 * retried job never delivers the same message twice, and a failed one is retried.
 */
@Injectable()
export class NotificationSender {
  constructor(
    private readonly db: DatabaseContext,
    private readonly mailer: Mailer,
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
    // key stops a second delivery if the job runs twice.
    if (!row || (row.status !== 'pending' && row.status !== 'queued')) return;

    try {
      const loaded = await this.load(tenantId, row.booking_id);
      if (!loaded.email) {
        await this.setOutbox(tenantId, outboxId, 'skipped', null);
        return;
      }

      const messages = bookingMessages;
      let message;
      const attachments: { filename: string; content: string; contentType: string }[] = [];

      if (row.type === 'booking.confirmed') {
        message = messages.confirmed(loaded.facts);
        attachments.push(invite(row.booking_id, 'REQUEST', loaded.facts, 'cita.ics'));
      } else if (row.type === 'booking.requested') {
        message = messages.requested(loaded.facts);
      } else if (row.type === 'booking.cancelled') {
        message = messages.cancelled(loaded.facts);
        attachments.push(invite(row.booking_id, 'CANCEL', loaded.facts, 'cita-cancelada.ics'));
      } else if (row.type === 'booking.rescheduled') {
        message = messages.rescheduled(loaded.facts);
        // The old appointment is removed from the calendar, the new one added.
        const previous = row.payload.previousBookingId!;
        attachments.push(
          invite(
            previous,
            'CANCEL',
            { ...loaded.facts, startsAt: new Date(row.payload.previousStartsAt!), endsAt: new Date(row.payload.previousEndsAt!) },
            'cita-anterior.ics',
          ),
        );
        attachments.push(invite(row.booking_id, 'REQUEST', loaded.facts, 'cita.ics'));
      } else {
        throw new Error(`Unknown outbox type ${row.type}`);
      }

      await this.deliver({
        tenantId,
        dedupeKey: `outbox:${outboxId}`,
        kind: row.type,
        bookingId: row.booking_id,
        recipient: loaded.email,
        message,
        attachments,
      });
      await this.setOutbox(tenantId, outboxId, 'sent', null);
    } catch (error) {
      if (finalAttempt) await this.setOutbox(tenantId, outboxId, 'failed', (error as Error).message);
      throw error;
    }
  }

  /** A reminder, sent only if the booking still stands at the time it was scheduled for. */
  async sendReminder(data: {
    tenantId: string;
    bookingId: string;
    offsetMinutes: number;
    startsAt: string;
  }): Promise<'sent' | 'skipped'> {
    const loaded = await this.load(data.tenantId, data.bookingId);
    const stillValid =
      (loaded.status === 'confirmed' || loaded.status === 'pending') &&
      loaded.startsAt.getTime() === new Date(data.startsAt).getTime();
    if (!stillValid || !loaded.email) return 'skipped';

    await this.deliver({
      tenantId: data.tenantId,
      dedupeKey: `reminder:${data.bookingId}:${data.offsetMinutes}`,
      kind: 'reminder',
      bookingId: data.bookingId,
      recipient: loaded.email,
      message: bookingMessages.reminder(loaded.facts, data.offsetMinutes / 60),
      attachments: [],
    });
    return 'sent';
  }

  private async deliver(p: {
    tenantId: string;
    dedupeKey: string;
    kind: string;
    bookingId: string;
    recipient: string;
    message: { subject: string; text: string; html: string };
    attachments: { filename: string; content: string; contentType: string }[];
  }): Promise<void> {
    // Claim the message. If it was already sent, another attempt got there first.
    const claimed = await this.db.withTenant(p.tenantId, (em) =>
      em.query(
        `INSERT INTO notifications (id, tenant_id, booking_id, kind, dedupe_key, recipient, status)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'sending')
         ON CONFLICT (tenant_id, dedupe_key)
           DO UPDATE SET status = 'sending', attempts = notifications.attempts + 1, last_error = NULL
           WHERE notifications.status <> 'sent'
         RETURNING id`,
        [p.tenantId, p.bookingId, p.kind, p.dedupeKey, p.recipient],
      ),
    );
    if (claimed.length === 0) return;

    try {
      const result = await this.mailer.send({
        to: p.recipient,
        subject: p.message.subject,
        text: p.message.text,
        html: p.message.html,
        attachments: p.attachments,
      });
      await this.db.withTenant(p.tenantId, (em) =>
        em.query(
          `UPDATE notifications SET status = 'sent', provider_message_id = $2, sent_at = now()
            WHERE tenant_id = $1 AND dedupe_key = $3`,
          [p.tenantId, result.providerMessageId ?? result.messageId, p.dedupeKey],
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

function invite(
  bookingId: string,
  method: 'REQUEST' | 'CANCEL',
  facts: BookingFacts,
  filename: string,
): { filename: string; content: string; contentType: string } {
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

