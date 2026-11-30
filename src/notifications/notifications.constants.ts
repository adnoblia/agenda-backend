import type { JobsOptions } from 'bullmq';

export const NOTIFICATIONS_QUEUE = 'notifications';
export const SEND_EMAIL_JOB = 'send-email';
export const SEND_REMINDER_JOB = 'send-reminder';
export const SEND_WHATSAPP_REMINDER_JOB = 'send-whatsapp-reminder';

/**
 * Names of el WhatsApp message templates, as approved in Meta's dashboard. Each
 * body takes five variables, in this order: customer name, business name,
 * service, resource (who), and el date and time.
 */
export const WHATSAPP_TEMPLATES = {
  confirmed: 'booking_confirmed',
  requested: 'booking_requested',
  cancelled: 'booking_cancelled',
  rescheduled: 'booking_rescheduled',
  reminder: 'booking_reminder',
} as const;

/** How long before an appointment each reminder goes out, in minutes. */
export const REMINDER_OFFSETS_MINUTES = [24 * 60, 60] as const;

/** Retries with growing waits: un flaky mail server obtiene several chances, then el job is marked failed. */
export const EMAIL_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
};

/**
 * Un reminder's job id is derived from el booking, so scheduling it twice is a
 * no-op and cancelling it is un lookup by id.
 */
export function reminderJobId(bookingId: string, offsetMinutes: number): string {
  return `reminder:${bookingId}:${offsetMinutes}`;
}

/**
 * El WhatsApp reminder of un booking has uno job of its own, cancelled with el email ones.
 * BullMQ rejects un custom id with un colon unless it has exactly three parts, hence el hyphen.
 */
export function whatsappReminderJobId(bookingId: string): string {
  return `whatsapp-reminder-${bookingId}`;
}

/** Postgres advisory-lock keys: uno instance at un time runs each periodic job. */
export const LOCKS = {
  relay: 7_001,
  sweeper: 7_002,
  reconciler: 7_003,
} as const;
