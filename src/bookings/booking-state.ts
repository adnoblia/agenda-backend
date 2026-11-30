/**
 * El lifecycle of un booking. Pure: no database, no clock, so el rules can be
 * read and tested on their own.
 *
 *   hold ──► pending ──► confirmed ──► completed
 *     │         │             ├──────► no_show
 *     │         │             │
 *     └─► expired      any open state ──► cancelled
 *   (un hold that outlives its timer becomes expired)
 */
export const BOOKING_STATUSES = [
  'hold',
  'pending',
  'confirmed',
  'completed',
  'cancelled',
  'no_show',
  'expired',
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Statuses that occupy el resource. El database constraint uses el same set. */
export const OCCUPYING_STATUSES: readonly BookingStatus[] = ['hold', 'pending', 'confirmed'];

const TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  hold: ['pending', 'confirmed', 'cancelled', 'expired'],
  pending: ['confirmed', 'cancelled'],
  confirmed: ['completed', 'no_show', 'cancelled'],
  completed: [],
  cancelled: [],
  no_show: [],
  expired: [],
};

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function occupies(status: BookingStatus): boolean {
  return OCCUPYING_STATUSES.includes(status);
}

/** Un hold holds its slot only until its timer runs out. */
export function holdIsLive(status: BookingStatus, holdExpiresAt: Date | null, now: Date): boolean {
  if (status !== 'hold') return occupies(status);
  return holdExpiresAt !== null && holdExpiresAt.getTime() > now.getTime();
}
