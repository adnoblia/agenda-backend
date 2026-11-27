import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';

export type OutboxType =
  | 'booking.confirmed'
  | 'booking.requested'
  | 'booking.rescheduled'
  | 'booking.cancelled';

export interface OutboxRecord {
  tenantId: string;
  type: OutboxType;
  bookingId: string;
  payload: Record<string, unknown>;
}

/**
 * The transactional outbox. A message is written in the same transaction as
 * the change it announces: if the booking commits, the message exists; if it
 * rolls back, neither exists. A relay moves pending messages to the job queue
 * afterwards, so a notification is never lost and never sent for a change
 * that did not happen.
 */
@Injectable()
export class OutboxService {
  async record(manager: EntityManager, message: OutboxRecord): Promise<string> {
    const id = randomUUID();
    await manager.query(
      `INSERT INTO outbox_messages (id, tenant_id, type, booking_id, payload)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [id, message.tenantId, message.type, message.bookingId, JSON.stringify(message.payload)],
    );
    return id;
  }
}
