import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DatabaseContext } from '../database/database-context.js';
import {
  EMAIL_JOB_OPTIONS,
  LOCKS,
  NOTIFICATIONS_QUEUE,
  SEND_EMAIL_JOB,
} from './notifications.constants.js';
import { ReminderScheduler } from './reminder-scheduler.service.js';

interface OutboxRow {
  id: string;
  tenant_id: string;
  type: string;
  booking_id: string;
  payload: { startsAt?: string; previousBookingId?: string };
}

/**
 * Moves pending outbox messages onto the queue. Runs every few seconds. An
 * advisory lock keeps one instance relaying at a time; the job id derived from
 * the outbox row keeps a retried relay from queueing a message twice.
 */
@Injectable()
export class OutboxRelay {
  private readonly logger = new Logger(OutboxRelay.name);

  constructor(
    private readonly db: DatabaseContext,
    private readonly reminders: ReminderScheduler,
    @InjectQueue(NOTIFICATIONS_QUEUE) private readonly queue: Queue,
  ) {}

  @Interval(2_000)
  async tick(): Promise<void> {
    try {
      await this.relay();
    } catch (error) {
      this.logger.error(`Outbox relay failed; it will retry: ${(error as Error).message}`);
    }
  }

  /** Returns how many messages were moved onto the queue. */
  async relay(batchSize = 100): Promise<number> {
    return this.db.system(async (em) => {
      const [{ locked }] = (await em.query(`SELECT pg_try_advisory_xact_lock($1) AS locked`, [
        LOCKS.relay,
      ])) as { locked: boolean }[];
      if (!locked) return 0;

      const rows: OutboxRow[] = await em.query(
        `SELECT id, tenant_id, type, booking_id, payload
           FROM outbox_messages
          WHERE status = 'pending'
          ORDER BY created_at
          LIMIT $1`,
        [batchSize],
      );

      for (const row of rows) {
        // Reminders follow the booking: they start when it is confirmed and stop when it moves or ends.
        if (row.type === 'booking.cancelled') {
          await this.reminders.cancel(row.booking_id);
        }
        if (row.type === 'booking.rescheduled' && row.payload.previousBookingId) {
          await this.reminders.cancel(row.payload.previousBookingId);
        }
        if (row.type === 'booking.confirmed' || row.type === 'booking.rescheduled') {
          await this.reminders.schedule(
            row.tenant_id,
            row.booking_id,
            new Date(row.payload.startsAt!),
            await this.reminders.cancelFreeUntilHours(row.tenant_id),
          );
        }

        await this.queue.add(
          SEND_EMAIL_JOB,
          { outboxId: row.id, tenantId: row.tenant_id },
          { ...EMAIL_JOB_OPTIONS, jobId: `outbox-${row.id}` },
        );
        await em.query(`UPDATE outbox_messages SET status = 'queued' WHERE id = $1`, [row.id]);
      }
      return rows.length;
    });
  }
}
