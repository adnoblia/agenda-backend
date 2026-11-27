import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DatabaseContext } from '../database/database-context.js';
import {
  NOTIFICATIONS_QUEUE,
  REMINDER_OFFSETS_MINUTES,
  SEND_REMINDER_JOB,
  reminderJobId,
} from './notifications.constants.js';

const MINUTE = 60_000;

/**
 * Reminders are delayed jobs. Scheduling is idempotent (the job id is derived
 * from the booking), cancelling looks the job up by id, and the reconciler
 * puts back any that a lost Redis took with it.
 */
@Injectable()
export class ReminderScheduler {
  private readonly logger = new Logger(ReminderScheduler.name);

  constructor(
    @InjectQueue(NOTIFICATIONS_QUEUE) private readonly queue: Queue,
    private readonly db: DatabaseContext,
  ) {}

  async schedule(tenantId: string, bookingId: string, startsAt: Date, now = new Date()): Promise<void> {
    for (const offset of REMINDER_OFFSETS_MINUTES) {
      const delay = startsAt.getTime() - offset * MINUTE - now.getTime();
      if (delay <= 0) continue; // that moment has already passed
      await this.queue.add(
        SEND_REMINDER_JOB,
        { tenantId, bookingId, offsetMinutes: offset, startsAt: startsAt.toISOString() },
        {
          jobId: reminderJobId(bookingId, offset),
          delay,
          removeOnComplete: { count: 1_000 },
          removeOnFail: { count: 5_000 },
        },
      );
    }
  }

  /** Removes the reminders of a booking that was cancelled or moved. Missing jobs are fine. */
  async cancel(bookingId: string): Promise<void> {
    for (const offset of REMINDER_OFFSETS_MINUTES) {
      const job = await this.queue.getJob(reminderJobId(bookingId, offset));
      if (!job) continue;
      try {
        await job.remove();
      } catch (error) {
        // Already running: the reminder's own check of the booking stops it from being sent.
        this.logger.warn(`Could not remove reminder ${job.id}: ${(error as Error).message}`);
      }
    }
  }

  /** Puts back reminders for upcoming confirmed bookings. Safe to run often: existing jobs are kept. */
  async reconcile(): Promise<number> {
    const upcoming = await this.db.system((em) =>
      em.query(
        `SELECT tenant_id, id, starts_at FROM bookings
          WHERE status = 'confirmed' AND starts_at > now() AND starts_at < now() + interval '25 hours'`,
      ),
    );
    for (const row of upcoming as { tenant_id: string; id: string; starts_at: Date }[]) {
      await this.schedule(row.tenant_id, row.id, new Date(row.starts_at));
    }
    return upcoming.length;
  }
}
