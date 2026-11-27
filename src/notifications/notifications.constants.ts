import type { JobsOptions } from 'bullmq';

export const NOTIFICATIONS_QUEUE = 'notifications';
export const SEND_EMAIL_JOB = 'send-email';
export const SEND_REMINDER_JOB = 'send-reminder';

/** How long before an appointment each reminder goes out, in minutes. */
export const REMINDER_OFFSETS_MINUTES = [24 * 60, 60] as const;

/** Retries with growing waits: a flaky mail server gets several chances, then the job is marked failed. */
export const EMAIL_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
};

/**
 * A reminder's job id is derived from the booking, so scheduling it twice is a
 * no-op and cancelling it is a lookup by id.
 */
export function reminderJobId(bookingId: string, offsetMinutes: number): string {
  return `reminder:${bookingId}:${offsetMinutes}`;
}

/** Postgres advisory-lock keys: one instance at a time runs each periodic job. */
export const LOCKS = {
  relay: 7_001,
  sweeper: 7_002,
  reconciler: 7_003,
} as const;
