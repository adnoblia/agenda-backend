import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DatabaseContext } from '../database/database-context.js';
import { TenantSettings } from '../tenants/tenant-settings.entity.js';
import {
  NOTIFICATIONS_QUEUE,
  REMINDER_OFFSETS_MINUTES,
  SEND_REMINDER_JOB,
  SEND_WHATSAPP_REMINDER_JOB,
  reminderJobId,
  whatsappReminderJobId,
} from './notifications.constants.js';
import { horarioRecordatorioWhatsApp } from './whatsapp-timing.js';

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

  /**
   * Schedules the email reminders and the WhatsApp reminder of a confirmed booking.
   * The WhatsApp one goes out an hour before the cancellation window closes.
   */
  async schedule(
    tenantId: string,
    bookingId: string,
    startsAt: Date,
    cancelFreeUntilHours: number,
    now = new Date(),
  ): Promise<void> {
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

    const horarioWhatsApp = horarioRecordatorioWhatsApp(startsAt, cancelFreeUntilHours);
    const delay = horarioWhatsApp.getTime() - now.getTime();
    if (delay > 0) {
      await this.queue.add(
        SEND_WHATSAPP_REMINDER_JOB,
        { tenantId, bookingId, startsAt: startsAt.toISOString() },
        {
          jobId: whatsappReminderJobId(bookingId),
          delay,
          removeOnComplete: { count: 1_000 },
          removeOnFail: { count: 5_000 },
        },
      );
    }
  }

  /** Removes the reminders of a booking that was cancelled or moved. Missing jobs are fine. */
  async cancel(bookingId: string): Promise<void> {
    const ids = [
      ...REMINDER_OFFSETS_MINUTES.map((offset) => reminderJobId(bookingId, offset)),
      whatsappReminderJobId(bookingId),
    ];
    for (const id of ids) {
      const job = await this.queue.getJob(id);
      if (!job) continue;
      try {
        await job.remove();
      } catch (error) {
        // Already running: the reminder's own check of the booking stops it from being sent.
        this.logger.warn(`Could not remove reminder ${job.id}: ${(error as Error).message}`);
      }
    }
  }

  /** The tenant's cancellation window, which sets when the WhatsApp reminder goes out. */
  async cancelFreeUntilHours(tenantId: string): Promise<number> {
    const settings = await this.db.withTenant(tenantId, (em) => em.findOneByOrFail(TenantSettings, { tenantId }));
    return settings.cancelFreeUntilHours;
  }

  /** Puts back reminders for upcoming confirmed bookings. Safe to run often: existing jobs are kept. */
  async reconcile(): Promise<number> {
    // Settings are per tenant and not readable by the system context, so go tenant by tenant.
    const tenants = (await this.db.system((em) =>
      em.query(`SELECT DISTINCT tenant_id FROM bookings WHERE status = 'confirmed' AND starts_at > now()`),
    )) as { tenant_id: string }[];

    let total = 0;
    for (const { tenant_id: tenantId } of tenants) {
      const cancelHours = await this.cancelFreeUntilHours(tenantId);
      // Un WhatsApp reminder can be due up to (cancellation hours + 1) before the start, so look that far ahead.
      const lookAheadHours = Math.max(25, cancelHours + 1);
      const upcoming = (await this.db.system((em) =>
        em.query(
          `SELECT id, starts_at FROM bookings
            WHERE tenant_id = $1 AND status = 'confirmed' AND starts_at > now()
              AND starts_at < now() + make_interval(hours => $2)`,
          [tenantId, lookAheadHours],
        ),
      )) as { id: string; starts_at: Date }[];
      for (const row of upcoming) {
        await this.schedule(tenantId, row.id, new Date(row.starts_at), cancelHours);
      }
      total += upcoming.length;
    }
    return total;
  }
}
