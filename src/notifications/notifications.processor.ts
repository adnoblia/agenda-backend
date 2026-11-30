import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { NotificationSender } from './notification-sender.service.js';
import {
  NOTIFICATIONS_QUEUE,
  SEND_EMAIL_JOB,
  SEND_REMINDER_JOB,
  SEND_WHATSAPP_REMINDER_JOB,
} from './notifications.constants.js';

interface EmailJob {
  outboxId: string;
  tenantId: string;
}
interface ReminderJob {
  tenantId: string;
  bookingId: string;
  offsetMinutes: number;
  startsAt: string;
}
interface WhatsAppReminderJob {
  tenantId: string;
  bookingId: string;
  startsAt: string;
}

@Processor(NOTIFICATIONS_QUEUE)
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(private readonly sender: NotificationSender) {
    super();
  }

  async process(job: Job<EmailJob | ReminderJob | WhatsAppReminderJob>): Promise<unknown> {
    const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    switch (job.name) {
      case SEND_EMAIL_JOB: {
        const data = job.data as EmailJob;
        await this.sender.sendOutbox(data.outboxId, data.tenantId, finalAttempt);
        return;
      }
      case SEND_REMINDER_JOB:
        return this.sender.sendReminder(job.data as ReminderJob);
      case SEND_WHATSAPP_REMINDER_JOB:
        return this.sender.sendWhatsAppReminder(job.data as WhatsAppReminderJob);
      default:
        this.logger.warn(`Unknown job ${job.name}`);
    }
  }
}
