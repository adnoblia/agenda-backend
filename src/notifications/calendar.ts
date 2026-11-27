import { createEvent, type EventAttributes } from 'ics';

export interface InviteFacts {
  /** Stable per booking: the same appointment updates in place instead of duplicating. */
  uid: string;
  method: 'REQUEST' | 'CANCEL';
  startsAt: Date;
  endsAt: Date;
  summary: string;
  description: string;
  location?: string;
}

/**
 * An iCalendar (.ics) invitation. Opened by the customer's calendar app, it
 * adds the appointment, or removes it when `method` is CANCEL.
 */
export function buildInvite(f: InviteFacts): string {
  const utc = (d: Date): [number, number, number, number, number] => [
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
  ];

  const attributes: EventAttributes = {
    uid: `${f.uid}@agenda`,
    start: utc(f.startsAt),
    startInputType: 'utc',
    startOutputType: 'utc',
    end: utc(f.endsAt),
    endInputType: 'utc',
    endOutputType: 'utc',
    title: f.summary,
    description: f.description,
    location: f.location,
    status: f.method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED',
    method: f.method,
    productId: '-//Agenda//Reservas//ES',
  };

  const result = createEvent(attributes);
  if (result.error || !result.value) {
    throw result.error ?? new Error('Could not build the calendar invite');
  }
  return result.value;
}
