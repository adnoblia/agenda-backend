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
 * Mueve a la cola los mensajes pendientes del outbox. Se ejecuta cada pocos segundos. Un
 * bloqueo consultivo hace que una sola instancia retransmita a la vez; el id de la tarea,
 * derivado de la fila del outbox, evita que un relay reintentado encole un mensaje dos veces.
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

  /** Devuelve cuántos mensajes se movieron a la cola. */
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
        // Los recordatorios siguen a la reserva: empiezan cuando se confirma y se detienen cuando se mueve o termina.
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
